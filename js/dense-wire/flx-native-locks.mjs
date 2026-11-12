// One FXN (owner ruling 2026-10-27, docs/design/one-fxn.md): native FXN locks, built and read in a browser.
//
// For whoever builds a page that spends native FXN through a lock: a launch's buy (purpose `buy`, step 4), a name
// purchase (purpose `name`, step 6), or a refund of either after its deadline. JS port of `src/native_locks.rs`:
// `build_lock` and `build_refund` byte for byte, and `read` for the record kinds a page needs back.
//
// A lock record is a `chain::resolver_record` on the kernel chain `nlocks` (so it rides the signer's BASE list, the
// one `HEAD <key>` answers without a chain), `K` its kind, `C[1]` hex of UTF-8 of its payload:
//
//   KNLOCK1    locker      <chain> TAB <amount> TAB <beneficiary key> TAB <deadline> TAB <purpose>
//   KNREFUND1  locker      <lock cid> TAB <amount>          (M at or after the lock's deadline)
//
// The record's CID is sha256 of its signed text. The node submits it as `RESOLVER_RECORD<TAB><text>` and answers
// `OK<TAB><cid>` or `ERR<TAB><code><TAB><failure. Missing: ... To fix: ...>`. A new record must be stamped within the
// node's clock skew (seconds, not milliseconds).
//
// Two things a page must check itself, because the node admits the record either way:
//   * A lock whose locker lacks the FXN is admitted and holds NOTHING (the ledger moved nothing). Read what it holds
//     (`lockHeld`) before naming it anywhere.
//   * A lock's holder has no key. Its FXN leaves only by the rule of its purpose (a buy's fill, a name's purchase) or
//     by the locker's refund from its deadline on.
//
// `signer` is `{ pubHex, signText(text) -> hex signature }` (flx-identity-bridge.mjs). `send(line)` resolves with the
// node's reply frame (WireClient._send, or any line transport). Amounts are BigInt or whole numbers; replies are BigInt.
//
// Exports only; no top-level work. Native Web Crypto only.

import { MAX_AMOUNT } from "./flx-amount.mjs";
import { networkCovered, resolverRecordBody, isChainIdShape } from "./flx-builders.mjs";
import { sha256Hex } from "./flx-crypto.mjs";
import { verifyEd25519 } from "./flx-ed25519.mjs";
import { utf8OfHex } from "./flx-dumb-parser.mjs";
import { readLaunchPrice } from "./flx-launch-blobs.mjs";
import * as shadow from "./flx-v1-shadow.mjs";
import { objSendLine } from "./flx-obj-send.mjs";
import { splitRefusalStatement } from "./flx-reply-ok.mjs";
// Migration step 3: this file's box readers, in shadow beside the generated V1 reader.
const SHADOW_DOOR_0 = new shadow.Door("flx-native-locks readNativeLock");
const SHADOW_DOOR_1 = new shadow.Door("flx-native-locks readKeeperLock");

/** `chain::BASE_CHAIN_ID`: the chain whose native FXN the wallet shows (`NATIVE_BALANCE defxn <key>`). */
export const BASE_CHAIN_ID = "defxn";
/** `native_locks::NATIVE_LOCKS_CHAIN`. */
export const NATIVE_LOCKS_CHAIN = "nlocks";
export const KIND_LOCK = "KNLOCK1";
export const KIND_RELEASE = "KNRELEASE1";
export const KIND_REFUND = "KNREFUND1";
export const KIND_PAYOUT = "KNPAYOUT1";
/** `voucher_lock::KIND_VOUCHER_CLOSE`: the receiver files its newest voucher on the lane `obj:vouch:<lock CID>`. */
export const KIND_VOUCHER_CLOSE = "KNVCLOSE1";
/** `native_locks::PURPOSE_MAX`. */
export const PURPOSE_MAX = 32;
/** The purposes `native_locks.rs` and `native_swap.rs` name. */
export const PURPOSE = Object.freeze({
  STAKE: "stake",
  BOND: "bond",
  NAME: "name",
  BUY: "buy",
  METER: "meter",
  KEEP: "keep",
  POOL: "pool",
  BOUNTY: "bounty",
  CREATOR_BOND: "creator-bond",
  RENT: "rent",
  /** `native_locks::PURPOSE_REGISTRY_BOND` (round 14): the bond a third-party resolver id holds; its launch cites it as C[6]. */
  REGISTRY_BOND: "registry-bond",
  /** `native_locks::PURPOSE_LAUNCH_FEE` (round 14): a chain launch's fee, paid to the network fund by the launch. */
  LAUNCH_FEE: "launch-fee",
  /** `native_locks::PURPOSE_VOUCHER` (K27.3): one receiver, paid by vouchers a named device signs. */
  VOUCHER: "voucher",
});
/** How long a registry bond's lock runs before its locker may refund it: past the launch that cites it. While the id
 *  lives its launch holds the lock, so no refund comes before the id expires, whatever the deadline. */
