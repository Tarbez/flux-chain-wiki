// The ONE way a page sends a record to an object lane's keeper (`KOBJ_SEND`) and reads its receipt as Final or Pending.
// Layer: capability, the page half of `docs/design/FXN_KEEPERS.md` K6 and K28. Native Web Crypto only; no JSON on the wire.
// Every page copies this file byte for byte through its pin; do not write a second sender.
//
// Why it exists. On a keeper network the door refuses a name, sale, person, gov, bridge or claim record by name and says
// "send KOBJ_SEND TAB <lane> TAB <record> to the keeper the lane names" (`chain_server_admission_door.rs`
// `keeper_network_lane_refusal`, `chain_server_claim_lane.rs`). Before this file `dense-wire/web` held one sender per lane
// (the pool's and the voucher's) and none for the rest, so no page could write those lanes.
//
// What it does, in order:
//   1. asks each node `KOBJ_LANES` and keeps the nodes that hold the lane (kind and object id), with the naming that names its keeper;
//   2. checks the node's network through the signing guard, then sends `KOBJ_SEND<TAB><lane word><TAB><record>`;
//   3. a node that only reads the lane answers by name ("reads lane ... and does not keep it") and the next node is tried; any other
//      refusal ends the send and is returned as it came, failure, missing and remedy;
//   4. reads the entry the keeper ordered with `KOBJ_GET` and hands entry, path, receipt and naming to `checkObjectProof`
//      (`flx-finality-proof.mjs`), which decides. Nothing here calls a record final.
//
// The verdict's `kind`:
//   final     `checkObjectProof` answered `proven` (it answers pending NoAuthority when no authority was given): the receipt, entry, path and naming all verified against the directory this wallet holds
//   pending   the keeper took the record and the wallet cannot yet prove it (no receipt, an unfinished directory, above the keeper's cap)
//   refused   the keeper, or a check, refused it by name
//   error     a node answered something that is not this protocol
// A pool act is pending by design: the keeper receipts its batch later, and the reply carries no path.

import { checkCatchingUp, objectLaneName } from "./flx-finality-proof.mjs";
import { sendGuarded } from "./flx-signing-guard.mjs";

/** The lane words `KOBJ_SEND` takes: `ObjKind::word` for each `ObjKind::ALL` in `dense-wire/src/object_lane.rs`, then `count`. A drift test
 *  reads that file and fails when this list differs. */
export const OBJ_LANE_WORDS = Object.freeze(["xdomain", "claim", "name", "sale", "person", "rtshard", "route", "bridge", "credit", "pool", "gov", "vouch", "count"]);

/** `KOBJ_SEND<TAB><lane word><TAB><record>`, no line end. Refuses a word the node does not take, with nothing built. */
export function objSendLine(lane, record) {
  if (!OBJ_LANE_WORDS.includes(lane)) throw new Error(`no lane word ${JSON.stringify(lane)}. Missing: one of ${OBJ_LANE_WORDS.join(", ")}. To fix: name the lane the record belongs to`);
  if (typeof record !== "string" || record.length === 0 || /[\r\n]/.test(record)) throw new Error("the record is empty or holds a line end. Missing: one signed record on one line. To fix: send the record as the builder made it");
  return `KOBJ_SEND\t${lane}\t${record}`;
}

/** Read a `KOBJ_SEND` reply line.
 *    -> { kind: "ok", recordCid, batch, index, path, receipt }   `path` and `receipt` are "" while the keeper has not receipted the batch
 *    -> { kind: "refused", failure, missing, remedy }
 *    -> { kind: "error", raw } */
export function readObjSendReply(reply) {
  const parts = String(reply).replace(/[\r\n]+$/, "").split("\t");
  if (parts[0] === "KOBJ_SEND_OK" && /^[0-9a-f]{64}$/.test(parts[1] ?? "") && /^\d+$/.test(parts[2] ?? "") && /^\d+$/.test(parts[3] ?? "")) {
    return { kind: "ok", recordCid: parts[1], batch: Number(parts[2]), index: Number(parts[3]), path: parts[4] ?? "", receipt: parts[5] ?? "" };
  }
  if (parts[0] === "KOBJ_SEND_ERR") return { kind: "refused", failure: parts[1], missing: parts[2], remedy: parts[3] };
  return { kind: "error", raw: parts.join("\t") };
}

const KEEPS_NOT = /reads lane .* and does not keep it|holds no lane/;

/** The nodes that hold the lane `kind`/`id`: `[{ wire, row }]`, `row` being `{ kind, id, lane, next, naming }`. A node that does not answer
 *  `KOBJ_LANES` is left out and named in `silent`. -> `{ holders, silent }`. */
