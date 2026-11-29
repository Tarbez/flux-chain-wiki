#!/usr/bin/env node
/* =====================================================================
   ARK VENDOR BUILD -- the one way Ark UI code gets into this site.
   ---------------------------------------------------------------------
     npm run sync:ark                      deadark-theme sync-consumer: packs the
                                           Ark UI closure + SDK into .vendor/*.tgz
                                           (sha256-recorded), pins them in
                                           package.json, installs node_modules/@fxn/* and @deadark/*
     node scripts/build-ark-vendor.cjs     builds every output below from
                                           node_modules/@fxn/* and @deadark/* only
     node scripts/build-ark-vendor.cjs --check
                                           builds in memory, writes nothing, exits 1
                                           on any drift (tests/ark-vendor.cjs runs it)

   Outputs (the TARGETS table below is the whole list):
     css/themes.css, scripts/theme-options.js   the SDK CLI (`deadark-theme css --palette defxn` / `themes`):
                                                the one theme sheet, the DEFXN families folded in
     js/ark/vendor/engines.js                   FluxMemoryStore, FluxAnimate, element-style
     js/ark/vendor/backgrounds.js               ArkBackgrounds: one lazy entry per ark-ui background
                                                generator; mount() loads that generator only
     js/ark/vendor/backgrounds/<key>.js         one ark-ui background generator each (7)
     js/settings/panel.js                       the settings popover (scripts/settings-entry.js)
     js/admin/vendor/flux-elements.js           <flux-authorization-dialog> (elements-entry.js)
     js/admin/authorization-view.js             scoped authorization view
     js/ark/local-identity.js                   the local identity session pointer
     js/ark/vendor/ark-kit.js                   ArkKit: the primitives/blocks the site uses
                                                (scripts/ark-kit-entry.js), provenance header,
                                                with the createArkUI runtime (the editor)
     js/ark/vendor/ark-kit-forms.js             the form blocks, registered into the public kit's registry
                                                (scripts/ark-kit-forms-entry.js)
     js/ark/vendor/ark-kit-popover.js           the popover block alone (scripts/ark-kit-popover-entry.js)
     js/ark/vendor/ark-kit-catalog.js           every Ark UI primitive, for the editor's Kit page only (scripts/ark-kit-catalog-entry.js)
     js/ark/vendor/ark-kit-skin.js              the skin layer alone (scripts/ark-kit-skin-entry.js), loaded when a skin is applied
     js/ark/vendor/ark-kit-confirm.js           Ark's modal confirm alone (scripts/ark-kit-confirm-entry.js), loaded when a
                                                card's seal can ask "Wear it" (js/ark/skin-site.js)
     js/ark/vendor/ark-kit-figures.js           the lane and band blocks alone (scripts/ark-kit-figures-entry.js)
     js/ark/vendor/ark-kit-public.js            the same entry with what no block uses refused
                                                (createArkUI, createArkPopover, createArkToggleGroup,
                                                patchArkBlock), the blocks' demo examples dropped and
                                                the prop schemas' editor help/description text
                                                stripped: public pages that render blocks
     js/ark/vendor/ark-kit-live.js              patchArkBlock alone (scripts/ark-kit-live-entry.js):
                                                js/ark/blocks.js loads it on a page's first live
                                                update, so only / and /stats pay for the morph
     js/ark/blocks.js                           the blocks adapter, minified from its commented
                                                source scripts/ark-blocks-adapter.js (a classic
                                                script; no bundling): 6.4 -> 3.9 KB gz per block route
     js/admin/vendor/cms-blocks.js              ArkCmsBlocks: @deadark/sdk/cms's validateCmsArkBlock and
                                                editor fields (scripts/cms-blocks-entry.js) -- the
                                                editor only: it bundles zod (~39 KB gz)
     css/ark-blocks.css                         Ark's static block CSS (dist/ark-ui.blocks.css),
                                                minified by esbuild -- the same rules, selectors and
                                                order, measured 7.5 -> 7.2 KB gz (W3-BUDGET); only
                                                once the synced @fxn/ui ships it; until then
                                                reported as NOT BUILT, never as empty

     js/min/**, js/min/manifest.js, index.html's manifest stamp
                                                the site's page scripts (the ones js/pages/catalog.js lists)
                                                served minified, with source maps: the commented source
                                                stays canonical. Derived from the catalog, not listed
                                                here -- scripts/lib/page-scripts.cjs says which files and
                                                why; `--pages` builds or checks only these (npm run
                                                build:pages / check:pages), `npm run build:ark` does all.
                                                A copy no catalog script builds is deleted (or DRIFT).

   It replaced, on 2026-10-19 (DEFXN polish Wave 0, docs/ux-audit/components.md §5.3):
   scripts/sync-ark.cjs and scripts/sync-ark-backgrounds.cjs (which read
   the hub's shared/ directory -- empty since the 2026-09-23 domain move), and the
   esbuild halves of build-settings.cjs and build-auth.cjs (which read absolute
   design/ paths and borrowed esbuild from design/deadark-sdk/node_modules). Code
   bytes of every pre-existing output were proven identical across the switch; the
   only differences are the two concatenated files' header/source-label comments.

   js/admin/auth.js is NOT built here: it bundles fxn-auth / fxn-auth-client /
   deadark-identity-core from sibling flux/ repos, which are not Ark UI packages and
   are not yet delivered through sync-consumer. scripts/build-auth.cjs still owns it
   (and its distribution to sibling sites); its Ark imports resolve here too.
   ===================================================================== */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const rel = (file) => path.relative(ROOT, file).split(path.sep).join('/');
const packageDir = (name) => path.join(ROOT, 'node_modules', ...name.split('/'));
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const sha512 = (bytes) => 'sha512-' + crypto.createHash('sha512').update(bytes).digest('base64');

/* ---------- provenance: node_modules must be exactly the pinned tarballs ---------- */

/* The files a .tgz holds: { 'src/x.js': Buffer } (npm pack's package/ prefix dropped). ustar headers
   with the prefix field, and pax 'path=' records, which npm pack writes for long names. */