export const REGISTRY_BOND_LOCK_SECS = 86_400;
/** How long a buy's lock outlives its intent. The node needs the lock's deadline strictly after the intent's
 *  (`native_swap::CODE_LOCK_ENDS_TOO_SOON`); past that, a longer margin only delays the refund of a lock no fill spent. */
export const BUY_LOCK_MARGIN_SECS = 60;

const KEY64 = /^[0-9a-f]{64}$/;
/** The largest amount one lock may hold: the ledger's largest balance, i128::MAX base units (2026-10-29: the ledger
 *  is 128-bit, so a bridged 18-decimal coin fits; it was i64::MAX). */
const I64_MAX = MAX_AMOUNT;

function refuse(failure, missing, remedy) {
  return Object.assign(new Error(`${failure}. Missing: ${missing}. To fix: ${remedy}`), { failure, missing, remedy });
}

function wholeAmount(value, what) {
  let n;
  try {
    n = BigInt(value);
  } catch {
    throw refuse(`${what} ${JSON.stringify(String(value))} is not a whole number`, `${what} as a whole number of base units above zero`, "pass a positive integer or BigInt");
  }
  if (n <= 0n || n > I64_MAX) throw refuse(`${what} ${n} is out of range`, `${what} from 1 to ${I64_MAX}`, "lock a positive amount");
  return n;
}

/** `pool_escrow_holder(chain)` (flx-cap-custody `fill.rs`): the keyless beneficiary of every buy lock for a launch. */
export function poolEscrowHolder(chainId) {
  return sha256Hex(`pool-escrow:${chainId}`);
}

/** `flx_cap_ledger::lock_holder(cid)`: the ledger holder a lock's FXN sits under (`NATIVE_BALANCE defxn <this>`). */
export function lockHolder(lockCid) {
  return `native-lock:${lockCid}`;
}

/** The payload of a `KNLOCK1`, checked as `native_locks::read` checks it. `nowSec` is the record's `M`. */
export function lockPayload({ chain = BASE_CHAIN_ID, amount, beneficiary, deadline, purpose, device, nowSec }) {
  const units = wholeAmount(amount, "the amount");
  if (!isChainIdShape(chain)) throw refuse(`the chain ${JSON.stringify(chain)} is not a chain id`, "3-32 lowercase letters or digits", `lock on ${BASE_CHAIN_ID}, the base chain`);
  if (!KEY64.test(String(beneficiary))) throw refuse("the beneficiary is not a key", "a 64-hex beneficiary key", "pass the pool escrow (poolEscrowHolder) or the seller's key");
  if (!Number.isSafeInteger(deadline) || !Number.isSafeInteger(nowSec) || deadline <= nowSec) {
    throw refuse(`the deadline ${deadline} is not after the lock's own time ${nowSec}`, "a deadline in whole seconds after M", "set the deadline after now");
  }
  if (typeof purpose !== "string" || purpose.length === 0 || purpose.length > PURPOSE_MAX || !/^[a-z0-9-]+$/.test(purpose)) {
    throw refuse(`the purpose ${JSON.stringify(purpose)} does not read`, `1 to ${PURPOSE_MAX} lowercase letters, digits or -`, "pass one of PURPOSE");
  }
  if (purpose !== PURPOSE.VOUCHER) {
    if (device !== undefined) throw refuse(`a ${purpose} lock names no device`, "the purpose voucher, the only lock with a device", "leave the device out");
    return `${chain}\t${units}\t${beneficiary}\t${deadline}\t${purpose}`;
  }
  if (!KEY64.test(String(device))) throw refuse("the device is not a key", "the 64-hex key of the device that signs this lock's vouchers", "pass the device key the person approved");
  return `${chain}\t${units}\t${beneficiary}\t${deadline}\t${purpose}\t${device}`;
}

