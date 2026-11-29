/* THE BAR'S MENUS ARE FULL PANELS, LIKE PRODUCTS (owner, 2026-11-12: "the navbar needs a full redesign to follow the megadropdown branding";
   then "not the dropdown the mega one but the other dropdowns"; then, offered A (one launcher) or B (four words, each opening a full panel),
   "B but also do the re design of it"). Layer: app.
   Network, Developers and Resources (js/resolvers/header.js buildHeaderMenus) were bare lists of names. The first time one is about to open, its
   panel is rebuilt in the product kit's own switcher parts (assets/kit/defxn-components.css), so it reads as the same object as the Products panel:
     .dx-switch__top      the menu's own word, in the panel's mono caps
     .dx-switch__stage    one .dx-product-link row per page: the tile, the name, one line, the facts (address, status), the chevron
     .dx-switch__preview  the row pointed at or focused: the menu's word, the tile and the name, what it is, what you do, what you get back,
                          its status, and one button to the page
     .dx-switch__foot     the Products panel's own foot (the keys and the family home), copied from it when it exists, so no word is typed here
   The wrapper takes .fxn-nav-mega and the panel .dx-switch__panel, so every dress rule css/navigation.css writes for the Products panel reaches these
   three as well (one set of rules); only their place is their own (css/navigation.css "THE BAR IS ONE PANEL").
   Nothing is typed here. For a topic: the name is the link's own words (HOME.LANDING.RING.S<n>), "what it is" is the topic's row in
   js/content/topics.js (loaded here once when a page has not loaded it), "what you do", "what you get back" and the status are
   HOME.LANDING.ABILITY.S<n>.DO / .GET / .STATUS under the labels HOME.LANDING.TOPIC.LABEL.*, and the tile carries the topic's place on the ring
   (01 to 12, ArkSitePages.topics() order): no topic has a 2D mark of its own. A page that is not a topic (Learn) takes its row's note in
   js/content/site-pages.js and the family mark.
   The link elements are kept (href, aria-current, listeners: header.js still opens, closes and walks the menu with the keys); they move into the
   stage and only what is inside them is replaced. This file stands apart from header.js because header.js ships on every route under a size budget
   (tests/header-ark-parts.cjs). */
