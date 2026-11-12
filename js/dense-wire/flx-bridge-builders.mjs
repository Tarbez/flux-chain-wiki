// Bridged-asset record builders -- JS port of dense-wire's `src/bridge.rs`.
//
// Four record kinds (flux-launchpad docs/BRIDGE.md, "The node primitive"):
//   KBASSET1  a bridged asset's declaration, authorized by the bridge DAO's quorum
//   KBMINT1   a quorum mint against ONE origin-chain deposit (once per deposit_ref, ever)
//   KBBURN1   the holder burns, naming the origin-chain destination; the record CID is the withdrawal id (a keeper network refuses it)
//   KBBURN2   KBBURN1 that also cites how many records of the holder's keeper list the holder had seen (final-audit-4 C3)
//   KBREL1    the quorum links a burn to the origin-chain transaction that paid it
//
// Every builder renders the exact `format!` layout of its Rust twin; the
// parity test (`web/test/bridge.test.mjs` against
// `bridge::parity::bridge_records_and_covered_bytes_are_pinned_for_js_parity`)
// pins the signed text byte for byte. Votes use the length-prefixed layout of
// every other dense-wire ceremony (`coveredBytes`, flx-dao-builders.mjs),
// each kind under its own domain tag.
//
// Signer shape (same as flx-dao-builders.mjs): `{ pubHex, signText(asciiText): Promise<hexSig> }`.
// Times are unix MILLISECONDS. Amounts are integers (number or bigint) in the
// asset's smallest DEFXN unit. Exports only; no top-level work.

import { hexOfUtf8 } from "./flx-dumb-parser.mjs";
import { hexOfUtf8C, payThroughKeeper } from "./flx-native-transfer.mjs";
import { coveredBytes } from "./flx-dao-builders.mjs";
import { MAX_AMOUNT, MAX_DECIMALS } from "./flx-amount.mjs";

export const BRIDGE_KIND_ASSET = "KBASSET1";
export const BRIDGE_KIND_MINT = "KBMINT1";
export const BRIDGE_KIND_BURN = "KBBURN1";
export const BRIDGE_KIND_BURN2 = "KBBURN2";
export const BRIDGE_KIND_RELEASE = "KBREL1";

export const BRIDGE_ASSET_VOTE_DOMAIN = "FLX-BRIDGE-ASSET-VOTE-V1\0";
export const BRIDGE_MINT_VOTE_DOMAIN = "FLX-BRIDGE-MINT-VOTE-V1\0";
export const BRIDGE_RELEASE_VOTE_DOMAIN = "FLX-BRIDGE-RELEASE-VOTE-V1\0";
/** Round 5 (2026-11-02): a currency change's vote domain, kind and the kernel chain it rides as a resolver record. */
export const BRIDGE_CURRENCY_VOTE_DOMAIN = "FLX-BRIDGE-CURRENCY-VOTE-V1\0";
export const BRIDGE_KIND_CURRENCY = "KBASSETCUR1";
export const BRIDGE_CURRENCY_CHAIN = "bridgeassets";

/** `MAX_ORIGIN_TEXT`: longest origin asset, vault, destination or txid, in bytes. */
export const MAX_ORIGIN_TEXT = 128;

const Y = "LEDGERENTRY";
const ID = /^[a-z0-9]{3,32}$/;
const KEY = /^[0-9a-f]{64}$/;
const MIN_MS = 100_000_000_000;

const bytesToHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const sha256Hex = async (bytes) => bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));

/** `is_origin_text`: 1..=max bytes of printable ASCII with no space, so a field can never carry a tab or newline into a reply row. */
export function isOriginText(value, max = MAX_ORIGIN_TEXT) {
  return typeof value === "string" && value.length > 0 && value.length <= max && /^[\x21-\x7e]+$/.test(value);
}