async function signed(signer, { pos, prev, kind, payload, nowSec }) {
  if (!Number.isInteger(pos) || pos < 0) throw refuse(`the position ${pos} is not a list length`, "the signer's base-list length from HEAD", "read HEAD <key> just before signing");
  if (!KEY64.test(String(prev))) throw refuse("the previous CID is not 64 hex", "the base list's head CID (or the network root on a first record)", "read HEAD <key> just before signing");
  if (!Number.isSafeInteger(nowSec) || nowSec > 1e11) throw refuse(`M ${nowSec} is not unix seconds`, "the current time in whole seconds", "pass Math.floor(Date.now() / 1000)");
  const body = resolverRecordBody({ pubHex: signer.pubHex, pos, prevCid: prev, resolverChainId: NATIVE_LOCKS_CHAIN, kindMarker: kind, inlinePayload: payload, nowSec });
  const text = `${body}-S${await signer.signText(body)}`;
  return { text, cid: await sha256Hex(text), line: `RESOLVER_RECORD\t${text}` };
}

/** `native_locks::build_lock`: the signer locks `amount` of `chain` for `beneficiary` until `deadline`.
 *  -> `{ text, cid, line }`; `cid` is the lock's id everywhere (a buy's fund_credit, a purchase's C[6]). */
export async function buildNativeLock(signer, { pos, prev, chain = BASE_CHAIN_ID, amount, beneficiary, deadline, purpose, device, nowSec }) {
  const payload = lockPayload({ chain, amount, beneficiary, deadline, purpose, device, nowSec });
  return signed(signer, { pos, prev, kind: KIND_LOCK, payload, nowSec });
}

/** `native_locks::build_refund`: the locker takes `amount` back from `lock`. The node admits it only from the lock's
 *  deadline on, and only stamped after the lock's latest payout. */
export async function buildNativeRefund(signer, { pos, prev, lock, amount, nowSec }) {
  if (!KEY64.test(String(lock))) throw refuse("the lock is not a CID", "the lock record's 64-hex CID", "pass the cid buildNativeLock returned");
  const units = wholeAmount(amount, "the amount");
  return signed(signer, { pos, prev, kind: KIND_REFUND, payload: `${lock}\t${units}`, nowSec });
}

/** What a buy's lock must say (`native_swap::screen_buy`): base chain, purpose `buy`, the launch's pool escrow, at
 *  least `amountIn`, and a deadline strictly after the intent's. Feed the result to `buildNativeLock`.
 *
 *  Retired for new buys (signed resolution, 2026-10-28): a node refuses a new lock-funded buy by name
 *  (`LockFundedBuyRetired`). A buy is one record now: `buildNativeBuyIntentWithSigner` in flx-builders.mjs, whose intent
 *  names its own debit. Kept so pages can still read and refund locks made for buys before. */
export async function buyLockTerms({ chainId, amountIn, intentDeadline, marginSecs = BUY_LOCK_MARGIN_SECS }) {
  if (!isChainIdShape(chainId)) throw refuse(`the launch ${JSON.stringify(chainId)} is not a chain id`, "the launched chain's id", "pick a launched token");
  if (!Number.isSafeInteger(intentDeadline)) throw refuse("the intent has no deadline", "the deadline the intent signs, in seconds", "set the intent's deadline first");
  if (!Number.isSafeInteger(marginSecs) || marginSecs < 1) throw refuse(`a margin of ${marginSecs} s does not end the lock after the intent`, "a margin of at least 1 s", "use BUY_LOCK_MARGIN_SECS");
  return { chain: BASE_CHAIN_ID, amount: wholeAmount(amountIn, "amount_in"), beneficiary: await poolEscrowHolder(chainId), deadline: intentDeadline + marginSecs, purpose: PURPOSE.BUY };
}

/** A name purchase's lock (step 6): the buyer locks exactly the price for the seller, purpose `name`, a deadline after
 *  the purchase will be stamped. The seller then signs the KDOMBUY1 with this lock's CID in C[6]. */