(function () {
  'use strict';
  if (typeof document === 'undefined') return;
  function words(key) { return typeof ArkCopy !== 'undefined' && ArkCopy.has(key) ? ArkCopy.text(key) : ''; }
  function node(tag, className, text) { var n = document.createElement(tag); if (className) n.className = className; if (text) n.textContent = text; return n; }
  function svg(path, className, size) { var n = node('span'); n.innerHTML = '<svg' + (className ? ' class="' + className + '"' : '') + ' viewBox="0 0 24 24" width="' + size + '" height="' + size + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + path + '"/></svg>'; return n.firstChild; }
  var GO = 'm9 6 6 6-6 6', OUT = 'M7 17 17 7M9 7h8v8';
  /* the topics' own rows (what it is); a page that is not a topic page has not loaded them: once, here */
  var topicsAsked = null;
  function withTopics(done) {
    if (typeof ArkTopics !== 'undefined') return done();
    if (!topicsAsked) { topicsAsked = []; var s = document.createElement('script'); s.src = '/js/content/topics.js'; s.async = true;
      s.onload = s.onerror = function () { var l = topicsAsked; topicsAsked = []; l.forEach(function (f) { f(); }); }; document.head.appendChild(s); }
    topicsAsked.push(done);
  }
  /* one page's facts, all read from the site's own words */
  function facts(a, topics, pages) {
    var key = a.dataset.nav, at = -1, page = null;
    for (var i = 0; i < topics.length; i++) if (topics[i].key === key) at = i;
    for (var j = 0; j < pages.length; j++) if (pages[j].key === key) page = pages[j];
    var f = { at: at, name: a.textContent.trim(), path: page ? page.path : '', href: a.getAttribute('href'), slug: at >= 0 ? topics[at].slug : '' };
    if (at >= 0) {
      var s = 'HOME.LANDING.ABILITY.S' + (at + 1);
      f.does = words(s + '.DO'); f.gets = words(s + '.GET');
      f.status = words(s + '.STATUS').split(/\.\s+/)[0].replace(/\.\s*$/, '');
    } else f.note = page && page.note || '';
    return f;
  }
  function tile(f, className) {
    var t = node('span', className); t.setAttribute('aria-hidden', 'true');
    if (f.at >= 0) t.appendChild(node('span', 'fxn-menu-place', (f.at < 9 ? '0' : '') + (f.at + 1)));
    else t.appendChild(node('i', 'dx-mark'));
    return t;
  }
  function row(a, f) {
    var text = node('span', 'dx-row__text');
    text.appendChild(node('span', 'dx-product-link__name', f.name));
    var line = f.at >= 0 ? f.does : f.note;
    if (line) text.appendChild(node('span', 'dx-product-link__line', line));
    var list = [f.path, f.status].filter(Boolean);
    if (list.length) { var x = node('span', 'dx-row__facts'); list.forEach(function (t) { x.appendChild(node('span', '', t)); }); text.appendChild(x); }
    a.replaceChildren(tile(f, 'dx-row__mark'), text, svg(GO, 'dx-row__go', 18));
    a.classList.add('dx-product-link');
  }
  function preview(box, menu, f) {
    var title = node('div', 'dx-preview__title');
    title.append(tile(f, 'dx-preview__tile'), node('span', 'dx-preview__name', f.name));
    var parts = [node('p', 'dx-preview__eyebrow', menu), title];
    var row = f.slug && typeof ArkTopics !== 'undefined' && ArkTopics.bySlug(f.slug), is = row ? row.what : f.note;
    if (is) parts.push(node('p', 'dx-preview__what', is));
    if (f.at >= 0) {
      var dl = node('dl', 'dx-facts');
      [['HOME.LANDING.TOPIC.LABEL.DO', f.does], ['HOME.LANDING.TOPIC.LABEL.GET', f.gets]].forEach(function (p) {
        if (!p[1]) return; dl.append(node('dt', '', words(p[0])), node('dd', '', p[1]));
      });
      if (dl.firstChild) parts.push(dl);
      if (f.status) parts.push(node('p', 'dx-preview__line', f.status));
    }
    var go = node('a', 'dx-cta', f.name); go.href = f.href; go.dataset.nav = f.slug ? 'fxn/' + f.slug : '';
    go.appendChild(svg(OUT, 'dx-cta__go', 18));
    var foot = node('div', 'dx-preview__foot'); foot.appendChild(go); parts.push(foot);
    box.replaceChildren.apply(box, parts);
  }
  function dress(trigger) {
    var id = trigger.getAttribute('aria-controls'), panel = id && document.getElementById(id), wrap = panel && panel.parentNode;
    if (!panel || panel.dataset.rich || typeof ArkSitePages === 'undefined') return;
    panel.dataset.rich = '1';
    var topics = ArkSitePages.topics(), pages = ArkSitePages.pages().concat(topics), menu = trigger.textContent.trim();
    var top = node('div', 'dx-switch__top'); top.appendChild(node('p', 'fxn-menu-head', menu));
    var stage = node('div', 'dx-switch__stage'), list = node('div', 'dx-lane__list'), box = node('div', 'dx-switch__preview'), shown = null;
    var links = Array.prototype.slice.call(panel.querySelectorAll('a[data-menu-item]'));
    function show(a, f) {
      if (shown) shown.removeAttribute('data-dx-previewed');
      shown = a; a.setAttribute('data-dx-previewed', '');
      preview(box, menu, f);
    }
    var first = null;
    links.forEach(function (a) {
      var f = facts(a, topics, pages); row(a, f); list.appendChild(a);
      ['pointerenter', 'focus'].forEach(function (type) { a.addEventListener(type, function () { if (shown !== a) show(a, f); }); });
      if (!first || a.getAttribute('aria-current') === 'page') first = [a, f];
    });
    stage.appendChild(list);
    var parts = [top, stage, box], kitFoot = document.querySelector('.fxn-nav-mega.dx-bar .dx-switch__foot');
    if (kitFoot) parts.push(kitFoot.cloneNode(true));
    panel.replaceChildren.apply(panel, parts);
    panel.classList.replace('fxn-nav-panel', 'dx-switch__panel');   /* the small panel's own rules leave it; the Products panel's dress takes it */
    wrap.classList.add('fxn-nav-mega');
    if (first) show(first[0], first[1]);
    withTopics(function () { if (shown) shown.dispatchEvent(new Event('fxn-menu-redraw')); });
    links.forEach(function (a) { a.addEventListener('fxn-menu-redraw', function () { shown = null; a.dispatchEvent(new Event('focus')); }); });
  }
  /* before the trigger's own handler opens the panel: the capture phase of the press, the click and the key that open it */
  /* the panel's left edge under its word, as header.js does for Products (--fxn-mega-x): css/navigation.css sizes the panel to the room right of it */
  function seen(e) {
    var t = e.target && e.target.closest && e.target.closest('.fxn-nav-trigger[aria-controls^="fxn-menu-"]');
    if (!t) return;
    dress(t);
    if (t.parentNode && t.parentNode.style) t.parentNode.style.setProperty('--fxn-menu-x', Math.round(t.getBoundingClientRect().left) + 'px');
  }
  ['pointerdown', 'click', 'keydown'].forEach(function (type) { document.addEventListener(type, seen, true); });
})();
