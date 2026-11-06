/* The pool batch clock, once. Layer: app (a page's reading of a pool's rules; the rules are the resolver's, `pool_keeper.rs`
   `PoolRules`, and the kernel never reads this file).

   Why it is its own file: the trade screen in the account wallet and the launchpad's pool trades both have to know which batch a
   commit goes in and when the reveal is due. Two copies would drift by a second and a trader would forfeit a deposit for it. The
   launchpad pins this file by hash (its vendor-pins.tsv) and never edits it.

   The numbers are the owner's pick 2 of 2026-11-05 (docs/design/FXN_KEEPERS.md K6.2): a batch every 2 s with a 1 s clock margin.
   On a network they are netparams (`poolbatchsecs`, `poolclockdelta`, `poolrevealsecs`, `poolrevealdeposit`) that a pool reads once,
   at the `M` of its naming KKEEP1. This page cannot read the netparams yet, so `POOL_CLOCK_DEFAULTS` stands in, and a pool whose
   node reports other numbers passes them as `params`. Exports only; no top-level work. */

/** The owner's pick, in seconds, and the deposit in FXN as typed (the page parses it at the node's decimals). */
export const POOL_CLOCK_DEFAULTS = Object.freeze({ batchSecs: 2, marginSecs: 1, revealSecs: 2, depositFxn: "0.01" });
/** After the edge, the first try of a reveal, in ms: one keeper tick and a margin for the network. */
export const REVEAL_FIRST_TRY_MS = 300;
/** How long a lock may run past a batch's edge, in seconds (FXN_KEEPERS.md K6.2: "within 600 s of the edge"). */
export const LOCK_HORIZON_SECS = 600;

function refuse(failure, missing, remedy) {
  return Object.assign(new Error(`${failure} Missing: ${missing}. To fix: ${remedy}`), { failure, missing, remedy });
}

/** The clock of one pool, from the `M` (unix milliseconds) of its naming KKEEP1. Batch 0 opens at the next whole second after `M`
 *  (`PoolRules::founded`: `(M + 999) / 1000`). Throws a named refusal when the numbers leave no room (`PoolRules::check`: T at
 *  twice the margin or more, D above the margin). */
export function poolClock(namingM, params = {}) {
  const { batchSecs, marginSecs, revealSecs } = { ...POOL_CLOCK_DEFAULTS, ...params };
  const m = Number(namingM);
  if (!Number.isSafeInteger(m) || m <= 0) throw refuse("The pool's naming has no readable time.", "a naming KKEEP1 whose M is a time in milliseconds", "ask the node for KOBJ_LANES again");
  if (!(batchSecs >= 2 * marginSecs) || !(revealSecs > marginSecs)) throw refuse(`This clock has no room: a batch of ${batchSecs} s, a margin of ${marginSecs} s and a reveal window of ${revealSecs} s.`, "a batch of at least twice the margin and a reveal window above the margin", "use the numbers the network's netparams hold");
  const startSecs = Math.floor((m + 999) / 1000);
  const edgeSecs = (batch) => startSecs + (batch + 1) * batchSecs;
  const clock = {
    startSecs, batchSecs, marginSecs, revealSecs,
    /** The second batch `b` stops taking commits and its seal is due. */
    edgeSecs,
    /** The last second a reveal of batch `b` may be receipted. */
    revealDeadlineSecs: (batch) => edgeSecs(batch) + revealSecs,
    /** The batch taking commits at `nowMs`, or null before the pool opens. */
    batchAt(nowMs) {
      const since = nowMs - startSecs * 1000;
      return since < 0 ? null : Math.floor(since / (batchSecs * 1000));
    },
    /** The first batch a commit built now can still make: its edge is at least `leadMs` plus the margin away, so the commit lands
     *  before the edge even if this machine's clock is a margin off. `leadMs` is the time the locks need to become final. */
    batchFor(nowMs, leadMs) {
      const open = clock.batchAt(nowMs + leadMs + marginSecs * 1000);
      return open === null ? 0 : open;
    },
    /** When a lock for batch `b` should end, in seconds: past the reveal deadline, one more batch and the margin, which is when a
     *  void batch frees it (`PoolSlot` forgets a lane after `reveal_deadline + T + delta`). */
    lockEndSecs: (batch) => edgeSecs(batch) + revealSecs + batchSecs + marginSecs + 1,
    /** When the first reveal goes out: just after the edge, one keeper tick (200 ms, `POOL_TICK`) and a little more. The seal lands in
     *  [edge, edge + margin], so a reveal that arrives before it is refused and the caller sends it again (`revealOpen` says until
     *  when). Waiting the whole margin instead would leave `revealSecs - margin` for the retry, which is 1 s on the owner's pick. */
    revealAtMs: (batch) => edgeSecs(batch) * 1000 + REVEAL_FIRST_TRY_MS,
    /** Whether a commit sent at `nowMs` still lands in batch `b` with the margin to spare. */
    commitOpen: (batch, nowMs) => nowMs + marginSecs * 1000 <= edgeSecs(batch) * 1000,
    /** Whether a reveal sent at `nowMs` is inside batch `b`'s window: after the edge, and a margin before the deadline so the
     *  keeper receipts it in time by its own clock (`PoolRules` pinner relay rule). */
    revealOpen: (batch, nowMs) => nowMs >= edgeSecs(batch) * 1000 && nowMs + marginSecs * 1000 <= (edgeSecs(batch) + revealSecs) * 1000,
  };
  if (clock.lockEndSecs(0) - edgeSecs(0) > LOCK_HORIZON_SECS) throw refuse("The lock would run past the lane's horizon.", `a lock ending within ${LOCK_HORIZON_SECS} s of the edge`, "use a shorter reveal window");
  return clock;
}
