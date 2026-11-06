// The site's founding rule against Rust, byte for byte. Why it exists: a founded network (K7.5) binds every signature outside a
// record chain to `FXNNET2` plus 13 bytes of its founding CID, and binds a key's first record to the whole CID. The Rust check is
// `flx_release::network_covered` and `chain::network_root`; the JS mirror is `networkCovered` and `networkRoot` in
// js/dense-wire/flx-builders.mjs. If the two differ by one byte, every vote and receipt this site signs on a founded network is
// refused by the node, and nothing on this page would say why.
//
// The expected bytes below are PRINTED BY RUST, not worked out here. They came from flx-release/examples/ks_vectors.rs (a throwaway
// example, not committed) and `netparam-file network-founding`, built at dense-wire d54e666e (keepers-v1) and run on flx-kvm560 on
// 2026-11-06. To renew them after a Rust change, run the same two commands and paste the new lines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setNetworkFounding, networkCovered, networkRoot, NETWORK_FOUNDED_TAG, NETWORK_COVERED_TAG } from '../js/dense-wire/flx-builders.mjs';
import { sha256Hex } from '../js/dense-wire/flx-crypto.mjs';

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const COVERED = new TextEncoder().encode('vote-covered-sample');

// Rust: network_covered("fxn-devnet" / "fxn-local", b"vote-covered-sample") with no founding set, and after set_founding.
const RUST = Object.freeze({
  unfoundedDevnet: '46584e4e4554310066786e2d6465766e657400766f74652d636f76657265642d73616d706c65',
  local: '766f74652d636f76657265642d73616d706c65',
  devnetCid: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  foundedDevnet: '46584e4e4554320123456789abcdef0123456789766f74652d636f76657265642d73616d706c65',
  mainnetCid: 'f0e1d2c3b4a5968778695a4b3c2d1e0ff0e1d2c3b4a5968778695a4b3c2d1e0f',
  foundedMainnet: '46584e4e455432f0e1d2c3b4a5968778695a4b3c766f74652d636f76657265642d73616d706c65',
});

test('founding: the tag words are Rust\'s', () => {
  assert.equal(NETWORK_FOUNDED_TAG, 'FXNNET2');
  assert.equal(NETWORK_COVERED_TAG, 'FXNNET1');
});

test('founding: with no founding named, a network signs FXNNET1 NUL id NUL, and a local node signs the bare bytes', async () => {
  assert.equal(hex(networkCovered('fxn-devnet', COVERED)), RUST.unfoundedDevnet);
  assert.equal(hex(networkCovered('fxn-local', COVERED)), RUST.local);
  assert.equal(await networkRoot('fxn-devnet'), await sha256Hex('fxn-network-root-fxn-devnet'));
});

test('founding: a founded network signs FXNNET2 and 13 bytes of the founding CID, and its root is the whole CID', async () => {
  setNetworkFounding('fxn-devnet', RUST.devnetCid);
  assert.equal(hex(networkCovered('fxn-devnet', COVERED)), RUST.foundedDevnet);
  assert.equal(await networkRoot('fxn-devnet'), RUST.devnetCid);
  setNetworkFounding('fxn-mainnet', RUST.mainnetCid);
  assert.equal(hex(networkCovered('fxn-mainnet', COVERED)), RUST.foundedMainnet);
  assert.equal(await networkRoot('fxn-mainnet'), RUST.mainnetCid);
});

test('founding: a local node and a CID that is not 64 lowercase hex take no founding, as in Rust', () => {
  assert.throws(() => setNetworkFounding('fxn-local', RUST.devnetCid), /Missing: a network id other than fxn-local/);
  assert.throws(() => setNetworkFounding('fxn-devnet', 'ABC'), /founding CID of 64 lowercase hex/);
  assert.throws(() => setNetworkFounding('fxn-devnet', RUST.devnetCid.toUpperCase()), /64 lowercase hex/);
});

// The founding CID itself. Rust: `network_founding::founding_cid` = sha256("fxn-network-founding-v1\0" network "\0" genesis key "\0"
// sorted, deduplicated keepernodes joined by "," "\0" time). The JS side only HOLDS the CID (it comes from the wallet's shipped
// table, never from a node), so this is the oracle the day the wallet derives one to check a ceremony's printed line.
// FOUNDING_CID_RUST is the line `netparam-file network-founding` printed for the inputs below.
const FOUNDING = Object.freeze({ network: 'fxn-devnet', genesisKey: '1'.repeat(64), keepernodes: ['3'.repeat(64), '2'.repeat(64)], time: 1788000000, cidRust: '7044272f09d0947d546d7224a2b3ebd80452a70702b09810df7e482610dbc940' });

async function foundingCid({ network, genesisKey, keepernodes, time }) {
  const nodes = [...new Set(keepernodes)].sort();
  return sha256Hex(`fxn-network-founding-v1\0${network}\0${genesisKey}\0${nodes.join(',')}\0${time}`);
}

test('founding: the CID formula equals the one netparam-file printed, and the order of the keepernodes does not change it', async () => {
  assert.equal(await foundingCid(FOUNDING), FOUNDING.cidRust);
  assert.equal(await foundingCid({ ...FOUNDING, keepernodes: [...FOUNDING.keepernodes].reverse() }), FOUNDING.cidRust);
  assert.notEqual(await foundingCid({ ...FOUNDING, time: FOUNDING.time + 1 }), FOUNDING.cidRust);
});
