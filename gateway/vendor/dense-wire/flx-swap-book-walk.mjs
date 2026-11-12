// Layer: app (a wallet's check). The swap book's one-price rule and the pool walk it runs on, ported to BigInt so a wallet recomputes a page from the page's own record to the unit.
// Ported, step for step, from `swap_book.rs` (`clear_with`) and `pool.rs` (`walk_from_price_at_tick`), and from `flux_defi::clmm` (`compute_swap_step`, `next_sqrt_price_from_input`, `amount0_delta`,
// `amount1_delta`, `tick_to_sqrt_price_x64`, `mul_div_u128`). Every `checked_*` in Rust is a throw here, so a page the node could not have made cannot be made here either.
// Held to the node by test/swap-book-vectors.txt (14 vectors written by Rust, rows and sums to the unit). Exports only; no top-level work.

const U128 = (1n << 128n) - 1n;
const ONE = 1n << 64n;
const FEE_DENOMINATOR = 1_000_000n;
const MAX_TICK = 500_000;
/** Ticks ride in a page as `tick + TICK_OFFSET` so a box holds digits only (`swap_book::TICK_OFFSET`). */
export const TICK_OFFSET = 1_048_576;

/** The error a walk or a rule step ends in. It names what failed, what was missing and what to do, like every refusal here. */
export class WalkError extends Error {
  constructor(failure, missing = "numbers the pool's maths accepts", remedy = "keep the page: it is evidence against the closer") {
    super(`${failure}. Missing: ${missing}. To fix: ${remedy}`);
    this.failure = failure;
    this.missing = missing;
    this.remedy = remedy;
  }
}

const fit = (x, what = "a value") => {
  if (x < 0n) throw new WalkError(`${what} went below zero`);
  if (x > U128) throw new WalkError(`${what} overflows 128 bits`);
  return x;
};

/** `mul_div_u128`: floor (or ceil) of a*b/d, an error when the quotient does not fit 128 bits. */
function mulDiv(a, b, d, up) {
  if (d === 0n) throw new WalkError("a division by zero in the pool's maths");
  const p = a * b;
  let q = p / d;
  if (q > U128) throw new WalkError("a pool amount overflows 128 bits");
  if (up && p % d !== 0n) q = fit(q + 1n, "a pool amount");
  return q;
}

function divUp(n, d) {
  if (d === 0n) throw new WalkError("a division by zero in the pool's maths");
  const q = n / d;
  return n % d === 0n ? q : fit(q + 1n, "a pool amount");
}

// The 19 constants of Uniswap V3's TickMath, each round(1.0001^(-2^i/2) * 2^128): bit i of |tick|.
const MAGIC = [
  0xfffcb933bd6fad37aa2d162d1a594001n, 0xfff97272373d413259a46990580e213an, 0xfff2e50f5f656932ef12357cf3c7fdccn, 0xffe5caca7e10e4e61c3624eaa0941cd0n,
  0xffcb9843d60f6159c9db58835c926644n, 0xff973b41fa98c081472e6896dfb254c0n, 0xff2ea16466c96a3843ec78b326b52861n, 0xfe5dee046a99a2a811c461f1969c3053n,
  0xfcbe86c7900a88aedcffc83b479aa3a4n, 0xf987a7253ac413176f2b074cf7815e54n, 0xf3392b0822b70005940c7a398e4b70f3n, 0xe7159475a2c29b7443b29c7fa6e889d9n,
  0xd097f3bdfd2022b8845ad8f792aa5825n, 0xa9f746462d870fdf8a65dc1f90e061e5n, 0x70d869a156d2a1b890bb3df62baf32f7n, 0x31be135f97d08fd981231505542fcfa6n,
  0x9aa508b5b7a84e1c677de54f3e99bc9n, 0x5d6af8dedb81196699c329225ee604n, 0x2216e584f5fa1ea926041bedfe98n,
];

/** `tick_to_sqrt_price_x64`: Q64.64 square root of 1.0001^tick, the way the node rounds it. */
export function tickToSqrtPriceX64(tick) {
  if (!Number.isInteger(tick) || tick < -MAX_TICK || tick > MAX_TICK) throw new WalkError(`tick ${tick} is outside the pool's range`);
  if (tick === 0) return ONE;
  const abs = Math.abs(tick);
  let ratio = 0n;
  let identity = true;
  MAGIC.forEach((constant, i) => {
    if ((abs & (1 << i)) === 0) return;
    ratio = identity ? constant : (ratio * constant) >> 128n;
    identity = false;
  });
  const wide = tick > 0 ? ((1n << 256n) - 1n) / ratio : ratio;
  const shifted = wide >> 64n;
  if (shifted > U128) throw new WalkError("a tick's price overflows 128 bits");
  return (wide & (ONE - 1n)) !== 0n ? fit(shifted + 1n, "a tick's price") : shifted;
}

const order = (a, b) => (a <= b ? [a, b] : [b, a]);

