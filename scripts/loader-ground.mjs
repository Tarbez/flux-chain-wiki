#!/usr/bin/env node
/* THE LOADER'S FIRST PAINT, derived (2026-11-11; fxn-3d docs/design/direction/portal-101/NOTES.md "The load board and the home hero": "The first paint
   needs no 3D engine: frame 1 drawn in inline CSS and SVG from the plaza camera's own projection, with no layout shift"). Layer: app (a build step of the
   site's shell).

   What it does. It reads the load camera (LOAD_CAM) and the plaza's centre from fxn-3d world/portal101/geometry.mjs, projects the empty ground through
   that camera the way the studio does (engine/render/math.mjs eyeOf and view; engine/runtime/anim-sample.mjs fovOf: a 24 mm tall film), and writes the
   result into index.html between <!-- loader-ground:begin --> and <!-- loader-ground:end -->: one inline SVG (the floor rings, the floor lines, the low
   disc, and the cover that leaves only the plaza in sight: "THE COVER" below) and one inline style with the bar's place. Nothing is typed by hand in index.html: change the camera or the ground there and run this again.

   The picture's units. The studio's camera keeps its vertical angle, and world/site-view draws a view narrower than MIN_ASPECT at that aspect, scaled to
   the width. So the SVG's viewBox is MIN_ASPECT x 1 of the frame's height, centred, with preserveAspectRatio "xMidYMid meet" and overflow visible: at
   every window size a point lands where the studio draws it, and a resize needs no script.

   The ground's measures. geometry.mjs may export LOAD_GROUND = { rings: [radius m, ...], disc: { r, h }, lines: [[[x, z], ...], ...] } (metres from
   the plaza's centre on the floor). Until it does, GROUND_DEFAULT below stands in: it is read off world/portal101/plaza.mjs (RINGS, DAIS) and the
   approved load board, and the hand-off's measured difference says how far it is from the frame the studio draws.

   Run: node scripts/loader-ground.mjs [--check]   (--check writes nothing and fails when index.html differs) */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INDEX = path.join(ROOT, 'index.html');
const GEOMETRY = path.resolve(ROOT, '../fxn-3d/world/portal101/geometry.mjs');
const BEGIN = '<!-- loader-ground:begin -->', END = '<!-- loader-ground:end -->';
/* the floor ring's band, read off the studio's LOADSTART frame against this drawing (2026-11-11, 1440 x 900): .035 m wide, its middle .008 m outside
   the stated radius. geometry.mjs LOAD_GROUND may state `ringWidth`; the mesh's own measures would be better still */
const D2R = Math.PI / 180, RING_BAND = .035, RING_OUT = .008;
const GROUND_DEFAULT = (S) => ({
  rings: [3.55 * S, 4.6 * S, 6.2 * S],
  disc: { r: 1.82 * S, h: .1 * S },
  /* the two floor lines of the board: each leaves the outer ring's side, jogs, and runs off the frame */
  lines: [[[-6.2 * S, -1.2 * S], [-8.4 * S, -3.2 * S], [-30 * S, -3.2 * S]], [[6.2 * S, -1.2 * S], [8.4 * S, -3.2 * S], [30 * S, -3.2 * S]]],
});

/* THE COVER (2026-11-11, the polish pass; owner: "I do not like those lines ... not clean when it is by itself"). The load screen shows one object:
   the dais, the stones and the two bright floor rings. Everything round it (the two dim outer rings, the floor traces, the frame's own edges) is
   covered by the ground's colour, with a soft edge. The cover is drawn here, through the same camera, so it lies on the same pixels over the first
   paint's drawing and over the live frame (css/loader-plaza.css keeps it up while the loader is live).
   Its opening is three outlines joined, each drawn through the camera:
   the floor   a circle on the floor. `clear` (metres from the plaza's centre) is where the cover starts, `full` where nothing shows through.
   `stones`    a can that holds the twelve stones as they lie (radius `r`, height `top`), so the stones on the far side are not cut. It grows by
               `soft` over the cover's edge: little, because a metre of height hides three of floor on the far side, and the floor traces start
               just past the third ring.
   `mark`      a can that holds the mark on its plinth (it rises at the last stops, higher than the stones). Its `soft` is wide: the mark glows,
               and a narrow edge would draw the can's own outline in that glow.
   The edge is `steps` even layers. geometry.mjs LOAD_GROUND may state `cover`; until it does the measures follow the rings and what LOADREST
   shows: the floor's edge starts past the stones' reach and is whole .1 m inside the third ring, the first dim one; the stones reach 4.95 m out
   and 1.0 m up (1920 x 924); the mark is 3.7 m wide and its top is 3.3 m up (1440 x 900) */
