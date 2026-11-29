/* PARKED 2026-11-13: the FXN ID card stage on /auth (js/ark/fxn-id-card/fxn-id-card-stage.js). Verbatim blocks from js/pages/auth.js. See README.md. */
/* ---- js/pages/auth.js lines 34-36 (as of 2026-11-13, before parking) ---- */
   The card in the stage is the FXN ID card (fxn-3d, js/ark/fxn-id-card/, the card FXN Browser shows; it replaced the world's
   own card). It is blank until you press "Create a new identity", then it builds and does each step's part:
   docs/design/auth/FXN-ID-CARD.md.

/* ---- js/pages/auth.js lines 157-161 (as of 2026-11-13, before parking) ---- */
      /* the FXN ID card (owner, 2026-10-31: the card FXN Browser shows, js/ark/fxn-id-card/, drawn by fxn-3d). It replaced the
         world's own card (js/world2/world2-host.mjs NO_MESH_CARD) and stands where that card stood: blank until you press "Create a
         new identity", then it builds and does each step's part (see emitCard below) */
      var idStage = el('div', 'auth-idcard'); idStage.hidden = true;
      stage.appendChild(idStage);

/* ---- js/pages/auth.js lines 388-425 (as of 2026-11-13, before parking) ---- */
      /* ---- THE FXN ID CARD beside the wizard. The wizard tells it what the create panel tells it (js/ark/auth-kit-create-panel.js,
         opts.onCard): { screen, name, pinGrade, passwordGrade, icon, total, picked }, through the same onCard
         (js/ark/fxn-id-card/fxn-id-card-stage.js). Grades and counts only: the PIN, password, key word and recovery words never
         reach it. The grades are the panel's own rule (ArkAuthKitCreatePanel.grades), kept after the PIN and password leave
         memory. Each step does its part on the card: the name types onto it, the PIN seats the security plate, the password
         seals it, the key word and icon strike the stamp, the word count turns it over to its recovery vault, the Emergency Kit
         lights the vault's cells once you confirm you wrote the words down, and the saved file turns it back finished. */
      var WIZARD_SCREEN = ['name', 'pin', 'password', 'word', 'word', 'words'];
      var cgrades = { pin: 0, password: 0 }, cardStage = null, cardLoading = null;
      function cardInfo() {
        var g = window.ArkAuthKitCreatePanel && ArkAuthKitCreatePanel.grades;
        if (g && cphase === 'ask') cgrades = { pin: g.pin(cvals.pin), password: g.password(cvals.password) };
        var total = Number(cvals.wordCount) === 12 ? 12 : 24;
        var screen = cphase === 'saved' ? 'done' : cphase === 'kit' ? (kitConfirmed ? 'confirm' : 'words') : cphase === 'making' ? 'words' : WIZARD_SCREEN[cstep];
        return { screen: screen, name: cvals.displayName.trim(), pinGrade: cgrades.pin, passwordGrade: cgrades.password, icon: cvals.icon, total: total, picked: kitConfirmed ? total : 0 };
      }
      /* Outside the wizard the card is blank (owner, 2026-10-31: blank until you start, then it builds piece by piece), except
         with an FXN ID open on this tab, where it stands finished at its welcome pose with your name. */
      /* the states in which the card is seen (css/auth.css hides .auth-idcard in every other one). In any other state the card's player and pack
         (about 1 MB: card-pack.js, card-settled.png, fxn-embed.js) are not fetched at all: a page never loads work it does not show (law, 2026-11-12;
         measured: they were 58% of a direct /auth load while the page showed only the home's frame) */
      var CARD_SEEN = { create: 1, words: 1, saved: 1, connected: 1, offline: 1 };
      function emitCard() {
        if (!cardStage && !CARD_SEEN[state]) return;
        /* the forge draws the card while one of its stages is held: the FXN ID card's player is then not fetched at all */
        if (!cardStage && page.getAttribute('data-forge') === 'held') return;
        idStage.hidden = false;
        if (cardStage) {
          if (creating && (state === 'create' || state === 'words' || state === 'saved')) cardStage.onCard(null, cardInfo());
          else if (state === 'connected' || state === 'offline') { var who = ArkUI.localIdentity.current() || {}; cardStage.show('welcome', { name: who.displayName || '', pinGrade: 4, passwordGrade: 4 }); }
          else cardStage.show('blank');
          return;
        }
        if (!cardLoading) cardLoading = import('/js/ark/fxn-id-card/fxn-id-card-stage.js').then(function (m) { cardStage = m.createCardStage(idStage); return cardStage; }, function (error) {
          console.info('[auth] The FXN ID card did not load (' + error.message + '). The steps work without it.'); return null;
        });
        cardLoading.then(function (loaded) { if (loaded && page.isConnected) emitCard(); });
      }

/* ---- js/pages/auth.js lines 687-687 (as of 2026-11-13, before parking) ---- */
          inp.addEventListener('input', function () { cvals[st.input.name] = inp.value; emitCard(); forgeText(st.key, inp.value); });

/* ---- js/pages/auth.js lines 700-700 (as of 2026-11-13, before parking) ---- */
              emitCard();   /* the FXN ID card stamps the icon, or counts the recovery cells */

/* ---- js/pages/auth.js lines 747-747 (as of 2026-11-13, before parking) ---- */
        cb.addEventListener('change', function () { save.disabled = !cb.checked; kitConfirmed = cb.checked; emitCard(); forgeTo(FORGE[forgeStep()]); });

/* ---- js/pages/auth.js lines 867-867 (as of 2026-11-13, before parking) ---- */
        emitCard();

/* ---- js/pages/auth.js lines 1168-1168 (as of 2026-11-13, before parking) ---- */
      page.arkDispose = function () { clearTimeout(phaseTimer); if (forgeWant && forgeWant !== FORGE.out && sc && sc.play) sc.play(FORGE.out);   /* leaving the page from inside the create flow: the forge goes back first */ window.removeEventListener('ark:route-ready', onRoute); window.removeEventListener('message', onStageSay); window.removeEventListener('resize', onPlatesResize); document.documentElement.style.removeProperty('--auth-plates-mask'); if (cardStage) cardStage.release(); window.removeEventListener('online', onNet); window.removeEventListener('offline', onNet); var h = window.ArkWorldHost; if (h && h.scene && h.scene.authFace) h.scene.authFace(null); watch.disconnect(); if (typeof stopId === 'function') stopId(); clearTimeout(holdTimer); session.container.removeEventListener('change', onPick, true); };

