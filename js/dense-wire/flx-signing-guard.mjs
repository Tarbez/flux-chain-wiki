// One key, one position, one signature: the guard every page uses around read-HEAD, review, sign and submit.
//
// Why (devnet audit H4, 2026-10-24): the chain treats a second, different record at a (key, position) it already
// holds as equivocation and freezes that key from that position on every node, for good. Pages met that rule
// three ways, each of which could freeze the genesis key:
//   (a) a timeout re-signed a NEW record (new M) at the same position instead of resending the signed bytes;
//   (b) the position was read, then a review stayed open without limit, and a second tab, device or tool
//       signed the same position meanwhile (nothing serialised signing under one key);
//   (c) a HEAD that could not be read was taken as position 0, which the genesis key already holds.
// This module is the one fix for all of them:
//   chainPosition    HEAD as { pos, prevCid }, or a refusal: an unreadable head is never position 0. Round 13: a second
//                    (witness) node must show the same head, or nothing is signed (WITNESS_MISSING, HEAD_DISAGREES).
//   withKeyLock      one signer per key at a time across tabs (Web Locks), within a page otherwise.
//   submitAtPosition re-reads HEAD just before sending and refuses if the position moved (nothing is sent),
//                    resends the SAME signed bytes once on a timeout (a node admits an identical resend), and
//                    names equivocation and chain breaks with the node's own words.
//   nodeNetwork      the network the node names (BUILD_INFO's fifth field), or null (round 7, nodeuse).
//   submitAtPosition with `network`, the network the record was built for, refuses by name before sending when the
//                    node names another network, or none (`signingNetworkRefusal` in flx-builders.mjs, the one rule;
//                    the wallet's review asks it too, before the holder approves). Round 10: `network` is required;
//                    NOT_NETWORK_BOUND says a record is bound to none, and a missing one is refused (NETWORK_UNNAMED).
//   sendGuarded      a record signed elsewhere (a prepared batch) sent through the same network check (round 10).
//   admittedCid      round 12 (flooder ZD3-1): the CID a page chains on is sha256(signed text), computed here. A node's
//                    answered CID that differs is refused by name (CID_MISMATCH) and nothing further is signed.
//                    Before this, three doors set prev = reply.cid: a lying node (a DNS hijack, a ?ws= link, one bad
//                    fleet node) answered a fake CID, the page signed the next position citing it, and the node kept
//                    that signed record to publish after the honest one landed. Two signed records at one position
//                    is equivocation, and the key froze for good.
//   holdSigned       round 12 (ZD3-1, second half): bytes that left this page for (network, key, chain, position) are
//                    held, and only those exact bytes are ever sent again at that position. A different record there,
//                    or a record below the held position, is refused (HELD_OTHER_RECORD, HEAD_BEHIND_SIGNED). Until
//                    round 12 only a timeout resent identical bytes; any "refused" reply let the page sign the same
//                    position with a new M, and a node that withheld the first could freeze the key with it.
//   releaseHeld      drops a hold only when a SECOND node's HEAD shows the held position filled.
//   refusedByName    2026-11-05 (Studio/Deploy/Explore run): a reply in which the node refused the bytes by name (its
//                    failure, what is missing, the remedy), so they never entered it. submitAtPosition then releases the
//                    hold at that position, once the node and every witness still show it empty (releaseRefused). Until
//                    then one refused record (a launch with no bond: BondNotHeld) left its position held across reloads,
//                    and every later record of the key was refused HELD_OTHER_RECORD. No answer, a reply that is not a
//                    named refusal, and a refusal whose bytes may still land (held here to wait, a replication or store
//                    failure whose remedy is the same bytes again) keep the hold: the safe side.
//   releaseRefused   Keepers K22 (2026-11-05): a lying node could keep the bytes it refused, wait for the user to sign
//                    another record at that position, then publish the first and freeze the key. So a refusal releases a
//                    hold only when it carries the node's signed statement: signature good, this network, this list, this
//                    position, this record's CID, and the key on the keeper list at the statement's M, by the node and every
//                    witness. The statement is kept where the hold was (keptRefusal): it is what a REFUSEDPUBLISHED filing
//                    cites. A refusal from any other node releases nothing: the hold stays until a second node shows the
//                    position filled (releaseHeld).
// Callers that chain on a reply (round 12 list): submitAtPosition here (every door that uses it: genesis
// genesis-distribute.js, genesis-dao.js, genesis-release.js, genesis-network.js, genesis-dao-records.js, genesis-app.js
// mint; defxn-dao fxn-dao-app.mjs; deploy post-launch-flow.mjs; defxn fxn-holdings.mjs), genesis-authorization.js's
// treasury batch and genesis-app.js's single transfer (sendGuarded with a hold, then admittedCid), and
// flx-resolver-record-client.mjs nextWrite. test/signing-guard-cid.test.mjs finds any other `prev = reply.cid` in web/.
// Round 13: the record client (nextWrite and the deployer's submitRecord) and the launch panel's four records go through
// submitAtPosition too, and flx-signing-doors.mjs is the one scan every page repo runs for a door outside this guard.
// `agreedRead` is the read side: a value a page shows or acts on comes from the node and every witness, or not at all.
// Pure and browser-first (Node-compatible): no node: imports.
import { fileHoldStore } from "./flx-hold-file-store.mjs";
import { GENESIS_PREV, NOT_NETWORK_BOUND, networkRoot, signingNetworkRefusal } from "./flx-builders.mjs";
import { sha256Hex, verifyHex } from "./flx-crypto.mjs";
import { WITNESS_NODES } from "./flx-network-witnesses.mjs";
import { splitRefusalStatement } from "./flx-reply-ok.mjs";
export { NOT_NETWORK_BOUND, WITNESS_NODES };

