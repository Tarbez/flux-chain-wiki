// Layer: kernel primitive, the browser's copy of the one Ed25519 verdict (`flx-ed25519/src/lib.rs` has the rule and why).
// `flx-ed25519/tests/one_door.rs` fails on any other Ed25519 verify call in this repo, and `test/one-verifier.test.mjs`
// holds this file to the same verdicts as Rust on every row of `flx-ed25519/vectors/one-verifier.tsv`.
//
// WebCrypto differs by runtime on crafted inputs. The spec (W3C Web Cryptography, Ed25519 verify) says small-order keys and R
// are refused and adds "Not all implementations perform this check" (issue 423). Node 24 accepts the identity key's
// forgery. So this file reads the bytes first: canonical encodings, S < L, and no small-order A or R. Then it asks the
// runtime, for speed on honest signatures. With those bytes, a runtime's yes means the rule's equation holds, whether it
// verifies with a cofactor or without one. On a no, the BigInt check below decides the rule's equation itself, so the
// verdict is the rule's on any runtime. It does public point arithmetic, holds no secret, runs only on a refusal, and costs a
// few ms. A door that takes signatures from peers limits that path per peer with `checkEd25519` and `equationBudget`, and gets
// "busy" past the limit, never a verdict.

const P = 2n ** 255n - 19n;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;
const mod = (x) => ((x % P) + P) % P;
const pow = (base, exp) => {
  let out = 1n;
  for (let b = mod(base), e = exp; e > 0n; e >>= 1n) {
    if (e & 1n) out = (out * b) % P;
    b = (b * b) % P;
  }
  return out;
};
const D = mod(-121665n * pow(121666n, P - 2n));
const D2 = (2n * D) % P;
const SQRT_M1 = pow(2n, (P - 1n) / 4n);

const leBigInt = (bytes) => {
  let out = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) out = (out << 8n) | BigInt(bytes[i]);
  return out;
};

/** The point these 32 bytes name, or null when it is not on the curve. Extended coordinates. */
function readPoint(bytes) {
  const negative = (bytes[31] & 0x80) !== 0;
  const y = leBigInt(bytes) & (2n ** 255n - 1n);
  if (y >= P) return null;
  const yy = (y * y) % P;
  const u = mod(yy - 1n);
  const v = (D * yy + 1n) % P;
  const v3 = (((v * v) % P) * v) % P;
  let x = (((u * v3) % P) * pow((u * ((v3 * v3 % P) * v % P)) % P, (P - 5n) / 8n)) % P;
  const vxx = (v * ((x * x) % P)) % P;
  if (vxx === mod(-u)) x = (x * SQRT_M1) % P;
  else if (vxx !== u) return null;
  if ((x & 1n) === 1n !== negative) x = mod(-x);
  return { x, y, z: 1n, t: (x * y) % P };
}

function double(p) {
  const a = (p.x * p.x) % P, b = (p.y * p.y) % P, c = (2n * ((p.z * p.z) % P)) % P;
  const h = (a + b) % P, sum = (p.x + p.y) % P, e = mod(h - ((sum * sum) % P)), g = mod(a - b), f = mod(c + g);
  return { x: (e * f) % P, y: (g * h) % P, t: (e * h) % P, z: (f * g) % P };
}

function add(p, q) {
  const a = (mod(p.y - p.x) * mod(q.y - q.x)) % P, b = ((p.y + p.x) * (q.y + q.x)) % P;
  const c = (((p.t * D2) % P) * q.t) % P, d = (2n * ((p.z * q.z) % P)) % P;
  const e = mod(b - a), f = mod(d - c), g = (d + c) % P, h = (b + a) % P;
  return { x: (e * f) % P, y: (g * h) % P, t: (e * h) % P, z: (f * g) % P };
}

const isIdentity = (p) => mod(p.x) === 0n && mod(p.y - p.z) === 0n;

/** Scalar times point, plain double-and-add. Public values only. */
function times(scalar, point) {
  let out = { x: 0n, y: 1n, z: 1n, t: 0n };
  for (let i = scalar.toString(2).length - 1; i >= 0; i--) {
    out = double(out);
    if ((scalar >> BigInt(i)) & 1n) out = add(out, point);
  }
  return out;
}

const negate = (p) => ({ x: mod(-p.x), y: p.y, z: p.z, t: mod(-p.t) });

const BASE = readPoint(Uint8Array.from([0x58, ...new Array(31).fill(0x66)]));

/** The eight points of small order, as lowercase hex: `SMALL_ORDER` in `flx-ed25519/src/lib.rs`. */
const SMALL_ORDER = new Set([
  "01" + "00".repeat(31),
  "ec" + "ff".repeat(30) + "7f",
  "00".repeat(32),
  "00".repeat(31) + "80",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85",
]);

/** Rule 1: y < p, and no sign bit on x = 0, which happens only at y = 1 and y = p - 1. */
function canonicalPoint(bytes) {
  const y = leBigInt(bytes) & (2n ** 255n - 1n);
  return y < P && !((bytes[31] & 0x80) !== 0 && (y === 1n || y === P - 1n));
}

/** The hash input of rule 5: R, then the key, then the message. */
function challengeInput(key, r, bytes) {
  const joined = new Uint8Array(64 + bytes.length);
  joined.set(r, 0);
  joined.set(key, 32);
  joined.set(bytes, 64);
  return joined;
}

