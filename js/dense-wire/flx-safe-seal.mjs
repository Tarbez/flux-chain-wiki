// A safe's seal, read by a wallet (`docs/design/FXN_KEEPERS.md` K10, K10.3). Layer: capability, the browser's half of
// `flx_cap_multisig::fxn_id`; a difference from that file is a defect here. The address is `flx-dao-gov-builders.mjs`'s, the
// delegation reader is `flx-delegation.mjs`'s, and each signature goes through the one verifier.
//
// A safe has no key. A record on its list names the safe in G and carries in S the sha256 of the approvals text, then the sha256
// of the set line. Members approve `network_covered` of the text before `-S`. Each member counts once, by its own key or by a
// key it links in role `signer` at the record's M.
//
// A wallet folds only the links a proof carries, and declares each member a root-only authority. So a link made by another
// active member counts nothing here, which can only leave a payment short of final.

import { sha256Hex } from "./flx-crypto.mjs";
import { verifyEd25519 } from "./flx-ed25519.mjs";
import { networkCovered } from "./flx-builders.mjs";
import { safeAddress, safeConfig } from "./flx-dao-gov-builders.mjs";
import { DelegationIndex } from "./flx-delegation.mjs";
import { hexOfUtf8, utf8OfHex } from "./flx-dumb-parser.mjs";

/** `fxn_id::MEMBER_ROLE`, `APPROVALS_HEADER`, `SET_HEADER`, and `flx_cap_multisig::MAX_VOTES`. */
export const MEMBER_ROLE = "signer";
export const APPROVALS_HEADER = "FLX-SAFE-APPROVALS-V1";
export const SET_HEADER = "FLX-SAFE-SET-V1";
export const MAX_VOTES = 256;

const enc = new TextEncoder();
const isKey = (text) => typeof text === "string" && /^[0-9a-f]{64}$/.test(text);
const isSignature = (text) => typeof text === "string" && /^[0-9a-f]{128}$/.test(text);
const refusal = (code, failure, missing, remedy) => ({ code, failure, missing, remedy });

/** `render_approvals`: signers ascending, each once. */
export function renderApprovals(approvals) {
  const bySigner = new Map();
  for (const a of [...approvals].sort((x, y) => (x.signer < y.signer ? -1 : x.signer > y.signer ? 1 : 0))) {
    if (!bySigner.has(a.signer)) bySigner.set(a.signer, a);
  }
  return [APPROVALS_HEADER, ...[...bySigner.values()].flatMap((a) => [a.signer, a.signature])].join("\t");
}

/** `parse_approvals`: `[{ signer, signature }]` in the one spelling, or a refusal under `refused`. */
export function parseApprovals(text) {
  const bad = (why) => ({
    refused: refusal("SafeApprovalsGrammar", `The approvals text ${why}.`, `${APPROVALS_HEADER} then signer and signature pairs, signers ascending`, "ask the payer for the approvals as the safe sealed them"),
  });
  const fields = String(text ?? "").split("\t");
  if (fields[0] !== APPROVALS_HEADER) return bad("does not start with its header");
  const rest = fields.slice(1);
  if (rest.length % 2 !== 0 || rest.length / 2 > MAX_VOTES) return bad("is not whole signer and signature pairs");
  const votes = [];
  for (let i = 0; i < rest.length; i += 2) votes.push({ signer: rest[i], signature: rest[i + 1] });
  if (!votes.every((v) => isKey(v.signer) && isSignature(v.signature))) return bad("carries a signer or signature that is not lowercase hex of its length");
  if (renderApprovals(votes) !== text) return bad("is not in its one spelling");
  return { votes };
}

/** `FxnIdSet::line`. `members` sorted and distinct. */
export const setLine = (members, k) => [SET_HEADER, String(k), ...members].join("\t");

/** `FxnIdSet::seal`. */
export async function safeSeal(members, k, approvalsText) {
  return `${await sha256Hex(approvalsText)}${await sha256Hex(setLine(members, k))}`;
}

/** `FxnIdSet::shape_refusal`. */
function shapeRefusal(members, k) {
  if (members.length === 0 || members.length > MAX_VOTES) return refusal("SafeNoMembers", `The safe's set names ${members.length} members.`, `1 to ${MAX_VOTES} FXN IDs`, "ask the payer for the safe's configuration");
  if (!members.every(isKey)) return refusal("SafeMemberShape", "A member of the safe's set is not an FXN ID.", "each member as 64 lowercase hex", "ask the payer for the safe's configuration");
  if (!Number.isSafeInteger(k) || k < 1 || k > members.length) return refusal("SafeThreshold", `The safe's set asks K = ${k} of ${members.length} members.`, `K from 1 to ${members.length}`, "ask the payer for the safe's configuration");
  return null;
}