export async function laneHolders(wires, { kind, id }) {
  const holders = [];
  const silent = [];
  for (const wire of wires) {
    const reply = await wire.objLanes().catch((e) => ({ kind: "error", reason: e?.message }));
    if (reply.kind !== "lanes") {
      silent.push(wire);
      continue;
    }
    const row = reply.lanes.find((l) => l.kind === kind && l.id === id);
    if (row) holders.push({ wire, row });
  }
  return { holders, silent };
}

/** The lane's entry for the record a send placed, from the node that took it: `KOBJ_GET` from the record's batch, then entry `index`.
 *  A node that is behind answers none: the proof is pending, never refused. -> `{ entry, receipt } | null`. */
async function entryOf(wire, lane, placed) {
  const got = await wire.objBatches(lane, placed.batch).catch(() => null);
  if (got?.kind !== "batches") return null;
  const batch = got.batches.find((b) => b.receipt === placed.receipt);
  const entry = batch?.entries[placed.index];
  return entry ? { entry, receipt: batch.receipt } : null;
}

/**
 * Send one record to its lane's keeper and read the receipt.
 *   wires      the nodes this page may ask (WireClient-shaped: `send`, `objLanes`, `objBatches`)
 *   network    the network the record was built for; the signing guard refuses another node before anything leaves
 *   kind, id   the lane (`name` and `radio.fxn`, `gov` and `network`, `sale` and the safe)
 *   record     the signed record, as its builder made it
 *   word       the `KOBJ_SEND` lane word when it is not `kind`: a per-person count goes to the person's lane (`kind` person, `id` its FXN ID) as `count`
 *   wireRecord what follows the lane word on the line when it is not `record`: a count sends `<FXN ID> TAB <action> TAB <signed record>`, while the lane's entry covers the signed record
 *              alone, so `record` stays the one the proof is checked against (`flx-person-mark.mjs`)
 *   wallet     an `openKeeperWallet` result; its directory decides Final. Without one the answer is pending, by name
 *   authority  the key or keys that may name this lane, passed to `checkObjectProof`
 * Never throws for a node's answer; a guard refusal (`SigningGuardRefusal`) is the one throw, as for every send.
 * -> { kind: "final" | "pending" | "refused" | "error", ...detail } with `placed` ({ batch, index, recordCid }) once a keeper took it.
 */
export async function sendObjectRecord({ wires, network, kind, id, record, word = kind, wireRecord = record, wallet = null, authority = null }) {
  const lane = objectLaneName(kind, id);
  if (!lane) return { kind: "refused", failure: `${kind}/${id} names no lane`, missing: "a lane kind of lowercase letters and an object id of printable characters without a colon", remedy: "name the lane the record belongs to" };
  const line = objSendLine(word, wireRecord);
  const { holders, silent } = await laneHolders(wires, { kind, id });
  if (holders.length === 0) {
    return { kind: "refused", failure: `no node asked holds lane ${lane}${silent.length ? `, and ${silent.length} did not answer KOBJ_LANES` : ""}`, missing: "a node that holds the lane, as its keeper or as a reader", remedy: "ask the operator to name the lane with KOBJ_KEEP, or add a node that holds it" };
  }
  let last = null;
  for (const { wire, row } of holders) {
    const reply = readObjSendReply(await sendGuarded(wire, network, line, (l) => wire.send(l)));
    if (reply.kind === "error") {
      last = { kind: "error", raw: reply.raw };
      continue;
    }
    if (reply.kind === "refused") {
      last = { kind: "refused", failure: reply.failure, missing: reply.missing, remedy: reply.remedy };
      if (KEEPS_NOT.test(reply.failure ?? "")) continue;
      return last;
    }
    const placed = { batch: reply.batch, index: reply.index, recordCid: reply.recordCid };
    if (!reply.receipt) return { kind: "pending", code: "NoReceipt", failure: "The keeper took the record and has not receipted its batch.", missing: "the keeper's receipt for the batch", remedy: "ask the lane's keeper again with KOBJ_GET once its batch closes", placed, lane };
    const held = await entryOf(wire, lane, reply);
    const proof = { record, lane, entry: held?.entry, path: reply.path, receipt: reply.receipt, naming: row.naming };
    if (!wallet) return { kind: "pending", code: "NoWallet", failure: "This page holds no keeper wallet to check the receipt.", missing: "a wallet from openKeeperWallet", remedy: "open the keeper wallet and check the proof", placed, lane, proof };
    const verdict = await checkCatchingUp(wallet, () => wallet.checkObject(proof, { authority }), wires);
    return { ...verdict, kind: verdict.kind === "proven" ? "final" : verdict.kind === "refused" ? "refused" : "pending", verdict: verdict.kind, placed, lane, proof };
  }
  return last ?? { kind: "error", raw: "no node answered" };
}
