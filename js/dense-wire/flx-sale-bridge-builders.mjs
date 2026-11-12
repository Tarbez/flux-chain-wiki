// The bridged sale order, in JS (layer: capability client; the sale page and the account's deposit screen share it with
// flx-bridge-deposit.mjs, so there is one deposit path and the sale is that deposit run as an event).
//
// Port of dense-wire `fxn_sale::build_record` for `SaleAction::Buy2` (KFXSALEBUY2): the buyer signs one record on chain `fxnsale`
// whose payload is `safe <s> fxn <n> asset <hex> currency <ISO> pay <n>` as hex of UTF-8, and sends it with
// `KOBJ_SEND<TAB>sale<TAB><record>` to the sale lane's keeper (`chain_server_keeper_switch.rs`, `lane_send_sale`).
// The line comes from `objSendLine` of flx-obj-send.mjs (branch kv1-obj-send-web), the one sender for object lanes. A page that also wants
// Final passes `expect.record` to `sendObjectRecord` of that module (kind "sale", the safe as id) instead of `sendOrderWhenFunded`.
//
// Order of events matters: a bridged order is judged against the buyer's balance BEFORE its own stamp, so it is refused while the
// mint is still pending. `buildBridgedBuy` therefore returns the deposit's proposal as `lines` (send these now) and the signed order in
// `expect.orderLine` (send it once the balance covers it: `sendOrderWhenFunded`). Exports only; no top-level work.

import { hexOfUtf8 } from "./flx-dumb-parser.mjs";
import { sha256Hex } from "./flx-crypto.mjs";
import { payThroughKeeper } from "./flx-native-transfer.mjs";
import { formatAmount } from "./flx-amount.mjs";
import { proposeDeposit, bridgedBalance } from "./flx-bridge-deposit.mjs";
import { objSendLine } from "./flx-obj-send.mjs";
import { sendGuarded } from "./flx-signing-guard.mjs";

export const SALE_CHAIN = "fxnsale";
export const SALE_KIND_BUY2 = "KFXSALEBUY2";
const KEY = /^[0-9a-f]{64}$/;
const CURRENCY = /^[A-Z]{3}$/;
const refuse = (failure, missing, remedy) => ({ kind: "refused", failure, missing, remedy });
const count = (n) => typeof n === "bigint" ? n : BigInt(n);

/** The recipient a buyer pays on its own list to fund a sale order in `assetId` (`flx_cap_ledger::sale_escrow_sink`): `sha256("fxn-sale-escrow:<asset>")`, hex.
 *  A key derived from the asset, no one's, with no list. One list orders every spend of a buyer's value, so the order does not spend: it cites this payment. */
export const saleEscrowSink = (assetId) => sha256Hex(`fxn-sale-escrow:${assetId}`);

/** The payload text of a bridged order. Fixed pairs in the grammar's order (`BUY2_GRAMMAR`), tab separated, then one `proof` row of three hex-of-text boxes
 *  (the payment's record, its path, the keeper's receipt) on a keeper network. */
export function bridgedBuyPayload({ safe, fxn, asset, currency, pay, proof = null }) {
  const fixed = ["safe", safe, "fxn", count(fxn), "asset", hexOfUtf8(asset), "currency", currency, "pay", count(pay)];
  return (proof ? [...fixed, "proof", hexOfUtf8(proof.record), hexOfUtf8(proof.path), hexOfUtf8(proof.receipt)] : fixed).join("\t");
}

/** One signed `KFXSALEBUY2`. `signer` is `{ pubHex, signText(asciiText): Promise<hexSig> }`; `m` is whole unix SECONDS (a
 *  millisecond stamp is refused by the node); `pos` and `prevCid` are the buyer's own chain head; `proof` is `{ record, path, receipt }` of the buyer's
 *  payment to the sale's escrow sink on its keeper list (`payEscrowSink`), which a keeper network requires and every node proves alone (audit 6 D1, D5). */
export async function buildBridgedOrder({ signer, safe, fxn, assetId, currency, pay, pos, prevCid, m, proof }) {
  if (!KEY.test(safe)) throw new Error("buildBridgedOrder: safe must be the sale safe's 64-hex address");
  if (!CURRENCY.test(currency)) throw new Error("buildBridgedOrder: currency must be three capital letters");
  if (!Number.isInteger(m) || m >= 100_000_000_000) throw new Error("buildBridgedOrder: m must be unix SECONDS");
  if (!Number.isInteger(pos) || pos < 0 || !KEY.test(prevCid)) throw new Error("buildBridgedOrder: pos and prevCid must be the buyer's chain head");
  if (count(fxn) <= 0n || count(pay) <= 0n) throw new Error("buildBridgedOrder: fxn and pay must be above 0");
  if (!proof || !proof.record || !proof.path || !proof.receipt) throw new Error("buildBridgedOrder: proof must be the record, path and receipt of your payment to the sale's escrow sink (payEscrowSink)");
  const payload = bridgedBuyPayload({ safe, fxn, asset: assetId, currency, pay, proof });
  const body = `G${signer.pubHex}-YLEDGERENTRY-V1-M${m}-H${hexOfUtf8(signer.pubHex)}-N${SALE_CHAIN}-K${SALE_KIND_BUY2}-J${pos}-C${prevCid}-C${hexOfUtf8(payload)}`;
  return `${body}-S${await signer.signText(body)}`;
}

