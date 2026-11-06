// Writes the kit block of js/content/resolution-products.js from defxn-product-kit/dist/products.rec.
//   node scripts/kit-products.mjs          rewrite the block
//   node scripts/kit-products.mjs --check  exit 1 when the block differs from the kit
// Why: the family site kept a second hand-written list of products next to the kit's catalog (docs/fxn-vs-osf-2026-10-31/keeper-work/
// registry-one.md, conflict C). A product both list now has one name and one line, the kit's. Only the ids that
// resolution-products.js names with `kit:` are written, so the block holds what the page uses and no more.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const TARGET = path.join(here, '..', 'js', 'content', 'resolution-products.js');
const KIT = process.env.DEFXN_PRODUCT_KIT || path.join(here, '..', '..', 'defxn-product-kit');
const STATE = createRequire(import.meta.url)(process.env.FLX_STATE_GRAMMAR || path.join(here, '..', '..', 'ark-browser', 'src', 'shared', 'flx-state-grammar.js'));

export function kitBlock(source, catalogText) {
  const ids = [...source.matchAll(/kit: '([a-z0-9-]+)'/g)].map((m) => m[1]);
  const products = STATE.decodeState(catalogText).products;
  const rows = ids.map((id) => {
    const found = products.find((p) => p.id === id);
    if (!found) throw new Error(`KIT_PRODUCT_MISSING: resolution-products.js names kit product "${id}", and the kit's products.rec has none. Missing: a product with that id. To fix: use an id from the kit, or add the product to the kit first.`);
    return `    ${JSON.stringify(id)}: { name: ${JSON.stringify(found.name)}, line: ${JSON.stringify(found.line)} }`;
  });
  return `  // kit:begin\n  var kit = {\n${rows.join(',\n')}\n  };\n  // kit:end`;
}

export function rewrite(source, catalogText) {
  return source.replace(/ {2}\/\/ kit:begin[\s\S]*?\/\/ kit:end/, kitBlock(source, catalogText));
}

function main() {
  const source = fs.readFileSync(TARGET, 'utf8');
  const next = rewrite(source, fs.readFileSync(path.join(KIT, 'dist', 'products.rec'), 'utf8'));
  if (process.argv.includes('--check')) {
    console.log(next === source ? 'resolution-products.js matches the kit' : 'resolution-products.js differs from the kit: run node scripts/kit-products.mjs');
    process.exitCode = next === source ? 0 : 1;
  } else { fs.writeFileSync(TARGET, next); console.log('kit block written'); }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