/** Open the safe at address `g` from a proof's `safe` part. Answers `{ refusal }`, or `{ sealRefusal }`, a check of one record
 *  of this safe that answers a refusal or null. Links are read only when a key that is no member approved. */
export async function openSafe(network, g, safe) {
  let config;
  try {
    config = safeConfig(safe.config);
  } catch {
    return { refusal: refusal("SafeConfig", "The safe's configuration in this proof does not read.", "its treasury, label, K and members", "ask the payer for the safe's configuration") };
  }
  const members = config.signers;
  const k = config.threshold;
  const shape = shapeRefusal(members, k);
  if (shape) return { refusal: shape };
  const address = await safeAddress(config);
  if (address !== g) {
    return { refusal: refusal("SafeAddress", `This record names ${g.slice(0, 16)} in G, and the configuration in this proof hashes to ${address.slice(0, 16)}.`, "the configuration of the safe the record names", "ask the payer for that safe's configuration") };
  }

  let index = null;
  const memberFor = async (signer, at) => {
    if (members.includes(signer)) return signer;
    if (!index) {
      index = new DelegationIndex();
      for (const member of members) index.observeAuthority(member);
      for (const link of (safe.links ?? []).slice(0, MAX_VOTES)) {
        try {
          await index.observeRecord(link);
        } catch {
          // A link that does not read or does not verify names nobody, so it counts nothing.
        }
      }
    }
    return members.find((member) => index.authorized(member, signer, MEMBER_ROLE, 0, at).authorized) ?? null;
  };

  const sealRefusal = async (prefix, seal, approvalsText, at) => {
    if (seal !== (await safeSeal(members, k, approvalsText))) {
      return refusal("SafeSeal", "This record's S box is not this safe's seal over these approvals.", "S = sha256 of the approvals text, then sha256 of the safe's set line", "ask the payer for the approvals that ride with this record");
    }
    const parsed = parseApprovals(approvalsText);
    if (parsed.refused) return parsed.refused;
    const covered = networkCovered(network, enc.encode(prefix));
    const approved = new Set();
    for (const { signer, signature } of parsed.votes) {
      const member = await memberFor(signer, at);
      if (!member || approved.has(member)) continue;
      const good = await verifyEd25519(signer, covered, signature).catch(() => false);
      if (good) approved.add(member);
      if (approved.size >= k) return null;
    }
    return refusal(
      "SafeShort",
      `${approved.size} of the ${members.length} members approve, and the safe needs ${k}.`,
      `${k - approved.size} more approvals over the record's covered bytes, each by a member's FXN ID or a key it links in role ${MEMBER_ROLE}`,
      "ask the payer for the members' approvals, and for the links of any delegated key",
    );
  };
  return { sealRefusal };
}

/** The safe box on the wire: `D<hex dao>-T<hex treasury>-L<hex label>-K<threshold>-M<member.member>-E<delegate.delegate>`. */
export function renderSafeBox(c) {
  return `D${hexOfUtf8(c.daoId)}-T${hexOfUtf8(c.treasury)}-L${hexOfUtf8(c.label)}-K${c.threshold}-M${c.signers.join(".")}-E${(c.delegates ?? []).join(".")}`;
}

/** Read `renderSafeBox`. Null when it is not one. A wrong value still fails at the address check. */
export function readSafeBox(text) {
  // not a ledger box reader: the safe box (D, T, L, K, M, E), the safe address's own preimage, not a ledger entry.
  const b = String(text ?? "").split("-");
  if (b.length !== 6 || !["D", "T", "L", "K", "M", "E"].every((label, i) => b[i][0] === label)) return null;
  const keys = (box) => (box.length > 1 ? box.slice(1).split(".") : []);
  if (!/^[1-9][0-9]{0,3}$/.test(b[3].slice(1))) return null;
  try {
    return { daoId: utf8OfHex(b[0].slice(1)), treasury: utf8OfHex(b[1].slice(1)), label: utf8OfHex(b[2].slice(1)), threshold: Number(b[3].slice(1)), signers: keys(b[4]), delegates: keys(b[5]) };
  } catch {
    return null;
  }
}
