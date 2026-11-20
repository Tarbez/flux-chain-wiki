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
//   above-cap   every check passed, and the amount is over c = B / D: final only once pinned (K17). It turns `proven` (with `pinned`)
//               when the proof carries `pins` (`flx-pin-proof.mjs`: K = 3 hold statements from the keeper's named pinners naming
//               this receipt) and this wallet holds the keeper's copy set (`learnCopySets`)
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
import * as pinnedTables from "./fxn-network-pins.mjs";
const { KEEPER_DIRECTORY_ROOTS } = pinnedTables; // KEEPER_COPY_SETS is read off the namespace: a page pinned before copy sets existed has no such export and must still load
import { checkPins, fetchPins } from "./flx-pin-proof.mjs";
import * as shadow from "./flx-v1-shadow.mjs";
// Migration step 3: this file's record readers, in shadow beside the generated V1 reader.
const OPEN_DOOR = new shadow.Door("flx-finality-proof open");
const VALUE_DOOR = new shadow.Door("flx-finality-proof readValueRecord");
import { recomputePage, walkOfPage, WalkError } from "./flx-swap-book-walk.mjs";
import { openSafe, readSafeBox, renderSafeBox } from "./flx-safe-seal.mjs";

/** The one catch-up step every send path shares (a payment, a lock, an object record, a swap's lock). `check` asks the wallet for a verdict. When the answer is
 *  `held` because the wallet's directory is behind the head the receipt cites, which is the usual first answer on a fresh page, the wallet folds what `wires`
 *  hold past its head once and `check` asks again. Written once so a swap's lock reads Final by the same steps a transfer's receipt does (kv1-swap-fast). */
export async function checkCatchingUp(wallet, check, wires = []) {
  let verdict = await check();
  if (verdict.kind === "held" && verdict.code === "DirectoryBehind" && wires.length) {
    const refreshed = await wallet.refresh(wires);
    verdict = await check();
    // Still behind because what the nodes served did not fold (a forged entry, a fork): the reason rides with the verdict, whose kind stays held.
    if (verdict.kind === "held" && verdict.code === "DirectoryBehind" && refreshed?.refusal) verdict = { ...verdict, directory: refreshed.refusal };
  }
  return verdict;
}

/** The check of one fill under a pool result (`docs/design/FXN_KEEPERS.md` K6.2, lane kv1-pool-proof). It is `proven` only when the
 *  keeper's signed `KKPRES1` settlement root covers the fill by the path, the result cites the lane receipt given, and that keeper
 *  stands on the directory by the same `directoryStanding` as every other proof. Never throws.
 *
 *  `proof` is `{ result, fill, path, receipt, naming, head, entries }`, the fields of a `KOBJ_FILL` reply (`flx-wire.mjs poolFill`):
 *    result   the pool keeper's KKPRES1 for the batch
 *    fill     the fill row line (`FXN-KPOOL-FILLROW-V1`)
 *    path     the Merkle path from the fill's leaf to the result's settlement root
 *    receipt  a lane KKRCPT1 that names the directory head the keeper stood on
 *    entry    the lane entry the result cites as its first C (the lane's head), and entryPath its path to that receipt's root
 *    naming   the lane's KKEEP1: it names the keeper and cites its bond */
export async function checkFillProof(wallet, proof, { authority = null } = {}) {
  if (!wallet?.lane) return notYet("pending", "NoRoot", "This wallet has no keeper directory root for this network.", "the root, built into the wallet at the genesis initiation", "update the wallet once this network has held its genesis");
  if (!proof?.result) return notYet("pending", "NoProof", "This wallet holds no proof for this fill.", "the pool's result, the fill's row, its path, the lane receipt and the lane's naming", "ask a node that keeps or pins the pool lane with KOBJ_FILL");
  const facts = { kindWord: "pool-fill" };
  if (!proof.fill || !proof.receipt) return notYet("pending", "NoReceipt", "No signed result covers this fill yet.", "the batch's result and the lane receipt it cites, with the fill's row", "wait for the batch's result, then ask with KOBJ_FILL", facts);

  let result, path, fill, receipt, naming, entry, entryPath;
  try {
    result = readPoolResult(proof.result);
  } catch (e) {
    return unreadable("pool result", e);
  }
  try {
    path = readPath(proof.path);
  } catch (e) {
    return unreadable("path", e);
  }
  try {
    fill = readFillRow(proof.fill);
  } catch (e) {
    return unreadable("fill row", e);
  }
  try {
    receipt = readObjectReceipt(proof.receipt);
  } catch (e) {
    return unreadable("lane receipt", e);
  }
  try {
    entry = readLaneEntry(proof.entry);
    entryPath = readPath(proof.entryPath);
  } catch (e) {
    return unreadable("lane entry", e);
  }
  Object.assign(facts, { keeper: result.keeper, poolId: result.poolId, batch: result.batch, commit: fill.commit, trader: fill.trader, side: fill.side, amountIn: fill.amountIn, amountOut: fill.amountOut });
  if (!receipt.directoryHead) return notYet("pending", "NoDirectoryHead", "The lane receipt this result cites names no keeper directory head, so no time or standing can be checked against the directory.", "a lane receipt that names the directory head its keeper held when it signed", "wait for the keeper's next receipt, or ask the keeper for a receipt that cites its directory head", facts);
  if (!proof.naming) return notYet("held", "NoNaming", "This wallet does not hold the record that names this pool lane's keeper.", `the lane KKEEP1 for pool ${result.poolId}`, "ask a node with KOBJ_LANES, which lists each lane's naming", facts);
  try {
    naming = readObjectKeep(proof.naming);
  } catch (e) {
    return unreadable("lane naming", e);
  }
  const wrongKeeper = (what) => ({ ...refused("WrongKeeper", `This result's keeper is not the keeper the pool lane names: ${what}.`, "a result from the keeper the lane's own KKEEP1 names", "keep the proof: it is evidence against that keeper"), ...facts });

  const stood = await directoryStanding(wallet, proof, receipt, facts, (lane) => {
    for (const [slot, held] of lane.bonds) {
      const [keeper, chain] = slot.split(":");
      if (keeper === receipt.keeper && held.bondRef === naming.bondRef && !lane.convicted.has(keeper)) return { bond: held, chain };
    }
    return { bond: null, chain: [...lane.left.keys()].find((k) => k.startsWith(`${receipt.keeper}:`))?.split(":")[1] };
  });
  if (stood.verdict) return stood.verdict;
  const bond = stood.bond;

  // The naming, the lane receipt, the result and the fill are one pool, one keeper and one batch.
  const lane = objectLaneName("pool", result.poolId);
  const laneId = lane ? await sha256Hex(lane) : null;
  if (!laneId) return { ...refused("NoLane", "This result names no pool lane.", "a pool id in 64 lowercase hex", "ask the keeper for the result again"), ...facts };
  if (naming.laneId !== laneId) return wrongKeeper("that KKEEP1 names another lane");
  if (receipt.laneId !== laneId) return { ...refused("WrongLane", "The lane receipt is for another lane than this result's pool.", `a receipt for lane ${lane}`, "ask a node that keeps the pool lane for the receipt the result cites"), ...facts };
  if (naming.keeper !== receipt.keeper || naming.keeper !== result.keeper) return wrongKeeper("the naming, the lane receipt and the result are not one keeper's");
  // The result cites the lane's head, the CID of its newest entry. That entry must lead by its path to this receipt's root, so the receipt
  // that names the directory head is the receipt of the batch the result stands on.
  if ((await sha256Hex(proof.entry)) !== result.prev || entry.laneId !== laneId) return { ...refused("WrongReceipt", "The result does not cite this lane entry.", `the lane entry with CID ${result.prev}`, "ask a node that holds the lane with KOBJ_GET for the entry the result cites"), ...facts };
  if ((await rootFromPath(await entryLeafHash(entry), entryPath)) !== receipt.root) return { ...refused("WrongReceipt", "The cited lane entry does not lead to this receipt's root.", "the entry's own Merkle path to the receipt's root", "ask a node that holds the lane with KOBJ_GET for the batch that holds the entry"), ...facts };
  if (authority) {
    const allowed = Array.isArray(authority) ? authority : [authority];
    if (!allowed.includes(naming.authority)) return wrongKeeper("the naming was signed by a key that may not name this lane");
  }

  // Hashes: the fill to its leaf, the leaf up its path, to the settlement root the keeper signed.
  const root = await rootFromPath(await fillLeafHash(fill), path);
  if (root !== result.root) return { ...refused("NotCovered", "The result's settlement root does not cover this fill.", "the fill's own Merkle path to the result's settlement root", "ask a node that keeps the pool lane for this fill's path; a fill the result leaves out was never settled"), ...facts };

  // Signatures: the naming's authority, the keeper over its lane receipt and over its result, each on this network.
  if (!(await verify(naming.authority, enc.encode(naming.prefix), naming.signature))) return wrongKeeper("the naming's signature does not verify");
  if (!(await verify(receipt.keeper, networkCovered(wallet.network, enc.encode(receipt.prefix)), receipt.signature))) {
    return { ...refused("BadReceipt", `The keeper's signature on the lane receipt does not verify on ${wallet.network}.`, `a receipt the keeper signed on ${wallet.network}`, "ask the keeper of this network for the receipt; a receipt from another network never verifies here"), ...facts };
  }
  if (!(await verify(result.keeper, networkCovered(wallet.network, enc.encode(result.prefix)), result.signature))) {
    return { ...refused("BadResult", `The keeper's signature on this result does not verify on ${wallet.network}.`, `a result the keeper signed on ${wallet.network}`, "ask the keeper of this network for the result; a result from another network never verifies here"), ...facts };
  }

  // What the fill moved, as the quote leg: the keeper's cap on instant finality counts it like any other amount (K20).
  const moved = fill.side === "B" ? fill.amountIn : fill.amountOut;
  const proved = { ...facts, resultCid: await sha256Hex(proof.result), receiptCid: await sha256Hex(proof.receipt), moved, bond: bond.amount, cap: bond.amount / INSTANT_DIVISOR, authority: naming.authority, notChecked: authority ? [] : ["who may name this lane"] };
  if (moved > proved.cap) return notYet("above-cap", "AboveCap", `This fill moves ${moved}, above this keeper's instant cap of ${proved.cap}.`, "the pin statements for the segment that carries this result", "wait for its batch to be pinned", proved);
  if (!authority) return notYet("pending", "NoAuthority", "The receipt, result and path verify, and nobody was named as the key that may name this lane.", "the key that may name this lane (the network's genesis key), passed as authority", "check the proof again with the lane's authority", proved);
  return { kind: "proven", final: true, ...proved };
}

