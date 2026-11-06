/* =====================================================================
   DENSE-WIRE WALLET (defxn.com/account, Wallet tab)
   ---------------------------------------------------------------------
   Rebuilt 2026-10-16: the mechanism this used to call -- a real
   balance read (FXN_BALANCE) and a real five-leg transfer (VALUE_SUBMIT,
   the Intent/Offer/Agreement/Successor/Fulfillment custody chain) -- no
   longer exists on the server. Both were deleted during dense-wire's own
   "replace store.rs" migration (2026-10-15); this module was never
   updated to match, so the whole Wallet tab silently broke (confirmed
   live: "Unexpected balance reply: ERR grammar unknown payload tag").

   "Treat FXN like any other chain's native token" (the real replacement,
   same migration): FXN is now a sovereign chain's own `Payload::
   NativeMint`/`NativeTransfer` balance, exactly like every other
   launchpad token's native supply. The balance read is `NATIVE_BALANCE`;
   a send is ONE sender-signed `Payload::NativeTransfer` record
   (`NATIVE_SEND`), never six records split across two holders.

   THE OLD TWO-PARTY PROBLEM IS GONE
   ----------------------------------
   The previous version of this file spent ~250 lines on a "transfer
   slip" protocol (SLIP_HEADER/SLIP_LABELS/parseSlip/renderSlip/
   inspectSlip/advance/LEGS) because the old grammar needed two
   different holders to each sign two different legs, passed back and
   forth out of band. `NativeTransfer` needs none of that: the sender's
   own signature is the whole authorization (`G` is the account debited
   -- see `chain_server.rs`'s own doc comment on `NATIVE_SEND`), and the
   recipient does nothing at all. There is no slip to pass, so there is
   no slip code here anymore.

   Nothing here re-implements dense-wire. Records are built by the
   vendored builders in js/dense-wire/ (verbatim copies of
   defxn-defi-rs/dense-wire/web/ -- re-copy from there, never edit them
   here), sent by its WireClient, and signed by the v9 Auth Kit identity
   through flx-identity-bridge.mjs's authKitSigner(who). This file only
   sequences them, plus the full-review-before-signing wrapper every
   signing surface on this site uses. */
import { WireClient } from "../dense-wire/flx-wire.mjs";
import { authKitSigner, base64ToHex } from "../dense-wire/flx-identity-bridge.mjs";
import { BASE_CHAIN_ID } from "../dense-wire/flx-dao-builders.mjs";
import * as nativeTransfer from "../dense-wire/flx-native-transfer.mjs";
import { nativeBalance, nativeHistory, buildNativeTransfer, parseNativeSendReply } from "../dense-wire/flx-native-transfer.mjs";
import { sha256Hex } from "../dense-wire/flx-crypto.mjs";
import { parseDecimalsReply, pow10 } from "../dense-wire/flx-amount.mjs";
import { chainPosition, submitAtPosition, nodeNetwork, withKeyLock } from "../dense-wire/flx-signing-guard.mjs";
// Round 14 (wallet-final): the one rule for what a payment's state is called. This page never decides "final" itself.
import * as paymentStatus from "../dense-wire/flx-payment-status.mjs";
import { acceptedStatus, describePaymentStatus, paymentTone, watchPayment } from "../dense-wire/flx-payment-status.mjs";

export { acceptedStatus, describePaymentStatus, paymentTone, BASE_CHAIN_ID };

const WIRE_TIMEOUT_MS = 15000;

/* ---- endpoint, and the networks a holder can point this wallet at ---
   Directed 2026-10-16 ("make sure the ability to change the networks").
   The FXN devnet is the default; anything else is an explicit, visible
   choice (a real UI control in account.js), never silently assumed --
   and still bounded by index.html's own CSP connect-src, so no choice
   here can reach a host that CSP does not already allow. */
