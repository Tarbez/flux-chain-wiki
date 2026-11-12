// Layer: kernel client. Round 13 (owner ranked risk 7, "final only once certified, every reply and screen"): the ONE
// reader of a reply that says a spend or a record was taken, the mirror of `src/reply_ok.rs`.
//
// A node answers `OK`, `MANIFEST_OK`, `SWAP_OK`, `CURVE_SWAP_OK`, `POSITION_OK`, `STAKE_BOND_OK`,
// `STAKE_BOND_COMMIT_OK`, `MANIFEST_LOCK_BATCH_OK` and `NATIVE_SEND_OK` before any certified segment covers the
// record, so each ends with `accepted-not-final`. This reader drops that word from the fields and returns
// `final: false`. A page shows such an answer as waiting until `CONFIRMED` answers `final`
// (`flx-payment-status.mjs`). Pure and browser-first: no node: imports.

/** The last field of every taken reply: one node accepted it, and no certified segment covers it yet. */
export const ACCEPTED_NOT_FINAL = "accepted-not-final";

/** The fields of a `word` reply without the not-final word, and `final: false`; `null` for any other reply. A reply
 *  from a node before round 13 (no word) reads the same: no first answer is ever final. */
export function parseTakenReply(reply, word) {
  const line = String(reply ?? "").replace(/[\r\n]+$/, "");
  if (!line.startsWith(`${word}\t`)) return null;
  const fields = line.slice(word.length + 1).split("\t");
  if (fields.length > 1 && fields[fields.length - 1] === ACCEPTED_NOT_FINAL) fields.pop();
  return { fields, final: false };
}

/** The first field (a CID, an amount) of a `word` reply, or `null`. */
export function takenFirst(reply, word) {
  return parseTakenReply(reply, word)?.fields[0] ?? null;
}

/** The K22 statement a final refusal carries on its last two tab fields (`...<TAB>REFUSED<TAB><statement as hex of UTF-8>`), split from the reason.
 *  Why here: the node appends the statement to the refusal's last part, so a reader that splits "Missing" and "To fix" by pattern showed the hex as the remedy
 *  (the DAO page's stake lock, 2026-11-09). Every reader of an `ERR` or `KEEP_SEND_ERR` line calls this one function first.
 *  -> `{ reason, statement }`: `reason` without the statement, `statement` its decoded text, or null when the reply carries none. */
export function splitRefusalStatement(reason) {
  const parts = String(reason ?? "").split("\t");
  const at = parts.lastIndexOf("REFUSED");
  if (at < 0 || at !== parts.length - 2) return { reason: String(reason ?? ""), statement: null };
  const hex = parts[at + 1];
  if (!/^([0-9a-f]{2})+$/.test(hex)) return { reason: String(reason ?? ""), statement: null };
  return { reason: parts.slice(0, at).join("\t"), statement: new TextDecoder().decode(Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16))) };
}
