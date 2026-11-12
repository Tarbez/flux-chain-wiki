// The ONE pin check of a wallet: has the keeper's own named pinners taken the batch that carries a receipt (`docs/design/FXN_KEEPERS.md`
// K17, K19, K25)? Layer: capability, the browser's half of `flx-cap-keeper::hold` (`STATEMENTS_K`); the word "final" on a screen stays the
// app's, in `flx-payment-status.mjs`. Native Web Crypto only: no WASM, no tweetnacl. `flx-finality-proof.mjs` `checkProof` and
// `flx-payment-status.mjs` `checkKeeperReceipt` both call `checkPins` below; do not write a second copy.
//
// Why it exists: a payment above the keeper's instant cap c (and one payment past the whole bond, taken alone) is final only once its
// batch is pinned (kv1-launch-lane rule). Before this file the wallet read no pin statement, so every large payment, the 15,000 FXN
// chain launch fee among them, showed "above-cap, waits for pins" for ever.
//
// The statement is a hold statement, `YKACK` (`flx_cap_keeper::records::build_ack`), the line the keeper itself counts to free a batch's open value
// (`keeper_pull.rs take_statement`, K25), not a `YKPIN`:
//   G<pinner>-YKACK-V1-M<time>-W<keeper>-J<lane position of the receipt>-C<sha256 of the receipt text>-S<signature on network_covered>
// A `YKPIN` names a SEGMENT by the CID of its wire frame, and a segment's lines are framed by shape (`keeper_frame_shapes`), so the receipt's
// text is not inside those bytes and a wallet cannot tell which segment carries it without a frame decoder. Measured on a 5-node group
// (nyc1, 2026-11-07): the segment at the receipt's position did not contain the receipt text. A hold statement names the receipt itself,
// so the wallet hashes the receipt it holds and compares. K = 3 DISTINCT NAMED pinners of that keeper must have signed it.
//
// What a node can do is withhold. It cannot make a statement a pinner did not sign, name a pinner the keeper's copy set does not name,
// or pass a statement for another receipt off as this one.
//
// What it cannot see, by name:
//   - a hold statement for a LATER batch. A pinner's statement at J says "I hold and checked every batch through J", so it covers this receipt too,
//     but the wallet would need every receipt from this one to J (each cites the one before) to prove it. `KEEP_GET <keeper> holds` serves each
//     pinner's NEWEST statement, so the wallet counts only a statement that names this receipt, and reads it soon after the payment. Once the
//     lane has moved on, the answer is "not yet", never a wrong "pinned";
//   - that a pinner still holds the batch later (K19: a statement proves a check, not later storage).

import { networkCovered } from "./flx-builders.mjs";
import { verifyEd25519 } from "./flx-ed25519.mjs";
import { bytesToHex } from "./flx-crypto.mjs";

/** `flx_cap_keeper::hold::STATEMENTS_K`: statements from distinct named pinners that free a batch. Never clamped. */
export const PIN_STATEMENTS_K = 3;

const enc = new TextEncoder();
const HOLD_LINE = /^G([0-9a-f]{64})-YKACK-V1-M(0|[1-9][0-9]{0,18})-W([0-9a-f]{64})-J(0|[1-9][0-9]{0,19})-C([0-9a-f]{64})-S([0-9a-f]{128})$/;

/** Read one `YKACK` hold statement in its one spelling, without checking its signature. Throws an Error that says what is wrong. */
export function readHoldStatement(text) {
  const parts = HOLD_LINE.exec(String(text ?? ""));
  if (!parts) throw new Error("a hold statement is G<pinner>-YKACK-V1-M<time>-W<keeper>-J<position>-C<receipt CID>-S<128 hex>; this line is not that");
  return { text, prefix: text.slice(0, text.lastIndexOf("-S")), pinner: parts[1], keeper: parts[3], position: BigInt(parts[4]), receipt: parts[5], signature: parts[6] };
}

/** sha256 of an ASCII text, lowercase hex: a receipt's CID (`hold::head_cid`). */
async function cidOf(text) {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))));
}

/** The pin verdict for one receipt. Resolves to `{ pinned, k, counted, ignored, receiptCid, failure, missing, remedy }`; never throws.
 *    network     the network the statements were signed on
 *    keeper      the receipt's keeper
 *    position    the receipt's lane position (its `J`)
 *    receipt     the keeper's receipt text: its sha256 is the CID a statement must name
 *    pinners     the keys the keeper's copy set names (an array of 64-hex keys), from the wallet's own held copy set, never a node
 *    statements  the `YKACK` lines a node served (`KEEP_GET <keeper> holds`); any can be junk
 *  `counted` are the pinners whose statements passed; `ignored` is `[{ statement, why }]` for every line that did not count. */
export async function checkPins({ network, keeper, position, receipt, pinners, statements, k = PIN_STATEMENTS_K }) {
  const receiptCid = await cidOf(receipt);
  const out = { pinned: false, k, counted: [], ignored: [], receiptCid };
  const waits = (failure, missing, remedy) => ({ ...out, failure, missing, remedy });
  if (!Array.isArray(pinners) || pinners.length === 0) return waits(`This wallet holds no copy set for keeper ${keeper}, so it cannot tell a pinner from a stranger.`, "the keeper's KKCOPYSET1 and the consent of each copy", "load the network's genesis set, or the keeper's copy set, into the wallet");
  const named = new Set(pinners);
  const seen = new Set();
  for (const statement of statements ?? []) {
    let hold;
    try {
      hold = readHoldStatement(statement);
    } catch (e) {
      out.ignored.push({ statement, why: e.message });
      continue;
    }
    if (hold.keeper !== keeper) out.ignored.push({ statement, why: `it is for keeper ${hold.keeper}, not ${keeper}` });
    else if (!named.has(hold.pinner)) out.ignored.push({ statement, why: `${hold.pinner} is not a pinner this keeper's copy set names` });
    else if (hold.receipt !== receiptCid || hold.position !== BigInt(position)) out.ignored.push({ statement, why: `it names receipt ${hold.receipt} at position ${hold.position}, not ${receiptCid} at ${position}` });
    else if (seen.has(hold.pinner)) out.ignored.push({ statement, why: `${hold.pinner} already counted` });
    else if (!(await verifyEd25519(hold.pinner, networkCovered(network, enc.encode(hold.prefix)), hold.signature).catch(() => false))) out.ignored.push({ statement, why: `its signature does not verify on ${network}` });
    else {
      seen.add(hold.pinner);
      out.counted.push(hold.pinner);
    }
  }
  if (out.counted.length >= k) return { ...out, pinned: true };
  return waits(`${out.counted.length} of ${k} named pinners have signed a hold statement for this receipt.`, `${k - out.counted.length} more hold statements from distinct named pinners of keeper ${keeper}`, "wait for the pinners to take the batch, then ask again");
}

/** The ask: the hold statements a keeper's node holds, one public read on the kernel's one dispatcher (`KEEP_GET <keeper> holds`). Nothing in
 *  the answer is trusted until `checkPins` verifies it. Resolves to `{ statements }`, empty when the node held none or refused. */
export async function fetchPins(wire, keeper) {
  const reply = String(await wire.send(`KEEP_GET\t${keeper}\tholds`)).split("\n").find((l) => l.startsWith("KEEP_HOLDS\t")) ?? "";
  return { statements: reply.split("\t").slice(2).map((s) => s.trim()).filter(Boolean) };
}
