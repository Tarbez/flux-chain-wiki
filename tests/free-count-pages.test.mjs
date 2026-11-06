// Page free-count test. Why it exists: `PAY_FREE_DEFAULT` was 1,000 in dense-wire and the owner's value is 30
// (netparams.rs, fixed in kv1-payfree). A page that tells a person how many payments are free must say the number the node
// enforces, or a person plans around 1,000 free payments and pays on the 31st. The number is READ from the pinned dense-wire
// source (tests/lib/dense-wire-source.mjs), never typed here, so the next change of the default moves this test with it.
//
// What counts as a page: every file this site serves as text (index.html, llms.txt, js/content, js/pages, js/ark), minus the
// vendored dense-wire copies and the minified mirrors. A sentence counts when "free" and a payment word share it and a number
// stands next to the word "free". Each such number must equal the default. Today no page states one; the test is the guard
// for the day one does, and it fails by name (file, line, number found, number the node enforces).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, REPO, REV } from './lib/dense-wire-source.mjs';

const SERVED = ['index.html', 'llms.txt', 'js/content', 'js/pages', 'js/ark'];
const SKIP = new Set(['min', 'dense-wire', 'vendor', 'node_modules']);

function walk(rel) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) return [];
  if (fs.statSync(full).isFile()) return [rel];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (SKIP.has(e.name) ? [] : walk(path.join(rel, e.name))) : /\.(m?js|cjs|html|txt|md)$/.test(e.name) ? [path.join(rel, e.name)] : []));
}

/** `{ file, line, number }` for each number a sentence states as the free count of payments. */
export function freeCountsIn(file, text) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    for (const sentence of line.split(/(?<=[.!?])\s+/)) {
      if (!/\bfree\b/i.test(sentence) || !/\b(payments?|sends?|transfers?|records?|lines?)\b/i.test(sentence)) continue;
      for (const m of sentence.matchAll(/(\d[\d,]*)\s+(?:\w+\s+){0,5}?free\b|\bfree\b\s+(?:\w+\s+){0,5}?(\d[\d,]*)\b/gi)) {
        out.push({ file, line: i + 1, number: Number((m[1] || m[2]).replace(/,/g, '')) });
      }
    }
  });
  return out;
}

test('page free-count: the reader finds a stated number and ignores a sentence that states none', () => {
  assert.deepEqual(freeCountsIn('x', 'The first 1,000 payments a day are free.').map((f) => f.number), [1000]);
  assert.deepEqual(freeCountsIn('x', 'Your first 30 free payments each day cost nothing.').map((f) => f.number), [30]);
  assert.deepEqual(freeCountsIn('x', 'Send FXN to a key. Free text is welcome.'), []);
});

/** netparams.rs at the pinned commit, or a copy named by DENSE_WIRE_NETPARAMS (a node holds no dense-wire repo, so its job stages the file). */
function netparamsSource() {
  if (process.env.DENSE_WIRE_NETPARAMS) return fs.existsSync(process.env.DENSE_WIRE_NETPARAMS) ? fs.readFileSync(process.env.DENSE_WIRE_NETPARAMS) : null;
  try {
    return execFileSync('git', ['-C', REPO, 'show', `${REV}:dense-wire/src/netparams.rs`], { maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

test('page free-count: every number a served page states as the free count is the node default', (t) => {
  const source = netparamsSource();
  if (!source) return t.skip(`${REPO} ${REV}:dense-wire/src/netparams.rs is not on this machine; set DENSE_WIRE_REPO to a checkout that holds the pinned commit, or DENSE_WIRE_NETPARAMS to a copy of the file`);
  const found = /pub const PAY_FREE_DEFAULT: u64 = (\d+);/.exec(source.toString());
  assert.ok(found, 'netparams.rs states PAY_FREE_DEFAULT');
  const enforced = Number(found[1]);
  const stated = SERVED.flatMap(walk).flatMap((file) => freeCountsIn(file, fs.readFileSync(path.join(ROOT, file), 'utf8')));
  assert.deepEqual(stated.filter((s) => s.number !== enforced).map((s) => `${s.file}:${s.line} says ${s.number}, the node enforces ${enforced}`), []);
});
