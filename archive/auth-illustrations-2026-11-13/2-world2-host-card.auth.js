/* PARKED 2026-11-13: /auth's calls to the parked world2 host (ArkWorldHost select/state, the PVA card face). Verbatim blocks from js/pages/auth.js. See README.md. */
/* ---- js/pages/auth.js lines 347-347 (as of 2026-11-13, before parking) ---- */
      function sendCreate3d() { var h = window.ArkWorldHost; if (h && h.ready && h.select) h.select({ s: 'create', b: cstep, ic: cvals.icon }); }

/* ---- js/pages/auth.js lines 436-463 (as of 2026-11-13, before parking) ---- */
      /* ---- the PVA card (owner, 2026-10-25: "that card could be the NFT PVA card itself"). The 3D card wears the
         visitor's real PVA: their PVA on the chain once an identity is saved (DefxnSkinSite.chainCard, verified), or a
         review sample named in the address (?skin-sample=). The NFT session draws it (js/ark/profile-card.js over
         js/nft/card.js) into a box off screen; DefxnCard.toCanvas makes its front one picture; the box is then closed.
         No PVA, or one that does not load: the plain FXN ID card, and the reason goes to the console. ---- */
      var pvaFor = null, pvaFace = null;
      function face(canvas) {
        pvaFace = canvas;
        var h = window.ArkWorldHost;
        if (h && h.whenReady) h.whenReady(function () { if (h.scene && h.scene.authFace) h.scene.authFace(page.isConnected ? pvaFace : null); });
      }
      function findPva() {
        if (!window.DefxnSkinSite || !window.DefxnProfileCard || !window.ArkWorldHost || !window.ArkWorldHost.owns()) return;
        var who = ArkUI.localIdentity.current(), sample = DefxnProfileCard.fromAddress(), want = sample ? 's' + sample : who ? 'id' + who.identityId : '';
        if (want === pvaFor) return;
        pvaFor = want;
        if (!want) { face(null); return; }
        (sample ? Promise.resolve(sample) : DefxnSkinSite.chainCard()).then(function (rec) {
          if (!rec || pvaFor !== want) return null;
          var box = el('div', 'auth-pva-box'); box.setAttribute('aria-hidden', 'true'); document.body.appendChild(box);
          var opened = DefxnProfileCard.open(box, rec);
          return opened.ready.then(function (cardEl) { return cardEl && window.DefxnCard ? DefxnCard.toCanvas(cardEl, 1) : null; })
            .then(function (c) { opened.close(); box.remove(); return c; }, function (error) { opened.close(); box.remove(); throw error; });
        }).then(function (c) { if (pvaFor === want) face(c); }, function (error) {
          if (pvaFor === want) face(null);
          console.info('[auth] Your PVA card did not load (' + error.message + '). The 3D shows the plain FXN ID card.');
        });
      }

/* ---- js/pages/auth.js lines 699-699 (as of 2026-11-13, before parking) ---- */
              if (field === 'icon') sendCreate3d();   /* the world's stage hears the icon you pick */

/* ---- js/pages/auth.js lines 812-812 (as of 2026-11-13, before parking) ---- */
        findPva();

/* ---- js/pages/auth.js lines 862-866 (as of 2026-11-13, before parking) ---- */
        var host2 = window.ArkWorldHost;
        /* the 3D has three looks for these screens: a refused file, an open identity with no network, a closed one */
        var s3 = s === 'fail' ? 'fail' : s === 'restore' || s === 'cleared' || s === 'ended' ? 'ended' : s;
        var sel = { s: s3, net: network.label, b: s === 'create' ? (cres && !cres.error ? CSTEPS.length : cstep) : 0, ic: creating ? cvals.icon : '' };
        if (host2 && host2.select) { if (host2.ready) host2.select(sel); else host2.state(sel); }

/* ---- js/pages/auth.js lines 878-878 (as of 2026-11-13, before parking) ---- */
      if (window.ArkWorldHost && window.ArkWorldHost.state) window.ArkWorldHost.state({ s: read(), net: network.label });

/* ---- js/pages/auth.js lines 1168-1168 (as of 2026-11-13, before parking) ---- */
      page.arkDispose = function () { clearTimeout(phaseTimer); if (forgeWant && forgeWant !== FORGE.out && sc && sc.play) sc.play(FORGE.out);   /* leaving the page from inside the create flow: the forge goes back first */ window.removeEventListener('ark:route-ready', onRoute); window.removeEventListener('message', onStageSay); window.removeEventListener('resize', onPlatesResize); document.documentElement.style.removeProperty('--auth-plates-mask'); if (cardStage) cardStage.release(); window.removeEventListener('online', onNet); window.removeEventListener('offline', onNet); var h = window.ArkWorldHost; if (h && h.scene && h.scene.authFace) h.scene.authFace(null); watch.disconnect(); if (typeof stopId === 'function') stopId(); clearTimeout(holdTimer); session.container.removeEventListener('change', onPick, true); };

