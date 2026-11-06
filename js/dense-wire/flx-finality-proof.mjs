// The ONE check of a keeper receipt in a wallet (`docs/design/FXN_KEEPERS.md` K17, K17.1, KT2;
// `speed-safety/client-verify.md`). Layer: capability, the browser's half of `flx-cap-keeper`; the word "final" on a screen
// is the app's, in `flx-payment-status.mjs`. Native Web Crypto only: no WASM, no tweetnacl, no dependency beyond two sibling
// modules. Every site and the FXN Browser copy this file byte for byte through their pins; do not write a second one.
//
// The wallet decides, from bytes it checks, and no node's word enters. A node can withhold a proof, so the payment reads
// as pending. It cannot produce one. Nothing here reads a clock and nothing polls: a proof checked a day later passes
// the same way, against the directory the wallet holds that day.
//
// A proof (`FPROOF`, wire only, K2):
//   record      the sender's value record, in the one shape of `flx_cap_ledger::list` (KNXFER2 and the other value kinds)
//   path        its Merkle path to the receipt's root: `0`, or `L<hex>` / `R<hex>` steps joined by `.`
//   receipt     the keeper's KKRCPT1: `...-N<hex "krcpt">-KKKRCPT1-B<open value>NATIVE-J<h>-C<prev>-C<root>-C<head K20
//               counts from>-C<directory head>-S`, signed on `network_covered`. A KKRCPT1 reads nowhere: K14 named the
//               kinds before the first record, so no node writes one and a second spelling would only widen the door
//   assignment  the KKEEP1 the record cites as its `C[3]`: the sender named this keeper under its own signature
//   head        the KKDIR1 the receipt cites, or null when the wallet saw it while folding the lane
//   entries     KKDIR1 entries past the wallet's head, oldest first, or none
//   safe        only when the record's G is a safe (K10.3, `flx-safe-seal.mjs`): `{ config, recordApprovals, assignmentApprovals,
//               links }`. The record and its KKEEP1 then carry the safe's seal in S, in place of a signature by G
//
// What a verdict's `kind` says (`checkProof` never throws):
//   proven      every check passed and the amount is at or under the keeper's instant cap (K17, K20): final
//   above-cap   every check passed, and the amount is over c = B / D: final only once pinned (K17). Pins are not read here
//   held        the wallet holds a receipt it cannot finish checking: its directory is behind the head the receipt cites, or a
//               part of the proof is missing. No signature was judged, so this says nothing for or against the payment
//   pending     no keeper on the directory stands behind it (K27.0): no receipt, an unlisted signer, or no root in this wallet
//   refused     a check failed. `code`, `failure`, `missing` and `remedy` name which one
//
// What it cannot see, by name:
//   - a conviction past the head the wallet holds. A wallet fed only old entries by an eclipse takes one such receipt.
//     Loss is at most c per payment, and the insurance account covers it (client-verify section 3);
//   - a keeper that forked, or a list that moved away. Those receipts verify. The holder is the victim, its proof is
//     the claim, and the bond pays (K17, K21). Final means provable and paid, never impossible;
//   - a revoked or backdated member key on a safe's list. A wallet reads only the delegation links the proof carries, so it
//     cannot see a revocation. A keeper that receipts such a record is the party that cheated, and its bond pays (K10.3).

import { sha256Hex, hexToBytes, bytesToHex } from "./flx-crypto.mjs";
import { verifyEd25519 } from "./flx-ed25519.mjs";
import { networkCovered, networkRoot, SEGMENT_TIME_SKEW_SECS } from "./flx-builders.mjs";
import { PAGE_NETWORK } from "./fxn-network.mjs";
import * as shadow from "./flx-v1-shadow.mjs";
// Migration step 3: this file's record readers, in shadow beside the generated V1 reader.
const OPEN_DOOR = new shadow.Door("flx-finality-proof open");
const VALUE_DOOR = new shadow.Door("flx-finality-proof readValueRecord");
import { openSafe, readSafeBox, renderSafeBox } from "./flx-safe-seal.mjs";

/** OWNER VALUE, one per network: the directory root every wallet ships, 64 lowercase hex: foundation node 0's key, made
 *  by the genesis ceremony (`keeper_genesis.rs`). A wallet takes it from here and from nowhere else, as it takes the
 *  network tag. Empty means not filed: this network has no keeper directory yet, so no payment on it reads as a keeper's
 *  final, and its pages keep the seat path until the ceremony fills this in. Filling it in retires `CONFIRMED`. */
export const KEEPER_DIRECTORY_ROOTS = Object.freeze({
  "fxn-devnet": "",
});

/** `Params::instant_divisor`, D: one payment is final on a bare receipt up to bond / D (K20). */
export const INSTANT_DIVISOR = 10n;
/** `flx_cap_keeper::directory::DIRECTORY_HEARTBEAT_SECS`: the most seconds between two directory entries (KT2). */
export const DIRECTORY_HEARTBEAT_SECS = 60;
/** How many entries' CIDs a lane remembers, so a receipt citing a recent head needs no head on the wire. About 17 hours at
 *  one entry a minute, and an older head simply rides in the proof. */
