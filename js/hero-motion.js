(function () {
  'use strict';

  var scene = document.querySelector('#scene > [data-pattern="F-SCENE-RZERO_V0"]');
  if (!scene) return;

  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  var finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  var visible = true;
  var state = ArkUI.sceneState;
  var persistent = scene.querySelector('[data-ark-layer="persistent"]');
  var router = ArkUI.pageRouter;
  var pages = router.pages;
  var pointer = null;
  /* the scene's box, measured once and again only after a resize or scroll moves it: a pointermove never forces a layout read */
  var sceneRect = null;
  function sceneBox() { return sceneRect || (sceneRect = scene.getBoundingClientRect()); }
  function forgetSceneBox() { sceneRect = null; }
  window.addEventListener('resize', forgetSceneBox, { passive: true });
  window.addEventListener('scroll', forgetSceneBox, { passive: true, capture: true });
  /* the lean is written at most once per frame (js/lib/frame.js) */
  var leanNextFrame = ArkFrame.once(function () {
    if (!pointer || !enabled()) return;
    var rect = sceneBox();
    var x = Math.max(-1, Math.min(1, (pointer.x - rect.left) / rect.width * 2 - 1));
    var y = Math.max(-1, Math.min(1, (pointer.y - rect.top) / rect.height * 2 - 1));
    scene.style.setProperty('--hero-x', (x * 5).toFixed(2) + 'px');
    scene.style.setProperty('--hero-y', (y * 3).toFixed(2) + 'px');
  });

  function make(tag, className) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  /* A near-black field with faint cyan/violet/amber glows: the lattice veil. */
  var atmosphere = make('div', 'hero-atmosphere');
  atmosphere.setAttribute('aria-hidden', 'true');
  atmosphere.dataset.source = 'flux-chain-lattice';
  persistent.insertBefore(atmosphere, persistent.firstChild);

  var header = scene.querySelector('.ark-header');
  /* The MENU opens, closes, takes Escape and an outside press, and returns focus through Ark's popover
     (header.menuPop, js/resolvers/header.js); what is left here is "close it" for route clicks, a wide
     window and the plain panel a failed chunk leaves. */
  function closeNavigation(restoreFocus) {
    var pop = header && header.menuPop, button = header && header.querySelector('.nav-toggle');
    if (!pop) return;
    pop.want(false);
    if (restoreFocus && button) button.focus();
  }
  window.matchMedia('(max-width: 1000px)').addEventListener('change', function () { closeNavigation(false); });

  var wordTimer = 0;

  var toggle = make('button', 'hero-motion-toggle');
  toggle.type = 'button';
  scene.appendChild(toggle);
  scene.classList.add('hero-alive');

  var settings = make('div', 'site-settings');
  scene.appendChild(settings);
  /* The footer: the family footer (DefxnKit.renderFooter, the same one every DEFXN product
     draws), holding this site's section links, the standing credit and rights line, and the
     "Back" control, in the bottom chrome band beside the settings gear on every route.
     The section links are one per journey, to the page where that journey starts, derived from
     js/content/site-pages.js (the same table the "All pages" menu and the sitemap read). They
     replaced the scene's corner navigation and theory invitation, which were built on all 69
     routes and visible on none, yet were the only link to /experiments (docs/ux-audit/pages.md
     "Footer strip"; regression: tests/site-journeys.cjs, tests/browser/site-fixes.mjs). The
     Back control sits IN the footer row, after the credit: positioned on its own in the same
     corner it overlapped the strip's last link on a phone (2026-10-19, "MESH PI ← BACK HOME"). */
  /* 2026-11-05 cut: the strip holds the credit and the price line only. The header carries the six pages, and the
     "you" panel carries the rest, so the strip lists no page. */
  var paths = make('nav');
  paths.setAttribute('aria-label', 'Site sections');
  function money(p) {
    var n = p.minor / p.fxn / 100;
    try { return new Intl.NumberFormat('en', { style: 'currency', currency: p.currency, minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n); }
    catch (e) { return n.toFixed(2) + ' ' + p.currency; }
  }
  /* 2026-11-10 (owner, relayed by FXN Genesis; docs/design/space/CLAIMS-AUDIT-2026-11-10.md): a price is painted only from a
     node on the devnet release, and the release is read from the chain, never typed: js/ark/chain-facts.mjs readRelease
     (BUILD_INFO's network against the pinned list, the filed FOUNDING record, and PROTOCOL's own protocol against the one
     in force). Any other node, or no answer, reads "No node answered", with the reason in the title. */
  ArkUI.loadChainFacts = ArkUI.loadChainFacts || function () {
    return import(new URL((location.protocol === 'file:' ? '' : '/') + 'js/ark/chain-facts.mjs', document.baseURI).href);
  };
  function noNode(node, why) { node.dataset.priceState = 'absent'; node.textContent = 'FXN · No node answered'; node.title = why; }
  function sitePrice(node) {
    ArkUI.loadChainFacts().then(function (m) { return m.salePrice(); }).then(function (read) {
      if (read.absent) return noNode(node, read.absent);
      var got = read.value;
      var shown = !got.usd.absent ? got.usd : !got.eur.absent ? got.eur : null;
      if (!shown) return noNode(node, 'The chain gives no FXN price: ' + got.usd.absent + '.');
      node.dataset.priceState = 'live';
      node.textContent = 'FXN ' + money(shown);
      node.title = (got.eur.absent ? '' : 'Launch price ' + money(got.eur) + ' per FXN. ') +
        (shown === got.usd ? 'In USD through the DAO\u2019s price signers. ' : 'No fresh USD rate: ' + got.usd.absent + '. ') + 'Read from the FXN chain, protocol ' + read.release.protocol + ' of ' + read.release.network + '.';
    }).catch(function (error) { noNode(node, 'No node answered: ' + (error && error.message || 'no reply') + '.'); });
  }
  /* the footer's host keeps the strip's name: the aria-current sync below, the drivers and
     css/navigation.css (its place in the scene) read it */
  var foot = make('div', 'site-footer-strip');
  scene.appendChild(foot);
  var kit = window.DefxnKit;
  if (kit && typeof kit.renderFooter === 'function' && kit.HOME) {
    /* one brand (owner, 2026-11-04: DEFXN and FXN are one brand; FLX is another). P05 phase 2, ART-DIRECTOR.md change 4 */
    var credit = make('span', 'site-credit'); credit.textContent = 'Made by DEFXN';
    var rights = make('span', 'site-copyright'); rights.textContent = '© ' + new Date().getFullYear() + ' DEFXN';
    /* The coin's price, on every page (owner, 2026-10-25), as the FXN chain gives it: FXN_SALE on the selected node
       (js/ark/dense-wire-wallet.mjs fxnSalePrice). The launch price is set in euros in the chain's genesis (0.90 EUR);
       the node gives it in USD, the top currency, through the DAO's price signers. With no fresh USD rate it shows the
       euro price; with no reply it says so. An absent price is never painted as a number or as 0. */
    var price = make('span', 'site-price'); price.dataset.priceState = 'absent';
    price.title = 'The FXN price has not been read from the chain yet.';
    price.textContent = 'FXN · No price yet';
    /* lazy (owner 2026-11-11): the chain reader is about 30 modules, and the footer is not part of the first screen (the loader, then the hero,
       cover it). It is read once the first screen has settled (js/lib/frame.js ArkFrame.afterHero); until then the line says "No price yet" */
    if (window.ArkFrame && ArkFrame.afterHero) ArkFrame.afterHero(function () { sitePrice(price); }); else sitePrice(price);
    kit.renderFooter(foot, kit.HOME.id, { links: Array.prototype.slice.call(paths.childNodes), note: [credit, price, rights, toggle] });
  } else {
    /* no kit (it failed to load): the links and the Back control still reach the page */
    foot.appendChild(paths);
    foot.appendChild(toggle);
  }

  /* A scene link's query is read by ArkUI.route.linkQuery (js/ark/route.js): its
     data-route-query, else the query already in its href -- both for the href rewrite on mount
     and for the click. A doc link that names no `from` is given the page it was clicked on, so
     the reader's "Return" goes back there (docs/ux-audit/pages.md P1). */
  var sceneQuery = ArkUI.route.linkQuery;
  /* The reader returns to the page the link was CLICKED on: that is the source page, whatever
     `from` the link was built with (a resolution detail page built its doc links with its
     manifest's route, /resolutions, so "Return" left the page you were reading). A doc link
     inside the reader itself keeps the origin it already has. */
  function referenceQuery(query) {
    var params = new URLSearchParams(query || '');
    if (ArkUI.route.path() !== '/reference' || !params.get('from')) params.set('from', ArkUI.route.current());
    return params.toString();
  }
  router.onMount(function (page, name) {
    var bindings = [];
    if(ArkUI.decorateActionIcons)ArkUI.decorateActionIcons(page);
    page.querySelectorAll('[data-mesh-anchor]').forEach(function (anchor) {
      if (!scene.classList.contains('has-particle-shapes')) return;
      anchor.removeAttribute('aria-hidden');
      bindings.push(ArkUI.bindMeshDrag(anchor, state));
    });
    page.querySelectorAll('[data-scene-link]').forEach(function (link) { var query = sceneQuery(link); link.href = router.url(link.dataset.sceneLink) + (query ? '?' + query : ''); });
    var input = page.querySelector('[data-word-input]');
    if (input && state.get().words[name]) input.value = state.get().words[name];
    return function () { bindings.forEach(function (binding) { binding.dispose(); }); };
  });
  var status = make('div', 'route-load-status');
  status.hidden = true; status.setAttribute('role', 'status');
  var statusText = make('span'); status.appendChild(statusText);
  var retry = make('button'); retry.type = 'button'; retry.textContent = 'TRY AGAIN'; status.appendChild(retry);
  retry.addEventListener('click', function () { router.retry(); });
  scene.appendChild(status);
  router.onStatus(function (message, failed) { status.hidden = !message; statusText.textContent = message; retry.hidden = !failed; });
  scene.addEventListener('input', function (event) {
    if (event.target.dataset.wordInput !== undefined) {
      window.clearTimeout(wordTimer);
      var page = state.get().page, value = event.target.value;
      wordTimer = window.setTimeout(function () { if (state.get().page === page) state.setWord(value); }, 160);
    }
  });
  scene.addEventListener('click', function (event) {
    var documentLink = event.target.closest('a[href^="docs/"]');
    if (documentLink && !documentLink.dataset.referenceOriginal && ArkUI.referenceDocs.indexOf(documentLink.getAttribute('href')) >= 0) {
      event.preventDefault();
      var query = new URLSearchParams({doc:documentLink.getAttribute('href'),from:ArkUI.route.current()}).toString();
      router.navigate('reference', {query:query,source:documentLink}).then(sync);
      return;
    }
    var target = event.target.closest('[data-scene-link], [data-reset-word], [data-section-target]');
    if (!target) return; /* the legacy a[href="#work"] link opened the interactive model; /experiments is deleted (owner, 2026-10-24), so #work now resolves to not-found like any retired address */
    if (target.dataset.sceneLink) { event.preventDefault(); navigate(target.dataset.sceneLink, target); }
    else if (target.dataset.resetWord !== undefined) {
      window.clearTimeout(wordTimer);
      pages[state.get().page].querySelector('[data-word-input]').value = target.dataset.resetWord;
      state.setWord(target.dataset.resetWord);
    } else {
      var section = document.getElementById(target.dataset.sectionTarget);
      section.scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth', block: 'start' });
      section.focus({ preventScroll: true });
    }
  });

  function enabled() { return !state.get().paused && !reduced.matches && visible && !document.hidden; }

  function resetPointer() {
    leanNextFrame.cancel();
    pointer = null;
    scene.style.removeProperty('--hero-x');
    scene.style.removeProperty('--hero-y');
  }

  /* A link whose page is the target of a retired key (ArkUI.pageRedirects: the header's `stats` link opens stats/now) stands for that
     page's whole section: it is current on every route under the target's first segment (stats/now, stats/ceiling, stats/week-...).
     The section is read from the redirect target, not listed here. */
  function linkIsCurrent(linked, page) {
    if (linked === page) return true;
    /* a topic page (/fxn/<slug>) is one page, never a section: without this every topic link in the bar's menus read as current on every topic page,
       because retired keys redirect to the topics and the rule below treats them all as the "fxn/" section (2026-11-11) */
    var pageRow = typeof ArkSitePages !== 'undefined' && ArkSitePages.row ? ArkSitePages.row(page) : null;
    if (pageRow && pageRow.topic) return false;
    var targets = ArkUI.pageRedirects ? Object.keys(ArkUI.pageRedirects).map(function (old) { return ArkUI.pageRedirects[old]; }) : [];
    if (targets.indexOf(linked) < 0 || linked.indexOf('/') < 0) return false;
    return page.indexOf(linked.split('/')[0] + '/') === 0;
  }

  function sync() {
    var current = state.get();
    var isTheory = current.page.indexOf('concept/') === 0;
    scene.querySelectorAll('.ark-header a, .site-footer-strip nav a').forEach(function (link) {
      if (link.closest('.dx-switch')) return;   /* product switcher: other sites, its own current */
      if (linkIsCurrent(router.resolve(link.getAttribute('href')), current.page)) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    var paused = current.paused;
    var isEnabled = enabled();
    scene.classList.toggle('hero-still', !isEnabled);
    toggle.hidden = current.page === 'zero';
    var isArticle = current.page.indexOf('article/') === 0;
    /* the arrow is a glyph, never typed: the mono face has no "←" (2026-11-11). It is the kit's return hook, the one /auth's "Back home" chip
       carries too (AUDIT-15: the two return chips drew two arrows, a straight one here from css/navigation.css's mask, which left) */
    toggle.textContent = ArkCopy.text(isArticle ? 'NAV.BACK.NOTES' : isTheory ? 'NAV.BACK.THEORY' : 'NAV.BACK.ZERO');
    var hook = make('span', 'mx-glyph mx-glyph--undo'); hook.setAttribute('aria-hidden', 'true'); toggle.insertBefore(hook, toggle.firstChild);
    toggle.setAttribute('aria-expanded', String(current.page !== 'zero'));
    toggle.setAttribute('aria-label', current.page === 'zero' ? 'Show the experiment' : isArticle ? 'Return to the notes' : isTheory ? 'Return to the operating model' : 'Return to the zero hero');
    var meshControl=scene.querySelector('.mesh-drag-surface.mesh-drag-target');if(meshControl){var decorative=current.page!=='zero';meshControl.inert=decorative;meshControl.tabIndex=decorative?-1:0;meshControl.setAttribute('aria-hidden',String(decorative));}
    var active = pages[current.page];
    if (!active) return;
    if (!active.id) active.id = 'scene-page-' + current.page.replace(/[^a-z0-9-]/g, '-');
    toggle.setAttribute('aria-controls', active.id);
    var fallbackWord = active.querySelector('.article-word-fallback');
    if (fallbackWord) fallbackWord.textContent = state.mesh(current).text;
    document.documentElement.classList.toggle('has-learning-page', current.page === 'learnings' || isArticle);
    if (!isEnabled || !finePointer.matches || current.page==='zero') resetPointer();
    document.dispatchEvent(new CustomEvent('hero:motionchange', {
      detail: { enabled: isEnabled }
    }));
  }

  function navigate(page, source) {
    closeNavigation(header && header.contains(document.activeElement) && header.classList.contains('nav-open'));
    window.clearTimeout(wordTimer);
    var query = source && source.dataset ? sceneQuery(source) : '';
    if (page === 'reference') query = referenceQuery(query);
    return router.navigate(page, { source: source, query: query || undefined }).then(function (result) { sync(); return result; });
  }
  toggle.addEventListener('click', function () {
    var page = state.get().page;
    navigate(page.indexOf('article/') === 0 ? 'learnings' : page.indexOf('concept/') === 0 ? 'concept' : 'zero');
  });
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (header && header.menuPop && header.menuPop.isOpen()) {
      event.preventDefault(); closeNavigation(true); return;
    }
    if (state.get().page === 'zero') return;
    navigate(state.get().page.indexOf('article/') === 0 ? 'learnings' : state.get().page.indexOf('concept/') === 0 ? 'concept' : 'zero');
    toggle.focus({ preventScroll: true });
  });
  /* An old https://host/#/explore link is opened once, then its address is rewritten to the clean path. */
  function restoreRoute() {
    var resolutionSlug = ArkUI.route.path() === '/resolutions' ? new URLSearchParams(ArkUI.route.search()).get('r') : '';
    var resolutionPage = resolutionSlug && ArkUI.pageCatalog['resolutions/' + resolutionSlug] ? 'resolutions/' + resolutionSlug : '';
    var rewrite = ArkUI.route.isLegacyHash() || !!resolutionPage;
    var options = rewrite ? { history: 'replace', query: resolutionPage ? undefined : ArkUI.route.search() || undefined } : { history: 'none' };
    var first = resolutionPage || router.resolve(ArkUI.route.raw());
    /* The portal is the front door (owner, P05, 2026-11-09): a fresh load of "/" opens /intro. This used to live only in
       world2-host.mjs's navigate wrap, which the shell bundle now loads after this first navigate, so "/" showed the old home.
       A ?preview load keeps Home for the editor. */
    if (first === 'zero' && ArkUI.pageCatalog.intro && !/[?&](cms-)?preview(=|&|$)/.test(location.search)) { first = 'intro'; options = Object.assign({}, options, { history: 'replace' }); }
    return router.navigate(first, options).then(sync);
  }
  window.addEventListener('popstate', restoreRoute);
  window.addEventListener('hashchange', restoreRoute);
  /* a call-to-action with no href fires ark:enter; it used to open the interactive model (/experiments, deleted 2026-10-24) and now opens the overview */
  document.addEventListener('ark:enter', function () { navigate('about'); });
  /* this site's own header links route in place; the product switcher's links leave for the
     products' own sites, so they are left to the browser */
  scene.querySelectorAll('.ark-header a').forEach(function (link) {
    if (link.closest('.dx-switch')) return;
    link.addEventListener('click', function (event) { event.preventDefault(); navigate(router.resolve(link.getAttribute('href'))); });
  });
  /* Skip link (index.html, the first thing Tab reaches): past the header's ~10 controls to the
     page itself. It used to have no element at all, and this handler navigated to the old lab
     page (docs/ux-audit/pages-ux-a.md cross-page 7; regression: tests/browser/site-fixes.mjs). */
  var skip = document.querySelector('.skip');
  if (skip) skip.addEventListener('click', function (event) {
    var active = router.active && pages[router.active];
    if (!active) return;
    event.preventDefault();
    active.focus({ preventScroll: false });
  });
  reduced.addEventListener('change', sync);
  finePointer.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);

  scene.addEventListener('pointermove', function (event) {
    if (state.get().page==='zero' || !enabled() || !finePointer.matches || event.pointerType !== 'mouse') return;
    pointer = { x: event.clientX, y: event.clientY };
    leanNextFrame();
  }, { passive: true });
  scene.addEventListener('pointerleave', resetPointer);

  if ('IntersectionObserver' in window) {
    var observer = new window.IntersectionObserver(function (entries) {
      visible = entries[0].isIntersecting;
      sync();
    }, { threshold: 0 });
    observer.observe(scene);
  }

  state.subscribe(sync);
  restoreRoute();
})();