/** `swap_book::set_root`: the Merkle root over a set of record CIDs, the CIDs sorted and unique. A leaf is the SHA-256 of the CID's text; a node is the same hash
 *  the lane receipts use (`NODE_DOMAIN`), and an unpaired node is carried up unchanged. `null` for an empty set. */
export async function bookSetRoot(cids) {
  let level = await Promise.all([...new Set(cids)].sort().map(async (cid) => hexToBytes(await sha256Hex(cid))));
  if (level.length === 0) return null;
  const domain = enc.encode(NODE_DOMAIN);
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? await sha256(concat([domain, level[i], level[i + 1]])) : level[i]);
    level = next;
  }
  return bytesToHex(level[0]);
}

// The label orders of grammars/swap-book.fxn: the V1 page and the V2 page (which adds the reserves before it), the V1 reveal and the V2 reveal (which adds the input lock), the seal.
const BOOK_PAGE_LABELS = { V1: ["G", "M", "J", "H", "P", "N", "C", "R", "K", "Q", "X", "L", "O", "B", "A", "F", "Z", "W", "S"], V2: ["G", "M", "J", "H", "P", "N", "C", "R", "K", "Q", "X", "L", "O", "B", "A", "F", "Z", "W", "OB", "OA", "OF", "OP", "OT", "OG", "S"] };
const BOOK_REVEAL_LABELS = { V1: ["G", "M", "J", "H", "P", "C", "D", "U", "Q", "Z", "S"], V2: ["G", "M", "J", "H", "P", "C", "D", "U", "Q", "Z", "LK", "LA", "S"] };
const BOOK_COMMIT_LABELS = { V1: ["G", "M", "J", "H", "T", "P", "N", "E", "I", "C", "W", "F", "S"], V2: ["G", "M", "J", "H", "T", "P", "N", "E", "I", "C", "W", "F", "LK", "LA", "S"] };
const BOOK_SEAL_LABELS = ["G", "M", "J", "H", "P", "N", "R", "K", "S"];

/** Read a swap-book record along its grammar's label order (`grammars/swap-book.fxn`). `shapes` is `{ V1: labels, V2: labels }`: the header's version picks the order. Throws a ShapeError the check answers as unreadable. */
function readBookBoxes(text, word, shapes) {
  // not a ledger box reader: grammars/swap-book.fxn, the swap book's own grammar, read by label order and held to the file by test/swap-book-wallet.test.mjs
  const parts = String(text).split("-");
  const labels = Object.hasOwn(shapes, parts[1]) ? shapes[parts[1]] : null;
  if (!labels || parts[0] !== `Y${word}` || parts.length !== labels.length + 2) throw bad(`it has ${parts.length} boxes or another header, not Y${word} ${Object.keys(shapes).join(" or ")}`);
  const boxes = {};
  labels.forEach((label, i) => {
    if (!parts[i + 2].startsWith(label)) throw bad(`box ${label} is out of order or missing`);
    boxes[label] = parts[i + 2].slice(label.length);
  });
  if (!/^[0-9]+$/.test(boxes.M) || !/^[0-9a-f]{64}$/.test(boxes.G) || !/^[0-9a-f]{128}$/.test(boxes.S)) throw bad("the signer, stamp or signature box breaks its payload rule");
  return { boxes, version: parts[1], prefix: text.slice(0, text.length - boxes.S.length - 2) };
}

/** The check of one swap on the book (`docs/design/SWAP-BOOK.md` section 4): what the wallet needs to read a page row as Final, with no keeper on the step.
 *  `proven` only when the closer's signature on the page verifies on this network, the page is the one the node's row names, the trader's commit and reveal are
 *  in the page's sets, the reveal set leads to the page's root, the row's amount out lies where the page's sums put it, and the closer stands bonded on the
 *  wallet's directory with the amount inside its instant cap (a tenth of its bond, as every instant-final amount). Over the cap it reads `above-cap`: Final once
 *  pinned. The page's one price from the pool's own maths is not recomputed here: a bonded node recomputes it (`take_page`), so it is listed in `notChecked`.
 *  Never throws.
 *
 *  `proof` is `{ page, commits, reveals, commit, reveal, row }`: the closer's page text, the commit and reveal texts it holds (`KBOOK_PAGE`), the trader's own
 *  commit and reveal, and the row (`KBOOK_ROW`: `{ page, pageCid, amountIn, amountOut }`). */
