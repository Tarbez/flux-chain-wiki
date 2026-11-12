// Payment status for wallets: the one rule for what a payment is called on every screen. Layer: app.
//
// On a keeper network, the wallet decides from a proof it checks itself (owner ruling 2026-11-05, K17, K17.1): the keeper's
// signed receipt alone is final, and `flx-finality-proof.mjs` `checkProof` runs here with no node's word and no poll.
// A network is a keeper network once this wallet ships its directory root (`KEEPER_DIRECTORY_ROOTS`). From then on
// `CONFIRMED` is never asked and its word counts for nothing, because a lying or eclipsed node could say anything.
//
// On a network with no root filed, the seat path below still runs (zero points of failure, Z3; owner rule 2026-10-27).
// One node alone takes a payment at once and replies "1 copy", so a payment is not final when the node says OK. It is
// final when K of its chain's lead nodes have certified it: `CONFIRMED` on the wire (`chain_server.rs`,
// `confirmed_reply`), and the chain has at least `FINAL_MIN_LEADS` leads (owner ruling 2026-10-31). The seat path
// leaves with the seats.
//
// Which list a record is on mirrors `chain::lane_chain`: a record with an `N` box is on its signer's base list; else
// its `W` box, then its `C[1]`, when either names a launched chain (hex of UTF-8, `\0`-padded).

import { launchedChainWord, networkCovered } from "./flx-builders.mjs";
import { keeperRootOf, leafHash, readPath, readValueRecord, rootFromPath } from "./flx-finality-proof.mjs";
import { PAGE_NETWORK } from "./fxn-network.mjs";
import { verifyEd25519 } from "./flx-ed25519.mjs";
import { checkPins } from "./flx-pin-proof.mjs";

/** Always true: seats are gone, so no network runs the seat path. A network this wallet ships no directory root for reads as
 *  the named pending `NoRoot` refusal (`noProofStatus`), never as a seat fallback. */
export function isKeeperNetwork(_network = PAGE_NETWORK) {
  return true;
}

/** What a page shows for a payment it holds no proof for. With no directory root filed for the network the code is `NoRoot`:
 *  missing the root, remedy: ship `KEEPER_DIRECTORY_ROOTS` for this network. Otherwise `NoProof`. */
export function noProofStatus(network = PAGE_NETWORK) {
  return { kind: "pending", final: false, code: keeperRootOf(network) === "" ? "NoRoot" : "NoProof" };
}
import * as shadow from "./flx-v1-shadow.mjs";
// Migration step 3: this file's box readers, in shadow beside the generated V1 reader.
const SHADOW_DOOR_0 = new shadow.Door("flx-payment-status listOfRecord");
const BOXES_DOOR = new shadow.Door("flx-payment-status boxesOf");

