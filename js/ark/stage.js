/* THE STAGE: the site's one 3D surface, above the routes. Layer: app (the site).
   Design: docs/design/space/p05-upgrade/MOTION.md ("Continuity", "Stage API"), cut down 2026-11-11 when the home's ring menu left the site.

   Why it exists. js/ark/page-router.js removes the outgoing page when a navigation ends, so anything inside a page dies with it. The
   hero's portal is a live fxn-3d frame and takes seconds to draw, so it lives here and is never removed. This element is a child of
   #scene after the persistent layer and before the outlet (css/motion.css .site-stage): the pages paint over it and it paints over the
   world canvas.

   What it holds. Up to three site-view frames (fxn-3d world/site-view/index.html): `portal` (Portal 101, the home hero, built once and
   kept), `topic` (the shown topic object) and `next` (the one loading hidden for the cut). One view element holds them all; a topic
   page sets its transform once so the object's measured box fills the page's object slot (the contract with the art director: centre x
   70%, y 48%, height 52% of the viewport, width equal to the height).

   There is no flight. A page change is a plain navigation: a topic page asks open(), the object appears in its slot, and leaving the
   page drops it. The emblem-on-a-chain flight from a ring stone into a topic page (handoff, back, the travel streak) was removed with
   the ring menu; it is saved in /Volumes/PortableSSD/archive/site-ring-menu-2026-11-11/. The pages never make iframes: they call this.

   The MAIN object, never the emblem (owner, 2026-11-11: "You left the icons and you took the main objects of the clickable pages").
   A topic document holds two things: the topic's main object (its loop, LOOP_RANGE) and the small emblem that used to fly in from
   the ring (frame 0 and HANDOVER, then docked on the object with a chain). open() asks site-view for `?pose=object`: the first loop
   frame, the emblem and chain left out, the whole object measured. The first cut of this file after the removal still asked for
   `?pose=merge` (frame 0: the emblem alone, the object hidden) and fitted the EMBLEM's box into the slot. */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;
  /* THIS FILE RUNS BEFORE THE SHELL (2026-11-11, speed lane 1; layer: app). index.html loads it as its own script after js/loader-plaza.js.
     The stage is window.ArkStage: js/ark/runtime.js makes a new ArkUI when the shell arrives, so js/ark/stage-attach.js (in the shell's list) then
     names it ArkUI.stage, the name the pages use. Nothing here reads ArkUI before a route is up.
     IT MAKES NO FRAME BY ITSELF (2026-11-11, speed lane 1C). For one cut this file made the home's portal frame the moment it ran, before the
     shell. Measured on the build node behind Caddy (5 cold loads a cell): the frame was first asked at 175 ms instead of 371, but 206 of the
     view's files (688 KB) then went down the line ahead of the shell's chunks, and the home's words read at 848 ms instead of 600 (cable) and at
     4,563 ms instead of 2,200 (slow 4G); the 3D's first picture came no sooner on cable. Caddy's HTTP/2 does not order answers by priority, so
     the order the page asks in is the only lever. The order now: the words (markup in index.html), then the shell's scripts, then the frame,
     made by warm() when js/main.js says the shell is up. */
  /* WHERE THE 3D FRAME COMES FROM (owner ruling 2026-11-11: the live 3D ships with the site bundle; audit F01). Never the host name: the question
     is "is the 3D frame there".
     0. THE PACK SAYS SO: a packed shell that ships the view carries <meta name="defxn-view" content="bundle"> (scripts/pack-fxn-site.mjs writes it
        only when it copied the view). Then the bundle is the source at once and no HEAD is asked.
     1. THE BUNDLE: the site's own copy of the view, same origin, at BUNDLE_VIEW. scripts/pack-fxn-site.mjs ships it when the 3D repo has built one.
        A deployed site allows frames from itself only (the pack writes frame-src 'self'), so this is the one source it can use.
     2. THE STUDIO: the fxn-3d edit server on this machine (STUDIO), for local development. It is used only when the bundle does not answer AND this
        document's own CSP names it as a frame source, which only the source index.html does.
     3. Neither: there is no 3D on this host. `ready` resolves false, and each page says so in its own place (the home keeps its words, a topic page
        draws its refusal in the slot).
     `ready` is asked once per document. A frame's src is set only after it answers, so the pages call showPortal and open as before */
  var STUDIO = 'http://127.0.0.1:3440', STUDIO_VIEW = STUDIO + '/world/site-view/index.html', BUNDLE_VIEW = '/fxn-3d/view/index.html';
  /* THE LOCAL PORTAL (owner, 2026-11-13: "integrate it into the browser when it matches 80%"; the particle portal scored 84): fxn-3d's portal
     generator in site mode (world/portalgen/site.html) builds FXN Core Site World's portal live in the browser and speaks site-view's protocol, so
     nothing below changes. It is served from the Mac (127.0.0.1:3446) while the studio node is down. When it answers it is the ONLY view: the
     studio's site-view is not loaded next to it (law: never load old work next to new work) */
  var LOCAL = 'http://127.0.0.1:3446', LOCAL_VIEW = LOCAL + '/world/portalgen/site.html';
  var VIEW = null, ORIGIN = null, source = null;
  function allowed(origin) {
    var meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]'), m = meta && /frame-src([^;]*)/.exec(meta.content || '');
    return !meta || !!(m && m[1].split(/\s+/).indexOf(origin) >= 0);   /* a document with no CSP of its own (a test page) may frame anything */
  }
  function studioAllowed() { return allowed(STUDIO); }
  function useStudio() { if (!studioAllowed()) return false; VIEW = STUDIO_VIEW; ORIGIN = STUDIO; source = 'studio'; return true; }
  function useLocal() { VIEW = LOCAL_VIEW; ORIGIN = LOCAL; source = 'local'; return true; }
  /* the same portal generator page on the studio (owner 2026-11-13: "3d tabs should happen directly nyc"): NYC has no 3446 file server, so the
     studio's own copy of world/portalgen/site.html is used. The studio's older site-view (portal101r113h4) is not loaded for the portal any more
     (law: never load old work next to new work; seen in nyc-171, 2026-11-13) */
  function useStudioGen() { if (!studioAllowed()) return false; VIEW = STUDIO + '/world/portalgen/site.html'; ORIGIN = STUDIO; source = 'studio-gen'; return true; }
  /* the local portal answers (a real 200 HTML page; the Mac's file server sends CORS so the status can be read), else the studio's copy of it */
  function localOrStudio() {
    if (!allowed(LOCAL) || !window.fetch) return useStudioGen();
    return fetch(LOCAL_VIEW, { method: 'HEAD', cache: 'no-store' }).then(function (r) {
      return r.ok && /text\/html/.test(r.headers.get('content-type') || '') ? useLocal() : useStudioGen();
    }, useStudioGen);
  }
  function useBundle() { VIEW = location.origin + BUNDLE_VIEW; ORIGIN = location.origin; source = 'bundle'; return true; }
  var packed = !!document.querySelector('meta[name="defxn-view"][content="bundle"]');
  var ready = packed ? Promise.resolve(useBundle()) : (/^https?:$/.test(location.protocol) && window.fetch ? fetch(BUNDLE_VIEW, { method: 'HEAD', cache: 'no-store' }).then(function (r) {
    /* the view answers when the path is a page of its own: 200, HTML, not a redirect. (A host that answered every unknown .html path with the
       shell and 200 would pass this check wrongly; the .fxn site server and serve-site.mjs answer 404 there) */
    if (r.ok && !r.redirected && /text\/html/.test(r.headers.get('content-type') || '')) return useBundle();
    return localOrStudio();
  }, localOrStudio) : Promise.resolve(useStudio()));
  /* THE PORTAL PACK (2026-11-14, speed audit: the portal frame was 105 requests, 829 KB gzip and a 6-deep import chain; packed it is 3 requests,
     327 KB, first frame 1.9 s instead of 4.6 s at a 150 ms round trip). fxn-3d scripts/portal-bundle.mjs builds it into dist/portal; the site serves
     it at /fxn-3d/view/portal/ (the deploy cut copies it there; scripts/serve-site.mjs maps it in development). When it answers, the portal frame
     (home, /auth, the forge, the one-scene topics) loads from it and the source page is never loaded; a topic in its own frame keeps its view */
  var PORTAL_PACK = '/fxn-3d/view/portal/world/portalgen/site.html', PORTAL_VIEW = null;
  ready = ready.then(function (ok) {
    if (!/^https?:$/.test(location.protocol) || !window.fetch) return ok;
    return fetch(PORTAL_PACK, { method: 'HEAD', cache: 'no-store' }).then(function (r) {
      if (r.ok && !r.redirected && /text\/html/.test(r.headers.get('content-type') || '')) PORTAL_VIEW = location.origin + PORTAL_PACK;
      return ok || !!PORTAL_VIEW;
    }, function () { return ok; });
  });
  function originOf(url) { try { return new URL(url, location.href).origin; } catch (e) { return ORIGIN; } }
  var root = document.documentElement;
  var RATE = 24;
  function still() { return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function ms(frames) { return still() ? 0 : Math.round(frames / RATE * 1000); }

  /* colours: a theme token is an HSL triple ("180 50% 4.7%"); site-view clears its picture to sRGB bytes ("6,18,18") */
  function rgbOf(hsl) {
    var m = String(hsl || '').trim().match(/^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/); if (!m) return '';
    var h = +m[1] / 360, s = +m[2] / 100, l = +m[3] / 100;
    function f(n) { var k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }
    return f(0) + ',' + f(8) + ',' + f(4);
  }
  /* the portal's ground is a token on .intro-world (css/world-pages.css --portal-ground); a hidden probe of that class reads it before the page is mounted */
  function groundHSL() {
    var probe = document.querySelector('.intro-world'), made = !probe;
    if (made) { probe = document.createElement('section'); probe.className = 'intro-world'; probe.hidden = true; document.body.appendChild(probe); }
    var v = getComputedStyle(probe).getPropertyValue('--portal-ground').trim();
    if (made) probe.remove();
    return v || '180 50% 4.7%';
  }
  /* the page canvas as the topic page itself computes it (a page may set --canvas to its own ground), else the root's */
  function canvasHSL() {
    var pg = document.querySelector('.topic-page, .learn-page'), made = !pg;
    /* with no page mounted yet, a hidden probe of the topic page's class reads its ground (as groundHSL does) */
    if (made) { pg = document.createElement('section'); pg.className = 'topic-page'; pg.hidden = true; document.body.appendChild(pg); }
    var cs = getComputedStyle(pg);
    /* the world pages set their ground as --portal-ground and point --canvas at it; the plain token is read first (a var() chain may come back unsubstituted) */
    var v = cs.getPropertyValue('--portal-ground').trim() || cs.getPropertyValue('--canvas').trim();
    if (made) pg.remove();
    if (!rgbOf(v)) v = getComputedStyle(root).getPropertyValue('--canvas').trim();
    return rgbOf(v) ? v : '18 7.5% 3.6%';
  }
  function groundRGB() { return rgbOf(groundHSL()) || '6,18,18'; }
  function canvasRGB() { return rgbOf(canvasHSL()) || '10,9,8'; }

  var el = null, view = null, frames = { portal: null, topic: null, next: null }, listeners = {}, last = { ring: null, segments: null };
  /* warm: the portal frame was made when the shell came up (warm() below) and no page has asked for it yet. kept: what the warm frame said
     meanwhile, for the page that asks for it */
  var state = { current: null, object: null, placed: null, portalDead: false, warm: false }, kept = [];
  function make() {
    el = document.createElement('div'); el.className = 'site-stage'; el.setAttribute('aria-hidden', 'true');
    view = document.createElement('div'); view.className = 'site-stage-view'; el.appendChild(view);
  }
  function mount() {
    if (el) return el;
    var scene = document.getElementById('scene') || document.body, persistent = scene.querySelector('[data-ark-layer="persistent"]');
    /* right after the persistent layer, inside whatever holds it (the scene's wrapper), so the stage paints over the world canvas (inserted
       before that layer by world2-host) and under the outlet, which follows it */
    var into = persistent && persistent.parentNode ? persistent.parentNode : scene, before = persistent && persistent.parentNode ? persistent.nextSibling : scene.firstChild;
    make();
    into.insertBefore(el, before);
    return el;
  }
  function makeFrame(name) {
    var f = document.createElement('iframe'); f.className = 'site-stage-frame'; f.title = ''; f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
    f.dataset.stageFrame = name; f._drawn = false; f._box = null; f._waiters = []; view.appendChild(f); return f;
  }
  function drop(name) { var f = frames[name]; if (f) { f.remove(); frames[name] = null; } }
  function nameOf(win) { return Object.keys(frames).filter(function (k) { return frames[k] && frames[k].contentWindow === win; })[0] || null; }
  function post(msg, name) { var f = frames[name || state.current], to = f && (f._origin || ORIGIN); if (f && f.contentWindow && to) f.contentWindow.postMessage(msg, to); }
  /* a frame's address is set once the source is known (ready); a frame dropped or replaced meanwhile is left alone */
  /* viewFor(query): the portal generator (world/portalgen/site.html) draws Portal 101 only (home and /auth). A topic's object (keygate,
     recordline, ... js/content/topics.js) is drawn by the studio's site-view, which holds those documents; on 2026-11-13 every topic page showed
     the home ring because every frame was aimed at the generator (owner: "all the old models are gone"). Nothing is loaded twice: a topic page
     never loads the generator, and the portal never loads site-view */
  function viewFor(query) {
    var m = /[?&]o=([^&]+)/.exec(query || ''), o = m ? decodeURIComponent(m[1]) : 'portal101';
    if (/^portal101/.test(o) && PORTAL_VIEW) return PORTAL_VIEW;
    return (source === 'studio-gen' && ORIGIN === STUDIO && !/^portal101/.test(o)) ? STUDIO_VIEW : VIEW;
  }
  function aim(f, query) { ready.then(function (ok) { if (ok && f.isConnected && !f.getAttribute('src')) { var v = viewFor(query); if (!v) return; f._origin = originOf(v); f.src = v + query; } }); }
  function emit(type, data, from, extra) {
    /* what a warm portal frame says before a page has asked for it is kept and said again to that page (showPortal). Not the three kinds a late
       listener already gets: segments and ring (on() replays them) and the load counts (loads()) */
    if (state.warm && from === 'portal' && type !== 'segments' && type !== 'ring' && type !== 'load') kept.push([type, data]);
    (listeners[type] || []).slice().forEach(function (fn) { try { fn(data, from, extra); } catch (e) { if (window.console) console.error('[stage] listener failed', type, e); } });
  }
  function whenDrawn(f) {
    if (!f) return Promise.resolve(false);
    if (f._drawn) return Promise.resolve(true);
    return new Promise(function (resolve) { f._waiters.push(resolve); setTimeout(function () { resolve(f._drawn); }, 20000); });
  }
  addEventListener('message', function (e) {
    if (!e.data || !e.data.siteView) return;
    var from = nameOf(e.source); if (!from) return;
    /* each frame answers only from the origin it was loaded from (the pack is this site's own origin; a topic's view may be the studio's) */
    if (e.origin !== (frames[from]._origin || ORIGIN)) return;
    var d = e.data, f = frames[from];
    if (d.segments) { last.segments = d; emit('segments', d, from); }
    if (d.ring) { if (from === 'portal') last.ring = d.ring; emit('ring', d.ring, from); }
    /* the frame measures its object in its own px (the view at scale 1); listeners get where that box IS on screen, through the view's transform */
    if (d.box) {
      var first = !f._box; f._box = d.box;
      /* the first measure after a placement made from the default box: the view settles onto the measured one (the studio drew late). So does the answer to
         a placement's own measure when the object stands more than the contract's 8 px off the slot (a resize: the frame's px changed under the old box).
         That second placement asks for no measure, so the two never answer each other for good while the object's loop moves its box by a pixel */
      var asked = f._asked; f._asked = false;
      if (state.placed && from === state.current && from !== 'portal' && (first ? !sameRect(onScreen(d.box), state.placed) : asked && miss(onScreen(d.box), state.placed) > 8)) place(state.placed, { quiet: true });
      emit('box', onScreen(d.box), from);
    }
    /* a measure the frame could not make: it says why (site-view measure), and the reason is kept for debug() and written once to the console */
    if (d.nobox) { if (f._nobox !== d.nobox && window.console) console.warn('[stage] ' + from + ' (' + (f._object || PORTAL) + ') could not be measured: ' + d.nobox); f._nobox = d.nobox; }
    if (d.lost) { f._drawn = false; f.classList.remove('is-drawn'); if (from === 'portal') state.portalDead = true; hold(); emit('lost', d, from); }
    if (d.drawn) { f._drawn = true; f.classList.add('is-drawn'); if (from === 'portal') state.portalDead = false; hold(); var w = f._waiters; f._waiters = []; w.forEach(function (r) { r(true); }); emit('drawn', d, from); sendTheme(from, 0); }
    if (d.notheme && window.console) console.warn('[stage] the 3D has no colour role for ' + JSON.stringify(d.notheme) + ': ' + (d.why || ''));
    /* THE SWAP's answer (fxn-3d world/site-view "THE SWAP"): the frame drew the next object in place ({ swapped }) or changed nothing ({ noswap, why }) */
    if ((d.swapped || d.noswap) && f._swapWait) { var sw = f._swapWait; f._swapWait = null; sw(d); }
    /* { plain }: whether the object this frame shows can be swapped out of it (its page draws no layer of its own over the studio). A frame that says
       false, or refused a swap for that reason (side 'here'), is never asked again: its next object loads the old way at once */
    if (typeof d.plain === 'boolean') f._plain = d.plain;
    if (d.noswap && d.side === 'here') f._plain = false;
    if (d.swapped) f._plain = true;
    if (d.built) emit('built', d, from);
    /* a topic held in the one scene says where it stands ({ topic: { box, quad, slot, cam, canvas } }, canvas px; fxn world Game 2026-11-14) */
    if (d.topic) emit('topic', d.topic, from);
    if (d.held) emit('held', d.held, from, d.missing);
    /* THE LOAD COUNT (2026-11-11; fxn-3d world/site-view "THE LOAD COUNT"): { kind, done, total } for each thing a frame has really finished loading.
       The newest count of each kind is kept per frame (loads(name)), so a listener that comes late (js/loader-plaza.js loads before this file) misses none */
    if (d.load && d.load.kind) { (f._loads = f._loads || {})[d.load.kind] = { done: d.load.done, total: d.load.total }; emit('load', d.load, from); }
  });
  /* THE THEME (owner ruling 2026-11-13: "site colors are theme based no orange or hardcoded stuff > always dynamic"). The 3D takes its colours from
     the page: each colour role (fxn-3d world/portalgen site.html { theme }) is read from the SDK token the page computes where the world page
     sits (the world palette is set on the page element, not on <html>), and sent as 'r,g,b' when the frame has drawn and on every theme or page
     change, eased over 12 frames at 24 a second. A role whose token does not resolve is left out, so the 3D keeps its colour */
  var THEME_ROLES = { primary: '--primary', 'primary-dim': '--primary-400', secondary: '--secondary', surface: '--surface', 'surface-raised': '--raised',
    /* fxn-3d round 23 roles (2026-11-13) */
    canvas: '--canvas', text: '--text', 'text-strong': '--text-strong', 'text-muted': '--text-muted', accent: '--accent' };
  var themeSent = {};
  function themeNow() {
    var at = document.querySelector('.auth-world, .intro-world, .topic-page, .learn-page') || document.body || root, probe = document.createElement('i'), out = {};
    probe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden'; at.appendChild(probe);
    Object.keys(THEME_ROLES).forEach(function (role) {
      probe.style.color = ''; probe.style.color = 'hsl(var(' + THEME_ROLES[role] + '))';
      var m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(probe).color || '');
      if (m && getComputedStyle(at).getPropertyValue(THEME_ROLES[role]).trim()) out[role] = m[1] + ',' + m[2] + ',' + m[3];
    });
    probe.remove(); return out;
  }
  function sendTheme(name, ease) {
    var f = frames[name]; if (!f || !f._drawn) return;
    var t = themeNow(), key = JSON.stringify(t); if (!Object.keys(t).length || themeSent[name] === key) return;
    themeSent[name] = key; post({ theme: t, frames: ease }, name);
  }
  function sendThemeAll() { Object.keys(frames).forEach(function (k) { sendTheme(k, 12); }); }
  /* a theme change (data-theme, the palette class) or a page change (the world page element comes or goes) */
  new MutationObserver(function () { requestAnimationFrame(sendThemeAll); }).observe(root, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  addEventListener('ark:route-ready', function () { requestAnimationFrame(sendThemeAll); });   /* js/ark/page-router.js, after each mount */
  /* the world behind (js/world2/world2-host.mjs) draws nothing while a drawn frame shows, so the GPU carries one scene */
  function hold() {
    var f = state.current && frames[state.current], on = !!(f && f._drawn && root.hasAttribute('data-stage-on'));
    if (on === root.hasAttribute('data-world-held')) return;
    if (on) root.setAttribute('data-world-held', ''); else { root.removeAttribute('data-world-held'); dispatchEvent(new CustomEvent('ark-world-release')); }
  }
  function reveal(name) {
    Object.keys(frames).forEach(function (k) { if (frames[k]) frames[k].classList.toggle('is-shown', k === name); });
    state.current = name; root.setAttribute('data-stage-on', ''); hold();
  }
  function setBg(which) { mount(); el.style.setProperty('--stage-bg', which === 'ground' ? groundHSL() : canvasHSL()); }
  /* the object slot (the contract with the art director): centre x 70%, y 48% of the viewport, height 52% of its height, width equal to the height */
  function slot() { var W = innerWidth, H = innerHeight, h = Math.round(H * .52); return { x: Math.round(W * .70 - h / 2), y: Math.round(H * .48 - h / 2), w: h, h: h }; }
  /* where an object stands before site-view has measured it: the frame's centre, .62 of its height */
  function defaultBox() { var H = innerHeight, h = H * .62; return { x: innerWidth / 2 - h / 2, y: H / 2 - h / 2, w: h, h: h }; }
  /* a box in the frame's px mapped through the view's current transform (matrix(a, b, c, d, e, f)) to viewport px */
  function onScreen(box) {
    if (!view || !box) return box;
    var m = /matrix\(([^)]+)\)/.exec(getComputedStyle(view).transform || ''); if (!m) return box;
    var v = m[1].split(',').map(Number), s = v[0], tx = v[4], ty = v[5];
    return { x: Math.round(box.x * s + tx), y: Math.round(box.y * s + ty), w: Math.round(box.w * s), h: Math.round(box.h * s) };
  }
  function transformFor(rect, box) {
    if (!rect) return 'none';
    var s = Math.min(rect.w / box.w, rect.h / box.h), cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    return 'translate(' + (rect.x + rect.w / 2 - s * cx).toFixed(1) + 'px, ' + (rect.y + rect.h / 2 - s * cy).toFixed(1) + 'px) scale(' + s.toFixed(4) + ')';
  }
  function sameRect(a, b) { return !!(a && b && Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2 && Math.abs(a.w - b.w) < 2 && Math.abs(a.h - b.h) < 2); }
  /* how far a box stands from where it was placed, in px: its centre against the rectangle's centre, and its longer side against the side that fits
     (an object keeps its own proportions, so a wide one fills the slot's width and a tall one its height: the other side is never compared) */
  function miss(box, rect) {
    var s = Math.min(rect.w / box.w, rect.h / box.h);
    return Math.round(Math.max(Math.abs(box.x + box.w / 2 - rect.x - rect.w / 2), Math.abs(box.y + box.h / 2 - rect.y - rect.h / 2), Math.abs(box.w * s - box.w), Math.abs(box.h * s - box.h)));
  }
  /* set the view so the shown object's box fills `rect` (viewport px); null = the full view. At once: there is no glide any more. Resolves when set */
  function place(rect, opts) {
    mount(); opts = opts || {};
    var f = frames[state.current], box = opts.box || (f && f._box) || defaultBox();
    state.placed = rect || null;
    view.style.transform = transformFor(rect, box);
    /* a fresh measure, so the box event says where the object landed; the portal is never measured (its box is the whole ring) */
    if (rect && f && f._drawn && state.current === 'topic' && !opts.quiet) { f._asked = true; post({ measure: true }, 'topic'); }
    return Promise.resolve();
  }
  /* Portal 101 on the stage, the home hero. hold: 'PORTALREST' opens on the closed portal with no film; reload: a fresh frame even if one stands */
  var PORTAL = 'portal101';
  /* object: the scene this frame draws, Portal 101 unless a page names another (2026-11-12, docs/design/auth/AUTH-SCENE-STAGE-PATCH.md: /auth draws its own
     scene in the portal's place). The CSS that matches [data-stage-object="portal101"] then does not apply to it, which /auth wants */
  /* bgOf(opts.bg): a page's own ground for its scene as 'r,g,b' (opts.bg is [r, g, b], each 0 to 255; /auth asks [11, 11, 13]), else '' (the portal ground) */
  function bgOf(bg) { return Array.isArray(bg) && bg.length === 3 && bg.every(function (v) { return v >= 0 && v <= 255; }) ? bg.map(Math.round).join(',') : ''; }
  function portalFrame(hold, object, bg) {
    var f = frames.portal = makeFrame('portal'); state.portalDead = false; object = object || PORTAL;
    /* the frame's name carries what it was asked to hold: the CSS that places and hides the portal frame reads it before the address is set */
    f.dataset.stageObject = object; f.dataset.stageHold = hold || ''; f.dataset.stageBg = bg || '';
    /* aa=1: clean edges (fxn-3d post.mjs edge pass after the tone curve, ≤0.78 ms at 1440x900; no history, so moving parts never smear) */
    /* THE SITE'S LOOK (owner, 2026-11-14: his home picture): the portal draws on a clear ground so the page's sky shows behind it (bg=none), its
       blocks wear his lilac paint (paint=lilac), and nothing stands behind the ring (backdrop=none). fxn-3d world/portalgen/site.html reads the three */
    aim(f, '?o=' + encodeURIComponent(object) + '&alone=1&aa=1&bg=none&paint=lilac&backdrop=none' + (hold ? '&hold=' + hold : ''));
    return f;
  }
  /* THE WARM START: the home's portal frame, made when the shell is up (js/main.js calls this once, right after it has drawn the scene) and
     before the home's page has come: the page's own scripts are one more round trip away, and the frame need not wait for them. The hold is
     the one the load screen names (ArkPlazaHero.warmHold: set only on the home with motion on). The frame is made IN ITS PLACE, in the scene,
     shown exactly as showPortal() shows it (the stage laid out, the frame the shown one), so it has its size and its animation frames from
     the start; the first showPortal() with the same hold takes it over, and what it said meanwhile is said again to that page (kept).
     THERE IS NO HIDDEN HOLDER ANY MORE (2026-11-11, speed lane 1C). The cut before this made the frame before the scene existed, in a holder
     in <body> kept out of sight (visibility: hidden), and moved it into the scene later with Element.moveBefore. Nothing is parked and
     nothing is moved now, so the frame never lives anywhere but its final place, and a browser without moveBefore gets the warm start too */
  function warm() {
    var hero = window.ArkPlazaHero, hold = hero && hero.warmHold;
    if (!hold || el || frames.portal) return false;
    mount(); state.warm = true;
    portalFrame(hold); setBg('ground'); reveal('portal');
    return true;
  }
  function showPortal(opts) {
    mount(); opts = opts || {};
    /* a topic object still loading for a page the visitor has left is dropped, and a shown one goes: open() sees frames.next change and stops */
    /* the topic frame is KEPT, out of sight and paused (THE SWAP below): the next topic page draws its object in it without a new boot. Only a frame still
       loading (next) is dropped. The view goes back to the whole viewport for the portal; open() places it again from the kept frame's own box */
    drop('next'); state.object = null; state.placed = null; state.opening = null; view.style.transform = 'none';
    if (frames.topic && frames.topic._drawn && frames.portal && !state.portalDead) { frames.topic.classList.remove('is-shown'); post({ pause: true }, 'topic'); } else drop('topic');
    /* opts.object: the scene the page wants in the portal's place (default Portal 101). A frame made for another object is not this page's frame */
    /* opts.bg: the scene's own ground as [r, g, b] (bgOf); a frame made with another ground is not this page's frame either */
    var want = opts.object || PORTAL, wantBg = bgOf(opts.bg), f = frames.portal, said = kept, taken = state.warm && !!f && !state.portalDead && !opts.reload && f.dataset.stageHold === (opts.hold || '') && f.dataset.stageObject === want && (f.dataset.stageBg || '') === wantBg;
    /* a warm frame that was asked to hold something else than this page wants is not the page's frame: a new one is made */
    if (state.warm && !taken) { drop('portal'); f = null; }
    state.warm = false; kept = [];
    if (!f || state.portalDead || opts.reload || f.dataset.stageObject !== want || (f.dataset.stageBg || '') !== wantBg) { drop('portal'); f = portalFrame(opts.hold, want, wantBg); }
    setBg('ground'); reveal('portal');
    /* after the caller's own setup (its listeners stand before it asks), in the order the frame said them */
    if (taken && said.length) Promise.resolve().then(function () { if (frames.portal === f) said.forEach(function (m) { emit(m[0], m[1], 'portal'); }); });
    return whenDrawn(f);
  }
  function load(name, object, bg, pose) {
    var f = frames[name] = makeFrame(name); f._object = object; f.classList.add('is-loading');
    f.dataset.stageObject = object;
    aim(f, '?o=' + encodeURIComponent(object) + '&alone=1&aa=1&pose=' + (pose || 'merge') + '&bg=' + bg);
    return f;
  }
  /* the next frame becomes the topic frame and shows; the frame it replaces fades out at the same time (css/motion.css "A TOPIC OBJECT FADES":
     .25s each, so the two cross-fade and the slot is never empty) and goes when its fade is over. It is out of `frames` from this moment, so
     nothing it says is heard any more */
  function cutToNext() {
    var f = frames.next; if (!f) return false;
    var old = frames.topic;
    if (old) { frames.topic = null; old.classList.remove('is-shown'); old.dataset.stageFrame = 'leaving'; setTimeout(function () { old.remove(); }, 300); }
    frames.topic = f; frames.next = null; f.dataset.stageFrame = 'topic'; f.classList.remove('is-loading');
    state.object = f._object; reveal('topic'); return true;
  }
  /* a topic page's MAIN object: it appears in the page's slot, whole, on its own loop (site-view ?pose=object: no emblem, no chain, no HANDOVER, no
     flight). The box is measured as the frame says it has drawn; waiting for it (600 ms at most) places the object right the first time. A topic frame
     that already stands is only placed again */
  function open(object, opts) {
    mount(); opts = opts || {}; setBg('canvas');
    var rect = opts.rect || opts.slot || slot();
    if (state.current === 'topic' && frames.topic && frames.topic._object === object) return place(rect).then(function () { return true; });
    /* ONE FRAME FOR EVERY TOPIC (2026-11-12, fxn-3d world/site-view "THE SWAP"): a drawn topic frame, the one shown or the one kept behind the home,
       draws the next object in place, without a new boot. Only an object whose page cannot swap (noSwap) loads the old way below */
    if (frames.topic && frames.topic._drawn && frames.topic._plain !== false && !noSwap[object]) return swapOpen(frames.topic, object, rect);
    return openFresh(object, rect);
  }
  /* noSwap: the objects whose own page draws a layer over the studio (site-view answers { noswap, side: 'next', why }), so only their own frame shows
     them whole. Each one is asked once per visit */
  var noSwap = {};
  /* THE SWAP from the stage's side. The frame is asked { swap, rect, bg }: rect is the page's slot in the FRAME's px, through the view's transform as it will
     stand (fitted on the box the frame showed last), so the frame fits the next object into the slot itself and the view never moves while the two pictures
     cross-fade inside it. From a topic page the frame is the shown one and holds the last object's picture until the next is whole; from the home the
     portal stays shown until the frame answers, and the two then change places, so the slot is never empty. A frame that answers { noswap } changed
     nothing: the object loads the old way (openFresh), and its frame cross-fades over this one. Twenty seconds with no answer is a noswap */
  function swapOpen(f, object, rect) {
    drop('next'); state.opening = object; root.setAttribute('data-stage-on', '');
    var box = f._box || defaultBox(), s = Math.min(rect.w / box.w, rect.h / box.h), tx = rect.x + rect.w / 2 - s * (box.x + box.w / 2), ty = rect.y + rect.h / 2 - s * (box.y + box.h / 2);
    var inFrame = { x: Math.round((rect.x - tx) / s), y: Math.round((rect.y - ty) / s), w: Math.round(rect.w / s), h: Math.round(rect.h / s) }, T = transformFor(rect, box);
    return new Promise(function (resolve) {
      /* hold: the last object's picture is held only when it is the one on screen (from the home the frame is out of sight, and its last object must not show) */
      f._swapWait = resolve; post({ swap: object, rect: inFrame, bg: canvasRGB(), hold: state.current === 'topic' }, 'topic');
      setTimeout(function () { if (f._swapWait === resolve) { f._swapWait = null; resolve({ noswap: object, why: 'the frame gave no answer in 20 s' }); } }, 20000);
    }).then(function (d) {
      if (frames.topic !== f || state.opening !== object) return false;   /* the visitor left this page meanwhile */
      state.opening = null;
      if (d.noswap) { if (d.side === 'next') noSwap[object] = d.why || true; if (window.console) console.warn('[stage] ' + object + ' did not swap in: ' + d.why); return openFresh(object, rect); }
      f._object = object; f.dataset.stageObject = object; state.object = object;
      view.style.transform = T; state.placed = rect; reveal('topic');
      return true;
    });
  }
  /* the object in a frame of its own (the first topic of a visit, or an object that cannot swap) */
  function openFresh(object, rect) {
    /* the home's portal does not linger behind a topic page while its object loads: the page shows on its own ground until the object is cut in */
    if (frames.portal) frames.portal.classList.remove('is-shown');
    /* the object of the page just left stays until the new one has drawn, and the two then cross-fade (cutToNext). It faded out at once on the
       first try of 2026-11-12, and the owner saw the empty slot for the whole load: "a big gap between the fade out and the reveal of the new one" */
    if (!frames.next || frames.next._object !== object) { drop('next'); load('next', object, canvasRGB(), 'object'); }
    state.opening = object;
    /* the stage is laid out while the object loads. On a fresh load of a topic page nothing had shown the stage yet, so it stood at display: none, the
       frame inside it was 0 x 0 and got no animation frames, and site-view (which answers `drawn` from one) never answered: the object joined only when
       whenDrawn gave up after 20 s, placed from no box at all (measured 2026-11-11, r6: canvas 1 x 1, no message in 11 s). The stage's own colour is the
       page's ground (setBg above), so the page looks the same with the stage under it */
    root.setAttribute('data-stage-on', '');
    var f = frames.next;
    function whenBox() { if (f._box) return Promise.resolve(); return new Promise(function (r) { var t = setTimeout(r, 600); var off = on('box', function (b, from) { if (frames[from] === f) { clearTimeout(t); off(); r(); } }); }); }
    return whenDrawn(f).then(function () { if (frames.next !== f) return false; return whenBox().then(function () { if (frames.next !== f) return false; cutToNext(); return place(rect).then(function () { return true; }); }); })
      .then(function (ok) { if (state.opening === object) state.opening = null; return ok; });
  }
  /* THE NEXT OBJECT LOADS WHILE THE POINTER RESTS ON ITS LINK (2026-11-12, owner: "the 3d between pages is bugged ... the load of them").
     Every topic object is its own frame, and a frame boots the whole studio view before it draws, so each page change waited for a full boot
     after the click. Now a link to a topic page (/fxn/<slug>: the bar's menus, the chips, the home's stones) that the pointer rests on for 120 ms,
     or that takes the focus, starts that boot: the frame is made as `next`, out of sight, and open() takes it when the click comes (the check
     above: frames.next._object === object). The object's name is the topic's own row (js/content/topics.js); a page that has not loaded the rows
     warms nothing. Never while a page's own object is still loading (state.opening): that frame is the page's, and it is never dropped for a guess */
  var aimT = null;
  function objectOf(href) {
    var m = /\/fxn\/([a-z0-9-]+)\/?$/.exec(href || ''), row = m && window.ArkTopics && ArkTopics.bySlug(m[1]);
    return row && row.object || null;
  }
  function prefetch(object) {
    if (!object || !VIEW || state.opening) return false;
    /* a topic of the one scene loads into the portal frame itself ({ warm }), never into a frame of its own */
    if (inScene(object)) { if (frames.portal && frames.portal._drawn) post({ warm: object }, 'portal'); return true; }
    if ((frames.topic && frames.topic._object === object) || (frames.next && frames.next._object === object)) return false;
    /* a drawn topic frame will swap the object in: it only reads the object's page now ({ warm }), and no frame is made */
    if (frames.topic && frames.topic._drawn && frames.topic._plain !== false && !noSwap[object]) { post({ warm: object }, 'topic'); return true; }
    mount(); drop('next'); load('next', object, canvasRGB(), 'object');
    return true;
  }
  ['pointerover', 'focusin'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      var a = e.target && e.target.closest && e.target.closest('a[href]'), o = a && objectOf(a.getAttribute('href'));
      clearTimeout(aimT);
      if (o) aimT = setTimeout(function () { prefetch(o); }, type === 'focusin' ? 0 : 120);
    }, true);
  });
  /* the stage steps aside on a page that does not stand on it (Learn, auth): the topic frames go, the portal frame waits */
  function off() { if (!el) return; drop('next'); drop('topic'); state.opening = null; state.current = frames.portal ? 'portal' : null; root.removeAttribute('data-stage-on'); hold(); }
  addEventListener('ark:route-ready', function () {
    var r = window.ArkUI && ArkUI.pageRouter, page = r && r.active, entry = page && ArkUI.pageCatalog && ArkUI.pageCatalog[page];
    var module = entry && entry.module;
    if (module !== 'intro' && module !== 'topic') off();
  });
  /* stage.play(name, opts): the shown frame plays a range its object exports by name (fxn-3d world/site-view { play }: RINGVIEW, GATE_OPEN, authscene's
     ARRIVE, MUTED, CONNECT) and holds its last frame. opts: then (a range name to loop once it has held), reverse, tag (the held answer's name, else the
     range's), rate (frames a second). Resolves true when the frame says `held` with that tag (a name the object does not export also answers held, with
     missing: then it resolves 'missing', still truthy, 2026-11-13), false when no frame is shown or none answers in 15 s */
  function play(name, opts) {
    opts = opts || {}; var from = state.current, tag = String(opts.tag || name);
    if (!from || !frames[from] || !/^[A-Z][A-Z_]*$/.test(String(name || ''))) return Promise.resolve(false);
    return new Promise(function (resolve) {
      var t = setTimeout(function () { off(); resolve(false); }, 15000);
      var off = on('held', function (h, who, missing) { if (who === from && h === tag) { clearTimeout(t); off(); resolve(missing ? 'missing' : true); } });
      post({ play: name, then: opts.then, reverse: !!opts.reverse, tag: tag, rate: opts.rate }, from);
    });
  }
  function on(type, fn) {
    (listeners[type] = listeners[type] || []).push(fn);
    /* the replay comes after the caller's own setup has run (a page subscribes before it has made the elements the handler places), never inside on() */
    var replay = type === 'ring' ? last.ring : type === 'segments' ? last.segments : null;
    if (replay) Promise.resolve().then(function () { if ((listeners[type] || []).indexOf(fn) >= 0) fn(replay, 'portal'); });
    return function () { var l = listeners[type] || []; var i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); };
  }
  /* THE ONE SCENE FOR TOPICS (owner, 2026-11-13: "One scene now"; 2026-11-14: the method approved, the look first). A topic whose object the portal
     frame builds (fxn-3d portalgen: TOTOPIC_<X>, LOOP_<X>, TOHOME_<X>) is played in that one frame, so the page never cuts to world/site-view. OFF
     until the owner approves each object's look: a visit turns it on for a test with ?onescene=keygate (a comma list). Only the portal generator
     page has these ranges, so the bundle and the old studio view never take this path */
  var ONE_SCENE = {};
  (function () { var m = /[?&]onescene=([a-z0-9,]+)/.exec(location.search || ''); if (m) m[1].split(',').forEach(function (o) { ONE_SCENE[o] = true; }); })();
  function inScene(object) { return !!ONE_SCENE[object] && (!!PORTAL_VIEW || /^(local|studio-gen)$/.test(source || '')); }
  /* openScene(object): the portal frame, unshifted as at /auth, plays the way to the topic and then its loop. leaveScene(): the way home, once */
  function openScene(object) {
    var up = String(object).toUpperCase();
    state.scene = object;
    return Promise.resolve(showPortal({})).then(function (shown) {
      if (shown === false || state.scene !== object) return false;
      /* the object starts loading at once (fxn world Game: TOTOPIC then starts about 1 s sooner); the frame keeps asks in order */
      post({ warm: object }, 'portal');
      return play('TOTOPIC_' + up, { then: 'LOOP_' + up });
    });
  }
  function leaveScene() {
    var o = state.scene; state.scene = null;
    return o && state.current === 'portal' ? play('TOHOME_' + String(o).toUpperCase()) : Promise.resolve(false);
  }
  window.ArkStage = {
    inScene: inScene, openScene: openScene, leaveScene: leaveScene,
    /* ready: a promise of true when a 3D source answers (the bundle or the studio), false when this host has none. source: 'bundle', 'studio' or null */
    ready: ready, get source() { return source; }, ms: ms, still: still,
    /* origin: where the 3D frame comes from once `ready` has answered (the site's own origin in a bundle, the studio in local development), else null.
       A page that links into the studio builds its link from this and never types the studio's address. The built view holds the site's objects only:
       a studio page outside it (the game, world/portal/game.html) is not in the bundle, so such a link exists only when source is 'studio' */
    get origin() { return ORIGIN; },
    slot: slot, warm: warm, showPortal: showPortal, open: open, place: place, off: off, post: post, on: on, miss: miss, play: play,
    get current() { return state.current; }, get object() { return state.object; },
    /* a warm frame no page has asked for yet is not a portal the visitor has seen: the home then shows its first load, not a return */
    portal: function () { var p = state.warm ? null : frames.portal; return { exists: !!p, alive: !!(p && p._drawn && !state.portalDead) }; },
    box: function () { var f = frames[state.current]; return f ? f._box : null; },
    loads: function (name) { var f = frames[name || 'portal']; return (f && f._loads) || {}; },
    /* what the stage holds right now, for a probe or the console: never for a page's logic */
    debug: function () { return { current: state.current, object: state.object, placed: state.placed, warm: state.warm,
      frames: Object.keys(frames).map(function (k) { var f = frames[k]; return k + ':' + (f ? (f._object || PORTAL) + (f._drawn ? ' drawn' : ' loading') + (f._box ? '' : f._nobox ? ' no box: ' + f._nobox : ' not measured') : '-'); }) }; }
  };
})();