export async function checkBookFill(wallet, proof) {
  if (!wallet?.lane) return notYet("pending", "NoRoot", "This wallet has no keeper directory root for this network.", "the root, built into the wallet at the genesis initiation", "update the wallet once this network has held its genesis");
  if (!proof?.page || !proof.row) return notYet("pending", "NoProof", "This wallet holds no page for this swap.", "the closer's page, the sets it holds and the order's row (KBOOK_PAGE and KBOOK_ROW)", "ask a node that keeps the pool's book once the page has closed");
  const facts = { kindWord: "book-fill" };
  let page, commit, reveal;
  try {
    page = readBookBoxes(proof.page, "SWAPPAGE", BOOK_PAGE_LABELS);
  } catch (e) {
    return unreadable("page", e);
  }
  try {
    commit = readBookBoxes(proof.commit, "SWAPCOMMIT", BOOK_COMMIT_LABELS);
    reveal = readBookBoxes(proof.reveal, "SWAPREVEAL", BOOK_REVEAL_LABELS);
  } catch (e) {
    return unreadable("order", e);
  }
  const p = page.boxes;
  const pageCid = await sha256Hex(proof.page);
  const commitCid = await sha256Hex(proof.commit);
  const revealCid = await sha256Hex(proof.reveal);
  const side = reveal.boxes.D === "0" ? "B" : "S";
  Object.assign(facts, { closer: p.G, pool: p.P, page: Number(p.N), pageCid, commit: commitCid, trader: commit.boxes.G, side });
  // The page is the one the row names, for this order's pool.
  if (pageCid !== proof.row.pageCid || BigInt(p.N) !== BigInt(proof.row.page) || p.P !== commit.boxes.P) return { ...refused("WrongPage", "The page the node served is not the page its row names for this order.", `page ${proof.row.page} with CID ${proof.row.pageCid} for this order's pool`, "ask a node that keeps the pool's book for the page by number"), ...facts };
  if (!(await verify(p.G, networkCovered(wallet.network, enc.encode(page.prefix)), p.S))) return { ...refused("BadPage", `The closer's signature on this page does not verify on ${wallet.network}.`, `a page the closer signed on ${wallet.network}`, "keep the page: it is evidence against the closer"), ...facts };
  // This order is in the page.
  if (!(proof.commits ?? []).includes(proof.commit) || reveal.boxes.C !== commitCid) return { ...refused("NotInPage", "This order's commit is not among the commits the page holds.", "the page's commit set to hold this commit, and the reveal to open it", "ask another node for the page; a commit the page leaves out is not settled"), ...facts };
  const revealCids = await Promise.all((proof.reveals ?? []).map((t) => sha256Hex(t)));
  if (!revealCids.includes(revealCid)) return { ...refused("NotRevealed", "This order's reveal is not among the reveals the page holds.", "the page's reveal set to hold this reveal", "the order was not revealed in time and its deposit is forfeited; trade again"), ...facts };
  if ((await bookSetRoot(revealCids)) !== p.R) return { ...refused("BadSet", "The reveals the node served do not lead to the page's root.", "the reveals the closer's page names, in canonical order", "ask another node for the page's sets"), ...facts };
  // The seal the page cites: the closer's own record, over the commit set the page holds.
  if (proof.seal) {
    let seal;
    try {
      seal = readBookBoxes(proof.seal, "SWAPSEAL", { V1: BOOK_SEAL_LABELS });
    } catch (e) {
      return unreadable("seal", e);
    }
    const commitCids = await Promise.all(proof.commits.map((t) => sha256Hex(t)));
    if ((await sha256Hex(proof.seal)) !== p.C || seal.boxes.G !== p.G || !(await verify(seal.boxes.G, networkCovered(wallet.network, enc.encode(seal.prefix)), seal.boxes.S))) return { ...refused("BadSeal", "The seal the node served is not the closer's signed seal that this page cites.", "the seal whose CID the page names, signed by the page's closer", "ask another node that keeps the pool's book for the page's seal"), ...facts };
    if ((await bookSetRoot(commitCids)) !== seal.boxes.R || BigInt(seal.boxes.K) !== BigInt(commitCids.length)) return { ...refused("BadSet", "The commits the node served do not lead to the seal's root.", "the commits the closer's seal names, in canonical order", "ask another node for the page's sets"), ...facts };
  }
  // The row's amounts against the page's sums: out = floor(side out * in / side in) up to the floors the page keeps (one unit per filled order at most).
  const amountIn = BigInt(commit.boxes.I);
  const [sideIn, sideOut] = side === "B" ? [BigInt(p.Q), BigInt(p.X)] : [BigInt(p.L), BigInt(p.O)];
  if (BigInt(proof.row.amountIn) !== amountIn || sideIn === 0n) return { ...refused("BadRow", "The row's amount in is not the commit's, or the page filled nothing on this side.", "a row whose amount in is the commit's, on a side the page filled", "ask a node that keeps the pool's book for the row"), ...facts };
  const low = (sideOut * amountIn) / sideIn;
  const high = ((sideOut + BigInt(p.K)) * amountIn) / sideIn;
  const out = BigInt(proof.row.amountOut);
  if (out < low || out > high) return { ...refused("BadAmount", `The row pays ${out} for ${amountIn}, outside ${low} to ${high} that the page's sums give.`, "an amount out the page's one price produces", "keep the page and the row: they are evidence against the closer"), ...facts };
  // The page's own arithmetic, from the numbers it carries. A V2 page with no backrun winner is recomputed to the unit by the swap book's rule (`flx-swap-book-walk.mjs`, held to the
  // node by test/swap-book-vectors.txt): the sides cross at spot, the net residual walks the pool's segments from its exact price with its fee, shares are floors, an order under its
  // least out is refused and the page priced again. Rows and sums must equal the page's. A page with a winner (the backrun slot walks the pool twice, the second time from the price the first left)
  // and a V1 page cannot be recomputed this way: the first is bounded by reserves and spot and says so, the second says it carries no reserves.
  const notChecked = ["the keeper's copy of the page"];
  const noWinner = /^0{64}$/.test(p.Z);
  const walkState = page.version === "V2" ? walkOfPage(p) : null;
  if (page.version === "V2" && walkState && noWinner) {
    try {
      const bidToken = await sha256Hex("swapbook-backrun-bid");
      const reveals = new Map();
      for (const text of proof.reveals ?? []) { const r = readBookBoxes(text, "SWAPREVEAL", BOOK_REVEAL_LABELS).boxes; reveals.set(r.C, r); }
      const commits = await Promise.all((proof.commits ?? []).map(async (text) => ({ cid: await sha256Hex(text), c: readBookBoxes(text, "SWAPCOMMIT", BOOK_COMMIT_LABELS).boxes })));
      commits.sort((x, y) => (x.cid < y.cid ? -1 : x.cid > y.cid ? 1 : 0));
      const orders = commits.filter(({ c }) => c.T !== bidToken).map(({ cid, c }) => {
        const r = reveals.get(cid);
        return r ? { cid, side: r.D === "0" ? "buy" : "sell", amountIn: BigInt(c.I), minOut: BigInt(r.U), deposit: BigInt(c.F), revealed: true } : { cid, side: "buy", amountIn: BigInt(c.I), minOut: 0n, deposit: BigInt(c.F), revealed: false };
      });
      const { rows, totals } = recomputePage({ base: BigInt(p.OB), quote: BigInt(p.OA) }, walkState, orders);
      // A losing bid that never revealed forfeits its escrow with the rest.
      const lostBids = commits.filter(({ cid, c }) => c.T === bidToken && !reveals.has(cid)).reduce((sum, { c }) => sum + BigInt(c.F), 0n);
      const got = [totals.buyIn, totals.buyOut, totals.sellIn, totals.sellOut, totals.reserve, totals.quote, totals.forfeit + lostBids];
      const said = [p.Q, p.X, p.L, p.O, p.B, p.A, p.F].map(BigInt);
      const names = ["buy in", "buy out", "sell in", "sell out", "token reserve after", "quote reserve after", "forfeited deposits"];
      const off = got.findIndex((v, i) => v !== said[i]);
      if (off >= 0) return { ...refused("BadPrice", `The page says ${names[off]} is ${said[off]} and the rule, run on the page's own reserves and pool, gives ${got[off]}.`, "a page whose sums are what the one-price rule gives on its own record", "keep the page: it is evidence against the closer"), ...facts };
      const mine = orders.findIndex((o) => o.cid === commitCid);
      const row = rows[mine];
      if (!row || row.kind !== "F" || row.amountIn !== amountIn || row.amountOut !== out) return { ...refused("BadPrice", `The rule gives this order ${row ? (row.kind === "F" ? `${row.amountOut} out` : row.kind === "R" ? "a refusal" : "no reveal") : "no row"}, and the row pays ${out}.`, "a row that is what the one-price rule gives this order", "keep the page and the row: they are evidence against the closer"), ...facts };
    } catch (e) {
      if (!(e instanceof WalkError) && !(e instanceof ShapeError)) throw e;
      return { ...refused("BadPrice", `The page cannot be recomputed from its own record: ${e.failure ?? e.message}.`, "a page whose reserves, pool walk and orders give its sums", "keep the page: it is evidence against the closer"), ...facts };
    }
  } else if (page.version === "V2") {
    const [ob, oa, qIn, xOut, lIn, oOut, k] = [p.OB, p.OA, p.Q, p.X, p.L, p.O, p.K].map(BigInt);
    if (BigInt(p.B) !== ob + lIn - xOut || BigInt(p.A) !== oa + qIn - oOut) return { ...refused("BadReserves", "The reserves after this page are not the reserves before it moved by the page's inputs and outputs.", "reserves after = reserves before + what came in - what went out, on both sides", "keep the page: it is evidence against the closer"), ...facts };
    if (ob === 0n || oa === 0n) return { ...refused("BadReserves", "The page priced from a pool with none of one side.", "reserves on both sides before the page", "keep the page: it is evidence against the closer"), ...facts };
    const worth = (lIn * oa) / ob;
    const matched = qIn < worth ? qIn : worth;
    const matchedBase = (matched * ob) / oa;
    let buyHi = matchedBase, sellHi = matched;
    if (qIn > matched) buyHi = matchedBase + (ob * (qIn - matched)) / (oa + (qIn - matched)); else if (lIn > matchedBase) sellHi = matched + (oa * (lIn - matchedBase)) / (ob + (lIn - matchedBase));
    if (!(xOut <= buyHi && xOut + k >= matchedBase && oOut <= sellHi && oOut + k >= matched)) return { ...refused("BadPrice", "The page's outputs are not what its reserves before give at one price for each side.", `outputs of ${matchedBase} to ${buyHi} tokens and ${matched} to ${sellHi} quote from reserves ${ob} and ${oa}`, "keep the page: it is evidence against the closer"), ...facts };
    notChecked.unshift("the walk of a page with a backrun winner (it walks the pool twice)");
  } else notChecked.unshift("the page's one price (a V1 page carries no reserves before it)");
  // The closer's standing, by the directory this wallet folded.
  const lane = wallet.lane;
  const convictedAt = lane.convicted.get(p.G);
  if (convictedAt !== undefined) return { ...refused("KeeperConvicted", `The closer was convicted at directory position ${convictedAt}.`, "a page from a closer in good standing", "if you hold goods against this swap, claim through the closer's bond with this proof"), ...facts };
  const slot = [...lane.bonds].find(([key]) => key.startsWith(`${p.G}:`));
  if (!slot) return notYet("pending", "KeeperNotListed", "The key that signed this page is not a bonded keeper on the directory.", "a page from a keeper on the directory", "wait for the wallet's directory to catch up, or trade through a closer on the directory", facts);
  const bond = slot[1];
  const moved = side === "B" ? amountIn : out;
  const proved = { ...facts, pageCid, resultCid: pageCid, receiptCid: revealCid, amountIn, amountOut: out, moved, bond: bond.amount, cap: bond.amount / INSTANT_DIVISOR, notChecked };
  if (moved > proved.cap) return notYet("above-cap", "AboveCap", `This swap moves ${moved}, above this closer's instant cap of ${proved.cap}.`, "the pin statements for the segment that carries this page", "wait for the page to be pinned", proved);
  return { kind: "proven", final: true, ...proved };
}

