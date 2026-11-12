// The deposit flow, once (layer: capability; the account page and the sale page both call it, neither holds a copy).
//
// A deposit is: coin sent to the asset's vault on its origin chain, the depositor's own mint proposal to the node
// (BRIDGE_MINT_PROPOSE, which opens the member ceremony), the members' votes, and the KBMINT1 that credits the depositor's
// key. The sale is the same deposit run as an event: the buyer's order (KFXSALEBUY2) then spends the bridged balance
// (docs/fxn-vs-osf-2026-10-31/keeper-work/FACTS-2026-11-05.md, UPDATE 27). Everything here builds on flx-bridge-wire.mjs and
// flx-bridge-builders.mjs and holds no bridge rule of its own: the node judges, this module asks and words the answer.
//
// Each helper takes a `wire` with `send(frame) -> Promise<replyText>`. A refusal comes back as
// `{ kind: "refused", failure, missing, remedy }`, never a bare code. Amounts are BigInt. Exports only; no top-level work.

import { bridgeAssets, bridgeMintPropose, bridgeMintStatus } from "./flx-bridge-wire.mjs";
import { bridgeDepositRef } from "./flx-bridge-builders.mjs";
import { parseAmount, formatAmount } from "./flx-amount.mjs";

const KEY = /^[0-9a-f]{64}$/;
const TXID = /^(0[xX])?[0-9a-fA-F]{8,128}$/;

const refuse = (failure, missing, remedy) => ({ kind: "refused", failure, missing, remedy });

/** The assets a person can deposit into: each declared asset with the vault to send to and the chain it is sent on.
 *  `null` when the node's answer does not read, so a page says "unavailable" and never shows an empty list as "none". */
export async function depositAssets(wire) {
  return bridgeAssets(wire);
}

/** The words a page shows next to an asset: what to send, where, on which chain. */
export function depositInstruction(asset) {
  return `Send ${asset.symbol} on ${asset.originChain} to ${asset.vault}. Then paste the transaction hash here.`;
}

/** Open the mint ceremony for one deposit the person already sent. `amount` is typed in the coin's own units ("0.01").
 *  The node's members read the transaction themselves; nothing typed here is trusted, and a wrong amount only fails their count. */
export async function proposeDeposit(wire, { asset, to, amountText, txid, outputIndex = 0 }) {
  if (!asset) return refuse("no asset was chosen", "one of the assets the node declares", "choose an asset from the list");
  if (!KEY.test(String(to))) return refuse("the account key is not 64 hex", "the key the bridged coin is credited to", "sign in, then deposit");
  if (!TXID.test(String(txid).trim())) return refuse("the transaction hash does not read", "the hash of your deposit transaction", "copy it from your wallet or the chain's explorer");
  let amount;
  try {
    amount = parseAmount(String(amountText).trim(), asset.decimals);
  } catch (e) {
    return refuse(`the amount does not read: ${e.message}`, `an amount with at most ${asset.decimals} decimals`, "type the amount you sent, for example 0.01");
  }
  if (amount <= 0n) return refuse("the amount is 0", "an amount above 0", "type the amount you sent");
  const hash = String(txid).trim();
  let depositRef;
  try {
    depositRef = await bridgeDepositRef(asset, hash, outputIndex);
  } catch (e) {
    return refuse(e.message, "a transaction hash and an output index that is a whole number", "paste the hash again; use 0 for a transfer with one output");
  }
  const reply = await bridgeMintPropose(wire, { daoId: asset.daoId, assetId: asset.assetId, to, amount, depositRef, txid: hash, outputIndex });
  return reply.kind === "open" ? { ...reply, depositRef, amount } : reply;
}

/** Where a proposed deposit stands: votes counted, whether the quorum is reached, whether the coin is minted to the account. */
export async function depositStatus(wire, mintKey) {
  const s = await bridgeMintStatus(wire, mintKey);
  if (s.kind !== "status") return s;
  return { ...s, minted: s.mintedBy !== null, words: s.mintedBy !== null ? "Credited to your account." : s.finalized ? "The members voted. The mint is being filed." : `${s.votes.have} of ${s.votes.need} members have voted.` };
}

/** The bridged balance of `key`, in base units, or null when the node does not answer (absent is not 0). */
export async function bridgedBalance(wire, assetId, key) {
  const parts = String(await wire.send(`NATIVE_BALANCE\t${assetId}\t${key}`)).replace(/\n$/, "").split("\t");
  return parts[0] === "BALANCE" && /^\d+$/.test(parts[3] ?? "") ? BigInt(parts[3]) : null;
}

/** Can the buyer pay `cost` base units of `asset` from the bridged balance? One answer for the deposit screen and the sale page. */
export function canPayFromDeposit(balance, cost) {
  if (balance === null) return { ok: false, words: "The balance is unavailable. Nothing was assumed." };
  return balance >= cost ? { ok: true, words: "Your bridged balance covers this order." } : { ok: false, words: `Your bridged balance is short by ${cost - balance} base units. Deposit more first.` };
}

export { formatAmount };

// `KEEP_RECEIVED`: a key's unspent credits with their proofs. One definition, in its own file with no imports so a page can pin it alone.
export { parseKeyCredits, readKeyCredits } from "./flx-key-credits.mjs";

/** `KOBJ_CREDITS` reply -> `[{ record, receipt, amount, chain }]`. The 5th column (the chain box the credit is on) is new: a reply from a node
 *  without it gives `chain: null`, which means the base chain, so a mixed fleet is read the same by old and new nodes. Extra columns past the
 *  5th are ignored, so a later column cannot break this reader either. */
export function parseCreditsReply(reply) {
  return String(reply).split("\n").filter((l) => l.startsWith("KOBJ_CREDIT\t")).map((l) => {
    const c = l.split("\t");
    return { record: c[1], receipt: c[2], amount: BigInt(c[3]), chain: c[4] && c[4].length ? c[4] : null };
  });
}