export class SigningGuardRefusal extends Error {
  constructor(code, failure, missing, remedy) {
    super(`${failure} Missing: ${missing} To fix: ${remedy}`);
    this.name = "SigningGuardRefusal";
    Object.assign(this, { code, failure, missing, remedy });
  }
}

/** The key's next position and previous record, read from the node AND from every witness node, which must all say the
 *  same. Throws when a node does not say, or when two nodes disagree. `chain`: a launched chain the record will name
 *  (growth loop build 4: a key keeps one list per launched chain); omit it for the key's base list.
 *
 *  Round 13 (frontend lane, ZD3-1 residual): until round 13 this read ONE node's HEAD. A node that withheld the key's
 *  record 5 answered "next position 5", the page signed a second record at 5, and the node kept both: equivocation, and
 *  the key froze for good. The hold (holdSigned) only knows what THIS origin sent, and one FXN ID signs on genesis, dao,
 *  deploy and defxn.com, so a record sent from another origin was invisible to it. Now a second node must show the same
 *  head (`witnessesOf`), and a disagreement, an unreadable witness or no witness at all is refused by name before
 *  anything is signed. A witness that lags by one record makes the page refuse and ask again; it never signs. */
export async function chainPosition(wire, pubHex, chain) {
  const mine = await readHead(wire, pubHex, chain);
  const witnesses = await witnessesOf(wire);
  if (witnesses.length === 0) {
    throw new SigningGuardRefusal(
      "WITNESS_MISSING",
      "No second node was named to confirm where this key's chain ends, so one node's word would decide the position.",
      "a witness node: the page's wire.witnesses, or the network's list in WITNESS_NODES (flx-network-witnesses.mjs, the network's seats).",
      "name a second node of this network and try again. Nothing was signed.",
    );
  }
  for (const witness of witnesses) {
    let seen;
    try {
      seen = await readHead(witness, pubHex, chain);
    } catch (error) {
      throw new SigningGuardRefusal(
        "WITNESS_UNREADABLE",
        `The witness node ${witness.url ?? "(unnamed)"} did not say where this key's chain ends (${error?.failure ?? error?.message ?? "no answer"}).`,
        "a HEAD or HEAD_NONE answer from every witness node.",
        "try again in a moment, or name another witness. Nothing was signed.",
      );
    }
    if (seen.pos !== mine.pos || seen.prevCid !== mine.prevCid) {
      throw new SigningGuardRefusal(
        "HEAD_DISAGREES",
        `Two nodes disagree on where this key's chain ends: ${wire.url ?? "the node"} says position ${mine.pos}, the witness ${witness.url ?? "(unnamed)"} says ${seen.pos}.`,
        "two nodes that show the same head for this key.",
        "wait a moment and try again; if they still disagree, one node is behind or lying, so use another. Nothing was signed.",
      );
    }
  }
  return mine;
}

/** One node's answer for the key's head: `{ pos, prevCid }`, or POSITION_UNREADABLE. */
async function readHead(wire, pubHex, chain) {
  const head = await wire.chainHead(pubHex, chain);
  if (head?.kind === "head" && Number.isSafeInteger(head.length) && /^[0-9a-f]{64}$/.test(head.headCid || "")) {
    return { pos: head.length, prevCid: head.headCid };
  }
  if (head?.kind === "none") return { pos: 0, prevCid: await firstRoot(wire) };
  throw new SigningGuardRefusal(
    "POSITION_UNREADABLE",
    `The node did not say where this key's chain ends (${head?.raw ?? head?.reason ?? "no answer"}).`,
    "a HEAD or HEAD_NONE answer for the signing key.",
    "try again, or ask another node. Nothing was signed: a position that cannot be read is never taken as 0.",
  );
}

/* Round 13: the second nodes a position is checked against, by network (BUILD_INFO's fifth field). Round 14: the list is
   the network's own, in flx-network-witnesses.mjs (the one list every signing page vendors with this guard). A network
   with no entry there still signs nothing (WITNESS_MISSING). */

const witnessClients = new Map();
let makeWitnessClient = null;
/** Replaces how a witness URL becomes a client (a test passes a fake; pages leave the default WireClient). */
export function useWitnessClient(make) {
  const before = makeWitnessClient;
  makeWitnessClient = make;
  witnessClients.clear();
  return before;
}

/** The witness nodes for `wire`: its own `witnesses` when the page names them, else WITNESS_NODES for the network the
 *  node names. A witness that IS the node (same object or same URL) does not count. */
export async function witnessesOf(wire) {
  let list = Array.isArray(wire?.witnesses) ? wire.witnesses : null;
  if (list === null) {
    const network = await nodeNetwork(wire).catch(() => null);
    const urls = (network && WITNESS_NODES[network]) || [];
    list = [];
    for (const url of urls) {
      if (!witnessClients.has(url)) {
        const make = makeWitnessClient ?? (async (u) => new (await import("./flx-wire.mjs")).WireClient(u));
        witnessClients.set(url, await make(url));
      }
      list.push(witnessClients.get(url));
    }
  }
  return list.filter((w) => w && w !== wire && !(w.url && wire?.url && w.url === wire.url));
}