/** The directory root every wallet ships per network, 64 lowercase hex: foundation node 0's key, made by the genesis
 *  ceremony (`keeper_genesis.rs`). It lives in `fxn-network-pins.mjs`, written by `scripts/pin-network.mjs` from the file
 *  the ceremony tool writes; a wallet takes it from there and from nowhere else, as it takes the network tag. A network
 *  absent from the table is not filed: no payment on it reads as a keeper's final. Filling it in retires `CONFIRMED`. */
export { KEEPER_DIRECTORY_ROOTS };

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
const VALUE_KINDS = Object.freeze(["KNXFER2", "KNLOCK1", "KSTAKE1", "KLOCK1", "KDOMBUY1", "KDOMRENT1", "KCRBUY1", "KSALE1", "KKHEAD1", "KKCLAIM1"]); // all ten of flx_cap_ledger ValueKind::ALL; the last two are K27.0 (an anchored head, and the claim of one leaf)
/** `list.rs MOST_CLAIM_W`: the longest hex a claim's W may hold. */
const MOST_CLAIM_W = 40_000;
/** `list.rs MOST_LOCK_W`: a lock's W, which a voucher lock adds its device key to (K27.3). */
const MOST_LOCK_W = 364;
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
  // `list.rs is_to`: W by kind. A payment names a key; a head names its tree root and leaf count (64 hex and 16 hex); a claim carries its
  // proof as hex (up to MOST_CLAIM_W); any other kind a key or a holder name in hex (2..256).
  const mostTo = kind === "KKCLAIM1" ? MOST_CLAIM_W : kind === "KNLOCK1" ? MOST_LOCK_W : 256;
  const okTo = kind === "KNXFER2" ? isHash(to) : kind === "KKHEAD1" ? /^[0-9a-f]{80}$/.test(to) : to.length >= 2 && to.length <= mostTo && to.length % 2 === 0 && /^[0-9a-f]+$/.test(to);
  if (!okTo) throw bad("W is not where T goes");
  const amount = amountOf(b[7], "T", "T");
  const fee = amountOf(b[8], "F", "F");
  const balanceAfter = amountOf(b[9], "B", "B");
  const position = positionOf(b[10]);
  const cs = cidsOf(b.slice(11), "the value record");
  if (cs.length < FIXED_C || (cs.length - FIXED_C) % 2 !== 0 || (cs.length - FIXED_C) / 2 > MAX_CREDITS) throw bad("its C boxes are not prev, chain, subject, keeper assignment and each credit's record and receipt");
  // The credits the record spends, each a record CID and the receipt that made it final (`CreditRef`): a balance read checks that a credit it counts is none of these.
  const credits = [];
  for (let i = FIXED_C; i < cs.length; i += 2) credits.push({ record: cs[i], receipt: cs[i + 1] });
  return { ...o, kind, to, amount, fee, balanceAfter, position, prev: cs[0], chain: cs[1], subject: cs[2], keeperRef: cs[3], credits };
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
  // A receipt from a keeper that cites no directory head has three C references. It is read, with an empty `directoryHead`, and
  // `checkProof` answers it pending by name: it is not an unreadable proof, it is a proof that cannot be final yet.
  if (cs.length !== 4 && cs.length !== 3) throw bad("a receipt has four C references: the previous receipt, the batch root, the head its open value counts from, and the directory head");
  return { ...o, keeper: o.key, openValue, position, prev: cs[0], root: cs[1], cited: cs[2], directoryHead: cs[3] ?? "" };
}

/** Read an object lane's KKRCPT1 without checking its signature: `flx_cap_keeper::read_object_receipt`. It sits on lane `kobj`, carries no `B`,
 *  and holds the lane id as its fourth C (prev, batch root, copy set, lane id, then the directory head when it cites one). A payment
 *  receipt fails on its lane box here, so a lane receipt never opens a payment either. Throws. */
export function readObjectReceipt(text) {
  const o = open(text, "KKRCPT1", "kobj");
  const b = o.boxes;
  const batch = positionOf(b[o.next]);
  const cs = cidsOf(b.slice(o.next + 1), "the object lane receipt");
  if (cs.length !== 4 && cs.length !== 5) throw bad("an object lane receipt has four C references (previous receipt, batch root, copy set, lane id) and a fifth, the directory head");
  return { ...o, keeper: o.key, batch, position: batch, prev: cs[0], root: cs[1], copySet: cs[2], laneId: cs[3], directoryHead: cs[4] ?? "" };
}

/** Read an object lane's naming KKEEP1 without checking its signature: `flx_cap_keeper::read_object_keep`. It names the keeper of one lane.
 *  Throws. */