export const KNOWN_NETWORKS = [
  /* The default (first entry): the fxn devnet on bk2 and mk2 (devnet-deploy-2026-10-23/DEPLOY.md), the chain that holds
     genesis, PVAs and skins. Owner, 2026-10-25: the defxn site names this one network as its devnet. */
  { id: "fxn-devnet", label: "FXN devnet", url: "wss://devnet.defxn.com/ws" },
  { id: "local-devnet", label: "Local devnet", url: "ws://127.0.0.1:19501/ws" },
  /* The older chain the other nodes still run (no network id, no genesis key, no mint). It moves to the fxn devnet when
     every node runs it (DEVNET-MAINNET-PLAN.md). The id stays "production": browsers saved it as their choice. */
  { id: "production", label: "Old public chain", url: "wss://nodes.defxn.com/ws" },
];
const NETWORK_STORAGE_KEY = "defxn.dense-wire.network.v1";

/** Resolution order: `?ws=` override, then a page global, then whatever
 *  network this browser last chose (persisted locally, convenience
 *  only -- never trusted for anything security-relevant), then
 *  the FXN devnet. */
export function resolveWireUrl() {
  try {
    const explicit = new URLSearchParams(location.search).get("ws");
    if (explicit) return explicit;
  } catch (_error) { /* no location: fall through */ }
  if (typeof window !== "undefined" && window.DEFXN_WIRE_URL) return window.DEFXN_WIRE_URL;
  try {
    const saved = window.localStorage.getItem(NETWORK_STORAGE_KEY);
    if (saved) return saved;
  } catch (_error) { /* storage blocked: fall through */ }
  return KNOWN_NETWORKS[0].url;
}

/** Remember the holder's chosen network for next time -- this browser
 *  only, convenience only. Does not itself reconnect anything; the
 *  caller still needs a fresh `WalletWire`. */
export function rememberWireUrl(url) {
  try { window.localStorage.setItem(NETWORK_STORAGE_KEY, url); } catch (_error) { /* convenience only */ }
}

const NETWORK_CHANGE_EVENT = "defxn-network-changed";

/** Populates `listEl` (a plain container -- `<div>`/`<ul>`, caller's
 *  choice) with a real, themed listbox -- never a native `<select>`:
 *  the OPEN state of a native select is unstyleable OS chrome (confirmed
 *  live, 2026-10-16 -- it renders as a plain system popup even inside a
 *  custom glass-panel popover, nothing this site's CSS can reach). A
 *  short, fixed list of 1-3 networks doesn't need a combobox/dropdown
 *  pattern at all; this renders every option as its own real button,
 *  always visible, matching every other control on this site.
 *  Pre-selects whichever option matches `resolveWireUrl()` right now --
 *  a `?ws=` override is shown as its own "Current (...)" option rather
 *  than silently dropped (the value can come from an attacker-
 *  controlled query string, so it's set via `textContent`, never HTML).
 *  Wired two ways: choosing a network here remembers it and calls
 *  `onSwitch(url)`; another mounted listbox elsewhere on the SAME page
 *  (the account page's Wallet tab, the site-wide nav) choosing a
 *  different network updates this one to match and calls `onSwitch`
 *  too, so every network control a holder has open on one page stays
 *  showing the same, real, current choice -- never silently stale.
 *  Centralized here (not hand-copied per surface) so there is exactly
 *  one real implementation of this control, not a patched-up native
 *  select behind each surface's own styling. */
export function mountNetworkSelect(listEl, onSwitch) {
  if (!listEl || listEl.dataset.networkSelectMounted) return;
  listEl.dataset.networkSelectMounted = "1";
  listEl.setAttribute("role", "listbox");
  let currentUrl = null;
  function choose(url) {
    currentUrl = url;
    rememberWireUrl(url);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(NETWORK_CHANGE_EVENT, { detail: { url } }));
    if (onSwitch) onSwitch(url);
  }
  function paint(current) {
    currentUrl = current;
    const known = KNOWN_NETWORKS.slice();
    if (!known.some((n) => n.url === current)) known.push({ id: "custom", label: `Current (${current})`, url: current });
    listEl.innerHTML = "";
    for (const n of known) {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "network-option";
      option.setAttribute("role", "option");
      const selected = n.url === current;
      option.setAttribute("aria-selected", String(selected));
      if (selected) option.classList.add("is-selected");
      option.textContent = n.label;
      option.addEventListener("click", () => {
        if (n.url === currentUrl) return;
        paint(n.url);
        choose(n.url);
      });
      listEl.appendChild(option);
    }
  }
  paint(resolveWireUrl());
  if (typeof window !== "undefined") {
    window.addEventListener(NETWORK_CHANGE_EVENT, (event) => {
      const url = event.detail && event.detail.url;
      if (!url || currentUrl === url) return;
      paint(url);
      if (onSwitch) onSwitch(url);
    });
  }
}