function units(amount, what) {
  const n = BigInt(amount);
  if (n <= 0n || n > MAX_AMOUNT) throw new Error(`${what}: amount must be positive and at most i128::MAX base units (the ledger's largest balance)`);
  return n;
}

function millis(at, what) {
  if (!Number.isInteger(at) || at < MIN_MS) throw new Error(`${what}: time must be unix MILLISECONDS`);
  return at;
}

function position(pos, prevCid, what) {
  if (!Number.isInteger(pos) || pos < 0) throw new Error(`${what}: pos must be the signer's chain length`);
  if (!KEY.test(prevCid)) throw new Error(`${what}: prevCid must be the previous record's CID (64 hex)`);
}

/** `DEPOSIT_REF_DOMAIN`: the tag a deposit's reference is hashed under, distinct from every vote domain. */
export const DEPOSIT_REF_DOMAIN = "FLX-BRIDGE-DEPOSIT-REF-V1\0";

/** `canonical_origin_text`: one spelling of an origin-chain hash or address. Hex text (with or without `0x`/`0X`) is its lowercase hex
 *  without the prefix; any other text (case-sensitive base58 or bech32) is itself. `0xAB..`, `ab..` and `0XAB..` are one transaction. */
export function canonicalOriginText(text) {
  const m = /^(?:0[xX])?([0-9a-fA-F]+)$/.exec(text);
  return m ? m[1].toLowerCase() : text;
}

/** `deposit_ref`: the hash of the DEPOSIT_REF_DOMAIN and, length-prefixed like every vote, the declared asset's assetId, originChain,
 *  canonical originAsset and canonical vault, then the canonical transaction id and the output index as 16 hex digits. One real deposit
 *  has one reference however its hash is typed, and a different asset, chain, origin asset or vault has a different one. `asset` is a
 *  BRIDGE_ASSETS row (`depositAssets`): the declaration, never what a person typed. `outputIndex` is a whole number (number or bigint
 *  below 2^64), never text: "0" and "00" are one index and the caller says which. The node recomputes it from the same transaction id and
 *  index and refuses a proposal whose reference differs (`mint_propose`). */
export async function bridgeDepositRef(asset, txid, outputIndex) {
  if (!isOriginText(txid)) throw new Error("bridgeDepositRef: the transaction id must be 1-128 printable ASCII characters with no space");
  if (!ID.test(asset?.assetId) || !ID.test(asset?.originChain) || !isOriginText(asset?.originAsset) || !isOriginText(asset?.vault)) {
    throw new Error("bridgeDepositRef: the asset must be a BRIDGE_ASSETS row with assetId, originChain, originAsset and vault");
  }
  if (!(typeof outputIndex === "number" || typeof outputIndex === "bigint") || !Number.isInteger(Number(outputIndex)) || BigInt(outputIndex) < 0n || BigInt(outputIndex) >= 2n ** 64n) {
    throw new Error("bridgeDepositRef: the output index must be a whole number, 0 or more, as a number or bigint");
  }
  const index = BigInt(outputIndex).toString(16).padStart(16, "0");
  return sha256Hex(coveredBytes(DEPOSIT_REF_DOMAIN, [asset.assetId, asset.originChain, canonicalOriginText(asset.originAsset), canonicalOriginText(asset.vault), canonicalOriginText(txid), index]));
}

/** The facts of a transaction a member read from the origin chain: `{ network, to, originAsset, amountUnits, tx, outputIndex }`, `originAsset`
 *  being `native` for the chain's coin or the token's contract address, `to` the address that received it, `network` the origin chain's name.
 *  Returns the problems with using it for a mint of `asset` (a BRIDGE_ASSETS row); an empty list means it is the declared asset, on the declared
 *  chain, paid to the declared vault. Why this exists (audit bridge-5): the member tool printed the transaction's asset and left the comparison
 *  to a person, so a worthless ERC-20 sent to the vault could be voted in as the native coin. Addresses compare in their canonical spelling. */