export function nameLockTerms({ sellerKey, price, deadline }) {
  if (!KEY64.test(String(sellerKey))) throw refuse("the seller is not a key", "the seller's 64-hex key (the name's owner, DOM_WHO)", "read the owner with DOM_WHO");
  return { chain: BASE_CHAIN_ID, amount: wholeAmount(price, "the price"), beneficiary: sellerKey, deadline, purpose: PURPOSE.NAME };
}

/** A name's rent lock (`native_locks::PURPOSE_RENT`): the holder locks exactly the rent for the DAO's ops safe
 *  (`DOM_RENT_QUOTE` names it); only the KDOMRENT1 that names the lock pays it out. */
export function rentLockTerms({ opsSafe, amount, deadline }) {
  if (!KEY64.test(String(opsSafe))) throw refuse("the ops safe is not an address", "the ops safe's 64-hex address (DOM_RENT_QUOTE)", "read it with DOM_RENT_QUOTE");
  return { chain: BASE_CHAIN_ID, amount: wholeAmount(amount, "the rent"), beneficiary: opsSafe, deadline, purpose: PURPOSE.RENT };
}

/** A registry bond's lock (`native_locks::PURPOSE_REGISTRY_BOND`): the launcher locks exactly `bond`, the amount the
 *  node's LAUNCH_PRICE names, for itself, purpose `registry-bond`, until `nowSec + deadlineSecs`. */
export function registryBondLockTerms({ launcher, bond, nowSec, deadlineSecs = REGISTRY_BOND_LOCK_SECS }) {
  if (!KEY64.test(String(launcher))) throw refuse("the launcher is not a key", "the launcher's 64-hex key (the signer of the launch)", "lock with the key that signs the launch");
  if (!Number.isSafeInteger(deadlineSecs) || deadlineSecs <= 0) throw refuse("the bond's lock has no time to run", "a deadline after the launch that cites it", "pass deadlineSecs above 0, or leave the default");
  return { chain: BASE_CHAIN_ID, amount: wholeAmount(bond, "the bond"), beneficiary: launcher, deadline: nowSec + deadlineSecs, purpose: PURPOSE.REGISTRY_BOND };
}

/** Round 14 (the Repo/Remote-env prep): the one registry-bond lock builder every resolver product uses (Notify, Games
 *  and Content each built their own with buildNativeLock). Reads the bond from the node (LAUNCH_PRICE's registry-bond
 *  row) and signs the lock at `pos`/`prev`; the caller submits it through its signing guard. -> `{ text, cid, line,
 *  amount }`, `cid` the C[6] its launch cites. Refused by name when the node prices no bond. */
export async function buildRegistryBondLock(signer, wire, { pos, prev, nowSec, deadlineSecs = REGISTRY_BOND_LOCK_SECS }) {
  let price;
  try {
    price = await readLaunchPrice(wire);
  } catch (e) {
    throw refuse(`the node did not price a resolver id (${e?.message ?? e})`, "a LAUNCH_PRICE answer with its registry-bond row", "ask a node of the network the chain launches on, of round 14 or later; nothing was signed");
  }
  const bond = price.resolver?.bond;
  if (typeof bond !== "bigint" || bond <= 0n) throw refuse("the node's LAUNCH_PRICE names no registry bond", "a LAUNCH_PRICE_ROW resolver registry-bond line", "ask a node of round 14 or later; nothing was signed");
  const terms = registryBondLockTerms({ launcher: signer.pubHex, bond, nowSec, deadlineSecs });
  return { ...(await buildNativeLock(signer, { pos, prev, ...terms, nowSec })), amount: bond };
}

/** A voucher lock's terms (K27.3): the payer locks `amount` for one receiver and names the device that signs. Feed the
 *  result to `buildNativeLock`, once. The person approves this one lock, and the device signs each voucher after it. */
export function voucherLockTerms({ receiver, device, amount, deadline }) {
  if (!KEY64.test(String(receiver))) throw refuse("the receiver is not a key", "the receiver's 64-hex key", "ask the receiver for its key");
  return { chain: BASE_CHAIN_ID, amount: wholeAmount(amount, "the amount"), beneficiary: receiver, deadline, purpose: PURPOSE.VOUCHER, device };
}

/** `flx_cap_keeper::voucher::voucher_body`: the text a device signs. */
function voucherBody(device, lock, total, count) {
  return `G${device}-YVOUCH-V1-C${lock}-T${total}-J${count}`;
}

