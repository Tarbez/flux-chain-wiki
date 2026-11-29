/* PARKED 2026-11-13: the SCENE (authscene7) object path and FLOW's 'gate' mode. Verbatim blocks from js/pages/auth.js. See README.md. */
/* ---- js/pages/auth.js lines 890-913 (as of 2026-11-13, before parking) ---- */
      var SCENE = {
        /* THE ONE PLACE TO SWAP THE SCENE. Today the stage draws only its portal object (js/ark/stage.js showPortal), so every phase holds the
           closed portal. When studio document authscene1 lands, its hold names go here, and stage.showPortal must accept an object name
           (patch note: docs/design/auth/AUTH-SCENE-STAGE-PATCH.md; stage.js belongs to another editor). */
        /* authscene2 (fxn-3d studio, version 2 built from library parts by the Game session's editor 8, 2026-11-12; authscene1 is kept as it
           was): its marks at 30 fps are arrive 0-59, muted 60-95 (the still pose the chips are measured on), connect 96-140 */
        /* site-view plays and holds only UPPER-case ranges the object exports (world/site-view "play"), so the marks are exported as these */
        object: 'authscene7', arrive: 'ARRIVE', muted: 'MUTED', connect: 'CONNECT'
      };
      /* ONE WORLD (owner, 2026-11-12: "the camera move and the gate opens up then animate the auth page design. I do not want it all disconnected").
         The home's own document (stage object portal101, fxn-3d portal101r113h4) carries the way here: TOAUTH (the camera moves in, the home ring's
         blocks split into the two arcs, the home's parts break away while the dock and plates build in), AUTH (the still pose the chips are laid on,
         the same camera and plates as authscene7 round 10) and TOHOME (the way back). The page asks the frame that already stands, so nothing is
         swapped and nothing cuts. FLOW.on stays false until portal101 exports those ranges; then this replaces SCENE's own object. FLOW.look names
         the plate layout the chips use (css/auth.css [data-scene="authscene7"]), which AUTH shares */
      var FLOW = { on: true, object: 'portal101', open: 'TOAUTH', auth: 'AUTH', back: 'TOHOME', rest: 'HEROIN.PORTALREST', look: 'authscene7', ms: 2033, cardIn: 'CARDIN', mode: 'mute' }, flowing = false;
      var sc = ArkUI.stage || window.ArkStage, sceneHeld = '', still = !!(ArkUI.prefersReducedMotion && ArkUI.prefersReducedMotion());
      /* the chips lie on the scene's own plates only when the stage really draws authscene1 (a stage that can draw only its portal draws that
         instead, and the chips then keep their own filled faces): data-scene on the page says which */
      function sceneSeen() {
        var f = document.querySelector('.site-stage-frame.is-shown');
        if (FLOW.on) { if (f && f.dataset.stageObject === FLOW.object) page.setAttribute('data-scene', FLOW.mode === 'mute' ? 'world' : FLOW.look); else page.removeAttribute('data-scene'); return; }
        if (f && f.dataset.stageObject === SCENE.object) page.setAttribute('data-scene', SCENE.object); else page.removeAttribute('data-scene');
      }

/* ---- js/pages/auth.js lines 916-957 (as of 2026-11-13, before parking) ---- */
      function flowArrive() {
        var p = sc.portal ? sc.portal() : { alive: false };
        var shown = p.alive ? sc.showPortal({}) : sc.showPortal({ hold: FLOW.rest });
        sceneHeld = 'arrive'; flowing = true;
        /* FXN CORE SITE WORLD, the auth concept (owner, 2026-11-12, later the same day: "the concept of going to the auth is to mute it and only show
           two options, and maybe not mute it fully 100% but like 80%"; "rendering of different object" was the defect). FLOW.mode 'mute': the
           home world stays as it stands (no TOAUTH, no dock or arcs), the page mutes it to about 80% (css/auth.css [data-scene="world"]) and the two
           options are the only bright things. 'gate' keeps the earlier way (TOAUTH to the auth pose) for comparison */
        if (FLOW.mode === 'mute') {
          document.documentElement.setAttribute('data-flow-at', 'mute');
          /* IN AND OUT BETWEEN THE TWO PAGES (owner, 2026-11-13: "the in and out has to be there to be tested between the two pages the home and the
             auth page"): coming from the home, the generated portal plays OUT (its breakaway exit, fxn-3d world/portalgen site.html) while the world
             mutes; the home plays IN on the way back (js/pages/intro.js). A frame without OUT answers held + missing and stays as it is */
          var fromHome = p.alive && sc.play;
          return Promise.resolve(shown).then(function (r) {
            flowing = false; if (r === false) return false; sceneHeld = 'muted'; sceneSeen();
            /* OUT, then IN: the home's portal breaks away and the same portal builds again inside the muted world, so the city never shows the
               empty ring-shaped gap its cut leaves (seen in mac11/p1440-auth.png after OUT alone) */
            /* superseded 2026-11-13: the portal generator's site page now exports the auth pose (fxn-3d round 12): TOAUTH opens the same ring
               into two arcs round the dock gate and holds AUTH, inside the muted world. The home plays TOHOME on the way back (js/pages/intro.js) */
            /* THE PLATES ARRIVE AS THE ARCS SETTLE (motion lane, 2026-11-13). This answer is what toMuted waits for. It came when the frame was shown,
               so the plates stood at 65% while the arcs still opened (measured from the press: plates from 1000 ms, TOAUTH held at 1449 ms). It now
               comes PLATES_AT ms into TOAUTH's 1250 ms, or when the frame says it held TOAUTH if that is sooner. Not at the hold itself: the plates'
               first drawn frame comes about 200 ms after the phase is set (measured), so waiting for the hold left the open arcs empty for 250 ms.
               The veil does not wait for this: it comes in while the camera moves (css/world-pages.css "FLOW OUT") */
            var PLATES_AT = 1000;
            if (sc.play) {
              var opened = Promise.resolve(sc.play(FLOW.open, { then: FLOW.auth })).then(function () { sceneHeld = 'muted'; return true; });
              return Promise.race([opened, new Promise(function (resolve) { setTimeout(function () { resolve(true); }, PLATES_AT); })]);
            }
            return true;
          });
        }
        /* the home reads this on the way back and plays TOHOME (js/pages/intro.js) */
        document.documentElement.setAttribute('data-flow-at', 'auth');
        return Promise.resolve(shown).then(function (r) {
          if (r === false) { flowing = false; return false; }
          sceneSeen();
          /* one ground for every screen (owner, 2026-11-12): the frame keeps the home's ground through TOAUTH; nothing eases it to another colour */
          return Promise.resolve(sc.play(FLOW.open, { then: FLOW.auth })).then(function (held) { flowing = false; sceneHeld = 'muted'; sceneSeen(); return held; });
        });
      }