function tarballFiles(tgz) {
  const tar = zlib.gunzipSync(tgz);
  const files = {};
  let pax = null;
  for (let at = 0; at + 512 <= tar.length;) {
    const header = tar.subarray(at, at + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (start, length) => header.subarray(start, start + length).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(field(124, 12).trim() || '0', 8);
    const type = field(156, 1);
    const prefix = field(345, 155);
    const body = tar.subarray(at + 512, at + 512 + size);
    if (type === 'x') {
      const match = /\d+ path=([^\n]*)\n/.exec(body.toString('utf8'));
      pax = match ? match[1] : null;
    } else {
      const name = pax || (prefix ? prefix + '/' : '') + field(0, 100);
      pax = null;
      if (type === '0' || type === '') files[name.replace(/^package\//, '')] = Buffer.from(body);
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

/* Files whose installed bytes differ from the pinned tarball's. Found 2026-10-19: npm leaves a
   file: dependency in place when its version and lock integrity are unchanged, so after a sync
   that repacked the same version (ark-ui 0.2.0, ark-primitives 0.2.0) node_modules kept the OLD
   files while .package-lock.json recorded the NEW tarball's integrity -- the integrity check above
   passed, and ark-kit.js and js/settings/panel.js were built from code the pin did not name. */
function staleInstalledFiles(name, tgz) {
  const files = tarballFiles(tgz);
  return Object.keys(files).filter((file) => {
    const installedFile = path.join(packageDir(name), file);
    return !fs.existsSync(installedFile) || Buffer.compare(fs.readFileSync(installedFile), files[file]) !== 0;
  });
}

/* Every @deadark/* and @fxn/* (FXN UI) dependency pinned as file:.vendor/<tgz>, with the installed copy proven to be
   that tarball: npm records the integrity of what it installed in node_modules/.package-lock.json,
   and the sync recorded the tarball's sha256 in .vendor/<slug>-manifest.json. Building from a
   node_modules that `npm install` has not refreshed would otherwise pass --check against stale
   code while the pinned tarball says something else. The lock alone is not proof (see
   staleInstalledFiles): every installed file is compared with the tarball's bytes too. */
function vendoredPackages() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const installedLock = path.join(ROOT, 'node_modules', '.package-lock.json');
  const installed = fs.existsSync(installedLock) ? JSON.parse(fs.readFileSync(installedLock, 'utf8')).packages || {} : {};
  const problems = [];
  const packages = Object.entries(pkg.dependencies || {})
    .filter(([name, spec]) => (name.startsWith('@deadark/') || name.startsWith('@fxn/')) && typeof spec === 'string' && spec.startsWith('file:.vendor/'))
    .map(([name, spec]) => {
      const tarball = path.join(ROOT, spec.slice('file:'.length));
      const slug = name.replace(/^@/, '').replace(/\//g, '-');
      const manifestPath = path.join(ROOT, '.vendor', slug + '-manifest.json');
      const entry = { name, tarball: rel(tarball), version: null, sha256: null };
      if (!fs.existsSync(tarball)) { problems.push(name + ': pinned ' + entry.tarball + ' is missing; run npm run sync:ark'); return entry; }
      const bytes = fs.readFileSync(tarball);
      entry.sha256 = sha256(bytes);
      const recorded = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;
      if (!recorded) problems.push(name + ': ' + entry.tarball + ' has no .vendor manifest, so nobody can prove where it came from; run npm run sync:ark');
      else if (recorded.sha256 !== entry.sha256) problems.push(name + ': ' + entry.tarball + ' sha256 ' + entry.sha256.slice(0, 12) + ' does not match the recorded ' + String(recorded.sha256).slice(0, 12) + '; run npm run sync:ark');
      const lockEntry = installed['node_modules/' + name];
      if (!lockEntry) problems.push(name + ': not installed in node_modules; run npm install');
      else if (lockEntry.integrity !== sha512(bytes)) problems.push(name + ': node_modules holds a different build than ' + entry.tarball + '; run npm install');
      else {
        entry.version = lockEntry.version;
        const stale = staleInstalledFiles(name, bytes);
        if (stale.length) problems.push(name + ': node_modules/' + name + ' is not the bytes of ' + entry.tarball + ' (' + stale.slice(0, 3).join(', ') + (stale.length > 3 ? ', +' + (stale.length - 3) + ' more' : '') + ') although the install lock says it is; reinstall it: rm -rf node_modules/' + name + ' && npm install');
      }
      return entry;
    });
  if (!packages.some((entry) => entry.name === '@fxn/ui')) problems.push('@fxn/ui is not pinned in package.json dependencies; add "@fxn/ui": "file:.vendor/fxn-ui-<version>.tgz" and run npm run sync:ark');
  return { packages, problems };
}

/* ---------- concatenated classic scripts (no bundler: the sources are dependency-free) ---------- */

function stripModuleSyntax(source) {
  return source.replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
}

function buildEngines() {
  const sources = [
    ['@deadark/flux-state', 'src/store.js'],
    ['@fxn/ui-a11y', 'src/element-style.js'],
    ['@fxn/ui', 'dist/ark-ui.animate.js'],
  ];
  const chunks = sources.map(([name, file]) => {
    const source = fs.readFileSync(path.join(packageDir(name), file), 'utf8');
    return '// Source: ' + name + '/' + file + '\n// SHA256: ' + sha256(source) + '\n' + stripModuleSyntax(source);
  });
  return '/* Generated by scripts/build-ark-vendor.cjs. Do not edit. */\nvar ArkEngines = (function () {\n\'use strict\';\n' +
    chunks.join('\n') +
    '\nreturn { FluxMemoryStore, FluxAnimate, setArkElementStyle, getArkElementStyle, setArkElementStyles, setArkElementHidden };\n})();\n';
}

/* Each generator file declares its own top-level helpers (clamp, svgElement, SVG_NS...) and several
   reuse the same names, so concatenating them into one scope collides (duplicate const is a
   SyntaxError under 'use strict'). Each body gets its own IIFE; only its four named exports cross
   into ArkBackgrounds. */
const BACKGROUND_STYLES = [
  { key: 'deepTide', file: 'ark-ui.backgrounds.js', defaults: 'ARK_BACKGROUND_DEFAULTS', presets: 'ARK_BACKGROUND_PRESETS', createConfig: 'createArkBackgroundConfig', mount: 'mountArkBackground' },
  { key: 'contours', file: 'ark-ui.background-contours.js', defaults: 'ARK_CONTOUR_BACKGROUND_DEFAULTS', presets: 'ARK_CONTOUR_BACKGROUND_PRESETS', createConfig: 'createArkContourBackgroundConfig', mount: 'mountArkContourBackground' },
  { key: 'fabric', file: 'ark-ui.background-fabric.js', defaults: 'ARK_FABRIC_BACKGROUND_DEFAULTS', presets: 'ARK_FABRIC_BACKGROUND_PRESETS', createConfig: 'createArkFabricBackgroundConfig', mount: 'mountArkFabricBackground' },
  { key: 'lattice', file: 'ark-ui.background-lattice.js', defaults: 'ARK_LATTICE_BACKGROUND_DEFAULTS', presets: 'ARK_LATTICE_BACKGROUND_PRESETS', createConfig: 'createArkLatticeBackgroundConfig', mount: 'mountArkLatticeBackground' },
  { key: 'rift', file: 'ark-ui.background-rift.js', defaults: 'ARK_RIFT_BACKGROUND_DEFAULTS', presets: 'ARK_RIFT_BACKGROUND_PRESETS', createConfig: 'createArkRiftBackgroundConfig', mount: 'mountArkRiftBackground' },
  { key: 'tiles', file: 'ark-ui.background-tiles.js', defaults: 'ARK_TILES_BACKGROUND_DEFAULTS', presets: 'ARK_TILES_BACKGROUND_PRESETS', createConfig: 'createArkTilesBackgroundConfig', mount: 'mountArkTilesBackground' },
  { key: 'typefield', file: 'ark-ui.background-typefield.js', defaults: 'ARK_TYPEFIELD_BACKGROUND_DEFAULTS', presets: 'ARK_TYPEFIELD_BACKGROUND_PRESETS', createConfig: 'createArkTypefieldBackgroundConfig', mount: 'mountArkTypefieldBackground' },
];

/* One file per generator, so a page pays only for the style it shows (75,447 bytes for all seven
   before 2026-11-08). Each registers itself in ArkBackgroundGenerators; backgrounds.js is the small
   index that names every key and loads a generator on its first mount. */
function buildBackgroundGenerator(style) {
  const source = fs.readFileSync(path.join(packageDir('@fxn/ui'), 'dist', style.file), 'utf8');
  return '/* type-scale: scaled art (generative backgrounds). Generated by scripts/build-ark-vendor.cjs. Do not edit.\n' +
    '   Source: @fxn/ui/dist/' + style.file + ' sha256 ' + sha256(source) + ' */\n' +
    '(function () {\n\'use strict\';\n' +
    stripModuleSyntax(source) +
    'var registry = window.ArkBackgroundGenerators = window.ArkBackgroundGenerators || {};\n' +
    'registry.' + style.key + ' = { defaults: ' + style.defaults + ', presets: ' + style.presets + ', createConfig: ' + style.createConfig + ', mount: ' + style.mount + ' };\n' +
    '})();\n';
}

/* The index every page loads. mount() returns a handle at once (element, config, update, destroy),
   loads the generator from backgrounds/<key>.js beside this file, then mounts it; destroy() before
   the load finishes cancels the mount. load() resolves the generator itself (defaults, presets). */
function buildBackgrounds() {
  return '/* Generated by scripts/build-ark-vendor.cjs. Do not edit. One lazy entry per @fxn/ui background generator. */\n' +
    'var ArkBackgrounds = (function () {\n' +
    '\'use strict\';\n' +
    'var current = document.currentScript, base = current && current.src ? current.src.replace(/[^/]*$/, \'\') : \'js/ark/vendor/\';\n' +
    'var loading = {};\n' +
    'function load(key) {\n' +
    '  if (!loading[key]) loading[key] = new Promise(function (resolve, reject) {\n' +
    '    var tag = document.createElement(\'script\');\n' +
    '    tag.src = base + \'backgrounds/\' + key + \'.js\';\n' +
    '    tag.onload = function () { var found = window.ArkBackgroundGenerators && window.ArkBackgroundGenerators[key]; if (found) resolve(found); else reject(new Error(\'background \' + key + \': \' + tag.src + \' loaded but did not register it; rebuild with node scripts/build-ark-vendor.cjs\')); };\n' +
    '    tag.onerror = function () { delete loading[key]; reject(new Error(\'background \' + key + \': \' + tag.src + \' did not load; it must be served beside backgrounds.js\')); };\n' +
    '    document.head.appendChild(tag);\n' +
    '  });\n' +
    '  return loading[key];\n' +
    '}\n' +
    'function lazy(key) {\n' +
    '  return {\n' +
    '    load: function () { return load(key); },\n' +
    '    mount: function (host, input) {\n' +
    '      var real = null, dead = false, queued = [];\n' +
    '      load(key).then(function (generator) {\n' +
    '        if (dead) return;\n' +
    '        real = generator.mount(host, input);\n' +
    '        queued.forEach(function (next) { real.update(next); });\n' +
    '      }, function (error) { console.error(error); });\n' +
    '      return {\n' +
    '        element: host,\n' +
    '        get config() { return real ? real.config : null; },\n' +
    '        update: function (next) { if (real) return real.update(next); queued.push(next); return null; },\n' +
    '        destroy: function () { dead = true; if (real) real.destroy(); }\n' +
    '      };\n' +
    '    }\n' +
    '  };\n' +
    '}\n' +
    'return { ' + BACKGROUND_STYLES.map((s) => s.key + ': lazy(\'' + s.key + '\')').join(', ') + ' };\n' +
    '})();\n';
}

/* ---------- SDK theme, through the SDK CLI (AGENTS.md: theme behaviour comes from the SDK) ---------- */

const THEME_CLI = () => path.join(packageDir('@deadark/sdk'), 'bin', 'deadark-theme.mjs');
/* --type-scale fxn (@deadark/sdk 0.2.54+): the SDK's --type-* roles alias the FXN scale's --fs-* steps, which
   the SDK itself defines from 0.2.56 (owner ruling 2026-11-05, PRODUCT-DESIGN-LAWS laws 78-83).
   --palette defxn (0.2.56+): the five DEFXN families folded into this one sheet, which replaced
   css/flux-themes.css and scripts/build-flux-themes.cjs on 2026-11-08. Built once per run. */
let themeCss = null;
function buildThemeCss() {
  if (!themeCss) themeCss = execFileSync(process.execPath, [THEME_CLI(), 'css', '--type-scale', 'fxn', '--palette', 'defxn']);
  return themeCss;
}

/* The tokens the SDK sheet defines, read from the sheet itself. */
let sdkTokens = null;
function sdkTokenNames() {
  if (!sdkTokens) sdkTokens = new Set([...buildThemeCss().toString().matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  return sdkTokens;
}

/* var(--x, fallback) -> var(--x) for every --x the SDK sheet defines: a vendored sheet then reads the
   live theme only, never a stale copy of an old SDK value. A token the SDK does not define keeps its
   fallback, because without one the property would be invalid. Fallbacks may nest parentheses. */
function bareSdkVars(css) {
  const names = sdkTokenNames();
  let out = '', i = 0;
  while (i < css.length) {
    const at = css.indexOf('var(--', i);
    if (at < 0) { out += css.slice(i); break; }
    out += css.slice(i, at);
    const comma = css.slice(at + 4).search(/[,)]/) + at + 4;
    const name = css.slice(at + 4, comma).trim();
    if (css[comma] !== ',' || !names.has(name)) { out += css.slice(at, comma + 1); i = comma + 1; continue; }
    let depth = 1, j = comma + 1;
    for (; j < css.length && depth; j += 1) { if (css[j] === '(') depth += 1; else if (css[j] === ')') depth -= 1; }
    if (depth) throw new Error('bareSdkVars: unclosed var( at offset ' + at + '; the vendored sheet is malformed, so it cannot be rewritten safely');
    out += 'var(' + name + ')';
    i = j;
  }
  return out;
}

/* The site's palette ids, from the SDK's role-ladder module (@deadark/sdk/theme): the published
   names, in family order, and the map from the old stored keys (ghost, glacier, ...) that the
   settings panel reads once and writes forward. Nothing here is curated by hand. */
function buildThemeOptions() {
  const script = "import('@deadark/sdk/theme').then((sdk)=>{const f=sdk.DEADARK_ROLE_LADDER_FAMILIES;" +
    "console.log(JSON.stringify({options:f.flatMap((x)=>[sdk.getDeadArkRoleLadderPublishedName(x,'dark'),sdk.getDeadArkRoleLadderPublishedName(x,'light')])," +
    "legacy:sdk.DEADARK_ROLE_LADDER_LEGACY_TO_PUBLISHED}));})";
  const { options, legacy } = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', cwd: ROOT }));
  return '// Generated from the SDK role-ladder palettes (@deadark/sdk/theme getDeadArkRoleLadderPublishedName).\n' +
    'export default ' + JSON.stringify(options) + ';\n' +
    '// Old stored key -> published id, for READING a visitor\'s earlier choice only.\n' +
    'export const legacyThemeIds = ' + JSON.stringify(legacy) + ';\n';
}

/* ---------- esbuild bundles (classic IIFE scripts) ---------- */

// The page's one element-style registry is ArkEngines (engines.js); bundles that sit beside it
// must reuse it instead of carrying a second copy that hands out colliding dynamic ids.
const SHARED_STYLE_REGISTRY = { '@fxn/ui-a11y/element-style': './scripts/ark-style-bridge.js' };

/* Module replacements: swap one module of a synced @deadark package for a local stand-in, for an
   import written as a relative path inside that package's dist -- which `alias` (package paths
   only) cannot reach. Strips: drop named string members (`help: "..."`, `description: "..."`)
   from the modules a pattern names. Both need an esbuild plugin, and esbuild runs plugins only in
   its async API, so such a bundle is built in a child process and returned synchronously like
   every other. */
// The public kit drops the blocks' demo examples (scripts/ark-blocks-no-examples.js says why).
const PUBLIC_KIT_REPLACEMENTS = [{ pattern: '[\\\\/]blocks[\\\\/]examples\\.js$', within: '@fxn/ui', file: 'scripts/ark-blocks-no-examples.js' }];
/* The public kit strips the prop schemas' editor text from the block modules: `help` (shown next
   to a field in the editor, and quoted in a refusal's remedy) and a block's `description` (the
   Library row). Public pages only render; the validation shape (kind, required, maxLength, enum
   values, labels -- a refusal's failure and needs) stays whole. Measured 2026-10-19 (W3-BUDGET,
   gzip -9): 78 help + 21 description strings, 6.3 KB raw, 2.1 KB gz of a 26.9 KB public kit. The
   member must be a double-quoted string (tsc's output form) that opens an object or follows a
   comma, so `description: { kind: "text" }` (a prop named description) and `props.description`
   in render code are untouched. The full kit keeps every word.
   A block's `parts` list (its part names, for the editor's Library and describeArkBlocks; the
   grid blocks derive theirs with a `get parts()` over the item block's) goes too: no renderer,
   validator or site script reads a block definition's `parts` -- the rendered parts are the
   data-ark-part attributes, set by the render code. Measured 2026-10-28 (gzip -9, @fxn/ui
   0.2.56): 396 B gz of the public kit (24,893 -> 24,497), which ark-ui 0.2.42-0.2.56 had grown by 236 B (card
   actions, icon buttons). A list is stripped only when it is a literal of plain strings, and a
   getter only when it returns one array, so a spread like `parts: ARK_FIELD_PARTS` stays. */
// `member` is the regex source (data, not code: the child build gets it through JSON, so its
// backslashes survive); its two groups keep the opener and its whitespace.
const stripMember = (keys, lists) => '(^|[{,])(\\s*)(?:(?:' + keys.join('|') + '):\\s*"(?:[^"\\\\\\n]|\\\\.)*"' +
  '|(?:' + lists.join('|') + '):\\s*\\[(?:\\s*"[a-z0-9-]+"\\s*,?)*\\s*\\]' +
  '|(?://[^\\n]*\\s*)*get (?:' + lists.join('|') + ')\\(\\)\\s*\\{\\s*return\\s*\\[[^\\]{}]*\\];?\\s*\\})\\s*,?';
const PUBLIC_KIT_STRIPS = [{ pattern: '[\\\\/]ark-ui[\\\\/]dist[\\\\/]blocks[\\\\/][a-z-]+\\.js$', member: stripMember(['help', 'description'], ['parts']) }];

const REPLACING_BUILD = `
const esbuild = require(process.argv[1]);
const fs = require('node:fs');
const path = require('node:path');
const { options, replacements, strips, root } = JSON.parse(process.argv[2]);
options.plugins = [{ name: 'replace-modules', setup(build) {
  for (const r of replacements || []) {
    const within = path.join('node_modules', ...r.within.split('/'));
    build.onResolve({ filter: new RegExp(r.pattern) }, (args) => (args.importer.includes(within) ? { path: path.join(root, r.file) } : undefined));
  }
  for (const s of strips || []) {
    const member = new RegExp(s.member, 'g');
    build.onLoad({ filter: new RegExp(s.pattern) }, (args) => ({ contents: fs.readFileSync(args.path, 'utf8').replace(member, '$1$2'), loader: 'js' }));
  }
} }];
esbuild.build(options).then((result) => process.stdout.write(Buffer.from(result.outputFiles[0].contents)), (error) => { console.error(error); process.exit(1); });
`;

function bundle({ entry, globalName, legalComments, alias, banner, replacements, strips, define }) {
  const esbuild = require('esbuild');
  const options = {
    absWorkingDir: ROOT,
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    minify: true,
    write: false,
    logLevel: 'warning',
    ...(globalName ? { globalName } : {}),
    ...(legalComments ? { legalComments } : {}),
    ...(alias ? { alias } : {}),
    ...(banner ? { banner: { js: banner } } : {}),
    ...(define ? { define } : {}),
    outfile: path.join(ROOT, 'ark-vendor.out.js'), // never written (write: false); names the output
  };
  if ((replacements && replacements.length) || (strips && strips.length)) {
    return Buffer.from(toFxnScale(execFileSync(process.execPath, ['-e', REPLACING_BUILD, require.resolve('esbuild'), JSON.stringify({ options, replacements, strips, root: ROOT })], { maxBuffer: 1 << 26 }), entry + '.js'));
  }
  return Buffer.from(toFxnScale(Buffer.from(esbuild.buildSync(options).outputFiles[0].contents), entry + '.js'));
}

/* A site classic script served minified (the blocks adapter): esbuild renames local names only --
   every property, string, global (ArkUI, ArkKit, ArkKitLive) and data-ark-* name stays as written.
   target es2018: the floor the page loader itself already needs (async functions, for...of), so
   the minifier never introduces newer syntax than the site already ships. */
function minifyClassicScript(source, from) {
  const esbuild = require('esbuild');
  const code = esbuild.transformSync(fs.readFileSync(path.join(ROOT, source), 'utf8'), { loader: 'js', minify: true, legalComments: 'none', target: 'es2018' }).code;
  return '/* Generated by scripts/build-ark-vendor.cjs from ' + source + ' (minified). Do not edit: edit ' + source + ', then npm run build:ark. */\n' + code;
}

/* ---------- the FXN type and spacing scales: every Ark size onto 7/11/18/29/47/76, every px gap onto --sp-* ---------- */
/* Ark UI keeps the Dead Ark sizes (rem steps, its own clamps), and the Dead Ark surfaces keep them. On this site
   every size is a step of the one FXN scale, so each output Ark reaches here is moved onto it at vendoring, by the
   kit's own fixer (assets/kit/type-scale.mjs, synced from flux/defxn-product-kit; its mapping is dated in the
   kit README). A var(--type-*) is read through the SDK's FXN preset, the role's step. Background generators are
   artwork and are left as drawn. */
let typeScale = null;
const TYPE_ROLES = () => Object.fromEntries([...buildThemeCss().toString().matchAll(/(--type-[\w-]+)\s*:\s*([^;}\n]+)/g)].map((m) => [m[1], m[2].trim()]));
function toFxnScale(bytes, out) {
  if (!typeScale) typeScale = { fixer: require(path.join(ROOT, 'assets', 'kit', 'type-scale.mjs')), space: require(path.join(ROOT, 'assets', 'kit', 'space-scale.mjs')), roles: TYPE_ROLES() };
  const text = Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes);
  /* and every padding, margin and gap px onto the spacing scale (assets/kit/space-scale.mjs), the one spacing rule */
  return typeScale.space.fixSpacing(typeScale.fixer.fixText(text, out, typeScale.roles).text).text;
}

/* Ark's block stylesheet, minified (esbuild's CSS minifier: whitespace and shorthand only; every
   selector, rule and order kept), behind a one-line provenance header. tests/ark-vendor.cjs proves
   css/ark-blocks.css is exactly this transform of the synced package's file. */
function minifyBlocksCss(source, version) {
  const esbuild = require('esbuild');
  const css = esbuild.transformSync(source, { loader: 'css', minify: true, legalComments: 'none' }).code;
  return '/* @fxn/ui@' + version + ' ' + ARK_BLOCKS_CSS_SOURCE + ', minified by scripts/build-ark-vendor.cjs, sizes on the FXN type scale, SDK tokens read bare, the paint of every Ark class the mech map dresses left out. Do not edit; styles live in ark-ui blocks/styles.ts. */\n' + leaveOutKitPaint(bareSdkVars(toFxnScale(css, 'ark-blocks.css')));
}

/* THE MECH KIT DRESSES SOME ARK PARTS (2026-11-13). js/ark/mech-map.js gives Ark's button, field control and confirm panel the kit's parts
   (assets/kit/defxn-mech.css), whose paint is drawn at no weight; Ark's own rules for those classes are class weight and would win. So the
   paint of every rule whose subject is such a class leaves this file (never load old work next to new): its ground, edge, corner, shadow, ink,
   transform and filter. Place, size, type and focus outline stay Ark's. The classes are FOUND in the map (each row that starts with an Ark
   class), never listed here, so a new Ark row is covered on the next build. */
const KIT_PAINT = /^(?:background(?:-color|-image)?|border(?:-(?:top|right|bottom|left))?(?:-(?:color|style|width))?|border-radius|box-shadow|color|transform|filter)$/;
function mechMappedArkClasses() {
  const map = fs.readFileSync(path.join(ROOT, 'js', 'ark', 'mech-map.js'), 'utf8');
  const rows = [...map.matchAll(/\[\s*'([^']+)'\s*,\s*'mx-[^']*'\s*\]/g)].map((m) => m[1]);
  if (!rows.length) throw new Error('js/ark/mech-map.js holds no [selector, kit classes] rows. Needed: the mech map, to know which Ark classes the kit dresses. Remedy: restore the ROWS table.');
  const found = new Set();
  for (const row of rows) for (const part of row.split(',')) { const m = /^\s*\.(ark-[\w-]+)/.exec(part); if (m) found.add(m[1]); }
  return [...found];
}
function splitTop(text, ch) {   /* split on ch outside (), [] and quotes */
  const out = []; let depth = 0, quote = '', start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c; else if (c === '(' || c === '[') depth++; else if (c === ')' || c === ']') depth--;
    else if (c === ch && depth === 0) { out.push(text.slice(start, i)); start = i + 1; }
  }
  out.push(text.slice(start)); return out;
}
function leaveOutKitPaint(css) {
  const classes = mechMappedArkClasses();
  /* a rule's subject is dressed when its last compound names a mapped class, or when it names no class at all and an earlier compound
     names one: `.ark-table__table th` and `.ark-steps [data-state=done]:before` paint the insides of a dressed part, which the kit draws
     (2026-11-13: the table's cells and the steps' posts kept Ark's lines under the kit's) */
  const named = (part) => classes.some((c) => new RegExp('\\.' + c + '(?![\\w-])').test(part));
  const subject = (sel) => {
    const parts = sel.replace(/::?[\w-]+(\([^)]*\))?/g, (p) => (/^::/.test(p) ? '\u0000' : p)).split(/[\s>+~]+/).filter(Boolean);
    const last = parts[parts.length - 1] || '';
    if (last.includes('\u0000')) return false;
    if (named(last)) return true;
    return !/\.[\w-]/.test(last.replace(/:(?:not|is|where|has)\([^)]*\)/g, '')) && parts.slice(0, -1).some(named);
  };
  const walk = (text) => {
    let out = '', i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) { out += text.slice(i); break; }
      const head = text.slice(i, open);
      let depth = 1, j = open + 1, quote = '';
      for (; j < text.length && depth; j++) { const c = text[j]; if (quote) { if (c === '\\') j++; else if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '{') depth++; else if (c === '}') depth--; }
      const body = text.slice(open + 1, j - 1);
      if (/^\s*@(media|supports|container|layer)\b/.test(head)) out += head + '{' + walk(body) + '}';
      else if (/^\s*@/.test(head)) out += head + '{' + body + '}';
      else {
        const sels = splitTop(head, ','), mapped = sels.filter(subject), rest = sels.filter((s) => !subject(s));
        if (!mapped.length) out += head + '{' + body + '}';
        else {
          if (rest.length) out += rest.join(',') + '{' + body + '}';
          const kept = splitTop(body, ';').filter((d) => { const name = d.split(':')[0].trim().toLowerCase(); return name && !KIT_PAINT.test(name); });
          if (kept.length) out += mapped.join(',') + '{' + kept.join(';') + '}';
        }
      }
      i = j;
    }
    return out;
  };
  return walk(css);
}