const COVER_DEFAULT = (G) => ({ clear: +(G.rings[1] + (G.rings[2] - G.rings[1]) * .55).toFixed(3), full: +(G.rings[2] - .1).toFixed(3), steps: 5,
  stones: { r: 4.95, top: 1.1, soft: .25 }, mark: { r: 2.1, top: 3.7, soft: 1.6 } });
/* how far a ray from `o` along the unit `d` runs inside the convex outline `poly` (`o` inside it) */
function reach(poly, o, d) {
  let far = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], ex = b[0] - a[0], ey = b[1] - a[1], den = d[0] * ey - d[1] * ex; if (Math.abs(den) < 1e-12) continue;
    const t = ((a[0] - o[0]) * ey - (a[1] - o[1]) * ex) / den, u = ((a[0] - o[0]) * d[1] - (a[1] - o[1]) * d[0]) / den; if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9) far = Math.max(far, t); }
  return far;
}
/* the convex outline of a set of [x, y] points (Andrew's monotone chain), counter-clockwise */
/* an rgb triple (0..255) as the "h s% l%" text an hsl() token holds */
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0, s = 0;
  if (d) { s = d / (1 - Math.abs(2 * l - 1)); h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h = (h * 60 + 360) % 360; }
  return `${Math.round(h)} ${+(s * 100).toFixed(1)}% ${+(l * 100).toFixed(1)}%`;
}
function hull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), half = (list) => { const h = [];
    for (const q of list) { while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); return h; };
  return half(p).concat(half(p.reverse()));
}

/* a camera { aim, dist, elev, yaw, lens } to a function from a world point to [x, y] in frame heights from the frame's centre (x right, y down) */
export function projector(cam) {
  const e = cam.elev * D2R, w = cam.yaw * D2R, a = cam.aim;
  const eye = [a[0] + cam.dist * Math.cos(e) * Math.sin(w), a[1] + cam.dist * Math.sin(e), a[2] + cam.dist * Math.cos(e) * Math.cos(w)];
  let z = [eye[0] - a[0], eye[1] - a[1], eye[2] - a[2]]; const zl = Math.hypot(...z) || 1; z = z.map((v) => v / zl);
  let x = [z[2], 0, -z[0]]; const xl = Math.hypot(...x) || 1; x = x.map((v) => v / xl);
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  const f = cam.lens / 12;   /* 1 / tan(fov / 2), fov = 2 atan(12 / lens) */
  return (p) => { const d = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]], dot = (u) => d[0] * u[0] + d[1] * u[1] + d[2] * u[2], depth = -dot(z); return depth > .05 ? [f * dot(x) / (2 * depth), -f * dot(y) / (2 * depth)] : null; };
}