export const RECENT_HEADS = 1024;

const LEDGER_ENTRY = "LEDGERENTRY";
const UNIT = "NATIVE";
/** `flx_cap_ledger::list::MAX_RECORD_AMOUNT` and `MAX_AMOUNT_DIGITS`: the door's amount rule. */
const MAX_RECORD_AMOUNT = (1n << 63n) - 1n;
const MAX_AMOUNT_DIGITS = 19;
/** `flx_cap_ledger::list::MAX_CREDITS` and `FIXED_C`. */
const MAX_CREDITS = 64;
const FIXED_C = 4;
const U64_MAX = (1n << 64n) - 1n;
const TEXT_LIMIT = 65536;
/** A batch holds at most 256 records, so a real path has 8 steps. This bound only stops a line that costs hashes. */
const MAX_PATH_STEPS = 64;
/** `flx_wire::stamp::MILLIS_CUT`. */
const MILLIS_CUT = 100_000_000_000;
const VALUE_KINDS = Object.freeze(["KNXFER2", "KNLOCK1", "KSTAKE1", "KLOCK1", "KDOMBUY1", "KDOMRENT1", "KCRBUY1", "KSALE1"]);
const DIRECTORY_USES = Object.freeze(["BOND", "CONVICT", "LEAVE", "HEAD", "ROOT"]);
const LEAF_DOMAIN = "FXN-KRCPT-LEAF-V1\0";
const NODE_DOMAIN = "FXN-KRCPT-NODE-V1\0";

const enc = new TextEncoder();
const hexOfAscii = (text) => bytesToHex(enc.encode(text));
const isHash = (text) => /^[0-9a-f]{64}$/.test(text ?? "");
const canonicalDigits = (text, max) => typeof text === "string" && text.length > 0 && text.length <= max && /^[0-9]+$/.test(text) && (text === "0" || text[0] !== "0");

/** A refusal: the failure, what is missing, and what the asker can supply. */
function refused(code, failure, missing, remedy) {
  return { kind: "refused", final: false, code, failure, missing, remedy };
}

/** A verdict that says the proof does not yet make money: same three parts as a refusal. */
function notYet(kind, code, failure, missing, remedy, extra = {}) {
  return { kind, final: false, code, failure, missing, remedy, ...extra };
}

class ShapeError extends Error {}
const bad = (what) => new ShapeError(what);

function amountOf(box, label, name) {
  const digits = box?.startsWith(label) && box.endsWith(UNIT) ? box.slice(label.length, -UNIT.length) : null;
  if (!canonicalDigits(digits, MAX_AMOUNT_DIGITS)) throw bad(`${name} is not <digits>${UNIT}`);
  const value = BigInt(digits);
  if (value > MAX_RECORD_AMOUNT) throw bad(`${name} is past the largest amount a record may state`);
  return value;
}

function positionOf(box) {
  const digits = box?.startsWith("J") ? box.slice(1) : null;
  if (!canonicalDigits(digits, 20) || BigInt(digits) > U64_MAX) throw bad("J is not a position");
  return BigInt(digits);
}

function cidsOf(boxes, what) {
  return boxes.map((b) => {
    if (!b.startsWith("C") || !isHash(b.slice(1))) throw bad(`${what}: a C box is not 64 lowercase hex`);
    return b.slice(1);
  });
}

/** The second a stamp falls in (`flx_wire::stamp::second`). */
const secondOf = (m) => (m > MILLIS_CUT ? Math.floor(m / 1000) : m);

/** The boxes every keeper ledger entry opens with: G, Y, V, M, H, then its lane's N when it has one, then K. Each box is
 *  read in its own place with its own payload rule and nothing else may stand there, so one record has one spelling: the
 *  same guarantee as the canonical re-render of `flx-cap-keeper`, by construction. */
function open(text, kind, lane) {
  shadow.firstLetters(OPEN_DOOR, String(text));
  if (typeof text !== "string" || text.length > TEXT_LIMIT || !/^[A-Za-z0-9-]+$/.test(text)) throw bad(`the ${kind} holds a byte outside [A-Za-z0-9-], or is over ${TEXT_LIMIT} bytes`);
  const at = text.lastIndexOf("-S");
  const signature = at < 0 ? "" : text.slice(at + 2);
  if (!/^[0-9a-f]{128}$/.test(signature)) throw bad(`the ${kind} does not end in S with 128 lowercase hex`);
  const prefix = text.slice(0, at);
  const boxes = prefix.split("-");
  const key = boxes[0]?.startsWith("G") ? boxes[0].slice(1) : "";
  if (!isHash(key)) throw bad(`the ${kind}'s G is not a public key`);
  if (boxes[1] !== `Y${LEDGER_ENTRY}` || boxes[2] !== "V1") throw bad(`the ${kind} is not a version 1 ledger entry`);
  const m = boxes[3]?.startsWith("M") ? boxes[3].slice(1) : "";
  if (!canonicalDigits(m, 19) || BigInt(m) > MAX_RECORD_AMOUNT) throw bad(`the ${kind}'s M is not plain digits`);
  if (boxes[4] !== `H${hexOfAscii(key)}`) throw bad(`the ${kind}'s H is not the hex of its G`);
  let next = 5;
  if (lane) {
    if (boxes[next] !== `N${hexOfAscii(lane)}`) throw bad(`the ${kind} is not on lane ${lane}`);
    next += 1;
  }
  if (boxes[next] !== `K${kind}`) throw bad(`its kind is not ${kind}`);
  return { text, prefix, signature, key, m, boxes, next: next + 1 };
}