// The public kit leaves out what no block uses (the createArkUI runtime, the popover and toggle
// group the editor drives) and the live morph only / and /stats use (its own chunk,
// js/ark/vendor/ark-kit-live.js); a page that calls one is told what to load (R2 budget).
const PUBLIC_KIT_REFUSES = {
  '@fxn/ui/runtime': './scripts/ark-kit-public-refused.js',
  '@fxn/ui-primitives/dialog': './scripts/ark-kit-public-refused.js',
  '@fxn/ui-primitives/toggle': './scripts/ark-kit-public-refused.js',
  '@fxn/ui/blocks/patch': './scripts/ark-kit-public-refused.js',
  '@fxn/ui/blocks/confirm': './scripts/ark-kit-public-refused.js',
  // The public kit's registry is ark-ui's CORE (21 blocks); the form blocks are js/ark/vendor/ark-kit-forms.js.
  // esbuild matches the longest alias, so the two entries above keep their own targets.
  '@fxn/ui/blocks': '@fxn/ui/blocks/core',
};
// scripts/ark-kit-entry.js exports PUBLIC_KIT from this constant: js/ark/blocks.js reads it.
const KIT_DEFINE = (isPublic) => ({ __ARK_KIT_PUBLIC__: String(isPublic) });

function arkKitBanner(packages, variant) {
  // The public kit is paid for by every visitor of a block route: its header names ark-ui's version
  // and where the rest is recorded (package.json pins every package; sha256 in
  // .vendor/<slug>-manifest.json; tests/ark-vendor.cjs proves the bytes). Measured 2026-10-19:
  // the full list cost 0.26 KB gz of it, this line 0.08 (W3-BUDGET).
  if (variant) {
    const arkUi = packages.find((p) => p.name === '@fxn/ui') || {};
    return '/* Generated by scripts/build-ark-vendor.cjs from scripts/ark-kit-entry.js (' + variant + '). Do not edit.\n' +
      ' * @fxn/ui@' + arkUi.version + ' and its closure as pinned in package.json (npm run sync:ark; sha256 in .vendor/*-manifest.json). */';
  }
  const lines = packages.map((p) => ' *   ' + p.name + '@' + p.version + '  ' + p.tarball + '  sha256 ' + p.sha256);
  return '/* Generated by scripts/build-ark-vendor.cjs from scripts/ark-kit-entry.js. Do not edit.\n' +
    ' * Built only from these synced packages (npm run sync:ark):\n' + lines.join('\n') + '\n */';
}