export function checkDepositAgainstAsset(asset, read) {
  const problems = [];
  if (read.network !== asset.originChain) problems.push(`it is on ${read.network}, the asset ${asset.assetId} is declared on ${asset.originChain}`);
  if (canonicalOriginText(read.originAsset) !== canonicalOriginText(asset.originAsset)) problems.push(`it paid ${read.originAsset}, the asset ${asset.assetId} is declared as ${asset.originAsset}`);
  if (canonicalOriginText(read.to) !== canonicalOriginText(asset.vault)) problems.push(`it paid ${read.to}, not the declared vault ${asset.vault}`);
  return problems;
}

/** `BridgeAssetSpec::check`. Throws a named error for anything the node refuses on shape. */
export function checkBridgeAssetSpec(spec) {
  const { assetId, symbol, decimals, originChain, originAsset, vault, maxPerTransfer, limit24h, currency } = spec;
  if (!ID.test(assetId) || assetId === "defxn") throw new Error("bridge asset: assetId must be 3-32 lowercase letters or digits, not the base chain's id");
  if (!/^[A-Za-z0-9]{1,16}$/.test(symbol)) throw new Error("bridge asset: symbol must be 1-16 ASCII letters or digits");
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) throw new Error("bridge asset: decimals must be 0-24, the origin coin's own");
  if (!ID.test(originChain)) throw new Error("bridge asset: originChain must be 3-32 lowercase letters or digits");
  if (!isOriginText(originAsset) || !isOriginText(vault)) throw new Error("bridge asset: originAsset and vault must be 1-128 printable ASCII characters with no space");
  const max = units(maxPerTransfer, "bridge asset maxPerTransfer");
  if (BigInt(limit24h) < max) throw new Error("bridge asset: limit24h must be at least maxPerTransfer");
  // Round 5 (money-sale-6): the currency the asset pays in; the sale binds every order's currency to it.
  if (!/^[A-Z]{3}$/.test(String(currency))) throw new Error("bridge asset: currency must be three capital letters (EUR, USD), the currency the asset pays in");
}

/** `bridge_asset_vote_covered_bytes`: (dao_id, asset_id, symbol, decimals, origin_chain, origin_asset, vault, max_per_transfer, limit_24h, currency, declared_at). */
export function bridgeAssetVoteCoveredBytes(daoId, spec, declaredAt) {
  return coveredBytes(BRIDGE_ASSET_VOTE_DOMAIN, [
    daoId, spec.assetId, spec.symbol, String(spec.decimals), spec.originChain, spec.originAsset, spec.vault,
    BigInt(spec.maxPerTransfer).toString(), BigInt(spec.limit24h).toString(), spec.currency, String(declaredAt),
  ]);
}

/** `bridge_currency_vote_covered_bytes`: (dao_id, asset_id, supersedes_cid, currency, effective_at, decided_at), seconds. */
export function bridgeCurrencyVoteCoveredBytes(daoId, assetId, supersedesCid, currency, effectiveAt, decidedAt) {
  return coveredBytes(BRIDGE_CURRENCY_VOTE_DOMAIN, [daoId, assetId, supersedesCid, currency, String(effectiveAt), String(decidedAt)]);
}

/** `bridge_mint_vote_covered_bytes`: (dao_id, asset_id, to, amount, deposit_ref) under FLX-BRIDGE-MINT-VOTE-V1. No time: the deposit is the mint's identity. */
export function bridgeMintVoteCoveredBytes(daoId, assetId, toKeyHex, amount, depositRef) {
  return coveredBytes(BRIDGE_MINT_VOTE_DOMAIN, [daoId, assetId, toKeyHex, BigInt(amount).toString(), depositRef]);
}

/** `bridge_mint_key`: the hash of what a mint's votes cover. Keys the ceremony and the ledger event. */
export async function bridgeMintKey(daoId, assetId, toKeyHex, amount, depositRef) {
  return sha256Hex(bridgeMintVoteCoveredBytes(daoId, assetId, toKeyHex, amount, depositRef));
}