function amount0Delta(a, b, liquidity, up) {
  const [lo, hi] = order(a, b);
  if (lo === 0n) throw new WalkError("a pool price of zero");
  if (lo === hi || liquidity === 0n) return 0n;
  const n1 = fit(liquidity * ONE, "a liquidity product");
  const inter = mulDiv(n1, hi - lo, hi, up);
  return up ? divUp(inter, lo) : inter / lo;
}

function amount1Delta(a, b, liquidity, up) {
  const [lo, hi] = order(a, b);
  if (lo === hi || liquidity === 0n) return 0n;
  return mulDiv(liquidity, hi - lo, ONE, up);
}

function nextSqrtPriceFromInput(sqrt, liquidity, amountIn, zeroForOne) {
  if (sqrt === 0n) throw new WalkError("a pool price of zero");
  if (liquidity === 0n) throw new WalkError("the pool has no liquidity at its price");
  if (amountIn === 0n) return sqrt;
  if (zeroForOne) {
    const n1 = fit(liquidity * ONE, "a liquidity product");
    return divUp(n1, fit(n1 / sqrt + amountIn, "a price step"));
  }
  return fit(sqrt + mulDiv(amountIn, ONE, liquidity, false), "a price step");
}

/** `compute_swap_step`: one exact-in step inside a constant-liquidity segment. */
function computeSwapStep(current, target, liquidity, remaining, feePips) {
  if (current === 0n || target === 0n) throw new WalkError("a pool price of zero");
  if (liquidity === 0n) throw new WalkError("the pool has no liquidity at its price");
  if (feePips >= FEE_DENOMINATOR) throw new WalkError("a fee of 100% or more");
  const zeroForOne = current >= target;
  const lessFee = mulDiv(remaining, FEE_DENOMINATOR - feePips, FEE_DENOMINATOR, false);
  const toTarget = zeroForOne ? amount0Delta(target, current, liquidity, true) : amount1Delta(current, target, liquidity, true);
  const reached = lessFee >= toTarget;
  const next = reached ? target : nextSqrtPriceFromInput(current, liquidity, lessFee, zeroForOne);
  const amountIn = reached ? toTarget : zeroForOne ? amount0Delta(next, current, liquidity, true) : amount1Delta(current, next, liquidity, true);
  const amountOut = zeroForOne ? amount1Delta(next, current, liquidity, false) : amount0Delta(current, next, liquidity, false);
  const fee = reached ? mulDiv(amountIn, feePips, FEE_DENOMINATOR - feePips, true) : fit(remaining - amountIn, "a swap fee");
  return { next, amountIn, amountOut, fee };
}

/** `walk_from_price_at_tick`: walk `amountIn` along `segments` ({lower, upper, liquidity}, contiguous) from the exact price `sqrtStart`, which sits in the segment holding `tick`.
 *  `increasing` is a buy (the quote goes in, the price rises). -> `{ amountOut, fee, sqrtAfter }`. */
export function walkFromPriceAtTick(segments, sqrtStart, tick, increasing, amountIn, feePips) {
  if (segments.length === 0 || segments.some((s, i) => s.lower >= s.upper || (i > 0 && segments[i - 1].upper !== s.lower))) throw new WalkError("the pool's liquidity segments are not contiguous");
  if (BigInt(feePips) >= FEE_DENOMINATOR) throw new WalkError("a fee of 100% or more");
  let sqrt = sqrtStart;
  const walk = { amountOut: 0n, fee: 0n, sqrtAfter: sqrt };
  if (amountIn === 0n) return walk;
  let index = segments.findIndex((s) => tick >= s.lower && tick < s.upper);
  if (index < 0) {
    if (segments[segments.length - 1].upper === tick) index = segments.length - 1;
    else throw new WalkError("the pool's price sits outside its liquidity segments");
  }
  let remaining = amountIn;
  while (remaining > 0n) {
    if (index >= segments.length) throw new WalkError("the pool's liquidity runs out before the order's input is used");
    const segment = segments[index];
    const target = tickToSqrtPriceX64(increasing ? segment.upper : segment.lower);
    const atTarget = increasing ? sqrt >= target : sqrt <= target;
    if (!atTarget) {
      const step = computeSwapStep(sqrt, target, segment.liquidity, remaining, BigInt(feePips));
      walk.amountOut = fit(walk.amountOut + step.amountOut, "a swap output");
      walk.fee = fit(walk.fee + step.fee, "a swap fee");
      remaining = fit(remaining - fit(step.amountIn + step.fee, "a swap input"), "the input left");
      sqrt = step.next;
    }
    if (remaining > 0n) {
      index = increasing ? index + 1 : index - 1;
      if (index < 0) throw new WalkError("the pool's liquidity runs out before the order's input is used");
    }
  }
  walk.sqrtAfter = sqrt;
  return walk;
}

const quo = (a, b) => (b === 0n ? 0n : a / b);

/**
 * `swap_book::clear_with`: THE rule `uniform-one-price`, on the numbers a V2 page carries. `before` is `{ base, quote }` (the reserves before the page) and `walk` is
 * `{ feePips, sqrt, tick, segments }` (what the page's residual walks). `orders` are in canonical (commit CID) order: `{ cid, side: "buy"|"sell", amountIn, minOut, deposit, revealed }`.
 * -> `{ rows, totals }` with a row `{ kind: "F", amountIn, amountOut }`, `{ kind: "R", why }` (the order's share was under its least out) or `{ kind: "U" }` (not revealed), and the page's sums.
 * Sides cross at spot first; only the net residual walks the segments; a share is floor(side out * its input / side input); an order under its least out is refused and the page priced again.
 */
