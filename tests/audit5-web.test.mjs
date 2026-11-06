/* Web audit 5 (2026-11-06), the defxn findings. Why this test exists: five doors on defxn.com signed or showed a verdict without the guard that
   the rest of the site shares, and each one looked fine on a happy path. Each case below names the finding it locks.
     F1  a safe spend's lane proof is checked against the network's genesis key, and Final needs nothing left unchecked
     F5  the multisig approvals are verified by the one Ed25519 verdict, never a page's own crypto.subtle.verify
     F6  the wallet-action review refuses when its dialog is absent (it used to resolve true, so nothing was reviewed)
     F7  the KWALLET1 publish leaves through sendGuarded with a hold, never a raw RESOLVER_RECORD line
     F8  a keeper-swap lock is held before keeperSend */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const holdings = await import('../js/ark/fxn-holdings.mjs');

test('F1: the authority of a network is its filed genesis key, null where none is filed', () => {
  assert.equal(holdings.genesisAuthorityOf(null), null);
  assert.equal(holdings.genesisAuthorityOf('fxn-nowhere'), null, 'an unlisted network files no genesis key');
  assert.equal(holdings.genesisAuthorityOf('fxn-devnet'), null, 'fxn-devnet files an empty genesis key until the initiation');
});

test('F1: submitSpend hands the genesis authority to sendRecord', () => {
  const src = read('js/ark/fxn-holdings.mjs');
  const call = src.split('\n').find((l) => l.includes('await sendRecord('));
  assert.match(call, /authority: genesisAuthorityOf\(safes\.network\)/, 'without authority checkObjectProof cannot say who named the lane');
});

test('F1: a spend is Final only on proof with nothing left unchecked', () => {
  assert.equal(holdings.spendIsFinal({ finality: 'final', notChecked: [] }), true);
  assert.equal(holdings.spendIsFinal({ finality: 'final' }), true, 'a verdict that reports no notChecked list reads finality alone');
  assert.equal(holdings.spendIsFinal({ finality: 'final', notChecked: ['the keeper bond'] }), false);
  assert.equal(holdings.spendIsFinal({ finality: 'pending', notChecked: [] }), false);
  assert.equal(holdings.spendIsFinal({ finality: 'accepted' }), false);
  assert.match(read('js/pages/account.js'), /fh\.spendIsFinal\(done\) \? "Final\./, 'the page prints Final through spendIsFinal');
});

test('F5: fxn-holdings verifies approvals through verifyEd25519', () => {
  const src = read('js/ark/fxn-holdings.mjs');
  assert.doesNotMatch(src, /crypto\.subtle\.verify/);
  assert.match(src, /verifyEd25519\(key, bytes, sig\)/);
});

test('F6: confirmWalletAction refuses when the review dialog is absent', () => {
  const src = read('js/pages/account.js');
  const body = src.slice(src.indexOf('function confirmWalletAction'), src.indexOf('function cancelled('));
  assert.doesNotMatch(body, /Promise\.resolve\(true\)/, 'an absent dialog must not approve');
  assert.match(body, /Promise\.reject\(new Error\('The signing review is not on this page/);
});

test('F7: the KWALLET1 publish goes through sendGuarded with a hold', () => {
  const src = read('js/pages/account.js');
  assert.doesNotMatch(src, /wire\.sendLine\('RESOLVER_RECORD/);
  assert.match(src, /g\.sendGuarded\(wire, network, 'RESOLVER_RECORD\\t' \+ record,[^\n]*pubHex: walletKey, chain: 'pva', pos: 0, text: record/);
});

test('F8: a keeper-swap lock is held before keeperSend', () => {
  const src = read('js/ark/keeper-swap.mjs');
  const hold = src.indexOf('holdSigned({ network, pubHex: signer.pubHex');
  const send = src.indexOf('wire.keeperSend(lock.record)');
  assert.ok(hold > 0 && send > hold, 'holdSigned must come first');
});

test('F10: received rows are checked against the key that holds them, so a proof paying another key cannot read Final here', () => {
  const src = read('js/ark/fxn-holdings.mjs');
  const at = src.indexOf('receivedStatus(wire, BASE_CHAIN_ID');
  assert.ok(at > 0);
  assert.match(src.slice(at - 400, at + 400), /payee: (key|k\.key)/, 'receivedStatus is asked once per holding key with that key as payee');
});
