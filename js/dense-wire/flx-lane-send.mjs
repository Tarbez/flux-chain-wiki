// The ONE choice a page makes between the old door and an object lane's keeper, and the ONE reading of what came back.
// Layer: capability, the page half of `docs/design/FXN_KEEPERS.md` K28.2. Native Web Crypto only; no JSON on the wire.
// Every page copies this file byte for byte through its pin; do not write a second chooser.
//
// Why it exists. `flx-obj-send.mjs` sends one record to a lane's keeper. A page that writes gov, sale, person, name, bridge or claim
// records has to decide, per network, whether to use it, and then show Final only on proof. Before this file each page made that
// choice itself (the domains page did, in its own words), and the DAO page read a `reply.proof` that `submitAtPosition` never returns.
//
// The rule, in the order a network is founded:
//   1. The node refuses a lane record at the old door only once it runs as a keeper network, and a node runs as one only after it
//      restarts on the genesis set (`chain_server.rs`, `keeper_network.store(true)`). Filing `keepernodes` does not flip it.
//   2. So release 1, the network id and `keepernodes` (all filed before any keeper set exists) are old-door records by rule. A page
//      that files them passes `door: "old"`; the node accepts them, and no keeper exists yet to send them to.
//   3. Every other lane record goes to the lane once this wallet ships a directory root for the network (`KEEPER_DIRECTORY_ROOTS`,
//      filled by the genesis initiation). A network with no root filed keeps the old door, as it always did.
//
// What a send gives back, in the shape `submitAtPosition` gives so a caller's `reply.kind !== "ok"` check still works:
//   { kind: "ok", cid, via: "door", finality: "accepted" }                  the old door took it; the node said only that
//   { kind: "ok", cid, via: "lane", finality: "final", proof, record }      `checkObjectProof` answered proven
//   { kind: "ok", cid, via: "lane", finality: "pending", pendingBecause }   the keeper took it and this wallet cannot prove it yet
//   { kind: "err", code, reason }                                           a refusal, failure, missing and remedy in `reason`
// `finality` is "final" only when the proof checked here says so. Nothing else in this file calls anything final.

import { keeperRootOf, openKeeperWallet } from "./flx-finality-proof.mjs";
import { sendObjectRecord } from "./flx-obj-send.mjs";
import { holdSigned, submitAtPosition } from "./flx-signing-guard.mjs";

/** The governance lane: `lane_name(ObjKind::Gov, GOV_LANE_ID)` in `chain_server_gov_lane.rs`. It carries `daogov`, `netparams` and
 *  `billing` records except a `KMETERKEEP1` payout. A drift test reads that file and fails when this id differs. */
export const GOV_LANE = Object.freeze({ kind: "gov", id: "network" });

/** True when `network` has a keeper directory root filed in this wallet, so its lane records go to their keepers. */
export function usesLanes(network, root = keeperRootOf(network)) {
  return typeof root === "string" && root.length > 0;
}

const wallets = new Map();
/** This page's keeper wallet for `network`, opened once and kept for the page's life. `storage` keeps the folded directory between
 *  loads (a page passes localStorage; none keeps it in memory). */
export function keeperWalletOf(network, { storage = null, root = keeperRootOf(network) } = {}) {
  const key = `${network}:${root}`;
  if (!wallets.has(key)) wallets.set(key, openKeeperWallet({ network, storage, root }));
  return wallets.get(key);
}

const said = (r) => [r.failure, r.missing && `Missing: ${r.missing}`, r.remedy && `To fix: ${r.remedy}`].filter(Boolean).join(". ");

/**
 * Send one signed record the way its network needs.
 *   wires      the nodes this page may ask; the first is the one it signed against
 *   network    the network the record was built for
 *   lane       { kind, id } of the lane the record belongs to (`GOV_LANE`)
 *   pubHex, at, kind, text   as `submitAtPosition` takes them (the key, { pos, prevCid }, the wire kind, the signed record)
 *   door       "old" sends at the old door whatever the network (release 1, the network id, keepernodes: see the rule above)
 *   authority  the key that may name the lane, passed to the proof check. Left out, it is the network's pinned directory root, which is
 *              the genesis key's node (audit 4 finding C4): a page never asks a node who may name the lane.
 *   storage    where the wallet keeps its folded directory
 * Throws only what the guards throw (`SigningGuardRefusal`).
 */
export async function sendRecord({ wires, network, lane, pubHex, at, kind, text, door = "lane", authority = null, storage = null, root = keeperRootOf(network), parse, deps = {} }) {
  const submit = deps.submit ?? submitAtPosition;
  const sendObject = deps.sendObject ?? sendObjectRecord;
  if (door === "old" || !usesLanes(network, root)) {
    const reply = await submit(wires[0], { pubHex, at, kind, text, network, parse });
    return reply?.kind === "ok" ? { ...reply, via: "door", finality: "accepted" } : reply;
  }
  // The bytes are held before they leave, as the old door does: a refused or lost send cannot lead to a second record at one position.
  holdSigned({ network, pubHex, pos: at.pos, text });
  const wallet = await keeperWalletOf(network, { storage, root });
  const out = await sendObject({ wires, network, kind: lane.kind, id: lane.id, record: text, wallet, authority: authority ?? root });
  // A refusal after the keeper placed the record is the wallet's check refusing the PROOF (the naming's signer, the receipt), not the keeper refusing the record: the record is in the
  // lane and the key's place is spent. It is reported as pending with the check's words, and never as a refused record, so no page offers to release a position that was filled.
  if (out.kind === "refused" && out.placed) return { kind: "ok", cid: out.placed.recordCid, via: "lane", record: text, proof: out.proof ?? null, finality: "pending", pendingBecause: { code: out.code ?? "ProofRefused", failure: out.failure, missing: out.missing, remedy: out.remedy } };
  // The keeper refused it by name, so it took nothing, and the bytes stay held at this position (a hold is lifted only by `releaseUnlanded`, which the page offers after this reply).
  // `refusedText` is what the page hands that function.
  if (out.kind === "refused") return { kind: "err", code: "LaneRefused", reason: said(out) || "the keeper refused the record", refusedText: text, failure: out.failure, missing: out.missing, remedy: out.remedy };
  if (out.kind === "error") return { kind: "err", code: "LaneUnread", reason: `A node answered something this page does not read: ${out.raw}. Missing: a node that answers KOBJ_SEND. To fix: ask another node` };
  const base = { kind: "ok", cid: out.placed?.recordCid, via: "lane", record: text, proof: out.proof ?? null };
  if (out.kind === "final") return { ...base, finality: "final" };
  return { ...base, finality: "pending", pendingBecause: { code: out.code, failure: out.failure, missing: out.missing, remedy: out.remedy } };
}

/** The word a page shows for a send: "Final" only on proof, "Pending" when a keeper took it, "Accepted" for the old door's reply. */
export function finalityWord(reply) {
  if (reply?.finality === "final") return "Final";
  if (reply?.finality === "pending") return "Pending";
  return "Accepted";
}
