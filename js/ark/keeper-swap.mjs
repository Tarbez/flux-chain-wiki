/* A swap through a pool's keeper: pick a pool, an amount, review once, then lock, commit, reveal and read the result.
   Layer: app. The rule is the resolver's (`pool_keeper.rs`, docs/design/FXN_KEEPERS.md K6.2); the builders are the vendored
   `js/dense-wire/flx-pool-keeper-builders.mjs`; the clock is `keeper-swap-clock.mjs`. This file only sequences them and says
   in plain words where a swap stands. It sends no `SWAP` line, which a keeper network refuses by name.

   Money moves through keepers (owner rule, 2026-11-06). Every refusal here names the failure, what is missing and the remedy,
   and says nothing was signed when that is true.

   The page passes `dw`, the module js/ark/dense-wire-wallet.mjs, so this file imports nothing from the page and a second
   surface (the launchpad, once its pool trades open) can pin this file and the clock beside its own wallet.
   Names: the owner's brief and the older text say KHPINT1 and KHPRES1; K14's rename table made them KKPINT1 and KKPRES1,
   and those are what the node reads.

   The steps (`runKeeperSwap`):
     1. the pool's lane is ready (a naming the node lists, with a clock that has room), else refuse by name;
     2. one review of the funding lock's exact text; the intent and the commit follow from it and from the numbers shown;
     3. KEEP_SEND the lock, wait until this wallet's own check calls it final;
     4. send the commit before the batch edge, with the margin;
     5. send the reveal after the edge and inside the window;
     6. read the result (`readSwapResult`). The swap is Final only on proof (`swapStatus`).
   Exports only; no top-level work. */
import { poolClock, POOL_CLOCK_DEFAULTS } from "./keeper-swap-clock.mjs";
import { utf8OfHex } from "../dense-wire/flx-dumb-parser.mjs";
import { networkCovered } from "../dense-wire/flx-builders.mjs";
import { verifyEd25519 } from "../dense-wire/flx-ed25519.mjs";
import { sha256Hex } from "../dense-wire/flx-crypto.mjs";
import { sendGuarded, holdSigned } from "../dense-wire/flx-signing-guard.mjs";
import { chainBoxOf } from "../dense-wire/flx-native-transfer.mjs";

export { poolClock, POOL_CLOCK_DEFAULTS };

/** How long a lock needs to become final, as this page assumes (not measured: the first run on a keeper network replaces it). */
export const LOCK_LEAD_MS = 3000;
/** How many pages of a pool lane one result read walks, so a lane that never ends cannot hold the page. */
const MAX_LANE_PAGES = 64;
/** The longest a review may take, in ms, before the signing pass refuses: the lock ends 120 s after the review opens. */
const REVIEW_MAX_MS = 60000;
/** Between two tries of a reveal that the keeper refused, in ms. */
const REVEAL_RETRY_MS = 250;

const enc = new TextEncoder();
const refusal = (failure, missing, remedy, nothingSigned = true) => ({ kind: "refused", keeper: true, failure, missing, remedy: nothingSigned ? `${remedy} Nothing was signed.` : remedy });

/** The naming KKEEP1 of an object lane: its authority `G`, its time `M` (ms) and the keeper `W`. -> null when it does not read. */
export function readNaming(text) {
  const boxes = String(text || "").split("-");
  const pick = (letter) => (boxes.find((b, i) => i > 3 && b.startsWith(letter)) || "").slice(1);
  const key = (boxes[0] || "").startsWith("G") ? boxes[0].slice(1) : "";
  const m = (boxes[3] || "").startsWith("M") ? boxes[3].slice(1) : "";
  const keeper = pick("W");
  return /^[0-9a-f]{64}$/.test(key) && /^[0-9]+$/.test(m) && /^[0-9a-f]{64}$/.test(keeper) ? { authority: key, m: Number(m), keeper } : null;
}