export function recomputePage({ base, quote }, walk, orders) {
  if (base === 0n || quote === 0n) throw new WalkError("the page priced from a pool with none of one side");
  const excluded = new Array(orders.length).fill(null);
  for (let round = 0; round <= orders.length; round += 1) {
    const live = (i, o, side) => o.revealed && o.side === side && excluded[i] === null;
    const totalIn = { buy: 0n, sell: 0n };
    for (const side of ["buy", "sell"]) orders.forEach((o, i) => { if (live(i, o, side)) totalIn[side] = fit(totalIn[side] + o.amountIn, "a side's input"); });
    const sellWorth = quo(fit(totalIn.sell * quote, "the sells' worth at spot"), base);
    const matched = totalIn.buy < sellWorth ? totalIn.buy : sellWorth;
    const matchedBase = quo(fit(matched * base, "the matched amount at spot"), quote);
    const out = { buy: matchedBase, sell: matched };
    // The residual walks the pool once from the page's own price; a walk is on a copy, so a later round starts from the page's numbers again.
    if (totalIn.buy > matched) out.buy = fit(out.buy + walkFromPriceAtTick(walk.segments, walk.sqrt, walk.tick, true, totalIn.buy - matched, walk.feePips).amountOut, "the buy side's output");
    else if (totalIn.sell > matchedBase) out.sell = fit(out.sell + walkFromPriceAtTick(walk.segments, walk.sqrt, walk.tick, false, totalIn.sell - matchedBase, walk.feePips).amountOut, "the sell side's output");
    const share = new Array(orders.length).fill(null);
    for (const side of ["buy", "sell"]) {
      if (totalIn[side] === 0n) continue;
      orders.forEach((o, i) => { if (live(i, o, side)) share[i] = quo(fit(out[side] * o.amountIn, "a share"), totalIn[side]); });
    }
    const broke = orders.findIndex((o, i) => o.revealed && excluded[i] === null && (share[i] === null || share[i] === 0n || share[i] < o.minOut));
    if (broke >= 0) {
      excluded[broke] = `order ${orders[broke].cid} gets ${share[broke] ?? 0n} at this page's one price, under its least out of ${orders[broke].minOut}`;
      continue;
    }
    const totals = { buyIn: 0n, buyOut: 0n, sellIn: 0n, sellOut: 0n, forfeit: 0n, reserve: 0n, quote: 0n };
    const rows = orders.map((o, i) => {
      if (!o.revealed) {
        totals.forfeit = fit(totals.forfeit + o.deposit, "the forfeited deposits");
        return { kind: "U" };
      }
      if (excluded[i] !== null) return { kind: "R", why: excluded[i] };
      const amountOut = share[i] ?? 0n;
      if (o.side === "buy") { totals.buyIn = fit(totals.buyIn + o.amountIn, "a side's input"); totals.buyOut = fit(totals.buyOut + amountOut, "a side's output"); }
      else { totals.sellIn = fit(totals.sellIn + o.amountIn, "a side's input"); totals.sellOut = fit(totals.sellOut + amountOut, "a side's output"); }
      return { kind: "F", amountIn: o.amountIn, amountOut };
    });
    totals.reserve = fit(base + totals.sellIn - totals.buyOut, "the token reserve after");
    totals.quote = fit(quote + totals.buyIn - totals.sellOut, "the quote reserve after");
    return { rows, totals };
  }
  throw new WalkError("the page could not be priced", "a page whose orders leave one that clears", "close the page again");
}

/** The `OG` box: `lower.upper.liquidity` joined by `,`, ticks plus [`TICK_OFFSET`]. -> `[{ lower, upper, liquidity }]` or null when it does not read. */
export function readSegments(text) {
  const whole = (x) => /^(0|[1-9][0-9]*)$/.test(x);
  const out = [];
  for (const seg of String(text).split(",")) {
    const f = seg.split(".");
    if (f.length !== 3 || !f.every(whole)) return null;
    const lower = Number(f[0]) - TICK_OFFSET;
    const upper = Number(f[1]) - TICK_OFFSET;
    if (lower >= upper || (out.length > 0 && out[out.length - 1].upper !== lower)) return null;
    out.push({ lower, upper, liquidity: BigInt(f[2]) });
  }
  return out;
}

/** The walk state of a V2 page's boxes (`OF`, `OP`, `OT`, `OG`), or null when a box does not read. */
export function walkOfPage(boxes) {
  const segments = readSegments(boxes.OG);
  if (!segments || ![boxes.OF, boxes.OP, boxes.OT].every((x) => /^(0|[1-9][0-9]*)$/.test(x))) return null;
  return { feePips: BigInt(boxes.OF), sqrt: BigInt(boxes.OP), tick: Number(boxes.OT) - TICK_OFFSET, segments };
}