/** Read a value record without checking its signature: the mirror of `flx_cap_ledger::list::read_value`. Throws. */
export function readValueRecord(text) {
  shadow.firstLetters(VALUE_DOOR, String(text));
  const boxes0 = typeof text === "string" ? text.split("-") : [];
  const kind = boxes0[5]?.startsWith("K") ? boxes0[5].slice(1) : "";
  if (!VALUE_KINDS.includes(kind)) throw bad("its kind is not a value kind");
  const o = open(text, kind, null);
  const b = o.boxes;
  const to = b[6]?.startsWith("W") ? b[6].slice(1) : "";
  const okTo = kind === "KNXFER2" ? isHash(to) : to.length >= 2 && to.length <= 256 && to.length % 2 === 0 && /^[0-9a-f]+$/.test(to);
  if (!okTo) throw bad("W is not where T goes");
  const amount = amountOf(b[7], "T", "T");
  const fee = amountOf(b[8], "F", "F");
  const balanceAfter = amountOf(b[9], "B", "B");
  const position = positionOf(b[10]);
  const cs = cidsOf(b.slice(11), "the value record");
  if (cs.length < FIXED_C || (cs.length - FIXED_C) % 2 !== 0 || (cs.length - FIXED_C) / 2 > MAX_CREDITS) throw bad("its C boxes are not prev, chain, subject, keeper assignment and each credit's record and receipt");
  return { ...o, kind, to, amount, fee, balanceAfter, position, prev: cs[0], chain: cs[1], subject: cs[2], keeperRef: cs[3] };
}

/** Read a KKEEP1 on a list without checking its signature: `flx_cap_keeper::read_keeper_record`. Throws. */
export function readAssignment(text) {
  const o = open(text, "KKEEP1", null);
  const b = o.boxes;
  const keeper = b[6]?.startsWith("W") ? b[6].slice(1) : "";
  if (!isHash(keeper)) throw bad("the KKEEP1's W is not the keeper's public key");
  const balanceAfter = amountOf(b[7], "B", "B");
  const position = positionOf(b[8]);
  const cs = cidsOf(b.slice(9), "the KKEEP1");
  if (cs.length !== 3) throw bad("a KKEEP1 has exactly three C references");
  return { ...o, keeper, balanceAfter, position, prev: cs[0], chain: cs[1], bondRef: cs[2] };
}

/** Read a payment KKRCPT1 in its genesis shape, K20's `B` and KT2's last `C` both present, without checking its signature.
 *  A pool or object lane's receipt fails on its lane box, so it never opens a payment. Throws. */
export function readReceipt(text) {
  const o = open(text, "KKRCPT1", "krcpt");
  const b = o.boxes;
  const openValue = amountOf(b[o.next], "B", "the open value B");
  const position = positionOf(b[o.next + 1]);
  const cs = cidsOf(b.slice(o.next + 2), "the receipt");
  if (cs.length !== 4) throw bad("a receipt has four C references: the previous receipt, the batch root, the head its open value counts from, and the directory head");
  return { ...o, keeper: o.key, openValue, position, prev: cs[0], root: cs[1], cited: cs[2], directoryHead: cs[3] };
}

/** Read a KKDIR1 without checking its signature: `flx_cap_keeper::directory::read_directory_entry`. Throws. */
export function readDirectoryEntry(text) {
  const o = open(text, "KKDIR1", "kdir");
  const b = o.boxes;
  const use = b[o.next]?.startsWith("R") ? b[o.next].slice(1) : "";
  if (!DIRECTORY_USES.includes(use)) throw bad("R is not one of its use words");
  const subject = b[o.next + 1]?.startsWith("W") ? b[o.next + 1].slice(1) : "";
  if (!isHash(subject)) throw bad("W is not a public key");
  const bond = amountOf(b[o.next + 2], "B", "B");
  if (use !== "BOND" && bond !== 0n) throw bad("only a BOND entry states an amount");
  const position = positionOf(b[o.next + 3]);
  const cs = cidsOf(b.slice(o.next + 4), "the directory entry");
  if (cs.length !== 3) throw bad("a directory entry has exactly three C references");
  return { ...o, writer: o.key, use, subject, bond, position, prev: cs[0], cite: cs[1], chain: cs[2], second: secondOf(Number(o.m)) };
}