/** Sign one voucher: `total` is everything paid on this lock so far. `device` is `{ pubHex, signBytes(bytes) -> hex }`.
 *  No keeper sees this line. It goes to the receiver's browser. -> the line. */
export async function buildVoucher(device, { network, lock, total, count }) {
  if (!KEY64.test(String(lock))) throw refuse("the lock is not a CID", "the lock record's 64-hex CID", "pass the cid buildNativeLock returned");
  const units = wholeAmount(total, "the total");
  if (!Number.isSafeInteger(count) || count < 1) throw refuse(`the count ${count} is not a voucher count`, "a whole number from 1", "count this lock's vouchers from 1");
  const body = voucherBody(device.pubHex, lock, units, count);
  return `${body}-S${await device.signBytes(networkCovered(network, new TextEncoder().encode(body)))}`;
}

/** The receiver's check before it gives anything: the lock's device signed this on `network`, the total is above the
 *  last one it holds and at or under the lock. -> `{ total, count }`. `lock` is `readNativeLock`'s row plus its `cid`.
 *  The lock's own proof is checked once, by the caller, before the first voucher. */
export async function checkVoucher(line, { network, lock, lastTotal = 0n }) {
  const m = /^G([0-9a-f]{64})-YVOUCH-V1-C([0-9a-f]{64})-T([1-9][0-9]*)-J([1-9][0-9]*)-S([0-9a-f]{128})$/.exec(String(line ?? ""));
  if (!m) throw refuse("the voucher does not read", "G the device, C the lock, T the total, J the count, then the signature", "ask the payer's device for a new voucher");
  const [, device, lockCid, total, count, signature] = m;
  const units = BigInt(total);
  if (lockCid !== lock.cid || device !== lock.device) throw refuse("the voucher is for another lock or from another device", "a voucher on this lock, signed by the device it names", "accept vouchers only on this lock");
  if (units > lock.amount) throw refuse(`the total ${units} is more than the lock's ${lock.amount}`, "a total at or under the lock", "give nothing for this voucher");
  if (units <= BigInt(lastTotal)) throw refuse(`the total ${units} is not above the last one, ${lastTotal}`, "a total above the newest voucher held", "keep the newest voucher");
  const covered = networkCovered(network, new TextEncoder().encode(voucherBody(device, lockCid, units, count)));
  if (!(await verifyEd25519(device, covered, signature))) throw refuse(`the voucher's signature does not verify on ${network}`, "a voucher its device signed on this network", "give nothing for this voucher");
  return { total: units, count: Number(count) };
}

/** `voucher_lock::build_voucher_close`: the receiver files its newest voucher before the deadline. -> `{ text, cid, line }`,
 *  `line` for the keeper of the lane `obj:vouch:<lock>`. It pays the total to the receiver and the rest to the payer. */
export async function buildVoucherClose(signer, { pos, prev, lock, voucher, nowSec }) {
  if (!KEY64.test(String(lock))) throw refuse("the lock is not a CID", "the lock record's 64-hex CID", "pass the voucher lock's cid");
  const built = await signed(signer, { pos, prev, kind: KIND_VOUCHER_CLOSE, payload: `${lock}\t${voucher}`, nowSec });
  return { ...built, line: objSendLine("vouch", built.text) };
}

/** The locker's refund of a voucher lock, from its deadline on, for the whole amount. Same record as `buildNativeRefund`,
 *  sent to the lane's keeper, because the ordinary door refuses it there. -> `{ text, cid, line }`. */
export async function buildVoucherRefund(signer, { pos, prev, lock, amount, nowSec }) {
  const built = await buildNativeRefund(signer, { pos, prev, lock, amount, nowSec });
  return { ...built, line: objSendLine("vouch", built.text) };
}

/** `native_locks::read` for a lock or a refund: what the signed text says, or null when it is not one. Checks no
 *  signature. `at` is the record's own M. */