export function readObjectKeep(text) {
  const o = open(text, "KKEEP1", "kobj");
  const b = o.boxes;
  const keeper = b[o.next]?.startsWith("W") ? b[o.next].slice(1) : "";
  if (!isHash(keeper)) throw bad("the lane KKEEP1's W is not the keeper's public key");
  const position = positionOf(b[o.next + 1]);
  const cs = cidsOf(b.slice(o.next + 2), "the lane KKEEP1");
  if (cs.length !== 3) throw bad("an object lane KKEEP1 has exactly three C references: the previous naming, the lane id and the keeper's bond");
  return { ...o, authority: o.key, keeper, position, prev: cs[0], laneId: cs[1], bondRef: cs[2] };
}

/** Read a keeper's `KKCOPYSET1` on its `krcpt` lane without checking its signature: `flx_cap_keeper::read_copy_set`. Its C boxes are the
 *  prior receipt, then one KKBOND1 and one KKCOPY1 consent per copy. Throws. */
export function readCopySet(text) {
  const o = open(text, "KKCOPYSET1", "krcpt");
  const position = positionOf(o.boxes[o.next]);
  const cs = cidsOf(o.boxes.slice(o.next + 1), "the KKCOPYSET1");
  if (cs.length < 3 || cs.length % 2 === 0) throw bad("a KKCOPYSET1's references are the prior receipt, then one bond and one consent per copy");
  const n = (cs.length - 1) / 2;
  return { ...o, keeper: o.key, position, prev: cs[0], bonds: cs.slice(1, 1 + n), consents: cs.slice(1 + n) };
}

/** Read a copy's `KKCOPY1` consent without checking its signature: `flx_cap_keeper::read_copy`. Throws. */
export function readCopyConsent(text) {
  const o = open(text, "KKCOPY1", null);
  const keeper = o.boxes[o.next]?.startsWith("W") ? o.boxes[o.next].slice(1) : "";
  if (!isHash(keeper)) throw bad("the KKCOPY1's W is not the keeper's public key");
  const position = positionOf(o.boxes[o.next + 1]);
  const cs = cidsOf(o.boxes.slice(o.next + 2), "the KKCOPY1");
  if (cs.length !== 3) throw bad("a KKCOPY1 has exactly three C references");
  return { ...o, copy: o.key, keeper, position, prev: cs[0], bondRef: cs[1], after: cs[2] };
}

const ENTRY_HEADER = "FXN-KOBJ-ENTRY-V1";
const ENTRY_DOMAIN = `${ENTRY_HEADER}\0`;
const U128_MAX = (1n << 128n) - 1n;

/** Read one lane entry line, in its one spelling: `flx_cap_keeper::ObjectEntry::parse`. Throws. */
export function readLaneEntry(text) {
  const f = String(text ?? "").split("\t");
  if (f.length !== 9 || f[0] !== ENTRY_HEADER) throw bad(`an entry is ${ENTRY_HEADER} and eight tab separated fields`);
  const [, laneId, pos, prior, own, word, act, amount, count] = f;
  if (![laneId, prior, own, act].every(isHash)) throw bad("an entry's lane id, prior, own and act are not 64 lowercase hex");
  if (!/^[a-z]{1,16}$/.test(word)) throw bad("an entry's act word is not 1 to 16 lowercase letters");
  if (![pos, amount, count].every((d) => canonicalDigits(d, 39))) throw bad("an entry's position, amount and count are not plain digits");
  const wide = (d) => {
    const v = BigInt(d);
    if (v > U128_MAX) throw bad("an entry's amount or count does not fit 128 bits");
    return v;
  };
  if (BigInt(pos) > U64_MAX) throw bad("an entry's position does not fit 64 bits");
  return { text, laneId, position: BigInt(pos), prior, own, word, act, amount: wide(amount), count: wide(count) };
}

/** `flx_cap_keeper::ObjectEntry::leaf`: every field at fixed width, the act word length-prefixed. */
export async function entryLeafHash(entry) {
  const word = enc.encode(entry.word);
  return sha256(concat([enc.encode(ENTRY_DOMAIN), hexToBytes(entry.laneId), beBytes(entry.position, 8), hexToBytes(entry.prior), hexToBytes(entry.own), Uint8Array.of(word.length), word, hexToBytes(entry.act), beBytes(entry.amount, 16), beBytes(entry.count, 16)]));
}

/** Read a pool keeper's result `KKPRES1` without checking its signature: `flx_cap_keeper::read_pool_result`. It sits on lane `kpool` and
 *  signs the reserves before a batch and the settlement root over its fills and forfeits. Throws. */
export function readPoolResult(text) {
  const o = open(text, "KKPRES1", "kpool");
  const b = o.boxes;
  const baseBefore = amountOf(b[o.next], "T", "T");
  const quoteBefore = amountOf(b[o.next + 1], "B", "B");
  const batch = positionOf(b[o.next + 2]);
  const cs = cidsOf(b.slice(o.next + 3), "the KKPRES1");
  if (cs.length !== 3) throw bad("a KKPRES1 has exactly three C references: the lane head it cites, the pool id and the settlement root");
  return { ...o, keeper: o.key, baseBefore, quoteBefore, batch, prev: cs[0], poolId: cs[1], root: cs[2] };
}

const FILL_ROW_HEADER = "FXN-KPOOL-FILLROW-V1";
const FILL_DOMAIN = "FXN-KPOOL-FILL-V1\0";

/** Read one fill row in its one spelling: `flx_cap_keeper::FillLeaf::parse`. Throws. */
export function readFillRow(text) {
  const f = String(text ?? "").split("\t");
  if (f.length !== 6 || f[0] !== FILL_ROW_HEADER) throw bad(`a fill row is ${FILL_ROW_HEADER} and five tab separated fields`);
  const [, commit, trader, side, amountIn, amountOut] = f;
  if (!isHash(commit) || !isHash(trader)) throw bad("a fill row's commit and trader are not 64 lowercase hex");
  if (side !== "B" && side !== "S") throw bad("a fill row's side is not B or S");
  if (![amountIn, amountOut].every((d) => canonicalDigits(d, 39)) || BigInt(amountIn) > U128_MAX || BigInt(amountOut) > U128_MAX) throw bad("a fill row's amounts are not plain digits that fit 128 bits");
  return { text, commit, trader, side, amountIn: BigInt(amountIn), amountOut: BigInt(amountOut) };
}