/** `bridge_release_vote_covered_bytes`: (dao_id, asset_id, burn_cid, origin_txid). */
export function bridgeReleaseVoteCoveredBytes(daoId, assetId, burnCid, originTxid) {
  return coveredBytes(BRIDGE_RELEASE_VOTE_DOMAIN, [daoId, assetId, burnCid, originTxid]);
}

/** `render_vote_blob` (flx-cap-multisig): the votes a quorum record cites, sorted by signer. Publish it with `BLOB_PUT`
 *  for a declaration or a release (a mint's ceremony publishes its own). `votes` is `[{signer, signature}]`. */
export function renderVoteBlob(votes) {
  const sorted = [...votes].sort((a, b) => (a.signer < b.signer ? -1 : a.signer > b.signer ? 1 : 0));
  return `[${sorted.map((v) => `{"signer":"${v.signer}","signature":"${v.signature}"}`).join(",")}]`;
}

async function signed(signer, body) {
  return `${body}-S${await signer.signText(body)}`;
}

/** `build_bridge_asset`: a `KBASSET1`. `submitter` is anyone; the authority is the votes blob. */
export async function bridgeAsset(submitter, pos, prevCid, daoId, daoFoundCid, quorumBlobCid, spec, declaredAt) {
  checkBridgeAssetSpec(spec);
  position(pos, prevCid, "bridgeAsset");
  millis(declaredAt, "bridgeAsset");
  return signed(
    submitter,
    `G${submitter.pubHex}-Y${Y}-V1-M${declaredAt}-H${hexOfUtf8(submitter.pubHex)}-K${BRIDGE_KIND_ASSET}-W${hexOfUtf8(spec.assetId)}` +
      `-J${pos}-C${prevCid}-C${hexOfUtf8C(daoId)}-C${daoFoundCid}-C${quorumBlobCid}-C${hexOfUtf8C(spec.symbol)}` +
      `-C${hexOfUtf8C(String(spec.decimals))}-C${hexOfUtf8C(spec.originChain)}-C${hexOfUtf8C(spec.originAsset)}-C${hexOfUtf8C(spec.vault)}` +
      `-C${hexOfUtf8C(BigInt(spec.maxPerTransfer).toString())}-C${hexOfUtf8C(BigInt(spec.limit24h).toString())}-C${hexOfUtf8C(spec.currency)}`,
  );
}

/**
 * `build_bridge_currency`: a `KBASSETCUR1`, a resolver record on `bridgeassets` whose payload is the bridge grammar's
 * `asset <hex> TAB currency TAB supersedes <cid> TAB effective <secs> TAB dao <hex> TAB found <cid> TAB approvals <blob cid>`.
 * `submitter` is anyone; the authority is the approvals blob (the asset's DAO council, A10 counted). `decidedAt` and
 * `effectiveAt` are unix SECONDS; the node refuses an effective time sooner than the money notice or inside an open
 * sale window, by name.
 */