export function build(g) {
  if (!g.LOAD_CAM) throw new Error('fxn-3d world/portal101/geometry.mjs exports no LOAD_CAM. Needed: the load camera { aim, dist, elev, yaw, lens }. Remedy: export it there (r110, "THE LOAD AS STOPS").');
  const S = g.S, PC = [g.C[0] * S, 0, g.C[2] * S], G = g.LOAD_GROUND || GROUND_DEFAULT(S), to = projector(g.LOAD_CAM), ASPECT = Number(g.MIN_ASPECT) || 1.6;
  const U = 1000, n1 = (v) => String(Math.round(v * U * 10) / 10), pt = (p) => { const q = to(p); if (!q) throw new Error('a ground point lies behind the load camera: ' + p.join(', ') + '. Remedy: check LOAD_CAM and the ground\'s measures.'); return q; };
  const circle = (r, y, n = 96) => 'M' + Array.from({ length: n }, (_, i) => { const t = i / n * 2 * Math.PI; return pt([PC[0] + Math.cos(t) * r, y, PC[2] + Math.sin(t) * r]).map(n1).join(' '); }).join('L') + 'Z';
  /* a floor ring is a flat band, so it is drawn as one: its outer and inner edge, filled between (even-odd). The band then thins with distance as
     the studio's does (measured on portal101r110 LOADSTART at 1440 x 900: 4 px at the near edge, 1 px at the far one). RING_BAND metres wide unless
     the ground states `ringWidth` */
  const band = Number(G.ringWidth) || RING_BAND;
  /* the ground may state each ring's true band, `bands`: [inner, outer] in metres (geometry.mjs LOAD_GROUND, from the part's own mesh: the band grows
     with its ring's radius). The measured stand-in above is used only when it does not */
  const rings = G.rings.map((r, i) => { const b = Array.isArray(G.bands) && G.bands[i] ? G.bands[i] : [r + RING_OUT - band / 2, r + RING_OUT + band / 2]; return `<path d="${circle(b[1], 0)}${circle(b[0], 0)}"/>`; }).join('');
  /* a floor line: each stretch is walked in short steps, and a step that lies behind the camera or far off the frame ends the stroke there (a long
     trace runs on under the camera, where a projection has no meaning) */
  const lineD = (pts) => { let d = '', open = false;
    for (let i = 0; i + 1 < pts.length; i++) for (let k = i ? 1 : 0; k <= 16; k++) { const u = k / 16, x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * u, z = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u, q = to([PC[0] + x, 0, PC[2] + z]);
      if (!q || Math.abs(q[0]) > 3 || Math.abs(q[1]) > 3) { open = false; continue; } d += (open ? 'L' : 'M') + q.map(n1).join(' '); open = true; }
    return d; };
  const lineOf = (l) => Array.isArray(l) ? { lit: true, pts: l } : l;
  const lines = (G.lines || []).map(lineOf).map((l) => `<path${l.lit ? '' : ' class="g"'} d="${lineD(l.pts)}"/>`).join('');
  /* the disc: one low cylinder, or several stacked (the dais and the plinth on it). Each has its foot, its wall (the foot's and the top's widest
     points joined) and its top */
  let foot = 0; const disc = (Array.isArray(G.disc) ? G.disc : [G.disc]).map((c, i) => {
    const side = (y) => [pt([PC[0] - c.r, y, PC[2]]), pt([PC[0] + c.r, y, PC[2]])], [fl, fr] = side(foot), [tl, tr] = side(foot + c.h);
    const wall = `M${[tl, tr, fr, fl].map((q) => q.map(n1).join(' ')).join('L')}Z`, out = `<path class="w w${i}" d="${circle(c.r, foot, 72)}${wall}"/><path class="t t${i}" d="${circle(c.r, foot + c.h, 72)}"/>`;
    foot += c.h; return out; }).join('');
  /* the bar: under the outer ring's near edge, on the plaza's centre line; both as shares of the frame's height from its centre */
  const near = pt([PC[0], 0, PC[2] + Math.max(...G.rings)]), barY = Math.min(.44, near[1] + .07), cx = pt(PC)[0];
  /* the cover: `steps` layers, each the whole plane with the drum's outline left open (even-odd), from `clear` out to `full`. A layer's own
     opacity is what brings the sum to a smooth step at its radius; the last one is solid. data-box is the clear opening's box (left, top, right,
     bottom, in the viewBox's units): js/loader-plaza.js centres the page on it and stands the bar under it */
  const CV = G.cover || COVER_DEFAULT(G), FAR = 60 * U, plane = `M${-FAR} ${-FAR}H${FAR}V${FAR}H${-FAR}Z`;
  const can = (r, y0, y1) => hull([y0, y1].flatMap((y) => Array.from({ length: 72 }, (_, i) => { const t = i / 72 * 2 * Math.PI; return pt([PC[0] + Math.cos(t) * r, y, PC[2] + Math.sin(t) * r]); })));
  /* the opening at step k of the edge (0 clear, 1 full): the floor's circle, the stones' can and the mark's can, joined. Each is convex and
     holds the plaza's centre on the floor, so the joined outline is, along each ray from that centre, the farthest of them */
  const mid = pt(PC), RAYS = 96, join =(shapes) => Array.from({ length: RAYS }, (_, i) => { const t = i / RAYS * 2 * Math.PI, d = [Math.cos(t), Math.sin(t)], far = Math.max(...shapes.map((s) => reach(s, mid, d))); return [mid[0] + d[0] * far, mid[1] + d[1] * far]; });
  const floorAt = (k) => can(CV.clear + (CV.full - CV.clear) * k, 0, 0), stonesAt = (k) => CV.stones ? [can(CV.stones.r + CV.stones.soft * k, 0, CV.stones.top)] : [];
  const markAt = (k) => CV.mark ? [can(CV.mark.r + CV.mark.soft * k, 0, CV.mark.top + CV.mark.soft * k / 2)] : [];
  /* THREE COVERS, ONE OVER THE OTHER, because the opening must grow with what stands on the plaza: .c0 opens on the floor alone (the empty
     ground: the two bright rings and the dais, nothing else), .c1 on the floor and the stones, .c2 on the mark too. The widest lies lowest.
     js/loader-plaza.js lets .c0 go when the first stone is asked for and .c1 when the mark is (css/loader-plaza.css): a cover only ever leaves,
     so no part of the ground shows through for a moment. A far stone hides most of what the wider opening shows behind it */
  const smooth = (k) => k * k * (3 - 2 * k), layers = (opening) => { let under = 0; return Array.from({ length: CV.steps }, (_, i) => { const sum = i === CV.steps - 1 ? 1 : smooth((i + 1) / CV.steps), own = (sum - under) / (1 - under); under = sum;
    return `<path${own < 1 ? ` opacity="${own.toFixed(3)}"` : ''} d="${plane}M${opening(i / (CV.steps - 1)).map((q) => q.map(n1).join(' ')).join('L')}Z"/>`; }).join(''); };
  const cover = `<g class="c2">${layers((k) => join([floorAt(k), ...stonesAt(k), ...markAt(k)]))}</g><g class="c1">${layers((k) => join([floorAt(k), ...stonesAt(k)]))}</g><g class="c0">${layers(floorAt)}</g>`;
  /* the box is the floor's and the stones' alone: the page is centred on the plaza, and the mark rises above it at the end */
  const open = join([floorAt(0), ...stonesAt(0)]), box = [Math.min(...open.map((q) => q[0])), Math.min(...open.map((q) => q[1])), Math.max(...open.map((q) => q[0])), Math.max(...open.map((q) => q[1]))].map(n1).join(' ');
  const svg = `<svg class="plaza-ground" viewBox="${-ASPECT * U / 2} ${-U / 2} ${ASPECT * U} ${U}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false"><g class="r">${rings}</g><g class="l">${lines}</g><g class="d">${disc}</g><g class="c" data-box="${box}">${cover}</g></svg>`;
  /* the colours the studio draws LOADSTART in (geometry.mjs LOAD_GROUND.drawn, 2026-11-11): the rings' core and soft edge, each disc's lit top and
     wall. They come after index.html's own first-paint rules and have the same weight, so they stand; a ground without `drawn` keeps those rules */
  const D = G.drawn, rgb = (c) => `rgb(${c.map((v) => Math.round(v)).join(' ')})`, P = '#world-loader.plaza>.plaza-ground ';
  const look = !D ? '' : `${P}.r{fill:${rgb(D.ring)}${D.soft ? `;filter:drop-shadow(0 0 ${D.soft.px}px rgb(${D.ring.join(' ')} / ${D.soft.alpha}))` : ''}}${P}.l{stroke:${rgb(D.ring)}}`
    + (D.top || []).map((c, i) => `${P}.d .t${i}{fill:${rgb(c)}}`).join('') + (D.wall || []).map((c, i) => `${P}.d .w${i}{fill:${rgb(c)}}`).join('');
  /* the cover's colour is the ground's own (LOAD_GROUND.ground, the page colour the studio clears to); stated here because this style stands
     before any sheet has loaded, so no theme token can be read yet */
  /* the cover is the page's own ground token (css/world-pages.css --portal-ground, set on #world-loader.plaza too), so a change of the ground
     colour never leaves the cover a different colour from the page round it; the studio's drawn ground stays the fallback */
  const coverLook = `${P}.c{fill:hsl(var(--portal-ground,${rgbToHsl(G.ground || [6, 18, 18])}));fill-rule:evenodd}`;
  const style = `<style>#world-loader.plaza{--plaza-x:${(cx * 100).toFixed(2)};--plaza-bar-y:${(barY * 100).toFixed(2)};--plaza-aspect:${ASPECT}}${look}${coverLook}</style>`;
  return `${BEGIN}\n<!-- Generated by scripts/loader-ground.mjs from fxn-3d world/portal101/geometry.mjs (LOAD_CAM${g.LOAD_GROUND ? ', LOAD_GROUND' : '; the ground\'s measures are the script\'s stand-in'}). Do not edit: run the script. -->\n${style}\n${svg}\n${END}`;
}

async function main() {
  const check = process.argv.includes('--check');
  if (!fs.existsSync(GEOMETRY)) throw new Error('missing ' + GEOMETRY + '. Needed: the fxn-3d tree beside this one. Remedy: check out flux/fxn-3d, or keep the region already in index.html (the build does not need this step to pass).');
  const made = build(await import(pathToFileURL(GEOMETRY).href)), html = fs.readFileSync(INDEX, 'utf8'), a = html.indexOf(BEGIN), b = html.indexOf(END);
  if (a < 0 || b < a) throw new Error('index.html has no ' + BEGIN + ' ... ' + END + ' region. Remedy: add the two markers inside #world-loader, before its bar.');
  const next = html.slice(0, a) + made + html.slice(b + END.length);
  if (next === html) { console.log('[loader-ground] index.html is current'); return; }
  if (check) { console.error('[loader-ground] DRIFT: index.html\'s loader ground differs from geometry.mjs. Remedy: node scripts/loader-ground.mjs'); process.exitCode = 1; return; }
  fs.writeFileSync(INDEX, next); console.log('[loader-ground] rewrote the loader ground in index.html (' + made.length + ' bytes)');
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch((e) => { console.error('[loader-ground] ' + e.message); process.exitCode = 1; });
