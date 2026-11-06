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

/** The payload text of a bridged order. Fixed pairs in the grammar's order (`BUY2_GRAMMAR`), tab separated. */
export function bridgedBuyPayload({ safe, fxn, asset, currency, pay }) {
  return ["safe", safe, "fxn", count(fxn), "asset", hexOfUtf8(asset), "currency", currency, "pay", count(pay)].join("\t");
}

/** One signed `KFXSALEBUY2`. `signer` is `{ pubHex, signText(asciiText): Promise<hexSig> }`; `m` is whole unix SECONDS (a
 *  millisecond stamp is refused by the node); `pos` and `prevCid` are the buyer's own chain head. */
export async function buildBridgedOrder({ signer, safe, fxn, assetId, currency, pay, pos, prevCid, m }) {
  if (!KEY.test(safe)) throw new Error("buildBridgedOrder: safe must be the sale safe's 64-hex address");
  if (!CURRENCY.test(currency)) throw new Error("buildBridgedOrder: currency must be three capital letters");
  if (!Number.isInteger(m) || m >= 100_000_000_000) throw new Error("buildBridgedOrder: m must be unix SECONDS");
  if (!Number.isInteger(pos) || pos < 0 || !KEY.test(prevCid)) throw new Error("buildBridgedOrder: pos and prevCid must be the buyer's chain head");
  if (count(fxn) <= 0n || count(pay) <= 0n) throw new Error("buildBridgedOrder: fxn and pay must be above 0");
  const payload = bridgedBuyPayload({ safe, fxn, asset: assetId, currency, pay });
  const body = `G${signer.pubHex}-YLEDGERENTRY-V1-M${m}-H${hexOfUtf8(signer.pubHex)}-N${SALE_CHAIN}-K${SALE_KIND_BUY2}-J${pos}-C${prevCid}-C${hexOfUtf8(payload)}`;
  return `${body}-S${await signer.signText(body)}`;
}

/** The seam the launchpad's js/sale-bridge.mjs calls. `asset` is a row of `depositAssets`; `txid` the hash of the deposit the buyer sent;
 *  `quote` is `{ network, safe, fxn, currency, pay, pos, prevCid, m, depositAmountText? }` (`pay` in the asset's base units; the deposit amount
 *  defaults to it). Returns `{ lines, expect }`: `lines` are wire frames to send now (the mint proposal), `expect` says what to watch. */
export async function buildBridgedBuy({ signer, asset, txid, quote }) {
  const refusedLines = (r) => ({ lines: [], expect: { refused: r } });
  let frame = "";
  const proposal = await proposeDeposit(
    { send: async (f) => { frame = f; return `BM_OPEN\t${"0".repeat(64)}\t0/1`; } },
    { asset, to: signer.pubHex, amountText: quote.depositAmountText ?? formatAmount(count(quote.pay), asset.decimals), txid },
  );
  if (proposal.kind === "refused") return refusedLines(proposal);
  const record = await buildBridgedOrder({ signer, safe: quote.safe, fxn: quote.fxn, assetId: asset.assetId, currency: quote.currency, pay: quote.pay, pos: quote.pos, prevCid: quote.prevCid, m: quote.m });
  const orderLine = objSendLine("sale", record);
  return { lines: [frame], expect: { record, network: quote.network, depositRef: proposal.depositRef, assetId: asset.assetId, to: signer.pubHex, pay: count(quote.pay), orderLine, balanceFrame: `NATIVE_BALANCE\t${asset.assetId}\t${signer.pubHex}` } };
}

/** Send the signed order once the buyer's bridged balance covers it. Polls the balance `tries` times, `delayMs` apart; never sends early,
 *  because an order judged before its mint is refused. Returns `{ sent: true, reply }` or a refusal naming what is missing. */
export async function sendOrderWhenFunded(wire, expect, { tries = 30, delayMs = 2000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  if (!expect.network) return refuse("the order carries no network", "the network name the order was built for (quote.network)", "build the order with quote.network set, so the signing guard can check the node");
  for (let i = 0; i < tries; i += 1) {
    const balance = await bridgedBalance(wire, expect.assetId, expect.to);
    if (balance !== null && balance >= expect.pay) return { sent: true, reply: String(await sendGuarded(wire, expect.network, expect.orderLine)) };
    await sleep(delayMs);
  }
  return refuse("the deposit has not been credited to your account yet", `a bridged balance of at least ${expect.pay} base units of ${expect.assetId}`, "wait for the members' votes, then send the order again");
}
