// What this locks: the family site's resolution-products list is a view of the kit's products.rec.
// Why: the site kept its own hand-written product list beside the kit's catalog (conflict C in registry-one.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rewrite } from '../scripts/kit-products.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'js/content/resolution-products.js'), 'utf8');
const catalog = fs.readFileSync(path.resolve(root, '..', 'defxn-product-kit', 'dist', 'products.rec'), 'utf8');

test('the kit block in resolution-products.js is exactly what the kit catalog gives', () => {
  assert.equal(rewrite(source, catalog), source, 'the block differs from the kit. To fix: node scripts/kit-products.mjs');
});

test('a product that names a kit id carries the kit name and line, plus its own tail', () => {
  const sandbox = {};
  new Function('sandbox', `${source}\nsandbox.p = ArkResolutionProducts;`)(sandbox);
  const bundles = sandbox.p.product('deployer');
  assert.equal(bundles.name, 'Bundles');
  assert.match(bundles.line, /^Approve one site bundle/);
  assert.match(sandbox.p.product('packages').line, /Apps ship as Bundles, not packages\.$/);
});

test('a kit id the catalog does not hold is refused by name', () => {
  assert.throws(() => rewrite(source.replace("kit: 'dao'", "kit: 'nope'"), catalog), /KIT_PRODUCT_MISSING/);
});
