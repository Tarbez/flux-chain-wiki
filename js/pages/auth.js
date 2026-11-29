/* /auth: signing in with your FXN ID file, on the 3D world (js/world2/world2-host.mjs). Split out of /account
   (owner, 2026-10-25: the old sign-in there was "totally awful"); built from the owner's five screens in
   docs/design/auth/. One layout for every state: the words on the left, your FXN ID card in 3D standing on the
   kernel in the centre (the Three.js auth stage, removed 2026-11-08; js/world2/world2-host.mjs draws /auth now draws it and its glass status panels), and a four-step rail on the
   right (Identity, Verify, Connect, Ready) that lights as you move.

   Every screen is the REAL state of the visitor's identity. Nothing here reads a file, keeps a key or decides a
   check: the one sign-in session does (js/ark/account-session.js: ark-ui's Auth Kit panel in js/admin/auth.js, and
   the saved details in ArkUI.localIdentity). This page reads two facts and draws them:
     the panel's stage and busy flag  (its root's data-stage: choose | unlock | ready, and data-busy)
     the saved identity               (ArkUI.localIdentity.current(), and the session's isUnlocked())
   and maps them to five states:
     none       nothing saved, no file chosen                          1-no-identity.webp
     file       a file is being read, or read and waiting for its PIN  2-file-selected.webp
     verify     the file is opening: the PIN and password are checked  3-verifying.webp
     connected  the saved identity is the one the open signer holds    4-connected.webp
     missing    saved details exist, but no file is open               5-file-missing.webp
   The panel's own form (PIN, password, the v10 icon and Secret Key) is shown in the file state, restyled: it is
   the real control, never a copy of it. The three verify checks are the session's own steps: the file was read
   (its format), it opened and its Master ID was proven (the panel refuses a file whose root it cannot prove), and it
   holds a Public ID that can sign (auth.js refuses to sign without one). The design's percentage is not drawn: the
   session reports no progress, so the running check shows a moving bar with no number.

   DESIGN 2 "STEPS" (owner pick 2026-11-29, keeper-work/auth-redesign-2026-11-29/BRIEF.md; it supersedes the layout lines below, the
   states and their sources stay). After Connect every sign-in screen stands in one panel on the left (css/auth.css "DESIGN 2"): the three
   steps Open file, Unlock, Checked; an eyebrow; the headline at 29; one line; one input or one card; one main key; one row of quiet links.
   The 3D on the right is FLOW's and the forge's, unchanged; the ID ring and the name stand over it and light only while the file is open.
   REDUCTION TEST, design 2: 1 About: opening your FXN ID on this device. 2 Dominant action: not open, Open my FXN ID file; unlock, the
   panel's Next (Unlock on its last step); checking, none; signed in, Enter your account. 3 Know now: the step you are on, and whose file.
   4 Hidden until asked: what the file is, the PIN answer, Details (key, level, session, Forget). 5 Repeated elsewhere: the keys are /account's
   too. 6 Only because the data has it: the chip (a saved identity), the security level. 7 Removable: the ring over the 3D, the steps on a
   phone. 8 Leaving keeps state: the session outlives the page. 9 Returning: read again on mount. 10 If WebGL is missing: the panel says it all.

   REDUCTION TEST (each state, docs/PRODUCT-DESIGN-LAWS.md; the 2026-10-25 layout, superseded by design 2 above)
   1 About: opening your FXN ID on this device. 2 Dominant action: none, Choose your FXN ID file; file, Open (the
   panel's own submit); verify, none (it runs by itself); connected, Enter your master account; missing, Choose your
   FXN ID file again. It is the one filled action, in the complement (--secondary), laws 71-77. 3 Know now: whether a
   file is open, and whose. 4 Hidden until asked: what an FXN ID file is (a fold), the identity's keys (on /account).
   5 Repeated elsewhere: the identity's ids are /account's too; this page shows only what signing in proves.
   6 Only because the data has it: network, security level, wallet address (left out when the file has none).
   7 Removable: the rail on a phone. 8 Leaving keeps state: the session outlives the page. 9 Returning: the state is
   read again on mount. 10 If WebGL is missing: the words, the card's facts and the rail still say everything.

   The card is the 3D world's own: Connect plays CARDIN on the stage frame, and Initiate FXN ID plays the forge (FORGE below). The
   earlier illustrations (the FXN ID card stage of js/ark/fxn-id-card/, the parked world2 host's card calls, the authscene7 object
   path) are parked, owner 2026-11-13: archive/auth-illustrations-2026-11-13/README.md.

   On the game layout since 2026-11-05 (docs/design/space/SPACE.md "The page layout"): the words are .hud-left, the
   right column holds three real facts (the step, the network, whether the file is open), and the dock holds the four
   steps as chips and the state's one dominant action (.hud-go, moved out of the body when the body is built). The
   create wizard, the panel's form and every card stay in the body. Show: js/space/shows/auth.mjs (captions only).
   Layout: css/space-frame.css (.hud*), then css/auth.css. */