export function readNativeLock(text) {
  shadow.firstLetters(SHADOW_DOOR_0, String(text ?? "").trim());
  const blocks = String(text ?? "").trim().split("-");
  const one = (role) => blocks.find((b) => b[0] === role)?.slice(1) ?? null;
  const cs = blocks.filter((b) => b[0] === "C").map((b) => b.slice(1));
  if (one("N") !== NATIVE_LOCKS_CHAIN || cs.length < 2) return null;
  const at = Number(one("M"));
  const signer = one("G");
  if (!Number.isSafeInteger(at) || !KEY64.test(signer ?? "")) return null;
  let payload;
  try {
    payload = utf8OfHex(cs[1]);
  } catch {
    return null;
  }
  const f = payload.split("\t");
  const whole = (s) => (/^\d+$/.test(s ?? "") ? BigInt(s) : null);
  if (one("K") === KIND_LOCK && (f.length === 5 || (f.length === 6 && f[4] === PURPOSE.VOUCHER && KEY64.test(f[5])))) {
    const [chain, amount, beneficiary, deadline, purpose, device] = f;
    if (!isChainIdShape(chain) || whole(amount) === null || !KEY64.test(beneficiary) || !/^\d+$/.test(deadline)) return null;
    if (purpose === PURPOSE.VOUCHER && device === undefined) return null;
    return { kind: "lock", locker: signer, chain, amount: whole(amount), beneficiary, deadline: Number(deadline), purpose, at, ...(device === undefined ? {} : { device }) };
  }
  if (one("K") === KIND_REFUND && f.length === 2 && KEY64.test(f[0]) && whole(f[1]) !== null) {
    return { kind: "refund", locker: signer, lock: f[0], amount: whole(f[1]), at };
  }
  return null;
}

/** The node's answer to `RESOLVER_RECORD<TAB><text>`: `{ kind: "ok", cid }`, or `{ kind: "refused", code, failure,
 *  missing, remedy }`, or `{ kind: "error", raw }` for a line this file cannot read. */
export function parseRecordReply(reply) {
  const line = String(reply ?? "").trim().split("\n")[0];
  const f = line.split("\t");
  if (f[0] === "OK" && KEY64.test(f[1] ?? "")) return { kind: "ok", cid: f[1], final: false };
  if (f[0] === "ERR" && f.length >= 3) {
    // A final refusal ends with its signed statement (`REFUSED<TAB><hex>`): it is split off first, so the remedy is words and never the statement's hex.
    const { reason, statement } = splitRefusalStatement(f.slice(2).join("\t"));
    const m = /^(.*?)\. Missing: (.*?)\. To fix: (.*)$/s.exec(reason);
    return { kind: "refused", code: f[1], failure: m ? m[1] : reason, missing: m ? m[2] : "", remedy: m ? m[3] : "", ...(statement ? { statement } : {}) };
  }
  return { kind: "error", raw: line };
}

/** `NATIVE_BALANCE defxn native-lock:<cid>`: the FXN a lock holds now, or null when the node does not answer. A lock
 *  whose locker lacked the FXN holds 0n. */
export async function lockHeld(send, lockCid) {
  const parts = String(await send(`NATIVE_BALANCE\t${BASE_CHAIN_ID}\t${lockHolder(lockCid)}`)).trim().split("\t");
  return parts[0] === "BALANCE" && /^\d+$/.test(parts[3] ?? "") ? BigInt(parts[3]) : null;
}

/** `keeper_kind_books::lock_of` for a lock made by a value record on a keeper list (`KKNLOCK1`, `buildKeeperLockRecord`): what the signed text says, or null when it is
 *  not a lock of the base chain. `G-Y-V-M<ms>-H-KKNLOCK1-W<hex of beneficiary TAB deadline TAB purpose>-T<amount>NATIVE-F-B-J-C<prev>-C<chain box>...`. Checks no signature. */
export function readKeeperLock(text) {
  shadow.firstLetters(SHADOW_DOOR_1, String(text ?? "").trim());
  const blocks = String(text ?? "").trim().split("-");
  const one = (role) => blocks.find((b) => b[0] === role)?.slice(1) ?? null;
  if (!blocks.includes("KKNLOCK1")) return null;
  const signer = one("G");
  const w = one("W");
  const t = /^T(\d+)NATIVE$/.exec(blocks.find((b) => b[0] === "T") ?? "");
  const m = Number(one("M"));
  if (!KEY64.test(signer ?? "") || !w || !t || !Number.isSafeInteger(m)) return null;
  let terms;
  try {
    terms = utf8OfHex(w).split("\t");
  } catch {
    return null;
  }
  if (terms.length !== 3 || !KEY64.test(terms[0]) || !/^\d+$/.test(terms[1])) return null;
  // A keeper record's M is in milliseconds; a lock of the old door's is in seconds.
  return { kind: "lock", locker: signer, chain: BASE_CHAIN_ID, amount: BigInt(t[1]), beneficiary: terms[0], deadline: Number(terms[1]), purpose: terms[2], at: m >= 100_000_000_000 ? Math.floor(m / 1000) : m, onList: true };
}