function utf8OfHex(hex) {
  if (!/^(?:[0-9a-f]{2})*$/.test(hex)) return null;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** The list a signed record is on: `{ holder, chain, position }`, `chain` null for the base list. */
export function listOfRecord(text) {
  shadow.firstLetters(SHADOW_DOOR_0, String(text));
  const boxes = String(text).split("-");
  const one = (label) => boxes.find((b) => b[0] === label)?.slice(1);
  const cs = boxes.filter((b) => b[0] === "C").map((b) => b.slice(1));
  const launched = (hex) => {
    const id = hex == null ? null : utf8OfHex(hex)?.replace(/\0+$/, "");
    return id && launchedChainWord(id) ? id : null;
  };
  const chain = one("N") !== undefined ? null : launched(one("W")) ?? launched(cs[1]);
  return { holder: one("G"), chain, position: Number(one("J")) };
}

async function sha256Hex(text) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Ask the node whether a signed payment is final: `{ kind: "confirmed" | "conflict" | "waiting" | "error", ... }`.
 *  Asked for this exact record (its sha256), never for its position alone. */
export async function paymentStatus(wire, recordText) {
  const { holder, chain, position } = listOfRecord(recordText);
  return paymentStatusAt(wire, { holder, chain, position, cid: await sha256Hex(String(recordText)) });
}

/** The same ask for a page that holds the record's place and CID, not its text: `holder` is the signer's key,
 *  `chain` null for the base list, `position` the record's `J`, `cid` the sha256 the signing guard checked. */
export async function paymentStatusAt(wire, { holder, chain = null, position, cid }) {
  if (isKeeperNetwork()) return noProofStatus();
  return wire.confirmed(holder, chain, position, cid);
}

/** The status of a payment from its proof, checked here by `wallet` (`openKeeperWallet`): one local check, no round trip.
 *  `proof` is the `FPROOF` of `flx-finality-proof.mjs`; `payee` the key this wallet expects paid, when it expects one. */
export async function proofStatus(wallet, proof, { payee = null } = {}) {
  return wallet.check(proof, { payee });
}

/** What a page shows right after a node takes a payment, before it asks `CONFIRMED`: one node accepted it, and no
 *  certified segment covers it (`flx-reply-ok.mjs`, every taken reply ends `accepted-not-final`). */
export function acceptedStatus() {
  return { kind: "accepted", final: false };
}

/** On a keeper network: one check of `proof` by `wallet`, with no ask and no timer, or `pending` when either is missing.
 *  On a seat network: ask `CONFIRMED` every `everyMs` until the node answers `CONFIRMED` (final or not) or `CONFLICT`. `place`
 *  is the record text, or `{ holder, chain, position, cid }`. A failed ask reads as `{ kind: "error" }` and is asked again.
 *  Calls `onWaiting(status)` on each other answer. Resolves to the settled answer, or to the last answer when
 *  `timeoutMs` passes (the payment may still confirm later). Never throws. */
export async function watchPayment(wire, place, { everyMs = 2000, timeoutMs = 10 * 60 * 1000, onWaiting, wallet = null, proof = null, payee = null } = {}) {
  if (isKeeperNetwork()) return wallet && proof ? proofStatus(wallet, proof, { payee }).catch(() => ({ kind: "error" })) : noProofStatus();
  const ask = () => (typeof place === "string" ? paymentStatus(wire, place) : paymentStatusAt(wire, place)).catch(() => ({ kind: "error" }));
  const until = Date.now() + timeoutMs;
  let status = await ask();
  while (status.kind !== "confirmed" && status.kind !== "conflict" && Date.now() < until) {
    onWaiting?.(status);
    await new Promise((resolve) => setTimeout(resolve, everyMs));
    status = await ask();
  }
  return status;
}

/** The node's rule for final (owner ruling 2026-10-31, "final only with 3+ leads"; `chain_server.rs`
 *  `FINAL_MIN_LEADS`), shown in the words. The node answers `CONFIRMED` only for a certificate with K > 2N/3
 *  precommits (`chain_segment::quorum_for`), and a lone lead (N = 1, K = 1) meets that rule, so the node adds its own
 *  word, `final` or `not-final`. This constant is never used to decide: only the node's word does. */
export const FINAL_MIN_LEADS = 3;

/** True when this wallet checked the proof itself, and on a seat network when the node answered `CONFIRMED ... final`. Round 14
 *  (wallet-final, 2026-11-04): an answer with no word (a node from before 2026-11-01) is not final here. On a keeper
 *  network a `CONFIRMED` answer is never final, whatever it says. */
export function isFinal(status) {
  if (status?.kind === "proven") return status.final === true;
  return !isKeeperNetwork() && status?.kind === "confirmed" && status.final === true;
}

/** The tone a page gives a status: `trust` only for final, `danger` for a conflict or a failed ask, `drift` for every
 *  answer that is not final yet. */
export function paymentTone(status) {
  if (isFinal(status)) return "trust";
  return status?.kind === "conflict" || status?.kind === "error" || status?.kind === "refused" ? "danger" : "drift";
}

/** A short label for a list row (a history badge): "Final" only under `isFinal`. `null` (a row with no place and no proof, so
 *  nothing was asked or checked) reads "Not checked". */
export function paymentLabel(status) {
  if (isFinal(status)) return "Final";
  if (status?.kind === "pending" || (status?.kind === "accepted" && isKeeperNetwork())) return "Pending";
  if (status?.kind === "held" || status?.kind === "above-cap" || status?.kind === "refused" || status?.kind === "proven") return "Not final";
  if (status?.kind === "confirmed" || status?.kind === "waiting" || status?.kind === "accepted") return "Not final";
  if (status?.kind === "conflict") return "Never final";
  return "Not checked";
}

/** The goods line every not-final proof verdict ends on (K27.0). */
const NOT_MONEY = "Do not hand over goods.";

/** The words a wallet shows for a status. "Final" appears only under `isFinal`. On a keeper network the words come from the
 *  wallet's own check, and a verdict's own failure and remedy are shown as they stand. On a seat network they come from the
 *  node's answer, with its count whenever it sent one: `accepted` is a taken reply before any `CONFIRMED` answer; `waiting`
 *  is `CONFIRMED` answering `WAITING`. */
export function describePaymentStatus(status) {
  if (status?.kind === "proven") return isFinal(status) ? `Final. Your wallet checked the payer's signature, the keeper's receipt and the keeper's bond${status.pinned ? `, and read ${status.pinned.length} pin statements from the keeper's named pinners` : ""}.` : `Not final. ${NOT_MONEY}`;
  if (status?.kind === "pending" || (status?.kind === "accepted" && isKeeperNetwork())) {
    const why = status.failure ? ` ${status.failure}` : "";
    return `Pending. This is not money yet. ${NOT_MONEY}${why}`;
  }
  if (status?.kind === "held") return `Receipt held, not final yet. ${status.failure} To fix: ${status.remedy}.`;
  if (status?.kind === "above-cap") return `Not final yet. ${status.failure} It is final once its batch is pinned. ${NOT_MONEY}`;
  if (status?.kind === "refused") return `Not final. ${status.failure} ${NOT_MONEY} Missing: ${status.missing}. To fix: ${status.remedy}.`;
  const k = Number.isInteger(status?.k) ? status.k : null;
  const signers = Number.isInteger(status?.signers) ? status.signers : null;
  if (isFinal(status)) return k !== null && signers !== null ? `Final. ${k} of ${signers} leads certified it.` : "Final.";
  if (status?.kind === "confirmed" && status.final === false) {
    const leads = signers !== null ? ` (${signers} of ${FINAL_MIN_LEADS} leads)` : "";
    return `Confirmed, not final yet${leads}. A payment is final once ${FINAL_MIN_LEADS} or more leads certify it.`;
  }
  if (status?.kind === "confirmed") return "Confirmed, not final yet. This node does not say whether it is final.";
  if (status?.kind === "conflict") return "Never final: the payer signed a different record in this place, and the leads certified that one. Do not hand over goods.";
  if (status?.kind === "accepted") return "Accepted, not final. The chain's leads have not certified it yet.";
  if (status?.kind === "waiting") return k && signers ? `Accepted, not final. Waiting for ${k} of ${signers} leads to certify it.` : "Accepted, not final. Waiting for the chain's leads to certify it.";
  return "The node could not say whether this payment is final.";
}

/** The status of each payment a holder RECEIVED, from its `nativeHistory` rows (owner ruling 2026-10-31: a receiver's balance
 *  shows amounts that are not final apart from final ones). On a keeper network each row is checked from its `proof`
 *  by `wallet`, and a row with none is pending. On a seat network each is asked of `CONFIRMED`. Resolves to
 *  `{ final, notFinal, conflict, refused, unchecked }` (bigint sums) and `rows` (`{ row, status }` per received row). `notFinal`
 *  is pending, held, waiting or accepted-not-final; `conflict` will never be final; `refused` failed its check; `unchecked` rows
 *  came from a node that does not name the payer's place, so nothing could be asked. Only the rows passed are counted. */
export async function receivedStatus(wire, chainId, rows, { wallet = null, payee = null } = {}) {
  const out = { final: 0n, notFinal: 0n, conflict: 0n, refused: 0n, unchecked: 0n, rows: [] };
  for (const row of rows || []) {
    // Owner answer 2026-10-31: a credit is money received too, held to the same 3+ rule.
    if (row.kind !== "received" && row.kind !== "credit") continue;
    if (isKeeperNetwork()) {
      const status = wallet && row.proof ? await proofStatus(wallet, row.proof, { payee }).catch(() => ({ kind: "error" })) : noProofStatus();
      if (isFinal(status)) out.final += row.amount;
      else if (status.kind === "refused") out.refused += row.amount;
      else out.notFinal += row.amount;
      out.rows.push({ row, status });
      continue;
    }
    if (row.payer == null || row.position == null) {
      out.unchecked += row.amount;
      out.rows.push({ row, status: null });
      continue;
    }
    const status = await wire.confirmed(row.payer, chainId, row.position, row.record ?? row.reference).catch(() => ({ kind: "error" }));
    if (isFinal(status)) out.final += row.amount;
    else if (status.kind === "conflict") out.conflict += row.amount;
    else out.notFinal += row.amount;
    out.rows.push({ row, status });
  }
  return out;
}

/** The words for `receivedStatus`, with `show` formatting an amount: an empty string when every received payment
 *  checked is final. */
export function describeReceived(r, show = (n) => `${n} base units`) {
  const parts = [];
  if (r.notFinal > 0n) parts.push(`${show(r.notFinal)} received is not final yet.`);
  if (r.conflict > 0n) parts.push(`${show(r.conflict)} received will never be final: its payer signed a different record in its place.`);
  if (r.refused > 0n) parts.push(`${show(r.refused)} received failed its proof check. Do not hand over goods.`);
  if (r.unchecked > 0n) parts.push(`${show(r.unchecked)} received could not be checked: this node does not name where each payment sits.`);
  return parts.join(" ");
}

// ---- The keeper's receipt, checked by the wallet with no node (K17, K20) ----------------------------------------------

/** D (K20): a receipt is final at once for a payment of at most a tenth of its keeper's bond. */
export const KEEPER_INSTANT_DIVISOR = 10n;

/** The one Ed25519 verdict (`flx-ed25519.mjs`): the same rule every door reads. */
const verifyOver = (pubHex, message, sigHex) => verifyEd25519(pubHex, message, sigHex);

const refused = (failure, missing, remedy) => ({ kind: "refused", final: false, failure, missing, remedy });

/** A keeper record's boxes: its first of each label, and its `C`s in order. */
function boxesOf(text) {
  shadow.firstLetters(BOXES_DOOR, String(text));
  const boxes = String(text).split("-");
  const first = (label) => boxes.find((b) => b[0] === label)?.slice(1);
  return { first, cs: boxes.filter((b) => b[0] === "C").map((b) => b.slice(1)) };
}

function amountOf(box) {
  const digits = box?.endsWith("NATIVE") ? box.slice(0, -"NATIVE".length) : null;
  return digits !== null && /^(0|[1-9][0-9]*)$/.test(digits) ? BigInt(digits) : null;
}

/** The base chain's `C` chain box: hex of "defxn", zero-padded to 64 digits (`flx_cap_keeper::BASE_CHAIN_BOX`). Only a record on this chain is counted against the
 *  keeper's FXN bond or can read Final at once; a launched token's units have no price against that bond (audit findings 11 and 47). */
export const BASE_CHAIN_BOX = "646566786e000000000000000000000000000000000000000000000000000000";

const hexOfBytes = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** The recipient's check, with no ack, no clock and no node (K17): the sender's signature, the leaf and its path to the batch
 *  root, the keeper's signature on `network`, its held bond, and the caps of K20. `bond` is the live amount of the keeper's
 *  held lock, read once per keeper, as a bigint. `0n` or `null` means no bond. `heldFromKeeper` is what this wallet already holds
 *  unpinned from that keeper: the cap binds the sum, never one record at a time. Resolves to `{ kind: "final" | "above-cap" | "refused", final, ... }`. Above the cap the receipt is
 *  good and the payment is final once pinned.
 *
 *  One verifier (K18.1): the readers, the leaf and the path are `flx-finality-proof.mjs`'s, and the signatures are `flx-ed25519.mjs`'s.
 *  This function holds only the K20 caps beside them. */
export async function checkKeeperReceipt({ record, path, receipt, network, bond, convicted = false, heldFromKeeper = 0n, pins = null }) {
  let rec;
  let steps;
  try {
    rec = readValueRecord(record);
    steps = readPath(path);
  } catch (e) {
    return refused(`the record or its path does not read: ${e?.message ?? e}`, "a value record and the record's leaf path in their one spelling", "ask the keeper for the record and the path again");
  }
  const rcpt = boxesOf(receipt);
  const sigAt = (text) => text.lastIndexOf("-S");
  const enc = new TextEncoder();
  if (!(await verifyOver(rec.key, enc.encode(rec.prefix), rec.signature).catch(() => false))) {
    return refused("the record's signature does not verify", "a record signed by its G", "ask the payer to sign the record again");
  }
  const cid = hexOfBytes(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(record))));
  if ((await rootFromPath(await leafHash(rec, cid), steps)) !== rcpt.cs[1]) {
    return refused("the record is not under the receipt's root", "the record's leaf path to the receipt's root", "ask the keeper for this record's path");
  }
  const keeper = rcpt.first("G");
  const covered = networkCovered(network, enc.encode(receipt.slice(0, sigAt(receipt))));
  if (!(await verifyOver(keeper, covered, receipt.slice(sigAt(receipt) + 2)).catch(() => false))) {
    return refused(`the receipt's signature does not verify on ${network}`, `a receipt the keeper signed on ${network}`, "ask the keeper of this network for the receipt");
  }
  if (convicted) return refused("the receipt's keeper is convicted", "a receipt from a keeper in good standing", "claim on this keeper's bond");
  if (bond === null || bond === undefined || BigInt(bond) <= 0n) return refused("the receipt's keeper has no held bond", `a held KKBOND1 for keeper ${keeper}`, "read the keeper's bond from any node, or refuse the payment");
  const open = amountOf(rcpt.first("B"));
  // One payment past the bond, taken alone (kv1-launch-lane, `cover::open_value_refusal`): the receipt's open value is this payment and nothing else, so it
  // waits for pins (above-cap) and is never final here. Any other open value over the bond is refused.
  const onBase = rec.chain === BASE_CHAIN_BOX; // a launched chain's record adds nothing to the open value and is never instant (`check::bond_value`)
  const aloneOverBond = onBase && open !== null && open > BigInt(bond) && open === rec.amount + rec.fee; // the keeper counts amount + fee (`check::record_value`)
  if (open === null || (open > BigInt(bond) && !aloneOverBond)) return refused(`the receipt states an open value over its keeper's bond of ${bond}`, "an open value at or under the bond", "refuse the payment, or wait until the keeper's segment is pinned");
  if (onBase && !aloneOverBond && BigInt(heldFromKeeper) + rec.amount <= BigInt(bond) / KEEPER_INSTANT_DIVISOR) return { kind: "final", final: true };
  // Above the cap: final once K named pinners hold the receipt's batch (K17, K25). The one pin check is `flx-pin-proof.mjs`'s, the same `checkProof` runs.
  const read = pins ? await checkPins({ network, keeper, position: rcpt.first("J"), receipt, pinners: pins.pinners, statements: pins.statements }) : null;
  return read?.pinned ? { kind: "final", final: true, pinned: read.counted } : { kind: "above-cap", final: false, ...(read ? { failure: read.failure, missing: read.missing, remedy: read.remedy } : {}) };
}

/** The words a wallet shows for a keeper receipt's check. */
export function describeKeeperReceipt(result) {
  if (result?.kind === "final") return result.pinned ? "Final. Its keeper signed it, and its batch is pinned by the keeper's named pinners." : "Final. Its keeper signed it, and its keeper's bond pays if it cheats.";
  if (result?.kind === "above-cap") return "Signed by its keeper, and larger than its keeper's bond covers at once. Final once pinned.";
  return `Not final. ${result?.failure ?? "The receipt could not be checked."}`;
}