/* ---- wire ----------------------------------------------------------- */

/** WireClient hands replies out FIFO and never reconnects. A reply that
 *  never comes would leave every later call waiting behind it, and a late
 *  one would answer the wrong question -- so a call that times out or
 *  fails drops its client, and the next call opens a fresh one. */
export class WalletWire {
  constructor(url) { this.url = url; this.client = null; }
  _client() {
    if (!this.client || (this.client.ws && this.client.ws.readyState > 1)) {
      this.client = new WireClient(this.url);
      this.client.ready.catch(() => {});
    }
    return this.client;
  }
  async _call(fn) {
    const client = this._client();
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`No reply from ${this.url} within ${WIRE_TIMEOUT_MS / 1000} s.`)), WIRE_TIMEOUT_MS);
    });
    try {
      return await Promise.race([fn(client), timeout]);
    } catch (error) {
      if (this.client === client) { client.close(); this.client = null; }
      if (error instanceof Error) throw error;
      // WireClient.ready rejects with the raw WebSocket error Event, which
      // carries no reason a page is allowed to read.
      throw new Error(`Cannot reach the chain-server at ${this.url}: the WebSocket was refused or closed. ` +
        "If this persists, that server may not admit connections from this site's origin.");
    } finally {
      clearTimeout(timer);
    }
  }
  /** -> BigInt | null (null = this chain-server has no FXN ledger to
   *  answer from, told apart from a real, held zero). */
  balance(pubHex) { return this._call((c) => nativeBalance(c, BASE_CHAIN_ID, pubHex)); }
  /** -> `[{at, kind, counterparty, amount, reference}]` oldest first, or
   *  `null` when unknown. */
  history(pubHex, limit) { return this._call((c) => nativeHistory(c, BASE_CHAIN_ID, pubHex, limit)); }
  /** -> `HEAD<TAB>...` parsed by WireClient.chainHead. */
  chainHead(pubHex) { return this._call((c) => c.chainHead(pubHex)); }
  /** -> `{kind:'confirmed'|'conflict'|'waiting'|'error', k, signers, final}`: what the node says about the record at
   *  `position` of `pubHex`'s list on `chain` (null: the base list), read by WireClient.confirmed. The same shape as
   *  WireClient's, so flx-payment-status.mjs takes a WalletWire. A payment is final only when `final` is true. */
  confirmed(pubHex, chain, position, cid) { return this._call((c) => c.confirmed(pubHex, chain ?? null, position, cid)); }
  /** -> the raw `NATIVE_SEND_OK`/`NATIVE_SEND_ERR` reply line, parsed by
   *  the caller via `parseNativeSendReply`. */
  sendLine(line) { return this._call((c) => c.send(line)); }
  /** -> the parsed reply to `<tag> TAB <text>` (`{kind:'ok', cid}` or the node's refusal). With `chainHead`, this makes
   *  a WalletWire the `wire` flx-signing-guard.mjs's chainPosition / submitAtPosition take (the safe spend on /account). */
  submit(tag, text) { return this._call((c) => c.submit(tag, text)); }
  /** -> `{kind:'found', text} | {kind:'miss'} | {kind:'error', raw}` --
   *  read a content-addressed blob (e.g. a published FXN metadata
   *  document) by CID. Passthrough so `flx-token-meta.mjs::loadTokenMeta`
   *  can take a `WalletWire` directly, the same connection-management
   *  every other balance/send call here already gets. */
  blobGet(cid) { return this._call((c) => c.blobGet(cid)); }
  /** The keeper calls (K17, K26), passed to WireClient with the same drop-on-failure rule as every call here. Before
   *  2026-11-06 this class had none of them, so `payThroughKeeper` (which asks its `wire` for `keeperHead` and `keeperSend`)
   *  threw "not a function" on the first real send and `keeperWallet().refresh([wire])` could never fold a directory entry. */
  keeperHead(key) { return this._call((c) => c.keeperHead(key)); }
  keeperSend(record, options) { return this._call((c) => c.keeperSend(record, options)); }
  keeperFetch(key, position) { return this._call((c) => c.keeperFetch(key, position)); }
  directorySince(position) { return this._call((c) => c.directorySince(position)); }
  close() { if (this.client) this.client.close(); this.client = null; }
}