export async function bridgeCurrencyChange(submitter, pos, prevCid, assetId, currency, supersedesCid, effectiveAt, daoId, daoFoundCid, quorumBlobCid, decidedAt) {
  position(pos, prevCid, "bridgeCurrencyChange");
  if (!ID.test(assetId) || !ID.test(daoId)) throw new Error("bridge currency: assetId and daoId must be 3-32 lowercase letters or digits");
  if (!/^[A-Z]{3}$/.test(String(currency))) throw new Error("bridge currency: currency must be three capital letters");
  if (!/^[0-9a-f]{64}$/.test(supersedesCid) || !/^[0-9a-f]{64}$/.test(daoFoundCid) || !/^[0-9a-f]{64}$/.test(quorumBlobCid)) throw new Error("bridge currency: supersedesCid, daoFoundCid and quorumBlobCid must be CIDs");
  if (!Number.isInteger(effectiveAt) || effectiveAt < 0 || !Number.isInteger(decidedAt) || decidedAt < 0) throw new Error("bridge currency: effectiveAt and decidedAt are unix SECONDS");
  const payload = ["asset", hexOfUtf8(assetId), "currency", currency, "supersedes", supersedesCid, "effective", String(effectiveAt), "dao", hexOfUtf8(daoId), "found", daoFoundCid, "approvals", quorumBlobCid].join("\t");
  return signed(
    submitter,
    `G${submitter.pubHex}-Y${Y}-V1-M${decidedAt}-H${hexOfUtf8(submitter.pubHex)}-N${BRIDGE_CURRENCY_CHAIN}-K${BRIDGE_KIND_CURRENCY}-J${pos}-C${prevCid}-C${hexOfUtf8(payload)}`,
  );
}

/** `build_bridge_mint`: a `KBMINT1` minting `amount` of `assetId` to `toKeyHex` for one deposit. Submit with `BRIDGE_SUBMIT`. */
export async function bridgeMint(submitter, pos, prevCid, daoId, assetId, toKeyHex, amount, depositRef, mintedAt, daoFoundCid, quorumBlobCid) {
  if (!ID.test(assetId)) throw new Error("bridgeMint: assetId must be 3-32 lowercase letters or digits");
  if (!KEY.test(toKeyHex)) throw new Error("bridgeMint: toKeyHex must be a 64-hex public key");
  if (!KEY.test(depositRef)) throw new Error("bridgeMint: depositRef must be 64 hex (bridgeDepositRef)");
  const n = units(amount, "bridgeMint");
  position(pos, prevCid, "bridgeMint");
  millis(mintedAt, "bridgeMint");
  return signed(
    submitter,
    `G${submitter.pubHex}-Y${Y}-V1-M${mintedAt}-H${hexOfUtf8(submitter.pubHex)}-K${BRIDGE_KIND_MINT}-W${hexOfUtf8(toKeyHex)}` +
      `-J${pos}-C${prevCid}-C${hexOfUtf8C(assetId)}-C${hexOfUtf8C(daoId)}-C${daoFoundCid}-C${quorumBlobCid}-C${depositRef}-T${n}NATIVE`,
  );
}

/** `build_bridge_burn`: `holder` burns `amount` of `assetId`, owed on the origin chain to `destination`. The record CID is the withdrawal id. */
export async function bridgeBurn(holder, pos, prevCid, assetId, amount, destination, burnedAt) {
  if (!ID.test(assetId)) throw new Error("bridgeBurn: assetId must be 3-32 lowercase letters or digits");
  if (!isOriginText(destination)) throw new Error("bridgeBurn: destination must be 1-128 printable ASCII characters with no space");
  const n = units(amount, "bridgeBurn");
  position(pos, prevCid, "bridgeBurn");
  millis(burnedAt, "bridgeBurn");
  return signed(
    holder,
    `G${holder.pubHex}-Y${Y}-V1-M${burnedAt}-H${hexOfUtf8(holder.pubHex)}-K${BRIDGE_KIND_BURN}-W${hexOfUtf8(destination)}` +
      `-J${pos}-C${prevCid}-C${hexOfUtf8C(assetId)}-T${n}NATIVE`,
  );
}

/** The recipient a holder pays on its own list to burn units of `assetId` (`flx_cap_ledger::bridge_burn_sink`): `sha256("fxn-bridge-burn:<asset>")`, hex. */
export const bridgeBurnSink = (assetId) => sha256Hex(new TextEncoder().encode(`fxn-bridge-burn:${assetId}`));

/** Step one of a burn on a keeper network: pay `amount` base units of `assetId` to the burn sink from the holder's own keeper list (a plain `KNXFER2`,
 *  `payThroughKeeper`). Resolves to `{ kind: "ok", proof }`, the `{ record, path, receipt }` the burn cites, or the keeper's own refusal. A holder's value is spent
 *  on its list only, so a second spend of it is refused by the list's keeper (audit 6 D1, D5). */