/** The pools a node keeps a lane for: `KOBJ_LANES` rows of kind `pool`. Each is `{ pool, lane, nextBatch, keeper, clock }`; one whose
 *  naming does not read, or whose clock has no room, is listed with `unready` saying why, so a screen can name it. */
export async function listPools(wire) {
  const reply = String(await wire.sendLine("KOBJ_LANES\t"));
  const lines = reply.split("\n").filter(Boolean);
  if (lines[0] && lines[0].startsWith("KOBJ_LANES_ERR")) {
    const [, failure, missing, remedy] = lines[0].split("\t");
    return { kind: "refused", ...refusal(failure || "The node would not list its object lanes.", missing || "a node on a keeper network", remedy || "point the wallet at a keeper network's node.", false) };
  }
  const pools = [];
  for (const line of lines) {
    const f = line.split("\t");
    if (f[0] !== "KOBJ_LANE" || f[1] !== "pool") continue;
    const naming = readNaming(f[5]);
    const row = { pool: f[2], lane: f[3], nextBatch: Number(f[4]), keeper: naming && naming.keeper, clock: null, unready: null };
    if (!naming) row.unready = "its naming record does not read";
    else {
      try { row.clock = poolClock(naming.m); } catch (error) { row.unready = error.failure || error.message; }
    }
    pools.push(row);
  }
  return { kind: "ok", pools };
}

/** One pool's readiness as a named refusal, or null when it is ready. */
export function poolNotReady(row, pool) {
  if (!row) return refusal(`The node keeps no lane for pool ${pool || "(none picked)"}.`, "a pool lane on this node (KOBJ_LANES)", "pick a pool from the list, or ask the pool's keeper to file its naming.");
  if (row.unready) return refusal(`Pool ${row.pool} is not ready: ${row.unready}.`, "a readable naming and a clock with room", "wait for the keeper to file the naming again, or pick another pool.");
  return null;
}

/** Where a swap stands, in words a trader can act on. `step` is one of: reviewing, locking, waiting-lock, committing, waiting-reveal,
 *  revealing, waiting-result, result-signed, missed, refused. */
export function describeSwapStep(step, detail = {}) {
  switch (step) {
    case "reviewing": return "Review what you sign. Nothing is sent yet.";
    case "locking": return `Locking ${detail.amount} for pool ${detail.pool}.`;
    case "waiting-lock": return "Waiting for your keeper to finalise the lock.";
    case "committing": return `Sending your sealed order for batch ${detail.batch}.`;
    case "waiting-reveal": return `Your order is in batch ${detail.batch}. It opens at the batch edge, in ${detail.seconds} s.`;
    case "revealing": return `Opening your order for batch ${detail.batch}.`;
    case "waiting-result": return `Your order is open. The pool keeper signs the result of batch ${detail.batch} after the reveal window.`;
    case "result-signed": return `The pool keeper signed the result of batch ${detail.batch}. Your fill is not proven yet: no node serves a fill proof, so this wallet does not call the swap final.`;
    case "missed": return `Batch ${detail.batch} closed before the order reached the keeper. The lock ends by itself at ${detail.lockEnd}, and nothing traded.`;
    default: return detail.message || "The swap stopped.";
  }
}

/** The keeper's `KOBJ_SEND` for an act: -> `{ kind: "ok", ... }` or a named refusal. The line is signed already (the commit's signature
 *  is the trader's), so it leaves through `sendGuarded`: the node's network is asked just before, and another network is refused. */
async function sendAct(wire, network, line) {
  const reply = String(await sendGuarded(wire, network, line.replace(/\n$/, ""), (l) => wire.sendLine(l))).replace(/[\r\n]+$/, "").split("\t");
  if (reply[0] === "KOBJ_SEND_OK") return { kind: "ok", cid: reply[1], batch: reply[2] };
  if (reply[0] === "KOBJ_SEND_ERR") return { ...refusal(reply[1] || "The pool keeper refused the order.", reply[2] || "an order the pool's rule accepts", reply[3] || "read the keeper's reason and send a new swap.", false) };
  return { kind: "unexpected", raw: reply.join("\t") };
}

