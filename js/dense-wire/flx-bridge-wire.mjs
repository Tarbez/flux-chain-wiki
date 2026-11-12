// Bridged-asset wire helpers: the `BRIDGE_*` commands of dense-wire's
// `src/bridge_service.rs` (its module doc holds the grammar). Each helper
// takes a `wire` exposing `send(frame) -> Promise<replyText>` -- a
// `WireClient` (flx-wire.mjs) or any object with that one method, the same
// seam flx-native-transfer.mjs uses -- and each reply parser is exported on
// its own so a page or the member service can test against a fixture reply.
//
// A refusal always comes back as `{ kind: "refused", failure, missing, remedy }`.
// An asset this node does not know comes back as `null`, never as zeros.
// Amounts are BigInt. Exports only; no top-level work.

const lines = (reply) => String(reply).replace(/\n$/, "").split("\n");
const fraction = (s) => {
  const [have, need] = String(s).split("/").map(Number);
  return { have, need };
};

function refusal(parts) {
  return { kind: "refused", failure: parts[1] ?? "", missing: parts[2] ?? "", remedy: parts[3] ?? "" };
}

/** `BM_OPEN\t<mint_key>\t<have>/<need>` | `BM_ERR\t<failure>\t<missing>\t<remedy>`. */
export function parseMintProposeReply(reply) {
  const parts = lines(reply)[0].split("\t");
  if (parts[0] === "BM_OPEN") return { kind: "open", mintKey: parts[1], votes: fraction(parts[2]) };
  if (parts[0] === "BM_ERR") return refusal(parts);
  return { kind: "error", raw: String(reply) };
}

/** `BM_ACC\t<have>/<need>` | `BM_ACC_FIN\t<have>/<need>\t<quorum_blob_cid>` | `BM_REJ\t<failure>\t<missing>\t<remedy>`. */
export function parseMintSignReply(reply) {
  const parts = lines(reply)[0].split("\t");
  if (parts[0] === "BM_ACC_FIN") return { kind: "accepted", finalized: true, votes: fraction(parts[1]), quorumCid: parts[2] };
  if (parts[0] === "BM_ACC") return { kind: "accepted", finalized: false, votes: fraction(parts[1]) };
  if (parts[0] === "BM_REJ") return refusal(parts);
  return { kind: "error", raw: String(reply) };
}

/** `BM_STAT\t<mint_key>\t<dao_id>\t<asset_id>\t<to>\t<amount>\t<deposit_ref>\t<have>/<need>\t<0|1>\t<quorum_cid|->\t<minting mint_key|->`
 *  | `BM_UNKNOWN\t<mint_key>`. `mintedBy` is the mint key that consumed this deposit on the ledger (maybe another
 *  ceremony's), or null while the deposit is unminted. */
export function parseMintStatusReply(reply) {
  const p = lines(reply)[0].split("\t");
  if (p[0] === "BM_STAT") {
    return {
      kind: "status", mintKey: p[1], daoId: p[2], assetId: p[3], to: p[4], amount: BigInt(p[5]), depositRef: p[6],
      votes: fraction(p[7]), finalized: p[8] === "1", quorumCid: p[9] === "-" ? null : p[9], mintedBy: p[10] === "-" ? null : p[10],
    };
  }
  if (p[0] === "BM_UNKNOWN") return { kind: "unknown", mintKey: p[1] };
  return { kind: "error", raw: String(reply) };
}

/** `BRIDGE_ASSETS\t<n>`, n `ASSET` rows, `BRIDGE_ASSETS_END` -> `[{assetId, symbol, decimals, originChain, originAsset, vault,
 *  maxPerTransfer, limit24h, daoId, declaredAt, recordCid}]`, or null for an unreadable reply. */
export function parseAssetsReply(reply) {
  const ls = lines(reply);
  const head = ls[0].split("\t");
  if (head[0] !== "BRIDGE_ASSETS" || ls[ls.length - 1] !== "BRIDGE_ASSETS_END") return null;
  const rows = ls.slice(1, -1).filter((l) => l.startsWith("ASSET\t")).map((l) => {
    const c = l.split("\t");
    return {
      assetId: c[1], symbol: c[2], decimals: Number(c[3]), originChain: c[4], originAsset: c[5], vault: c[6],
      maxPerTransfer: BigInt(c[7]), limit24h: BigInt(c[8]), daoId: c[9], declaredAt: Number(c[10]), recordCid: c[11],
      // Round 5: the declared currency, the row's last column (absent on a node from before it).
      currency: c[12] ?? null,
    };
  });
  return rows.length === Number(head[1]) ? rows : null;
}

/** `BRIDGE_SUPPLY\t<asset>\t<minted>\t<burned>\t<circulating>` -> BigInts | `BRIDGE_UNKNOWN\t<asset>` -> null. */
export function parseSupplyReply(reply) {
  const p = lines(reply)[0].split("\t");
  if (p[0] !== "BRIDGE_SUPPLY") return null;
  return { assetId: p[1], minted: BigInt(p[2]), burned: BigInt(p[3]), circulating: BigInt(p[4]) };
}

/** `BRIDGE_BURNS\t<asset>\t<total>\t<n>`, n `BURN\t<seq>\t<burn_cid>\t<at_ms>\t<from>\t<amount>\t<destination>`,
 *  `BRIDGE_BURNS_END` -> `{ total, burns }` in ledger order | `BRIDGE_UNKNOWN` -> null. `seq` resumes paging; `burnCid`
 *  (the withdrawal id) is what to dedupe on, because a late burn with an earlier time shifts the seq of those after it. */
