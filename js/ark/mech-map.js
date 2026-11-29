/* THE MECH MAP (2026-11-13, owner: "all ui elements need to be updated from the defxn site ... with the ui kit I gave you").
   Layer: app (the site's dress). The kit is flux/defxn-product-kit/src/mech.css (.mx- parts), synced to assets/kit/defxn-mech.css.

   ONE TABLE: which of the site's own classes wears which kit part. A row is [selector, kit classes] or [selector, kit classes, media query].
   This file gives every element that matches a row the row's classes, beside its own: on the markup in index.html as the parser writes it,
   and on every node a page adds later (a MutationObserver from the first byte of <body>, so a part never paints undressed). Nothing here
   draws: the kit draws the part, and css/mech-map.css holds the site's numbers for it (sizes, places), in one sheet.
   A row can name a state (an attribute on an ancestor, such as /auth's data-state) and a media query. When the state or the width stops
   matching, the classes this file added come off again; a kit class the page wrote itself is never taken off.
   A row whose state is a CLASS on an ancestor (a step item's .is-here) names that ancestor as its fourth field, the holder:
   [selector, kit classes, media query or null, holder]. A class change on a holder redresses the holder's subtree; a class change
   anywhere else dresses only the node that changed, so the page's many class changes stay cheap.
   A site class that wears a kit part loses its own paint (background, border, shadow, ink, corner, its drawn ::before/::after), in its
   own sheet, in the same change ("never load old work next to new"). Layout (place, size, gap) stays the site's. Ark's own paint for a
   mapped Ark class leaves css/ark-blocks.css at build time (scripts/build-ark-vendor.cjs reads the rows that start with an Ark class, so
   write an Ark row with its Ark class first).
   A part the kit needs and the site never had (a glyph) is written by the page's builder with the kit's class.
   Phase 1 (2026-11-13): the bar, the footer's controls, every site button, the home's hero buttons and cards, /auth.
   Phase 2 (2026-11-13): the sign-in card, settings and copy buttons, inputs, segmented choices, tabs, breadcrumbs, steps, tables, ticks,
   the authorization panel.
   Phase 3 (2026-11-13): the status pill, the dock's bar of figures, the topic row, the small links, Download's tab, apps and foot bar,
   the account's lock, a topic's steps, the wizard's steps,
   the sign-in steps' dots, the settings panel's shell.
   Must stay synchronous, tiny and free of ArkUI: it runs in <head>, before the shell. */