(function () {
  'use strict';
  var SVG = function (paths, view) { return '<svg viewBox="' + (view || '0 0 24 24') + '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>'; };
  var ICON = {
    file: SVG('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/>'),
    arrow: SVG('<path d="M4 12h15M13 6l6 6-6 6"/>'),
    back: SVG('<path d="M20 12H5M11 6l-6 6 6 6"/>'),
    plus: SVG('<path d="M12 5v14M5 12h14"/>'),
    book: SVG('<path d="M3 5.5c3-1.3 6-1.3 9 .6 3-1.9 6-1.9 9-.6v13c-3-1.3-6-1.3-9 .6-3-1.9-6-1.9-9-.6Z"/><path d="M12 6.1v13"/>'),
    box: SVG('<path d="m12 2.8 8.5 4.6v9.2L12 21.2l-8.5-4.6V7.4Z"/><path d="m3.5 7.4 8.5 4.6 8.5-4.6M12 12v9.2"/>'),
    globe: SVG('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z"/>'),
    lock: SVG('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
    shield: SVG('<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.3 7.5 9.5 4.3-1.2 7.5-4.9 7.5-9.5V6Z"/><path d="m8.8 12 2.2 2.2 4.2-4.4"/>'),
    trash: SVG('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
    user: SVG('<circle cx="12" cy="8" r="4"/><path d="M4 21c1.2-4.2 4.3-6.3 8-6.3s6.8 2.1 8 6.3"/>'),
    copy: SVG('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>'),
    warn: SVG('<path d="M12 3.5 2.5 20h19Z"/><path d="M12 10v4.5M12 17.4v.1"/>'),
    check: SVG('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
    info: SVG('<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/>'),
    stack: SVG('<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v6c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12v6c0 1.7 3.1 3 7 3s7-1.3 7-3v-6"/>')
  };
  /* the DEFXN mark (the site's own, js/ark/mark-data.js) for the identity's avatar; drawn as a mask in the theme colour */
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  /* a step's number in two digits: "01". The one step count (the sign-in card's line and the create flow's head) reads its numbers here */
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  /* an FXN ID icon: ark-ui's drawn path (24 grid, stroke in the text colour), never an emoji */
  function iconSvg(d) {
    var ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'auth-wglyph'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false');
    p.setAttribute('d', d); s.appendChild(p); return s;
  }
  function icon(name, cls) { var s = el('span', 'auth-ico' + (cls ? ' ' + cls : '')); s.innerHTML = ICON[name]; return s; }
  function routeHref(key) { var entry = ArkUI.pageCatalog[key]; return entry ? ArkUI.route.href(entry.path) : null; }
  function link(key, cls) { var a = el('a', cls); var href = routeHref(key); if (href) { a.href = href; a.dataset.sceneLink = key; } return a; }
  function short(v, head, tail) { v = String(v || ''); return v.length > head + tail + 1 ? v.slice(0, head) + '…' + v.slice(-tail) : v; }
  function hexOf(b64) { try { var bin = atob(b64), out = ''; for (var i = 0; i < bin.length; i++) out += bin.charCodeAt(i).toString(16).padStart(2, '0'); return out; } catch (e) { return ''; } }

  /* The steps: three, in the words of design 2 "Steps" (owner pick, 2026-11-29; keeper-work/auth-redesign-2026-11-29/BRIEF.md): Open file,
     Unlock, Checked. A done step carries a tick, the current one a ring. Each state lights them (done / here / waiting); the line under a
     step's name is read by a screen reader only (css/auth.css "DESIGN 2"). The four steps of 2026-11-05 (Identity, Verify, Connect, Ready)
     left in the same change: two of them named no step the visitor takes. */
  var STEPS = [['Open file', 'Open your FXN ID file on this device'], ['Unlock', 'Type what opens the file'], ['Checked', 'The file opened and can sign']];
  var RAIL = {
    none: { at: 0, lines: {} },
    file: { at: 1, lines: { 0: 'Your FXN ID file is read' } },
    verify: { at: 2, lines: { 2: 'Checking the file on this device' } },
    connected: { at: 3, done: 3, lines: { 0: 'Your FXN ID file is open', 1: 'The file opened', 2: 'Signed in on this tab' } },
    missing: { at: 0, lines: { 0: 'Your saved details are here. Open the file again' } },
    create: { at: 0, lines: { 0: 'Making your FXN ID file' } },
    words: { at: 0, lines: { 0: 'Writing down your words' } },
    saved: { at: 0, done: 0, lines: { 0: 'Your new file is saved. Choose it' } }
  };
  /* a failure lights its step as stopped (the steps before it done) */
  function failRail(step, line) { var lines = {}; lines[step] = line; return { at: step, done: step, warn: 1, lines: lines }; }
  /* the headline is one sentence at 29 in design 2, so the sign-in states keep only the first part */
  var TITLES = {
    none: ['Welcome back.', ''], file: ['Type your PIN.', ''], verify: ['Checking your file.', ''],
    connected: ['You are in.', ''], missing: ['Welcome back.', ''],
    create: ['Initiate', 'FXN ID.'], words: ['Save your', 'Emergency Kit.'], saved: ['FXN ID file', 'saved.']
  };
  /* the eyebrow over the headline names the screen (design 2); a state with none here keeps the page's own "FXN ID · Sign in" */
  var EYEBROWS = { none: 'FXN ID', missing: 'FXN ID', verify: 'Checking', connected: 'Signed in' };
  /* the unlock screens: the sign-in panel already asks one thing per step (ark-ui's Auth Kit panel: its data-ark-auth="steps" list and its
     Next and Back), so the page names the field the panel asks for now. A field with no row here keeps the PIN's words */
  var UNLOCK_TITLES = { pin: 'Type your PIN.', password: 'Type your password.', word: 'Type your key word.', secretKey: 'Type your Secret Key.', icon: 'Pick your icon.', keep: 'Choose how long you stay signed in.' };
  var LEDES = {
    none: 'Open your FXN ID file to sign in.',
    file: 'It opens your FXN ID file on this device.',
    verify: 'This takes a few seconds.',
    connected: '',
    missing: 'Open your FXN ID file to sign in.',
    create: 'This device makes your new FXN ID file. Pick a name and a PIN. You type the PIN each time you open the file.',
    words: 'Write both on paper. Together they bring your identity back. Then save the file.',
    saved: 'Your new FXN ID file is in your downloads. Choose it now to sign in.'
  };
  /* FAILURE STATES (owner, 2026-10-25: "also add failure states", with a sheet of 25). A failure screen shows only
     when that failure really happened: a refusal the sign-in session reports, with its stable code (AuthKitError,
     ark-ui flux-auth; read through session.error(), never matched on its words), or an event this page sees itself
     (offline, signed out, details forgotten, a kept sign-in that would not reopen). The session's own words are shown
     as the reason. Sheet screens with no source of truth today are not drawn: an unsupported file version (it shares
     its code with an incomplete file), wrong network, chain not found, chain incomplete, chain head conflict, resolver
     missing, resolver incompatible, session expired, session revoked, wallet unavailable, resources failed. */
  var FAIL = {
    type: { codes: ['auth-kit.html-page', 'auth-kit.not-json'], title: ['Unsupported', 'file type.'], step: 1, main: 'another',
      lede: 'The chosen file is not an FXN ID file. An FXN ID file ends in .auth.fxn.' },
    unreadable: { codes: ['auth-kit.undecodable'], title: ['Cannot read', 'file.'], step: 1, main: 'another',
      lede: 'This device could not read the chosen file. It is too large, or it is not an FXN ID file.' },
    corrupt: { codes: ['auth-kit.incomplete', 'auth-kit.malformed-material'], title: ['File is', 'corrupted.'], step: 1, main: 'another',
      lede: 'The chosen file is incomplete or damaged. Choose another copy of your FXN ID file.' },
    key: { codes: ['auth-kit.decrypt-failed', 'auth-kit.pin-policy', 'auth-kit.secret-key-required', 'auth-kit.secret-key-invalid', 'auth-kit.secret-key-mismatch', 'auth-kit.icon-required'],
      title: ['Wrong PIN', 'or password.'], step: 1, main: 'retry', lede: 'The file did not open with what you typed. Check the PIN and password, then try again.' },
    factors: { codes: ['auth-kit.gate-wrong-factors'], title: ['Something', 'did not match.'], step: 1, main: 'retry',
      lede: 'The gate checked your PIN, password, key word and icon, and one of them did not match. After 3 wrong tries it locks for a day.' },
    locked: { codes: ['auth-kit.gate-locked'], title: ['Identity', 'locked.'], step: 1, main: 'another',
      lede: 'Too many wrong tries. The gate that holds part of this identity’s key has locked it.' },
    signature: { codes: ['auth-kit.root-mismatch', 'auth-kit.identity-mismatch', 'auth-kit.secret-malformed'], title: ['Invalid', 'signature.'], step: 1, main: 'another',
      lede: 'The file opened, but its Master ID does not prove the identity it names. The file was changed or damaged.' },
    gate: { codes: ['auth-kit.gate-unreachable'], title: ['Network', 'unavailable.'], step: 2, main: 'retry',
      lede: 'The gate that holds part of this identity’s key did not answer. Check your connection, then try again.' },
    refused: { codes: ['auth-kit.gate-refused', 'auth-kit.gate-missing'], title: ['Verification', 'failed.'], step: 1, main: 'another',
      lede: 'The gate refused to open this identity.' },
    other: { codes: [], title: ['Sign-in', 'failed.'], step: 1, main: 'another', lede: 'The sign-in stopped with the reason below.' }
  };
  function failKindOf(code) { for (var k in FAIL) if (FAIL[k].codes.indexOf(code) >= 0) return k; return 'other'; }
  /* the page's own events */
  var EVENTS = {
    offline: { title: ['Identity verified.', 'Network offline.'], step: 2, lede: 'Your FXN ID is open on this tab, but this device is offline. The network cannot be reached now.' },
    restore: { title: ['Saved sign-in', 'not available.'], step: 0, lede: 'This browser kept your sign-in, but it could not be opened, so the browser deleted it. Choose your FXN ID file to sign in again.' },
    cleared: { title: ['Saved FXN ID', 'cleared.'], step: 0, lede: 'Your saved identity details are gone from this device. Your FXN ID file is not changed.' },
    ended: { title: ['Connection', 'ended.'], step: 0, lede: 'You signed out. Your FXN ID file is closed on this tab.' }
  };
  var EXPLAIN = 'An FXN ID file (.auth.fxn) holds the keys that sign for you. It stays on this device and is never uploaded. Your PIN and password open it. Your recovery words bring it back if you lose the file.';
  /* the answer under "I forgot my PIN": only what the panel itself says (its unlock hint: neither the PIN nor the password is sent anywhere)
     and what EXPLAIN says about the recovery words */
  var FORGOT = 'Your PIN is never sent anywhere, so no one can reset it. Your recovery words bring your identity back.';

  ArkUI.pageModules.auth = {
    mount: function (host) {
      var session = ArkUI.openAccountSession();
      var page = el('section', 'world-page auth-world hud hud-auth');
      page.setAttribute('aria-labelledby', 'auth-title');
      /* the frame the 3D is fitted to (world-host.js frame()): the open room between the words and the rail. It comes
         first in the page, because the sign-in panel's own root also carries a data-stage attribute. */
      var stage = el('div', 'auth-stage'); stage.setAttribute('data-stage', ''); stage.setAttribute('aria-hidden', 'true');
      page.appendChild(stage);
      /* the DEFXN mark for the identity's avatar (js/ark/mark-data.js, which the world loads) */
      function markVar() { if (window.DEFXN_MARK) page.style.setProperty('--auth-mark', 'url("' + window.DEFXN_MARK + '")'); }
      markVar(); if (!window.DEFXN_MARK && window.ArkWorldHost && window.ArkWorldHost.whenReady) window.ArkWorldHost.whenReady(markVar);

      /* ---- the words ---- */
      var words = el('div', 'auth-words hud-left rise'); words.setAttribute('data-ui', '');
      var eyebrow = el('p', 'auth-eyebrow hud-kicker mono'); eyebrow.appendChild(el('i')); eyebrow.appendChild(el('b', 'dash'));
      var eyebrowText = el('span', 'auth-eyebrow-text', 'FXN ID · Sign in'); eyebrow.appendChild(eyebrowText);   /* paint sets it per screen (EYEBROWS) */
      var title = el('h1', 'hud-title'); title.id = 'auth-title'; var t1 = el('b'), t2 = el('span'); title.appendChild(t1);
      /* a real space between the headline's two parts (polish pass, 2026-11-11): the text read "No FXN IDloaded." to a screen reader, a search and a
         copy, because the gap was drawn by the sheet alone (css/auth.css, a generated space). Markup only; where the parts are two lines the space folds away */
      title.appendChild(document.createTextNode(' ')); title.appendChild(t2);
      var lede = el('p', 'auth-lede hud-answer');
      var body = el('div', 'auth-body hud-body');
      words.appendChild(eyebrow); words.appendChild(title); words.appendChild(lede); words.appendChild(body);
      /* the forge panel's head (Initiate FXN ID, owner storyboard fxn-3d docs/design/direction/refs/auth-initiate-flow-9.png): the wordmark over a
         rule, then the panel's number. Shown only while the create flow stands (css/auth.css "THE FORGE PANEL"); the number is set by paint from
         FORGE_PANELS, never written by hand */
      /* (AUDIT-14 fix 7) the rule under the wordmark is the kit's divider, its own node with its plate, and the number the kit's numeral
         (js/ark/mech-map.js); the 1 px hairline that was the wordmark's bottom border left in the same change */
      var forgeMark = el('p', 'auth-forge-mark', 'DEFXN'), forgeRule = el('div', 'auth-forge-rule'), forgeNo = el('p', 'auth-forge-no');
      forgeMark.setAttribute('aria-hidden', 'true'); forgeRule.setAttribute('aria-hidden', 'true'); forgeRule.appendChild(el('span', 'auth-forge-rule-plate'));
      words.insertBefore(forgeMark, title); words.insertBefore(forgeRule, title); words.insertBefore(forgeNo, title);
      page.appendChild(words);
      /* ---- the ID over the 3D (design 2, owner pick 2026-11-29): the ring with the name under it, on the 3D side of the panel. It lights only
         while an FXN ID is open on this tab; with no saved name it is not shown. Words only: the 3D itself is the stage frame's (FLOW below) ---- */
      var whoBox = el('div', 'auth-who'); whoBox.setAttribute('aria-hidden', 'true'); whoBox.hidden = true;
      var whoRing = el('span', 'auth-ring'), whoName = el('b'), whoState = el('span');
      whoBox.appendChild(whoRing); whoBox.appendChild(whoName); whoBox.appendChild(whoState); page.appendChild(whoBox);
      function whoPaint(s) {
        var saved = ArkUI.localIdentity.current(), on = s === 'connected' || s === 'offline', name = saved ? (saved.displayName || saved.identityId || '') : '';
        whoBox.hidden = !name || creating;
        whoName.textContent = name; whoState.textContent = on ? 'Connected' : 'Not signed in';
        whoRing.classList.toggle('is-on', on);
      }

      /* ---- the right column: three facts of the real state (the step, the network, the session) ---- */
      var right = el('div', 'hud-right rise'), stats = el('dl', 'hud-stats'); right.appendChild(stats); page.appendChild(right);
      function stat(value, label) { var d = el('div', 'hud-stat'); d.appendChild(el('b', null, value)); d.appendChild(el('span', null, label)); stats.appendChild(d); }
      function statsPaint(s, r) {
        stats.textContent = '';
        /* the first state says its step once, by the four chips in its card (audit mac12, law 1). It says the network once too: the foot's price
           line answers whether a node answered (js/hero-motion.js), and a "Network FXN devnet" row over "No node answered" read as two answers
           (audit mac15). There the only fact is the file */
        /* audit mac17 (law 1): in the first state the headline "No FXN ID loaded." already says the file is closed, so the "FXN ID file Closed"
           row said it a second time. The first state shows no facts row; every other state keeps its three facts */
        /* the forge panel (Initiate FXN ID) counts its own steps ("01 / 08"), so the facts row's "Step 1 of 4" said the step a second time, and a
           different count (NYC pictures nyc-275..277, 2026-11-13): no facts row while the flow stands */
        right.hidden = s === 'none' || creating;
        if (s === 'none' || creating) return;
        stat((Math.min(r.at, STEPS.length - 1) + 1) + ' of ' + STEPS.length, 'Step');
        stat(network.label || '\u2014', 'Network');
        stat(s === 'connected' || s === 'offline' ? 'Open' : 'Closed', 'FXN ID file');
      }
      /* ---- the dock: the four steps as chips, lit as you move, and the state's one dominant action ---- */
      /* 2026-11-11 (owner: "upgrade the auth", in the home's language): the dock stands inside the words column, after the body, so the one
         filled button stands under the words as on the home and the steps close the column (css/auth.css "the home's language"). Placement only:
         the dock, its chips and the button moved into it are the same nodes with the same listeners */
      var dock = el('div', 'hud-dock'); words.appendChild(dock);
      var rail = el('ol', 'auth-rail hud-chips'); rail.setAttribute('aria-label', 'Sign-in steps');
      var railItems = STEPS.map(function (s, i) {
        var li = el('li', 'auth-step hud-chip'); var dot = el('span', 'auth-step-dot'); dot.innerHTML = ICON.check;
        /* the step's number, its count and its name. The sign-in card shows the live step alone as one line (audit mac17: four labels carried
           little, and "03 Connect" repeated the plate just pressed), in the one step count the create flow's head uses too (AUDIT-15 fix 6: the
           card said "Step 1 of 4 · Identity" and create "01 / 08"): the kit's numeral "01" with its count " / 04" as a label, then the step's
           name as a label (js/ark/mech-map.js). .auth-step-of, the count, shows on the card only (css/auth.css); the other states keep "01 Identity" */
        var no = el('small', 'mono auth-step-no', pad2(i + 1)); no.appendChild(el('span', 'auth-step-of', ' / ' + pad2(STEPS.length)));
        var txt = el('div', 'auth-step-words'); txt.appendChild(no); txt.appendChild(el('b', null, s[0])); var line = el('span', 'auth-step-line', s[1]); txt.appendChild(line);
        li.appendChild(dot); li.appendChild(txt); rail.appendChild(li);
        return { li: li, line: line, base: s[1] };
      });
      dock.appendChild(rail);

      /* the panel lives in this page while it is mounted (/account takes it back when it mounts); hidden except in the
         file state, where its form is the page's form */
      var panelSlot = el('div', 'auth-panel-slot'), panelHold = el('div', 'auth-panel-hold');
      panelHold.hidden = true; panelHold.appendChild(panelSlot); page.appendChild(panelHold);
      panelSlot.appendChild(session.container);
      var fileName = '';
      /* the chosen file's name, read in the capture phase: the panel's own listener empties the input right after */
      function onPick(event) { var t = event.target; if (t && t.type === 'file' && t.files && t.files[0]) fileName = t.files[0].name; }
      session.container.addEventListener('change', onPick, true);
      function panel() { return session.container.querySelector('[data-ark-auth="panel"]'); }
      function act(id) { var p = panel(), b = p && p.querySelector('[data-action="' + id + '"]'); if (b) b.click(); else if (id === 'import') { var f = p && p.querySelector('input[type="file"]'); if (f) f.click(); } }
      /* ---- THE CREATE WIZARD: a new v10 FXN ID, made on this device (owner, 2026-10-25: "a multi step instead of one
         packed one", and the FXN ID upgrade: key word, icon, Secret Key, Master ID / Public ID). One question per step:
         name, PIN, password, key word, icon, recovery words. The file is made by the sign-in bundle's createFxnId
         (scripts/auth-entry.js over fxn-auth's createAuthKitV10, the one writer): it reads the site's gate committee,
         makes the file, adds the first Public ID, and gives each gate node its piece of the Master ID Secret Key. Then
         the page shows the Emergency Kit once (the Master ID recovery phrase and the Master ID Secret Key) and saves the
         file. The icon list is ark-ui's FXN_ID_ICONS, never a copy. The PIN rule said here is the writer's own rule,
         told a step earlier; the writer still checks it. Each step plays its forge range (FORGE below). */
      var ICONS = (window.ArkAdminAuth && ArkAdminAuth.FXN_ID_ICONS) || [];
      /* the gate committee a new FXN ID is enrolled with: the devnet committee (2 of 3 at gate.defxn.com), a byte copy of
         flux/devnet-deploy-2026-10-23/gate/gate.committee in fxn-auth's own grammar. In assets/, so every host serves it. */
      var COMMITTEE_URL = '/assets/gate.committee';
      var CSTEPS = [
        { key: 'name', title: ['Name your', 'FXN ID.'], lede: 'This name is for you. Sites see your Public ID, which this file makes next.', label: 'Name', input: { type: 'text', name: 'displayName', max: 80, auto: 'nickname' } },
        { key: 'pin', title: ['Pick a', 'PIN.'], lede: 'You type this PIN each time you open the file. Use 8 to 12 digits, or 6 or 7 digits with a password.', label: 'PIN', input: { type: 'password', name: 'pin', mode: 'numeric', auto: 'new-password', hint: '8–12 digits' } },
        { key: 'password', title: ['Add a', 'password.'], lede: 'A password adds a second lock to the file. It is optional with a PIN of 8 digits or more.', label: 'Password', input: { type: 'password', name: 'password', auto: 'new-password' }, optional: true },
        { key: 'word', title: ['Choose a', 'key word.'], lede: 'A key word is one more thing only you know. The gate asks for it before it releases your Secret Key.', label: 'Key word', input: { type: 'password', name: 'word', max: 128, auto: 'off' }, optional: true },
        { key: 'icon', title: ['Pick your', 'icon.'], lede: 'Pick one of nine icons. You pick it again each time you sign in, so remember it.', label: 'Icon' },
        { key: 'words', title: ['Choose your', 'recovery words.'], lede: 'Your Master ID recovery phrase brings your identity back if you lose the file. More words are harder to guess.', label: 'Recovery words' }
      ];
      var creating = false, cphase = 'ask', made = null, cstep = 0, cdir = 1, cerr = '', cvals = null, kitConfirmed = false;
      function resetCreate() { cphase = 'ask'; made = null; cstep = 0; cdir = 1; cerr = ''; kitConfirmed = false; cvals = { displayName: '', pin: '', password: '', word: '', icon: '', wordCount: '24' }; }
      resetCreate();
      /* ---- THE FORGE (owner storyboard, fxn-3d docs/design/direction/refs/auth-initiate-flow-9.png). Layer: app (site UI). The 3D forge on the
         right is built by the fxn world Game session as ranges of the stage frame; this page asks for one range per step with sc.play(range).
         THIS TABLE IS THE ONLY PLACE THE RANGE NAMES LIVE: when the Game session renames a stage, change it here and nowhere else.
           arrive  the visitor pressed Initiate FXN ID: a blank ID is laid in the forge
           name pin password word icon words   the six questions (pin, password and key word share one lock stage)
           review  no review screen exists in the create flow today, so nothing asks for IDREVIEW yet
           press   the file is being made and enrolled with the gate (cphase 'making')
           made    the file is made and the Emergency Kit shows; save: the visitor confirmed the kit, so Save is live; saved: the file is saved
           out     the visitor leaves the create flow (back to sign in, a chosen file, another page): the forge goes back to AUTH
         A frame that does not export a range answers held + missing (fxn-3d world/portalgen/site.html) and draws nothing new: the page then
         changes nothing and logs nothing. Only a range really held sets data-forge="held", which
         lifts the veil off the forge's side (css/auth.css "THE FORGE PANEL"). ---- */
      var FORGE = { arrive: 'IDBLANK', name: 'IDNAME', pin: 'IDLOCK', password: 'IDLOCK', word: 'IDLOCK', icon: 'IDICON', words: 'IDWORDS', review: 'IDREVIEW',
        press: 'IDPRESS', made: 'IDMADE', kit: 'IDKIT', save: 'IDSAVE', saved: 'IDSAVED', out: 'IDOUT' };
      /* the panels the visitor reads, in order: the six questions, the Emergency Kit, the saved file. Each panel's number is its place here */
      var FORGE_PANELS = CSTEPS.map(function (c) { return c.key; }).concat(['kit', 'saved']);
      /* each panel's name, the label beside its number in the one step count (AUDIT-15 fix 6): a question's own label, then the two panels after it */
      var FORGE_NAMES = CSTEPS.map(function (c) { return c.label; }).concat(['Emergency Kit', 'Saved']);
      /* the Emergency Kit has its own stage now (IDKIT, fxn-3d 2026-11-13); IDMADE plays once on the way into it (THE FORGE'S COUNTS below) */
      function forgeStep() { return cphase === 'making' ? 'press' : cphase === 'kit' ? (kitConfirmed ? 'save' : 'kit') : cphase === 'saved' ? 'saved' : CSTEPS[cstep].key; }
      /* THE FORGE'S COUNTS (fxn-3d { forge } message, agreed 2026-11-13; FORGE-STORYBOARD-BRIEF.md): the page tells the 3D only states and counts,
         never a secret: which locks are set or skipped, how many recovery words, how many gate nodes took the Secret Key, whether the kit was kept.
         Only the fields that changed are sent; a frame that does not know { forge } simply does not answer */
      var forgeSent = {}, lockSeen = { pin: 'open', password: 'open', word: 'open' };
      function forgeCounts() {
        var st = sc || ArkUI.stage || window.ArkStage; if (!st || !st.post || !cvals) return;
        if (cphase === 'ask') {
          /* a secret is "set" once typed; an optional one the visitor has stepped past empty is "skip"; anything else is "open" */
          var past = function (k) { return CSTEPS.findIndex(function (c) { return c.key === k; }) < cstep; };
          ['pin', 'password', 'word'].forEach(function (k) { lockSeen[k] = cvals[k] ? 'set' : (k !== 'pin' && past(k) ? 'skip' : 'open'); });
        }
        var want = { locks: { pin: lockSeen.pin, password: lockSeen.password, word: lockSeen.word } };
        var wc = Number(cvals.wordCount); if (wc >= 12 && wc <= 24) want.words = wc;
        if (cphase === 'making') want.gate = { took: 0, of: 3, need: 2, state: 'sending' };
        else if (made && made.gate && Array.isArray(made.gate.enrolled)) {
          var g = made.gate; want.gate = { took: g.enrolled.length, of: g.nodes || 3, need: g.threshold || 2, state: g.enrolled.length >= (g.threshold || 2) ? 'held' : 'failed' };
        }
        if (cphase === 'kit' || cphase === 'saved') want.kit = kitConfirmed || cphase === 'saved' ? 'kept' : 'shown';
        var send = {};
        Object.keys(want).forEach(function (k) { var v = JSON.stringify(want[k]); if (forgeSent[k] !== v) { forgeSent[k] = v; send[k] = want[k]; } });
        if (Object.keys(send).length) st.post({ forge: send });
      }
      /* THE SIGN-IN RANGES (fxn world Game, live 2026-11-13; FORGE-STORYBOARD-BRIEF.md): Connect's card (CARDIN) goes on through SIGNFILE (the file
         is read, the card slides into the dock), SIGNFACTORS (the four factor lights), SIGNRELEASE (the gate returns the key), SIGNPROVEN, or ends
         on SIGNFAIL / SIGNLOCKED. CARDIN's end is SIGNFILE's start. The page sends { forge: { factors, release, fail } }: states only, never a
         secret. A v10 file is the one with gate factors (fileInfo().needsSecretKey); an older file opens with PIN and password and has no gate */
      var SIGN_FAIL = ['type', 'unreadable', 'corrupt', 'key', 'factors', 'locked', 'signature', 'gate', 'refused'];
      function signScene(s) {
        var fi = session.fileInfo ? session.fileInfo() : null, gated = !!(fi && fi.needsSecretKey), want = {}, range = '';
        var lights = function (v) { return { pin: v, password: v, word: v, icon: v }; };
        if (s === 'file') { range = 'SIGNFILE'; if (gated) want.factors = lights('wait'); }
        else if (s === 'verify' && checks && checks.open === 'run') { range = 'SIGNFACTORS'; if (gated) { want.factors = lights('wait'); want.release = 'wait'; } }
        else if (s === 'verify' || s === 'connected') { range = 'SIGNPROVEN'; if (gated) { want.factors = lights('ok'); want.release = 'gate'; } }
        else if (s === 'fail') {
          range = failKind === 'locked' ? 'SIGNLOCKED' : 'SIGNFAIL';
          if (SIGN_FAIL.indexOf(failKind) >= 0) want.fail = failKind;
          if (failKind === 'gate' || failKind === 'refused') want.release = 'failed';
        }
        if (!range) return '';
        /* the gate returns the key before the file is proven: SIGNRELEASE plays first and SIGNPROVEN waits for it (forgeTo keeps the latest) */
        if (range === 'SIGNPROVEN' && gated && forgeAt !== 'SIGNPROVEN' && forgeAt !== 'SIGNRELEASE') forgeTo('SIGNRELEASE');
        forgeTo(range);
        var st = sc || ArkUI.stage || window.ArkStage, send = {};
        Object.keys(want).forEach(function (k) { var v = JSON.stringify(want[k]); if (forgeSent[k] !== v) { forgeSent[k] = v; send[k] = want[k]; } });
        if (st && st.post && Object.keys(send).length) st.post({ forge: send });
        return range;
      }
      /* leaving the sign-in states: SIGNOUT (fxn world Game, asked 2026-11-13) takes the sign-in pieces away from any SIGN pose and ends on the
         seated card (CARDIN's end). CARDIN starts at the AUTH pose, so playing it from a SIGN pose makes the pieces vanish in one frame: it is only the
         fallback while the frame answers SIGNOUT missing */
      /* one way out per pose (each range starts from one pose, so no other state's pieces pop in): SIGNLOCKED leaves by SIGNOUT, every other
         SIGN<X> by SIGNOUT<X>. All end on the seated card. The frame keeps the last factors and release after it, so they are set back to 'wait'
         at once: the lamps start dark on the next sign-in */
      function signLeave() {
        var st = sc || ArkUI.stage || window.ArkStage, from = /^SIGN(?!OUT)/.test(forgeAt) ? forgeAt : 'SIGNFILE';
        var out = from === 'SIGNLOCKED' ? 'SIGNOUT' : 'SIGNOUT' + from.slice(4);
        forgeWant = forgeAt = out;
        if (!st || !st.play) return;
        forgeAfter(Promise.resolve(st.play(out)).then(function (r) {
          if (r === 'missing' && forgeWant === out && page.isConnected) { forgeAt = FLOW.cardIn; return st.play(FLOW.cardIn); }
          return r;
        }).then(function (r) {
          var reset = { factors: { pin: 'wait', password: 'wait', word: 'wait', icon: 'wait' }, release: 'wait' };
          forgeSent.factors = JSON.stringify(reset.factors); forgeSent.release = JSON.stringify(reset.release); delete forgeSent.fail;
          if (st.post && page.isConnected) st.post({ forge: reset });
          return r;
        }));
      }
      function forgePanel() { return cphase === 'kit' ? 'kit' : cphase === 'saved' ? 'saved' : CSTEPS[cstep].key; }
      /* one range at a time: a step asked while a range still plays waits until that range holds, then the latest one asked plays (so Initiate
         plays CARDIN, then IDBLANK, then IDNAME, and fast typing never stacks plays) */
      var forgeAt = '', forgeWant = '', forgeBusy = null;
      function forgeAfter(p) {
        var mine = Promise.resolve(p).catch(function () { return false; }).then(function () {
          if (forgeBusy !== mine) return;   /* a newer chain took over (forgeArrive waits for this one itself) */
          forgeBusy = null; if (forgeWant && forgeWant !== forgeAt && page.isConnected) forgeTo(forgeWant);
        });
        forgeBusy = mine;
      }
      function forgeTo(range) {
        forgeWant = range;
        if (forgeBusy || range === forgeAt) return;
        var st = sc || ArkUI.stage || window.ArkStage;
        forgeAt = range;
        if (range === FORGE.out) page.removeAttribute('data-forge');
        if (st && st.play) {
          var played = st.play(range); forgeAfter(played);
          /* a name typed before (Back, then Next) is engraved again when the stage holds */
          if (range === FORGE.name) Promise.resolve(played).then(function () { if (cvals) forgeText('name', cvals.displayName); });   /* the name step's field is displayName */
        }
      }
      /* THE NAME ON THE CARD: the page draws the typed name on the card's name quad (forgeNamePlace). Nothing is sent to the 3D: the portal frame
         has no { text } handler, and before its 2026-11-13 safety fix that post fell to its catch-all and froze a looping stage while the person
         typed (fxn world Game). So the typed name never leaves the page (dropped 2026-11-13) */
      function forgeText(key) {
        if (key === 'name') forgeNamePlace();
      }
      /* THE FORGE'S ANCHORS (Game session, 2026-11-13): each held stage will say in its { fit } where the card stands and where its label and
         input areas are. They are kept here and not yet used: the panel stands on the left as the storyboard draws it. When the owner confirms
         placing the controls on the forge, this is the one place that reads them */
      /* the way in: after the range already playing (Initiate's CARDIN, when given), IDBLANK, then the first question's stage */
      function forgeArrive(after) {
        var st = sc || ArkUI.stage || window.ArkStage;
        var before = forgeBusy;
        forgeWant = forgeAt = FORGE.arrive;
        forgeAfter(Promise.all([before, after]).then(function () { return st && st.play && page.isConnected ? st.play(FORGE.arrive) : false; }));
      }
      var forgeFit = null, forgeStages = {}, forgeCanvas = null;
      function forgeAnchors(fit) {
        forgeFit = fit;
        if (fit && fit.idforge && typeof fit.idforge === 'object') { Object.keys(fit.idforge).forEach(function (k) { forgeStages[k] = fit.idforge[k]; }); if (fit.canvas) forgeCanvas = fit.canvas; }
        forgeNamePlace();
      }
      /* THE NAME ON THE CARD (Game session, forge round 5, 2026-11-13: the forge's letters are geometry, so the typed name is drawn by the page over
         the card's name-strip quad that each held stage posts, { fit }.idforge[STAGE].name or { idforge: { STAGE: { name } } }). One element, laid on
         the quad (canvas px to viewport px through the frame's box, turned with the strip), carrying the name as typed; nothing secret is ever shown.
         A stage with no name quad hides it */
      var forgeName = el('div', 'auth-forge-card-name'); forgeName.setAttribute('aria-hidden', 'true'); forgeName.hidden = true; page.appendChild(forgeName);
      function forgeQuad(q) {
        if (Array.isArray(q) && q.length === 4 && q.every(function (c) { return Array.isArray(c) && isFinite(c[0]) && isFinite(c[1]); })) return q;
        if (q && isFinite(q.x) && isFinite(q.y) && q.w > 0 && q.h > 0) return [[q.x, q.y], [q.x + q.w, q.y], [q.x + q.w, q.y + q.h], [q.x, q.y + q.h]];
        return null;
      }
      function forgeNamePlace() {
        var a = forgeStages[forgeAt], q = a && forgeQuad(a.name), f = stageFrame(), text = cvals && String(cvals.displayName || '').trim().slice(0, 32);
        if (!q || !f || !text || page.getAttribute('data-forge') !== 'held' || page.getAttribute('data-flow') !== 'forge') { forgeName.hidden = true; return; }
        var r = f.getBoundingClientRect(), cv = forgeCanvas || [f.offsetWidth || r.width, f.offsetHeight || r.height], sx = r.width / cv[0], sy = r.height / cv[1];
        var p = q.map(function (c) { return [r.left + c[0] * sx, r.top + c[1] * sy]; });
        var w = Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]), h = Math.hypot(p[3][0] - p[0][0], p[3][1] - p[0][1]);
        var cx = (p[0][0] + p[1][0] + p[2][0] + p[3][0]) / 4, cy = (p[0][1] + p[1][1] + p[2][1] + p[3][1]) / 4, turn = Math.atan2(p[1][1] - p[0][1], p[1][0] - p[0][0]) * 180 / Math.PI;
        /* the size is the largest step of the type scale that fits the strip's height (law 82: no size off the scale) */
        /* the letters take at most 60% of the strip's height (audit 11: at 80% the name sat on the strip's bottom rim, wholly at 1280) */
        var size = h >= 47 / .6 ? 'var(--fs-display)' : h >= 29 / .6 ? 'var(--fs-primary)' : h >= 18 / .6 ? 'var(--fs-secondary)' : 'var(--fs-tertiary)';
        forgeName.textContent = text;
        /* THE FORGE'S 3/4 VIEW (owner ruling 2026-11-13, "yes fix the camera"): the strip is a perspective quad, so the name is laid on all four
           corners with one projective transform (matrix3d from a w x h box onto the quad), not a turned box. A quad that cannot be solved (three
           corners in a line) falls back to the turned box */
        var m = quadMatrix(w, h, p);
        forgeName.style.cssText = m
          ? 'left:0;top:0;width:' + w.toFixed(1) + 'px;height:' + h.toFixed(1) + 'px;line-height:' + h.toFixed(1) + 'px;font-size:' + size + ';transform-origin:0 0;transform:matrix3d(' + m + ')'
          : 'left:' + cx.toFixed(1) + 'px;top:' + cy.toFixed(1) + 'px;width:' + w.toFixed(1) + 'px;font-size:' + size + ';transform:translate(-50%,-50%) rotate(' + turn.toFixed(2) + 'deg)';
        /* the strip's tone, posted by the forge with its quad (ink 'light' or 'dark'): the name takes the other tone; no ink keeps the light name */
        forgeName.setAttribute('data-ink', a.ink === 'dark' ? 'dark' : 'light');
        forgeName.hidden = false;
      }
      /* the CSS matrix3d that maps the box (0,0)-(w,h) onto the quad p (top-left, top-right, bottom-right, bottom-left, in viewport px): the
         standard square-to-quad homography, scaled from the unit square to the box */
      function quadMatrix(w, h, p) {
        var x0 = p[0][0], y0 = p[0][1], x1 = p[1][0], y1 = p[1][1], x2 = p[2][0], y2 = p[2][1], x3 = p[3][0], y3 = p[3][1];
        var dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
        var den = dx1 * dy2 - dx2 * dy1; if (Math.abs(den) < 1e-6 || !(w > 0) || !(h > 0)) return null;
        var g = (sx * dy2 - dx2 * sy) / den, k = (dx1 * sy - sx * dy1) / den;
        var a = x1 - x0 + g * x1, b = x3 - x0 + k * x3, d = y1 - y0 + g * y1, e = y3 - y0 + k * y3;
        /* unit square -> quad: [a b x0; d e y0; g k 1]; divide the columns by w and h for the box */
        var n = [a / w, d / w, 0, g / w, b / h, e / h, 0, k / h, 0, 0, 1, 0, x0, y0, 0, 1];
        return n.every(isFinite) ? n.map(function (v) { return +v.toFixed(6); }).join(',') : null;
      }
      addEventListener('resize', forgeNamePlace);
      function startCreate(after) {
        forgeArrive(after);
        resetCreate(); creating = !!(window.ArkAdminAuth && ArkAdminAuth.createFxnId); happened = ''; keptSeen = true; paint(true);
        /* the gate file is needed at the end: ask for it now, so no one answers six questions for a file this site
           cannot make (createFxnId reads the same file and says the same thing) */
        fetch(COMMITTEE_URL, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); }).catch(function (error) {
          if (!creating) return;
          cerr = 'This site has no FXN ID gate file yet, so it cannot make a new FXN ID. Missing: the gate file at ' + COMMITTEE_URL + ' (' + error.message + ').';
          paint(true);
        });
      }
      function cstepError(i) {
        var v = cvals;
        if (i === 0 && !v.displayName.trim()) return 'Type a name.';
        if (i === 1 && !/^\d{6,12}$/.test(v.pin)) return 'Use 6 to 12 digits.';
        if (i === 2 && v.pin.length < 8 && !v.password) return 'A PIN of ' + v.pin.length + ' digits needs a password.';
        if (i === 4 && !ICONS.some(function (c) { return c.id === v.icon; })) return 'Pick one of the nine icons.';
        return '';
      }
      function cgo(i) {
        if (i > cstep) { var e = cstepError(cstep); if (e) { cerr = e; paint(true); return; } }
        cerr = ''; cdir = i >= cstep ? 1 : -1; cstep = Math.max(0, Math.min(CSTEPS.length - 1, i)); paint(true);
      }
      function csubmit() {
        for (var i = 0; i < CSTEPS.length - 1; i++) { var e = cstepError(i); if (e) { cstep = i; cerr = e; paint(true); return; } }
        cphase = 'making'; cerr = ''; paint(true);
        ArkAdminAuth.createFxnId({ committeeUrl: COMMITTEE_URL, displayName: cvals.displayName.trim(), pin: cvals.pin, password: cvals.password, word: cvals.word, icon: cvals.icon, wordCount: Number(cvals.wordCount) === 12 ? 12 : 24 })
          .then(function (result) { made = result; cphase = 'kit'; cvals.pin = cvals.password = cvals.word = ''; paint(true); },
            function (error) { cphase = 'ask'; cerr = error.message; if (/PIN/i.test(error.message)) cstep = 1; paint(true); });
      }
      function saveFile() {
        if (!made) return;
        var blob = new Blob([made.text], { type: 'application/vnd.flux.auth-kit' }), a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = made.fileName; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
        made = { fileName: made.fileName, publicId: made.publicId, gate: made.gate };   /* the kit's secrets leave memory once the file is saved */
        cphase = 'saved'; paint(true);
      }
      /* the 3D's build step: each answered question, then making */
      function cresult() { return cphase === 'making' ? { error: false, text: 'making' } : null; }
      function createStage() { return cphase === 'kit' ? 'words' : cphase === 'saved' ? 'saved' : 'create'; }
      /* the FXN ID card stage that stood beside the wizard (js/ark/fxn-id-card/fxn-id-card-stage.js, about 1.4 MB with its pack) is parked
         (owner, 2026-11-13): the forge draws the card. archive/auth-illustrations-2026-11-13/1-idcard-stage.auth.js */
      function choose() { creating = false; happened = ''; if (state === 'restore') keptSeen = true; var p = panel(); if (p && p.getAttribute('data-stage') === 'unlock') act('clear'); act('import'); }

      /* the network this browser is set to (js/ark/dense-wire-wallet.mjs, the header's control) */
      var network = { label: '', host: '' };
      import('/js/ark/dense-wire-wallet.mjs').then(function (m) {
        var url = m.resolveWireUrl(), known = (m.KNOWN_NETWORKS || []).filter(function (n) { return n.url === url; })[0];
        try { network = { label: known ? known.label : 'Custom network', host: new URL(url).host }; } catch (e) { network = { label: known ? known.label : 'Custom network', host: '' }; }
        if (page.isConnected) paint(true);
      }, function () {});

      /* the PVA card face and the step calls to the old world (ArkWorldHost select/state) are parked (owner, 2026-11-13): that host is parked
         (js/ark/world-parked.js), so they drew nothing. archive/auth-illustrations-2026-11-13/2-world2-host-card.auth.js */

      /* ---- the state ---- */
      var state = '', verifyHold = 0, checks = null, opening = false;
      /* failures: the refusal now shown (and the one the visitor put away with Try again), and the page's own event */
      var failErr = null, failKind = '', dismissed = '', happened = '', wasOpen = false, keptSeen = false;
      function read() {
        var p = panel(), stageName = p ? p.getAttribute('data-stage') : 'choose', busy = p ? p.getAttribute('data-busy') === 'true' : false;
        var saved = ArkUI.localIdentity.current(), open = !!(saved && session.isUnlocked());
        var notice = p && p.querySelector('[data-ark-auth="notice"][data-tone="error"]');
        var err = session.error ? session.error() : null, errKey = err ? err.code + '|' + err.message : '';
        if (busy) dismissed = '';
        if (open) { creating = false; happened = ''; wasOpen = true; return navigator.onLine === false ? 'offline' : 'connected'; }
        if (wasOpen) { wasOpen = false; if (!happened) happened = 'ended'; }
        if (err && !busy && stageName !== 'ready' && errKey !== dismissed) { failErr = err; failKind = failKindOf(err.code); creating = false; return 'fail'; }
        if (creating && !busy && stageName === 'choose') return createStage();
        if (stageName === 'unlock' && busy) { opening = true; return 'verify'; }
        /* opened, but not admitted as a saved identity: the third check failed (or is still settling) */
        if (stageName === 'ready') return 'verify';
        if (stageName === 'unlock') { if (opening && notice) checks = { file: 'pass', open: 'fail', id: 'wait', why: notice.textContent }; opening = false; return 'file'; }
        if (busy) return 'file';
        if (happened) return happened;
        if (!saved && !keptSeen && session.keptRefused && session.keptRefused()) return 'restore';
        return saved ? 'missing' : 'none';
      }
      function railPaint(s, step) {
        var r = RAIL[s] || failRail(step || 0, s === 'fail' ? 'Stopped: ' + FAIL[failKind].title.join(' ').replace(/\.$/, '').toLowerCase() : s === 'offline' ? 'This device is offline' : s === 'restore' ? 'The kept sign-in was deleted' : s === 'cleared' ? 'Saved details removed' : 'Signed out');
        railItems.forEach(function (it, i) {
          var done = i < (r.done != null ? r.done : r.at), here = i === r.at && !(r.done > i);
          it.li.classList.toggle('is-done', done); it.li.classList.toggle('is-here', here); it.li.classList.toggle('is-warn', !!r.warn && i === r.at);
          it.line.textContent = r.lines[i] || it.base;
        });
        /* (signed in: every step is done and none is current; the fourth step, Ready, that stood lit here left with the four steps) */
        statsPaint(s, r);
      }

      /* ---- the bodies of the five states ---- */
      function card(key, cls) {   /* a secondary action: an outlined card with an icon, a name, a line and an arrow */
        var spec = CARDS[key], a = spec.route ? link(spec.route, 'auth-card ' + (cls || '')) : el('button', 'auth-card ' + (cls || ''));
        if (!spec.route) { a.type = 'button'; }
        a.appendChild(icon(spec.icon));
        var w = el('span', 'auth-card-words'); w.appendChild(el('b', null, spec.name)); if (spec.line) w.appendChild(el('small', null, spec.line)); a.appendChild(w);
        if (spec.arrow !== false) a.appendChild(icon('arrow', 'auth-card-go'));
        if (spec.run) a.addEventListener('click', spec.run);
        a.dataset.card = key;
        return a;
      }
      var explainOpen = false;
      function toggleExplain() { explainOpen = !explainOpen; paint(true); }
      var CARDS = {
        create: { icon: 'plus', name: 'Initiate FXN ID', line: 'Make a new FXN ID file', run: function () { startCreate(); } },
        back: { icon: 'back', name: 'Back to sign in', line: 'Choose a file you already have', run: function () { creating = false; paint(true); } },
        what: { icon: 'book', name: 'What is an FXN ID file?', line: 'What it holds and where it stays', run: function () { toggleExplain(); } },
        deploy: { icon: 'box', name: 'Deploy a bundle', line: 'Run a network bundle', route: 'bundledeployer' },
        domains: { icon: 'globe', name: 'Your domains', line: 'Your names on the network', route: 'account/domains' },
        another: { icon: 'back', name: 'Choose another file', line: 'Pick a different FXN ID file', run: function () { fileName = ''; choose(); } },
        forget: { icon: 'trash', name: 'Forget saved identity details', arrow: false, run: function () { session.signOut(); ArkUI.localIdentity.clear(); happened = 'cleared'; paint(true); } },
        /* the way home inside the sign-in card: the same words and route as the link under the two plates (audit mac17: this state had only the foot's chip) */
        home: { icon: 'back', name: ArkCopy.text('NAV.BAR.GATE.HOME'), arrow: false, route: 'zero' },
        /* design 2's quiet links (BRIEF.md "The screens"): its own words, so the refusal screens keep theirs ("What is an FXN ID file?") */
        whatfile: { icon: 'book', name: 'What is this file?', run: function () { toggleExplain(); } },
        /* Back on the unlock screens: the panel's own Back while it has a step before this one, else the panel's "Choose another FXN ID file",
           which closes the read file and returns to the first screen (the panel's own two buttons are hidden, css/auth.css "DESIGN 2") */
        unback: { icon: 'back', name: 'Back', run: function () { var p = panel(); if (p && p.querySelector('[data-action="back"]')) act('back'); else { fileName = ''; act('clear'); } } },
        forgot: { icon: 'info', name: 'I forgot my PIN', run: function () { forgotOpen = !forgotOpen; paint(true); } }
      };
      var forgotOpen = false;
      function explain() { var p = el('p', 'auth-explain tp-panel', EXPLAIN); p.id = 'auth-explain'; p.hidden = !explainOpen; return p; }
      function wireExplain(node) { node.querySelectorAll('.auth-card[data-card="what"]').forEach(function (c) { c.setAttribute('aria-expanded', String(explainOpen)); c.setAttribute('aria-controls', 'auth-explain'); }); }
      function main(label, run, cls) {
        /* .intro-portal-enter: the home's filled button, one shared class (css/world-pages.css); .auth-main keeps what is this page's own */
        var b = el('button', 'auth-main intro-portal-enter ' + (cls || '')); b.type = 'button';
        b.appendChild(icon('arrow')); b.appendChild(el('span', null, label));   /* (the 76 px "is-big" button of the first screen left with design 2) */
        b.addEventListener('click', run); return b;
      }
      function note(iconName, text, cls) { var p = el('p', 'auth-note ' + (cls || '')); p.appendChild(icon(iconName)); p.appendChild(el('span', null, text)); return p; }
      function grid(keys, cls) { var g = el('div', 'auth-cards ' + (cls || '')); keys.forEach(function (k) { g.appendChild(card(k)); }); return g; }
      function facts(rows) {
        var dl = el('dl', 'auth-facts');
        rows.filter(function (r) { return r[1]; }).forEach(function (r) {
          var d = el('div'); d.appendChild(el('dt', null, r[0])); var dd = el('dd', 'mono-val', r[2] || r[1]); dd.title = r[1]; d.appendChild(dd);
          if (r[3] === 'plain') { dd.className = 'is-plain'; d.appendChild(el('span')); dl.appendChild(d); return; }   /* a statement, not a value to copy */
          var c = el('button', 'auth-copy'); c.type = 'button'; c.innerHTML = ICON.copy; c.setAttribute('aria-label', 'Copy ' + r[0].toLowerCase());
          c.addEventListener('click', function () { if (navigator.clipboard) navigator.clipboard.writeText(r[1]).then(function () { c.classList.add('is-done'); setTimeout(function () { c.classList.remove('is-done'); }, 1200); }, function () {}); });
          d.appendChild(c); dl.appendChild(d);
        });
        return dl;
      }
      /* DESIGN 2 PARTS (owner pick 2026-11-29). The ID chip: the ring, the name and the short Public ID, and "Connected" once the file is open.
         It replaced the identity box (its badge, its three tiles and its four names on one card), which BRIEF.md "Taken away" lists */
      function idChip(who, on) {
        var c = el('div', 'auth-idchip'), ring = el('span', 'auth-ring' + (on ? ' is-on' : '')); ring.setAttribute('aria-hidden', 'true'); c.appendChild(ring);
        var w = el('span', 'auth-idchip-words'); w.appendChild(el('b', null, who.displayName || who.identityId || 'Your FXN ID'));
        var key = hexOf(who.publicKeyB64); if (key) w.appendChild(el('small', null, 'Public ID ' + short(key, 8, 8)));
        c.appendChild(w);
        if (on) { var st = el('span', 'auth-idchip-state'); st.appendChild(el('i')); st.appendChild(document.createTextNode('Connected')); c.appendChild(st); }
        return c;
      }
      /* the facts that were on the identity box now stand under one Details fold, with Forget last (BRIEF.md: Forget is not a first-level choice) */
      function details(rows) {
        var d = el('details', 'auth-more'); d.appendChild(el('summary', null, 'Details'));
        d.appendChild(facts(rows)); d.appendChild(forgetAsk()); return d;
      }
      /* Forget asks once before it acts. Its action is the one it always had (CARDS.forget: sign out, clear the saved details); the old card ran
         it on the first press. The words are the cleared screen's own (EVENTS.cleared) */
      function forgetAsk() {
        var box = el('div', 'auth-forget'), go = el('button', 'auth-forget-go', 'Forget this device'), ask = el('p', 'auth-forget-ask');
        go.type = 'button'; ask.hidden = true;
        ask.appendChild(el('span', null, 'This signs you out and removes your saved identity details from this device. Your FXN ID file is not changed.'));
        var yes = el('button', 'auth-forget-go', 'Forget'), no = el('button', 'auth-forget-go', 'Keep'); yes.type = no.type = 'button';
        ask.appendChild(yes); ask.appendChild(no);
        go.addEventListener('click', function () { go.hidden = true; ask.hidden = false; no.focus(); });
        no.addEventListener('click', function () { ask.hidden = true; go.hidden = false; go.focus(); });
        yes.addEventListener('click', CARDS.forget.run);
        box.appendChild(go); box.appendChild(ask); return box;
      }
      function forgot() { var p = el('p', 'auth-explain auth-forgot', FORGOT); p.hidden = !forgotOpen; return p; }

      /* NOT OPEN (BRIEF.md "The screens"): the headline, the chip when this device saved an identity, the one button, the quiet links, the note.
         "Use another file" is left out: a browser opens a file only through its picker, so it would open the same picker as the button */
      function bodyOut() {
        var f = document.createDocumentFragment(), who = ArkUI.localIdentity.current();
        if (who) f.appendChild(idChip(who, false));
        f.appendChild(main('Open my FXN ID file', choose));
        f.appendChild(grid(['create', 'whatfile'], 'is-links'));
        f.appendChild(note('lock', 'Your file stays on this device. It is never uploaded.'));
        if (who) f.appendChild(details([['Public ID key', hexOf(who.publicKeyB64), short(hexOf(who.publicKeyB64), 14, 8)]]));
        f.appendChild(explain());
        return f;
      }
      var bodyNone = bodyOut;
      /* UNLOCK: one input per screen. The sign-in panel already asks one field per step with its own Next (ark-ui's Auth Kit panel), so its
         form stands here as it is; the page names the step (EYEBROWS, UNLOCK_TITLES) and gives Back and "I forgot my PIN" */
      function bodyFile() {
        var f = document.createDocumentFragment(), p = panel(), busy = p && p.getAttribute('data-busy') === 'true';
        if (busy) {
          var row = el('div', 'auth-file');   /* the mech kit's field shell (js/ark/mech-map.js) */ row.appendChild(icon('file')); row.appendChild(el('b', 'auth-file-name', fileName || 'Your FXN ID file'));
          var st = el('span', 'auth-file-state is-busy', 'Reading on this device…'); st.insertBefore(el('i', 'auth-spin'), st.firstChild);
          row.appendChild(st); f.appendChild(row);
          return f;
        }
        f.appendChild(panelSlot);   /* the panel's field for this step and its Next (or Unlock on the last step) */
        f.appendChild(grid(['unback', 'forgot'], 'is-links'));
        f.appendChild(forgot());
        return f;
      }
      /* where the panel is in its unlock steps: its data-ark-auth="steps" list, less the file step it marks done */
      function unlockAt() {
        var p = panel(), lis = p ? [].slice.call(p.querySelectorAll('[data-ark-auth="steps"] > li')).filter(function (li) { return li.getAttribute('data-step') !== 'file'; }) : [];
        var at = -1; lis.forEach(function (li, i) { if (li.getAttribute('data-state') === 'current') at = i; });
        return { at: Math.max(at, 0), of: lis.length || 1, step: at >= 0 ? lis[at].getAttribute('data-step') : 'pin' };
      }
      function bodyVerify() {
        var f = document.createDocumentFragment(), c = checks || { file: 'pass', open: 'run', id: 'wait' };
        var list = el('ol', 'auth-checks tp-panel'), info = session.fileInfo ? session.fileInfo() : null, v10 = !!(info && info.needsSecretKey);
        /* a v10 file (the FXN ID upgrade) opens in more steps: the gate checks the four factors (PIN, password, key word,
           icon) and releases the Master ID Secret Key, or the Emergency Kit supplies it; then the file opens. The
           session reports them as one step, so they pass or run together, and the first that fails is named. */
        var ROWS = v10 ? [
          ['file', 'File format', 'An FXN ID file, version ' + info.version + '.', 'An FXN ID file, version ' + info.version + '.'],
          ['open', 'Four gate factors', 'The gate checks your PIN, password, key word and icon…', 'The PIN, password, key word and icon were right.'],
          ['open', 'Secret Key released', 'Waiting for the gate, or your Emergency Kit…', 'Your Master ID Secret Key was released.', 1],
          ['open', 'Master ID proven', 'Opening the file and proving its Master ID…', 'The file opened. Its Master ID is proven.', 1],
          ['id', 'Public ID can sign', 'Checking for a Public ID that can sign…', 'It holds a Public ID that can sign.']
        ] : [
          ['file', 'File format', 'An FXN ID file.', 'An FXN ID file' + (info ? ', version ' + info.version : '') + '.'],
          ['open', 'Master ID proven', 'Opening the file with your PIN and password, and proving its Master ID…', 'The file opened. Its Master ID is proven.'],
          ['id', 'Public ID can sign', 'Checking for a Public ID that can sign…', 'It holds a Public ID that can sign.']
        ];
        ROWS.forEach(function (row) {
          var s = c[row[0]]; if (row[4] && s === 'run') s = 'wait';
          var li = el('li', 'auth-check is-' + s);
          var mark = el('span', 'auth-check-mark'); if (s === 'pass') mark.innerHTML = ICON.check; else if (s === 'fail') mark.innerHTML = ICON.warn; li.appendChild(mark);
          var w = el('div'); w.appendChild(el('b', null, row[1]));
          w.appendChild(el('small', null, s === 'pass' ? row[3] : s === 'fail' ? (c.why || 'This check failed.') : s === 'run' ? row[2] : 'Waits for the check above.'));
          if (s === 'run') { var bar = el('span', 'auth-bar'); bar.appendChild(el('i')); w.appendChild(bar); }
          li.appendChild(w); list.appendChild(li);
        });
        f.appendChild(list);
        /* the remedy the third check names: add a Public ID to the open file (auth.js addPublicId), then save the new
           file, since the old one does not hold it. A file made by the create wizard has none yet. */
        var who = session.current();
        if (c.id === 'fail' && who && who.addPublicId) {
          var fix = el('div', 'auth-actions');
          fix.appendChild(main('Add a Public ID and save the file', function () {
            this.disabled = true;
            who.addPublicId({ label: 'Main', walletCount: 1 }).then(function () {
              var blob = new Blob([who.fileText()], { type: 'application/vnd.flux.auth-kit' }), a = document.createElement('a');
              a.href = URL.createObjectURL(blob); a.download = fileName || ((who.fileDisplayName || 'fxn-id').toLowerCase().replace(/[^a-z0-9._]+/g, '-') + '.auth.fxn');
              a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
              paint(true);
            }, function (error) { checks = { file: 'pass', open: 'pass', id: 'fail', why: error.message }; paint(true); });
          }));
          f.appendChild(fix);
        }
        /* design 2: the checks and one note; the two cards under them and the second note left (one idea per screen) */
        f.appendChild(note('shield', 'Checks run on this device. Nothing is uploaded.'));
        return f;
      }
      /* SIGNED IN (BRIEF.md "The screens"): the chip with "Connected", the one button, two quiet links, and under Details the Public ID key, the
         security level, the session and Forget. The wallet address, the Master ID line, the network and the environment left with the box */
      function bodyConnected() {
        var f = document.createDocumentFragment(), who = ArkUI.localIdentity.current() || {};
        f.appendChild(idChip(who, true));
        var enter = link('account', 'auth-main intro-portal-enter'); enter.appendChild(icon('arrow')); enter.appendChild(el('span', null, 'Enter your account'));
        f.appendChild(enter);
        f.appendChild(grid(['deploy', 'domains'], 'is-links'));
        /* the session, from the panel's own "keep me signed in" line when it says one, else this tab only */
        var keep = session.container.querySelector('.ark-session-keep p, [data-ark-auth="keep"] p');
        var kept = keep && keep.textContent && /until/.test(keep.textContent) ? keep.textContent.replace(/^Kept on this browser /, 'Kept ').replace(/\.$/, '') : 'This tab only';
        var key = hexOf(who.publicKeyB64);
        f.appendChild(details([['Public ID key', key, short(key, 14, 8)], ['Security level', who.securityProfile], ['Session', kept, null, 'plain']]));
        return f;
      }
      function bodyWizard() {
        var f = document.createDocumentFragment(), st = CSTEPS[cstep], making = cphase === 'making';
        var dots = el('ol', 'auth-wsteps'); dots.setAttribute('aria-label', 'Step ' + (cstep + 1) + ' of ' + CSTEPS.length);
        dots.style.gridTemplateColumns = 'repeat(' + CSTEPS.length + ', minmax(0, 1fr))';
        CSTEPS.forEach(function (c, i) {
          var li = el('li', i < cstep ? 'is-done' : i === cstep ? 'is-here' : '');
          var b = el('button'); b.type = 'button'; b.disabled = making || i > cstep; b.title = c.label; b.appendChild(el('i')); b.appendChild(el('span', null, c.label));
          b.addEventListener('click', function () { cgo(i); }); li.appendChild(b); dots.appendChild(li);
        });
        f.appendChild(dots);
        var pane = el('form', 'auth-wpane tp-panel'); pane.noValidate = true; pane.id = 'auth-wform';
        if (making) {
          var m = el('div', 'auth-wmaking'); m.appendChild(el('i', 'auth-spin')); m.appendChild(el('span', null, 'Making your FXN ID on this device…'));
          pane.appendChild(m);
        } else if (st.input) {
          var lab = el('label', 'auth-wfield'); lab.appendChild(el('span', null, st.label + (st.optional ? ' (optional)' : '')));
          var inp = el('input'); inp.type = st.input.type; inp.name = st.input.name; inp.value = cvals[st.input.name]; inp.autocomplete = st.input.auto || 'off'; inp.spellcheck = false;
          if (st.input.max) inp.maxLength = st.input.max; if (st.input.mode) inp.inputMode = st.input.mode; if (st.input.hint) inp.placeholder = st.input.hint;
          inp.addEventListener('input', function () { cvals[st.input.name] = inp.value; forgeText(st.key, inp.value); forgeCounts(); });   /* a lock ring closes as its secret is typed (only "set" is sent) */
          lab.appendChild(inp); pane.appendChild(lab);
        } else {
          var opts = st.key === 'icon' ? ICONS.map(function (c) { return [c.id, c.path, c.label]; }) : [['24', '24 words', 'The stronger choice'], ['12', '12 words', 'Quicker to write down']];
          var field = st.key === 'icon' ? 'icon' : 'wordCount';
          var pick = el('div', 'auth-wchoice' + (st.key === 'icon' ? ' is-icons' : '')); pick.setAttribute('role', 'radiogroup'); pick.setAttribute('aria-label', st.label);
          opts.forEach(function (o) {
            var b = el('button', 'auth-wopt'); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(cvals[field] === o[0]));
            if (st.key === 'icon') { b.appendChild(iconSvg(o[1])); b.appendChild(el('small', null, o[2])); b.setAttribute('aria-label', o[2]); }
            else { b.appendChild(el('b', null, o[1])); b.appendChild(el('small', null, o[2])); }
            b.addEventListener('click', function () {
              cvals[field] = o[0]; pick.querySelectorAll('.auth-wopt').forEach(function (x) { x.setAttribute('aria-checked', String(x === b)); });
            });
            pick.appendChild(b);
          });
          pane.appendChild(pick);
        }
        if (cerr && !making) { var er = el('p', 'auth-werr', cerr); er.setAttribute('role', 'alert'); pane.appendChild(er); }
        var nav = el('div', 'auth-wnav');
        if (!making) {
          var last = cstep === CSTEPS.length - 1, skip = st.optional && !cvals[st.input.name];
          var go = el('button', 'auth-main intro-portal-enter'); go.type = 'submit'; go.appendChild(el('span', null, last ? 'Initiate FXN ID' : skip ? 'Skip' : 'Next')); go.appendChild(icon('arrow'));
          /* 2026-11-11 (found in the real browser): paint() moves this button into the dock, outside its form, where a press submitted nothing
             and the steps with no field (Icon, Recovery words) could not be passed at all. The form attribute keeps it this form's own button
             wherever it stands. Markup only: the same submit listener runs. */
          go.setAttribute('form', pane.id);
          var back = el('button', 'auth-wback'); back.type = 'button'; back.appendChild(icon('back')); back.appendChild(el('span', null, cstep ? 'Back' : 'Back to sign in'));
          back.addEventListener('click', function () { if (cstep) cgo(cstep - 1); else { creating = false; paint(true); } });
          nav.appendChild(back); nav.appendChild(go);
          pane.addEventListener('submit', function (event) { event.preventDefault(); if (last) csubmit(); else cgo(cstep + 1); });
          if (st.optional) pane.addEventListener('input', function () { go.firstChild.textContent = cvals[st.input.name] ? 'Next' : 'Skip'; });
        }
        pane.appendChild(nav);
        f.appendChild(pane);
        f.appendChild(note('lock', 'The file is made on this device. Nothing is uploaded.'));
        return f;
      }
      /* the Emergency Kit, shown once: the Master ID recovery phrase and the Master ID Secret Key, and what the gate took */
      function bodyKit() {
        var f = document.createDocumentFragment(), kit = made && made.emergencyKit;
        if (!kit) return f;
        var box = el('div', 'auth-kit tp-panel');
        box.appendChild(el('p', 'mono auth-kit-label', 'Master ID recovery phrase'));
        var grid2 = el('ol', 'auth-kit-words');
        kit.mnemonic.split(' ').forEach(function (w, i) { var li = el('li'); li.appendChild(el('small', null, String(i + 1))); li.appendChild(el('strong', null, w)); grid2.appendChild(li); });
        box.appendChild(grid2);
        box.appendChild(el('p', 'mono auth-kit-label', 'Master ID Secret Key'));
        box.appendChild(el('p', 'auth-kit-key', kit.secretKey));
        var g = made.gate, held = g.enrolled.length >= g.threshold;
        var gl = el('p', 'auth-kit-gate' + (held ? '' : ' is-bad'));
        gl.appendChild(icon(held ? 'shield' : 'warn'));
        gl.appendChild(el('span', null, held
          ? 'The gate holds your Secret Key: ' + g.enrolled.length + ' of ' + g.nodes + ' nodes, any ' + g.threshold + ' release it. You sign in with your PIN, password, key word and icon.'
          : 'The gate did not take your Secret Key (' + g.failed.map(function (x) { return x.nodeId + ': ' + x.reason; }).join(', ') + '). Until it does, the file opens only with the Secret Key above.'));
        box.appendChild(gl);
        f.appendChild(box);
        var ok = el('label', 'auth-kit-confirm'); var cb = el('input'); cb.type = 'checkbox'; ok.appendChild(cb); ok.appendChild(el('span', null, 'I wrote down the phrase and the Secret Key, on paper'));
        var acts = el('div', 'auth-actions auth-kit-acts'); var save = main('Save FXN ID file', saveFile); cb.checked = kitConfirmed; save.disabled = !kitConfirmed; acts.appendChild(ok); acts.appendChild(save); f.appendChild(acts);
        cb.addEventListener('change', function () { save.disabled = !cb.checked; kitConfirmed = cb.checked; forgeTo(FORGE[forgeStep()]); });
        f.appendChild(note('lock', 'Anyone with these can open your Master ID. This page shows them once. Never photograph or paste them.'));
        return f;
      }
      function bodyCreate() {
        var s = createStage();
        if (s === 'create') return bodyWizard();
        if (s === 'words') return bodyKit();
        var f = document.createDocumentFragment();
        var box = el('div', 'auth-fail tp-panel'), head = el('div', 'auth-fail-head'); head.appendChild(icon('check'));
        var w = el('div'); w.appendChild(el('b', null, made ? made.fileName : 'Your FXN ID file'));
        w.appendChild(el('small', null, made && made.publicId ? 'Your first Public ID is ready: ' + (made.publicId.name || made.publicId.label || short(made.publicId.key, 10, 6)) + '.' : 'Saved to your downloads.'));
        head.appendChild(w); box.appendChild(head); f.appendChild(box);
        var acts = el('div', 'auth-actions'); acts.appendChild(main('Choose your FXN ID file', choose)); f.appendChild(acts);
        return f;
      }
      function bodyFail() {
        var f = document.createDocumentFragment(), s = state, ev = EVENTS[s], def = s === 'fail' ? FAIL[failKind] : null, who = ArkUI.localIdentity.current();
        var box = el('div', 'auth-fail tp-panel');
        var head = el('div', 'auth-fail-head'); head.appendChild(icon(s === 'cleared' || s === 'ended' ? 'info' : 'warn'));
        var name = s === 'fail' ? (fileName || 'Your FXN ID file') : who ? (who.displayName || who.identityId) : s === 'restore' ? 'Kept sign-in' : 'This device';
        var w = el('div'); w.appendChild(el('b', null, name));
        var why = s === 'fail' ? failErr && failErr.message : s === 'offline' ? 'This device reports no network connection.' : s === 'restore' ? 'The kept sign-in did not match its FXN ID file, or could not be decrypted.' : s === 'cleared' ? 'No identity details are saved on this device.' : 'No FXN ID file is open on this tab.';
        if (why) w.appendChild(el('small', null, why));
        var d = failErr && failErr.detail;
        if (s === 'fail' && d && d.triesLeft != null) w.appendChild(el('small', 'auth-fail-more', d.triesLeft + (d.triesLeft === 1 ? ' try left.' : ' tries left.')));
        if (s === 'fail' && d && d.lockedUntil) w.appendChild(el('small', 'auth-fail-more', 'Locked until ' + new Date(d.lockedUntil).toLocaleString() + '.'));
        head.appendChild(w); box.appendChild(head);
        if (s === 'offline' && who) box.appendChild(facts([['Identity', who.identityId, short(who.identityId, 14, 8)], ['Network', network.label]]));
        f.appendChild(box);
        var acts = el('div', 'auth-actions'), how = def ? def.main : s === 'offline' ? 'recheck' : 'choose';
        if (how === 'retry') acts.appendChild(main('Try again', function () { dismissed = failErr ? failErr.code + '|' + failErr.message : ''; paint(true); var i = panelSlot.querySelector('input'); if (i) i.focus(); }));
        else if (how === 'recheck') acts.appendChild(main('Check the connection again', function () { paint(true); }));
        else if (how === 'another') acts.appendChild(main('Choose another file', function () { fileName = ''; choose(); }));
        else acts.appendChild(main('Choose your FXN ID file', choose));
        if (how === 'retry') acts.appendChild(card('another', 'is-slim'));
        else if (s === 'offline') { var enter = link('account', 'auth-card is-slim'); enter.appendChild(icon('arrow')); var ew = el('span', 'auth-card-words'); ew.appendChild(el('b', null, 'Enter your master account')); enter.appendChild(ew); acts.appendChild(enter); }
        else acts.appendChild(card(s === 'ended' || s === 'cleared' ? 'create' : 'what', 'is-slim'));
        f.appendChild(acts);
        f.appendChild(note('shield', 'Checks run on this device. Nothing is uploaded.', 'is-quiet'));
        f.appendChild(explain());
        return f;
      }
      var BODY = { fail: bodyFail, offline: bodyFail, restore: bodyFail, cleared: bodyFail, ended: bodyFail, create: bodyCreate, words: bodyCreate, saved: bodyCreate, none: bodyNone, file: bodyFile, verify: bodyVerify, connected: bodyConnected, missing: bodyOut };

      /* ---- paint: the words, the body, the rail and the 3D follow the state ---- */
      var holdTimer = 0, painted = '', gate = null, phaseName = '', phaseTimer = 0;
      function paint(force) {
        if (!page.isConnected && painted) return;
        var s = read();
        /* the checks: the first passes once a file is read; the second runs while it opens; on success the third is
           decided by whether the session admitted the identity (a file with no Public ID is refused there) */
        if (s === 'verify') {
          var p = panel();
          if (p && p.getAttribute('data-stage') === 'ready') {
            var who = session.current();
            checks = who && who.publicKeyB64 ? { file: 'pass', open: 'pass', id: 'pass' } : who ? { file: 'pass', open: 'pass', id: 'fail', why: 'This FXN ID has no Public ID, so it cannot sign. Add one below, then keep the new file it saves.' } : { file: 'pass', open: 'pass', id: 'run' };
          } else if (!checks || checks.open !== 'fail') checks = { file: 'pass', open: 'run', id: 'wait' };
        }
        /* a file that just opened shows its three passed checks for a moment before the identity: they are true */
        if (s === 'connected' && (state === 'verify' || verifyHold > performance.now())) {
          if (!verifyHold) { verifyHold = performance.now() + 1400; checks = { file: 'pass', open: 'pass', id: 'pass' }; clearTimeout(holdTimer); holdTimer = setTimeout(function () { paint(true); }, 1450); }
          if (verifyHold > performance.now()) s = 'verify'; else verifyHold = 0;
        }
        if (s !== 'verify' && s !== 'file') checks = s === 'connected' ? checks : null;
        var cres = s === 'create' ? cresult() : null;
        var key = s + '|' + (s === 'create' ? cstep + '|' + cerr + '|' + (cres ? cres.error + cres.text : '') : '') + '|' + failKind + '|' + (failErr ? failErr.message : '') + '|' + JSON.stringify(checks) + '|' + fileName + '|' + network.label + '|' + (s === 'file' ? unlockAt().step : '');   /* the panel's Next moves to its next field: say it */
        if (!force && key === painted) return;
        var changed = s !== state; painted = key; state = s;
        page.dataset.state = s;
        if (!page.style.getPropertyValue('--auth-mark')) markVar();
        var words = s === 'fail' ? FAIL[failKind] : EVENTS[s] ? EVENTS[s] : s === 'create' ? CSTEPS[cstep] : { title: TITLES[s], lede: LEDES[s] };
        /* the unlock screens (design 2): the panel asks one field per step, a v10 file's key word, icon and Secret Key too, so the eyebrow
           counts the panel's steps and the headline names its field. (The v10 line that listed every factor at once left with the split.) */
        var eyebrowWords = EYEBROWS[s] || 'FXN ID · Sign in';
        if (s === 'file') {
          var pb = panel(), reading = pb && pb.getAttribute('data-busy') === 'true', u = unlockAt();
          if (reading) { eyebrowWords = 'FXN ID'; words = { title: ['Reading your file.', ''], lede: 'Your file stays on this device. It is never uploaded.' }; }
          else {
            eyebrowWords = 'Unlock · ' + (u.at + 1) + ' of ' + u.of;
            words = { title: [UNLOCK_TITLES[u.step] || UNLOCK_TITLES.pin, ''], lede: 'It opens ' + (fileName || 'your FXN ID file') + ' on this device.' };
          }
        }
        eyebrowText.textContent = eyebrowWords;
        page.dataset.fail = s === 'fail' ? failKind : '';
        t1.textContent = words.title[0]; t2.textContent = words.title[1]; lede.textContent = words.lede;
        if (changed) { explainOpen = false; forgotOpen = false; }
        var keepFocus = document.activeElement && body.contains(document.activeElement) && document.activeElement.closest('.auth-panel-slot');
        panelHold.appendChild(panelSlot);   /* back to its hidden holder before the body is rebuilt: the file input stays in the page */
        body.textContent = '';
        body.appendChild(BODY[s]());
        wireExplain(body);
        /* the state's dominant action (the first .auth-main the body built) stands in the dock; in the file state it is the
           panel's own Open button, which stays in its form */
        [].slice.call(dock.querySelectorAll('.hud-go')).forEach(function (n) { n.remove(); });
        var go = body.querySelector('.auth-main'); if (go) { go.classList.add('hud-go'); dock.appendChild(go); }
        var moveIn = changed || s === 'create';
        if (moveIn && !document.hidden && body.animate && !(ArkUI.prefersReducedMotion && ArkUI.prefersReducedMotion())) {
          /* motion only (never a fade): a new state rises in; a wizard step slides in from the side it comes from */
          var from = s === 'create' && !changed ? 'translateX(' + (cdir * 28) + 'px)' : 'translateY(12px)';
          var pane = s === 'create' && !changed ? body.querySelector('.auth-wpane') : body;
          if (pane) pane.animate([{ transform: from }, { transform: 'none' }], { duration: 460, easing: 'cubic-bezier(.22,.7,.18,1)' });
        }
        if (s === 'create') { var fi = body.querySelector('.auth-wpane input, .auth-wopt[aria-checked="true"]'); if (fi) fi.focus({ preventScroll: true }); }
        if (keepFocus) { var again = body.querySelector('.auth-panel-slot input'); if (again) again.focus(); }
        railPaint(s, words.step);
        whoPaint(s);
        /* (audit mac17: the first state shows no facts row, so the facts node is no longer moved into its card; it stays the bar at the foot of
           the view, hidden in that state by statsPaint) */
        if (s === 'create') railItems[0].line.textContent = CSTEPS[cstep].label + ' \u00b7 ' + (cstep + 1) + ' of ' + CSTEPS.length;
        /* the forge: the panel's number and the 3D stage follow the step (FORGE above); leaving the flow plays the way out once */
        var fk = creating && (s === 'create' || s === 'words' || s === 'saved') ? forgeStep() : '';
        if (fk) {
          var pi = FORGE_PANELS.indexOf(forgePanel()) + 1;
          page.setAttribute('data-flow', 'forge');
          /* the one step count (AUDIT-15 fix 6), the same form as the sign-in card's line: the numeral "01" with " / 08" as its label, then the
             panel's name as a label */
          var fnum = el('span', 'auth-forge-num', pad2(pi)); fnum.appendChild(el('small', null, ' / ' + pad2(FORGE_PANELS.length)));
          forgeNo.textContent = ''; forgeNo.appendChild(fnum); forgeNo.appendChild(el('b', 'auth-forge-name', FORGE_NAMES[pi - 1]));
          /* out of the press, the card is shown made (IDMADE) before the kit plate (IDKIT): forgeTo plays the first and queues the second */
          if (fk === 'kit' && forgeAt === FORGE.press) forgeTo(FORGE.made);
          forgeTo(FORGE[fk]);
          forgeCounts();
        } else {
          page.removeAttribute('data-flow'); page.removeAttribute('data-forge');
          /* a sign-in state plays its range (signScene); leaving the sign-in ranges goes back to the seated card (CARDIN's end = SIGNFILE's start);
             leaving the forge plays its way out once */
          var signing = !creating && sceneHeld === 'connect' ? signScene(s) : '';
          if (!signing && /^SIGN/.test(forgeWant) && !/^SIGNOUT/.test(forgeWant)) signLeave();
          else if (!signing && forgeWant && forgeWant !== FORGE.out && forgeWant !== FLOW.cardIn && !/^SIGN/.test(forgeWant)) forgeTo(FORGE.out);
        }
        /* a state that is not "none" arrived after the first screen was drawn (the saved identity was read late, a file was chosen): show it */
        if (gate && phaseName && phaseName !== 'card' && s !== 'none') { clearTimeout(phaseTimer); phase('card'); }
        if (changed) {
          if (false && body.animate && !(ArkUI.prefersReducedMotion && ArkUI.prefersReducedMotion())) body.animate([{ transform: 'translateY(12px)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.22,.7,.18,1)' });   /* motion only: a body that has not started moving is still readable */
        }
      }
      /* the panel repaints its root on every session change: watch its stage, busy flag and notice */
      var watch = new MutationObserver(function () { paint(false); });
      watch.observe(session.container, { attributes: true, attributeFilter: ['data-stage', 'data-busy'], subtree: true, childList: true });
      var stopId = ArkUI.localIdentity.subscribe(function () { if (page.isConnected || !painted) paint(false); });
      function onNet() { paint(false); }
      window.addEventListener('online', onNet); window.addEventListener('offline', onNet);
      paint(true);

      /* ---- THE FIRST SCREEN (owner, 2026-11-12: "it gets there and it mutes and then when you click connect it brings the card we do have") ----
         Layer: app (site UI). Three phases, in page.dataset.phase:
           arrive  the 3D scene comes in (the stage draws it; nothing else shows)
           muted   the scene goes quiet (css/auth.css darkens and stills it) and two real buttons stand over it: Connect, Initiate FXN ID
           card    the card this page always had (words, four-step rail), with the scene still muted behind it
         A visitor whose state is anything but "none" (an open identity, a chosen file, a failure, a wizard in progress) lands on the card:
         those states are real facts this page must keep showing, so the first screen never stands in front of them. */
      /* ONE WORLD (owner, 2026-11-12: "the camera move and the gate opens up then animate the auth page design. I do not want it all disconnected").
         The home's own document (stage object portal101, fxn-3d portal101r113h4) carries the way here: TOAUTH (the camera moves in, the home ring's
         blocks split into the two arcs, the home's parts break away while the dock and plates build in), AUTH (the still pose the chips are laid on)
         and TOHOME (the way back). The page asks the frame that already stands, so nothing is swapped and nothing cuts. The scene's own object
         (SCENE, authscene7), its plate layout and FLOW's 'gate' mode are parked (owner, 2026-11-13): archive/auth-illustrations-2026-11-13/3-authscene7.auth.js */
      var FLOW = { object: 'portal101', open: 'TOAUTH', auth: 'AUTH', back: 'TOHOME', rest: 'HEROIN.PORTALREST', ms: 2033, cardIn: 'CARDIN' }, flowing = false;
      var sc = ArkUI.stage || window.ArkStage, sceneHeld = '';
      /* data-scene="world" on the page says the home's frame really stands behind it (css/auth.css mutes it and lays the plates on it) */
      function sceneSeen() {
        var f = document.querySelector('.site-stage-frame.is-shown');
        if (f && f.dataset.stageObject === FLOW.object) page.setAttribute('data-scene', 'world'); else page.removeAttribute('data-scene');
      }
      /* the way in: the home's frame, if it stands, plays TOAUTH from where it is; a visitor who opens /auth directly gets the home's rest first, and the
         same way in. The frame keeps the home's ground (no bg), so showPortal keeps the standing frame and never makes a new one */
      function flowArrive() {
        var p = sc.portal ? sc.portal() : { alive: false };
        var shown = p.alive ? sc.showPortal({}) : sc.showPortal({ hold: FLOW.rest });
        sceneHeld = 'arrive'; flowing = true;
        /* FXN CORE SITE WORLD, the auth concept (owner, 2026-11-12, later the same day: "the concept of going to the auth is to mute it and only show
           two options, and maybe not mute it fully 100% but like 80%"; "rendering of different object" was the defect). The home world stays
           as it stands, the page mutes it to about 80% (css/auth.css [data-scene="world"]) and the two options are the only bright things */
        document.documentElement.setAttribute('data-flow-at', 'mute');
        /* IN AND OUT BETWEEN THE TWO PAGES (owner, 2026-11-13: "the in and out has to be there to be tested between the two pages the home and the
           auth page"): coming from the home, the generated portal plays OUT (its breakaway exit, fxn-3d world/portalgen site.html) while the world
           mutes; the home plays IN on the way back (js/pages/intro.js). A frame without OUT answers held + missing and stays as it is */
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
      function sceneHold(name) {
        if (!sc || !sc.showPortal) return Promise.resolve(false);
        /* one world: the home's frame is asked again for the auth pose; never another object (a swap is a cut) */
        /* a route event asks only for the standing frame, never for AUTH: asking for AUTH while TOAUTH played jumped the frame to the end */
        sceneHeld = name; return Promise.resolve(sc.showPortal({})).then(function (r) { sceneSeen(); return r; });
      }
      /* the scene's film (js/ark/stage.js play, 2026-11-12 site editor 1: true once the frame says it held the range). A stage with no play holds
         the frame instead */
      function scenePlay(name, opts) {
        if (!sc || !sc.play) return sceneHold(name);
        /* one world: Connect plays the dock's first card step (CARDIN: the dock plate slides out, the blank FXN ID card takes its seat, its edge
           lights; FXN-ID-CARD.md "The card on the auth scene's dock") on the home's own frame. Wired 2026-11-13: the portal generator's site page
           exports CARDIN (from AUTH, the two key plates slide down and fade so the card rises from the gate line) and CARDOUT (the way back) */
        if (name !== 'connect' || !FLOW.cardIn) return Promise.resolve(false);
        sceneHeld = 'connect';
        return Promise.resolve(sc.play(FLOW.cardIn, opts || {})).then(function (r) { sceneSeen(); return r; });
      }
      function sceneArrive() {
        if (sc && sc.showPortal && sc.play) return flowArrive();
        return sceneHold('arrive');
      }
      /* js/ark/stage.js steps aside on every route but the home and topics (off() on ark:route-ready), so the scene is asked again after it */
      function onRoute() { if (page.isConnected && sceneHeld) sceneHold(sceneHeld); }
      window.addEventListener('ark:route-ready', onRoute);
      gate = el('div', 'auth-gate');
      /* each word stands in its own span (.auth-chip-word): on a 3D key plate the button is the plate's whole box (the press), and the word is
         placed on the plate's label area and turned with the plate, apart from that box (audit mac19, auth gap 4) */
      var gConnect = el('button', 'auth-chip is-connect'), gInitiate = el('button', 'auth-chip is-initiate');
      gConnect.appendChild(el('span', 'auth-chip-word', ArkCopy.text('NAV.BAR.CONNECT'))); gInitiate.appendChild(el('span', 'auth-chip-word', ArkCopy.text('NAV.BAR.INITIATE')));
      /* one line over the two options names the screen and the choice (audit mac12, laws 6 and 68: the screen had no words) */
      var gLine = el('p', 'auth-gate-line', ArkCopy.text('NAV.BAR.GATE.LINE'));
      gConnect.type = 'button'; gInitiate.type = 'button'; gate.appendChild(gLine); gate.appendChild(gConnect); gate.appendChild(gInitiate);
      /* one quiet way home under the two plates (audit mac15, auth gap 8). The foot's "Back home" chip steps out while this link or the card's own
         shows (audit mac17, law 1: it was said twice; css/auth.css "BACK HOME IS SAID ONCE"); the bar's mark still goes home */
      /* the link is the mech kit's return chip (js/ark/mech-map.js); its return hook is the kit's glyph, written here (AUDIT-12 fix 5) */
      var gHome = link('zero', 'auth-gate-home'); gHome.textContent = ArkCopy.text('NAV.BAR.GATE.HOME');
      var gHook = el('span', 'mx-glyph mx-glyph--undo'); gHook.setAttribute('aria-hidden', 'true'); gHome.insertBefore(gHook, gHome.firstChild);
      if (gHome.href) gate.appendChild(gHome);
      page.appendChild(gate);
      /* NO HOP (measured on NYC 2026-11-13, home-shot-drive --track: after the frame stopped, each word moved once by up to 19 px). The words stood
         on the CSS plates first and moved onto the 3D key plates when the frame said where they are. When the 3D draws the plates (the portal
         generator page), the pair waits unseen (data-plates="wait") until that saying, and shows once, in place; with no saying in 3 s the CSS
         plates show as before */
      if (sc && /^(local|studio-gen)$/.test(sc.source || '')) {
        page.setAttribute('data-plates', 'wait');
        setTimeout(function () { if (page.getAttribute('data-plates') === 'wait') page.removeAttribute('data-plates'); }, 3000);
      }
      /* the plate under the pointer or the keyboard focus lights its strip in the 3D (fxn-3d site.html { hover: 'left'|'right'|null }: light only,
         nothing moves, design laws 84-87). Only while the 3D plates stand (data-plates="3d") */
      function plateHover(side) { if (page.getAttribute('data-plates') === '3d' && sc && sc.post) sc.post({ hover: side }); }
      [[gConnect, 'left'], [gInitiate, 'right']].forEach(function (p) {
        p[0].addEventListener('pointerenter', function () { plateHover(p[1]); }); p[0].addEventListener('pointerleave', function () { plateHover(null); });
        p[0].addEventListener('focus', function () { plateHover(p[1]); }); p[0].addEventListener('blur', function () { plateHover(null); });
      });
      /* THE 3D KEY PLATES (coordinator, 2026-11-13). Layer: app (site UI). fxn-3d places two "keyplate" library components at AUTH and says each
         plate's screen rectangle in its fit message: fit.plates = [{ x, y, w, h, label: { x, y, w, h } }, { ... }], top-left corner and size in the 3D canvas's px
         (fit.canvas = [w, h]). When a valid pair is heard, the two real buttons are laid exactly on those rectangles as the hit targets with their
         words, and their CSS faces step out (css/auth.css [data-plates="3d"]): the 3D draws the plate, the button carries the press, the keyboard
         and the words. With no pair, or a pair that is not two rectangles with a size, the CSS plates stand as before.
         Heard three ways, because the fit message is said once when the frame mounts, which is before this page exists on a visit from the home:
           1 a { fit: { plates, canvas } } or { plates, canvas } message from the shown stage frame (the frame already says { gate } again with
             every held AUTH; { plates } beside it is what this page needs from fxn-3d)
           2 the frame's own record of its fit (html[data-site-fit], world/portalgen/site.html), readable only where the frame is this site's
             own origin (the built bundle); a studio frame on another origin refuses the read and way 1 carries it
         js/ark/stage.js drops message kinds it does not know (it emits no 'fit', 'gate' or 'plates'), so the page listens to the frame itself and
         checks the same two things the stage checks: the stage's origin and the shown frame's window. When stage.js emits 'plates' with a replay
         for late listeners, this listener is replaced by sc.on('plates', platesApply) in the same change. */
      var platesLast = null;
      function stageFrame() { return document.querySelector('.site-stage-frame.is-shown'); }
      function platesClear() { platesLast = null; platesKey = ''; page.removeAttribute('data-plates'); if (gate) gate.removeAttribute('data-plate-word'); page.style.removeProperty('--auth-gate-y'); document.documentElement.style.removeProperty('--auth-plates-mask'); }
      /* THE VEIL IS CUT OUT OVER THE TWO PLATES (coordinator, 2026-11-13, pictures mac18: the 3D plates are drawn in the frame, under the veil
         that mutes the world, so they were muted with it; the dark Connect word stood on a dimmed mint plate and the right plate was nearly
         gone). The veil is .site-stage::after (css/auth.css), a box this page cannot reach from its own element, so the cut is one picture set
         on the document as --auth-plates-mask: the veil's whole box kept, less the two plates' own outlines (plateShape below), with a soft edge
         about 3.5 px wide (a blur of 1.4) and no margin. Audit mac19: the first cut was each plate's upright box plus 6 px with a 10 px edge, so
         the bricks round a tilted plate, the strip under the pair and the gap between the two plates lit up at about 200 where the veiled scene
         tops out at 69. The outlines are the measured ones, so a mirrored pair gives a mirrored cut. css/auth.css uses it only while the two
         options show; behind the card the plates step back with the world. The picture's black and white are the mask's "cut" and "keep",
         never a colour on the screen */
      function platesMask(two) {
        var st = document.querySelector('.site-stage'), sb = st && st.getBoundingClientRect(), root = document.documentElement;
        if (!sb || !(sb.width > 0) || !(sb.height > 0)) { root.style.removeProperty('--auth-plates-mask'); return; }
        var n = function (v) { return Math.round(v * 10) / 10; }, W = n(sb.width), H = n(sb.height);
        var holes = two.map(function (p) { return '<polygon points="' + p.quad.map(function (c) { return n(c[0] - sb.left) + ',' + n(c[1] - sb.top); }).join(' ') + '" fill="black"/>'; }).join('');
        var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '"><defs><filter id="b" filterUnits="userSpaceOnUse" x="0" y="0" width="' + W + '" height="' + H + '"><feGaussianBlur stdDeviation="1.4"/></filter>'
          + '<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="' + W + '" height="' + H + '"><rect width="' + W + '" height="' + H + '" fill="white"/><g filter="url(#b)">' + holes + '</g></mask></defs><rect width="' + W + '" height="' + H + '" mask="url(#m)"/></svg>';
        root.style.setProperty('--auth-plates-mask', 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")');
      }
      /* A PLATE'S OWN OUTLINE AND TILT (audit mac19, auth gaps 1 and 4). The frame says each plate as an upright box (fit.plates[i] { x, y, w, h },
         the box round its four projected corners) and carries no angle. A key plate is turned about the upright axis (fxn-3d
         engine/authoring/portal-auth.mjs plates.yaw), so on screen its two ends stay upright and its long edges rise toward the gate: the
         inner end stands higher than the outer end by `rise`. Two ways to the outline, the measured one first:
           1 plate.quad, four [x, y] corners in canvas px in order round the plate, when the frame says them (asked of fxn-3d: it already
             projects these corners and keeps only their box). The tilt is then the slope of the outline's longest edge
           2 else derived from the box: the face is KEYPLATE_FACE wide for 1 high, so its own height is w / KEYPLATE_FACE and what is left of
             the box's height is the rise. Measured on mac19: 15.5 px of 88 at 1440x900 and 12.5 px of 71 at 1280x720, 3.0 degrees at both,
             the audit's "about 3 degrees". A rise under 0 or over 40% of the box means the plate changed shape: the outline is then the box
         KEYPLATE_FACE repeats one fxn-3d setting (plates.width 1.22 over plates.height .3). It goes when the frame says the quad */
      var KEYPLATE_FACE = 1.22 / .3;
      function plateShape(o, quad, left) {
        if (quad) {
          var best = 0, turn = 0;
          quad.forEach(function (a, k) { var b = quad[(k + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy; if (len > best && dx) { best = len; turn = Math.atan(dy / dx) * 180 / Math.PI; } });
          o.quad = quad; o.turn = turn; return o;
        }
        var rise = o.h - o.w / KEYPLATE_FACE; if (!(rise > 0) || rise > o.h * .4) rise = 0;
        o.quad = left ? [[o.x, o.y + rise], [o.x + o.w, o.y], [o.x + o.w, o.y + o.h - rise], [o.x, o.y + o.h]] : [[o.x, o.y], [o.x + o.w, o.y + rise], [o.x + o.w, o.y + o.h], [o.x, o.y + o.h - rise]];
        /* CSS turns clockwise for a positive angle: the left plate's right end is the higher one, so it turns the other way */
        o.turn = (left ? -1 : 1) * Math.atan2(rise, o.w) * 180 / Math.PI; return o;
      }
      /* NO SHAKE (owner 2026-11-13, "the auth page is STILL wobbling and shaking"): the 3D says the plates with the fit and again with every held
         AUTH, and the numbers move by fractions of a pixel between sayings. Each saying re-placed the buttons, the words and the veil's cut-outs,
         so they shook. Now a saying within half a pixel of the last placed one is ignored, and nothing is placed while the frame itself still
         slides (its rectangle is half-way then): the place is taken once, from the frame's settled box, when its move has ended */
      var platesKey = '', platesWait = null;
      function platesSame(list, canvas) {
        var k = JSON.stringify([canvas, list.map(function (p) { return [p.x, p.y, p.w, p.h, p.quad, p.label && [p.label.x, p.label.y, p.label.w, p.label.h]]; })], function (key, v) { return typeof v === 'number' ? Math.round(v * 2) / 2 : v; });
        if (k === platesKey) return true; platesKey = k; return false;
      }
      function platesApply(list, canvas, force) {
        var f = stageFrame(), num = function (v) { return typeof v === 'number' && isFinite(v); };
        var ok = f && Array.isArray(list) && list.length === 2 && list.every(function (p) { return p && num(p.x) && num(p.y) && num(p.w) && num(p.h) && p.w > 0 && p.h > 0; });
        if (!ok) { platesKey = ''; platesClear(); return; }
        var moving = f.getAnimations ? f.getAnimations().filter(function (a) { return a.playState === 'running'; }) : [];
        if (moving.length) {
          if (!platesWait) platesWait = Promise.all(moving.map(function (a) { return a.finished.catch(function () {}); })).then(function () { platesWait = null; if (platesLast && page.isConnected) platesApply(platesLast.list, platesLast.canvas, true); });
          platesLast = { list: list, canvas: canvas }; return;
        }
        if (!force && platesSame(list, canvas) && page.getAttribute('data-plates') === '3d') return;
        if (force) platesSame(list, canvas);
        platesLast = { list: list, canvas: canvas };
        /* canvas px to viewport px through the frame's own box (the stage may scale or move its view) */
        var r = f.getBoundingClientRect(), cw = (canvas && num(canvas[0]) && canvas[0]) || f.offsetWidth || r.width, ch = (canvas && num(canvas[1]) && canvas[1]) || f.offsetHeight || r.height, sx = r.width / cw, sy = r.height / ch;
        /* left plate first: Connect stands left of the axis, Initiate FXN ID right of it, whatever order the frame lists them in */
        var at = function (c) { return [r.left + c[0] * sx, r.top + c[1] * sy]; }, isQuad = function (q) { return Array.isArray(q) && q.length === 4 && q.every(function (c) { return Array.isArray(c) && num(c[0]) && num(c[1]); }); };
        var two = list.slice().sort(function (a, b) { return a.x - b.x; }).map(function (p, i) {
          var o = plateShape({ x: r.left + p.x * sx, y: r.top + p.y * sy, w: p.w * sx, h: p.h * sy }, isQuad(p.quad) ? p.quad.map(at) : null, i === 0);
          /* the word's place: the centre of the plate's label area (fit.plates[i].label, an upright box round the label's corners, so its centre
             is the label's own centre); a plate that says no label area carries its word at its own centre */
          var L = p.label, okL = L && num(L.x) && num(L.y) && num(L.w) && num(L.h) && L.w > 0 && L.h > 0;
          o.lx = okL ? r.left + (L.x + L.w / 2) * sx : o.x + o.w / 2; o.ly = okL ? r.top + (L.y + L.h / 2) * sy : o.y + o.h / 2;
          o.lw = okL ? L.w * sx : o.w;
          return o;
        });
        var x0 = Math.min(two[0].x, two[1].x), y0 = Math.min(two[0].y, two[1].y), x1 = Math.max(two[0].x + two[0].w, two[1].x + two[1].w), y1 = Math.max(two[0].y + two[0].h, two[1].y + two[1].h);
        var px = function (v) { return (Math.round(v * 10) / 10) + 'px'; };
        gate.style.setProperty('--px', px(x0)); gate.style.setProperty('--py', px(y0)); gate.style.setProperty('--pw', px(x1 - x0)); gate.style.setProperty('--ph', px(y1 - y0));
        [gConnect, gInitiate].forEach(function (b, i) { var p = two[i]; b.style.setProperty('--x', px(p.x - x0)); b.style.setProperty('--y', px(p.y - y0)); b.style.setProperty('--w', px(p.w)); b.style.setProperty('--h', px(p.h));
          /* the word (.auth-chip-word) stands on the label area's centre, turned with its plate (css/auth.css [data-plates="3d"]) */
          b.style.setProperty('--lx', px(p.lx - p.x)); b.style.setProperty('--ly', px(p.ly - p.y)); b.style.setProperty('--turn', (Math.round(p.turn * 100) / 100) + 'deg'); });
        /* --auth-gate-y stays the one value for the pair's height: with 3D plates it is their measured centre */
        page.style.setProperty('--auth-gate-y', px((y0 + y1) / 2));
        platesMask(two);
        page.setAttribute('data-plates', '3d');
        /* THE WORD FITS ITS LABEL FRAME (AUDIT-15, auth at 1280x720: "Initiate FXN ID" at 29 took 201 px of its 229 px frame, 11 and 16 px from
           its ends). Both words are read at their 29 px size; when either takes more than 80% of its plate's label width, both step down to 18
           together (one word size for the pair, and no size off the scale: css/auth.css [data-plate-word="sm"]) */
        gate.removeAttribute('data-plate-word');
        var tight = [gConnect, gInitiate].some(function (b, i) { var w = b.querySelector('.auth-chip-word'); return w && w.offsetWidth > two[i].lw * .8; });
        if (tight) gate.setAttribute('data-plate-word', 'sm');
      }
      function platesRead() {
        if (platesLast) return;
        try { var f = stageFrame(), fit = JSON.parse(f.contentDocument.documentElement.dataset.siteFit || 'null'); if (fit && fit.plates) platesApply(fit.plates, fit.canvas); } catch (e) { /* another origin, or no frame: way 1 carries it */ }
      }
      function onStageSay(e) {
        var f = stageFrame(), d = e.data;
        if (!d || !d.siteView || !f || e.source !== f.contentWindow || !sc || e.origin !== sc.origin) return;
        /* the forge (FORGE above): a stage the frame really holds lights the forge's side; held + missing changes nothing */
        if (d.held && d.held === forgeAt && forgeAt !== FORGE.out && !d.missing && page.getAttribute('data-flow') === 'forge') page.setAttribute('data-forge', 'held');
        if (d.fit && d.fit.idforge) forgeAnchors(d.fit);
        else if (d.fit && page.getAttribute('data-forge') === 'held') forgeAnchors(d.fit);
        if (d.idforge && typeof d.idforge === 'object') { Object.keys(d.idforge).forEach(function (k) { forgeStages[k] = d.idforge[k]; }); if (d.canvas) forgeCanvas = d.canvas; }
        if (d.held || d.idforge) forgeNamePlace();
        if (d.fit && 'plates' in d.fit) platesApply(d.fit.plates, d.fit.canvas);
        else if ('plates' in d) platesApply(d.plates, d.canvas || (d.gate && d.gate.canvas));
      }
      function onPlatesResize() { if (platesLast) platesApply(platesLast.list, platesLast.canvas, true); }   /* a resize moves the frame's box: place again */
      window.addEventListener('message', onStageSay); window.addEventListener('resize', onPlatesResize);
      /* what is out of reach in a phase stays out of the tab order and the reading order (inert), never only hidden by paint */
      function phase(name) {
        phaseName = name; page.dataset.phase = name;
        var first = name !== 'card';
        gate.inert = name !== 'muted';
        [words, right, stage].forEach(function (n) { n.inert = first; });
        if (name === 'muted') { platesRead(); gConnect.focus({ preventScroll: true }); }
      }
      /* Connect: the card this page has today. Initiate FXN ID: the same card, on its create wizard. The bar's Initiate pill opens this
         page (js/resolvers/header.js NAV.BAR.INITIATE -> auth), so the chip goes to the wizard on this page rather than to itself */
      gConnect.addEventListener('click', function () { clearTimeout(phaseTimer); phase('card'); scenePlay('connect'); });
      /* Initiate plays its own way out (CARDINI: the Initiate plate stays lit and the Connect plate sinks), so the 3D never shows Connect as pressed
         when Initiate was pressed (fxn-3d, 2026-11-13); a frame without CARDINI answers missing, and the forge's IDBLANK still plays after it */
      gInitiate.addEventListener('click', function () { clearTimeout(phaseTimer); phase('card'); startCreate(sc && sc.play ? Promise.resolve(sc.play('CARDINI', {})) : scenePlay('connect')); });
      if (state !== 'none') phase('card');
      else {
        phase('arrive');
        var settled = false;
        function toMuted() { if (settled || phaseName !== 'arrive') return; settled = true; phaseTimer = setTimeout(function () { if (phaseName === 'arrive') phase('muted'); }, 0); }   /* one world: the arrival already waited for TOAUTH's hold (flowArrive), so nothing is added to it */
        /* the scene is "arrived" when the stage says it drew; a host with no 3D, or a frame that never answers, mutes after 6 s so the buttons always come */
        sceneArrive().then(toMuted, toMuted);
        setTimeout(toMuted, 6000);
      }
      page.arkDispose = function () { clearTimeout(phaseTimer); if (forgeWant && forgeWant !== FORGE.out && sc && sc.play) sc.play(FORGE.out);   /* leaving the page from inside the create flow: the forge goes back first */ window.removeEventListener('ark:route-ready', onRoute); window.removeEventListener('message', onStageSay); window.removeEventListener('resize', onPlatesResize); document.documentElement.style.removeProperty('--auth-plates-mask'); window.removeEventListener('online', onNet); window.removeEventListener('offline', onNet); watch.disconnect(); if (typeof stopId === 'function') stopId(); clearTimeout(holdTimer); session.container.removeEventListener('change', onPick, true); };

      /* the CMS's insertion point for reusable blocks (js/content/components.js): empty, and out of the layout */
      var anchor = el('div', 'world-insert'); anchor.setAttribute('data-ark-insert', 'main'); page.appendChild(anchor);
      host.appendChild(page);
      return page;
    }
  };
})();