/* ---- the FXN price -------------------------------------------------- */

/** FXN's sale price in one currency, as the chain gives it (`FXN_SALE <currency>`, dense-wire
 *  docs/design/fxn-public-sale.md): its own currency (EUR) from the genesis table, any other through the
 *  DAO's price signers. -> `{currency, minor, fxn, basis}` (`minor` minor units buy `fxn` whole FXN) or
 *  `{absent}` naming why. A price the chain does not give is never worked out here. The node prices base units
 *  (90 cents buy 10^9 base units at 9 decimals), so the line is scaled by the decimals the node gives (`DECIMALS`). */
export async function fxnSalePrice(wire, currency) {
  const reply = String(await wire.sendLine(`FXN_SALE ${currency}`));
  const line = reply.split("\n").find((l) => l.startsWith("SALE_PRICE"));
  if (!line) return { absent: `the node gave no sale price: ${reply.split("\n")[0].slice(0, 80)}` };
  const f = line.split("\t");
  if (f[0] === "SALE_PRICE_NONE") return { absent: f.slice(2).join(" ") || `no ${currency} price` };
  if (!/^[1-9][0-9]*$/.test(f[2] || "") || !/^[1-9][0-9]*$/.test(f[3] || "")) return { absent: "the price line did not parse" };
  let decimals;
  try {
    const got = parseDecimalsReply(await wire.sendLine(`DECIMALS\t${BASE_CHAIN_ID}`));
    if (got.refused) return { absent: `the node gave no FXN decimals: ${got.refused.failure}` };
    decimals = got.decimals;
  } catch (error) {
    return { absent: `the node gave no FXN decimals (${error && error.message ? error.message : "no answer"})` };
  }
  // minor units per whole FXN = minor x 10^decimals / fxn base units, kept as the pair so nothing is rounded here
  return { currency: f[1], minor: Number(BigInt(f[2]) * pow10(decimals)), fxn: Number(f[3]), basis: f[4] };
}

/* ---- keys ----------------------------------------------------------- */

export function signerFor(who) { return authKitSigner(who); }

/** Accepts a 64-char hex key, or the base64 root key defxn.com shows as
 *  "Root key" (same 32 raw bytes, see flx-identity-bridge.mjs). */