/** Step one of an order: pay `pay` base units of `assetId` to the sale's escrow sink from the buyer's own keeper list (a plain `KNXFER2`, `payThroughKeeper`).
 *  `listArgs` is `payThroughKeeper`'s (`signer`, `network`, `keeper`, `assignment`, `review`, `feeRule`...). Resolves to `{ kind: "ok", proof }` with the proof
 *  the order cites, or the keeper's own refusal. The list is the only place the buyer's value is spent, so a second spend of it is refused by its keeper. */
export async function payEscrowSink(wire, assetId, pay, listArgs) {
  const paid = await payThroughKeeper(wire, { ...listArgs, chainId: assetId, toKeyHex: await saleEscrowSink(assetId), amount: count(pay), memo: "sale escrow" });
  if (paid.kind !== "ok") return paid;
  return { kind: "ok", proof: { record: paid.proof.record, path: paid.proof.path, receipt: paid.proof.receipt }, balanceAfter: paid.balanceAfter };
}

/** The seam the launchpad's js/sale-bridge.mjs calls. `asset` is a row of `depositAssets`; `txid` the hash of the deposit the buyer sent;
 *  `quote` is `{ network, safe, fxn, currency, pay, pos, prevCid, m, depositAmountText? }` (`pay` in the asset's base units; the deposit amount
 *  defaults to it). Returns `{ lines, expect }`: `lines` are wire frames to send now (the mint proposal), `expect` says what to watch. The order itself is
 *  built later, by `sendOrderWhenFunded`, because it cites a payment the buyer can make only once the mint has credited its list (audit 6 D1, D5). */
export async function buildBridgedBuy({ signer, asset, txid, quote }) {
  const refusedLines = (r) => ({ lines: [], expect: { refused: r } });
  let frame = "";
  const proposal = await proposeDeposit(
    { send: async (f) => { frame = f; return `BM_OPEN\t${"0".repeat(64)}\t0/1`; } },
    { asset, to: signer.pubHex, amountText: quote.depositAmountText ?? formatAmount(count(quote.pay), asset.decimals), txid },
  );
  if (proposal.kind === "refused") return refusedLines(proposal);
  return { lines: [frame], expect: { quote, network: quote.network, depositRef: proposal.depositRef, assetId: asset.assetId, to: signer.pubHex, pay: count(quote.pay), balanceFrame: `NATIVE_BALANCE\t${asset.assetId}\t${signer.pubHex}` } };
}

/** Send the order once the buyer's bridged balance covers it, as two steps on the buyer's own list: pay the sale's escrow sink (`payEscrowSink`), then sign the
 *  order citing that payment and send it to the sale lane. Polls the balance `tries` times, `delayMs` apart; never pays early, because a payment the list cannot fund
 *  is refused. `listArgs` is `payThroughKeeper`'s; `signer` signs the order. Returns `{ sent: true, reply, proof }` or a refusal naming what is missing. */
export async function sendOrderWhenFunded(wire, expect, { signer, listArgs, tries = 30, delayMs = 2000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  if (!expect.network) return refuse("the order carries no network", "the network name the order was built for (quote.network)", "build the order with quote.network set, so the signing guard can check the node");
  if (!signer || !listArgs) return refuse("the order has no signer or no list to pay from", "the buyer's signer and the arguments of payThroughKeeper", "pass { signer, listArgs }");
  for (let i = 0; i < tries; i += 1) {
    const balance = await bridgedBalance(wire, expect.assetId, expect.to);
    if (balance !== null && balance >= expect.pay) {
      const paid = await payEscrowSink(wire, expect.assetId, expect.pay, { ...listArgs, signer, network: expect.network });
      if (paid.kind !== "ok") return paid;
      const q = expect.quote;
      const record = await buildBridgedOrder({ signer, safe: q.safe, fxn: q.fxn, assetId: expect.assetId, currency: q.currency, pay: q.pay, pos: q.pos, prevCid: q.prevCid, m: q.m, proof: paid.proof });
      return { sent: true, proof: paid.proof, record, reply: String(await sendGuarded(wire, expect.network, objSendLine("sale", record))) };
    }
    await sleep(delayMs);
  }
  return refuse("the deposit has not been credited to your account yet", `a bridged balance of at least ${expect.pay} base units of ${expect.assetId}`, "wait for the members' votes, then send the order again");
}