/** Round 13 (frontend lane; repo map 2026-11-03: "reads of HEAD, treasury, votes and segments are checked for shape
 *  only"): a read a page shows or acts on, asked of the node AND every witness, and returned only when all of them
 *  give the same answer. `read(client)` is run once per node; `key(value)` is what is compared (default: the value's
 *  text with sorted keys, BigInt kept as digits). No witness, an unanswered read or two answers is refused by name:
 *  the page shows the refusal, never one node's answer as the network's. */
export async function agreedRead(wire, read, { key = stableText, what = "this read" } = {}) {
  const witnesses = await witnessesOf(wire);
  if (witnesses.length === 0) {
    throw new SigningGuardRefusal(
      "WITNESS_MISSING",
      `No second node was named to confirm ${what}, so one node's answer would be shown as the network's.`,
      "a witness node: the page's wire.witnesses, or the network's list in WITNESS_NODES (flx-network-witnesses.mjs, the network's seats).",
      "name a second node of this network and reload.",
    );
  }
  const answers = [];
  for (const node of [wire, ...witnesses]) {
    try {
      answers.push({ url: node.url ?? "(unnamed)", value: await read(node) });
    } catch (error) {
      throw new SigningGuardRefusal(
        "READ_UNCONFIRMED",
        `${node.url ?? "A node"} did not answer ${what} (${error?.failure ?? error?.message ?? "no answer"}).`,
        "the same answer from the node and every witness.",
        "reload in a moment, or name another witness.",
      );
    }
  }
  const first = key(answers[0].value);
  const off = answers.find((a) => key(a.value) !== first);
  if (off) {
    throw new SigningGuardRefusal(
      "READ_DISAGREES",
      `Two nodes give different answers for ${what}: ${answers[0].url} and ${off.url}.`,
      "two nodes that give the same answer.",
      "reload in a moment; if they still differ, one node is behind or lying, so use another.",
    );
  }
  return answers[0].value;
}

/** A value's text with object keys sorted and BigInt written as digits, so two equal answers compare equal. */
export function stableText(value) {
  if (typeof value === "bigint") return `${value}n`;
  if (Array.isArray(value)) return `[${value.map(stableText).join(",")}]`;
  if (value instanceof Map) return stableText(Object.fromEntries(value));
  if (value instanceof Set) return stableText([...value]);
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableText(value[k])}`).join(",")}}`;
  return JSON.stringify(value ?? null);
}

/** A page's wire with the witness nodes it names (`urls`, each turned into a client by `make`), for `chainPosition`. */
export function withWitnesses(wire, urls, make) {
  wire.witnesses = (urls || []).filter((u) => u && u !== wire.url).map((u) => make(u));
  return wire;
}

/** What a key's first record cites in C[0] (owner, 2026-10-25, `chain::network_root`): the root of the network the
 *  node runs, from BUILD_INFO's fifth field. Until 2026-10-31 this was the devnet's sentinel for every network, so a
 *  founding on another network (release 1, the genesis key's record 0) read here as a moved chain and on the node as
 *  WrongNetwork. A node that names no network (built before the network id) keeps the sentinel: it judges by it. */
async function firstRoot(wire) {
  const network = await nodeNetwork(wire);
  return network ? networkRoot(network) : GENESIS_PREV;
}

/** The network the node names (BUILD_INFO's fifth field), or `null` when it names none or does not answer. One read
 *  for the first record's root, the review's network line and the network check before sending. Takes a WireClient
 *  (`send`) or a wallet wire that only has `sendLine` (defxn.com/account's WalletWire). */
export async function nodeNetwork(wire) {
  const ask = typeof wire?.send === "function" ? wire.send("BUILD_INFO\t") : wire.sendLine("BUILD_INFO\t");
  const fields = String(await ask).trim().split("\t");
  return fields[0] === "BUILD_INFO" && /^fxn-[a-z0-9-]+$/.test(fields[4] ?? "") ? fields[4] : null;
}

/** Round 7, nodeuse: throws `NETWORK_MISMATCH` when a record built for `network` must not go to this node (another
 *  network, or none named). Round 10 (fresh audit CNN-5): `network` is required. `NOT_NETWORK_BOUND` (flx-builders.mjs)
 *  says the record is bound to none; `undefined` is a caller that forgot, refused as `NETWORK_UNNAMED` before anything is
 *  sent. Until round 10 `undefined` skipped the check, so every caller that left it out was silently unchecked. */
export async function refuseOtherNetwork(wire, network) {
  if (network === NOT_NETWORK_BOUND) return null;
  if (network === undefined) {
    const why = signingNetworkRefusal(undefined, null);
    throw new SigningGuardRefusal("NETWORK_UNNAMED", why.failure, why.missing, why.remedy);
  }
  const node = await nodeNetwork(wire);
  const why = signingNetworkRefusal(network, node);
  if (why) throw new SigningGuardRefusal("NETWORK_MISMATCH", why.failure, why.missing, why.remedy);
  return node;
}

const pageLocks = new Map();