/* ---------- the target table ---------- */

const ARK_BLOCKS_CSS_SOURCE = 'dist/ark-ui.blocks.css';
/* The chart, nav and status blocks' sheet (@fxn/ui 0.2.43+), apart from the base sheet so a route that renders
   none of them never downloads it (the Kit, /kit, lists it). Its nav icons are CSS masks at ../icons/ark/<name>.svg,
   relative to the package's dist/: each one it names is copied to assets/ark-icons/ (a folder every host already
   serves) and the URL is rewritten to match, so the icon set is derived from the sheet, never listed here. */
const ARK_BLOCK_GROUPS_CSS_SOURCE = 'dist/ark-ui.blocks-groups.css';
function blockGroupTargets(packages) {
  const dir = packageDir('@fxn/ui'), file = path.join(dir, ARK_BLOCK_GROUPS_CSS_SOURCE);
  const version = (packages.find((p) => p.name === '@fxn/ui') || {}).version;
  if (!fs.existsSync(file)) return [{ out: 'css/ark-blocks-groups.css', notBuilt: '@fxn/ui ' + version + ' ships no ' + ARK_BLOCK_GROUPS_CSS_SOURCE + ' (it arrived in 0.2.43)' }];
  const source = fs.readFileSync(file, 'utf8'), icons = new Set();
  const rewritten = source.replace(/url\((["']?)\.\.\/icons\/ark\/([a-z0-9-]+)\.svg\1\)/g, (_m, q, name) => { icons.add(name); return 'url(' + q + '../assets/ark-icons/' + name + '.svg' + q + ')'; });
  const esbuild = require('esbuild');
  const css = esbuild.transformSync(rewritten, { loader: 'css', minify: true, legalComments: 'none' }).code;
  const header = '/* @fxn/ui@' + version + ' ' + ARK_BLOCK_GROUPS_CSS_SOURCE + ', minified by scripts/build-ark-vendor.cjs, icon URLs pointed at assets/ark-icons/, sizes on the FXN type scale. Do not edit; styles live in ark-ui blocks/charts.ts, nav.ts and status.ts. */\n';
  return [{ out: 'css/ark-blocks-groups.css', build: () => header + bareSdkVars(toFxnScale(css, 'ark-blocks-groups.css')) }].concat(Array.from(icons).sort().map((name) => {
    const svg = path.join(dir, 'icons', 'ark', name + '.svg');
    return fs.existsSync(svg) ? { out: 'assets/ark-icons/' + name + '.svg', build: () => fs.readFileSync(svg) } : { out: 'assets/ark-icons/' + name + '.svg', notBuilt: 'the sheet names icons/ark/' + name + '.svg and @fxn/ui ' + version + ' does not ship it' };
  }));
}

function targets(packages) {
  const blocksCss = path.join(packageDir('@fxn/ui'), ARK_BLOCKS_CSS_SOURCE);
  // Order matters: scripts/theme-options.js is an input of the settings bundle, so it is written
  // before js/settings/panel.js is built from it.
  return [
    { out: 'css/themes.css', build: buildThemeCss },
    { out: 'scripts/theme-options.js', build: buildThemeOptions },
    { out: 'js/ark/vendor/engines.js', build: buildEngines },
    { out: 'js/ark/vendor/backgrounds.js', build: buildBackgrounds },
    ...BACKGROUND_STYLES.map((style) => ({ out: 'js/ark/vendor/backgrounds/' + style.key + '.js', build: () => buildBackgroundGenerator(style) })),
    { out: 'js/settings/panel.js', build: () => bundle({ entry: 'scripts/settings-entry.js', alias: SHARED_STYLE_REGISTRY }) },
    { out: 'js/admin/vendor/flux-elements.js', build: () => bundle({ entry: 'scripts/elements-entry.js', globalName: 'ArkFluxElements', legalComments: 'none' }) },
    { out: 'js/admin/authorization-view.js', build: () => bundle({ entry: 'scripts/authorization-view-entry.js', globalName: 'ArkAuthorizationView', legalComments: 'none' }) },
    { out: 'js/ark/local-identity.js', build: () => bundle({ entry: 'scripts/local-identity-entry.js', globalName: 'ArkLocalIdentityBuild', legalComments: 'none' }) },
    { out: 'js/ark/vendor/ark-kit.js', build: () => bundle({ entry: 'scripts/ark-kit-entry.js', globalName: 'ArkKit', legalComments: 'none', alias: SHARED_STYLE_REGISTRY, define: KIT_DEFINE(false), banner: arkKitBanner(packages) }) },
    // The same entry for public pages: createArkUI, createArkPopover, createArkToggleGroup, patchArkBlock refused, not bundled;
    // examples and editor help stripped (R2 budget).
    { out: 'js/ark/vendor/ark-kit-public.js', build: () => bundle({ entry: 'scripts/ark-kit-entry.js', globalName: 'ArkKit', legalComments: 'none', alias: Object.assign({}, SHARED_STYLE_REGISTRY, PUBLIC_KIT_REFUSES), replacements: PUBLIC_KIT_REPLACEMENTS, strips: PUBLIC_KIT_STRIPS, define: KIT_DEFINE(true), banner: arkKitBanner(packages, 'public: createArkUI, createArkPopover, createArkToggleGroup, patchArkBlock refused; block examples and editor help dropped') }) },
    // The form blocks alone (ark-ui blocks/forms), registered into the public kit's registry by a page that takes input.
    { out: 'js/ark/vendor/ark-kit-forms.js', build: () => bundle({ entry: 'scripts/ark-kit-forms-entry.js', globalName: 'ArkKitForms', legalComments: 'none', strips: PUBLIC_KIT_STRIPS, banner: '/* Generated by scripts/build-ark-vendor.cjs from scripts/ark-kit-forms-entry.js (@fxn/ui@' + (packages.find((p) => p.name === '@fxn/ui') || {}).version + ' blocks/forms; editor help dropped). Do not edit. */' }) },
    // The popover block alone (ark-ui blocks/popover), for a page that floats one panel and takes no input.
    { out: 'js/ark/vendor/ark-kit-popover.js', build: () => bundle({ entry: 'scripts/ark-kit-popover-entry.js', globalName: 'ArkKitPopover', legalComments: 'none', strips: PUBLIC_KIT_STRIPS, banner: '/* Generated by scripts/build-ark-vendor.cjs from scripts/ark-kit-popover-entry.js (@fxn/ui@' + (packages.find((p) => p.name === '@fxn/ui') || {}).version + ' blocks/popover; editor help dropped). Do not edit. */' }) },
    // The lane and band blocks alone (ark-ui blocks/figures), for the pages that draw a manifest figure.
    { out: 'js/ark/vendor/ark-kit-figures.js', build: () => bundle({ entry: 'scripts/ark-kit-figures-entry.js', globalName: 'ArkKitFigures', legalComments: 'none', strips: PUBLIC_KIT_STRIPS, banner: '/* Generated by scripts/build-ark-vendor.cjs from scripts/ark-kit-figures-entry.js (@fxn/ui@' + (packages.find((p) => p.name === '@fxn/ui') || {}).version + ' blocks/figures; editor help dropped). Do not edit. */' }) },
    // Every block's own example props, loaded only by /palette's Parts tab (js/pages/palette.js).
    { out: 'js/ark/vendor/ark-kit-examples.js', build: () => bundle({ entry: 'scripts/ark-kit-examples-entry.js', globalName: 'ArkKitExamples', legalComments: 'none', banner: '/* Generated by scripts/build-ark-vendor.cjs from scripts/ark-kit-examples-entry.js (@fxn/ui@' + (packages.find((p) => p.name === '@fxn/ui') || {}).version + ' blocks/examples). Do not edit. */' }) },
    // Ark's modal confirm alone, loaded only when a card's seal can ask "Wear it" (js/ark/skin-site.js).
    { out: 'js/ark/vendor/ark-kit-confirm.js', build: () => bundle({ entry: 'scripts/ark-kit-confirm-entry.js', globalName: 'ArkKitConfirm', legalComments: 'none', banner: '/* Generated by scripts/build-ark-vendor.cjs from scripts/ark-kit-confirm-entry.js (@fxn/ui@' + (packages.find((p) => p.name === '@fxn/ui') || {}).version + ' blocks/confirm). Do not edit. */' }) },
    // Every Ark UI primitive, for the editor's Kit page only (js/pages/kit.js; More > Kit). No public route lists it.
    { out: 'js/ark/vendor/ark-kit-catalog.js', build: () => bundle({ entry: 'scripts/ark-kit-catalog-entry.js', globalName: 'ArkKitCatalog', legalComments: 'none', alias: SHARED_STYLE_REGISTRY, banner: '/* Generated by scripts/build-ark-vendor.cjs from scripts/ark-kit-catalog-entry.js (@fxn/ui@' + (packages.find((p) => p.name === '@fxn/ui') || {}).version + ' primitives; the editor Kit page only). Do not edit. */' }) },
    // The skin layer alone (NFT skins), loaded only when a skin is applied (js/ark/skin-site.js).
    { out: 'js/ark/vendor/ark-kit-skin.js', build: () => bundle({ entry: 'scripts/ark-kit-skin-entry.js', globalName: 'ArkKitSkin', legalComments: 'none', banner: '/* Generated by scripts/build-ark-vendor.cjs from scripts/ark-kit-skin-entry.js (@fxn/ui/skin). Do not edit. */' }) },
    // The live morph alone, for js/ark/blocks.js to load on a page's first live update.
    { out: 'js/ark/vendor/ark-kit-live.js', build: () => bundle({ entry: 'scripts/ark-kit-live-entry.js', globalName: 'ArkKitLive', legalComments: 'none', banner: '/* Generated by scripts/build-ark-vendor.cjs from scripts/ark-kit-live-entry.js (@fxn/ui@' + (packages.find((p) => p.name === '@fxn/ui') || {}).version + ' blocks/patch). Do not edit. */' }) },
    // The blocks adapter every block route loads (ArkUI.blockScripts), served minified from its commented source.
    { out: 'js/ark/blocks.js', build: () => minifyClassicScript('scripts/ark-blocks-adapter.js') },
    // The editor's block check and prop-editor fields (@deadark/sdk/cms). Admin-only: it
    // bundles zod (~39 KB gz), which the public site, rendering only, never needs.
    { out: 'js/admin/vendor/cms-blocks.js', build: () => bundle({ entry: 'scripts/cms-blocks-entry.js', globalName: 'ArkCmsBlocks', legalComments: 'none' }) },
    fs.existsSync(blocksCss)
      ? { out: 'css/ark-blocks.css', build: () => minifyBlocksCss(fs.readFileSync(blocksCss, 'utf8'), (packages.find((p) => p.name === '@fxn/ui') || {}).version) }
      : { out: 'css/ark-blocks.css', notBuilt: '@fxn/ui ' + (packages.find((p) => p.name === '@fxn/ui') || {}).version + ' ships no ' + ARK_BLOCKS_CSS_SOURCE + ' yet (components.md Wave 1, U1)' },
    ...blockGroupTargets(packages),
  ];
}

/* The page scripts served minified (js/min/*, its manifest, and the manifest's stamp in index.html):
   scripts/lib/page-scripts.cjs derives the files from the catalog and builds them. They need esbuild
   and the site's own source only -- not the pinned Ark packages -- so `--pages` builds or checks
   just these (npm run build:pages / check:pages) without the provenance proof. */
function pageTargets() {
  const pages = require('./lib/page-scripts.cjs');
  const plan = pages.plan(ROOT);
  for (const item of plan.exempt) console.log('[build-ark-vendor] served as written ' + item.script + ': ' + item.exempt);
  return { targets: plan.outputs.map((output) => ({ out: output.out, build: () => output.bytes })), orphans: pages.orphans(ROOT, plan.outputs) };
}

function main() {
  const check = process.argv.includes('--check');
  const pagesOnly = process.argv.includes('--pages');
  let packages = [];
  if (!pagesOnly) {
    const proof = vendoredPackages();
    if (proof.problems.length) {
      for (const problem of proof.problems) console.error('[build-ark-vendor] ' + problem);
      process.exit(1);
    }
    packages = proof.packages;
  }
  let drift = 0;
  const pages = pageTargets();
  for (const target of (pagesOnly ? [] : targets(packages)).concat(pages.targets)) {
    const file = path.join(ROOT, target.out);
    if (target.notBuilt) {
      // Absent is not empty: say what is missing instead of writing a zero-byte stylesheet.
      if (fs.existsSync(file)) { console.error('[build-ark-vendor] DRIFT ' + target.out + ': exists, but its source is gone -- ' + target.notBuilt); drift += 1; }
      else console.log('[build-ark-vendor] not built ' + target.out + ': ' + target.notBuilt);
      continue;
    }
    const bytes = Buffer.from(target.build());
    const current = fs.existsSync(file) ? fs.readFileSync(file) : null;
    const same = current !== null && Buffer.compare(current, bytes) === 0;
    if (check) {
      if (same) console.log('[build-ark-vendor] ok ' + target.out);
      else { console.error('[build-ark-vendor] DRIFT ' + target.out + (current === null ? ' (missing)' : ' (differs from a fresh build)') + '; run node scripts/build-ark-vendor.cjs'); drift += 1; }
      continue;
    }
    if (!same) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes); }
    console.log('[build-ark-vendor] ' + (same ? 'unchanged ' : 'wrote ') + target.out + ' (' + bytes.length + ' bytes, sha256 ' + sha256(bytes).slice(0, 12) + ')');
  }
  // A copy no output names (its script left the catalog, or became exempt) would be served stale forever.
  for (const orphan of pages.orphans) {
    if (check) { console.error('[build-ark-vendor] DRIFT ' + orphan + ': no catalog script builds it; run node scripts/build-ark-vendor.cjs'); drift += 1; }
    else { fs.unlinkSync(path.join(ROOT, orphan)); console.log('[build-ark-vendor] removed ' + orphan + ' (no catalog script builds it)'); }
  }
  /* The shell chunks (scripts/build-shell.cjs, js/bundle/shell-<n>.js) are built from index.html's shell-sources template
     AFTER the min manifest's stamp above is written into that template, so the live region carries the new stamp. Last, and
     it touches nothing under js/min. */
  try {
    drift += require('./build-shell.cjs').build({ check, log: console.log });
  } catch (error) {
    console.error('[build-ark-vendor] shell bundle: ' + (error && error.message || error));
    drift += 1;
  }
  if (check && drift) {
    console.error('[build-ark-vendor] ' + drift + ' output(s) drifted from their sources');
    process.exit(1);
  }
}

module.exports = { vendoredPackages, targets, tarballFiles, staleInstalledFiles, minifyBlocksCss };

if (require.main === module) main();
