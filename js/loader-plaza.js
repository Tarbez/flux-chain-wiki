/* THE LOAD SCREEN (owner, 2026-11-11: "Starts empty, page loads one at a time smoothly, lazy load for insane smooth UX"; the approved nine-frame
   load board; fxn-3d docs/design/direction/portal-101/NOTES.md "The load board and the home hero"). Layer: app. Look: css/loader-plaza.css and the
   inline first-paint rules in index.html. It replaces the plaza gate of 2026-11-10 (two stills and the loader's own headline).

   What it is. The first paint is the empty ground: the two bright floor rings, the low disc and an empty bar, drawn by index.html alone (no script,
   no picture, no font). This file then shows what has really loaded, and lets the plaza arrive one stop at a time.
   ONE OBJECT (2026-11-11, the polish pass). The load shows the plaza alone in the middle of the page, with the bar clear under it. A cover in the
   ground's colour (scripts/loader-ground.mjs "THE COVER") hides the outer floor rings, the floor traces and the frame's edges, over the first
   paint and over the live frame alike; it opens with what arrives (uncover) and leaves when the lift starts (lift).

   The flow on a fresh load of / or /intro:
   1. EMPTY. html.plaza-hold keeps the loader up. The bar is empty.
   2. LOADS. Each thing that finishes adds its share to the bar: the shell (html.shell-ready), and what the studio's frame reports through the stage
      (ArkUI.stage.on('load'): view, page, document, pack bytes, meshes, pictures; fxn-3d js/editor/log.mjs loadSay), then the frame's first drawn
      picture. Nothing is timed: with no finished load the bar does not move.
   3. LIVE. js/pages/intro.js holds the stage's portal frame on the same empty ground (portal101 LOADSTART) and says plaza-drawn. The drawn ground
      fades and the frame under it shows: one object, no cut.
   4. STOPS. The plaza comes in as stops (portal101 PLAZASTOPS: one per stone, two for the mark, one for the floor rings). playStop(n, of) plays one.
      A stop plays when the share of loads it stands for has landed, one at a time, in order: the next starts only when the last has held, and never
      sooner than its part of the sequence's time after it started (FEEL: calm when the 3D showed early, capped when the load was slow). Each held stop adds its share to the bar, so the bar is full only when nothing is left to wait for.
   5. DONE. With the last stop held the bar fades and the loader says plaza-open by itself. Nothing is pressed (owner ruling 2026-11-11: the one
      "Enter FXN" is the hero's own, js/pages/intro.js .intro-portal-enter; a key or a click during the load changes nothing).
   6. HERO. On plaza-open intro.js plays the load's end into the hero (HEROIN, or PORTALIN on a document without the stops) and answers
      plaza-assembled; the loader is done and the page's chrome and words come in.
   Reduced motion: no stops. The page under the loader is the settled hero (intro.js holds PORTALREST), and the loader cross-fades
   onto it in 0.4 s once the shell is up and the portal has drawn.
   No live scene (another route, no studio on this host, or the studio silent for WAIT_ALL): the loader cross-fades onto the page by itself.
   It runs once per document load. Loaded as a plain script after the loader's markup (the page's CSP allows no inline script). */