/* ---- js/pages/auth.js lines 958-986 (as of 2026-11-13, before parking) ---- */
      function sceneHold(name) {
        if (!sc || !sc.showPortal) return Promise.resolve(false);
        /* one world: the home's frame is asked again for the auth pose; never another object (a swap is a cut) */
        /* while TOAUTH plays (flowing), a route event must not ask for AUTH: that jumped the frame to the end and the visitor never saw the gate open */
        if (FLOW.on) { sceneHeld = name; return Promise.resolve(sc.showPortal({})).then(function (r) { sceneSeen(); if (r !== false && sc.play && !flowing && FLOW.mode !== 'mute') sc.play(FLOW.auth); return r; }); }
        /* no bg: the frame stands on the stage's own ground, which is the theme's (js/ark/stage.js showPortal, opts.bg left out). Owner ruling
           2026-11-13, "site colors are theme based ... always dynamic": this older path asked for a fixed near-black [14, 17, 21] from his auth
           picture, a second ground and a colour no theme could change. Not reached while FLOW.on is true */
        sceneHeld = name; return Promise.resolve(sc.showPortal({ hold: SCENE[name], object: SCENE.object })).then(function (r) { sceneSeen(); return r; });
      }
      /* the scene's film (js/ark/stage.js play, 2026-11-12 site editor 1: true once the frame says it held the range): ARRIVE plays and then
         MUTED holds; CONNECT plays on a press. A stage with no play holds the named frame instead */
      function scenePlay(name, opts) {
        if (!sc || !sc.play) return sceneHold(name);
        /* one world: Connect plays the dock's first card step (CARDIN: the dock plate slides out, the blank FXN ID card takes its seat, its edge
           lights; FXN-ID-CARD.md "The card on the auth scene's dock") on the home's own frame. Wired 2026-11-13: the portal generator's site page
           exports CARDIN (from AUTH, the two key plates slide down and fade so the card rises from the gate line) and CARDOUT (the way back) */
        if (FLOW.on) {
          if (name !== 'connect' || !FLOW.cardIn) return Promise.resolve(false);
          sceneHeld = 'connect';
          return Promise.resolve(sc.play(FLOW.cardIn, opts || {})).then(function (r) { sceneSeen(); return r; });
        }
        sceneHeld = (opts && opts.then === SCENE.muted) ? 'muted' : name;
        return Promise.resolve(sc.play(SCENE[name], opts || {})).then(function (r) { sceneSeen(); return r; });
      }
      function sceneArrive() {
        if (FLOW.on && sc && sc.showPortal && sc.play) return flowArrive();
        return sceneHold('arrive').then(function (shown) { return shown === false ? false : scenePlay('arrive', { then: SCENE.muted }); });
      }

/* ---- js/pages/auth.js lines 1163-1163 (as of 2026-11-13, before parking) ---- */
        function toMuted() { if (settled || phaseName !== 'arrive') return; settled = true; phaseTimer = setTimeout(function () { if (phaseName === 'arrive') phase('muted'); }, still || (FLOW.on && FLOW.mode === 'mute') ? 0 : 900); }   /* one world: the arrival already waited for TOAUTH's hold (flowArrive), so nothing is added to it */