/** Parse a path's wire form into `[{ side, sibling }]`. Throws. */
export function readPath(text) {
  if (text === "0") return [];
  const steps = String(text ?? "").split(".");
  if (steps.length > MAX_PATH_STEPS) throw bad(`the path has more than ${MAX_PATH_STEPS} steps`);
  return steps.map((step) => {
    if (!/^[LR][0-9a-f]{64}$/.test(step)) throw bad("a path step is not L or R and 64 lowercase hex");
    return { side: step[0], sibling: hexToBytes(step.slice(1)) };
  });
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));

function beBytes(value, width) {
  const out = new Uint8Array(width);
  let rest = value;
  for (let i = width - 1; i >= 0; i--) {
    out[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
}

/** `flx_cap_keeper::Leaf::hash` of a value record whose CID is `cid`. Every field at its fixed width. */
export async function leafHash(record, cid) {
  return sha256(concat([enc.encode(LEAF_DOMAIN), hexToBytes(record.key), hexToBytes(record.chain), beBytes(record.position, 8), hexToBytes(cid), hexToBytes(record.prev), beBytes(record.amount, 16), beBytes(record.balanceAfter, 16)]));
}

/** `flx_cap_keeper::root_from_path`, as lower hex. */
export async function rootFromPath(leaf, path) {
  let at = leaf;
  const domain = enc.encode(NODE_DOMAIN);
  for (const { side, sibling } of path) at = await sha256(side === "L" ? concat([domain, sibling, at]) : concat([domain, at, sibling]));
  return bytesToHex(at);
}

/** One Ed25519 check through the one verifier (K18.1), which decides by its own pre-checks and not by the runtime. */
async function verify(pubHex, bytes, signature) {
  try {
    return await verifyEd25519(pubHex, bytes, signature);
  } catch {
    return false;
  }
}

/** The directory lane as one wallet folds it from the root it ships: the mirror of `flx_cap_keeper::directory::DirectoryLane`.
 *  It keeps what each entry established and never the entries. Only `ingest` moves it, and it never moves back. */
export class DirectoryLane {
  constructor(network, root, networkRootHex) {
    this.network = network;
    this.root = root;
    this.networkRoot = networkRootHex;
    this.writers = [{ from: 0n, key: root }];
    this.head = null;
    this.bonds = new Map();
    this.convicted = new Map();
    this.left = new Map();
    this.recent = new Map();
  }

  writerAt(position) {
    let key = null;
    for (const w of this.writers) if (w.from <= position) key = w.key;
    return key;
  }

  /** `{ amount, from, bondRef }` of `keeper` on `chain`, `bondRef` being the CID of its KKBOND1, which a KKEEP1 cites. A
   *  convicted keeper has none. */
  bondOf(keeper, chain) {
    return this.convicted.has(keeper) ? null : this.bonds.get(`${keeper}:${chain}`) ?? null;
  }

  /** Each bonded keeper on `chain` in good standing, `{ keeper, amount, from, bondRef }`: who a wallet may name in its KKEEP1. */
  keepersOn(chain) {
    const out = [];
    for (const [slot, bond] of this.bonds) {
      const [keeper, on] = slot.split(":");
      if (on === chain && !this.convicted.has(keeper)) out.push({ keeper, ...bond });
    }
    return out;
  }

  /** Why `entry` is not by the lane's writer at its position, signed on this network; null when it is. */
  async writerRefusal(entry) {
    const writer = this.writerAt(entry.position);
    const covered = networkCovered(this.network, enc.encode(entry.prefix));
    if (writer === entry.writer && (await verify(entry.writer, covered, entry.signature))) return null;
    return refused(
      "DirectoryForged",
      `The keeper directory entry at position ${entry.position} is not signed by the key that writes there.`,
      "an entry signed on this network by the root this wallet ships, or by the key the last ROOT entry names",
      "take the directory from a node of this network; a wallet that needs another root needs another release",
    );
  }

  /** Fold entries past the head, oldest first. An entry at or below the head changes nothing, so an old lane replayed at a
   *  wallet cannot move it back, and a second entry at a position this wallet remembers is the writer's fork, named.
   *  Returns a refusal or null. */
  async ingest(texts) {
    for (const text of texts ?? []) {
      let entry;
      try {
        entry = readDirectoryEntry(text);
      } catch (e) {
        return unreadable("directory entry", e);
      }
      const cid = await sha256Hex(text);
      if (this.head && entry.position <= this.head.position) {
        const seen = this.recent.get(entry.position.toString());
        if (seen && seen !== cid && !(await this.writerRefusal(entry))) return directoryFork(entry.position);
        continue;
      }
      const why = await this.writerRefusal(entry);
      if (why) return why;
      const wantPosition = this.head ? this.head.position + 1n : 0n;
      const wantPrev = this.head ? this.head.cid : this.networkRoot;
      if (entry.position !== wantPosition || entry.prev !== wantPrev) {
        return notYet("held", "DirectoryBehind", `The keeper directory entry at position ${entry.position} does not follow this wallet's copy.`, `the entries from position ${wantPosition}`, "connect to a node so the wallet can update its keeper directory");
      }
      if (this.head && entry.second < this.head.second) return refused("DirectoryForged", `The keeper directory entry at position ${entry.position} is stamped before the entry it follows.`, "an entry time that never falls along the lane", "take the directory from a node of this network");
      this.fold(entry, cid);
    }
    return null;
  }

  fold(entry, cid) {
    const slot = `${entry.subject}:${entry.chain}`;
    if (entry.use === "BOND") {
      // A raised bond keeps the position its first BOND stood at, as the Rust fold does (L6): only the amount and the cited ref move.
      const held = this.bonds.get(slot);
      this.bonds.set(slot, { amount: entry.bond, from: held ? held.from : entry.position, bondRef: entry.cite });
      this.left.delete(slot);
    } else if (entry.use === "CONVICT") {
      if (!this.convicted.has(entry.subject)) this.convicted.set(entry.subject, entry.position);
    } else if (entry.use === "LEAVE") {
      if (this.bonds.delete(slot)) this.left.set(slot, entry.position);
    } else if (entry.use === "ROOT") {
      this.writers.push({ from: entry.position + 1n, key: entry.subject });
    }
    this.head = { position: entry.position, cid, second: entry.second };
    this.remember(entry.position, cid, entry.second);
  }

  remember(position, cid, second) {
    this.recent.set(position.toString(), cid);
    this.recent.set(cid, { position, second });
    while (this.recent.size > RECENT_HEADS * 2) {
      const oldest = this.recent.keys().next().value;
      this.recent.delete(oldest);
    }
  }

  /** The lane as FLX text, one record per line, in this store's own grammar. Nothing is reserved here; each line splits on
   *  `-` and each box takes its label:
   *    O<root>-P<network root>                  the root it was folded from
   *    A<position>-C<cid>-M<second>             the head
   *    W<from position>-G<key>                  who writes from that position, past the first
   *    B<keeper>-N<chain>-T<amount>-J<from>-C<KKBOND1 cid>     a bond in force
   *    X<keeper>-J<position>                    a conviction
   *    L<keeper>-N<chain>-J<position>           a keeper that left */
  toText() {
    const lines = [`O${this.root}-P${this.networkRoot}`];
    if (this.head) lines.push(`A${this.head.position}-C${this.head.cid}-M${this.head.second}`);
    for (const w of this.writers.slice(1)) lines.push(`W${w.from}-G${w.key}`);
    for (const [slot, b] of this.bonds) {
      const [keeper, chain] = slot.split(":");
      lines.push(`B${keeper}-N${chain}-T${b.amount}-J${b.from}-C${b.bondRef}`);
    }
    for (const [keeper, at] of this.convicted) lines.push(`X${keeper}-J${at}`);
    for (const [slot, at] of this.left) {
      const [keeper, chain] = slot.split(":");
      lines.push(`L${keeper}-N${chain}-J${at}`);
    }
    return lines.join("\n");
  }

  /** Read `toText` back into this empty lane. False, with the lane left empty, when the text was folded from another root or
   *  does not read: the wallet then folds again from its own root, and a stored root is never believed. */
  fromText(text) {
    const fresh = () => {
      this.writers = [{ from: 0n, key: this.root }];
      this.head = null;
      this.bonds = new Map();
      this.convicted = new Map();
      this.left = new Map();
      this.recent = new Map();
      return false;
    };
    const lines = String(text ?? "").split("\n");
    if (lines[0] !== `O${this.root}-P${this.networkRoot}`) return false;
    for (const line of lines.slice(1)) {
      // not a ledger box reader: a line of the directory lane's own file (A position, C head, M second), not a ledger entry.
      const b = line.split("-");
      const value = (i, label) => (b[i]?.startsWith(label) ? b[i].slice(label.length) : null);
      if (line[0] === "A" && isHash(value(1, "C")) && canonicalDigits(value(0, "A"), 20) && canonicalDigits(value(2, "M"), 19)) {
        this.head = { position: BigInt(value(0, "A")), cid: value(1, "C"), second: Number(value(2, "M")) };
        this.remember(this.head.position, this.head.cid, this.head.second);
      } else if (line[0] === "W" && canonicalDigits(value(0, "W"), 20) && isHash(value(1, "G"))) {
        this.writers.push({ from: BigInt(value(0, "W")), key: value(1, "G") });
      } else if (line[0] === "B" && isHash(value(0, "B")) && isHash(value(1, "N")) && canonicalDigits(value(2, "T"), 19) && canonicalDigits(value(3, "J"), 20) && isHash(value(4, "C"))) {
        this.bonds.set(`${value(0, "B")}:${value(1, "N")}`, { amount: BigInt(value(2, "T")), from: BigInt(value(3, "J")), bondRef: value(4, "C") });
      } else if (line[0] === "X" && isHash(value(0, "X")) && canonicalDigits(value(1, "J"), 20)) {
        this.convicted.set(value(0, "X"), BigInt(value(1, "J")));
      } else if (line[0] === "L" && isHash(value(0, "L")) && isHash(value(1, "N")) && canonicalDigits(value(2, "J"), 20)) {
        this.left.set(`${value(0, "L")}:${value(1, "N")}`, BigInt(value(2, "J")));
      } else {
        return fresh();
      }
    }
    return true;
  }
}

function unreadable(what, error) {
  if (!(error instanceof ShapeError)) throw error;
  return refused("ProofUnreadable", `The ${what} in this proof does not read: ${error.message}.`, `a ${what} in its one shape (FXN_KEEPERS.md K2)`, "ask the keeper or the payer for the proof again");
}

function directoryFork(position) {
  return refused("DirectoryFork", `The keeper directory holds two signed entries at position ${position}.`, "one entry per position", "stop trusting new receipts on this network and report both entries to the foundation");
}

const NO_RECEIPT_FAILURE = "No keeper on the directory has signed a receipt for this payment.";

/** The one check. `wallet` is `{ network, lane }`, from `openKeeperWallet`. `proof` is the `FPROOF` above. `payee`, when
 *  given, is the key this wallet expects to be paid. Cheapest check first, so a forged proof costs the least: shapes, the
 *  directory, the keeper's standing, the sender's naming of its keeper, hashes, and the two signatures last. */
export async function checkProof(wallet, proof, { payee = null } = {}) {
  if (!wallet?.lane) return notYet("pending", "NoRoot", "This wallet has no keeper directory root for this network.", "the root, built into the wallet at the genesis ceremony", "update the wallet once this network has held its genesis");
  if (!proof?.record) return notYet("pending", "NoProof", "This wallet holds no proof for this payment.", "the record, its path, the keeper's receipt and the keeper's assignment", "ask the payer for the proof, or the keeper with KEEP_GET");

  let record;
  try {
    record = readValueRecord(proof.record);
  } catch (e) {
    return unreadable("record", e);
  }
  const facts = { amount: record.amount, fee: record.fee, to: record.to, payer: record.key, position: record.position, kindWord: record.kind };
  if (payee && record.to !== payee) return refused("WrongPayee", "This proof pays another key.", `a payment to ${payee}`, "ask the payer for the proof of the payment to you");
  if (!proof.receipt) return notYet("pending", "NoReceipt", NO_RECEIPT_FAILURE, "a receipt from the keeper this list names", "wait for the keeper's receipt, or file the signed record with that keeper", facts);

  let receipt, path, assignment, head;
  try {
    receipt = readReceipt(proof.receipt);
  } catch (e) {
    return unreadable("receipt", e);
  }
  try {
    path = readPath(proof.path);
  } catch (e) {
    return unreadable("path", e);
  }
  facts.keeper = receipt.keeper;
  const lane = wallet.lane;

  // The directory: the entries that ride with the proof, then the head the receipt cites.
  const moved = await lane.ingest(proof.entries);
  if (moved) return { ...moved, ...facts };
  if (proof.head) {
    try {
      head = readDirectoryEntry(proof.head);
    } catch (e) {
      return unreadable("directory head", e);
    }
    const cid = await sha256Hex(proof.head);
    if (cid !== receipt.directoryHead) return refused("WrongDirectoryHead", "The directory head in this proof is not the one the receipt cites.", `the head with CID ${receipt.directoryHead}`, "ask the keeper or a node for that head");
    const why = await lane.writerRefusal(head);
    if (why) return { ...why, ...facts };
    if (lane.head && head.position <= lane.head.position) {
      const seen = lane.recent.get(head.position.toString());
      if ((seen && seen !== cid) || (head.position === lane.head.position && lane.head.cid !== cid)) return directoryFork(head.position);
    }
  }
  const cited = head ? { position: head.position, second: head.second } : lane.recent.get(receipt.directoryHead);
  if (!cited || !lane.head || cited.position > lane.head.position) {
    return notYet("held", "DirectoryBehind", "This wallet's keeper directory is behind the head this receipt cites.", cited ? `the directory entries up to position ${cited.position}` : `the directory head with CID ${receipt.directoryHead}`, "connect to a node so the wallet can update its keeper directory", facts);
  }

  // The keeper's standing, as the wallet's own fold says it. A conviction counts however old a head the receipt cites.
  const convictedAt = lane.convicted.get(receipt.keeper);
  if (convictedAt !== undefined) {
    return { ...refused("KeeperConvicted", `This keeper was convicted at directory position ${convictedAt}.`, "a receipt from a keeper in good standing", "if you hold goods against this payment, claim through that keeper's bond with this proof"), ...facts };
  }
  const bond = lane.bondOf(receipt.keeper, record.chain);
  if (!bond) {
    const leftAt = lane.left.get(`${receipt.keeper}:${record.chain}`);
    if (leftAt !== undefined) return { ...refused("KeeperLeft", `This keeper left the directory at position ${leftAt}.`, "a receipt from a keeper whose bond is held", "ask the payer to pay through a bonded keeper"), ...facts };
    return notYet("pending", "KeeperNotListed", "The key that signed this receipt is not a bonded keeper on the directory.", "a receipt from a keeper on the directory", "ask the payer to file this payment with a keeper on the directory", facts);
  }
  if (cited.position < bond.from) {
    return { ...refused("DirectoryOld", `This receipt cites directory position ${cited.position}, older than this keeper's bond at position ${bond.from}.`, "a receipt citing a head at or past the keeper's bond", "ask the keeper for a receipt citing a current head"), ...facts };
  }
  const receiptSecond = secondOf(Number(receipt.m));
  if (receiptSecond < cited.second || receiptSecond > cited.second + SEGMENT_TIME_SKEW_SECS + DIRECTORY_HEARTBEAT_SECS) {
    return { ...refused("ReceiptTime", `This receipt is stamped ${receiptSecond}, outside what the directory head it cites allows.`, `a stamp from ${cited.second} to ${cited.second + SEGMENT_TIME_SKEW_SECS + DIRECTORY_HEARTBEAT_SECS}`, "keep this proof: it is evidence against the keeper"), ...facts };
  }

  // The sender named this keeper under its own signature, so a bonded key the sender never named cannot make it final.
  if (!proof.assignment) return notYet("held", "NoAssignment", "This wallet does not hold the record that names this list's keeper.", `the KKEEP1 with CID ${record.keeperRef}`, "ask the payer for it, or a node with KEEP_GET", facts);
  try {
    assignment = readAssignment(proof.assignment);
  } catch (e) {
    return unreadable("keeper assignment", e);
  }
  const wrongKeeper = (what) => ({ ...refused("WrongKeeper", `This receipt's keeper is not the keeper the sender named: ${what}.`, "a receipt from the keeper the sender's own KKEEP1 names", "if you hold goods against this payment, keep the proof: it is evidence against that keeper"), ...facts });
  if ((await sha256Hex(proof.assignment)) !== record.keeperRef) return wrongKeeper("the KKEEP1 given is not the one the record cites");
  if (assignment.key !== record.key) return wrongKeeper("another key signed that KKEEP1");
  if (assignment.chain !== record.chain) return wrongKeeper("that KKEEP1 names another chain");
  if (assignment.position >= record.position) return wrongKeeper("that KKEEP1 stands at or past the record");
  if (assignment.keeper !== receipt.keeper) return wrongKeeper("that KKEEP1 names another keeper");

  // A safe has no key: its configuration must hash to the record's G before any approval is worth reading.
  let safe = null;
  if (proof.safe) {
    safe = await openSafe(wallet.network, record.key, proof.safe);
    if (safe.refusal) return { ...refused(safe.refusal.code, safe.refusal.failure, safe.refusal.missing, safe.refusal.remedy), ...facts };
  }

  // Hashes: the record to its leaf, the leaf up its path, to the root the keeper signed.
  const recordCid = await sha256Hex(proof.record);
  const root = await rootFromPath(await leafHash(record, recordCid), path);
  if (root !== receipt.root) return { ...refused("BadPath", "This record's path does not lead to the root of this receipt.", "the record's own Merkle path to the receipt's root", "ask the keeper for this record's path"), ...facts };

  // Signatures: the sender over its record, the keeper over its receipt on this network, the sender's naming of its keeper.
  // A safe's seal stands where each of the first and last of those would: K of its FXN IDs, at each record's own M.
  if (safe) {
    const why = (await safe.sealRefusal(record.prefix, record.signature, proof.safe.recordApprovals, secondOf(Number(record.m)))) ?? (await safe.sealRefusal(assignment.prefix, assignment.signature, proof.safe.assignmentApprovals, secondOf(Number(assignment.m))));
    if (why) return { ...refused(why.code, why.failure, why.missing, why.remedy), ...facts };
  } else if (!(await verify(record.key, enc.encode(record.prefix), record.signature))) return { ...refused("BadSender", "The sender's signature on this record does not verify.", "a record signed by the key in its G box", "ask the payer for the record as it signed it"), ...facts };
  if (!safe && !(await verify(assignment.key, enc.encode(assignment.prefix), assignment.signature))) return wrongKeeper("the sender's signature on that KKEEP1 does not verify");
  if (!(await verify(receipt.keeper, networkCovered(wallet.network, enc.encode(receipt.prefix)), receipt.signature))) {
    return { ...refused("BadReceipt", `The keeper's signature on this receipt does not verify on ${wallet.network}.`, `a receipt the keeper signed on ${wallet.network}`, "ask the keeper of this network for the receipt; a receipt from another network never verifies here"), ...facts };
  }

  // The caps (K20). A receipt over the bond's cover is refused; a payment over c is good and not final yet.
  const proved = { ...facts, recordCid, receiptCid: await sha256Hex(proof.receipt), lanePosition: receipt.position, bond: bond.amount, cap: bond.amount / INSTANT_DIVISOR, openValue: receipt.openValue };
  if (receipt.openValue > bond.amount) return { ...refused("OpenOverBond", `This keeper states ${receipt.openValue} open against a bond of ${bond.amount}.`, "a receipt whose open value is at or under the keeper's bond", "wait until this keeper's open value falls, or ask the payer to use another keeper"), ...proved };
  if (record.amount > proved.cap) return notYet("above-cap", "AboveCap", `This payment is above this keeper's instant cap of ${proved.cap}.`, "the pin statements for the segment that carries this receipt", "wait for its batch to be pinned", proved);
  return { kind: "proven", final: true, ...proved };
}

/** The root this wallet ships for `network`, or "" when none is filed. */
export function keeperRootOf(network = PAGE_NETWORK) {
  return Object.hasOwn(KEEPER_DIRECTORY_ROOTS, network) ? KEEPER_DIRECTORY_ROOTS[network] : "";
}

const storeKey = (network) => `fxn-keeper-directory-${network}`;

/** The wallet's held directory and key cache for `network`, read back from `storage` (any object with `getItem` and
 *  `setItem`: localStorage in a page; `null` keeps it in memory). `root` is for a test: a page leaves it out, so the root is the
 *  one built in above. With no root filed, `lane` is null and every check reads pending. */
export async function openKeeperWallet({ network = PAGE_NETWORK, storage = null, root = keeperRootOf(network) } = {}) {
  const lane = root ? new DirectoryLane(network, root, await networkRoot(network)) : null;
  if (lane && storage) {
    try {
      const held = storage.getItem(storeKey(network));
      if (held) lane.fromText(held);
    } catch {
      // A private window or blocked storage: the wallet folds from its root instead.
    }
  }
  const save = () => {
    if (!lane || !storage) return;
    try {
      storage.setItem(storeKey(network), lane.toText());
    } catch {
      // Same: nothing lost but the next load's fold.
    }
  };
  const wallet = {
    network,
    lane,
    /** `checkProof` on this wallet, and keep any directory entries it folded. */
    async check(proof, options) {
      const verdict = await checkProof(wallet, proof, options);
      save();
      return verdict;
    },
    /** Fold what the sources hold past this wallet's head. One ask per source, on demand, never on a timer. `sources` are nodes the
     *  person's wallet chose, never the payer or the keeper (client-verify section 3): entries prove themselves, so a
     *  source can only withhold them. Answers `{ advanced, asked, answered, refusal }`. */
    async refresh(sources) {
      if (!lane) return { advanced: false, asked: 0, answered: 0, refusal: null };
      const before = lane.head?.position ?? -1n;
      let answered = 0;
      let refusal = null;
      for (const source of sources ?? []) {
        const from = lane.head ? lane.head.position + 1n : 0n;
        const reply = await source.directorySince(from).catch(() => null);
        if (!reply || reply.kind !== "entries") continue;
        answered += 1;
        refusal = (await lane.ingest(reply.entries)) ?? refusal;
      }
      save();
      return { advanced: (lane.head?.position ?? -1n) > before, asked: sources?.length ?? 0, answered, refusal };
    },
  };
  return wallet;
}

/** The fields of one `FPROOF` line: `FPROOF<TAB><record><TAB><path><TAB><receipt><TAB><assignment or -><TAB><head or ->[<TAB><entry>...]`.
 *  Wire only, so its form can change after genesis. A wallet hands this line to whoever it pays. Null when it is not one. */
export function readProofLine(line) {
  const fields = String(line ?? "").replace(/[\r\n]+$/, "").split("\t");
  // A safe's proof: `FPROOFSAFE`, the same five fields, then the safe box, the record's approvals, the KKEEP1's approvals and
  // the links, then the entries. Approvals write `.` for their tabs; links join on `.`, or `-` for none.
  if (fields[0] === "FPROOFSAFE") {
    const config = readSafeBox(fields[6]);
    if (!config || fields.length < 10) return null;
    const orNull = (field) => (field === "-" ? null : field);
    const tabs = (field) => field.replaceAll(".", "\t");
    return {
      record: fields[1],
      path: fields[2],
      receipt: fields[3],
      assignment: orNull(fields[4]),
      head: orNull(fields[5]),
      safe: { config, recordApprovals: tabs(fields[7]), assignmentApprovals: tabs(fields[8]), links: fields[9] === "-" ? [] : fields[9].split(".") },
      entries: fields.slice(10),
    };
  }
  if (fields[0] !== "FPROOF" || fields.length < 6) return null;
  const orNull = (field) => (field === "-" ? null : field);
  return { record: fields[1], path: fields[2], receipt: fields[3], assignment: orNull(fields[4]), head: orNull(fields[5]), entries: fields.slice(6) };
}

/** The line `readProofLine` reads. */
export function renderProofLine(proof) {
  if (proof.safe) {
    const { config, recordApprovals, assignmentApprovals, links } = proof.safe;
    const dots = (text) => text.replaceAll("\t", ".");
    return ["FPROOFSAFE", proof.record, proof.path, proof.receipt, proof.assignment ?? "-", proof.head ?? "-", renderSafeBox(config), dots(recordApprovals), dots(assignmentApprovals), links?.length ? links.join(".") : "-", ...(proof.entries ?? [])].join("\t");
  }
  return ["FPROOF", proof.record, proof.path, proof.receipt, proof.assignment ?? "-", proof.head ?? "-", ...(proof.entries ?? [])].join("\t");
}