/** Runs `fn` while holding the one signing lock for `pubHex`: across tabs with Web Locks, within this page otherwise. */
export async function withKeyLock(pubHex, fn) {
  const name = `flx-signing:${pubHex}`;
  const locks = globalThis.navigator?.locks;
  if (locks?.request) return locks.request(name, { mode: "exclusive" }, () => fn());
  const before = pageLocks.get(name) ?? Promise.resolve();
  let release;
  const mine = new Promise((resolve) => { release = resolve; });
  const chained = before.then(() => mine);
  pageLocks.set(name, chained);
  await before;
  try {
    return await fn();
  } finally {
    release();
    if (pageLocks.get(name) === chained) pageLocks.delete(name);
  }
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(`no answer in ${ms} ms`), { timeout: true })), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Sends `text`, signed at `at` ({ pos, prevCid }) by `pubHex`, as `kind`. Before sending, HEAD is read again:
 * a position that moved since `at` is refused and nothing is sent (sign again at the new position). On a timeout
 * the same bytes are sent once more. A node's equivocation or chain-break answer is refused with its words.
 * Returns the node's reply ({ kind: "ok", ... } or its refusal). `network` (round 7, nodeuse): the network the record
 * was built for; the node is asked its network again just before sending, and another network, or none, is refused
 * by name with nothing sent (a wallet's network switch between review and send).
 */
export async function submitAtPosition(wire, { pubHex, at, kind, text, chain, network, parse, timeoutMs = 15000 }) {
  await refuseOtherNetwork(wire, network);
  const now = await chainPosition(wire, pubHex, chain);
  if (now.pos !== at.pos || now.prevCid !== at.prevCid) {
    throw new SigningGuardRefusal(
      "POSITION_MOVED",
      `This key's chain moved while the record was being reviewed (signed for position ${at.pos}, the chain is at ${now.pos}).`,
      `a record signed at position ${now.pos}.`,
      "review and sign again. Nothing was sent, so the key is safe.",
    );
  }
  holdSigned({ network, pubHex, chain, pos: at.pos, text });
  const send = sender(wire, parse);
  let reply;
  try {
    reply = await withTimeout(send(kind, text), timeoutMs);
  } catch (error) {
    if (!error?.timeout) throw error;
    // The same signed bytes, never a new record: an identical resend is admitted idempotently.
    reply = await withTimeout(send(kind, text), timeoutMs);
  }
  const words = `${reply?.code ?? reply?.failure ?? ""} ${reply?.reason ?? reply?.missing ?? reply?.raw ?? ""}`;
  if (reply?.kind !== "ok" && /equivocat|chain[- ]break|frozen/i.test(words)) {
    throw new SigningGuardRefusal(
      "KEY_FROZEN",
      `The node refused the record as ${words.trim()}.`,
      "a key that has not signed two different records at one position.",
      "stop signing with this key. Read the node's answer above; the chain keeps the evidence.",
    );
  }
  if (reply?.kind === "ok") return { ...reply, cid: await admittedCid(reply, text) };
  if (refusedByName(reply)) {
    const { reason, statement } = withoutStatement(reply);
    const released = await releaseRefused(wire, { network, pubHex, chain, at, text, statement });
    return { ...reply, reason, statement, released };
  }
  return reply;
}

/* The wire codes whose bytes may still land after the refusal: the node's own remedy for each is to send the same record
   again (`replication`: some peers may hold it; `cache`: the admission did not finish), and a fork or chain break is
   the chain's evidence (submitAtPosition throws KEY_FROZEN for those first). The codes are the kernel's
   (`err_code_and_reason` in chain_server.rs). */
const BYTES_MAY_LAND = new Set(["replication", "cache", "equivocation", "chain-break"]);

/** 2026-11-05: true when `reply` is the node refusing the record by name, so the bytes did not enter it: an ERR with a
 *  code and the kernel's three parts (`Missing:` and `To fix:` in its reason), and not a record the node holds to admit
 *  later (`is held here, not admitted`) or a code whose bytes may still land. */
export function refusedByName(reply) {
  if (reply?.kind !== "err" || typeof reply.code !== "string" || typeof reply.reason !== "string") return false;
  if (BYTES_MAY_LAND.has(reply.code)) return false;
  if (/is held here, not admitted/.test(reply.reason)) return false;
  return /Missing:/.test(reply.reason) && /To fix:/.test(reply.reason);
}

/** K22: the word before a refusal statement on an `ERR` line, then the statement as hex of its UTF-8. */
const REFUSED_FIELD = "REFUSED";

/** K22: a refusal's reason and its statement apart. A wire that parsed `ERR` keeps both in `reason`; the split itself is `splitRefusalStatement` (flx-reply-ok.mjs). */
function withoutStatement(reply) {
  const split = splitRefusalStatement(reply.reason);
  return split.statement === null ? { reason: reply.reason, statement: reply.statement ?? null } : split;
}

/** K22: the statement's seven signed fields and its signature, or null when it does not read as one. */
export function readRefusalStatement(text) {
  const parts = String(text ?? "").split("\t");
  if (parts.length !== 8 || parts[0] !== "FXN-REFUSED-V1") return null;
  const [, network, keeper, list, pos, record, m, sig] = parts;
  if (!/^[0-9a-f]{64}$/.test(keeper) || !/^[0-9a-f]{64}$/.test(record) || !/^[0-9a-f]{128}$/.test(sig) || !/^(0|[1-9][0-9]*)$/.test(pos) || !/^(0|[1-9][0-9]*)$/.test(m)) return null;
  return { network, keeper, list, pos: Number(pos), record, m: Number(m), signature: sig, signed: parts.slice(0, 7).join("\t") };
}

/** K22: the keepers the network lists at second `at`: its `keepernodes` as a node states it. */
async function keepersAt(node, at) {
  const ask = node.sendLine ?? node.send;
  const reply = await ask.call(node, `NETPARAMS\t${at}`);
  const line = String(reply).split("\n").find((l) => l.startsWith("NETPARAM\tkeepernodes\t"));
  const value = line?.split("\t")[2];
  return !value || value === "-" ? [] : value.split(",");
}

/** K22: true when `statement` is one this guard may release a hold on: the signature verifies, it names this network,
 *  this list, this position and this record's CID, and its key is on the keeper list at its M by the node and every
 *  witness. A node's own word about its own listing counts for nothing, so a disagreement or a read that fails is false. */
export async function refusalStatementHolds(wire, { network, pubHex, chain, at, text, statement, onKeeperList = false }) {
  const s = readRefusalStatement(statement);
  // A keeper list is named by the kernel as the key, or `key:<chain>` (lane_key); the page's hold slot for it is `keeper-<chain box>`, so the list is matched by its key.
  const listOk = onKeeperList ? (list) => list === pubHex || list.startsWith(`${pubHex}:`) : (list) => list === (chain ? `${pubHex}:${chain}` : pubHex);
  if (!s || s.network !== network || !listOk(s.list) || s.pos !== at.pos || s.record !== (await sha256Hex(text))) return false;
  try {
    if (!(await verifyHex(s.keeper, s.signed, s.signature))) return false;
  } catch {
    return false;
  }
  const second = s.m > 100000000000 ? Math.floor(s.m / 1000) : s.m;
  try {
    const listed = await agreedRead(wire, (node) => keepersAt(node, second), { what: "the keeper list" });
    return listed.includes(s.keeper);
  } catch {
    return false;
  }
}

function refusalKey({ network, pubHex, chain, pos }) {
  const net = typeof network === "string" ? network : "unbound";
  return `flx-refused:${net}:${pubHex}:${chain || "base"}:${pos}`;
}

/** K22: the refusal statement kept for this position, or null: what a REFUSEDPUBLISHED filing cites. */
export function keptRefusal({ network, pubHex, chain, pos }) {
  const raw = holds().get(refusalKey({ network, pubHex, chain, pos }));
  return typeof raw === "string" ? raw : null;
}

/** K22: (audit120 50: `onKeeperList` releases a keeper-list slot on the statement alone) drops the hold of `text` at `at.pos` after the node refused it by name, when its signed statement holds
 *  (refusalStatementHolds) and the node and every witness still show that position empty at the same previous record
 *  (chainPosition). The statement stays where the hold was. Returns true when dropped. No statement, a statement that
 *  does not hold, a hold of other bytes, a moved head, or a head that cannot be read keeps the hold, and false is
 *  returned: the hold stays until a second node shows the position filled (releaseHeld). */
export async function releaseRefused(wire, { network, pubHex, chain, at, text, statement, onKeeperList = false }) {
  const held = heldAt({ network, pubHex, chain });
  if (!held || held.pos !== at.pos || held.text !== text) return false;
  if (!statement || !(await refusalStatementHolds(wire, { network, pubHex, chain, at, text, statement, onKeeperList }))) return false;
  // On a keeper list the keeper's own signed refusal is the evidence: the list is not a node chain, so no node HEAD shows its place, and the
  // keeper signed never to receipt these exact bytes (check.rs, K22). On a node chain the node and every witness must still show the place empty.
  if (!onKeeperList) {
    let now;
    try {
      now = await chainPosition(wire, pubHex, chain);
    } catch {
      return false;
    }
    if (now.pos !== at.pos || now.prevCid !== at.prevCid) return false;
  }
  holds().delete(holdKey({ network, pubHex, chain }));
  holds().set(refusalKey({ network, pubHex, chain, pos: at.pos }), statement);
  return true;
}

/** How a record goes out (round 13). A wire with `submit` and no `parse` takes `(kind, text)` and answers parsed
 *  (`OK <cid>` as `{ kind: "ok", cid }`). With `parse`, or on a wire that only has `send`/`sendLine` (a WalletWire, a
 *  launch panel's wire), the line `<kind>\t<text>` is sent and its reply read by `parse` (default: `OK`/`ERR`). Every
 *  door uses this one path, so a command whose reply is not `OK <cid>` (NATIVE_SEND_OK) still gets the position
 *  re-check, the network check, the hold and the CID check. */
function sender(wire, parse) {
  if (!parse && typeof wire.submit === "function") return (kind, text) => wire.submit(kind, text);
  const line = typeof wire.send === "function" ? (l) => wire.send(l) : (l) => wire.sendLine(l);
  const read = parse ?? okOrErr;
  return async (kind, text) => read(String(await line(`${kind}\t${text}`)));
}

/** `OK<TAB><cid>` -> `{ kind: "ok", cid }`; `ERR<TAB><code><TAB><reason>` -> `{ kind: "err", code, reason }`. */
export function okOrErr(reply) {
  const parts = String(reply).trim().split("\t");
  if (parts[0] === "OK" && parts[1]) return { kind: "ok", cid: parts[1].trim() };
  if (parts[0] === "ERR") return { kind: "err", code: parts[1], reason: parts.slice(2).join("\t") };
  return { kind: "error", raw: String(reply).trim() };
}

/** Round 10 (fresh audit CNN-5): sends one already-signed line through the network check, for a page that sends a
 *  record it did not sign here (a prepared batch: the genesis treasury lines). Asks the node its network just before
 *  sending, and refuses another network, none, or a missing `network` by name with nothing sent. `send(line)` is the
 *  page's raw sender. */
export async function sendGuarded(wire, network, line, send = (l) => wire.send(l), held = null) {
  await refuseOtherNetwork(wire, network);
  // Round 12 (ZD3-1): a caller that knows the record's place passes `held` ({ pubHex, chain, pos, text }), and the
  // bytes are held before they leave the page, as submitAtPosition does.
  if (held) holdSigned({ network, ...held });
  return send(line);
}

/** The network a line without its own record is checked against: the caller's when it knows one, else the node's own answer. When the node names
 *  none, `undefined` is returned, which `refuseOtherNetwork` refuses by name (NETWORK_UNNAMED) before anything is sent. */
async function networkOrNodes(wire, network) {
  return network ?? (await nodeNetwork(wire)) ?? undefined;
}

/** kv1-web-fixes (candidate gate on b05c8ae6): sends one line a page built (a keeper send, a commit, a reveal, a gov-lane record, a blob, a
 *  head read) through the network check, for a caller that has no record position to hold. It is `sendGuarded` with the network defaulted to the
 *  node's own, so a node that names no network is refused and nothing is sent. Why one helper: token-create and launch-live added eight raw
 *  `wire.send` and `wire.submit` calls in two files, each of which would have had to repeat the same three lines. Returns the node's reply text. */
export async function sendNodeLine(wire, line, network) {
  return sendGuarded(wire, await networkOrNodes(wire, network), line, (l) => (typeof wire.send === "function" ? wire.send(l) : wire.sendLine(l)));
}

/** `sendNodeLine` for a record sent under a command tag, answered as `wire.submit` answers (`{ kind: "ok", cid }` or a refusal). The genesis a
 *  filer sends before its first record is the one use: it has no earlier position, so `submitAtPosition` cannot hold it. */
export async function submitNodeRecord(wire, kind, text, network) {
  await refuseOtherNetwork(wire, await networkOrNodes(wire, network));
  return sender(wire)(kind, text);
}

/** Round 12 (flooder ZD3-1): the CID to chain on after an ok reply: sha256 of the signed text, computed here, the CID
 *  the chain itself gives the record (`incoming_cid = sha256_hex(text)`). A node that answers another CID is lying or
 *  broken, and the next record must not cite its answer: refused by name, and the caller signs nothing further. */
export async function admittedCid(reply, text) {
  const mine = await sha256Hex(text);
  if (reply?.cid !== mine) {
    throw new SigningGuardRefusal(
      "CID_MISMATCH",
      `The node answered CID ${String(reply?.cid ?? "(none)").slice(0, 16)}… for a record whose bytes hash to ${mine.slice(0, 16)}….`,
      "a node that answers the CID of the record it was sent.",
      "stop and ask another node for this key's HEAD before signing again. Nothing further was signed; the node may be lying, so do not use it.",
    );
  }
  return mine;
}

// The signed-bytes hold (round 12, ZD3-1). One entry per (network, key, chain): the highest position this page sent
// bytes for, and those bytes. Kept in the origin's localStorage as plain text ("<pos>\n<text>"; a signed record is one
// line), or, in Node, in a local .fxn file (flx-hold-file-store.mjs), or in memory when the file cannot be opened. The bytes are public once sent, so holding them reveals nothing.
const memoryHolds = new Map();
let holdStore = null;
function defaultHoldStore() {
  const ls = globalThis.localStorage;
  if (ls && typeof ls.getItem === "function") return { get: (k) => ls.getItem(k), set: (k, v) => ls.setItem(k, v), delete: (k) => ls.removeItem(k) };
  // Node: a local .fxn file (FLX_HOLD_FILE, else ~/.fxn/signing-holds.fxn), so a CLI keeps the guard across runs (flx-hold-file-store.mjs).
  const fs = globalThis.process?.getBuiltinModule?.("node:fs");
  const path = globalThis.process?.env?.FLX_HOLD_FILE || (globalThis.process?.env?.HOME ? `${globalThis.process.env.HOME}/.fxn/signing-holds.fxn` : null);
  // Under `node --test` (NODE_TEST_CONTEXT) the default stays in memory, so a test run writes nothing to the home folder; a test of the file passes FLX_HOLD_FILE.
  const underTest = globalThis.process?.env?.NODE_TEST_CONTEXT && !globalThis.process?.env?.FLX_HOLD_FILE;
  if (fs && path && !underTest) {
    try {
      fs.mkdirSync(path.slice(0, path.lastIndexOf("/")) || ".", { recursive: true });
      return fileHoldStore(path, fs);
    } catch {
      // A file that cannot be opened leaves the memory store below: the witnesses still refuse a second record.
    }
  }
  return { get: (k) => memoryHolds.get(k) ?? null, set: (k, v) => { memoryHolds.set(k, v); }, delete: (k) => { memoryHolds.delete(k); } };
}
/** Replaces where holds are kept (a test passes a fresh Map-backed store). Returns the previous store. */
export function useHoldStore(store) {
  const before = holdStore;
  holdStore = store;
  return before;
}
function holds() { return holdStore ?? (holdStore = defaultHoldStore()); }
function holdKey({ network, pubHex, chain }) {
  const net = typeof network === "string" ? network : "unbound";
  return `flx-held:${net}:${pubHex}:${chain || "base"}`;
}

/** The bytes this page holds for the key's chain: `{ pos, text }`, or null. */
export function heldAt({ network, pubHex, chain }) {
  const raw = holds().get(holdKey({ network, pubHex, chain }));
  if (typeof raw !== "string") return null;
  const cut = raw.indexOf("\n");
  const pos = Number(raw.slice(0, cut));
  return cut > 0 && Number.isSafeInteger(pos) ? { pos, text: raw.slice(cut + 1) } : null;
}

/** Holds `text` as the bytes sent at `pos`, or refuses before anything is sent: a different record at a held position
 *  (HELD_OTHER_RECORD), or any record below it (HEAD_BEHIND_SIGNED: a node whose HEAD is behind what this key already
 *  signed is lagging or lying, and a record there would be the second one). The same bytes again are always allowed. */
export function holdSigned({ network, pubHex, chain, pos, text }) {
  const held = heldAt({ network, pubHex, chain });
  if (held && pos < held.pos) {
    throw new SigningGuardRefusal(
      "HEAD_BEHIND_SIGNED",
      `The node says this key's next position is ${pos}, and this page already sent a signed record at position ${held.pos}.`,
      `a node whose HEAD shows position ${held.pos} filled.`,
      "ask another node for this key's HEAD. Nothing was sent. If this network was started again from genesis, clear this site's stored data first.",
    );
  }
  if (held && pos === held.pos && text !== held.text) {
    throw new SigningGuardRefusal(
      "HELD_OTHER_RECORD",
      `This page already sent a different signed record at position ${pos} for this key, and no second node shows it filled.`,
      `the record sent before (resend it with the same bytes), or a second node's HEAD past position ${pos}.`,
      "resend the held record, or run releaseHeld against another node once it shows the position filled. Nothing was sent: a second record at one position would freeze the key.",
    );
  }
  holds().set(holdKey({ network, pubHex, chain }), `${pos}\n${text}`);
}

/** Drops the hold once a SECOND node (`witness`, not the node that took the bytes) shows the held position filled.
 *  Refuses by name otherwise, and the hold stays. Returns true when dropped, false when nothing was held. */
export async function releaseHeld(witness, { network, pubHex, chain }) {
  const held = heldAt({ network, pubHex, chain });
  if (!held) return false;
  const now = await readHead(witness, pubHex, chain);
  if (now.pos <= held.pos) {
    throw new SigningGuardRefusal(
      "HELD_NOT_FILLED",
      `The second node says this key's next position is ${now.pos}; the held record is at ${held.pos}.`,
      `a second node whose HEAD is past position ${held.pos}.`,
      "resend the held record, or ask another node. The hold stays, so no second record is signed there.",
    );
  }
  holds().delete(holdKey({ network, pubHex, chain }));
  return true;
}

/** Drops the hold of bytes a keeper REFUSED by name at its lane door, the one refusal that carries no signed statement (K22 statements exist for keeper lists). The page
 *  offers this as a button after such a refusal and never calls it by itself: a hold keeps a lying node from publishing refused bytes after the key signed another record
 *  at that place, which would freeze the key. So the hold drops only when the node and every witness still show the held position EMPTY, at the same previous record
 *  (`chainPosition` refuses a disagreement), and the caller names the exact bytes it saw refused (`text`). A hold of other bytes stays. A position that is no longer empty
 *  stays held too: that record may have landed, and `releaseHeld` is the way out. Returns true when dropped, false when nothing was held. */
export async function releaseUnlanded(wire, { network, pubHex, chain, text }) {
  const held = heldAt({ network, pubHex, chain });
  if (!held) return false;
  if (held.text !== text) {
    throw new SigningGuardRefusal("HELD_OTHER_RECORD", "The record held at this position is not the one that was refused.", "the refused record's own bytes.", "refresh the page and look at what was refused. The hold stays, so no second record is signed there.");
  }
  const now = await chainPosition(wire, pubHex, chain);
  if (now.pos !== held.pos) {
    throw new SigningGuardRefusal("HELD_NOT_EMPTY", `The nodes say this key's next position is ${now.pos}; the refused record is at ${held.pos}, so it may have landed.`, `a node and every witness that show position ${held.pos} empty.`, "wait a moment and read again. The hold stays, so no second record is signed there.");
  }
  holds().delete(holdKey({ network, pubHex, chain }));
  return true;
}

// Round 12 (flooder ZD3-3, the Bybit and Ledger lesson: what the signer sees must be what is signed). A review that
// renders its own copy of the record ("a second builder") can drift from the bytes the real builder signs, and nothing
// compared them. These two are the one rule: the review shows the text the REAL builder asks to sign (reviewedBody runs
// it with a recording signer that signs nothing), and the record the real signer produces is refused unless it is
// exactly that text plus its signature (signedAsReviewed). Callers: genesis-authorization.js (mint, transfer, network
// setting, release, DAO founding) and defxn-dao chain-dao-authorization.js.

/** The refusal of a builder that asks for a second signature under one review. */
const secondSignature = () => new SigningGuardRefusal(
  "REVIEW_TWO_SIGNATURES",
  "The builder asked for two signatures, and one review shows one text.",
  "a builder that signs exactly one text per review.",
  "report this builder, and review each record on its own. Nothing was signed.",
);

/** The exact text `build(signer)` asks its signer to sign, from a recording signer that returns no signature.
 *  One review allows exactly one signature (offline audit 2026-11-17, lane 7 finding 5): the recorder kept the first
 *  text and answered every later `signText` as well, so a builder that signed twice showed one text while the real
 *  signer made both signatures. A second `signText` now throws, and the count is judged again after `build` returns,
 *  so a builder that catches the throw is still refused. */
export async function reviewedBody(pubHex, build) {
  let asked = null;
  let asks = 0;
  const recorder = {
    pubHex,
    signText: async (text) => {
      asks += 1;
      if (asks > 1) throw secondSignature();
      asked = text;
      return "";
    },
    signBytes: async () => { throw new SigningGuardRefusal("REVIEW_UNREADABLE", "The builder signs raw bytes, so its text cannot be shown for review.", "a builder that signs text.", "review the bytes with the vote review instead. Nothing was signed."); },
  };
  await build(recorder);
  if (asks > 1) throw secondSignature();
  if (asked === null) {
    throw new SigningGuardRefusal("REVIEW_UNREADABLE", "The builder asked for no signature, so there is nothing to review.", "the text the builder signs.", "report this builder. Nothing was signed.");
  }
  return asked;
}

/** Refuses a signed record that is not exactly `reviewed` followed by `-S<signature>` (one box, no further dash). */
export function signedAsReviewed(reviewed, signedText) {
  const text = String(signedText ?? "");
  const tail = text.startsWith(reviewed + "-S") ? text.slice(reviewed.length + 2) : null;
  if (tail === null || tail.length === 0 || tail.includes("-")) {
    throw new SigningGuardRefusal(
      "REVIEW_MISMATCH",
      "The signed record differs from the one shown for review.",
      "a signed record whose body is the reviewed text, byte for byte.",
      "do not send it: review and sign again. Nothing was sent.",
    );
  }
  return text;
}

// Stamp at signature (2026-11-10 UI check rerun, keeper-work/ui-check-2026-11-10). A ledger record's `M` box is its time in unix ms, and
// a node admits a transfer stamped within +-10 s of its own clock (`TransferStampOutsideWindow`, chain_server.rs). That window is a security
// rule and stays. A person may read a review for longer than 10 s, and a first send has two reviews (the KKEEP1, then the payment), so a
// time taken before the review was stale by the time it was signed. So the review shows the record as built when it opened, the time is
// taken again when the person approves, and this rule refuses the text to sign unless its M box is the only box that moved. The wallet's
// own signer (FXN Browser, claim-review.js) applies the same rule before it signs, so neither side has to trust the other with it.

/** How far the stamp of a record may be from the signer's clock when it is signed. A stamp read at signature is milliseconds old; this
 *  leaves room for a slow builder and stays well inside the node's 10 s window. */
export const STAMP_AT_SIGNATURE_SLACK_MS = 5_000;
const LEDGER_STAMP = /^(G[0-9a-f]{64}-YLEDGERENTRY-V1-)M(0|[1-9][0-9]{0,15})(-[\s\S]*)$/;

/** The time box of a ledger record's text: `{ head, ms, rest }` around the `M<digits>` that follows `G<key>-YLEDGERENTRY-V1`, or null
 *  when the text does not open a ledger record. */
export function ledgerStampOf(text) {
  const m = LEDGER_STAMP.exec(String(text ?? ""));
  return m ? { head: m[1], ms: Number(m[2]), rest: m[3] } : null;
}

/** Refuses `restamped` unless it is `reviewed` with only its M box changed. With `nowMs`, also refuses a stamp more than
 *  STAMP_AT_SIGNATURE_SLACK_MS from that clock, so a text with an old time cannot pass as stamped at signature. Returns `restamped`. */
export function restampedAsReviewed(reviewed, restamped, { nowMs = null } = {}) {
  const was = ledgerStampOf(reviewed);
  const is = ledgerStampOf(restamped);
  if (!was || !is || was.head !== is.head || was.rest !== is.rest) {
    throw new SigningGuardRefusal(
      "REVIEW_MISMATCH",
      "The record to sign differs from the one shown for review in more than its time.",
      "a record whose every box but M is the reviewed text, byte for byte.",
      "do not sign it: review the record again. Nothing was signed.",
    );
  }
  if (nowMs !== null && Math.abs(is.ms - nowMs) > STAMP_AT_SIGNATURE_SLACK_MS) {
    throw new SigningGuardRefusal(
      "STAMP_NOT_AT_SIGNATURE",
      `The record is stamped ${is.ms} ms, ${Math.abs(is.ms - nowMs)} ms from this signer's clock.`,
      `a stamp within ${STAMP_AT_SIGNATURE_SLACK_MS} ms of the moment it is signed.`,
      "build the record again at signing time. Nothing was signed.",
    );
  }
  return String(restamped);
}
