// The ONE JavaScript verifier of the delegation capability's records (flx-cap-delegation, K4: key directory +
// role roster + scoped grant). Browser-safe: native Web Crypto Ed25519 and SHA-256 (flx-crypto.mjs), no other
// dependency, no JSON on the wire. The miner's operator gate, the desktop and any other reader import this file
// (vendored byte for byte with a drift test); do not write a second verifier -- fix this one.
//
// It is a port of flx-cap-delegation/src/lib.rs, session.rs, cap.rs and vectors.rs, held to the crate's conformance
// vectors (flx-cap-delegation/vectors/*.flx) byte for byte by test/delegation-vectors.test.mjs. Every name, code
// and refusal text below is the crate's; a difference from the crate is a defect here, never a feature.
//
// Invariant (the crate's). Key K may act for authority A in role R (with scope bits S) at time t iff a link in
// force at t (signed at or before t, unexpired) signed by A -- or, where A's rule allows peer approval, by a key
// that is itself active under A in R at t, and so on up to A, within A's declared depth -- names (K, R) with
// every bit of S; no revocation admitted after that link, by A or by the key that linked K, names K or all of A's
// keys; K has not revoked itself; and, under peer approval, no active member has denied K after its link.
// "After" is the kernel's admission order; a record's own M decides only expiry and term.
//
// Records, under any resolver's marker:
//   KDLGLINK1  G <authority, or an active member under peer approval> ... O<hex role> L<scope bits, exact> D<expiry>
//              J C<prev> C<member key> [C<member's X25519 key>]                     (2 or 3 C refs)
//   KDLGAPPR1  G <active member, never the target> ... O<hex approved|denied> J C<prev> C<authority> C<target> (3)
//   KDLGREV1   G <authority, or the key itself> ... J C<prev> C<key, or the authority itself = revoke-all>     (2)
//   KDLGSET1   G <publisher> ... O<hex role> L<threshold, exact> J C<prev> C<member>... (2..257)
//
// Times are unix seconds as JavaScript numbers. The crate's i64 is wider than 2^53; a time beyond that is refused
// as the crate refuses it only where the crate refuses it (overflow), and compared as a number otherwise. Scope
// bits are BigInt inside (the crate's u64) and numbers at the seam.

import { sha256Hex, verifyHex } from "./flx-crypto.mjs";
import * as shadow from "./flx-v1-shadow.mjs";
// Migration step 3: this file's box readers, in shadow beside the generated V1 reader.
const SHADOW_DOOR_0 = new shadow.Door("flx-delegation Record");
const SHADOW_DOOR_1 = new shadow.Door("flx-delegation finalSignature");
const SHADOW_DOOR_2 = new shadow.Door("flx-delegation layoutOf");

export const KIND_LINK = "KDLGLINK1";
export const KIND_APPROVAL = "KDLGAPPR1";
export const KIND_REVOKE = "KDLGREV1";
export const KIND_SET = "KDLGSET1";
/** The closed role words, one per link or set. */
export const ROLES = Object.freeze(["device", "member", "signer", "persona", "curator", "labeler", "witness", "attester", "session"]);
export const MAX_SET_MEMBERS = 256;
export const CAP_READS = Object.freeze([KIND_LINK, KIND_APPROVAL, KIND_REVOKE, KIND_SET]);
export const CAP_WRITES = CAP_READS;

/** The kernel's session scope bits (session.rs). */
export const SCOPE_SWAP = 1 << 0;
export const SCOPE_TRANSFER = 1 << 1;
export const SCOPE_TREASURY = 1 << 2;
export const SCOPE_DAO = 1 << 3;
export const SCOPE_IDENTITY = 1 << 4;

const U32_MAX = 0xffffffffn;
const I64_MAX = (1n << 63n) - 1n;
const U64_MAX = (1n << 64n) - 1n;

// ---------------------------------------------------------------------------------------------------------------
// Helpers (flx-cap-custody's seams, re-implemented as the crate re-implements them)
// ---------------------------------------------------------------------------------------------------------------

const isLowerHex = (s) => typeof s === "string" && s.length > 0 && s.length % 2 === 0 && /^[0-9a-f]+$/.test(s);
/** 64 lowercase hex: a key or a content address. */
export const isCidShape = (s) => typeof s === "string" && s.length === 64 && /^[0-9a-f]{64}$/.test(s);
const isAsciiDigits = (s) => s.length > 0 && /^[0-9]+$/.test(s);

export function hexOfUtf8(text) {
  let out = "";
  for (const byte of new TextEncoder().encode(text)) out += byte.toString(16).padStart(2, "0");
  return out;
}