/** Decode a stored lane line's boxes: `L<lane>-R<receipt>-E...-A...`, every box hex of UTF-8. */
function laneBoxes(line) {
  const out = [];
  for (const box of String(line).split("-")) {
    if (box.length < 1) continue;
    let value = null;
    try { value = utf8OfHex(box.slice(1)); } catch { value = null; }
    out.push({ label: box[0], value });
  }
  return out;
}

/** Read batch `batch`'s KKPRES1 off the pool's lane and check what a page can check: the pool keeper's signature on this network,
 *  the pool id and the batch. -> `{ kind: "none" }` while no result is filed, `{ kind: "signed", batch, root, text }`, or a named
 *  refusal when a result is there and fails a check. It does not prove a fill: the settlement root covers the fills, and no node
 *  serves a path from a fill to that root (KOBJ_GET carries no rows), so `swapStatus` never calls a swap final from this alone. */
export async function readSwapResult(wire, row, batch, network) {
  const poolId = await sha256Hex(row.pool);
  let from = 0;
  for (let page = 0; page < MAX_LANE_PAGES; page += 1) {
    const reply = String(await wire.sendLine(`KOBJ_GET\t${row.lane}\t${from}`));
    const lines = reply.split("\n").filter((l) => l.startsWith("KOBJ_BATCH\t"));
    if (!lines.length) break;
    from += lines.length;
    for (const line of lines) {
      const receipt = laneBoxes(line.slice("KOBJ_BATCH\t".length)).find((b) => b.label === "R" && b.value && b.value.includes("-KKKPRES1-"));
      if (!receipt) continue;
      const text = receipt.value;
      const at = text.lastIndexOf("-S");
      const boxes = text.slice(0, at).split("-");
      const j = (boxes.find((b) => b.startsWith("J")) || "").slice(1);
      if (j !== String(batch)) continue;
      const cs = boxes.filter((b) => b.startsWith("C")).map((b) => b.slice(1));
      const key = boxes[0].slice(1);
      if (cs[1] !== poolId) return refusal(`The result filed for batch ${batch} names another pool.`, `a result for pool ${row.pool}`, "do not trust this result; ask another node for the lane.", false);
      if (key !== row.keeper) return refusal(`The result for batch ${batch} is signed by a key that is not pool ${row.pool}'s keeper.`, "the keeper named in the pool's naming", "do not trust this result; ask another node for the lane.", false);
      const ok = await verifyEd25519(key, networkCovered(network, enc.encode(text.slice(0, at))), text.slice(at + 2));
      if (!ok) return refusal(`The keeper's signature on the result of batch ${batch} does not verify on ${network}.`, `a result the keeper signed on ${network}`, "do not trust this result; ask another node for the lane.", false);
      return { kind: "signed", batch, root: cs[2], text };
    }
  }
  return { kind: "none" };
}

/** Whether a swap is final. Final only on proof: the pool keeper's signed result AND this trader's fill proven under the result's
 *  settlement root. The second half has no source today (see `readSwapResult`), so this answers `final: false` and names it. */
