// Swaps on a keeper network: a trader's intent, commit and reveal for a pool's keeper lane (`FXN_KEEPERS.md` K6.2).
//
// Layer: app (a page's builders). JS port of `pool_keeper.rs` and `flx_cap_keeper::records`, byte for byte: `build_pool_intent`
// (KKPINT1), `pool_commit_value`, `CommitLeaf::hash`, `commit_message_citing`, `act_text`. A keeper network refuses the old
// `SWAP` line by name and points here; the lines this file builds go in `KOBJ_SEND<TAB>pool<TAB><act>` to the pool's keeper and
// to its pinners.
//
// A swap on a keeper network takes four steps, and a page runs them in this order:
//   1. Lock the money. A buy locks `amount in + deposit` FXN on the base chain, for the pool's escrow (`fundingLockTerms`). A sell locks
//      the deposit the same way, and its tokens on the token's chain in a second lock (`sellLockTerms`). Both go through
//      `flx-native-locks.mjs`; each lock must be final before the seal.
//   2. Commit before the batch's edge: `buildPoolCommit` -> `poolSendLine`. The commit hides the intent (a salted hash).
//   3. Reveal after the edge and before the batch's reveal deadline: `buildPoolReveal` -> `poolSendLine`.
//   4. Read the result: the pool's keeper signs one KKPRES1 per batch, and the fills settle on the ledger. A reveal sent late, or never,
//      forfeits its deposit.
//
// A wallet's swap on a keeper network is `buildKeeperSwap`: it builds both locks as KNLOCK1 value records on the trader's keeper lists,
// the intent, the commit and the reveal, and nothing else. A page sends the locks with KEEP_SEND, waits until each is final, then
// sends `commitLine` before the batch's edge and `revealLine` after it. No `SWAP` line is built here or sent.
//
// `signer` is `{ pubHex, signBytes(bytes) -> hex }`, the shape `flx-native-locks.mjs` takes. Exports only; no top-level work.

import { networkCovered } from "./flx-builders.mjs";
import { bytesToHex, hexToBytes } from "./flx-crypto.mjs";
import { hexOfUtf8 } from "./flx-dumb-parser.mjs";
import { chainBoxOf } from "./flx-native-transfer.mjs";

/** `flx_cap_keeper::LANE_POOL`. */
export const LANE_POOL = "kpool";
/** `flx_cap_keeper::KIND_POOL_INTENT`. */
export const KIND_POOL_INTENT = "KKPINT1";
/** `flx_cap_keeper::UNIT_NATIVE`. */
export const UNIT_NATIVE = "NATIVE";
/** The purposes of a pool's locks (`native_swap::PURPOSE_BUY`, `pool_keeper::PURPOSE_SELL`). */
export const PURPOSE_BUY = "buy";
export const PURPOSE_SELL = "sell";

const enc = new TextEncoder();
const POOL_COMMIT_DOMAIN = enc.encode("FXN-KPOOL-COMMIT-V1\0");
const POOL_SEAL_DOMAIN = enc.encode("FXN-KPOOL-SEAL-V1\0");
const HEX64 = /^[0-9a-f]{64}$/;

function refuse(failure, missing, remedy) {
  return Object.assign(new Error(`${failure}. Missing: ${missing}. To fix: ${remedy}`), { failure, missing, remedy });
}

function hex64(value, what) {
  if (!HEX64.test(String(value))) throw refuse(`${what} is not 64 lowercase hex`, what, "pass the 64-hex value");
  return hexToBytes(value);
}

