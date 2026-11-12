// `KEEP_RECEIVED`: the unspent credits a key has received, read by the key (kv1-d-credits-read; src/keeper_received.rs, grammars/keeper-received.fxn).
//
// Why this exists: a key paid by a plain keeper payment that never spent showed nothing on any public read (`KEEP_HEAD` none, `KOBJ_CREDITS` lane credits only, `KEEP_HISTORY` no row),
// so a wallet or Explore saw the payment only through a proof line the payer handed over. The line:
//
//   KEEP_RECEIVED<TAB><key>[<TAB><cursor or ->[<TAB><chain box>]]
//   -> KEEP_RECEIVED<TAB><key><TAB><chain box><TAB><credits held unspent in all>
//      ROW<TAB><kind><TAB><record cid><TAB><amount><TAB><receipt cid><TAB><paying key or -><TAB><paying position or ->
//      FPROOF<TAB><record><TAB><path><TAB><receipt><TAB>-<TAB>-          (after a row whose batch this node holds: the one proof line `readProofLine` reads)
//      KEEP_RECEIVED_END<TAB><next cursor, or - when none follow>
//   -> KEEP_RECEIVED_ERR<TAB><failure><TAB><missing><TAB><remedy>
//
// No imports: a page that pins this one file reads the reply with the same columns the node writes. A reply with no END line is cut short and reads as no answer, never as no credit.

const HEX64 = /^[0-9a-f]{64}$/;
const HEX64_OR_DASH = /^([0-9a-f]{64}|-)$/;
const DIGITS = /^(0|[1-9][0-9]*)$/;

/** One reply -> `{ key, chain, held, credits: [{ kind, record, amount, receipt, payer, pos, proofLine }], next }`, `{ refusal: { failure, missing, remedy } }`, or `null` when it does not read.
 *  `payer` and `pos` are `null` when the node no longer holds the batch; `proofLine` is the `FPROOF` line itself (hand it to `readProofLine` / the wallet's check), or `null`. */
export function parseKeyCredits(reply) {
  const lines = String(reply ?? "").split("\n").filter((l) => l !== "");
  if (lines.length === 0) return null;
  const first = lines[0].split("\t");
  if (first[0] === "KEEP_RECEIVED_ERR") return first.length === 4 ? { refusal: { failure: first[1], missing: first[2], remedy: first[3] } } : null;
  const last = lines[lines.length - 1].split("\t");
  if (first[0] !== "KEEP_RECEIVED" || first.length !== 4 || !HEX64.test(first[1]) || !HEX64.test(first[2]) || !DIGITS.test(first[3])) return null;
  if (last[0] !== "KEEP_RECEIVED_END" || last.length !== 2 || !HEX64_OR_DASH.test(last[1])) return null;
  const credits = [];
  for (const line of lines.slice(1, -1)) {
    const f = line.split("\t");
    if (f[0] === "ROW") {
      if (f.length !== 7 || !/^[A-Z][A-Z0-9]*$/.test(f[1]) || !HEX64.test(f[2]) || !DIGITS.test(f[3]) || !HEX64.test(f[4]) || !HEX64_OR_DASH.test(f[5]) || !/^([0-9]+|-)$/.test(f[6])) return null;
      credits.push({ kind: f[1], record: f[2], amount: BigInt(f[3]), receipt: f[4], payer: f[5] === "-" ? null : f[5], pos: f[6] === "-" ? null : Number(f[6]), proofLine: null });
    } else if (f[0] === "FPROOF") {
      const at = credits[credits.length - 1];
      if (!at || at.proofLine !== null || f.length < 6) return null;
      at.proofLine = line;
    } else return null;
  }
  return { key: first[1], chain: first[2], held: Number(first[3]), credits, next: last[1] === "-" ? null : last[1] };
}

/** Every unspent credit of `key`, page by page, until the node says none follow or `maxPages` pages were read (then `complete: false`, never a silent cut).
 *  `wire.send(line)` is the wire client's. A refusal or an unreadable reply stops the read and is returned as it is. */
export async function readKeyCredits(wire, key, { chain, maxPages = 64 } = {}) {
  const credits = [];
  let cursor = "-";
  let held = 0;
  for (let page = 0; page < maxPages; page += 1) {
    const reply = parseKeyCredits(await wire.send(chain ? `KEEP_RECEIVED\t${key}\t${cursor}\t${chain}` : `KEEP_RECEIVED\t${key}\t${cursor}`));
    if (reply === null) return { unreadable: true, credits, held, complete: false };
    if (reply.refusal) return { refusal: reply.refusal, credits, held, complete: false };
    held = reply.held;
    credits.push(...reply.credits);
    if (reply.next === null) return { credits, held, complete: true };
    cursor = reply.next;
  }
  return { credits, held, complete: false };
}
