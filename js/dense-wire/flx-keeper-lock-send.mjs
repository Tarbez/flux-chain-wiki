// The ONE way a page locks value on a keeper list and learns whether the lock is final.
// Layer: app (the page half of K29, lane keeper-lanes). Native Web Crypto only; no JSON on the wire.
// A registry bond, a chain launch's fee and a name's rent all cite a KNLOCK1 on the sender's keeper list. The old door's lock record
// (`buildNativeLock` on the base list) cannot hold keeper value, so these pages send the lock by `KEEP_SEND`. The list opening, the
// review, the hold and the fee step are `sendOnList` (`flx-native-transfer.mjs`), the same code a payment uses; the record is
// `buildKeeperLockRecord` (`flx-keeper-lock-builders.mjs`), the one lock builder. This file adds only the finality read.
//
// A lock is final only when the wallet's own check of the keeper's receipt says proven (`wallet.check`). A caller that cites the
// lock (a launch's C[6], a rent's KDOMRENT1) goes on only when `final` is true.

import { buildKeeperLockRecord } from "./flx-keeper-lock-builders.mjs";
import { chainBoxOf, keeperFeeOwed, keptAssignment, laneCreditsFor, MAX_KEEPER_CREDITS, sendOnList } from "./flx-native-transfer.mjs";
import { checkCatchingUp, readProofLine, withPins } from "./flx-finality-proof.mjs";
import { readKeyCredits } from "./flx-key-credits.mjs";
import { readLaunchPrice } from "./flx-launch-blobs.mjs";
import { REGISTRY_BOND_LOCK_SECS, registryBondLockTerms } from "./flx-native-locks.mjs";

/**
 * Lock `amount` NATIVE on the sender's keeper list for `chainId` and read its finality.
 *   wire        a WireClient on the list's keeper (`keeperHead`, `keeperSend`)
 *   keeper      `{ keeper, bondRef }` from `DirectoryLane.keepersOn`; assignment is the list's KKEEP1 once open
 *   beneficiary, deadline (unix seconds), purpose, amount, subject   as `buildKeeperLockRecord` takes them
 *   fee / feeRule   the fee, or the network's rule to pay the least it owes
 *   credits     proofs `{ record, path, receipt }` of unspent credits paid to the signer on this chain; the lock cites them (a key paid only by credits has an empty list)
 *   waitForPins true waits for the lock's pins when it is above the keeper's instant cap, then reads the receipt again
 *   review      the page's own screen (required); it is shown the exact text that is signed
 *   wallet      an `openKeeperWallet` result; wires (optional) are asked once for the directory when it is behind the receipt
 * -> { kind: "ok", record, cid, assignment, proof, verdict, final } | the keeper's refusal { kind: "refused", failure, missing, remedy, step }
 * `final` is true only when `verdict.kind === "proven"`. A lock the keeper took but the wallet cannot prove yet is `ok` with `final: false`.
 */