export function parseBurnsReply(reply) {
  const ls = lines(reply);
  const head = ls[0].split("\t");
  if (head[0] === "BRIDGE_ERR") return refusal(head);
  if (head[0] !== "BRIDGE_BURNS" || ls[ls.length - 1] !== "BRIDGE_BURNS_END") return null;
  const burns = ls.slice(1, -1).filter((l) => l.startsWith("BURN\t")).map((l) => {
    const c = l.split("\t");
    return { seq: Number(c[1]), burnCid: c[2], at: Number(c[3]), from: c[4], amount: BigInt(c[5]), destination: c[6] };
  });
  return burns.length === Number(head[3]) ? { assetId: head[1], total: Number(head[2]), burns } : null;
}

/** `BRIDGE_RELEASES\t<asset>\t<n>`, n `RELEASE\t<release_cid>\t<burn_cid>\t<origin_txid>\t<released_at_ms>`,
 *  `BRIDGE_RELEASES_END` -> `[{releaseCid, burnCid, originTxid, releasedAt}]` | `BRIDGE_UNKNOWN` -> null. */
export function parseReleasesReply(reply) {
  const ls = lines(reply);
  const head = ls[0].split("\t");
  if (head[0] !== "BRIDGE_RELEASES" || ls[ls.length - 1] !== "BRIDGE_RELEASES_END") return null;
  const rows = ls.slice(1, -1).filter((l) => l.startsWith("RELEASE\t")).map((l) => {
    const c = l.split("\t");
    return { releaseCid: c[1], burnCid: c[2], originTxid: c[3], releasedAt: Number(c[4]) };
  });
  return rows.length === Number(head[2]) ? rows : null;
}

/** `BRIDGE_OK\t<kind>\t<cid>` | `BRIDGE_ERR\t<failure>\t<missing>\t<remedy>`. */
export function parseSubmitReply(reply) {
  const p = lines(reply)[0].split("\t");
  // Round 13 (ranked risk 7): a taken reply is never final (`flx-reply-ok.mjs`); CONFIRMED says when it is.
  if (p[0] === "BRIDGE_OK") return { kind: "ok", recordKind: p[1], cid: p[2], final: false };
  if (p[0] === "BRIDGE_ERR") return refusal(p);
  return { kind: "error", raw: String(reply) };
}

/** `BRIDGE_MINT_PROPOSE`: open the quorum ceremony for one deposit's mint. Each member then signs `bridgeMintVoteCoveredBytes`. `txid` and
 *  `outputIndex` are what `depositRef` was derived from (`bridgeDepositRef`): the node derives it again and refuses one that differs. */
export async function bridgeMintPropose(wire, { daoId, assetId, to, amount, depositRef, txid, outputIndex }) {
  return parseMintProposeReply(await wire.send(`BRIDGE_MINT_PROPOSE\t${daoId}\t${assetId}\t${to}\t${BigInt(amount)}\t${depositRef}\t${txid}\t${BigInt(outputIndex)}`));
}

/** `BRIDGE_MINT_SIGN`: one member's vote. The vote that reaches quorum returns the votes blob CID to cite in `KBMINT1`. */
export async function bridgeMintSign(wire, mintKey, signerHex, signatureHex) {
  return parseMintSignReply(await wire.send(`BRIDGE_MINT_SIGN\t${mintKey}\t${signerHex}\t${signatureHex}`));
}

export async function bridgeMintStatus(wire, mintKey) {
  return parseMintStatusReply(await wire.send(`BRIDGE_MINT_STATUS\t${mintKey}`));
}

export async function bridgeAssets(wire) {
  return parseAssetsReply(await wire.send("BRIDGE_ASSETS\t"));
}

export async function bridgeSupply(wire, assetId) {
  return parseSupplyReply(await wire.send(`BRIDGE_SUPPLY\t${assetId}`));
}

/** One page of applied burns after `afterSeq` (0 for the first page), at most `limit` (node cap 200). */
export async function bridgeBurns(wire, assetId, afterSeq = 0, limit = 200) {
  return parseBurnsReply(await wire.send(`BRIDGE_BURNS\t${assetId}\t${afterSeq}\t${limit}`));
}

export async function bridgeReleases(wire, assetId) {
  return parseReleasesReply(await wire.send(`BRIDGE_RELEASES\t${assetId}`));
}

/** `BRIDGE_SUBMIT`: the named path for any of the four records. Refuses before the record takes a chain position
 *  ("this deposit already minted", a burn of more than is held, a quorum not reached) and reports the ledger's own
 *  outcome after; the bare payload tags only say whether the record was admitted. */
export async function bridgeSubmit(wire, text) {
  return parseSubmitReply(await wire.send(`BRIDGE_SUBMIT\t${text}`));
}

/** `BLOB_PUT` a one-line blob (a votes blob from `renderVoteBlob`) -> its CID, or a refusal. */
export async function blobPut(wire, text) {
  const p = lines(await wire.send(`BLOB_PUT\t${text}`))[0].split("\t");
  if (p[0] === "BLOB_OK") return { kind: "ok", cid: p[1] };
  return { kind: "refused", failure: p.slice(1).join("\t"), missing: "a blob this node accepts", remedy: "retry; a blob over the size cap is refused" };
}