/** Most positions of a holder's keeper list one read walks, newest first. A holder's stake lock is among its newest records; a lock further back than this is not read, and the page then
 *  shows the stake of the locks it did read. */
export const LIST_WALK_MAX = 64;

/** The records of the locks `holderHex` made on its keeper list, by CID: the list is walked from its head down (`KEEP_HEAD`, then `KEEP_FETCH list <key> <position>`), which any node holding the
 *  list answers. `KEEP_HISTORY` is not used for this: it reads the batches a node stored, and a node that stored none answers 0 rows (measured on a five-node set, 2026-11-09: every node, 0 rows,
 *  while the list held the lock at position 1). An old-door network has no list, so `KEEP_HEAD none` and an error both give an empty map. */
async function keeperLockRecords(send, holderHex, limit) {
  const out = new Map();
  const head = String(await send(`KEEP_HEAD\t${holderHex}`)).trim().split("\t");
  if (head[0] !== "KEEP_HEAD" || !/^\d+$/.test(head[1] ?? "")) return out;
  const top = Number(head[1]);
  const walk = Math.min(limit, LIST_WALK_MAX);
  for (let pos = top; pos >= 0 && pos > top - walk; pos--) {
    const f = String(await send(`KEEP_FETCH\tlist\t${holderHex}\t${pos}`)).trim().split("\t");
    if (f[0] === "KEEP_FETCH_OK" && f[1]?.includes("-KKNLOCK1-")) out.set(await sha256Hex(f[1]), f[1]);
  }
  return out;
}

/** The locks `holderHex` made that still hold FXN, read from the node, from BOTH doors: the old door's (its base-chain history, `NATIVE_HISTORY`: a lock is a `sent` row to
 *  `native-lock:<cid>`, and its record is `RESOLVER_RECORD_GET`) and a keeper list's (`keeperLockRecords`: the holder's own list, a `KKNLOCK1`). Each record is checked against its CID, and each lock's FXN is
 *  what the node holds now (`lockHeld`). `filter(lock)` narrows them (by purpose, beneficiary). Each row carries `refundDue(nowSec)`. A lock whose record this node does not serve is left
 *  out: its deadline is unknown. The first version read the old door only, so "Your stake" read 0 after a stake locked on the keeper list (DAO click test, 2026-11-09). */
export async function openLocks(send, holderHex, { filter = () => true, limit = 200 } = {}) {
  const lines = String(await send(`NATIVE_HISTORY\t${BASE_CHAIN_ID}\t${holderHex}\t${limit}`)).trim().split("\n");
  if (!lines[0]?.startsWith("NATIVE_HISTORY\t")) return null;
  const cids = new Set();
  for (const line of lines) {
    const [tag, , kind, counterparty] = line.split("\t");
    if (tag === "ROW" && kind === "sent" && /^native-lock:[0-9a-f]{64}$/.test(counterparty ?? "")) cids.add(counterparty.slice("native-lock:".length));
  }
  const onList = await keeperLockRecords(send, holderHex, limit).catch(() => new Map());
  for (const cid of onList.keys()) cids.add(cid);
  const out = [];
  for (const cid of cids) {
    let text = null;
    const reply = String(await send(`RESOLVER_RECORD_GET\t${cid}`)).trim();
    if (reply.startsWith("RESOLVER_RECORD_FOUND\t")) text = reply.split("\t").slice(2).join("\t");
    if ((text === null || (await sha256Hex(text)) !== cid) && onList.has(cid)) text = onList.get(cid);
    if (text === null || (await sha256Hex(text)) !== cid) continue;
    const lock = readNativeLock(text) ?? readKeeperLock(text);
    if (!lock || lock.kind !== "lock" || lock.locker !== holderHex || !filter(lock)) continue;
    const held = await lockHeld(send, cid);
    if (held === null || held === 0n) continue;
    out.push({ cid, ...lock, held, refundDue: (nowSec) => nowSec >= lock.deadline });
  }
  return out;
}
