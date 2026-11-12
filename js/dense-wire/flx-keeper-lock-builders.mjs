// Layer: app (a client builder). The one builder for a lock made on a keeper list (K29, lane kv1-resolver-records).
// Why it exists: a registry bond (a resolver launch's C[6]), a chain launch's fee, a pool's funding lock and a bundle deploy
// all cite a KNLOCK1 on the sender's keeper list. Pool had the only builder, so every other caller would have written a
// second one. Pool now calls this one (`flx-pool-keeper-builders.mjs`). Mirrors `keeper_kind_books::lock_terms`/`lock_of`.
import { hexOfUtf8 } from "./flx-dumb-parser.mjs";
import { chainBoxOf, citedCredits } from "./flx-native-transfer.mjs";

export const UNIT_NATIVE = "NATIVE";
/** The purpose a registry bond carries (`native_locks::PURPOSE_REGISTRY_BOND`): a third-party resolver launch cites such a lock as C[6]. */
export const PURPOSE_REGISTRY_BOND = "registry-bond";

function refuse(failure, missing, remedy) {
  return Object.assign(new Error(`${failure}. Missing: ${missing}. To fix: ${remedy}`), { failure, missing, remedy });
}
const hex64 = (value, what) => {
  if (!/^[0-9a-f]{64}$/.test(String(value))) throw refuse(`${what} is not a 64-character lowercase hex CID`, what, "read it from the node");
  return value;
};

async function sha256OfText(text) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** `keeper_kind_books::lock_terms`: the `W` of a lock on a keeper list, hex of beneficiary, deadline and purpose. The door admits no other. */
export function lockW({ beneficiary, deadline, purpose }) {
  return hexOfUtf8(`${beneficiary}\t${deadline}\t${purpose}`);
}

/**
 * A KNLOCK1 on a keeper list: `G-YLEDGERENTRY-V1-M-H-KKNLOCK1-W<lockW>-T<amount>NATIVE-F<fee>NATIVE-B<balance after>NATIVE-J<pos>-C<prev>-C<chain box>-C<subject>-C<keeper ref>[-C<credit record>-C<credit receipt>]...-S`.
 * `list` is `{ pos, prev, keeperRef, balanceBefore }` from the sender's KEEP_HEAD on `chain`. `subject` is the 64-hex C[2] the lock's reader
 * wants (a pool lock: the sha256 of its terms line; a bond: any 64-hex memo, default the sha256 of the purpose). `now` is unix milliseconds.
 * `credits` are proofs `{ record, path, receipt }` of unspent credits paid to the signer on `chain` (`readKeyCredits`): the lock cites them after the keeper
 * ref and B counts them, as every value record does (`flx_cap_ledger::list::step_refusal`). A key paid only by credits locks through them: its list holds 0 until a record cites them.
 * -> `{ record, cid, balanceAfter }`. Send `record` with KEEP_SEND (the credits' proofs ride as `cited`); a launch cites `cid` as C[6] once the node folds it.
 */
export async function buildKeeperLockRecord({ signer, chain, beneficiary, deadline, purpose, amount, list, fee = 0n, subject, credits = [], now }) {
  if (!Number.isSafeInteger(Number(deadline)) || Number(deadline) * 1000 <= now) throw refuse(`the lock ends at ${deadline}, not after now`, "a deadline in seconds after the lock's own time", "set a later deadline");
  const cited = await citedCredits(signer, chainBoxOf(chain), credits);
  const available = cited.reduce((sum, c) => sum + c.amount, BigInt(list.balanceBefore));
  const balanceAfter = available - BigInt(amount) - BigInt(fee);
  if (balanceAfter < 0n) throw refuse(`the list holds ${available} with the credits it cites, and the lock costs ${BigInt(amount) + BigInt(fee)} with its fee`, `${-balanceAfter} more on this list`, "lock less, or fund the list first");
  hex64(list.keeperRef, "the list's keeper assignment CID");
  hex64(list.prev, "the list's head CID");
  const memo = subject ?? (await sha256OfText(purpose));
  hex64(memo, "the lock's subject");
  let body =
    `G${signer.pubHex}-YLEDGERENTRY-V1-M${now}-H${hexOfUtf8(signer.pubHex)}-KKNLOCK1-W${lockW({ beneficiary, deadline, purpose })}` +
    `-T${amount}${UNIT_NATIVE}-F${fee}${UNIT_NATIVE}-B${balanceAfter}${UNIT_NATIVE}-J${list.pos}-C${list.prev}-C${chainBoxOf(chain)}-C${memo}-C${list.keeperRef}`;
  for (const c of cited) body += `-C${c.cid}-C${c.receiptCid}`;
  const record = `${body}-S${await signer.signText(body)}`;
  return { record, cid: await sha256OfText(record), balanceAfter };
}

/** The registry bond a third-party resolver launch cites as C[6]: a lock of purpose registry-bond on the base chain, to any beneficiary key. */
export function buildRegistryBondLock({ signer, beneficiary, deadline, amount, list, fee = 0n, baseChain = "defxn", now }) {
  return buildKeeperLockRecord({ signer, chain: baseChain, beneficiary, deadline, purpose: PURPOSE_REGISTRY_BOND, amount, list, fee, now });
}