export async function lockThroughKeeper(wire, { signer, network, chainId, keeper, assignment = null, openingBalance = 0n, beneficiary, deadline, purpose, amount, subject, fee = null, feeRule = null, credits = [], review, wallet = null, wires = [], waitForPins = false, now = Date.now }) {
  const sent = await sendOnList(wire, {
    signer, network, chainId, keeper, assignment, openingBalance, review, now, fee, feeRule, kind: "KKNLOCK1", cited: credits,
    // `d.now` is the time read when the review is approved (stamp at signature, `sendOnList`), so a slow review cannot age the lock.
    build: async (s, d) => ({ text: (await buildKeeperLockRecord({ signer: s, chain: chainId, beneficiary, deadline, purpose, amount, list: { pos: d.pos, prev: d.prev, keeperRef: d.keeperRef, balanceBefore: d.balanceBefore }, fee: d.fee, subject, credits, now: d.now })).record }),
    owedOn: (rule, bytes) => keeperFeeOwed(rule, bytes, amount),
    facts: { beneficiary, deadline, purpose, amount: BigInt(amount) },
  });
  if (sent.kind !== "ok") return sent;
  const cid = await sha256(sent.record);
  if (!wallet) return { ...sent, cid, verdict: { kind: "pending", code: "NoWallet", failure: "This page holds no keeper wallet to check the receipt." }, final: false };
  let verdict = await checkCatchingUp(wallet, () => wallet.check(sent.proof), wires);
  // `waitForPins`: a lock above the keeper's instant cap is final only once K named pinners hold its batch, and the wallet reads that from their hold statements (`withPins`).
  // The caller that needs the lock final (the DAO page's stake) asks this call to wait for the copies (`waitForCopies`) and read the statements, so a lock of 10,000 FXN does not
  // end as "cannot prove it final yet" (second UI check rerun, 2026-11-09). The read is tried every 2 s for a minute, as the wallet check of the smoke test does.
  if (waitForPins && verdict.kind === "above-cap" && (await waitForCopies(wire))) {
    for (let tries = 0; tries < 30; tries += 1) {
      verdict = await checkCatchingUp(wallet, async () => wallet.check(await withPins(wire, sent.proof)), wires);
      if (verdict.final === true || verdict.kind !== "above-cap") break;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  // A lock above the keeper's instant cap (a launch fee past a foundation bond) waits for its copies: the wallet cannot prove it yet, and `waitsForCopies`
  // tells the caller to wait for the pin (`waitForCopies`) before it cites the lock.
  return { ...sent, cid, verdict, final: verdict.kind === "proven", waitsForCopies: verdict.kind === "above-cap" };
}

/** Waits until the keeper that took a record has nothing open (`KEEP_STATUS` open value 0): its hold statements have come, which is the pin of the
 *  segment that carried the record. This is the node's word, read as the signal to go on; the node itself judges the lock again when the stake cites it.
 *  -> true when the open value fell to 0 within `tries` seconds. */
export async function waitForCopies(wire, { tries = 120, pause = 1000 } = {}) {
  for (let i = 0; i < tries; i += 1) {
    const f = String(await wire.send("KEEP_STATUS\t")).trim().split("\t");
    if (f[0] === "KEEP_STATUS" && f[6] === "0") return true;
    await new Promise((r) => setTimeout(r, pause));
  }
  return false;
}

async function sha256(text) {
  const d = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The fee rule in force, `{ feefloor, feebyte, feevalue }` (bigint), from the node's `NETPARAMS` rows. A row the node does not list reads 0,
 *  which `keeperFeeOwed` takes as no fee for that part. */
export async function feeRuleOf(wire) {
  const rule = { feefloor: 0n, feebyte: 0n, feevalue: 0n };
  for (const line of String(await wire.send("NETPARAMS\t")).split("\n")) {
    const f = line.split("\t");
    if (f[0] === "NETPARAM" && Object.hasOwn(rule, f[1]) && /^[0-9]+$/.test(f[2] ?? "")) rule[f[1]] = BigInt(f[2]);
  }
  return rule;
}

/** Who keeps the sender's list for `chainId` and what names them: `{ keeper, assignment }`. `wires` are asked for the directory when the wallet holds no keeper yet. An open list gives its own `KKEEP1` (position 0,
 *  `KEEP_FETCH`); a new list gives the first keeper the wallet's directory holds for the chain, and no assignment (`sendOnList` opens the list).
 *  A refusal by name when the directory holds no keeper for the chain. */
export async function keeperForList(wire, wallet, pubHex, chainId, wires = [wire]) {
  const head = await wire.keeperHead(pubHex);
  if (head.kind === "head") {
    // The one read-back of a list's KKEEP1 (`keptAssignment`): a record the node serves is kept only when this key signed it.
    const first = await keptAssignment(wire, pubHex, chainBoxOf(chainId));
    if (first) return { keeper: null, assignment: first };
    return { refused: { kind: "refused", failure: "The list is open and this node would not give its first record, the KKEEP1, signed by this key.", missing: "the list's KKEEP1 (KEEP_FETCH list, position 0)", remedy: "ask the list's keeper, or another node that holds it" } };
  }
  let picked = wallet?.lane?.keepersOn(chainBoxOf(chainId))?.[0];
  // A page's wallet starts with no directory entries: it folds them from a node (`wallet.refresh`) before it names a keeper. Without this a key that has no list yet
  // (a key paid only by credits) was refused "no keeper for the chain" on the DAO page, though the directory held five (second UI check rerun, 2026-11-09).
  if (!picked && typeof wallet?.refresh === "function") {
    await wallet.refresh(wires).catch(() => null);
    picked = wallet.lane.keepersOn(chainBoxOf(chainId))?.[0];
  }
  if (!picked) return { refused: { kind: "refused", failure: `This wallet's directory holds no keeper for ${chainId}.`, missing: "a bonded keeper for the chain in the keeper directory", remedy: "refresh the directory from a node, or wait for a keeper to be bonded" } };
  return { keeper: picked, assignment: null };
}

/** The unspent credits `pubHex` holds on `chainBox` as proofs a record can cite, oldest first, as many as `need` takes beyond `balance`: `{ record, path, receipt }` from
 *  `KEEP_RECEIVED` (`flx-key-credits.mjs`), each row's `FPROOF` line read by `readProofLine`. A credit whose batch the node no longer holds has no proof and is left out.
 *  `bytesFor(n)` is the size a record citing n credits takes (its fee depends on it), `feeRule` the network's rule; with no rule the fee is not counted.
 *  When every credit together still falls short, all of them are returned and the builder names the shortfall. A node that does not answer `KEEP_RECEIVED` gives none. */
export async function creditsToCite(wire, { pubHex, chainBox, balance = 0n, amount, feeRule = null, bytesFor = (n) => 800 + 140 * n }) {
  const read = await readKeyCredits(wire, pubHex, { chain: chainBox, maxPages: 4 }).catch(() => null);
  const proofs = [];
  if (read && !read.refusal && !read.unreadable) {
    for (const credit of read.credits) {
      const proof = credit.proofLine ? readProofLine(credit.proofLine) : null;
      if (proof) proofs.push({ cite: { record: proof.record, path: proof.path, receipt: proof.receipt }, amount: credit.amount });
    }
  }
  // A fold leg's payout (a sale, a claim) is a lane credit: a digest pair the keeper holds, cited without a proof path (`citedCredits` reads `lane`).
  for (const lane of await laneCreditsFor(wire, pubHex, chainBox).catch(() => [])) proofs.push({ cite: lane, amount: lane.amount });
  const need = (n) => BigInt(amount) + (feeRule ? keeperFeeOwed(feeRule, bytesFor(n), amount) : 0n);
  let have = BigInt(balance);
  for (let n = 0; n <= proofs.length && n <= MAX_KEEPER_CREDITS; n += 1) {
    if (have >= need(n)) return proofs.slice(0, n).map((p) => p.cite);
    if (n < proofs.length) have += proofs[n].amount;
  }
  return proofs.slice(0, MAX_KEEPER_CREDITS).map((p) => p.cite);
}

/** `lockThroughKeeper` with the keeper, the list's `KKEEP1`, the fee rule and the credits to cite all read here. The call a page makes. A key whose value is credits only
 *  (no list head) opens its list first (`sendOnList`), and the lock at position 1 cites the credits it spends. */
export async function lockOnKeeperList(wire, { signer, network, chainId = "defxn", wallet, wires = [wire], credits = null, ...lock }) {
  const who = await keeperForList(wire, wallet, signer.pubHex, chainId, wires);
  if (who.refused) return who.refused;
  const feeRule = await feeRuleOf(wire);
  let cited = credits;
  if (cited === null) {
    const chainBox = chainBoxOf(chainId);
    const head = await wire.keeperHead(signer.pubHex, chainBox === chainBoxOf("defxn") ? null : chainBox);
    cited = await creditsToCite(wire, { pubHex: signer.pubHex, chainBox, balance: head.kind === "head" ? head.balance : 0n, amount: lock.amount, feeRule });
  }
  return lockThroughKeeper(wire, { signer, network, chainId, keeper: who.keeper, assignment: who.assignment, feeRule, wallet, wires, credits: cited, ...lock });
}

/** The registry bond a resolver launch cites as C[6], locked on the sender's keeper list: the amount is the node's `LAUNCH_PRICE` bond, the terms are
 *  `registryBondLockTerms` (the old door's lock has the same terms), the record and the finality read are `lockOnKeeperList`. Deploy's page and
 *  bundle-deploy's CLI both call this. -> `lockOnKeeperList`'s result plus `amount` and `deadline`; `cid` is the C[6].
 *  `nowSec` starts the lock's term (its deadline) only. The record's own time (M) is `now`, a clock read when the review is approved
 *  (stamp at signature, `sendOnList`); a number pins it for a test or a replay. Until 2026-11-10 M was `nowSec * 1000`, taken before
 *  the review, so a person who read the Deploy page's review for over 10 s was refused by the node's stamp window. */
export async function lockRegistryBondOnList(wire, { signer, network, wallet, wires = [wire], review, nowSec = Math.floor(Date.now() / 1000), now = Date.now, deadlineSecs = REGISTRY_BOND_LOCK_SECS }) {
  const bond = (await readLaunchPrice(wire)).resolver?.bond;
  if (typeof bond !== "bigint" || bond <= 0n) return { kind: "refused", failure: "The node's LAUNCH_PRICE names no registry bond.", missing: "a LAUNCH_PRICE_ROW resolver registry-bond line", remedy: "ask a node of the current build. Nothing was signed." };
  const terms = registryBondLockTerms({ launcher: signer.pubHex, bond, nowSec, deadlineSecs });
  const out = await lockOnKeeperList(wire, { signer, network, chainId: terms.chain, wallet, wires, review, now, beneficiary: terms.beneficiary, deadline: terms.deadline, purpose: terms.purpose, amount: terms.amount });
  return out.kind === "ok" ? { ...out, amount: terms.amount, deadline: terms.deadline } : out;
}

/** True when `pubHex` holds value on a keeper list on this node: its list is open (`KEEP_HEAD` answers a head), or it has unspent credits on `chainId` (`KEEP_RECEIVED`).
 *  A credit is value on a list before the list is opened, and the door refuses a seat-form `KNLOCK1` for such a key exactly as for an open list
 *  (`locker_value_is_on_a_list`, `chain_server_admission_door.rs`; audit finding 48). The first version asked only the head, so a key funded by a payment alone
 *  took the seat-form lock and was refused "would spend value its keeper list already holds" (second UI check, 2026-11-09). A page locks on the keeper list
 *  exactly when this is true on a network with a directory root. */
export async function holdsKeeperList(wire, pubHex, chainId = "defxn") {
  const head = await wire.keeperHead(pubHex).catch(() => ({ kind: "error" }));
  if (head.kind === "head") return true;
  const read = await readKeyCredits(wire, pubHex, { chain: chainBoxOf(chainId), maxPages: 1 }).catch(() => null);
  if (read && !read.refusal && !read.unreadable && (read.credits.length > 0 || read.held > 0)) return true;
  // A fold leg's payout (a sale, a claim) is a lane credit on the list too, before the list is opened.
  return (await laneCreditsFor(wire, pubHex, chainBoxOf(chainId)).catch(() => [])).length > 0;
}