/** `flx_cap_keeper::FillLeaf::hash`: the domain, then commit, trader, the side byte and both amounts at 16 bytes. */
export async function fillLeafHash(fill) {
  return sha256(concat([enc.encode(FILL_DOMAIN), hexToBytes(fill.commit), hexToBytes(fill.trader), enc.encode(fill.side), beBytes(fill.amountIn, 16), beBytes(fill.amountOut, 16)]));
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

/** The directory half of every keeper check, shared by value records and object lane entries (`checkProof`, `checkObjectProof`):
 *  the entries that ride with the proof, the head the receipt cites, the keeper's conviction, its bond, and the receipt's time.
 *  `bondFor(lane)` names the bond this proof's keeper stands on: `{ bond, chain }`, `bond` null when it holds none. Answers
 *  `{ verdict }` when a check stopped the proof, or `{ bond, cited }` when the keeper stands. */
async function directoryStanding(wallet, proof, receipt, facts, bondFor) {
  const lane = wallet.lane;
  let head;
  const moved = await lane.ingest(proof.entries);
  if (moved) return { verdict: { ...moved, ...facts } };
  if (proof.head) {
    try {
      head = readDirectoryEntry(proof.head);
    } catch (e) {
      return { verdict: unreadable("directory head", e) };
    }
    const cid = await sha256Hex(proof.head);
    if (cid !== receipt.directoryHead) return { verdict: refused("WrongDirectoryHead", "The directory head in this proof is not the one the receipt cites.", `the head with CID ${receipt.directoryHead}`, "ask the keeper or a node for that head") };
    const why = await lane.writerRefusal(head);
    if (why) return { verdict: { ...why, ...facts } };
    if (lane.head && head.position <= lane.head.position) {
      const seen = lane.recent.get(head.position.toString());
      if ((seen && seen !== cid) || (head.position === lane.head.position && lane.head.cid !== cid)) return { verdict: directoryFork(head.position) };
    }
  }
  const cited = head ? { position: head.position, second: head.second } : lane.recent.get(receipt.directoryHead);
  if (!cited || !lane.head || cited.position > lane.head.position) {
    return { verdict: notYet("held", "DirectoryBehind", "This wallet's keeper directory is behind the head this receipt cites.", cited ? `the directory entries up to position ${cited.position}` : `the directory head with CID ${receipt.directoryHead}`, "connect to a node so the wallet can update its keeper directory", facts) };
  }

  // The keeper's standing, as the wallet's own fold says it. A conviction counts however old a head the receipt cites.
  const convictedAt = lane.convicted.get(receipt.keeper);
  if (convictedAt !== undefined) {
    return { verdict: { ...refused("KeeperConvicted", `This keeper was convicted at directory position ${convictedAt}.`, "a receipt from a keeper in good standing", "if you hold goods against this payment, claim through that keeper's bond with this proof"), ...facts } };
  }
  const { bond, chain } = bondFor(lane);
  if (!bond) {
    const leftAt = lane.left.get(`${receipt.keeper}:${chain}`);
    if (leftAt !== undefined) return { verdict: { ...refused("KeeperLeft", `This keeper left the directory at position ${leftAt}.`, "a receipt from a keeper whose bond is held", "ask the payer to pay through a bonded keeper"), ...facts } };
    return { verdict: notYet("pending", "KeeperNotListed", "The key that signed this receipt is not a bonded keeper on the directory.", "a receipt from a keeper on the directory", "ask the payer to file this payment with a keeper on the directory", facts) };
  }
  if (cited.position < bond.from) {
    return { verdict: { ...refused("DirectoryOld", `This receipt cites directory position ${cited.position}, older than this keeper's bond at position ${bond.from}.`, "a receipt citing a head at or past the keeper's bond", "ask the keeper for a receipt citing a current head"), ...facts } };
  }
  const receiptSecond = secondOf(Number(receipt.m));
  if (receiptSecond < cited.second || receiptSecond > cited.second + SEGMENT_TIME_SKEW_SECS + DIRECTORY_HEARTBEAT_SECS) {
    return { verdict: { ...refused("ReceiptTime", `This receipt is stamped ${receiptSecond}, outside what the directory head it cites allows.`, `a stamp from ${cited.second} to ${cited.second + SEGMENT_TIME_SKEW_SECS + DIRECTORY_HEARTBEAT_SECS}`, "keep this proof: it is evidence against the keeper"), ...facts } };
  }
  return { bond, cited };
}

const NO_RECEIPT_FAILURE = "No keeper on the directory has signed a receipt for this payment.";

/** The one check. `wallet` is `{ network, lane }`, from `openKeeperWallet`. `proof` is the `FPROOF` above. `payee`, when
 *  given, is the key this wallet expects to be paid. Cheapest check first, so a forged proof costs the least: shapes, the
 *  directory, the keeper's standing, the sender's naming of its keeper, hashes, and the two signatures last. */
export async function checkProof(wallet, proof, { payee = null } = {}) {
  if (!wallet?.lane) return notYet("pending", "NoRoot", "This wallet has no keeper directory root for this network.", "the root, built into the wallet at the genesis initiation", "update the wallet once this network has held its genesis");
  if (!proof?.record) return notYet("pending", "NoProof", "This wallet holds no proof for this payment.", "the record, its path, the keeper's receipt and the keeper's assignment", "ask the payer for the proof, or the keeper with KEEP_GET");

  let record;
  try {
    record = readValueRecord(proof.record);
  } catch (e) {
    return unreadable("record", e);
  }
  const facts = { amount: record.amount, fee: record.fee, balanceAfter: record.balanceAfter, to: record.to, payer: record.key, position: record.position, kindWord: record.kind };
  if (payee && record.to !== payee) return refused("WrongPayee", "This proof pays another key.", `a payment to ${payee}`, "ask the payer for the proof of the payment to you");
  if (!proof.receipt) return notYet("pending", "NoReceipt", NO_RECEIPT_FAILURE, "a receipt from the keeper this list names", "wait for the keeper's receipt, or file the signed record with that keeper", facts);

  let receipt, path, assignment;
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
  if (!receipt.directoryHead) return notYet("pending", "NoDirectoryHead", "This receipt cites no keeper directory head, so no time or standing can be checked against the directory.", "a receipt that names the directory head its keeper held when it signed", "wait for the keeper's next receipt, or ask the keeper for a receipt that cites its directory head", facts);

  // The directory and the keeper's standing: one check for a value record and an object lane entry alike.
  // A list on a launched chain stands on the bond its own KKEEP1 names: the keeper's bond is on the base chain and one bond backs all its lists (the keeper counts one open value for it).
  // The bond is found by the KKEEP1's bondRef AND this receipt's keeper, so a KKEEP1 that names another key's bond finds none and the proof stays unproven.
  let named = null;
  try { named = proof.assignment ? readAssignment(proof.assignment) : null; } catch { named = null; }
  const stood = await directoryStanding(wallet, proof, receipt, facts, (lane) => {
    const direct = lane.bondOf(receipt.keeper, record.chain);
    if (direct || !named) return { bond: direct, chain: record.chain };
    for (const [slot, held] of lane.bonds) {
      const [keeper, chain] = slot.split(":");
      if (keeper === receipt.keeper && held.bondRef === named.bondRef && !lane.convicted.has(keeper)) return { bond: held, chain };
    }
    return { bond: null, chain: record.chain };
  });
  if (stood.verdict) return stood.verdict;
  const bond = stood.bond;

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
  // One payment past the bond waits for its copies (`cover::open_value_refusal`): it is taken only when nothing else was open, so the receipt's open
  // value is this payment alone. Any other open value over the bond is refused, even when this payment is small: a small payment on top of an
  // open value past the bond would otherwise read `proven` while the keeper holds more unpinned value than its bond pays (bug found by the
  // candidate gate on b05c8ae6; the first form of this test, "the rest is within the bond", let it through).
  const alone = receipt.openValue > bond.amount && receipt.openValue === record.amount + record.fee; // the keeper counts amount + fee (`check::record_value`)
  if (receipt.openValue > bond.amount && !alone) return { ...refused("OpenOverBond", `This keeper states ${receipt.openValue} open against a bond of ${bond.amount}.`, "a receipt whose open value is at or under the keeper's bond", "wait until this keeper's open value falls, or ask the payer to use another keeper"), ...proved };
  if (record.amount > proved.cap) {
    // Above c a payment is final once K named pinners hold its batch (K17, K25): the same `checkPins` as `checkKeeperReceipt`.
    const pins = proof.pins ? await checkPins({ network: wallet.network, keeper: receipt.keeper, position: receipt.position, receipt: proof.receipt, pinners: wallet.pinnersOf(receipt.keeper), statements: proof.pins.statements }) : null;
    if (pins?.pinned) return { kind: "proven", final: true, pinned: pins.counted, ...proved };
    return notYet("above-cap", "AboveCap", `This payment is above this keeper's instant cap of ${proved.cap}.${pins ? ` ${pins.failure}` : ""}`, pins ? pins.missing : "the pin statements for the segment that carries this receipt", pins ? pins.remedy : "wait for its batch to be pinned", proved);
  }
  return { kind: "proven", final: true, ...proved };
}

/** The check of a list's head, for a balance read (owner law of 2026-11-07, "a record carries its result": a key's balance is the head of its own list,
 *  read at its address). The receipt leaf commits the head's `B`, so a head that passes is the list's balance after its newest record, as its bonded
 *  keeper signed it. Never throws. `proof` is the `FPROOF` of the head (a `KEEP_FETCH` reply plus the list's `KKEEP1` as `assignment`); `holder` and
 *  `chain` are the list asked about, so a proof of another key's list never answers for this one.
 *
 *  A value record goes through `checkProof`, the one check, so the head is held to every rule a payment is (the instant cap and its pins among them).
 *  A list whose head is its opening `KKEEP1` (position 0) has moved nothing yet: its receipt is the named keeper's, checked here on the same
 *  directory standing. A `KKEEP1` past position 0 names a new keeper and was receipted by the old one, and it is not read: it answers `held` by name.
 *  A proven verdict carries `balanceAfter`. */
export async function checkListHead(wallet, proof, { holder, chain }) {
  if (!wallet?.lane) return notYet("pending", "NoRoot", "This wallet has no keeper directory root for this network.", "the root, built into the wallet at the genesis initiation", "update the wallet once this network has held its genesis");
  if (!proof?.record) return notYet("pending", "NoProof", "This wallet holds no proof for this list's head.", "the head record, its path and its keeper's receipt", "ask the list's keeper with KEEP_FETCH");
  // A list record is a value record or a KKEEP1 (`ListRecord`), so a record that reads as neither is unreadable.
  let record = null;
  let opening = null;
  try {
    record = readValueRecord(proof.record);
  } catch (e) {
    try {
      opening = readAssignment(proof.record);
    } catch {
      return unreadable("head record", e);
    }
  }
  if (record) {
    if (record.key !== holder || record.chain !== chain) return refused("WrongList", "This head is the head of another list.", `the head of ${holder} on chain ${chain}`, "ask the list's keeper for this key's own head");
    return checkProof(wallet, proof);
  }

  let receipt, path;
  if (opening.key !== holder || opening.chain !== chain) return refused("WrongList", "This head is the head of another list.", `the head of ${holder} on chain ${chain}`, "ask the list's keeper for this key's own head");
  const facts = { amount: 0n, fee: 0n, balanceAfter: opening.balanceAfter, payer: opening.key, position: opening.position, kindWord: "KKEEP1" };
  if (opening.position !== 0n) return notYet("held", "KeeperMoveHead", "This list's newest record names a new keeper, and its receipt is the old keeper's.", "a value record on the list after the move", "read the balance again after the list's next record", facts);
  if (!proof.receipt) return notYet("pending", "NoReceipt", "No keeper on the directory has signed a receipt for this list's opening.", "a receipt from the keeper the opening names", "wait for the keeper's receipt", facts);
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
  if (!receipt.directoryHead) return notYet("pending", "NoDirectoryHead", "This receipt cites no keeper directory head, so no time or standing can be checked against the directory.", "a receipt that names the directory head its keeper held when it signed", "wait for the keeper's next receipt, or ask the keeper for a receipt that cites its directory head", facts);
  const stood = await directoryStanding(wallet, proof, receipt, facts, (lane) => {
    const direct = lane.bondOf(receipt.keeper, opening.chain);
    if (direct) return { bond: direct, chain: opening.chain };
    for (const [slot, held] of lane.bonds) {
      const [keeper, chainOf] = slot.split(":");
      if (keeper === receipt.keeper && held.bondRef === opening.bondRef && !lane.convicted.has(keeper)) return { bond: held, chain: chainOf };
    }
    return { bond: null, chain: opening.chain };
  });
  if (stood.verdict) return stood.verdict;
  const bond = stood.bond;
  if (opening.keeper !== receipt.keeper) return { ...refused("WrongKeeper", "This receipt's keeper is not the keeper the list's opening names.", "a receipt from the keeper the KKEEP1 names", "keep the proof: it is evidence against that keeper"), ...facts };
  const recordCid = await sha256Hex(proof.record);
  const root = await rootFromPath(await leafHash({ ...opening, amount: 0n }, recordCid), path);
  if (root !== receipt.root) return { ...refused("BadPath", "This record's path does not lead to the root of this receipt.", "the record's own Merkle path to the receipt's root", "ask the keeper for this record's path"), ...facts };
  if (!(await verify(opening.key, enc.encode(opening.prefix), opening.signature))) return { ...refused("BadSender", "The key's signature on its list's opening does not verify.", "a KKEEP1 signed by the key in its G box", "ask the keeper for the record as the key signed it"), ...facts };
  if (!(await verify(receipt.keeper, networkCovered(wallet.network, enc.encode(receipt.prefix)), receipt.signature))) {
    return { ...refused("BadReceipt", `The keeper's signature on this receipt does not verify on ${wallet.network}.`, `a receipt the keeper signed on ${wallet.network}`, "ask the keeper of this network for the receipt; a receipt from another network never verifies here"), ...facts };
  }
  const proved = { ...facts, recordCid, receiptCid: await sha256Hex(proof.receipt), lanePosition: receipt.position, bond: bond.amount, cap: bond.amount / INSTANT_DIVISOR, openValue: receipt.openValue };
  if (receipt.openValue > bond.amount) return { ...refused("OpenOverBond", `This keeper states ${receipt.openValue} open against a bond of ${bond.amount}.`, "a receipt whose open value is at or under the keeper's bond", "wait until this keeper's open value falls"), ...proved };
  return { kind: "proven", final: true, ...proved };
}

/** Attach to `proof` what `checkProof` needs to read its pins: the hold statements the keeper's node holds, asked of the node `wire` reaches
 *  (`flx-pin-proof.mjs fetchPins`, `KEEP_GET <keeper> holds`). A proof that cannot be read comes back as it was. Never throws. */
export async function withPins(wire, proof) {
  try {
    const receipt = readReceipt(proof.receipt);
    return { ...proof, pins: await fetchPins(wire, receipt.keeper) };
  } catch {
    return proof;
  }
}

/** The lane name a lane kind and object id make: `flx_cap_keeper::object_lane_name`. */
export function objectLaneName(kind, id) {
  const kindOk = /^[a-z]{1,64}$/.test(kind ?? "");
  const idOk = typeof id === "string" && id.length > 0 && id.length <= 64 && /^[\x21-\x7e]+$/.test(id) && !id.includes(":");
  return kindOk && idOk ? `obj:${kind}:${id}` : null;
}

/** The check of a receipt on an object lane (`docs/design/FXN_KEEPERS.md` K6, lane L8): the same standing, caps and signatures as
 *  `checkProof`, on the lane's entry in place of a value record. Never throws.
 *
 *  `proof` is `{ record, lane, entry, path, receipt, naming, head, entries }`:
 *    record   the signed record the sender filed, as the lane took it (for `gov`, `name`, `sale` the record itself)
 *    lane     the lane's name, `obj:<kind>:<id>`
 *    entry    the lane entry line the receipt's batch holds for it (`KOBJ_GET`, entry `index` of its batch)
 *    path     the Merkle path from the entry's leaf to the receipt's root (the `KOBJ_SEND_OK` path)
 *    receipt  the keeper's lane KKRCPT1
 *    naming   the lane's KKEEP1: it names the keeper, the lane id and the keeper's bond
 *  `authority`, when given, is the key (or keys) that may name this lane; without it the verdict says the naming's signer was not
 *  checked against anyone, in `notChecked`. */
export async function checkObjectProof(wallet, proof, { authority = null } = {}) {
  if (!wallet?.lane) return notYet("pending", "NoRoot", "This wallet has no keeper directory root for this network.", "the root, built into the wallet at the genesis initiation", "update the wallet once this network has held its genesis");
  if (!proof?.record) return notYet("pending", "NoProof", "This wallet holds no proof for this record.", "the record, its entry, its path, the keeper's receipt and the lane's naming", "send the record to the lane's keeper again, or ask it with KOBJ_GET");
  const facts = { lane: proof.lane, kindWord: "lane-entry" };
  if (!proof.receipt || !proof.entry) return notYet("pending", "NoReceipt", NO_RECEIPT_FAILURE, "a receipt from the keeper this lane names, and the entry it covers", "wait for the keeper's receipt, or ask the lane's keeper with KOBJ_GET", facts);

  let receipt, path, entry, naming;
  try {
    receipt = readObjectReceipt(proof.receipt);
  } catch (e) {
    return unreadable("receipt", e);
  }
  try {
    path = readPath(proof.path);
  } catch (e) {
    return unreadable("path", e);
  }
  try {
    entry = readLaneEntry(proof.entry);
  } catch (e) {
    return unreadable("lane entry", e);
  }
  facts.keeper = receipt.keeper;
  facts.laneId = receipt.laneId;
  if (!receipt.directoryHead) return notYet("pending", "NoDirectoryHead", "This receipt cites no keeper directory head, so no time or standing can be checked against the directory.", "a receipt that names the directory head its keeper held when it signed", "wait for the keeper's next receipt, or ask the keeper for a receipt that cites its directory head", facts);
  if (!proof.naming) return notYet("held", "NoNaming", "This wallet does not hold the record that names this lane's keeper.", `the lane KKEEP1 for lane id ${receipt.laneId}`, "ask a node with KOBJ_LANES, which lists each lane's naming", facts);
  try {
    naming = readObjectKeep(proof.naming);
  } catch (e) {
    return unreadable("lane naming", e);
  }
  const wrongKeeper = (what) => ({ ...refused("WrongKeeper", `This receipt's keeper is not the keeper the lane names: ${what}.`, "a receipt from the keeper the lane's own KKEEP1 names", "keep the proof: it is evidence against that keeper"), ...facts });

  const stood = await directoryStanding(wallet, proof, receipt, facts, (lane) => {
    // The naming cites the keeper's bond by CID, so the bond is the one it names, on whatever chain that bond stands.
    for (const [slot, held] of lane.bonds) {
      const [keeper, chain] = slot.split(":");
      if (keeper === receipt.keeper && held.bondRef === naming.bondRef && !lane.convicted.has(keeper)) return { bond: held, chain };
    }
    return { bond: null, chain: [...lane.left.keys()].find((k) => k.startsWith(`${receipt.keeper}:`))?.split(":")[1] };
  });
  if (stood.verdict) return stood.verdict;
  const bond = stood.bond;

  // The lane's naming, the receipt, the entry and the record are one lane and one act.
  const laneId = proof.lane ? await sha256Hex(proof.lane) : null;
  if (!laneId) return { ...refused("NoLane", "This proof names no lane.", "the lane's name, obj:<kind>:<id>", "send the lane with the proof"), ...facts };
  if (naming.laneId !== laneId) return wrongKeeper("that KKEEP1 names another lane");
  if (receipt.laneId !== laneId) return { ...refused("WrongLane", "This receipt is for another lane.", `a receipt for lane ${proof.lane}`, "ask the lane's keeper for the receipt of this record"), ...facts };
  if (entry.laneId !== laneId) return { ...refused("WrongLane", "This entry is on another lane.", `an entry on lane ${proof.lane}`, "ask the lane's keeper for this record's entry"), ...facts };
  if (naming.keeper !== receipt.keeper) return wrongKeeper("that KKEEP1 names another keeper");
  const recordCid = await sha256Hex(proof.record);
  if (entry.own !== recordCid && entry.act !== recordCid) return { ...refused("WrongRecord", "This entry covers another record.", `an entry whose own or act is ${recordCid}`, "ask the lane's keeper for the entry of this record"), ...facts };
  if (authority) {
    const allowed = Array.isArray(authority) ? authority : [authority];
    if (!allowed.includes(naming.authority)) return wrongKeeper("the naming was signed by a key that may not name this lane");
  }

  // Hashes: the entry to its leaf, the leaf up its path, to the root the keeper signed.
  const root = await rootFromPath(await entryLeafHash(entry), path);
  if (root !== receipt.root) return { ...refused("BadPath", "This entry's path does not lead to the root of this receipt.", "the entry's own Merkle path to the receipt's root", "ask the keeper for this entry's path"), ...facts };

  // Signatures: the naming's authority, and the keeper over its receipt on this network.
  if (!(await verify(naming.authority, enc.encode(naming.prefix), naming.signature))) return wrongKeeper("the naming's signature does not verify");
  if (!(await verify(receipt.keeper, networkCovered(wallet.network, enc.encode(receipt.prefix)), receipt.signature))) {
    return { ...refused("BadReceipt", `The keeper's signature on this receipt does not verify on ${wallet.network}.`, `a receipt the keeper signed on ${wallet.network}`, "ask the keeper of this network for the receipt; a receipt from another network never verifies here"), ...facts };
  }

  const proved = { ...facts, recordCid, receiptCid: await sha256Hex(proof.receipt), batch: receipt.batch, lanePosition: entry.position, word: entry.word, amount: entry.amount, count: entry.count, bond: bond.amount, cap: bond.amount / INSTANT_DIVISOR, authority: naming.authority, notChecked: authority ? [] : ["who may name this lane"] };
  if (entry.amount > proved.cap) return notYet("above-cap", "AboveCap", `This entry moves ${entry.amount}, above this keeper's instant cap of ${proved.cap}.`, "the pin statements for the segment that carries this receipt", "wait for its batch to be pinned", proved);
  // Audit 4 finding C4: a naming nobody compared to a named authority proves nothing about who may name this lane. It is pending, never proven.
  if (!authority) return notYet("pending", "NoAuthority", "The receipt, entry and path verify, and nobody was named as the key that may name this lane.", "the key that may name this lane (the network's genesis key), passed as authority", "check the proof again with the lane's authority", proved);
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
  const pinners = new Map();
  const wallet = {
    network,
    lane,
    /** The keys `keeper`'s newest held copy set names, or `[]` when this wallet holds none. */
    pinnersOf(keeper) {
      return pinners.get(keeper)?.keys ?? [];
    },
    /** Learn each keeper's pinners from signed records: `texts` are KKCOPYSET1 lines and the KKCOPY1 consents they cite (the genesis set
     *  file holds both). A set counts only when its keeper signed it on this network; a copy counts only when it signed its consent for
     *  that keeper and the set cites that consent's CID. A newer set replaces an older one. Returns how many keepers it learned. */
    async learnCopySets(texts) {
      const sets = [];
      const consents = new Map();
      for (const text of texts ?? []) {
        try {
          const set = readCopySet(text);
          if (await verify(set.keeper, networkCovered(network, enc.encode(set.prefix)), set.signature)) sets.push(set);
          continue;
        } catch {
          // not a copy set: it may be a consent
        }
        try {
          const consent = readCopyConsent(text);
          if (await verify(consent.copy, enc.encode(consent.prefix), consent.signature)) consents.set(await sha256Hex(text), consent);
        } catch {
          // neither: another record of the set file
        }
      }
      let learned = 0;
      for (const set of sets) {
        const keys = set.consents.map((cid) => consents.get(cid)).filter((c) => c && c.keeper === set.keeper).map((c) => c.copy);
        if (keys.length !== set.consents.length) continue; // a set whose consents the wallet does not hold names no pinner it can vouch for
        if ((pinners.get(set.keeper)?.position ?? -1n) < set.position) {
          pinners.set(set.keeper, { position: set.position, keys });
          learned += 1;
        }
      }
      return learned;
    },
    /** `checkObjectProof` on this wallet (an object lane's receipt), and keep any directory entries it folded. */
    async checkObject(proof, options) {
      const verdict = await checkObjectProof(wallet, proof, options);
      save();
      return verdict;
    },
    /** `checkFillProof` on this wallet (a fill under a pool result), and keep any directory entries it folded. */
    async checkFill(proof, options) {
      const verdict = await checkFillProof(wallet, proof, options);
      save();
      return verdict;
    },
    /** `checkBookFill` on this wallet (a swap on the book, read from the closer's page), and keep any directory entries it folded. */
    async checkBookFill(proof) {
      const verdict = await checkBookFill(wallet, proof);
      save();
      return verdict;
    },
    /** `checkProof` on this wallet, and keep any directory entries it folded. */
    async check(proof, options) {
      const verdict = await checkProof(wallet, proof, options);
      save();
      return verdict;
    },
    /** `checkListHead` on this wallet (a list's head for a balance read), and keep any directory entries it folded. */
    async checkHead(proof, list) {
      const verdict = await checkListHead(wallet, proof, list);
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
  // The pinned copy sets (pin-network.mjs wrote them from the genesis set) are the wallet's, from its own file and no node's word.
  const pinnedSets = pinnedTables.KEEPER_COPY_SETS ?? {};
  await wallet.learnCopySets(Object.hasOwn(pinnedSets, network) ? pinnedSets[network] : []);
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
