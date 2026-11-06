// Layer: app (a client store). The durable store for the signing guard's holds in Node (`flx-signing-guard.mjs`, `holdSigned`).
// Why: a CLI that signs a record and exits lost its hold with the process, so the next run could sign a second, different record
// at the same position, which freezes the key. A browser keeps its holds in localStorage; Node had only memory.
// Format: a local `.fxn` file in its own grammar, one record per line, split on `-`, no JSON:
//   HOLD-K<hex of utf8 of the hold's key>-V<hex of utf8 of the hold's value>     a hold set (the newest line for a key wins)
//   DROP-K<hex of utf8 of the hold's key>                                          a hold released
// Each set or delete is ONE append (`appendFileSync`), and the file is read ONCE when the store opens. No fsync: the held bytes are public
// once sent and the node holds them too, so a lost tail only falls back to the witness read (`chainPosition`), never to a second signature.
// A line that does not read (a torn last write) is skipped, because a hold that is lost is refused again by the witnesses, not trusted.

const HEX = /^(?:[0-9a-f]{2})*$/;
const enc = new TextEncoder();
const dec = new TextDecoder();
const hexOf = (text) => Array.from(enc.encode(text), (b) => b.toString(16).padStart(2, "0")).join("");
const textOf = (hex) => (HEX.test(hex) ? dec.decode(Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16))) : null);

/** One file line read back: `{ set: true, key, value }`, `{ set: false, key }`, or null when it does not read. */
export function readHoldLine(line) {
  // not a ledger box reader: a line of the hold file's own grammar (HOLD and DROP records), not a ledger entry.
  const boxes = line.split("-");
  const label = boxes[0];
  const key = boxes[1]?.startsWith("K") ? textOf(boxes[1].slice(1)) : null;
  if (key === null) return null;
  if (label === "DROP" && boxes.length === 2) return { set: false, key };
  const value = boxes[2]?.startsWith("V") ? textOf(boxes[2].slice(1)) : null;
  return label === "HOLD" && boxes.length === 3 && value !== null ? { set: true, key, value } : null;
}

/** The hold store over `path`, with `fs` (`node:fs`, passed in so a browser build never imports it). Opens by reading the file once. */
export function fileHoldStore(path, fs) {
  const held = new Map();
  let text = "";
  try {
    text = fs.readFileSync(path, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  for (const line of text.split("\n")) {
    const read = line ? readHoldLine(line) : null;
    if (!read) continue;
    if (read.set) held.set(read.key, read.value);
    else held.delete(read.key);
  }
  return {
    get: (k) => held.get(k) ?? null,
    set: (k, v) => {
      fs.appendFileSync(path, `HOLD-K${hexOf(k)}-V${hexOf(v)}\n`);
      held.set(k, v);
    },
    delete: (k) => {
      fs.appendFileSync(path, `DROP-K${hexOf(k)}\n`);
      held.delete(k);
    },
  };
}