function utf8OfHex(h) {
  if (!isLowerHex(h)) return null;
  const bytes = new Uint8Array(h.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  try {
    // ignoreBOM: Rust's String::from_utf8 keeps a leading U+FEFF, so a role of "\uFEFFdevice" is BadRole there and here.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Rust's hex::decode: either case, even length; the byte length, or null. */
function hexByteLength(s) {
  if (typeof s !== "string" || s.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(s)) return null;
  return s.length / 2;
}

/** An exact count as the network's lattice scalar: scale 0, zigzag of a non-negative integer (`0` + 2n). */
export function encodeExact(n) {
  return `0${(2n * BigInt(n)).toString()}`;
}

/** The exact count a scalar carries, as a BigInt, or null. */
export function decodeExact(payload) {
  if (typeof payload !== "string" || !payload.startsWith("0")) return null;
  const z = payload.slice(1);
  if (z.length === 0 || !isAsciiDigits(z) || (z.length > 1 && z.startsWith("0"))) return null;
  const n = BigInt(z);
  if (n > U64_MAX || n % 2n !== 0n) return null;
  return n / 2n;
}

/** Rust's `u64` parse of plain digits: the value, or null on overflow. */
function parseU64(s) {
  if (!isAsciiDigits(s)) return null;
  const n = BigInt(s);
  return n > U64_MAX ? null : n;
}

/** Rust's `i64` parse of plain digits: the value as a number, or null on overflow. */
function parseI64(s) {
  if (!isAsciiDigits(s)) return null;
  const n = BigInt(s);
  return n > I64_MAX ? null : Number(n);
}

/** The record split into its `-` blocks (flx-cap-custody's `Record`): slices only, nothing validated. */
class Record {
  constructor(text) {
    this.text = text;
    shadow.chainAwareLetters(SHADOW_DOOR_0, text);
    this.blocks = text.split("-");
  }
  /** First payload for `role` (the text after the letter); a `CHAIN...` block is not a `C` ref. */
  payload(role) {
    const block = this.blocks.find((b) => b.startsWith(role) && !(role === "C" && b.startsWith("CHAIN")));
    return block === undefined ? null : block.slice(1);
  }
  cRefs() {
    return this.blocks.filter((b) => b.startsWith("C") && !b.startsWith("CHAIN")).map((b) => b.slice(1));
  }
  g() {
    return this.payload("G") ?? "";
  }
}

/** The record's one signature block, which must be its LAST block: `[prefix, sig]` or null. */
function finalSignature(text) {
  const cut = text.lastIndexOf("-");
  if (cut < 0) return null;
  const prefix = text.slice(0, cut);
  const last = text.slice(cut + 1);
  if (!last.startsWith("S")) return null;
  const sig = last.slice(1);
  shadow.firstLetters(SHADOW_DOOR_1, text);
  if (sig.length !== 128 || !isLowerHex(sig) || prefix.split("-").some((b) => b.startsWith("S"))) return null;
  return [prefix, sig];
}

// ---------------------------------------------------------------------------------------------------------------
// Refusals (the crate's codes and triples, verbatim)
// ---------------------------------------------------------------------------------------------------------------

/** A refusal: `{ code, ...fields }` with `triple()` -> `{ code, failure, missing, remedy }` and `render()`. */
export class DelegationRefusal {
  constructor(code, fields = {}) {
    this.code = code;
    Object.assign(this, fields);
  }
  triple() {
    const [failure, missing, remedy] = tripleOf(this);
    return { code: this.code, failure, missing, remedy };
  }
  /** `code\tfailure\tmissing\tremedy` (flx-cap-custody's RefusalTriple::render). */
  render() {
    const clean = (s) => String(s).replace(/[\t\n\r]/g, " ");
    const t = this.triple();
    return `${clean(t.code)}\t${clean(t.failure)}\t${clean(t.missing)}\t${clean(t.remedy)}`;
  }
}

const refuse = (code, fields) => new DelegationRefusal(code, fields);
const quoted = (s) => JSON.stringify(String(s));

function tripleOf(r) {
  switch (r.code) {
    case "NotARecord": return [`the text is not a signed record (${r.why})`, "a G...-S... record whose last block is its one S block of 128 lowercase hex, every hex payload lowercase", "submit the record exactly as the chain holds it"];
    case "WrongKind": return [`the record's kind is ${r.kind}, not one of ${KIND_LINK}, ${KIND_APPROVAL}, ${KIND_REVOKE}, ${KIND_SET}`, "a delegation record", "build it with the delegation builders"];
    case "HeaderMismatch": return [`the H block is not the hex of the G key ${r.signer}`, "H = hex of UTF-8 of G", "build it with the delegation builders"];
    case "BadSignature": return [`the signature does not verify under ${r.signer}`, "an Ed25519 signature over the record's text before -S", "sign the record with the key its G names"];
    case "BadRef": return [`C[${r.position}] ${quoted(r.value)} is not a 64-hex key or content address`, "64 lowercase hex", "name keys and content by their 64-hex form"];
    case "RefCount": return [`${r.kind} carries ${r.count} C refs, it needs ${r.need}`, `${r.need} C refs`, "build it with the delegation builders"];
    case "BadRole": return [`O ${quoted(r.o)} is not one of the roles ${ROLES.join(", ")}`, "a closed role word as hex of UTF-8", "name the role"];
    case "BadWord": return [`O ${quoted(r.o)} is neither approved nor denied`, "O = hex of approved or denied", "build it with the approval builder"];
    case "BadScalar": return [`L ${quoted(r.l)} is not an exact count (lattice scalar 0 + 2n)`, "L = 0 followed by twice the count", "build it with the delegation builders"];
    case "ExpiryMissing": return ["the link carries no D block", "D = the link's expiry, unix seconds (decision D3: every link expires)", "set an expiry"];
    case "BadExpiry": return [`D ${quoted(r.d)} is not unix seconds`, "digits", "set an expiry in unix seconds"];
    case "TermTooLong": return [`the link would last ${r.termSecs} s from its signing, over the authority's ${r.maxSecs} s maximum`, `a term of at most ${r.maxSecs} s`, "re-sign with a nearer expiry"];
    case "AlreadyExpired": return [`the link expires at ${r.expiresAt}, before it was signed at ${r.at}`, "an expiry after the signing time", "set a future expiry"];
    case "TooManyMembers": return [`the set names ${r.count} members, more than ${MAX_SET_MEMBERS}`, `at most ${MAX_SET_MEMBERS} members`, "split the set"];
    case "DuplicateMember": return [`member ${r.member} is named twice`, "distinct members", "name each member once"];
    case "DuplicateRecord": return [`record ${r.record} was observed already`, "each record once, in admission order", "replay the chain in order"];
    case "UnknownAuthority": return [`${r.authority} is no authority this index has observed`, "observe_authority first, with its approval rule and depth", "declare the authority before its records"];
    case "NotTheAuthority": return [`${r.signer} is not the authority ${r.authority} and may not sign for it`, `a record signed by ${r.authority}`, "sign it with the authority's key"];
    case "PeerApprovalNotAllowed": return [`${r.authority} links its keys itself (RootOnly); ${r.signer} may not link one`, `a link signed by ${r.authority}`, "sign the link with the root key, or declare the authority with AnyActiveMember approval"];
    case "ApproverNotActive": return [`${r.approver} is not an active member of ${r.authority}, so it cannot approve, deny or link for it`, `an unexpired, unrevoked member of ${r.authority}`, "link the approver first"];
    case "SelfApproval": return [`${r.key} approves or links itself`, "an approver other than the target", "have another active member, or the authority, sign it"];
    case "DepthExceeded": return [`the link would sit at depth ${r.depth}, the authority allows ${r.allowed}`, `a chain of at most ${r.allowed} links`, "have a key nearer the authority sign it"];
    case "KeyAlreadyLinked": return [`${r.key} is already linked as ${r.role} under ${r.authority}`, "one authority per key and role", "revoke the earlier link first"];
    case "NotLinked": return [`${r.key} is not linked as ${r.role} under ${r.authority}`, "an unrevoked, unexpired link", "link the key"];
    case "Expired": return [`${r.key}'s link expired at ${r.expiresAt}; asked at ${r.at}`, "a link in force at the time asked", "re-link the key"];
    case "Revoked": return [`${r.key} was revoked in ${r.by}`, "an unrevoked key", "re-link the key after the revocation"];
    case "RevokedAll": return [`${r.authority} revoked every key in ${r.by}`, "a link signed after the revoke-all", "re-link the key after the revocation"];
    case "Denied": return [`an active member denied ${r.key} in ${r.by}`, "a key no active member denied since its link", "re-link the key after the denial"];
    case "ScopeNotGranted": return [`${r.key} holds scope bits ${r.granted}, the action needs ${r.required}`, "a link granting every required bit", "re-link with the scope"];
    case "NotYetLinked": return [`${r.key} was linked at ${r.linkedAt}, after the time asked (${r.at})`, "a link signed at or before the time asked", "ask at or after the link's time"];
    case "LinkerInactive": return [`${r.key} was linked by ${r.linker}, which is not active at the time asked (${r.why})`, "a linker that is itself an active member at that time", "re-link the key under the authority or an active member"];
    case "AmbiguousAuthority": return [`${r.signer} is an active member of ${r.authorities.length} authorities in this role (${r.authorities.join(", ")}); a link carries no authority ref`, "one authority the signer acts for in this role", "have the authority sign the link, or revoke the signer's other membership"];
    case "BadThreshold": return [`the set's threshold ${r.threshold} is zero or above its ${r.members} members`, "1 <= threshold <= members", "publish the set with a threshold its members can meet"];
    case "CertificateRefused": return [`the session certificate does not verify: ${r.why}`, "a SESSION-DELEGATE-V1 certificate signed by the root, unexpired", "mint a new certificate with the root key"];
    case "WrongChain": return [`the record is on chain ${r.chain}, this index reads ${r.expected}`, `N${r.expected}`, "fold it into that chain's index"];
    case "BadTime": return [`M ${quoted(r.m)} is not unix seconds as plain digits`, "digits with no leading zero", "build the record with the delegation builders"];
    // Gap 6 (cap.rs): the amount-capped grant and its spends.
    case "BadLayout": return [`a ${r.kind} record's blocks run ${r.found}, they must run ${r.expected}`, `exactly the labels ${r.expected}, each once, in that order (the C run counted once)`, "build the record with the capped-grant builders; a block no reader gives meaning to is refused"];
    case "BadAmount": return [`T ${quoted(r.t)} is not an amount above zero and a unit`, "T = plain digits above zero, then 1 to 16 uppercase letters", "write the amount and its unit, such as 500FXN"];
    case "PeerApprovalAuthority": return [`the authority ${r.authority} lets any active member link, approve and deny`, "a RootOnly authority for a capped grant", "declare the authority RootOnly to grant a ceiling: under peer approval the grantee could link more keys, uncapped"];
    case "BadPosition": return [`J ${quoted(r.j)} is not a chain position as plain digits`, "J = digits with no leading zero", "build the record at the signer's next chain position"];
    case "UnitNotDeclared": return [`the unit ${r.unit} is not one this composer declares`, "a unit the composer's CapIndex names", "grant and spend in a declared unit"];
    case "NotACappedGrant": return [`the spend cites ${r.record}, which this index holds as a plain record, not a capped grant`, "a KDLGCAP1 capped grant", "cite the capped grant the authority signed; a plain link carries no ceiling to spend"];
    case "GrantNotInForce": return [`the capped grant ${r.grant} is not in force for its member at ${r.now}: ${r.why.triple().failure}`, "a capped grant unexpired, unrevoked and undenied at the composer's now", "nothing the grantee can do: a revoked, expired or denied grant never spends again; the authority may grant a new ceiling"];
    case "GrantReplaced": return [`the capped grant ${r.grant} was replaced by the later link ${r.by} for the same key and role`, "the member's last-admitted link in this role", "spend against the grant in force; a replaced grant never spends again"];
    case "CapScopeNotGranted": return [`the grant carries scope bits ${r.granted}, the action needs ${r.required}`, "a grant carrying every required bit", "spend only for the actions the grant names, or have the authority grant the scope"];
    case "PayloadAlreadyPaid": return [`the grant paid the payload ${r.payload} already, in ${r.by}`, "one spend per payload per grant", "nothing to do: the payload is paid"];
    case "NotByAuthority": return [`the capped grant is signed by ${r.signer}, which is not an observed authority`, "a capped grant signed by the authority itself", "have the authority sign it; a member's grant from its own allowance is not built"];
    case "UnknownGrant": return [`no capped grant ${r.grant} is held here yet`, "the capped grant, observed first", "replay the chain in admission order; the spend waits, it is not refused"];
    case "SpenderNotGrantee": return [`the spend is signed by ${r.spender}, the grant names ${r.member}`, `a spend signed by ${r.member}`, "the grantee spends its own grant"];
    case "WrongUnit": return [`the spend is in ${r.unit}, the grant's ceiling is in ${r.ceiling}`, `a spend in ${r.ceiling}`, "spend in the grant's unit"];
    case "OverCap": return [`the spend is ${r.amount}, the grant has ${r.remaining} of its ${r.ceiling} left`, `a spend of at most ${r.remaining}`, "spend at most what is left, or have the authority grant a new ceiling"];
    case "DuplicateSpend": return [`spend ${r.record} was observed already`, "each spend once", "nothing to do: it counted once"];
    default: return [`refused: ${r.code}`, "a known refusal", "report this verifier defect"];
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------------------------------------------

/** `parse_common`: the checks every kind shares. Resolves `{ record, signer, at, kind }` or throws a refusal. */
async function parseCommon(text, kinds) {
  if (typeof text !== "string" || text.length === 0 || !/^[A-Za-z0-9-]+$/.test(text)) throw refuse("NotARecord", { why: "characters outside [A-Za-z0-9-]" });
  const r = new Record(text);
  const kind = r.payload("K") ?? "";
  if (!kinds.includes(kind)) throw refuse("WrongKind", { kind: `K${kind}` });
  const signer = r.g();
  if ((r.payload("H") ?? "") !== hexOfUtf8(signer)) throw refuse("HeaderMismatch", { signer });
  const final = finalSignature(text);
  if (!final) throw refuse("NotARecord", { why: "the last block is not the record's one S block of 128 lowercase hex" });
  const [prefix, sig] = final;
  if (!isCidShape(signer) || !(await verifyHex(signer, prefix, sig))) throw refuse("BadSignature", { signer });
  const refs = r.cRefs();
  for (let i = 0; i < refs.length; i++) if (!isCidShape(refs[i])) throw refuse("BadRef", { position: i, value: refs[i] });
  const m = r.payload("M") ?? "";
  const plain = m === "0" || (m.length > 0 && !m.startsWith("0") && isAsciiDigits(m));
  const at = plain ? parseI64(m) : null;
  if (at === null) throw refuse("BadTime", { m });
  return { record: r, signer, at, kind };
}

function roleOf(r) {
  const o = r.payload("O") ?? "";
  const w = utf8OfHex(o);
  if (w === null || !ROLES.includes(w)) throw refuse("BadRole", { o });
  return w;
}

function exactOf(r) {
  const l = r.payload("L") ?? "";
  const n = decodeExact(l);
  if (n === null) throw refuse("BadScalar", { l });
  return n;
}

/** Read any of the four kinds, strictly. Resolves a `{ kind, ... }` record or throws a `DelegationRefusal`. */
export async function parseRecord(text) {
  const { record: r, signer, at, kind } = await parseCommon(text, CAP_READS);
  const record = await sha256Hex(text);
  const refs = r.cRefs();
  const count = refs.length;
  switch (kind) {
    case KIND_LINK: {
      if (count < 2 || count > 3) throw refuse("RefCount", { kind, count, need: "2 or 3 (prev, member key, optional X25519 key)" });
      const role = roleOf(r);
      const scope = exactOf(r);
      const d = r.payload("D");
      if (d === null) throw refuse("ExpiryMissing");
      const expiresAt = isAsciiDigits(d) ? parseI64(d) : null;
      if (expiresAt === null) throw refuse("BadExpiry", { d });
      return { kind: "link", record, signer, member: refs[1], role, scope, expiresAt, at, x25519: count === 3 ? refs[2] : null };
    }
    case KIND_APPROVAL: {
      if (count !== 3) throw refuse("RefCount", { kind, count, need: "exactly 3 (prev, authority, target)" });
      const o = r.payload("O") ?? "";
      const word = utf8OfHex(o);
      if (word !== "approved" && word !== "denied") throw refuse("BadWord", { o });
      return { kind: "approval", record, approver: signer, authority: refs[1], target: refs[2], approved: word === "approved", at };
    }
    case KIND_REVOKE: {
      if (count !== 2) throw refuse("RefCount", { kind, count, need: "exactly 2 (prev, the key or the authority itself)" });
      return { kind: "revocation", record, signer, key: refs[1], at };
    }
    default: {
      if (count < 2) throw refuse("RefCount", { kind, count, need: "2 or more (prev, members...)" });
      const members = refs.slice(1);
      if (members.length > MAX_SET_MEMBERS) throw refuse("TooManyMembers", { count: members.length });
      for (let i = 0; i < members.length; i++) if (members.slice(0, i).includes(members[i])) throw refuse("DuplicateMember", { member: members[i] });
      const role = roleOf(r);
      const threshold = exactOf(r);
      return { kind: "set", record, publisher: signer, role, threshold, members, at };
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Builders. A signer is `{ pubHex, signText(text) -> Promise<sig hex> }` (the shape test/seed-signer.mjs and
// flx-identity-bridge.mjs produce). Layout mirrors the crate's builders exactly (labelled blocks before J).
// ---------------------------------------------------------------------------------------------------------------

function bodyHead(signer, chainId, now) {
  const key = signer.pubHex;
  return `G${key}-YLEDGERENTRY-V1-M${now}-H${hexOfUtf8(key)}-N${chainId}`;
}

async function signed(signer, body) {
  return `${body}-S${await signer.signText(body)}`;
}

export async function buildLink(signer, chainId, pos, prevCid, role, scope, expiresAt, member, x25519 = null, now) {
  let body = `${bodyHead(signer, chainId, now)}-K${KIND_LINK}-O${hexOfUtf8(role)}-L${encodeExact(scope)}-D${expiresAt}-J${pos}-C${prevCid}-C${member}`;
  if (x25519) body += `-C${x25519}`;
  return signed(signer, body);
}

export async function buildApproval(signer, chainId, pos, prevCid, authority, target, approved, now) {
  return signed(signer, `${bodyHead(signer, chainId, now)}-K${KIND_APPROVAL}-O${hexOfUtf8(approved ? "approved" : "denied")}-J${pos}-C${prevCid}-C${authority}-C${target}`);
}

/** `key` = the key to revoke, or the signer's own authority key for revoke-all. */
export async function buildRevocation(signer, chainId, pos, prevCid, key, now) {
  return signed(signer, `${bodyHead(signer, chainId, now)}-K${KIND_REVOKE}-J${pos}-C${prevCid}-C${key}`);
}

export async function buildSet(signer, chainId, pos, prevCid, role, threshold, members, now) {
  let body = `${bodyHead(signer, chainId, now)}-K${KIND_SET}-O${hexOfUtf8(role)}-L${encodeExact(threshold)}-J${pos}-C${prevCid}`;
  for (const m of members) body += `-C${m}`;
  return signed(signer, body);
}

// ---------------------------------------------------------------------------------------------------------------
// The session certificate (session.rs, verbatim messages)
// ---------------------------------------------------------------------------------------------------------------

export const session = {
  /** Render an unsigned certificate body; the root signs it over these bytes. */
  certificateBody(rootHex, sessionHex, scope, expiresAt) {
    return `SESSION-DELEGATE-V1-R${rootHex}-K${sessionHex}-C${scope}-E${expiresAt}`;
  },

  /** Verifies a certificate: well-formed, a real Ed25519 signature from the root over its own prefix, and not
   *  expired as of `now`. Resolves `{ rootPubkey, sessionPubkey, scope, expiresAt }` or throws the kernel's reason
   *  as a string. */
  async verify(certText, now) {
    const text = String(certText);
    const at = text.lastIndexOf("-S");
    if (at < 0) throw "malformed: no signature block";
    const prefix = text.slice(0, at);
    const sigHex = text.slice(at + 2);
    const sigLen = hexByteLength(sigHex);
    if (sigLen === null) throw "malformed: signature is not hex";
    if (sigLen !== 64) throw "malformed: signature is not 64 bytes";
    // not a ledger box reader: a SESSION-DELEGATE-V1 certificate, its own grammar.
    const parts = prefix.split("-");
    if (parts.length !== 7 || parts[0] !== "SESSION" || parts[1] !== "DELEGATE" || parts[2] !== "V1") throw "malformed: not a SESSION-DELEGATE-V1 record";
    const [, , , r, k, c, e] = parts;
    if (!r.startsWith("R")) throw "malformed: missing R<root> field";
    const rootPubkey = r.slice(1);
    if (!k.startsWith("K")) throw "malformed: missing K<session> field";
    const sessionPubkey = k.slice(1);
    if (!c.startsWith("C")) throw "malformed: missing C<scope> field";
    const scopeText = c.slice(1);
    const scopeBig = isAsciiDigits(scopeText) ? BigInt(scopeText) : null;
    if (scopeBig === null || scopeBig > U32_MAX) throw "malformed: scope is not a number";
    if (!e.startsWith("E")) throw "malformed: missing E<expiry> field";
    const expiresAt = parseI64(e.slice(1));
    if (expiresAt === null) throw "malformed: expiry is not a number";
    const rootLen = hexByteLength(rootPubkey);
    if (rootLen === null) throw "malformed: root key is not hex";
    if (rootLen !== 32) throw "malformed: root key is not 32 bytes";
    if (hexByteLength(sessionPubkey) !== 32) throw "malformed: session key is not 32 bytes";
    if (!(await verifyHex(rootPubkey.toLowerCase(), prefix, sigHex.toLowerCase()))) throw "signature does not verify against the named root key";
    if (now > expiresAt) throw "delegation has expired";
    return { rootPubkey, sessionPubkey, scope: Number(scopeBig), expiresAt };
  },

  /** Resolves what `effective_party` an intent should use. Absent a certificate: the signer acts for itself.
   *  Present: it must verify, must name `signerPubkey` as EXACTLY its session key, and must cover `requiredScope`
   *  (ANY required bit). Throws the kernel's message as a string. */
  async resolveEffectiveParty(signerPubkey, delegationCert, requiredScope, now) {
    if (delegationCert === null || delegationCert === undefined) return signerPubkey;
    let d;
    try {
      d = await session.verify(delegationCert, now);
    } catch (e) {
      throw `delegation: ${e}`;
    }
    if (d.sessionPubkey !== signerPubkey) throw "delegation: certificate does not name this intent's signer";
    if ((BigInt(d.scope) & BigInt(requiredScope)) === 0n) throw "delegation: certificate does not cover this action";
    return d.rootPubkey;
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Policy and index
// ---------------------------------------------------------------------------------------------------------------

/** Who may link a key under an authority (decision D2, per identity). */
export const ApprovalRule = Object.freeze({ RootOnly: "RootOnly", AnyActiveMember: "AnyActiveMember" });

const pairKey = (...parts) => parts.join("\u0000");
const byBytes = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Observed delegation records, folded in admission order. Nothing here reads a clock: every question names its
 *  time. `observe*` are async (signature checks); the questions are synchronous.
 *
 *  Two orders, by name: admission order (the kernel's, replayed as `seq`) decides whether a revocation, a denial or
 *  a linker's own standing came before or after a record; a record's own M, a signer-chosen clock, decides only
 *  expiry and term. A revoked member therefore cannot mint links by back-dating M. */
export class DelegationIndex {
  constructor({ chain = null } = {}) {
    this.chain = chain;
    this.policies = new Map(); // authority -> { approval, depth, maxTermSecs }
    this.links = new Map(); // pairKey(authority, role, key) -> [entry] in admission order
    this.keyAuthority = new Map(); // key -> Map(pairKey(authority, role) -> [authority, role])
    this.revocations = new Map(); // authority -> [[revocation, seq]]
    this.denials = new Map(); // pairKey(authority, target) -> [[approval, seq]]
    this.approvalList = [];
    this.sets = new Map(); // record cid -> set
    this.seen = new Set();
    this.seq = 0;
  }

  /** An index bound to one chain: a record whose N names another chain is refused (WrongChain). */
  static forChain(chainId) {
    return new DelegationIndex({ chain: chainId });
  }

  /** Declare an authority: its key, its approval rule (`ApprovalRule`), its depth and its term bound. */
  observeAuthority(authority, { approval = ApprovalRule.RootOnly, depth = 1, maxTermSecs = null } = {}) {
    this.policies.set(authority, { approval, depth, maxTermSecs });
  }

  async observeRecord(text) {
    const rec = await parseRecord(text);
    if (this.chain !== null) {
      const n = new Record(text).payload("N") ?? "";
      if (n !== this.chain) throw refuse("WrongChain", { chain: n, expected: this.chain });
    }
    this.observe(rec);
    return rec;
  }

  linkEntries(authority, role, key) {
    return this.links.get(pairKey(authority, role, key)) ?? [];
  }

  /** Every (authority, role) a key has been linked under, in BTreeSet order. */
  under(key) {
    const m = this.keyAuthority.get(key);
    return m ? [...m.values()].sort((a, b) => byBytes(a[0], b[0]) || byBytes(a[1], b[1])) : [];
  }

  /** The link of `key` under `authority` in `role` in force at `at`: the latest-admitted one signed at or before `at`. */
  linkAt(authority, key, role, at) {
    const entries = this.linkEntries(authority, role, key);
    for (let i = entries.length - 1; i >= 0; i--) if (entries[i].link.at <= at) return entries[i];
    return null;
  }

  active(authority, key, role, at) {
    return this.activeBefore(authority, key, role, at, Infinity, 0);
  }

  /** `active` as judged for a record admitted at `before` (later revocations and denials do not count), walking the
   *  linker chain. Returns the entry or throws a refusal. */
  activeBefore(authority, key, role, at, before, hops) {
    const found = this.linkAt(authority, key, role, at);
    const entry = found && found.seq < before ? found : null;
    if (!entry) {
      const all = this.linkEntries(authority, role, key);
      const latest = all.length ? all[all.length - 1] : null;
      if (latest && latest.link.at > at) throw refuse("NotYetLinked", { key, at, linkedAt: latest.link.at });
      throw refuse("NotLinked", { key, role, authority });
    }
    if (at >= entry.link.expiresAt) throw refuse("Expired", { key, expiresAt: entry.link.expiresAt, at });
    for (const [rev, seq] of this.revocations.get(authority) ?? []) {
      if (seq > entry.seq && seq < before) {
        if (rev.key === authority) throw refuse("RevokedAll", { authority, by: rev.record });
        if (rev.key === key) throw refuse("Revoked", { key, by: rev.record });
      }
    }
    for (const [den, seq] of this.denials.get(pairKey(authority, key)) ?? []) {
      if (seq > entry.seq && seq < before) throw refuse("Denied", { key, by: den.record });
    }
    if (entry.linker !== authority) {
      if (hops >= 8) throw refuse("DepthExceeded", { depth: hops, allowed: 8 });
      try {
        this.activeBefore(authority, entry.linker, role, at, before, hops + 1);
      } catch (e) {
        if (!(e instanceof DelegationRefusal)) throw e;
        throw refuse("LinkerInactive", { key, linker: entry.linker, why: e.code });
      }
    }
    return entry;
  }

  /** The authority a record signed by `signer` acts for in `role` at `at`, and the depth of a link it would create. */
  actingFor(signer, role, at, before) {
    if (this.policies.has(signer)) return [signer, 1];
    const under = this.under(signer).filter(([, r]) => r === role);
    if (under.length === 0) throw refuse("ApproverNotActive", { approver: signer, authority: `any authority in role ${role}` });
    const candidates = [];
    let lastRefusal = null;
    for (const [authority] of under) {
      const policy = this.policies.get(authority);
      let entry = null;
      try {
        entry = this.activeBefore(authority, signer, role, at, before, 0);
      } catch (e) {
        if (!(e instanceof DelegationRefusal)) throw e;
        lastRefusal = refuse("ApproverNotActive", { approver: signer, authority });
        continue;
      }
      if (policy.approval !== ApprovalRule.AnyActiveMember) {
        lastRefusal = refuse("PeerApprovalNotAllowed", { authority, signer });
        continue;
      }
      if (entry.depth + 1 > policy.depth) {
        lastRefusal = refuse("DepthExceeded", { depth: entry.depth + 1, allowed: policy.depth });
        continue;
      }
      candidates.push([authority, entry.depth + 1]);
    }
    if (candidates.length === 1) return candidates[0];
    if (candidates.length === 0) throw lastRefusal ?? refuse("ApproverNotActive", { approver: signer, authority: `any authority in role ${role}` });
    throw refuse("AmbiguousAuthority", { signer, authorities: candidates.map(([a]) => a) });
  }

  nextSeq() {
    this.seq += 1;
    return this.seq;
  }

  noteKeyAuthority(key, authority, role) {
    if (!this.keyAuthority.has(key)) this.keyAuthority.set(key, new Map());
    this.keyAuthority.get(key).set(pairKey(authority, role), [authority, role]);
  }

  /** Fold one parsed record (synchronous; the signature was checked by `parseRecord`). Throws a refusal. */
  observe(rec) {
    if (this.seen.has(rec.record)) throw refuse("DuplicateRecord", { record: rec.record });
    const before = this.seq + 1;
    switch (rec.kind) {
      case "link": {
        const link = rec;
        const [authority, depth] = this.actingFor(link.signer, link.role, link.at, before);
        if (link.member === link.signer || link.member === authority) throw refuse("SelfApproval", { key: link.member });
        const policy = this.policies.get(authority);
        if (link.expiresAt <= link.at) throw refuse("AlreadyExpired", { expiresAt: link.expiresAt, at: link.at });
        if (policy.maxTermSecs !== null && policy.maxTermSecs !== undefined && link.expiresAt - link.at > policy.maxTermSecs) {
          throw refuse("TermTooLong", { termSecs: link.expiresAt - link.at, maxSecs: policy.maxTermSecs });
        }
        for (const [other, otherRole] of this.under(link.member)) {
          if (otherRole === link.role && other !== authority) {
            let stillActive = false;
            try {
              this.activeBefore(other, link.member, link.role, link.at, before, 0);
              stillActive = true;
            } catch (e) {
              if (!(e instanceof DelegationRefusal)) throw e;
            }
            if (stillActive) throw refuse("KeyAlreadyLinked", { key: link.member, role: link.role, authority: other });
          }
        }
        const seq = this.nextSeq();
        this.noteKeyAuthority(link.member, authority, link.role);
        const k = pairKey(authority, link.role, link.member);
        if (!this.links.has(k)) this.links.set(k, []);
        this.links.get(k).push({ link, authority, linker: link.signer, depth, seq });
        break;
      }
      case "approval": {
        const a = rec;
        if (!this.policies.has(a.authority)) throw refuse("UnknownAuthority", { authority: a.authority });
        if (a.approver === a.target) throw refuse("SelfApproval", { key: a.target });
        const policy = this.policies.get(a.authority);
        if (a.approver !== a.authority) {
          if (policy.approval !== ApprovalRule.AnyActiveMember) throw refuse("PeerApprovalNotAllowed", { authority: a.authority, signer: a.approver });
          const roles = this.under(a.approver).filter(([au]) => au === a.authority).map(([, r]) => r);
          const anyActive = roles.some((r) => {
            try {
              this.activeBefore(a.authority, a.approver, r, a.at, before, 0);
              return true;
            } catch (e) {
              if (!(e instanceof DelegationRefusal)) throw e;
              return false;
            }
          });
          if (!anyActive) throw refuse("ApproverNotActive", { approver: a.approver, authority: a.authority });
        }
        const seq = this.nextSeq();
        if (!a.approved) {
          const k = pairKey(a.authority, a.target);
          if (!this.denials.has(k)) this.denials.set(k, []);
          this.denials.get(k).push([a, seq]);
        }
        this.approvalList.push(a);
        break;
      }
      case "revocation": {
        const r = rec;
        const under = [...new Set(this.under(r.key).map(([a]) => a))].sort(byBytes);
        let targets;
        if (this.policies.has(r.signer)) {
          targets = [r.signer];
        } else if (r.key === r.signer) {
          if (under.length === 0) throw refuse("NotLinked", { key: r.key, role: "any", authority: "any" });
          targets = under;
        } else {
          const linkedBySigner = under.filter((a) => {
            for (const [k, v] of this.links) {
              const [au, , key] = k.split("\u0000");
              if (au === a && key === r.key && v.length && v[v.length - 1].linker === r.signer) return true;
            }
            return false;
          });
          if (linkedBySigner.length === 0) throw refuse("NotTheAuthority", { signer: r.signer, authority: under[0] ?? "none: the key is not linked" });
          targets = linkedBySigner;
        }
        const seq = this.nextSeq();
        for (const authority of targets) {
          if (!this.revocations.has(authority)) this.revocations.set(authority, []);
          this.revocations.get(authority).push([r, seq]);
        }
        break;
      }
      case "set": {
        const s = rec;
        if (s.threshold === 0n || s.threshold > BigInt(s.members.length)) throw refuse("BadThreshold", { threshold: s.threshold.toString(), members: s.members.length });
        this.nextSeq();
        this.sets.set(s.record, s);
        break;
      }
      default:
        throw new Error(`observe: not a delegation record kind: ${rec.kind}`);
    }
    this.seen.add(rec.record);
  }

  /** Fold the kernel's SESSION-DELEGATE-V1 certificate as a link of role `session` by the root (an observed
   *  authority). A certificate carries no issue time, so it is in force from time 0 in BOTH orders (seq 0). */
  async observeSessionCertificate(cert, now) {
    let d;
    try {
      d = await session.verify(cert, now);
    } catch (why) {
      throw refuse("CertificateRefused", { why: String(why) });
    }
    const link = { kind: "link", record: await sha256Hex(cert), signer: d.rootPubkey, member: d.sessionPubkey, role: "session", scope: BigInt(d.scope), expiresAt: d.expiresAt, at: 0, x25519: null };
    if (this.seen.has(link.record)) throw refuse("DuplicateRecord", { record: link.record });
    if (!this.policies.has(link.signer)) throw refuse("UnknownAuthority", { authority: link.signer });
    const seq = 0;
    this.noteKeyAuthority(link.member, link.signer, "session");
    const k = pairKey(link.signer, "session", link.member);
    if (!this.links.has(k)) this.links.set(k, []);
    this.links.get(k).push({ link, authority: link.signer, linker: link.signer, depth: 1, seq });
    this.seen.add(link.record);
    return link;
  }

  approvals() {
    return this.approvalList;
  }

  /** The X25519 key a link carried for `key` under `authority` in `role`, if any (the latest link). */
  x25519(authority, key, role) {
    const entries = this.linkEntries(authority, role, key);
    return entries.length ? entries[entries.length - 1].link.x25519 : null;
  }

  /** May `key` act for `authority` in `role` with every bit of `scope`, at `at`?
   *  -> `{ authorized: true, link, depth }` or `{ authorized: false, refused: DelegationRefusal }`. */
  authorized(authority, key, role, scope, at) {
    if (!this.policies.has(authority)) return { authorized: false, refused: refuse("UnknownAuthority", { authority }) };
    let entry;
    try {
      entry = this.active(authority, key, role, at);
    } catch (e) {
      if (!(e instanceof DelegationRefusal)) throw e;
      return { authorized: false, refused: e };
    }
    const required = BigInt(scope);
    if ((entry.link.scope & required) !== required) {
      return { authorized: false, refused: refuse("ScopeNotGranted", { key, granted: entry.link.scope.toString(), required: required.toString() }) };
    }
    return { authorized: true, link: entry.link.record, depth: entry.depth };
  }

  /** Every key authorized for `authority` in `role` at `at` (any scope), sorted. */
  members(authority, role, at) {
    const out = [];
    for (const k of this.links.keys()) {
      const [a, r, key] = k.split("\u0000");
      if (a !== authority || r !== role) continue;
      try {
        this.active(authority, key, role, at);
        out.push(key);
      } catch (e) {
        if (!(e instanceof DelegationRefusal)) throw e;
      }
    }
    return out.sort(byBytes);
  }

  /** A set by its record CID: `{ members, threshold }` or null. */
  set(record) {
    const s = this.sets.get(record);
    return s ? { members: [...s.members], threshold: Number(s.threshold) } : null;
  }

  /** The kernel's rule, verbatim, then the index. Throws the message as a string. */
  async effectiveParty(signer, cert, requiredScope, at) {
    if (BigInt(requiredScope) > U32_MAX) throw "delegation: scope beyond the certificate's bits";
    const party = await session.resolveEffectiveParty(signer, cert, requiredScope, at);
    if (cert !== null && cert !== undefined && this.policies.has(party) && this.seen.has(await sha256Hex(cert))) {
      const v = this.authorized(party, signer, "session", 0, at);
      if (!v.authorized) throw `delegation: ${v.refused.render()}`;
    }
    return party;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Gap 6: the amount-capped grant (cap.rs, ported; its header holds the invariant). A KDLGCAP1 is a link plus a
// ceiling T, under its own marker so an older reader refuses it (WrongKind) instead of admitting an uncapped grant.
// It folds into the DelegationIndex as a link; only a KDLGSPEND1 reads the ceiling, judged at the composer's `now`
// (never the spend's own M) against the member's LAST-ADMITTED link in its role. Both kinds have a strict layout.
//
//   KDLGCAP1    G <authority> ... O<hex role> L<scope bits, exact> D<expiry> T<ceiling><UNIT> J C<prev> C<member key>
//               [C<member's X25519 key>]                                                    (2 or 3 C refs)
//   KDLGSPEND1  G <member> ... T<amount><UNIT> J C<prev> C<capped grant record CID> C<what is paid>       (3)
// ---------------------------------------------------------------------------------------------------------------

export const KIND_CAPPED_LINK = "KDLGCAP1";
export const KIND_SPEND = "KDLGSPEND1";
const CAPPED_LAYOUT = "G Y V M H N K O L D T J C S";
const SPEND_LAYOUT = "G Y V M H N K T J C S";

// The crate's CapRefusal::ScopeNotGranted shares its code with the delegation one; the triple differs, so it is
// carried under its own internal code and reported under the crate's.
class CapRefusal extends DelegationRefusal {
  get reported() {
    return this.code === "CapScopeNotGranted" ? "ScopeNotGranted" : this.code;
  }
}
const capRefuse = (code, fields) => new CapRefusal(code, fields);
const codeOf = (e) => (e instanceof CapRefusal ? e.reported : e.code);

/** `T` read strictly: plain digits above zero, then 1 to 16 uppercase letters. `{ amount: BigInt, unit }` or null. */
export function parseAmount(t) {
  const m = /^([0-9]+)([A-Z]{1,16})$/.exec(typeof t === "string" ? t : "");
  if (!m || m[1].startsWith("0")) return null;
  const amount = parseU64(m[1]);
  return amount === null ? null : { amount, unit: m[2] };
}

function layoutOf(text) {
  const found = [];
  shadow.chainAwareLetters(SHADOW_DOOR_2, text);
  for (const b of text.split("-")) {
    const l = b.startsWith("CHAIN") ? "?" : b.charAt(0) || "?";
    if (!(l === "C" && found[found.length - 1] === "C")) found.push(l);
  }
  return found.join(" ");
}

function positionOf(r) {
  const j = r.payload("J") ?? "";
  const plain = j === "0" || (j.length > 0 && !j.startsWith("0") && isAsciiDigits(j));
  if (!plain || parseU64(j) === null) throw capRefuse("BadPosition", { j });
}

function amountOf(r) {
  const t = r.payload("T") ?? "";
  const a = parseAmount(t);
  if (!a) throw capRefuse("BadAmount", { t });
  return a;
}

/** Read a KDLGCAP1 strictly: `{ link, ceiling }`, the link in parseRecord's link shape. */
export async function parseCappedLink(text) {
  const { record: r, signer, at } = await parseCommon(text, [KIND_CAPPED_LINK]);
  const found = layoutOf(text);
  if (found !== CAPPED_LAYOUT || r.payload("Y") !== "LEDGERENTRY" || r.payload("V") !== "1") throw capRefuse("BadLayout", { kind: KIND_CAPPED_LINK, found, expected: CAPPED_LAYOUT });
  positionOf(r);
  const refs = r.cRefs();
  if (refs.length < 2 || refs.length > 3) throw refuse("RefCount", { kind: KIND_CAPPED_LINK, count: refs.length, need: "2 or 3 (prev, member key, optional X25519 key)" });
  const role = roleOf(r);
  const scope = exactOf(r);
  const d = r.payload("D") ?? "";
  const plain = d.length > 0 && isAsciiDigits(d) && (d === "0" || !d.startsWith("0"));
  const expiresAt = plain ? parseI64(d) : null;
  if (expiresAt === null) throw refuse("BadExpiry", { d });
  const ceiling = amountOf(r);
  const link = { kind: "link", record: await sha256Hex(text), signer, member: refs[1], role, scope, expiresAt, at, x25519: refs.length === 3 ? refs[2] : null };
  return { link, ceiling };
}

/** Read a KDLGSPEND1 strictly. */
export async function parseSpend(text) {
  const { record: r, signer, at } = await parseCommon(text, [KIND_SPEND]);
  const found = layoutOf(text);
  if (found !== SPEND_LAYOUT || r.payload("Y") !== "LEDGERENTRY" || r.payload("V") !== "1") throw capRefuse("BadLayout", { kind: KIND_SPEND, found, expected: SPEND_LAYOUT });
  positionOf(r);
  const refs = r.cRefs();
  if (refs.length !== 3) throw refuse("RefCount", { kind: KIND_SPEND, count: refs.length, need: "exactly 3 (prev, the capped grant, the payload)" });
  return { record: await sha256Hex(text), spender: signer, at, grant: refs[1], payload: refs[2], amount: amountOf(r) };
}

/** The capped grants and the spends folded against them, beside a DelegationIndex (cap.rs's CapIndex). */
export class CapIndex {
  /** `units`: the composer's declared units (an amount in another unit is refused). */
  constructor(units = []) {
    this.units = new Set(units);
    this.grants = new Map(); // grant record -> { link, ceiling }
    this.paid = new Map(); // grant -> Map(payload -> spend record)
    this.spent = new Map(); // grant -> [[spend record, amount]] in admission order
    this.seenSpends = new Set();
  }

  /** Verify a capped grant, fold it into `idx` as a link (every link rule applies), and hold its ceiling. */
  async observeCappedLink(idx, text) {
    const g = await parseCappedLink(text);
    if (idx.chain !== null) {
      const n = new Record(text).payload("N") ?? "";
      if (n !== idx.chain) throw refuse("WrongChain", { chain: n, expected: idx.chain });
    }
    const policy = idx.policies.get(g.link.signer);
    if (!policy) throw capRefuse("NotByAuthority", { signer: g.link.signer });
    if (policy.approval !== ApprovalRule.RootOnly) throw capRefuse("PeerApprovalAuthority", { authority: g.link.signer });
    if (!this.units.has(g.ceiling.unit)) throw capRefuse("UnitNotDeclared", { unit: g.ceiling.unit });
    idx.observe(g.link);
    this.grants.set(g.link.record, g);
    return g;
  }

  /** Verify a spend and count it against its grant's remaining cap, judged at the composer's `now` and as of the
   *  spend's admission in `idx`, for an action needing `requiredScope`. */
  async observeSpend(idx, text, now, requiredScope) {
    const s = await parseSpend(text);
    if (idx.chain !== null) {
      const n = new Record(text).payload("N") ?? "";
      if (n !== idx.chain) throw refuse("WrongChain", { chain: n, expected: idx.chain });
    }
    if (this.seenSpends.has(s.record)) throw capRefuse("DuplicateSpend", { record: s.record });
    const g = this.grants.get(s.grant);
    if (!g) throw idx.seen.has(s.grant) ? capRefuse("NotACappedGrant", { record: s.grant }) : capRefuse("UnknownGrant", { grant: s.grant });
    if (s.spender !== g.link.member) throw capRefuse("SpenderNotGrantee", { spender: s.spender, member: g.link.member });
    if (s.amount.unit !== g.ceiling.unit) throw capRefuse("WrongUnit", { unit: s.amount.unit, ceiling: g.ceiling.unit });
    const required = BigInt(requiredScope);
    if ((g.link.scope & required) !== required) throw capRefuse("CapScopeNotGranted", { granted: g.link.scope, required });
    // The grant in force is the member's LAST-ADMITTED link in this role, in force at `now` as of this admission.
    const entries = idx.linkEntries(g.link.signer, g.link.role, g.link.member);
    const last = entries.length ? entries[entries.length - 1].link.record : "";
    if (last !== g.link.record) throw capRefuse("GrantReplaced", { grant: g.link.record, by: last });
    let entry;
    try {
      entry = idx.activeBefore(g.link.signer, g.link.member, g.link.role, now, idx.seq + 1, 0);
    } catch (why) {
      if (!(why instanceof DelegationRefusal)) throw why;
      throw capRefuse("GrantNotInForce", { grant: g.link.record, now, why });
    }
    if (entry.link.record !== g.link.record) throw capRefuse("GrantReplaced", { grant: g.link.record, by: entry.link.record });
    const by = this.paid.get(s.grant)?.get(s.payload);
    if (by !== undefined) throw capRefuse("PayloadAlreadyPaid", { payload: s.payload, by });
    const remaining = this.remainingBig(s.grant) ?? 0n;
    if (s.amount.amount > remaining) throw capRefuse("OverCap", { amount: s.amount.amount, remaining, ceiling: g.ceiling.amount });
    idx.nextSeq();
    this.seenSpends.add(s.record);
    if (!this.paid.has(s.grant)) this.paid.set(s.grant, new Map());
    this.paid.get(s.grant).set(s.payload, s.record);
    if (!this.spent.has(s.grant)) this.spent.set(s.grant, []);
    this.spent.get(s.grant).push([s.record, s.amount.amount]);
    return s;
  }

  remainingBig(grant) {
    const g = this.grants.get(grant);
    if (!g) return null;
    const spent = (this.spent.get(grant) ?? []).reduce((sum, [, a]) => sum + a, 0n);
    return spent >= g.ceiling.amount ? 0n : g.ceiling.amount - spent;
  }

  /** What is left of a grant's ceiling, as a number; null for a grant this index does not hold (absent, never 0). */
  remaining(grant) {
    const r = this.remainingBig(grant);
    return r === null ? null : Number(r);
  }

  /** The counted spends of a grant, in admission order. */
  spends(grant) {
    return (this.spent.get(grant) ?? []).map(([r]) => r);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The conformance-vector harness (vectors.rs), the one shape the crate's tests, the kernel's adapter and this
// verifier share. Output keys are in the crate's (serde_json BTreeMap) order, so the vector text matches.
// ---------------------------------------------------------------------------------------------------------------

const str = (v) => (typeof v === "string" ? v : "");
const num = (v, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

export async function runVector(input) {
  const idx = new DelegationIndex();
  for (const a of input?.authorities ?? []) {
    idx.observeAuthority(str(a?.key), {
      approval: a?.approval === "members" ? ApprovalRule.AnyActiveMember : ApprovalRule.RootOnly,
      depth: num(a?.depth, 1) & 0xff,
      maxTermSecs: typeof a?.maxTermSecs === "number" ? a.maxTermSecs : null,
    });
  }
  const observed = [];
  for (const r of input?.records ?? []) {
    try {
      await idx.observeRecord(str(r));
      observed.push("Ok");
    } catch (e) {
      if (!(e instanceof DelegationRefusal)) throw e;
      observed.push(e.code);
    }
  }
  const certs = [];
  for (const c of input?.certs ?? []) {
    try {
      await idx.observeSessionCertificate(str(c?.cert), num(c?.now));
      certs.push("Ok");
    } catch (e) {
      if (!(e instanceof DelegationRefusal)) throw e;
      certs.push(e.code);
    }
  }
  const q = input?.queries ?? {};
  const authorized = (q.authorized ?? []).map((x) => {
    const v = idx.authorized(str(x?.authority), str(x?.key), str(x?.role), num(x?.scope), num(x?.at));
    return v.authorized ? { depth: v.depth, link: v.link } : { refused: v.refused.code };
  });
  const members = (q.members ?? []).map((x) => idx.members(str(x?.authority), str(x?.role), num(x?.at)));
  const set = (q.set ?? []).map((x) => {
    const s = idx.set(str(x));
    return s ? { members: s.members, threshold: s.threshold } : null;
  });
  const effective = [];
  for (const x of q.effective ?? []) {
    try {
      effective.push({ party: await idx.effectiveParty(str(x?.signer), typeof x?.cert === "string" ? x.cert : null, num(x?.scope), num(x?.at)) });
    } catch (error) {
      if (typeof error !== "string") throw error;
      effective.push({ error });
    }
  }
  let verdict;
  if (authorized.length) verdict = "link" in authorized[0] ? "Authorized" : authorized[0].refused;
  else if ([...observed, ...certs].some((o) => o !== "Ok")) verdict = "Refused";
  else verdict = "Observed";
  if (!Array.isArray(input?.capRecords)) return { authorized, certs, effective, members, observed, set, verdict };
  // Gap 6: capRecords after records; output gains capObserved and remaining, and the verdict reads capObserved.
  const cap = new CapIndex((input?.capUnits ?? []).filter((u) => typeof u === "string"));
  const capObserved = [];
  for (const r of input.capRecords) {
    const text = typeof r === "string" ? r : str(r?.spend);
    const kind = new Record(text).payload("K");
    try {
      if (kind === KIND_CAPPED_LINK) await cap.observeCappedLink(idx, text);
      else if (kind === KIND_SPEND) {
        // A spend without the composer's `now` is not judged: the harness never supplies a default clock.
        if (typeof r?.now !== "number") {
          capObserved.push("NowNotSupplied");
          continue;
        }
        await cap.observeSpend(idx, text, r.now, num(r?.scope));
      } else await idx.observeRecord(text);
      capObserved.push("Ok");
    } catch (e) {
      if (!(e instanceof DelegationRefusal)) throw e;
      capObserved.push(codeOf(e));
    }
  }
  const remaining = (q.remaining ?? []).map((g) => cap.remaining(str(g)));
  return { authorized, capObserved, certs, effective, members, observed, remaining, set, verdict: capObserved.find((o) => o !== "Ok") ?? "Admitted" };
}