export function swapStatus(result, fillProof = null) {
  if (!result || result.kind !== "signed") return { final: false, stage: "waiting-result", missing: "the pool keeper's signed result for this batch" };
  if (!fillProof) return { final: false, stage: "result-signed", missing: "a proof of your fill under the result's settlement root, which no node serves yet" };
  return { final: false, stage: "result-signed", missing: "a checker for the fill proof: this build does not hold one" };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
const randomHex = (bytes) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
const randomNonce = () => String(crypto.getRandomValues(new BigUint64Array(1))[0] >> 1n);

/**
 * Run one buy through a pool's keeper. `dw` is js/ark/dense-wire-wallet.mjs; `wire` a WalletWire; `who` the signed-in holder;
 * `signer` the key that pays; `pool` a row from `listPools`; `amountIn`, `minOut` and `deposit` BigInt base units; `show` prints base
 * units (fxnText). `onStep(step, detail)` hears each stage. Resolves to `{ kind: "ok", batch, result, status }` or a named refusal.
 * A sell is refused by name: its token lock needs the trader's list on the token's chain, and KEEP_HEAD answers for the FXN list only.
 */
export async function runKeeperSwap(dw, { who, wire, signer, pool, side = "buy", amountIn, minOut, deposit, show = (n) => `${n}`, onStep = () => {}, now = Date.now() }) {
  const say = (step, detail) => onStep(step, { pool: pool && pool.pool, ...detail });
  if (side !== "buy") return refusal("A sell is not built in this wallet yet.", "the trader's list on the token's chain; KEEP_HEAD answers for the FXN list only", "buy from this screen, or sell where the launchpad's pool trades open.");
  const notReady = poolNotReady(pool, pool && pool.pool);
  if (notReady) return notReady;
  if (!(amountIn > 0n)) return refusal("The amount is 0.", "an amount above 0", "enter the amount again.");
  const gate = await dw.keeperGate(wire);
  if (gate.refused) return gate.refused;
  const network = gate.wallet.network;
  const assignment = dw.heldAssignment(network, signer.pubHex);
  const head = await wire.keeperHead(signer.pubHex);
  if (head.kind === "error") return refusal("The keeper would not give your list's head.", "KEEP_HEAD for your key", "try again, or point the wallet at another node.", true);
  if (head.kind === "none" || !assignment) return refusal("Your FXN list has no keeper yet on this wallet.", "a payment through a keeper, which names your keeper", "send yourself the smallest payment first, then swap.");
  const keeperRef = await sha256Hex(assignment);
  const baseList = { pos: head.position + 1, prev: head.cid, keeperRef, balanceBefore: head.balance };
  const clock = pool.clock;
  const nonce = randomNonce();
  const salt = randomHex(16);
  const lockEnd = Math.floor(now / 1000) + 120;
  // The lock ends 120 s after `now`. A review that runs past REVIEW_MAX_MS would put the batch beyond that end, so the signing pass refuses before it signs.
  const buildAt = (s, at) => at - now > REVIEW_MAX_MS ? Promise.reject(new Error(`The review took longer than ${REVIEW_MAX_MS / 1000} s, and the lock was set for a time that is now too close. Nothing was signed. Missing: a review finished within ${REVIEW_MAX_MS / 1000} s. To fix: start the swap again.`)) : dw.buildSwapThroughKeeper({ wire, signer: s, pool: pool.pool, batch: clock.batchFor(at, LOCK_LEAD_MS), side, amountIn, minOut, deadline: lockEnd, nonce, salt, deposit, lockEnd, baseList, baseChain: dw.BASE_CHAIN_ID, now });
  say("reviewing", {});
  let built = null;
  try {
    built = await dw.reviewAndSign({
      who, signer, wireUrl: wire.url, network,
      title: `Swap ${show(amountIn)} through pool ${pool.pool}`,
      description: "Your signature locks the amount and a deposit, then places a sealed order in the next batch. The deposit comes back when you open the order in time.",
      claims: [`evidence pool ${pool.pool}`, `evidence amount ${amountIn} base units`, `evidence least ${minOut} base units out`],
      manifest: { schema: "dense-wire.keeper-swap/1", pool: pool.pool, side, sender: signer.pubHex, amountIn: amountIn.toString(), minOut: minOut.toString(), deposit: deposit.toString(), lockEnd, nonce, at: now },
      facts: [
        { label: "Pool", value: pool.pool }, { label: "You pay", value: `${show(amountIn)} (${amountIn} base units)` },
        { label: "Deposit", value: `${show(deposit)}, returned when you open the order in time` }, { label: "Least you accept", value: `${minOut} base units of the pool's token` },
        { label: "Lock ends", value: `second ${lockEnd}` },
        { label: "Also signed", value: "your sealed order and its commit for the first batch your lock can still make. Their bytes follow from the lock below and the batch number, which is not known until the lock is final." },
      ],
      configuration: "dense-wire keeper grammar · KNLOCK1, KKPINT1",
      action: "keeper.swap", scope: "fxn.swap", denies: "scope does not authorize any other amount, pool or side",
      run: (s) => buildAt(s, Date.now()),
    });
  } catch (error) {
    return refusal(error && error.message ? error.message : "The review did not finish.", "an approved review", "start the swap again.", true);
  }
  if (!built || built.kind !== "ok") return built || refusal("The swap could not be built.", "a built swap", "start the swap again.");

  const wallet = gate.wallet;
  await wallet.refresh([wire]).catch(() => null);
  for (const [i, lock] of built.locks.entries()) {
    say("locking", { amount: show(amountIn), batch: built.batch });
    // Audit 5 F8: the lock is a signed record at a position on the trader's FXN list, so its bytes are held before they leave (the slot is
    // `sendOnList`'s own), and a refused or lost send cannot lead to a second, different record at that position.
    try { holdSigned({ network, pubHex: signer.pubHex, chain: `keeper-${chainBoxOf("defxn")}`, pos: baseList.pos + i, text: lock.record }); }
    catch (held) { return refusal(held.failure || held.message, held.missing || "the record sent before at this position", held.remedy || "resend the held record", false); }
    const sent = await wire.keeperSend(lock.record);
    if (sent.kind !== "ok") return refusal(`Your keeper refused lock ${i + 1}: ${sent.failure}.`, sent.missing, `${sent.remedy} Nothing traded.`, false);
    say("waiting-lock", {});
    const verdict = await wallet.check({ record: lock.record, path: sent.path, receipt: sent.receipt, assignment, head: null });
    if (!verdict.final) return refusal(`Lock ${i + 1} is not final on this wallet's check (${verdict.code || verdict.kind}).`, "a lock this wallet proves final", "wait a minute and swap again; the lock frees itself when it ends.", false);
  }
  const batch = built.batch;
  if (!clock.commitOpen(batch, Date.now())) return { ...refusal(describeSwapStep("missed", { batch, lockEnd }), "a commit sent a margin before the batch edge", "swap again; the lock frees itself when it ends.", false), kind: "missed" };
  say("committing", { batch });
  const commit = await sendAct(wire, network, built.commitLine);
  if (commit.kind !== "ok") return commit;
  const edgeMs = clock.edgeSecs(batch) * 1000;
  say("waiting-reveal", { batch, seconds: Math.max(0, Math.ceil((edgeMs - Date.now()) / 1000)) });
  await sleep(clock.revealAtMs(batch) - Date.now());
  say("revealing", { batch });
  // The seal is due in [edge, edge + margin]. A reveal that beats it is refused, so it goes again every REVEAL_RETRY_MS while the window is open.
  let reveal = null;
  while (clock.revealOpen(batch, Date.now())) {
    reveal = await sendAct(wire, network, built.revealLine);
    if (reveal.kind === "ok") break;
    await sleep(REVEAL_RETRY_MS);
  }
  if (!reveal || reveal.kind !== "ok") return { ...refusal("The reveal did not get in before its window closed" + (reveal && reveal.failure ? `: ${reveal.failure}` : "") + ". Your deposit is forfeit.", "a reveal the keeper receipts before the deadline", "swap again; the lock frees itself when it ends.", false), kind: "missed" };
  say("waiting-result", { batch });
  const due = (clock.edgeSecs(batch) + clock.revealSecs + clock.marginSecs) * 1000;
  let result = { kind: "none" };
  for (let tries = 0; tries < 20 && result.kind === "none"; tries += 1) {
    await sleep(Math.max(500, Math.min(1000, due - Date.now())));
    result = await readSwapResult(wire, pool, batch, network);
  }
  if (result.kind === "refused") return result;
  const status = swapStatus(result);
  if (result.kind === "signed") say("result-signed", { batch });
  return { kind: "ok", keeper: true, batch, result, status };
}