export function normalizeKey(value) {
  const text = String(value || "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(text)) return text.toLowerCase();
  if (/^[A-Za-z0-9+/]{43}=$/.test(text)) {
    try { const hex = base64ToHex(text); if (hex.length === 64) return hex; } catch (_error) { /* fall through */ }
  }
  throw new Error("That is not a public key. Paste the recipient's 64-character hex key, or their base64 root key from their own account page.");
}

function short(hex) { return String(hex || "").slice(0, 12) + "…"; }

/* ---- review, then sign ----------------------------------------------
   The same full-scoped-authorization modal every signing surface on
   this site uses (js/ark/authorization-dialog.js), kept verbatim from
   the old version of this file -- only the ONE thing it reviews
   changed (a NativeTransfer, not one of six possible legs). */

/** The exact bytes a builder will sign, obtained by running THE REAL
 *  BUILDER with a probe signer that records what it is asked to sign --
 *  so the review shows the builder's own bytes, never a hand-kept copy
 *  of its field list that could drift from what actually gets signed. */
async function bytesToSign(pubHex, run) {
  let seen = null;
  const probe = {
    pubHex,
    signText: async (text) => { if (seen === null) seen = text; return "0".repeat(128); },
    signBytes: async () => "0".repeat(128),
  };
  await run(probe);
  if (seen === null) throw new Error("Internal: the builder signed nothing.");
  return seen;
}

/** Wraps the real signer so the first signature it produces must cover
 *  exactly the bytes the holder approved. Cannot differ today (same
 *  builder, same inputs); this makes that a checked fact, not a hope. */
function approvedOnly(signer, approved) {
  let first = true;
  return {
    pubHex: signer.pubHex,
    signBytes: signer.signBytes,
    signText: async (text) => {
      if (first) {
        first = false;
        if (text !== approved) throw new Error("Refused: the bytes to sign differ from the bytes you approved. Nothing was signed.");
      }
      return signer.signText(text);
    },
  };
}

/** The full scoped-authorization review of `unsigned` (the exact text, or the hex of the exact bytes, about to be
 *  signed), then `run()` once the holder approves. Every signing surface on this site goes through it: an FXN send
 *  here, a skin mint in js/ark/chain-cards.mjs, a safe approval and a safe spend in js/ark/fxn-holdings.mjs.
 *  `action`, `scope`, `authority`, `configuration` and `denies` name what this one signature authorizes. Refuses
 *  outright if that modal is not loaded: per the workspace law, every signing surface shows the full modal, so a
 *  missing modal means no signature, never a silent fallback. */
export async function reviewThen({ who, pubHex, wireUrl, network, title, description, claims, manifest, facts, unsigned, run,
  action = "native.transfer", scope = "fxn.transfer", authority = "(none: a holder-signed FXN transfer, not a DAO action)",
  configuration = "dense-wire native-token grammar · KNXFER1", denies = "scope does not authorize any other amount, recipient or chain" }) {
  const dialog = window.ArkUI && window.ArkUI.authorizationDialog;
  if (!dialog || !window.ArkAuthorizationView) {
    throw new Error("The signing review did not load (js/ark/authorization-dialog.js). Nothing was signed. Reload the page and try again.");
  }
  const digest = await sha256Hex(unsigned);
  const view = window.ArkAuthorizationView.scopedAuthorizationView({
    title,
    description: description + " Review exactly what this signs before approving. Nothing is signed or sent until you approve.",
    requester: (who.displayName ? who.displayName + " · " : "") + pubHex,
    // Round 13 (round-12 verifier, ZD3-8 residual): the review names the network the signature is for, not only a URL.
    network: (network ? network : "network not named by the node") + " · " + wireUrl,
    authority,
    configuration,
    scope,
    action,
    manifestDigest: digest,
    claimStack: ["primary authorize " + action + " for exact manifest " + digest].concat(claims, [
      denies,
      "trust zero",
    ]).join("\n"),
    manifest,
    authorizationBytes: unsigned,
    actionPayloadBytes: unsigned,
    facts,
  });
  const approved = await dialog.confirm(view, { action, capability: scope });
  if (!approved) throw new Error("Signing cancelled. Nothing was signed or sent.");
  return run();
}

/** `reviewThen` for a builder that signs text itself: the bytes shown are the builder's own (`bytesToSign`), and the
 *  signature after approval must cover exactly them (`approvedOnly`). */
export async function reviewAndSign({ signer, run, ...review }) {
  const unsigned = await bytesToSign(signer.pubHex, run);
  return reviewThen({ ...review, pubHex: signer.pubHex, unsigned, run: () => run(approvedOnly(signer, unsigned)) });
}

/* ---- send ------------------------------------------------------------- */

/** Every NATIVE_SEND failure the server can send (native_ledger.rs's own
 *  `NativeLedgerError`, via `chain_server.rs`'s refusal naming), each
 *  with what it means for THIS flow. Shown by name, never folded into
 *  "something went wrong". */
const SEND_FAILURE_MEANING = {
  NotLaunched: "this chain-server has no FXN ledger to send from yet.",
  InsufficientBalance: "you do not hold enough FXN for this send, at this point in your own transfer order.",
  SelfTransfer: "the recipient is the same key you're signed in as -- nothing would move.",
  AmountTooLarge: "that amount is too large for a signed balance on this ledger.",
};

/** `show` prints base units with their unit (js/ark/fxn-holdings.mjs `fxnText`); without it, base units are named as such. */
export function describeSendReply(reply, show = (n) => `${n} base units`) {
  if (reply.kind === "ok" && reply.keeper) return `${describePaymentStatus({ kind: "pending", final: false })} Your balance is now ${show(reply.senderBalance)}.`;
  if (reply.kind === "ok") return `${describePaymentStatus(acceptedStatus())} Your balance is now ${show(reply.senderBalance)}.`;
  if (reply.kind === "refused" && reply.keeper) return `Not final yet. ${reply.failure} Missing: ${reply.missing}. To fix: ${reply.remedy}`;
  if (reply.kind === "refused") {
    return `${reply.failure}: ${SEND_FAILURE_MEANING[reply.failure] || "a reason this page does not recognise."} (${reply.remedy})`;
  }
  return `Unexpected reply from the chain-server: ${reply.raw}`;
}


/* ---- keeper network (K17, K17.1) ---------------------------------------------------------------------------
   On a keeper network a KNXFER1 moves no value. The wallet pays with `payThroughKeeper` (a KKEEP1 that names the
   keeper, then a KNXFER2) and calls the payment Final only when `checkProof` passes on bytes it checks itself.
   `CONFIRMED` is never asked there: a node could say anything. The finality file and `payThroughKeeper` come from the
   vendored dense-wire copy (js/dense-wire/), which this file never edits; until it is re-pinned to a head that holds
   them, `keeperWallet` answers null and the seat path below runs as before. */
const keeperWallets = new Map();

/** The wallet's own keeper check for the network `wire` speaks, or null when this build holds no keeper code or this
 *  network has no directory root filed (`KEEPER_DIRECTORY_ROOTS`). Opened once per network; its directory is kept in
 *  localStorage by `openKeeperWallet`. */
export async function keeperWallet(wire) {
  if (typeof nativeTransfer.payThroughKeeper !== "function" || typeof paymentStatus.isKeeperNetwork !== "function") return null;
  const network = await nodeNetwork(wire);
  if (!network || !paymentStatus.isKeeperNetwork(network)) return null;
  if (!keeperWallets.has(network)) {
    keeperWallets.set(network, import("../dense-wire/flx-finality-proof.mjs").then(
      (m) => m.openKeeperWallet({ network, storage: typeof localStorage === "undefined" ? null : localStorage }),
      () => null,
    ));
  }
  return keeperWallets.get(network);
}

const keeperRefusal = (failure, missing, remedy) => ({ kind: "refused", keeper: true, failure, missing, remedy: `${remedy} Nothing was signed.` });

/** `{ wallet }` when this wallet can pay through a keeper on the network `wire` speaks, else `{ refused }`, a named refusal.
 *  Three refusals, none of them a seat fallback: this build holds no keeper code (re-pin the vendored dense-wire), the network
 *  has no directory root filed (`KEEPER_DIRECTORY_ROOTS` is empty), or the keeper code failed to open. */
export async function keeperGate(wire) {
  if (typeof nativeTransfer.payThroughKeeper !== "function" || typeof paymentStatus.isKeeperNetwork !== "function") {
    return { refused: keeperRefusal("This build cannot pay through a keeper.", "the keeper wallet code in the vendored dense-wire copy (js/dense-wire/)", "re-pin the vendored dense-wire to a head that holds flx-finality-proof.mjs and payThroughKeeper.") };
  }
  const network = await nodeNetwork(wire);
  const wallet = network ? await keeperWallet(wire) : null;
  if (!wallet || !wallet.lane) {
    return { refused: keeperRefusal(`No keeper directory root is filed for network ${network || "(unknown)"}.`, "KEEPER_DIRECTORY_ROOTS for this network, from the genesis ceremony", "ship the network's directory root in the wallet build, or point the wallet at a network that has one.") };
  }
  return { wallet };
}

/** A swap on a keeper network: `buildKeeperSwap` (never a `SWAP` line). Builds and signs both locks, the commit and the
 *  reveal and returns them unsent; the page sends each lock with KEEP_SEND, waits for it to be final, then sends `commitLine`
 *  before the batch edge and `revealLine` after it. Refuses by name, with no seat fallback, when keepers are not ready. */
export async function buildSwapThroughKeeper({ wire, signer, ...swap }) {
  const gate = await keeperGate(wire);
  if (gate.refused) return gate.refused;
  let m;
  try { m = await import("../dense-wire/flx-pool-keeper-builders.mjs"); } catch { m = null; }
  if (!m || typeof m.buildKeeperSwap !== "function") {
    return keeperRefusal("This build cannot swap through a keeper.", "flx-pool-keeper-builders.mjs in the vendored dense-wire copy", "re-pin the vendored dense-wire to a head that holds it.");
  }
  const built = await m.buildKeeperSwap({ signer, network: gate.wallet.network, ...swap });
  return { kind: "ok", keeper: true, ...built };
}

const assignmentKey = (network, pubHex) => `fxn-keeper-assignment-${network}-${pubHex}`;
export const heldAssignment = (network, pubHex) => { try { return localStorage.getItem(assignmentKey(network, pubHex)); } catch { return null; } };
const keepAssignment = (network, pubHex, text) => { try { localStorage.setItem(assignmentKey(network, pubHex), text); } catch { /* the wallet fetches it again */ } };

/** A keeper payment. The review callback shows the exact signed text (`text`), the same bytes `payThroughKeeper` signs. */
async function sendThroughKeeper({ who, wire, wallet, amount, toKeyHex, signer, show, warning, risk }) {
  await wallet.refresh([wire]);
  const keepers = wallet.lane.keepersOn(BASE_CHAIN_ID);
  const network = wallet.network;
  const assignment = heldAssignment(network, signer.pubHex);
  if (!keepers.length && !assignment) {
    return { kind: "refused", failure: "No keeper on this wallet's directory stands behind the FXN list.", missing: "a keeper with a bond on the directory this wallet holds", remedy: "refresh in a minute, or point the wallet at a node that serves the keeper directory. Nothing was signed." };
  }
  const now = Date.now();
  const review = (shown) => reviewThen({
    who, pubHex: signer.pubHex, wireUrl: wire.url, network,
    title: shown.kind === "KKEEP1" ? `Name keeper ${short(shown.keeper)} for your FXN list` : (risk ? `Warning: send ${show(amount)} to your own ${risk.to}` : `Send ${show(amount)} to ${short(toKeyHex)}`),
    description: (warning ? warning + " " : "") + (shown.kind === "KKEEP1"
      ? "This opens your list: your signature names the keeper that receipts your payments."
      : "Your signature moves the value through your keeper. The payment is final only when this wallet checks the keeper's receipt."),
    claims: [`evidence recipient ${toKeyHex}`, `evidence amount ${amount} base units`, `evidence chain ${BASE_CHAIN_ID}`],
    manifest: { schema: "dense-wire.keeper-payment/1", record: shown.kind, sender: signer.pubHex, recipient: toKeyHex, amount: amount.toString(), unit: "base units", chainId: BASE_CHAIN_ID, at: now },
    facts: [{ label: "Amount", value: `${show(amount)} (${amount} base units)` }, { label: "Recipient", value: toKeyHex }, { label: "Signed text", value: shown.text }],
    unsigned: shown.text,
    configuration: `dense-wire keeper grammar · ${shown.kind}`,
    run: async () => true,
  }).then((ok) => ok === true);
  const paid = await withKeyLock(signer.pubHex, () => nativeTransfer.payThroughKeeper(wire, {
    signer, network, chainId: BASE_CHAIN_ID, keeper: keepers[0], assignment, toKeyHex, amount, fee: 0n, review, now,
  }));
  if (paid.assignment) keepAssignment(network, signer.pubHex, paid.assignment);
  if (paid.kind === "ok") return { kind: "ok", keeper: true, senderBalance: paid.balanceAfter, record: paid.record, proof: paid.proof, holder: signer.pubHex, payee: toKeyHex };
  if (paid.kind === "refused") return { kind: "refused", failure: paid.failure, missing: paid.missing, remedy: paid.remedy, keeper: true };
  return { kind: "unexpected", raw: paid.raw ?? paid.kind };
}

/** Send `amount` base units (a BigInt: the page reads the typed FXN with js/ark/fxn-holdings.mjs `parseFxn`, at the
 *  node's decimals) to `recipientKey`, shown in the review by `show` (`fxnText`), reviewed and signed by `who`,
 *  submitted over `wire`. Resolves to the parsed NATIVE_SEND reply
 *  (`{kind:'ok', cid, senderBalance}` on success) -- never throws for an
 *  ordinary refusal, only for a real failure to even ask (bad key, no
 *  chain head, cancelled review, network error). */
export async function sendFxn({ who, wire, amount, recipient, signer = signerFor(who), show = (n) => `${n} base units` }) {
  const toKeyHex = normalizeKey(recipient);
  if (toKeyHex === signer.pubHex) throw new Error("The recipient is the key you send from. Nothing would move. Pick another recipient, or send from another of your keys.");
  if (typeof amount !== "bigint") throw new Error("The amount was not read as base units. Missing: the typed amount at FXN's decimals. To fix: reload the page and enter the amount again.");
  const units = amount;
  if (!(units > 0n)) throw new Error("The amount is 0. Missing: an amount of FXN above 0. To fix: enter the amount again.");
  // Owner, 2026-10-25: a send between two of your own public ids (or one and your root) is public forever, and it
  // shows anyone that both are you. The review says so first. `linkRisk` reads the opened file only; it sends nothing.
  const risk = who.linkRisk ? await who.linkRisk(signer.pubHex, toKeyHex) : null;
  const warning = risk ? `This send links ${risk.from} and ${risk.to} in public. Anyone who reads the chain can tell both are you. It cannot be undone.` : "";
  // Round 13 (round-12 verifier, ZD3-1 at defxn.com/account): this read HEAD itself and took HEAD_ERR as position 0,
  // which the key already holds, and sent with a raw sendLine: no network check, no hold, so a refused send let the
  // holder sign a second record at the same position. The position now comes from the guard (the node and a witness
  // agree, or nothing is signed), and the send goes through submitAtPosition.
  // Seats are gone (owner, 2026-11-05): there is no fallback to the seat path below. A build or network that cannot pay
  // through a keeper answers with a named refusal, and nothing is signed.
  const gate = await keeperGate(wire);
  if (gate.refused) return gate.refused;
  return sendThroughKeeper({ who, wire, wallet: gate.wallet, amount: units, toKeyHex, signer, show, warning, risk });
}

/** Ask every `everyMs` what the node says about a sent payment, through flx-payment-status.mjs `watchPayment`: asked
 *  for this exact record: its text (`reply.record`), or its CID (`reply.cid`) at its place (`reply.holder`,
 *  `reply.position`, `reply.chain` or the base list).
 *  Resolves to the node's last answer: `CONFIRMED` (final only when the node says `final`), `CONFLICT` (it will never
 *  be final), or the last `WAITING` or failed ask when `timeoutMs` passes (it may still confirm later). Show it with
 *  `describePaymentStatus` and `paymentTone`. A failed ask is retried; it never throws. */
export async function watchSendConfirmed(wire, reply, { everyMs = 3000, timeoutMs = 5 * 60 * 1000, onWaiting } = {}) {
  // On a keeper network `CONFIRMED` is never asked and nothing polls. The wallet checks the proof it holds, once, after
  // folding any directory entries from its node; a payment with no proof reads Pending. Final only when `checkProof` passes.
  const keeper = await keeperWallet(wire).catch(() => null);
  if (keeper) {
    if (!reply || !reply.proof) return paymentStatus.noProofStatus();
    await keeper.refresh([wire]).catch(() => null);
    return keeper.check(reply.proof, { payee: reply.payee ?? null });
  }
  // A reply that carries its signed record (`reply.record`) is asked about by that text, whose list flx-payment-status.mjs
  // reads the way the node does (`listOfRecord`, the mirror of chain::lane_chain).
  const place = typeof reply.record === "string" ? reply.record : { holder: reply.holder, chain: reply.chain ?? null, position: reply.position, cid: reply.cid };
  return watchPayment(wire, place, { everyMs, timeoutMs, onWaiting });
}
