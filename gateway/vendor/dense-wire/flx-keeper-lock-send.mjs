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
import { chainBoxOf, keeperFeeOwed, sendOnList } from "./flx-native-transfer.mjs";
import { readLaunchPrice } from "./flx-launch-blobs.mjs";
import { REGISTRY_BOND_LOCK_SECS, registryBondLockTerms } from "./flx-native-locks.mjs";

/**
 * Lock `amount` NATIVE on the sender's keeper list for `chainId` and read its finality.
 *   wire        a WireClient on the list's keeper (`keeperHead`, `keeperSend`)
 *   keeper      `{ keeper, bondRef }` from `DirectoryLane.keepersOn`; assignment is the list's KKEEP1 once open
 *   beneficiary, deadline (unix seconds), purpose, amount, subject   as `buildKeeperLockRecord` takes them
 *   fee / feeRule   the fee, or the network's rule to pay the least it owes
 *   review      the page's own screen (required); it is shown the exact text that is signed
 *   wallet      an `openKeeperWallet` result; wires (optional) are asked once for the directory when it is behind the receipt
 * -> { kind: "ok", record, cid, assignment, proof, verdict, final } | the keeper's refusal { kind: "refused", failure, missing, remedy, step }
 * `final` is true only when `verdict.kind === "proven"`. A lock the keeper took but the wallet cannot prove yet is `ok` with `final: false`.
 */
export async function lockThroughKeeper(wire, { signer, network, chainId, keeper, assignment = null, openingBalance = 0n, beneficiary, deadline, purpose, amount, subject, fee = null, feeRule = null, review, wallet = null, wires = [], now = Date.now() }) {
  const sent = await sendOnList(wire, {
    signer, network, chainId, keeper, assignment, openingBalance, review, now, fee, feeRule, kind: "KKNLOCK1",
    build: async (s, d) => ({ text: (await buildKeeperLockRecord({ signer: s, chain: chainId, beneficiary, deadline, purpose, amount, list: { pos: d.pos, prev: d.prev, keeperRef: d.keeperRef, balanceBefore: d.balanceBefore }, fee: d.fee, subject, now })).record }),
    owedOn: (rule, bytes) => keeperFeeOwed(rule, bytes, amount),
    facts: { beneficiary, deadline, purpose, amount: BigInt(amount) },
  });
  if (sent.kind !== "ok") return sent;
  const cid = await sha256(sent.record);
  if (!wallet) return { ...sent, cid, verdict: { kind: "pending", code: "NoWallet", failure: "This page holds no keeper wallet to check the receipt." }, final: false };
  let verdict = await wallet.check(sent.proof);
  // A directory behind the receipt's head is the common first answer on a fresh page: fold what the nodes hold past it once, then ask again.
  if (verdict.kind === "held" && verdict.code === "DirectoryBehind" && wires.length) {
    await wallet.refresh(wires);
    verdict = await wallet.check(sent.proof);
  }
  return { ...sent, cid, verdict, final: verdict.kind === "proven" };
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

/** Who keeps the sender's list for `chainId` and what names them: `{ keeper, assignment }`. An open list gives its own `KKEEP1` (position 0,
 *  `KEEP_FETCH`); a new list gives the first keeper the wallet's directory holds for the chain, and no assignment (`sendOnList` opens the list).
 *  A refusal by name when the directory holds no keeper for the chain. */
export async function keeperForList(wire, wallet, pubHex, chainId) {
  const head = await wire.keeperHead(pubHex);
  if (head.kind === "head") {
    const first = await wire.keeperFetch(pubHex, 0);
    if (first.kind === "ok") return { keeper: null, assignment: first.record };
    return { refused: { kind: "refused", failure: "The list is open and this node would not give its first record, the KKEEP1.", missing: "the list's KKEEP1 (KEEP_FETCH list, position 0)", remedy: "ask the list's keeper, or another node that holds it" } };
  }
  const picked = wallet?.lane?.keepersOn(chainBoxOf(chainId))?.[0];
  if (!picked) return { refused: { kind: "refused", failure: `This wallet's directory holds no keeper for ${chainId}.`, missing: "a bonded keeper for the chain in the keeper directory", remedy: "refresh the directory from a node, or wait for a keeper to be bonded" } };
  return { keeper: picked, assignment: null };
}

/** `lockThroughKeeper` with the keeper, the list's `KKEEP1` and the fee rule all read here. The call a page makes. */
export async function lockOnKeeperList(wire, { signer, network, chainId = "defxn", wallet, wires = [wire], ...lock }) {
  const who = await keeperForList(wire, wallet, signer.pubHex, chainId);
  if (who.refused) return who.refused;
  return lockThroughKeeper(wire, { signer, network, chainId, keeper: who.keeper, assignment: who.assignment, feeRule: await feeRuleOf(wire), wallet, wires, ...lock });
}

/** The registry bond a resolver launch cites as C[6], locked on the sender's keeper list: the amount is the node's `LAUNCH_PRICE` bond, the terms are
 *  `registryBondLockTerms` (the old door's lock has the same terms), the record and the finality read are `lockOnKeeperList`. Deploy's page and
 *  bundle-deploy's CLI both call this. -> `lockOnKeeperList`'s result plus `amount` and `deadline`; `cid` is the C[6]. */
export async function lockRegistryBondOnList(wire, { signer, network, wallet, wires = [wire], review, nowSec = Math.floor(Date.now() / 1000), deadlineSecs = REGISTRY_BOND_LOCK_SECS }) {
  const bond = (await readLaunchPrice(wire)).resolver?.bond;
  if (typeof bond !== "bigint" || bond <= 0n) return { kind: "refused", failure: "The node's LAUNCH_PRICE names no registry bond.", missing: "a LAUNCH_PRICE_ROW resolver registry-bond line", remedy: "ask a node of the current build. Nothing was signed." };
  const terms = registryBondLockTerms({ launcher: signer.pubHex, bond, nowSec, deadlineSecs });
  const out = await lockOnKeeperList(wire, { signer, network, chainId: terms.chain, wallet, wires, review, now: nowSec * 1000, beneficiary: terms.beneficiary, deadline: terms.deadline, purpose: terms.purpose, amount: terms.amount });
  return out.kind === "ok" ? { ...out, amount: terms.amount, deadline: terms.deadline } : out;
}

/** True when `pubHex` has a keeper list on this node (`KEEP_HEAD` answers a head). The audit fix (kv1-audit-fix 39bec887, finding 2) refuses a seat-form
 *  `KNLOCK1` only for a key the genesis set opened a list for; every other key's value is on the fold and its lock keeps the old path, by rule. A page
 *  locks on the keeper list exactly when this is true on a network with a directory root. */
export async function holdsKeeperList(wire, pubHex) {
  const head = await wire.keeperHead(pubHex).catch(() => ({ kind: "error" }));
  return head.kind === "head";
}