/** Rule 5 decided here, given SHA-512 of `challengeInput`: 8 * (S B - R - k A) = 0. */
function equationHolds(key, r, s, digest) {
  const A = readPoint(key), R = readPoint(r);
  if (!A || !R) return false;
  const k = leBigInt(digest) % L;
  const residual = add(add(times(leBigInt(s), BASE), negate(R)), negate(times(k, A)));
  const eight = double(double(double(residual)));
  return isIdentity(eight);
}

const hexBytes = (hex) => {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
};

/** Imported handles: importing costs more than verifying. Bounded: past the bound only the cost changes, never a verdict. */
const KEY_HANDLES = new Map();
const MOST_KEYS = 4096;

async function importedKey(pubHex, key) {
  let handle = KEY_HANDLES.get(pubHex);
  if (handle) return handle;
  handle = await crypto.subtle.importKey("raw", key, { name: "Ed25519" }, false, ["verify"]);
  if (KEY_HANDLES.size >= MOST_KEYS) KEY_HANDLES.clear();
  KEY_HANDLES.set(pubHex, handle);
  return handle;
}

/** Rules 1 to 3, read from the text. The signature's parts, or null when a rule refuses them. */
function readSigned(pubHex, sigHex) {
  if (typeof pubHex !== "string" || typeof sigHex !== "string") return null;
  if (!/^[0-9a-f]{64}$/.test(pubHex) || !/^[0-9a-f]{128}$/.test(sigHex)) return null;
  const key = hexBytes(pubHex), signature = hexBytes(sigHex);
  const r = signature.subarray(0, 32), s = signature.subarray(32);
  if (!canonicalPoint(key) || !canonicalPoint(r) || SMALL_ORDER.has(pubHex) || SMALL_ORDER.has(sigHex.slice(0, 64))) return null;
  if (leBigInt(s) >= L) return null;
  return { key, signature, r, s };
}

/**
 * The one verdict: does `sigHex` sign `bytes` under `pubHex`? Lowercase hex only, as records carry them. False for
 * anything refused. A runtime with no Ed25519 at all throws its NotSupportedError, so a caller can say "unchecked"
 * rather than "invalid". This form has no limit, so its answer is always the rule's.
 */
export async function verifyEd25519(pubHex, bytes, sigHex) {
  return (await checkEd25519(pubHex, bytes, sigHex)) === VALID;
}

/** The same verdict for a caller that cannot wait: a Node record validator. See `checkEd25519Sync` for `runtime`. */
export function verifyEd25519Sync(pubHex, bytes, sigHex, runtime) {
  return checkEd25519Sync(pubHex, bytes, sigHex, runtime) === VALID;
}

/** The answers of the checking forms. `BUSY` is no verdict: the signature is neither valid nor invalid yet. */
export const VALID = "valid", INVALID = "invalid", BUSY = "busy";

/**
 * The form for a door that takes signatures from peers. `mayDecide()` says whether the BigInt path may run now: see
 * `equationBudget`. When it may not, the answer is `BUSY`: ask again. A limit never changes a verdict, so `BUSY` is never
 * read as invalid or final, and a caller that cannot wait reads it as "not yet final". These are strings and not
 * booleans so that no `if (await check(...))` can take one for a yes: compare with `VALID`.
 */
export async function checkEd25519(pubHex, bytes, sigHex, mayDecide) {
  const signed = readSigned(pubHex, sigHex);
  if (!signed) return INVALID;
  const { key, signature, r, s } = signed;
  try {
    if (await crypto.subtle.verify("Ed25519", await importedKey(pubHex, key), signature, bytes)) return VALID;
  } catch (error) {
    if (error?.name === "NotSupportedError") throw error;
    // A runtime that refuses this key at import has given no verdict. The equation below gives it.
  }
  if (mayDecide && !mayDecide()) return BUSY;
  return equationHolds(key, r, s, new Uint8Array(await crypto.subtle.digest("SHA-512", challengeInput(key, r, bytes)))) ? VALID : INVALID;
}

/**
 * `checkEd25519` for a caller that cannot wait. The runtime is handed in, so this file stays loadable in a page.
 * `runtime.verify(key, signature, bytes)` is the native check (a throw counts as no verdict) and `runtime.sha512(bytes)`
 * is the hash.
 */
export function checkEd25519Sync(pubHex, bytes, sigHex, runtime, mayDecide) {
  const signed = readSigned(pubHex, sigHex);
  if (!signed) return INVALID;
  const { key, signature, r, s } = signed;
  try {
    if (runtime.verify(key, signature, bytes)) return VALID;
  } catch {
    // No verdict from the runtime. The equation below gives it.
  }
  if (mayDecide && !mayDecide()) return BUSY;
  return equationHolds(key, r, s, runtime.sha512(challengeInput(key, r, bytes))) ? VALID : INVALID;
}

/**
 * The limit a door puts on the BigInt path, which costs a few ms where a native check costs about 0.1 ms. Returns
 * `spend(peer)`: true while `peer` and the whole process are under their counts for this second. Pass
 * `() => spend(peer)` as `mayDecide`. Honest signatures never reach the limit: a runtime's yes needs no equation.
 */
export function equationBudget({ perPeer = 16, allPeers = 64, mostPeers = 4096, now = Date.now } = {}) {
  const used = new Map();
  let second = -1, total = 0;
  return (peer = "") => {
    const at = Math.floor(now() / 1000);
    if (at !== second) { second = at; total = 0; used.clear(); }
    const count = used.get(peer) ?? 0;
    if (count >= perPeer || total >= allPeers) return false;
    if (used.size >= mostPeers && !used.has(peer)) return false;
    used.set(peer, count + 1);
    total++;
    return true;
  };
}