(function () {
  'use strict';
  var root = document.documentElement, L = document.getElementById('world-loader');
  /* THE HERO'S PLACES, in one place (2026-11-11, audit F05). Layer: app. This file runs before the first paint and js/pages/intro.js runs after the
     shell, and both must put the 3D on the same pixels, so the arithmetic lives here once (window.ArkPlazaHero) and intro.js calls it.
     hero(at, wordsH)  where the portal frame must move so the portal stands in its hero place. `at` is where the document's hero camera draws the
                       portal: its centre `ox` right of the frame's centre (or `x` as a share of the width) and `y` down the frame, its outer radius
                       `R`, each as a share of the drawn frame's height. Side by side: the centre goes to HERO.x of the width. Stacked (4:3 and
                       narrow views): the portal stands above the words, scaled to the room between HERO.top and the words.
     load(at, wordsH)  the load's place: where the frame (and the first paint's drawing, on the same pixels) must move so the load's one object
                       and its bar stand in the middle of the page, and `bar`, the bar's place under it.
     ground()          the load's one object in the load camera's frame: the opening of the first paint's cover, read off the SVG
                       (scripts/loader-ground.mjs draws it through LOAD_CAM). Shares of the frame's height, from the frame's centre.
     lift(t, ms)       the first paint's cover follows the frame to the hero's place `t` in `ms` (the lift), on the frame's own curve. */
  var PH = window.ArkPlazaHero = (function () {
    /* rings, tall: the settled hero's whole picture over the portal's own width (measured at 1440 x 900: the outer floor ring is 1.52 portals
       wide, and the portal with its rings and the glow under it is 1.15 portals high) */
    /* 2026-11-12, round 8 of the audit against the owner's picture: the hero camera itself now frames the portal at the picture's size and place
       (fxn-3d portal101r113h4, its HEROIN camera keys: further back, aimed lower and left), so the frame is drawn full size (k 1) and the city
       fills the width; NOW is that camera's portal (centre 24% of the height right of the frame's centre, 32% down, outer radius 24% of the height) */
    var HERO = { x: .684, y: .32, k: 1, top: 80, pad: 40, rings: 1.52, tall: 1.15 }, NOW = { ox: .24, y: .32, R: .244 }, kept = null;
    function stacked() { return innerWidth / innerHeight < 1.45 || innerWidth < 900; }
    function hero(at, wordsH) {
      var W = innerWidth, H = innerHeight, Hd = Math.min(H, W / 1.6), px = at.ox != null ? W / 2 + at.ox * Hd : at.x * W, py = H / 2 + (at.y - .5) * Hd, R = at.R * Hd;
      /* SIDE BY SIDE (owner's home picture, 2026-11-12): the portal is drawn at HERO.k of the frame's size and its centre stands at HERO.x across and
         HERO.y down the view (the picture: centre at 65% / 31%, ring about 29% of the width). The frame is scaled about its own centre (the view's
         centre), so the move is what is left after the scale. Before: k 1 and no move up, the centre at 43% */
      /* at full size the camera places the portal itself (round 8): the frame does not move. The frame's own measure of the portal now counts the
         orbit and the lights round it, and moving the frame by it lifted the scene about 100 px into the top bar (seen in the site, 2026-11-12) */
      /* SQUARE ON (owner 2026-11-12, "symmetrically perfect"): the hero camera now looks straight at the portal (yaw 0, aim on its axis), so the
         portal stands at the frame's centre and the frame moves sideways by (HERO.x - 0.5) of the width to put it at HERO.x. An aim off the axis had
         placed it there before, but showed the ring's inner wall on one side. Only a sideways move: the camera still sets the height */
      if (!stacked() && HERO.k === 1) return { dx: Math.round((HERO.x - .5) * W), dy: 0, k: 1, stack: false, sx: HERO.x * W, sy: HERO.y * H, sR: NOW.R * Hd };
      if (!stacked()) { var ks = HERO.k, cx = W / 2, cy = H / 2;
        return { dx: Math.round(HERO.x * W - cx - ks * (px - cx)), dy: Math.round(HERO.y * H - cy - ks * (py - cy)), k: ks, stack: false, sx: HERO.x * W, sy: HERO.y * H, sR: R * ks }; }
      /* STACKED, THE PORTAL FILLS ITS ROOM (2026-11-11, the polish pass: on a phone it stood 140px wide in 380px of empty ground, because the
         frame is drawn at the view's width over 1.6 and was never scaled up). `fit` is the room itself, the bound when the portal must shrink.
         `grow` is how large it may be drawn when there is room to spare: its floor rings (HERO.rings portals wide) stay inside the view, its
         glow (HERO.tall portals high with the rings) stays above the words, and it is never drawn more than twice its size */
      var low = H - HERO.pad - (wordsH || 280) - 18, fit = Math.min(low - HERO.top, W - 32), grow = Math.min((low - HERO.top) / HERO.tall, (W - 32) / HERO.rings, 4 * R);
      var D = Math.max(120, Math.min(fit, Math.max(2 * R, grow))), k = D / (2 * R);
      return { dx: Math.round((W / 2 - px) * k), dy: Math.round((HERO.top + low) / 2 - H / 2 - (py - H / 2) * k), k: +k.toFixed(4), stack: true, low: low, sx: W / 2, sy: (HERO.top + low) / 2, sR: D / 2 };
    }
    /* THE LOAD'S ONE OBJECT (2026-11-11, the polish pass): what the load screen shows is the opening of the first paint's cover (the dais, the
       stones and the two bright rings; scripts/loader-ground.mjs "THE COVER" writes its box on the cover's group). Shares of the frame's height
       from the frame's centre: left, top, right, bottom. With no cover to read (a bare document), portal101r113's own */
    function ground() {
      if (kept) return kept;
      var svg = L && L.querySelector('svg.plaza-ground'), vb = svg && svg.viewBox && svg.viewBox.baseVal, c = svg && svg.querySelector('.c[data-box]');
      var b = c && vb && vb.height > 0 ? c.getAttribute('data-box').split(' ').map(function (v) { return parseFloat(v) / vb.height; }) : [];
      kept = b.length === 4 && b.every(isFinite) ? { l: b[0], t: b[1], r: b[2], b: b[3] } : { l: -.321, t: -.172, r: .845, b: .421 };
      return kept;
    }
    function load(at, wordsH) {
      var W = innerWidth, H = innerHeight, Hd = Math.min(H, W / 1.6), h = hero(at, wordsH), g = ground();
      /* THE LOAD STANDS IN THE CENTRE OF THE PAGE (owner 2026-11-11: "it is not centered"). The load is its own screen (css/loader-plaza.css
         "THE LOAD IS ITS OWN SCREEN"), with no words beside it. The lift into the hero then moves the frame from here to the hero's place
         (js/pages/intro.js heroIn) */
      /* ONE OBJECT IN THE MIDDLE, THE BAR CLEAR UNDER IT (2026-11-11, the polish pass). The object (ground(): the cover's opening) and the bar
         under it are one group, and the frame is moved until that group stands on the page's centre, across and down, at every size, stacked or
         side by side. The bar stands BAR.gap under the opening, so it never lies on a stone or a ring. A view too small for the group at the
         hero's scale (a phone held upright) draws the load smaller: the group keeps BAR.pad to every edge */
      var gw = (g.r - g.l) * Hd, gh = (g.b - g.t) * Hd + BAR.gap + BAR.h;
      var k = Math.min(h.k, (W - 2 * BAR.pad) / gw, (H - 2 * BAR.pad) / gh), cdx = -Math.round(k * (g.l + g.r) / 2 * Hd);
      var top = k * g.t * Hd, bottom = k * g.b * Hd, cdy = -Math.round((top + bottom + BAR.gap + BAR.h) / 2);
      return { dx: cdx, dy: cdy, k: +k.toFixed(4), stack: h.stack, low: h.low,
        bar: { x: Math.round(W / 2), y: Math.round(H / 2 + bottom + cdy + BAR.gap + BAR.h / 2), w: Math.round(Math.max(120, .18 * k * Hd)) } };
    }
    /* the bar under the object, in px: its gap to the opening and the group's least room to the page's edges (both 18, a step of the scale),
       and its own height */
    var BAR = { gap: 18, pad: 18, h: 4 };
    /* LOAD_HOLD: what the portal frame is asked to hold under the load screen (the empty ground, else the plaza at rest on a document without the
       load stops). One name for the two files that ask for it: js/ark/stage.js starts the frame early with it (warmHold, set below when this load
       will show the portal) and js/pages/intro.js asks the stage for the same frame, which must be the same address */
    return { HERO: HERO, NOW: NOW, LOAD_HOLD: 'HEROIN.PORTALREST',   /* 2026-11-12: the frame is asked for the hero's rest directly (the plaza load is off; was 'LOADSTART.PLAZAREST') */ stacked: stacked, hero: hero, load: load, ground: ground };
  })();
  if (!L) return;
  /* THE PLAZA LOAD IS OFF (owner, 2026-11-12: "stop moving and animate the home object. Just have a nice fast logo small compacted neat and then it
     disappears when the 3d home is ready"; "no intro page anymore, only a site quick loading buffer"; "for the first time", so moves inside the site
     never show it). Everything after the `return` below (the stops, the bar, the lift, the cover) is the old path, kept and not run: redesign dresses,
     never removes. What runs instead is the buffer: the small DEFXN mark (index.html #world-loader.buffer) until the home's 3D frame has drawn its
     rest, then a 180 ms fade and the element is removed. The frame is warmed straight onto the hero's rest hold, already in its shifted place. */
  (function buffer() {
    var still = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches), SAFETY_MS = 4000, FADE_MS = 180, ROUTE_DRAWN_MS = 1200;
    var home = /^\/(?:intro\/?)?$/.test(location.pathname), gone = false;
    root.classList.add('plaza-hold');
    /* the home's words (#hero-first, written by the build) are made ready under the buffer; another route's copy is taken out of the document */
    var first = document.getElementById('hero-first');
    if (first && !home) { first.remove(); first = null; }
    if (first) {
      var firstPlace = function () { if (first.isConnected) first.classList.toggle('hero-stack', PH.stacked()); else removeEventListener('resize', firstPlace); };
      firstPlace(); first.hidden = false; first.classList.add('is-on'); addEventListener('resize', firstPlace);
    }
    if (home) PH.warmHold = PH.LOAD_HOLD;
    function leave() {
      if (gone) return; gone = true; clearTimeout(safety);
      /* the home shows at once under the fading mark: plaza-hold goes first, plaza-done (what the picture tool waits for) when the fade ends */
      /* THE HOME REVEAL (owner, 2026-11-12): on a first load of the home the parts come in one after another (css/loader-plaza.css "THE HOME REVEAL").
         The class is set in the same tick as plaza-hold goes, so no part shows whole for a frame, and removed after the last part ends (1800 ms).
         Not for reduced motion, and not for the way back from /auth (html.flow-in has its own entrance); the words stay in the document either way */
      if (home && !still && !root.classList.contains('flow-in')) {
        /* THE WORDS STAND WHEN THE REVEAL ENDS (2026-11-13, measured in the FXN Browser). The tag, the headline and the line carry their own entrance
           (css/world-pages.css hero-word-in), which played under the buffer. The reveal's rule outranks it; when the class went at 1900 ms the old
           entrance took over as a new animation and played again: the three went to opacity 0 and rose a second time over 400 ms. .is-taken is the
           words' own "stand as you are" (css/loader-plaza.css), set before the reveal starts, so nothing is left to play when the class goes */
        var revealWords = document.querySelector('.intro-portal-words'); if (revealWords) revealWords.classList.add('is-taken');
        root.classList.add('home-reveal'); setTimeout(function () { root.classList.remove('home-reveal'); }, 1900);
        /* THE 3D BUILDS IN WITH THE PAGE (owner 2026-11-12, FXN Core Site World): the frame held the rest behind the mark; now it plays REVEAL, the
           portal generator's build (fxn-3d world/portal101 REVEAL: 36 frames at 24 fps, ending on the rest frame, so it stays there). It starts while
           the page's reveal still has the frame near opacity 0 (css/loader-plaza.css), so the step from the rest to the build's first frame is not seen */
        var st = window.ArkUI && ArkUI.stage;
        if (st && st.play) st.play('REVEAL', { rate: 24 });
      }
      root.classList.add('buffer-went'); root.classList.remove('plaza-hold', 'plaza-live');
      L.classList.add('buffer-out'); L.setAttribute('aria-busy', 'false');
      setTimeout(function () { root.classList.add('plaza-done'); if (L.parentNode) L.parentNode.removeChild(L); }, still ? 0 : FADE_MS);
    }
    var safety = setTimeout(leave, SAFETY_MS);
    /* the home leaves when its hero has settled (intro.js says ark-hero-settled once the frame has drawn the rest hold, or gave up on the 3D) */
    if (home) addEventListener('ark-hero-settled', leave, { once: true });
    else {
      /* another first route: the buffer waits for that page, then for its 3D frame's first drawing, at most ROUTE_DRAWN_MS more */
      addEventListener('ark:route-ready', function () {
        var done = false, go = function () { if (!done) { done = true; leave(); } };
        setTimeout(go, ROUTE_DRAWN_MS);
        if (window.ArkUI && ArkUI.stage && ArkUI.stage.on) ArkUI.stage.on('drawn', go);
      }, { once: true });
    }
  })();
  return;
  L.classList.add('plaza'); root.classList.add('plaza-hold');
  var still = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  var home = /^\/(?:intro\/?)?$/.test(location.pathname);
  /* THE HOME'S FIRST PAINT (audit F05): the drawn ground stands where the live frame will (the hero's transform), its left part fades out under the
     hero's words, and the bar is small, under the plaza (css/loader-plaza.css .hero-load). Placed again on a resize while the loader is up */
  function placeLoad(at, wordsH) {
    var t = PH.load(at && at.R ? at : PH.NOW, wordsH > 0 ? wordsH : 0);
    L.style.setProperty('--load-t', 'translate(' + t.dx + 'px, ' + t.dy + 'px) scale(' + t.k + ')');
    L.style.setProperty('--load-bar-x', t.bar.x + 'px'); L.style.setProperty('--load-bar-y', t.bar.y + 'px'); L.style.setProperty('--load-bar-w', t.bar.w + 'px');
  }
  /* intro.js places the ground again once it knows the words' height and the document's own portal place (PH.placeLoad) */
  /* the lift: the cover goes with the frame (the same move, time and curve as css/world-pages.css --hero-t) while it fades (css/loader-plaza.css
     .opening), so its edge never slides over the picture under it */
  function lift(t, ms) {
    lifted = true; L.style.setProperty('--load-ms', (ms || 0) + 'ms');
    L.style.setProperty('--load-t', 'translate(' + t.dx + 'px, ' + t.dy + 'px) scale(' + t.k + ')');
  }
  var lifted = false;
  if (home) { L.classList.add('hero-load'); placeLoad(); PH.placeLoad = function (at, wordsH) { if (!lifted) placeLoad(at, wordsH); }; PH.lift = lift; addEventListener('resize', function () { if (!finished && !lifted) placeLoad(); }); }
  /* THE HOME'S WORDS SHOW NOW (2026-11-11, speed lane 1C; audit F05). index.html carries the hero's words as markup (#hero-first, written by the
     build from the manifest); this script, the first one the page runs after its sheets, shows them on the home, over the drawn ground, before any
     shell script has been asked for. Stacked or side by side is decided here as js/pages/intro.js decides it for the page (PH.stacked), again on a
     resize for as long as the section stands. intro.js moves the words into its page and takes the section away (css/loader-plaza.css #hero-first).
     On another route the section is taken out of the document here, so that page never holds a second, hidden h1 (a reader of "the page's
     headline", a screen reader or a test, finds the page's own); the home's page then builds its words itself when the visitor goes there */
  var first = document.getElementById('hero-first');
  if (first && !home) { first.remove(); first = null; }
  if (first) {
    var firstPlace = function () { if (first.isConnected) first.classList.toggle('hero-stack', PH.stacked()); else removeEventListener('resize', firstPlace); };
    firstPlace(); first.hidden = false; first.classList.add('is-on'); addEventListener('resize', firstPlace);
  }
  /* the home's load plays wherever the 3D frame is there. Whether it is, the stage says once it has loaded (ArkUI.stage.ready: the site's bundled
     view, or the studio in local development; never the host name). has3d: null until it answers */
  var want3d = home && !still, has3d = null;
  /* the hold the stage (js/ark/stage.js) makes the portal's frame with when the shell is up (ArkStage.warm, called by js/main.js), before the
     home's page has come. Not sooner: the frame's files would go down the line ahead of the shell's scripts */
  if (want3d) PH.warmHold = PH.LOAD_HOLD;
  var t0 = performance.now();
  /* ceilings, in ms: the whole load from the first paint, the pressed open's held answer, and one stop's held answer */
  var WAIT_ALL = 22000, WAIT_BUILT = 6000, WAIT_STOP = 3000;
  /* THE LOAD'S FEEL, in one place (2026-11-11). Measured before this: every load had landed before the 3D showed, so the empty ground stood for
     3.4 s (warm) to 7.7 s (cold) and then all fifteen stops ran back to back. Now the stops share one time budget, and each stop gets an equal part
     of it: a stop never starts sooner than its part after the one before it started, and it plays at the rate that fills its part.
     CALM_MS  the whole sequence when the 3D showed early (within EARLY_MS of the first paint): one stone at a time, calmly.
     CAP_MS   the whole sequence when the load was slow: a slow load is not made slower.
     Between the two, every millisecond the 3D came later than EARLY_MS is taken off the sequence, down to CAP_MS.
     RATE_MIN and RATE_MAX bound a stop's frame rate (the film's own rate is 24) */
  /* Owner 2026-11-11: "shorten the load to about 3 seconds. Same stones, same order, faster." The fifteen stops take 1.6 s whenever the 3D shows
     (CALM_MS was 5200 and CAP_MS 2500), and the lift into the hero plays at twice the film's rate, 1.33 s (js/pages/intro.js heroIn): 2.9 s from
     the first stone to the hero. RATE_MAX went from 90 to 120 so a stop of 10 frames fits its part of 107 ms */
  var FEEL = { CALM_MS: 1600, CAP_MS: 1600, EARLY_MS: 1500, RATE_MIN: 24, RATE_MAX: 120, LAG_MS: 40 }, seqMs = FEEL.CAP_MS;
  function stopMs() { return seqMs / of; }
  /* THE SEQUENCE KEEPS ITS OWN CLOCK (2026-11-11, speed lane 1). Measured on the build node (cold, 5 loads): the 15 stops took about 316 ms each
     against a part of 275, so the sequence ran 0.6 s over its budget. Cause: a stop played at the rate that fills its whole part, and its `held`
     answer comes after that (the frame waits two animation frames for the stones' places, then the message crosses), and the next stop waited for
     that answer. Each stop paid the answer's delay on top of its part.
     Now stop n is due at seqStart + n parts, and it plays at the rate that ends it `lag` before the next one is due, so the answer lands on the
     clock. `lag` is measured: how much later than the range's own length the last answers came (LAG_MS until the first one is measured).
     A stop that held late is followed on the clock, so the whole sequence keeps its designed length; it is never shorter (no stop starts before
     it is due). A stop that waited for a load (more than half a part late) moves the clock instead: nothing rushes to catch a slow load up. */
  var seqStart = 0, lag = FEEL.LAG_MS, lagSeen = 0, playMs = 0;
  function stopLen(n) { return stops ? stops[n][1] - stops[n][0] : (plazaIn[1] - plazaIn[0]) / of; }
  /* frames a second that play stop n in `room` ms (two decimals: the frame steps by the clock, so a rate need not be whole) */
  function stopRate(n, room) { return Math.max(FEEL.RATE_MIN, Math.min(FEEL.RATE_MAX, Math.round(stopLen(n) * 100000 / room) / 100)); }
  /* the shares of the bar that are loads; the stops add one share each */
  var UNITS = { shell: 1, view: 1, page: 1, document: 1, pack: 2, mesh: 1, picture: 1, drawn: 1 }, LOAD_UNITS = 9;
  var have = { shell: 0, view: 0, page: 0, document: 0, pack: 0, mesh: 0, picture: 0, drawn: 0 }, seen = {};
  var stops = null, plazaIn = null, of = 15, next = 0, held = 0, playing = false, startedAt = 0, stopTimer = 0;
  var live = false, opened = false, finished = false, stage = null;
  /* the loader plays the stops, so intro.js plays none (its contract: window.ArkPlazaStops) */
  if (want3d) window.ArkPlazaStops = true;

  function loadShare() { var s = 0; for (var k in UNITS) s += UNITS[k] * have[k]; return s / LOAD_UNITS; }
  function show() {
    var k = want3d ? (loadShare() * LOAD_UNITS + held) / (LOAD_UNITS + of) : have.shell;
    L.style.setProperty('--plaza-fill', Math.max(0, Math.min(1, k)).toFixed(4));
  }
  function took(kind, done, total) {
    if (!(kind in have) || !(total > 0)) return;
    seen[kind] = true; have[kind] = Math.max(have[kind], Math.min(1, done / total));
    /* a boot that reads no pack (one mesh, or ?nopack) has no pack bytes to wait for: the meshes' own count stands for them */
    if (kind === 'mesh' && have.mesh >= 1 && !seen.pack) have.pack = 1;
    show(); pump();
  }

  /* THE SEAM (fxn-3d portal101 PLAZASTOPS): play stop n of `of` and hold its end. With the document's stops it is the stage's own range call,
     answered by held 'stop:<n>'. On a document without them (portal101r109) the old reveal, PLAZAIN, is cut into `of` equal parts, answered by
     held 'load:<n>' */
  function playStop(n, total, rate) {
    if (stops) { stage.post({ range: stops[n], tag: 'stop:' + n, rate: rate }, 'portal'); return 'stop:' + n; }
    var a = plazaIn[0], b = plazaIn[1];
    stage.post({ range: [Math.round(a + (b - a) * n / total), Math.round(a + (b - a) * (n + 1) / total)], tag: 'load:' + n, rate: rate }, 'portal'); return 'load:' + n;
  }
  var waitTag = null;
  /* A HIDDEN PAGE (a tab opened in the background, measured 2026-11-11: it gets no animation frames at all, so no stop it is asked to play ever
     holds). The load then finishes by state: the last stop's end is asked for as one frame-long range, the stops count as held, and the loader goes
     on. The studio answers that range on the first frame it gets, which is when the visitor looks: they find the plaza whole, and the hero follows */
  function finishStops() {
    clearTimeout(stopTimer); playing = false; waitTag = null; uncover(of);
    /* the load was not played: intro.js then holds the hero's rest frame and plays no lift (its plaza-open listener reads this) */
    window.ArkPlazaSkipped = true;
    if (stage && has3d !== false && (stops || plazaIn)) { var end = stops ? stops[of - 1][1] : plazaIn[1]; owed = false; stage.post({ range: [end, end], tag: (stops ? 'stop:' : 'load:') + (of - 1) }, 'portal'); }
    else owed = true;   /* the frame's ranges are not known yet: asked for when they come (the segments listener in meet()) */
    next = held = of; show();
  }
  var owed = false;
  document.addEventListener('visibilitychange', function () { pump(); });
  /* a page can get no frames and still say it is visible (measured 2026-11-11 in the FXN Browser: a tab that is not in front has document.hidden
     false and 0 frames in 3 s). So frames are watched themselves: `unseen` is true once three watch ticks in a row found the last frame older
     than 3 s (three, because one long task holds frames and timers back together, and the timer may run first after it; 3 s, because the
     studio's first draw can hold the frames of a page in front for a while, and that page must never be taken for a hidden one) */
  var lastFrame = performance.now(), stale = 0;
  (function beat() { lastFrame = performance.now(); if (!finished) requestAnimationFrame(beat); })();
  function unseen() { return document.hidden || stale >= 3; }
  function pump() {
    if (finished) return;   /* the visitor left the home during the load: no further stop is asked of a frame nobody sees */
    if (live && !opened && next < of && unseen()) { finishStops(); settle(); return; }
    if (!live || playing || opened || next >= of) return;
    /* stop n stands for the loads up to share (n + 1) / of */
    if (loadShare() + 1e-9 < (next + 1) / of) return;
    var now = performance.now(), part = stopMs();
    if (!seqStart) seqStart = now;
    var due = seqStart + next * part;
    if (now < due) { clearTimeout(dueTimer); dueTimer = setTimeout(pump, due - now); return; }
    if (now - due > part / 2) { seqStart += now - due; due = now; }
    var rate = stopRate(next, Math.max(part / 2, due + part - now - lag));
    uncover(next); playing = true; startedAt = now; playMs = stopLen(next) * 1000 / rate; waitTag = playStop(next, of, rate);
    clearTimeout(stopTimer); stopTimer = setTimeout(function () { stopHeld(waitTag); }, WAIT_STOP);
  }
  var dueTimer = 0;
  /* THE COVER OPENS WITH WHAT ARRIVES (scripts/loader-ground.mjs "THREE COVERS"; css/loader-plaza.css .stones-in, .mark-in). The empty ground
     shows the floor alone. The first stone's stop opens the cover to the stones' height. The mark's first stop opens it to the mark's: with
     the document's stops that is the third stop from the end (fxn-3d portal101 PLAZASTOPS: twelve stones, two for the mark, one for the
     rings); the old reveal cut into parts brings the mark with the stones, so both open at once */
  function uncover(n) {
    L.classList.add('stones-in');
    if (!stops || n >= of - 3) L.classList.add('mark-in');
  }
  /* real: the frame's own answer (not the ceiling's): its delay past the range's length is the lag the next stops allow for */
  function stopHeld(tag, real) {
    if (!playing || tag !== waitTag) return;
    if (real) { var over = Math.max(0, Math.min(stopMs() / 2, performance.now() - startedAt - playMs)); lag = lagSeen++ ? (lag + over) / 2 : over; }
    clearTimeout(stopTimer); playing = false; waitTag = null; next++; held = next; show();
    /* the last stop's answer may come a few ms before the sequence's own end: the load goes on at that end, never before it */
    if (held >= of) { var left = seqStart + of * stopMs() - performance.now(); if (left > 1 && !unseen()) setTimeout(settle, left); else settle(); } else pump();
  }

  /* the stage arrives with the shell's scripts, after this file: its kept counts are read once, then each new one as it comes */
  function meet() {
    /* window.ArkStage: the stage's own name. It is there from the script after this one, before the shell makes ArkUI (js/ark/stage-attach.js) */
    if (stage || !window.ArkStage) return;
    stage = window.ArkStage;
    /* no 3D on this host: nothing to wait for, the loader cross-fades onto the page (the tick below) */
    stage.ready.then(function (ok) { has3d = !!ok; if (!ok) { want3d = false; window.ArkPlazaStops = false; show(); } });
    var kept = stage.loads ? stage.loads('portal') : {}; for (var k in kept) took(k, kept[k].done, kept[k].total);
    stage.on('load', function (l, from) { if (from === 'portal') took(l.kind, l.done, l.total); });
    stage.on('segments', function (d, from) {
      if (from !== 'portal') return;
      stops = Array.isArray(d.stops) && d.stops.length && d.loadStart && d.heroIn ? d.stops : null; plazaIn = d.plazaIn || null;
      if (stops) of = stops.length;
      if (owed) finishStops(); else show();
    });
    stage.on('held', function (h, from) { if (from === 'portal') stopHeld(h, true); });
    stage.on('drawn', function (d, from) { if (from === 'portal' && still) portalDrawn = true; });
  }
  var portalDrawn = false;
  /* intro.js: the portal frame holds the empty ground (LOADSTART), or the plaza at rest on a document without the stops */
  addEventListener('plaza-drawn', function () {
    if (!want3d || live || opened) return;
    meet(); if (!stage) return;
    /* the frame's first picture has landed: a picture count that never came means the document names no pictures */
    have.drawn = 1; if (!seen.picture) have.picture = 1;
    /* a drawn frame has its view, page, document and meshes by then, whether or not each count reached this page */
    have.view = have.page = have.document = have.mesh = have.pack = 1;
    if (!stops && !plazaIn) { want3d = false; show(); return; }   /* no reveal to play: the page shows as it is */
    if (!stops) stage.post({ frame: plazaIn[0] }, 'portal');   /* the old reveal's first frame, the empty floor */
    /* the next frame, so the frame's picture is on screen before the drawn ground fades; a hidden page gets no frame, so it goes by the clock */
    var goLive = function () { if (live) return; live = true; seqMs = Math.max(FEEL.CAP_MS, Math.min(FEEL.CALM_MS, FEEL.CALM_MS - Math.max(0, performance.now() - t0 - FEEL.EARLY_MS))); L.classList.add('is-live'); root.classList.add('plaza-live'); show(); pump(); };
    setTimeout(function () { if (document.hidden) goLive(); else { requestAnimationFrame(goLive); setTimeout(goLive, 400); } }, stops ? 0 : 150);
  });
  addEventListener('plaza-assembled', function () { done(); });

  if (want3d) L.setAttribute('aria-busy', 'true');
  /* every load has landed and every stop has held: the loader asks for nothing (owner ruling 2026-11-11: one "Enter FXN", the hero's own; nothing
     a visitor must press to see the home). The bar fades and the load goes straight on into the hero */
  function settle() { if (opened) return; L.setAttribute('aria-busy', 'false'); open(); }

  function shellUp() { return root.classList.contains('shell-ready') || root.classList.contains('world-ready'); }
  /* a watch on states that send no event of their own (the shell's class, the stage's arrival, the manifest's copy); it moves no bar by itself */
  /* ANOTHER ROUTE'S WORDS DO NOT WAIT FOR THE CLOCK (2026-11-11, speed lane 1). Measured on the build node, /fxn/keepers, cold: first paint at 160 ms,
     words readable at 1,716 ms, and every one of the page's requests had finished before that. Cause, all of it here and in css/loader-plaza.css:
     the loader opened no sooner than 400 ms and only on a 100 ms tick, faded for 450 ms while the page under it stayed hidden, waited 150 ms more,
     and only then let the page fade in (0.4 s). Now, on a route that is not the home: the loader opens when the router says the page is mounted
     (ark:route-ready; ROUTE_WAIT is the ceiling for a route that never says so), and html.plaza-cross lets the page fade in while the loader
     fades out, one cross-fade of 0.4 s. The home keeps its own timing: its words never waited (html.hero-up) */
  var routed = false, ROUTE_WAIT = 4000;
  addEventListener('ark:route-ready', function () { routed = true; if (!home) watch(); });
  var tick = setInterval(watch, 100);
  function watch() {
    var t = performance.now() - t0;
    if (!have.shell && shellUp()) { have.shell = 1; show(); pump(); }
    meet();
    /* the studio is silent past the ceiling, or the page is hidden and the studio has not drawn (it cannot, with no frames): stop waiting for it.
       The last stop is still asked for, so intro.js, which waits for it before the hero, goes on once the studio draws */
    stale = performance.now() - lastFrame > 3000 ? stale + 1 : 0;
    if (want3d && live && !opened && unseen()) pump();
    if (want3d) { if (!opened && !live && have.shell && (t >= WAIT_ALL || (unseen() && t >= 1500))) { finishStops(); want3d = false; show(); } else if (!opened && live && t >= WAIT_ALL + WAIT_STOP * 2) { finishStops(); settle(); } return; }
    if (opened || !have.shell) return;
    /* no live scene to wait for. Reduced motion on the home: the settled hero is the page itself, so the loader waits for its portal (6 s at most) */
    if (home && still && stage && has3d !== false && !portalDrawn && t < 6000) return;
    if (home ? t >= 400 : routed || t >= ROUTE_WAIT) open();
  }

  function open() {
    opened = true; show();
    if (!home && !live) root.classList.add('plaza-cross');
    L.classList.add('opening');
    /* intro.js plays the load's end into the hero on plaza-open and says plaza-assembled when it holds; with no live scene under the loader the
       page takes the same event (so a portal that drew late still goes on to its hero) and the loader's own cross-fade is 0.4 s */
    if (home) dispatchEvent(new Event('plaza-open'));
    setTimeout(done, live ? WAIT_BUILT : 450);
  }
  function done() {
    if (finished) return; finished = true; clearInterval(tick); clearTimeout(stopTimer);
    setTimeout(function () { root.classList.add('plaza-done'); root.classList.remove('plaza-hold', 'plaza-live'); L.setAttribute('aria-hidden', 'true'); }, 150);
  }
})();