export async function payBurnSink(wire, assetId, amount, listArgs) {
  const paid = await payThroughKeeper(wire, { ...listArgs, chainId: assetId, toKeyHex: await bridgeBurnSink(assetId), amount: BigInt(amount), memo: "bridge burn" });
  if (paid.kind !== "ok") return paid;
  return { kind: "ok", proof: { record: paid.proof.record, path: paid.proof.path, receipt: paid.proof.receipt }, balanceAfter: paid.balanceAfter };
}

/** `build_bridge_burn2`: a `KBBURN2`, the burn a keeper network takes. It burns exactly the payment to the asset's burn sink that `proof` (`{ record, path, receipt }`,
 *  from `payBurnSink`) proves, and every node proves that payment from these three texts alone. The proof box is the burn grammar's payload (`BURN2_GRAMMAR`:
 *  `record<TAB>path<TAB>receipt`, each as hex of UTF-8) as hex of UTF-8. */
export async function bridgeBurn2(holder, pos, prevCid, assetId, amount, destination, burnedAt, proof) {
  if (!ID.test(assetId)) throw new Error("bridgeBurn2: assetId must be 3-32 lowercase letters or digits");
  if (!isOriginText(destination)) throw new Error("bridgeBurn2: destination must be 1-128 printable ASCII characters with no space");
  if (!proof || !proof.record || !proof.path || !proof.receipt) throw new Error("bridgeBurn2: proof must be the record, path and receipt of your payment to the burn sink (payBurnSink)");
  const n = units(amount, "bridgeBurn2");
  position(pos, prevCid, "bridgeBurn2");
  millis(burnedAt, "bridgeBurn2");
  const payload = ["record", hexOfUtf8(proof.record), "path", hexOfUtf8(proof.path), "receipt", hexOfUtf8(proof.receipt)].join("\t");
  return signed(
    holder,
    `G${holder.pubHex}-Y${Y}-V1-M${burnedAt}-H${hexOfUtf8(holder.pubHex)}-K${BRIDGE_KIND_BURN2}-W${hexOfUtf8(destination)}` +
      `-J${pos}-C${prevCid}-C${hexOfUtf8C(assetId)}-C${hexOfUtf8(payload)}-T${n}NATIVE`,
  );
}

/** `build_bridge_release`: the quorum links `burnCid` to the origin-chain transaction `originTxid` that paid it. */
export async function bridgeRelease(submitter, pos, prevCid, daoId, assetId, burnCid, originTxid, releasedAt, daoFoundCid, quorumBlobCid) {
  if (!ID.test(assetId)) throw new Error("bridgeRelease: assetId must be 3-32 lowercase letters or digits");
  if (!KEY.test(burnCid)) throw new Error("bridgeRelease: burnCid must be a 64-hex CID");
  if (!isOriginText(originTxid)) throw new Error("bridgeRelease: originTxid must be 1-128 printable ASCII characters with no space");
  position(pos, prevCid, "bridgeRelease");
  millis(releasedAt, "bridgeRelease");
  return signed(
    submitter,
    `G${submitter.pubHex}-Y${Y}-V1-M${releasedAt}-H${hexOfUtf8(submitter.pubHex)}-K${BRIDGE_KIND_RELEASE}-W${hexOfUtf8(originTxid)}` +
      `-J${pos}-C${prevCid}-C${hexOfUtf8C(assetId)}-C${hexOfUtf8C(daoId)}-C${daoFoundCid}-C${quorumBlobCid}-C${burnCid}`,
  );
}

/** A record's CID: sha256 of its text, hex. For a burn, the withdrawal id. */
export async function recordCid(text) {
  return sha256Hex(new TextEncoder().encode(text));
}