/** Eight bytes, big endian: a batch number or a length. */
function u64be(n) {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(n), false);
  return out;
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function sha256Bytes(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

async function sha256OfText(text) {
  return bytesToHex(await sha256Bytes(enc.encode(text)));
}

/** `home::pool_id_of`: the pool's id is the hash of its name (the token's chain id). */
export function poolId(pool) {
  return sha256OfText(pool);
}

/** `pool_keeper::pool_escrow`: the beneficiary a pool's locks name, the holder no key signs for. */
export function poolEscrow(pool) {
  return sha256OfText(`pool-escrow:${pool}`);
}

/** The terms line of a buy's (or any) funding lock, on the base chain (`pool_keeper::funding_lock_terms`). */
export function fundingLockTerms({ chain, amount, beneficiary, deadline }) {
  return `${chain}\t${amount}\t${beneficiary}\t${deadline}\t${PURPOSE_BUY}`;
}

/** The terms line of a sell's token lock, on the token's chain (`pool_keeper::sell_lock_terms`). */
export function sellLockTerms({ pool, amount, beneficiary, deadline }) {
  return `${pool}\t${amount}\t${beneficiary}\t${deadline}\t${PURPOSE_SELL}`;
}

/** `PoolSide::hex`: the W box of a KKPINT1, hex of B or S. */
function sideHex(side) {
  if (side === "buy") return "42";
  if (side === "sell") return "53";
  throw refuse(`${side} is no side`, "buy or sell", "pass buy or sell");
}

/** The KKPINT1 body before its signature (`records::intent_body`). */
export function poolIntentBody({ pubHex, m, poolIdHex, side, amountIn, minOut, deadline, nonce, fundingLock }) {
  hex64(poolIdHex, "the pool id");
  hex64(fundingLock, "the funding lock CID");
  return (
    `G${pubHex}-YLEDGERENTRY-V1-M${m}-H${hexOfUtf8(pubHex)}-N${hexOfUtf8(LANE_POOL)}-K${KIND_POOL_INTENT}` +
    `-W${sideHex(side)}-T${amountIn}${UNIT_NATIVE}-B${minOut}${UNIT_NATIVE}-D${deadline}-J${nonce}-C${poolIdHex}-C${fundingLock}`
  );
}

/** Build and sign a KKPINT1 on `network` (`records::build_pool_intent`). Amounts are BigInt or whole numbers. -> the text. */
export async function buildPoolIntent({ signer, network, m, pool, side, amountIn, minOut, deadline, nonce, fundingLock }) {
  const body = poolIntentBody({ pubHex: signer.pubHex, m, poolIdHex: await poolId(pool), side, amountIn, minOut, deadline, nonce, fundingLock });
  return `${body}-S${await signer.signBytes(networkCovered(network, enc.encode(body)))}`;
}

/** `records::pool_commit_value`: the salted seal over a batch, an intent and a salt. -> 64 hex. */
export async function poolCommitValue({ poolIdHex, batch, intentCid, salt }) {
  const saltBytes = enc.encode(salt);
  return bytesToHex(await sha256Bytes(concat(POOL_SEAL_DOMAIN, hex64(poolIdHex, "the pool id"), u64be(batch), hex64(intentCid, "the intent CID"), u64be(saltBytes.length), saltBytes)));
}

/** `CommitLeaf::hash`. -> 32 bytes. */
export async function commitLeafHash({ poolIdHex, trader, batch, commit }) {
  return sha256Bytes(concat(POOL_COMMIT_DOMAIN, hex64(poolIdHex, "the pool id"), hex64(trader, "the trader key"), u64be(batch), hex64(commit, "the commit value")));
}

/** `pool_keeper::commit_message_citing`: the bytes a trader signs for a commit on `network`. */
export async function commitMessage({ network, leafHash, fundingLock, sellLock }) {
  const parts = [POOL_COMMIT_DOMAIN, leafHash, hex64(fundingLock, "the funding lock CID")];
  if (sellLock) parts.push(hex64(sellLock, "the sell lock CID"));
  return networkCovered(network, concat(...parts));
}

/** A lock as a commit carries it: the KNLOCK1 value record and its terms (`pool_keeper::FundingLock`). `cid` is sha256 of the record. */
export async function lockOf(record, terms) {
  return { record, terms, cid: await sha256OfText(record) };
}

function lockFields(lock) {
  return `${lock.record}\t${bytesToHex(enc.encode(lock.terms))}`;
}

/**
 * A trader's signed commit, as the act line (`pool_keeper::act_text`). `intent` is the KKPINT1 text; the salt stays with the trader until
 * the reveal. A sell cites its token lock as `sellLock`. -> `{ line, commit, batch }`.
 */
export async function buildPoolCommit({ signer, network, pool, batch, intent, salt, fundingLock, sellLock }) {
  const poolIdHex = await poolId(pool);
  const commit = await poolCommitValue({ poolIdHex, batch, intentCid: await sha256OfText(intent), salt });
  const leafHash = await commitLeafHash({ poolIdHex, trader: signer.pubHex, batch, commit });
  const signature = await signer.signBytes(await commitMessage({ network, leafHash, fundingLock: fundingLock.cid, sellLock: sellLock ? sellLock.cid : undefined }));
  const sell = sellLock ? lockFields(sellLock) : "-\t-";
  const line = `commit\t${poolIdHex}\t${batch}\t${signer.pubHex}\t${commit}\t${lockFields(fundingLock)}\t${signature}\t${sell}`;
  return { line, commit, batch };
}

/** The reveal that opens a commit (`pool_keeper::act_text`): the intent and the salt it was committed with. -> the act line. */
export function buildPoolReveal({ batch, fundingLock, salt, intent }) {
  return `reveal\t${batch}\t${fundingLock.cid}\t${salt}\t${intent}`;
}

/** The wire line for an act: to the pool's keeper and to its pinners. */
export function poolSendLine(act) {
  return `KOBJ_SEND\tpool\t${act}\n`;
}

/** `keeper_kind_books::lock_terms`: the `W` of a lock on a keeper list, hex of beneficiary, deadline and purpose. The door admits no other. */
export function lockW({ beneficiary, deadline, purpose }) {
  return hexOfUtf8(`${beneficiary}\t${deadline}\t${purpose}`);
}

/**
 * A KNLOCK1 on a keeper list, in the shape the pool's rule reads (`FundingLock::read`) and the lock book holds:
 * `G-YLEDGERENTRY-V1-M-H-KKNLOCK1-W<lockW>-T<amount>NATIVE-F<fee>NATIVE-B<balance after>NATIVE-J<pos>-C<prev>-C<chain box>-C<sha256 of terms>-C<keeper ref>-S`.
 * `list` is `{ pos, prev, keeperRef, balanceBefore }` from the trader's KEEP_HEAD on that chain. `terms` is the terms line
 * (`fundingLockTerms` or `sellLockTerms`) and `chain` its first field. -> `{ record, terms, cid, balanceAfter }`; `record` and `terms` are a `FundingLock`.
 */
export async function buildKeeperLock({ signer, chain, terms, list, fee = 0n, now }) {
  const f = terms.split("\t");
  if (f.length !== 5 || f[0] !== chain) throw refuse("the lock's terms do not start with its chain", "chain, amount, beneficiary, deadline and purpose, tab separated", "build them with fundingLockTerms or sellLockTerms");
  const [, amount, beneficiary, deadline, purpose] = f;
  if (!Number.isSafeInteger(Number(deadline)) || Number(deadline) * 1000 <= now) throw refuse(`the lock ends at ${deadline}, not after now`, "a deadline in seconds after the lock's own time", "set a later deadline");
  const balanceAfter = BigInt(list.balanceBefore) - BigInt(amount) - BigInt(fee);
  if (balanceAfter < 0n) throw refuse(`the list holds ${list.balanceBefore} and the lock costs ${BigInt(amount) + BigInt(fee)} with its fee`, `${-balanceAfter} more on this list`, "lock less, or fund the list first");
  hex64(list.keeperRef, "the list's keeper assignment CID");
  hex64(list.prev, "the list's head CID");
  const body =
    `G${signer.pubHex}-YLEDGERENTRY-V1-M${now}-H${hexOfUtf8(signer.pubHex)}-KKNLOCK1-W${lockW({ beneficiary, deadline, purpose })}` +
    `-T${amount}${UNIT_NATIVE}-F${fee}${UNIT_NATIVE}-B${balanceAfter}${UNIT_NATIVE}-J${list.pos}-C${list.prev}-C${chainBoxOf(chain)}-C${await sha256OfText(terms)}-C${list.keeperRef}`;
  const record = `${body}-S${await signer.signText(body)}`;
  return { ...(await lockOf(record, terms)), balanceAfter };
}

/**
 * A wallet's whole swap on a keeper network, built and signed, nothing sent. Buy: one lock of `amountIn + deposit` on the base chain to the
 * pool's escrow. Sell: that lock for the deposit, and a second lock of `amountIn` tokens on the token's chain (`sellList`).
 * `baseList` and `sellList` are `{ pos, prev, keeperRef, balanceBefore }` of the trader's two lists. `lockEnd` is the locks' deadline in
 * seconds: after the batch's reveal deadline plus a batch and the margin, within the lane's horizon. `now` is unix milliseconds.
 * -> `{ locks: [funding, sell?], intent, commitLine, revealLine, commit, batch }`. Send each lock's `record` with KEEP_SEND first.
 */
export async function buildKeeperSwap({ signer, network, pool, batch, side, amountIn, minOut, deadline, nonce, salt, deposit, lockEnd, baseList, sellList, baseChain = "defxn", fee = 0n, now }) {
  const escrow = await poolEscrow(pool);
  const isSell = side === "sell";
  if (isSell && !sellList) throw refuse("a sell has no list for its token lock", "sellList, the trader's list on the token's chain", "read KEEP_HEAD for the token chain");
  const pay = BigInt(deposit) + (isSell ? 0n : BigInt(amountIn));
  const funding = await buildKeeperLock({ signer, chain: baseChain, terms: fundingLockTerms({ chain: baseChain, amount: pay, beneficiary: escrow, deadline: lockEnd }), list: baseList, fee, now });
  const sell = isSell ? await buildKeeperLock({ signer, chain: pool, terms: sellLockTerms({ pool, amount: amountIn, beneficiary: escrow, deadline: lockEnd }), list: sellList, fee, now }) : undefined;
  const intent = await buildPoolIntent({ signer, network, m: now, pool, side, amountIn, minOut, deadline, nonce, fundingLock: funding.cid });
  const commit = await buildPoolCommit({ signer, network, pool, batch, intent, salt, fundingLock: funding, sellLock: sell });
  return {
    locks: sell ? [funding, sell] : [funding],
    intent,
    commit: commit.commit,
    batch,
    commitLine: poolSendLine(commit.line),
    revealLine: poolSendLine(buildPoolReveal({ batch, fundingLock: funding, salt, intent })),
  };
}