(function () {
  'use strict';
  var ROWS = [
    /* sheet 06, action buttons. The view's one filled button keeps the complement (law 73): --dominant. A key's label is 18 px; a key in
       the 29 px bar is the kit's small key (11 px mono label, the one size a 29 px control holds) */
    ['.intro-portal-enter, .topic-action', 'mx-key mx-key--dominant'],
    ['.intro-portal-second', 'mx-key mx-key--inset'],
    ['.hud-go:not(.intro-portal-enter)', 'mx-key'],
    ['.fxn-nav-id', 'mx-key mx-key--sm'],
    ['.fxn-nav-action', 'mx-key mx-key--inset mx-key--sm'],
    /* the way back is a 29 px key, so its label is the small key's 11 px mono label (AUDIT-13: the 18 px label filled the key edge to edge) */
    ['.auth-wback', 'mx-key mx-key--back mx-key--sm'],
    /* /auth's sign-in panel (Ark's Auth Kit, held in .auth-panel-slot): its Open button is the view's one action */
    ['.auth-panel-slot [data-ark-auth="actions"] button[data-kind="primary"]', 'mx-key mx-key--dominant'],
    ['.auth-panel-slot [data-ark-auth="actions"] button:not([data-kind="primary"])', 'mx-key mx-key--inset'],
    ['.auth-panel-slot [data-ark-auth="icons"] button', 'mx-card'],
    /* Ark's button (css/ark-blocks.css; its paint is left out by scripts/build-ark-vendor.cjs for the classes this table names) */
    ['.ark-btn:not(.intro-portal-enter, .ark-btn--link, .ark-btn--primary, [data-tone="link"], [data-tone="ghost"], [data-tone="primary"])', 'mx-key mx-key--inset'],
    ['.ark-btn:is(.ark-btn--primary, [data-tone="primary"]):not(.intro-portal-enter)', 'mx-key'],
    /* a link-toned Ark button is a secondary link: the small text action, so it never outweighs the view's one key */
    ['.ark-btn:is(.ark-btn--link, [data-tone="link"], [data-tone="ghost"])', 'mx-text-action mx-text-action--sm'],
    /* /account's sign-in panel and contacts form: its plain buttons (Sign out, Save) are keys; the panel's Open is the card's first action */
    ['.account-page :is([data-account-auth], .account-contacts-form) button:not(.ark-btn, [data-kind="primary"])', 'mx-key mx-key--inset'],
    ['.account-page [data-account-auth] button[data-kind="primary"]:not(.ark-btn)', 'mx-key'],
    /* /download's hero: its primary button is that view's one dominant action (it wore the complement before the kit) */
    ['.download-page .ark-hero .ark-btn--primary', 'mx-key--dominant'],
    /* the authorization panel (css/authorization-dialog.css): sheet 08's popover shell, its two keys and its close key */
    ['.admin-auth-panel .btn:not(.primary)', 'mx-key mx-key--inset'],
    ['.admin-auth-panel .btn.primary', 'mx-key mx-key--dominant'],
    ['.admin-auth-close', 'mx-key mx-key--inset mx-key--sm'],
    /* settings: the opener is a small framed key holding its gear; the panel is sheet 08's popover shell; its actions are menu rows */
    ['.settings-trigger', 'mx-key mx-key--inset mx-key--sm'],
    ['.settings-panel', 'mx-pop'],
    ['.settings-panel .settings-action', 'mx-menu__item'],
    /* sheet 03: the footer's Back and the two-options screen's way home are return chips */
    ['.hero-motion-toggle, .auth-gate-home', 'mx-return-chip'],
    /* sheet 03: tabs. A tablist is the kit's joined tabs */
    ['.ark-tabs__list', 'mx-tabs'],
    ['.ark-tabs__trigger', 'mx-tab'],
    ['.hud-tabs[role="tablist"], .learn-tabs', 'mx-tabs'],
    ['.hud-tabs[role="tablist"] > [role="tab"], .learn-tab', 'mx-tab'],
    /* sheet 03: breadcrumbs, arrow plates with the current one lit */
    ['.ark-breadcrumb__list', 'mx-breadcrumb'],
    ['.ark-breadcrumb__link, .ark-breadcrumb__current', 'mx-crumb'],
    /* sheet 03: step markers. Ark's steps carry words, so they are the kit's stepper (rings joined by rail posts) */
    ['.ark-steps', 'mx-stepper'],
    ['.ark-steps__item', 'mx-stepper__item'],
    ['.ark-steps__marker', 'mx-step'],
    /* a topic's "How it works" steps hold only their words: the numbered stepper draws each ring with its number */
    ['.topic-steps', 'mx-stepper mx-stepper--numbered'],
    ['.topic-step', 'mx-stepper__item'],
    /* /auth's create wizard: its steps are the step bar, a lit segment over each step's word */
    ['.auth-wsteps', 'mx-stepbar'],
    ['.auth-wsteps > li', 'mx-stepbar__item'],
    ['.auth-wsteps > li.is-done', 'mx-stepbar__item--done'],
    ['.auth-wsteps > li.is-here', 'mx-stepbar__item--current'],
    ['.auth-wsteps > li > button > i', 'mx-stepbar__seg'],
    /* the create flow's head: the wordmark keeps its words, the rule under it is sheet 10's divider and the panel's number the kit's
       numeral with its count as a label (AUDIT-14 fix 7: a 1 px hairline and a display number were the old look) */
    ['.auth-forge-rule', 'mx-divider'],
    ['.auth-forge-rule-plate', 'mx-divider__plate'],
    /* ONE STEP COUNT (AUDIT-15 fix 6): the create head and the sign-in card's line are one form, the numeral with its count as a label and
       the step's name as a label beside it. The card's line wears it only on the card (state "none"); its other states keep their chips */
    ['.auth-forge-num, .auth-world.hud-auth[data-state="none"] .auth-step-no', 'mx-num'],
    ['.auth-forge-num > small, .auth-world.hud-auth[data-state="none"] .auth-step-of', 'mx-label'],
    ['.auth-forge-name, .auth-world.hud-auth[data-state="none"] .auth-step-words > b', 'mx-label'],
    /* /auth's sign-in steps stay a line of words; each step's dot is sheet 04's status dot, lit for the live and passed steps. The
       step's state is a class on its item, so the rows name the item as the holder (the fourth field): a class change there redresses it */
    ['.auth-world.hud-auth .auth-step-dot', 'mx-status-dot'],
    ['.auth-world.hud-auth .auth-step:not(.is-here, .is-done, .is-warn) .auth-step-dot', 'mx-status-dot--off', null, '.auth-step'],
    ['.auth-world.hud-auth .auth-step.is-warn .auth-step-dot', 'mx-status-dot--danger', null, '.auth-step'],
    /* sheet 04: a page's status pill over its headline (the home, a topic, the account) is the role tag; a status that is not live
       or open is the muted tag, so "Built, not live" never wears the light */
    ['.intro-portal-eyebrow', 'mx-lozenge mx-role-tag'],
    ['.topic-chip:not(.is-live, .is-open)', 'mx-role-tag--muted'],
    /* the dock's bar of figures on every topic page: the kit's stat row, one cell per figure; the status dot is lit only for an open or
       live state. The home keeps its one quiet status line, bare, as the reference draws it (AUDIT-14 fix 2: the home's sheet took the
       row's frame off and left the kit's dark line box), so no row here reaches the home's bar */
    ['.intro-status:not(.intro-world *)', 'mx-stats'],
    ['.intro-status-lead:not(.intro-world *)', 'mx-stat mx-stat--lead'],
    ['.intro-status-item:not(.intro-world *)', 'mx-stat'],
    ['.intro-status-name:not(.intro-world *)', 'mx-label'],
    ['.intro-status-value:not(.intro-world *)', 'mx-num'],
    ['.intro-status-dot:not(.intro-world *)', 'mx-status-dot'],
    ['.intro-status-dot:not(.is-lit, .intro-world *)', 'mx-status-dot--off'],
    /* the chip row at the foot of a topic page and Learn: one link chip per page, the current page's lit */
    ['.topic-jump .intro-chip', 'mx-page mx-page--rail mx-page--sm'],
    /* /learn's Topics tab (and /fxn/): the twelve topics are the kit's table in a framed well; a topic's name is the row text action, its
       status a state cell, and the whole row opens the topic (AUDIT-14 fix 1) */
    ['.learn-topics', 'mx-frame'],
    ['.learn-topics-table', 'mx-table'],
    ['.learn-topic', 'mx-table__row--action'],
    ['.learn-topic-link', 'mx-text-action mx-text-action--row'],
    ['.learn-topic-status', 'mx-table__state'],
    /* /download: the "Get the apps" tab is the small tab (its strip clear of the word); each app is a card on the thin frame; the foot bar
       of counts and links is the stat row, its two groups cells, and its three links small inset keys */
    ['.download-page .hud-tabs[role="tablist"] > [role="tab"]', 'mx-tab--sm'],
    ['.download-page .download-apps > li', 'mx-card'],
    ['.download-page .hud-right', 'mx-stats'],
    ['.download-page :is(.hud-stats, .hud-stat, .hud-actions)', 'mx-stat'],
    ['.download-page .hud-stat span', 'mx-label'],
    ['.download-page .hud-stat b', 'mx-num'],
    ['.download-page .hud-actions .hud-chip', 'mx-key mx-key--inset mx-key--sm'],
    /* /account, locked: the lock mark is a hub (the page writes the kit's lock glyph inside it) */
    ['.account-locked-mark', 'mx-hub'],
    /* sheet 01, card shells: the home's five cards, /auth's secondary actions, its result box and its wizard's choices.
       The three links under /auth's first action stay words: sheet 06's small text action, so the one key stays the view's one action */
    ['.intro-world .intro-chips .intro-chip', 'mx-card'],
    /* the home's middle row (2026-11-14) is the same card shell as the five below it: one card system on the page */
    ['.intro-world .intro-mid .intro-mid-card', 'mx-card'],
    ['.auth-card:not(.auth-cards.is-links .auth-card)', 'mx-card'],
    ['.auth-cards.is-links .auth-card', 'mx-text-action mx-text-action--sm'],
    ['.auth-fail', 'mx-card'],
    ['.auth-wopt', 'mx-card'],
    /* /auth after Connect: the words column is one card on the 3D axis (wide views only; a phone keeps the bare column) */
    ['.auth-world.hud-auth[data-state="none"] .hud-left', 'mx-card', '(min-width: 901px)'],
    /* sheet 02: a round arrow and a copy button are hubs */
    ['.intro-world .intro-chips .intro-chip-go', 'mx-hub'],
    ['.auth-copy', 'mx-hub'],
    /* sheet 05, inputs. A text control is its own field shell (the frame, the well, the lit side inserts): the site's fields are bare
       controls under a label, so no shell is built round them. A control cannot draw the shell's foot strip (no ::after on an input).
       Ark's grouped controls (a stepper, a control with a key beside it) are one shell round the group, never a shell in a shell */
    ['.ark-field__control:not(.ark-field__group *), .auth-wfield input, .auth-panel-slot input:not([type="checkbox"], [type="radio"], [type="file"])', 'mx-field'],
    ['.ark-field__group', 'mx-field'],
    ['.ark-field__group[data-group="stepper"]', 'mx-field--stepper'],
    ['.ark-field__step', 'mx-field__key'],
    ['.mesh-explorer-page :is(input:not([type="checkbox"], [type="radio"], [type="hidden"]), select), .mesh-source-search input', 'mx-field'],
    ['.account-page :is([data-ark-auth="form"] input:not([type="checkbox"], [type="radio"], [type="file"]), .account-contacts-form input, .account-secret input, [data-account-create] select)', 'mx-field'],
    ['.auth-file', 'mx-field'],
    ['.fxn-eye', 'mx-field__toggle'],
    /* sheet 07, choices. A segmented choice (themes, speeds, the stats page's pressed chips, Ark's segmented look) is the flat selector */
    ['.auth-kit-confirm > input[type="checkbox"]', 'mx-check'],
    ['.settings-choices', 'mx-selector mx-selector--flat'],
    ['.settings-choice, .hud-chip[aria-pressed], .learn-speed-chip', 'mx-selector__seg'],
    ['.ark-choice__options:is(.ark-choice[data-look="segmented"] *)', 'mx-selector mx-selector--flat'],
    ['.ark-choice__text:is(.ark-choice[data-look="segmented"] *)', 'mx-selector__seg'],
    /* sheet 09, feedback */
    ['.auth-note', 'mx-callout mx-callout--info'],
    ['.ark-field__valid', 'mx-callout mx-callout--info'],
    ['.auth-werr, [data-ark-auth="notice"]', 'mx-callout'],
    ['.auth-spin', 'mx-spinner'],
    /* sheet 08: Ark's confirm dialog's panel and the authorization panel are the popover shell (a <dialog> part hides when not [open];
       these panels are divs) */
    ['.ark-alert-dialog__panel, .admin-auth-panel', 'mx-pop'],
    /* the kit's table (no sheet draws one): Ark's table is a framed well round a .mx-table; its number columns are the table's */
    ['.ark-table', 'mx-frame'],
    ['.ark-table__table, .dx-table', 'mx-table'],
    ['.ark-table__table [data-numeric="true"]', 'mx-table__num']
  ];
  var ALL = ROWS.map(function (r) { return r[0]; }).join(', ');
  /* the holders: the ancestors whose class carries a row's state (a row's fourth field) */
  var HOLD = ROWS.filter(function (r) { return r[3]; }).map(function (r) { return r[3]; }).join(', ');
  var MEDIA = {}, DRESSED = new Set();
  function rowOn(r) {
    if (!r[2]) return true;
    if (!MEDIA[r[2]]) { MEDIA[r[2]] = window.matchMedia(r[2]); MEDIA[r[2]].addEventListener('change', redressAll); }
    return MEDIA[r[2]].matches;
  }
  /* el.__mxMap holds the classes this file added, so only those come off when no row wants them any more */
  function dress(el) {
    var want = [], i, k;
    for (i = 0; i < ROWS.length; i++) {
      if (!rowOn(ROWS[i]) || !el.matches(ROWS[i][0])) continue;
      var add = ROWS[i][1].split(' ');
      for (k = 0; k < add.length; k++) if (want.indexOf(add[k]) < 0) want.push(add[k]);
    }
    var had = el.__mxMap || [], mine = [];
    for (k = 0; k < had.length; k++) if (want.indexOf(had[k]) < 0) el.classList.remove(had[k]);
    for (k = 0; k < want.length; k++) {
      if (!el.classList.contains(want[k])) { el.classList.add(want[k]); mine.push(want[k]); }
      else if (had.indexOf(want[k]) >= 0) mine.push(want[k]);
    }
    if (mine.length) { el.__mxMap = mine; DRESSED.add(el); } else if (had.length) { el.__mxMap = null; DRESSED.delete(el); }
  }
  function apply(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.matches(ALL)) dress(root);
    var found = root.querySelectorAll(ALL);
    for (var i = 0; i < found.length; i++) dress(found[i]);
  }
  /* a state changed on root: what it dressed under root is asked again (it may come off), then root's subtree is dressed */
  function redress(root) {
    DRESSED.forEach(function (el) { if (!el.isConnected) DRESSED.delete(el); else if (root.contains(el)) dress(el); });
    apply(root);
  }
  function redressAll() { redress(document.documentElement); }
  /* a row's context can arrive after the part (a card built, then its page put in the world), so a new subtree also dresses what
     its ancestors now make match; the class attribute is watched because pages add a row's class to a node they already hold, and the
     state attributes a row names (data-state, data-flow) are watched because a row can hold only in one state */
  var watch = new MutationObserver(function (records) {
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (r.type === 'attributes') {
        if (r.target.nodeType !== 1) continue;
        if (r.attributeName !== 'class') { redress(r.target); continue; }
        if (HOLD && r.target.matches(HOLD)) { redress(r.target); continue; }
        if (r.target.__mxMap || r.target.matches(ALL)) dress(r.target);
        continue;
      }
      for (var k = 0; k < r.addedNodes.length; k++) apply(r.addedNodes[k]);
    }
  });
  watch.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-state', 'data-flow'] });
  window.ArkMechMap = { ROWS: ROWS, apply: apply };
})();
