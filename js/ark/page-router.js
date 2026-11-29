/* Persistent ARK shell + one live routed page. Only an outgoing page may overlap
   during its exit. Module/data promises are cached; page DOM is disposable. */
(function () {
  'use strict';

  /* Keep description, social tags, robots visibility, structured data, and explicit
     canonical overrides in step with the committed route. This is browser metadata, not
     server prerendering. A schema.org JSON-LD block is generated for the route kinds that
     need no page-content introspection to build honestly (WebSite/Article/generic WebPage);
     FAQPage and similar content-shaped types can be chosen as a schemaType override but are
     emitted as a bare typed node with no auto-extracted Q&A -- real pages have no uniform
     heading/paragraph structure to extract that from safely, so this never claims to. */
  var initialDescription;
  function jsonLdFor(entry, map, id, text, canonical, image) {
    var site = ArkSEO.site(), base = site.baseUrl || (typeof location !== 'undefined' ? location.origin : '');
    var org = { '@type': site.org, name: site.name };
    if (base) org.url = base + '/';
    var fallback = entry.seoArticle ? 'Article' : (id === 'home' ? 'WebSite' : 'WebPage');
    var typ = ArkSEO.schemaType(map, id, fallback), abstract = ArkSEO.aiSummary(map, id, text);
    var node;
    if (typ === 'WebSite') node = { '@type': 'WebSite', name: site.name, url: base ? base + '/' : undefined, description: text };
    else if (typ === 'Article') node = { '@type': 'Article', headline: document.title, description: text, abstract: abstract, author: org, publisher: org, mainEntityOfPage: canonical || undefined, image: image || undefined };
    else node = { '@type': typ, name: document.title, description: text, abstract: abstract, url: canonical || undefined };
    node['@context'] = 'https://schema.org';
    return node;
  }
  function applyRouteMetadata(entry) {
    if (typeof ArkSEO === 'undefined' || !entry) return;
    var fallback = document.querySelector('meta[name="description"]');
    if (initialDescription === undefined) initialDescription = fallback ? fallback.getAttribute('content') : '';
    var fallbackText = initialDescription;
    var text = entry.seoArticle ? ArkSEO.articleDescription(entry.seoArticle, fallbackText)
      : entry.seoId ? ArkSEO.pageDescription(entry.seoId, fallbackText) : fallbackText;
    if (!text) return;
    var tag = fallback || document.createElement('meta');
    tag.setAttribute('name', 'description'); tag.setAttribute('content', text);
    if (!fallback) document.head.appendChild(tag);
    // Remove optional route metadata when the next route has no override.
    // Never carry an image or canonical URL across a navigation boundary.
    function meta(attribute, key, value) {
      var node = document.querySelector('meta[' + attribute + '="' + key + '"]');
      if (!value) { if (node) node.remove(); return; }
      if (!node) { node = document.createElement('meta'); node.setAttribute(attribute, key); document.head.appendChild(node); }
      node.setAttribute('content', value);
    }
    var map = entry.seoArticle ? 'articles' : 'pages';
    var id = entry.seoArticle || entry.seoId;
    var image = ArkSEO.ogImage(map, id);
    var canonical = ArkSEO.canonical(map, id);
    var site = ArkSEO.site();
    if (site.lang && document.documentElement.lang !== site.lang) document.documentElement.lang = site.lang;
    meta('property', 'og:title', document.title);
    meta('property', 'og:description', text);
    meta('property', 'og:type', entry.seoArticle ? 'article' : 'website');
    meta('property', 'og:image', image);
    meta('property', 'og:url', canonical);
    meta('name', 'twitter:card', image ? 'summary_large_image' : 'summary');
    meta('name', 'twitter:title', document.title);
    meta('name', 'twitter:description', text);
    meta('name', 'twitter:image', image);
    meta('name', 'twitter:site', site.handle);
    var robotsParts = [];
    if (entry.noindex || ArkSEO.noindex(map, id)) robotsParts.push('noindex');
    if (ArkSEO.aiBlocked(map, id)) robotsParts.push('noai', 'noimageai');
    meta('name', 'robots', robotsParts.join(', '));
    var link = document.querySelector('link[rel="canonical"]');
    if (!canonical) { if (link) link.remove(); }
    else {
      if (!link) { link = document.createElement('link'); link.setAttribute('rel', 'canonical'); document.head.appendChild(link); }
      link.setAttribute('href', canonical);
    }
    var ld = document.querySelector('script[data-ark-ld="1"]');
    if (!ld) { ld = document.createElement('script'); ld.type = 'application/ld+json'; ld.setAttribute('data-ark-ld', '1'); document.head.appendChild(ld); }
    ld.textContent = JSON.stringify(jsonLdFor(entry, map, id, text, canonical, image));
  }

  ArkUI.createPageRouter = function (options) {
    var scene = options.scene, state = options.state;
    var outlet = options.outlet || scene.querySelector('[data-ark-layer="outlet"]');
    var catalog = options.catalog || ArkUI.pageCatalog;
    var load = options.load || ArkUI.loadPage;
    var mounted = Object.create(null), modules = new Map(), positions = new Map();
    var hooks = [], settleHooks = [], cleanups = new Map();
    /* After a navigation has fully landed: the page is in its final place (continuity host or
       outlet), the page it replaced is gone, and the page module has had its entrance to
       finish building. Work keyed to the page's content (js/main.js re-applies saved
       per-element edits here) needs that DOM, not the one at mount time. */
    function settle(page) {
      settleHooks.forEach(function (hook) { try { hook(mounted[page], page); } catch (error) { if (window.console) console.error('[ark] settle hook failed', error); } });
    }
    var presence = ArkUI.createPresence(mounted);
    var continuity = ArkUI.createPanelContinuity && scene.getBoundingClientRect ? ArkUI.createPanelContinuity(scene) : null;
    var stageRetention=ArkUI.createStageRetention&&scene.getBoundingClientRect?ArkUI.createStageRetention(scene):null;
    var lifecycleTiming = ArkUI.lifecycleTransition;
    var active = null, request = 0, commit = 0, requested = 'zero', requestedSettings = {};
    /* refresh({ inPlace }): the page being rebuilt stays up, untouched, until its replacement is
       mounted and shown in the same task (disposeHeld), so no frame is painted without a page. */
    var held = null;
    function disposeHeld() {
      var h = held; held = null;
      if (!h) return;
      h.cleanups.forEach(function (cleanup) { cleanup(); });
      if (typeof h.el.arkDispose === 'function') h.el.arkDispose();
      h.el.getAnimations({ subtree: true }).forEach(function (animation) { animation.cancel(); });
      h.el.remove();
    }
    /* a failed rebuild puts the page that was showing back, as it was */
    function restoreHeld() {
      var h = held; held = null;
      if (!h || active) { if (h) { held = h; disposeHeld(); } return; }
      mounted[h.page] = h.el; cleanups.set(h.page, h.cleanups); active = h.page;
    }
    var report = function () {};
    function isLifecycle(page) { return page === 'lifecycle' || page.indexOf('lifecycle/') === 0; }
    function isLifecycleStage(page) { return String(page).indexOf('lifecycle/') === 0; }
    function animateLifecycleInformation(el, immediate) {
      if (immediate || !el || !el.querySelectorAll) return Promise.resolve();
      var targets = Array.from(el.querySelectorAll('.story-lifecycle > [data-ark-block="hero"],.story-lifecycle .story-main,.story-lifecycle > [data-ark-block="pager"]'));
      var runs = targets.filter(function (item) { return typeof item.animate === 'function'; }).map(function (item) {
        return item.animate([{ transform:'translate3d(0,4px,0)' }, { transform:'translate3d(0,0,0)' }], {
          duration:180, easing:'cubic-bezier(.2,.65,.2,1)'
        });
      });
      return Promise.all(runs.map(function (run) { return run.finished.catch(function () {}); }));
    }
    /* Background in/out transition (js/content/canvas-transitions.js): a small,
       additive opacity (and, for 'fade-scale', transform) fade on the single
       persistent lattice/atmosphere/brand-mesh layer -- never a second background
       host, never touching js/lattice.js's own camera-pan logic or js/zero-webgl.js.
       This runs on every real navigation for every real visitor, so it must never be
       able to break one: a missing script, a missing persistent layer, or any other
       unusual boot order degrades silently to "no background transition," never a
       thrown error reaching navigate()'s own try/catch (which would otherwise treat
       it the same as a genuinely failed page load). */
    function fadeCanvas(phase) {
      if (!window.ArkCanvasTransitions) return;
      try {
        var persistentEl = scene && scene.querySelector && scene.querySelector('[data-ark-layer="persistent"]');
        if (persistentEl) window.ArkCanvasTransitions.apply(persistentEl, phase);
      } catch (e) {}
    }
    function url(page) { return ArkUI.route.href(catalog[page].path); }
    /* An address -> the catalog key that answers it: its path, a bare key ('#concept'), or one of
       the entry's `aliases` (old addresses kept working: /explorer, /monitor --
       declared on the entry in js/pages/catalog.js, not listed here). An
       address nothing answers resolves to 'notfound', which names it; until 2026-10-19 it
       resolved to Home, so a mistyped or retired URL silently showed the home page
       (docs/ux-audit/pages.md P8; regressions: tests/page-router.cjs,
       tests/browser/site-fixes.mjs). A catalog without 'notfound' (a test's) keeps Home. */
    function resolve(address) {
      var path = String(address == null || address === '' ? '/' : address).replace(/^#/, '').split('?')[0];
      if (path.length > 1) path = path.replace(/\/+$/, '');
      if (path === '') path = '/';
      if (Object.prototype.hasOwnProperty.call(catalog, path)) return path;
      var keys = Object.keys(catalog);
      return keys.find(function (key) { return catalog[key].path === path; })
        || keys.find(function (key) { return (catalog[key].aliases || []).indexOf(path) >= 0; })
        || (catalog.notfound ? 'notfound' : 'zero');
    }
    function writeHistory(page, mode, query) {
      if (options.writeHistory) return options.writeHistory(page, mode, query);
      if (mode === 'none') return;
      ArkUI.route.write(catalog[page].path, query || '', mode === 'replace' ? 'replace' : 'push');
    }
    function isDocumentPage(page) {
      return mounted[page] && mounted[page].classList.contains('learning-page');
    }
    function pageScroll(page) {
      return isDocumentPage(page) ? Number(window.scrollY) || 0 : mounted[page].scrollTop || 0;
    }
    function restoreScroll(page) {
      if (isDocumentPage(page)) {
        if (window.scrollTo) window.scrollTo(0,positions.get(page) || 0);
      } else {
        mounted[page].scrollTop = positions.get(page) || 0;
        if (window.scrollTo && window.scrollY) window.scrollTo(0,0);
      }
    }
    function remove(page) {
      var el = mounted[page];
      if (!el) return;
      (cleanups.get(page) || []).forEach(function (cleanup) { cleanup(); });
      cleanups.delete(page);
      if (typeof el.arkDispose === 'function') el.arkDispose();
      el.getAnimations({ subtree: true }).forEach(function (animation) { animation.cancel(); });
      el.remove(); delete mounted[page];
    }
    async function navigate(page, settings) {
      settings = Object.assign({}, settings || {});
      if (settings.query === undefined && settings.history !== 'none' && continuity) settings.query = continuity.returnQuery(page);
      if (!Object.prototype.hasOwnProperty.call(catalog, page)) throw new Error('Unknown page: ' + page);
      /* The portal is the front door (owner, P05, 2026-11-09). Every way to Home (the DEFXN mark, a "/" link, Back, Escape)
         opens the portal. Before this, only a fresh load of "/" did, so the mark opened the old Home with an empty middle.
         A ?preview load keeps Home for the editor. */
      if (page === 'zero' && Object.prototype.hasOwnProperty.call(catalog, 'intro') && !(typeof location !== 'undefined' && /[?&](cms-)?preview(=|&|$)/.test(location.search))) page = 'intro';
      /* A retired key (an entry with `redirect`, js/pages/catalog.js ArkUI.pageRedirects) never mounts: the page it names does, and
         writeHistory below puts that page's own path in the address, so the old key is not kept alive by the address. One place for
         every visitor, with or without the 3D world. */
      var moved = catalog[page].redirect;
      if (moved && moved !== page && Object.prototype.hasOwnProperty.call(catalog, moved)) {
        /* the section the retired page now is (stats/ceiling -> stats/now?s=ceiling), unless the caller named one */
        if (catalog[page].redirectQuery && !settings.query) settings.query = catalog[page].redirectQuery;
        page = moved;
      }
      /* The address is the visitor's own when the history mode is 'none' (a load, Back, Forward: js/hero-motion.js
         restoreRoute). When it is not this page's own path -- a retired path (/how-it-works), an alias (/stats), a
         trailing slash (/learn/) -- the entry is REPLACED by the page's path, so the bar never keeps an address nothing
         is at, and a copied link is the clean one. The query the address carried stays; a retired key's section query
         (above) applied only when there was none. A replace adds no entry, so Back still goes where it went. Until
         2026-11-09 the old address stayed in the bar while the new page showed (navigation audit,
         docs/design/space/SPACE.md "Navigation flow"). Only over http(s): on file: the route is the hash. Not for
         the not-found page: it answers the address it was asked for and names it, so that address stays (a refresh
         must still say "You asked for /no-such-page", not /not-found). */
      if (settings.history === 'none' && page !== 'notfound' && ArkUI.route.pathMode && typeof location !== 'undefined' && location.pathname !== catalog[page].path) {
        settings.history = 'replace';
        if (!settings.query) settings.query = ArkUI.route.search() || settings.query;
      }
      var ticket = ++request; requested = page; requestedSettings = settings;
      var run = null;
      if (page === active) {
        if(stageRetention)stageRetention.restore();
        if (page === 'reference') {
          try {
            var reader = await modules.get(page);
            await reader.prepare(page, settings);
            if (ticket !== request) return false;
            reader.update(mounted[page]); mounted[page].focus({ preventScroll:true });
          } catch (error) { if (ticket !== request) return false; report('This reference could not load. Your current source is still here.', true); return false; }
        }
        if (scene.dataset.transition === 'running') {
          if (state.lifecycleRun) await state.lifecycleRun.when('complete');
          await presence.show(page, state.get().paused || ArkUI.prefersReducedMotion());
        }
        if (ticket !== request) return false;
        Object.keys(mounted).forEach(function (key) { if (key !== active) remove(key); });
        scene.dataset.transition = 'idle';
        scene.classList.remove('is-lifecycle-transition');
        state.lifecycleRun = null;
        settle(page);
        outlet.setAttribute('aria-busy', 'false'); report('', false); writeHistory(page, settings.history, settings.query);
        return true;
      }
      report('Loading ' + catalog[page].title.replace(/ — (?:FXN|Flux Protocol)$/, '') + '…', false);
      outlet.setAttribute('aria-busy', 'true');
      try {
        // Reject a mismatched scene registry before mounting or hiding the
        // current page. A late state.navigate failure would leave no page up.
        if (state.pages && !Object.prototype.hasOwnProperty.call(state.pages, page)) {
          throw new Error('Unknown scene page: ' + page);
        }
        if (!modules.has(page)) modules.set(page, load(page, catalog[page]).catch(function (error) { modules.delete(page); throw error; }));
        var module = await modules.get(page);
        if (module.prepare) await module.prepare(page, settings);
        if (ticket !== request) return false;
        report('', false);
        if (!mounted[page]) {
          var previous = Array.from(outlet.children);
          var el;
          try { el = module.mount(outlet, page); }
          catch (error) {
            Array.from(outlet.children).forEach(function (child) { if (previous.indexOf(child) < 0) child.remove(); });
            throw error;
          }
          el.dataset.arkPage = page; el.tabIndex = -1; el.hidden = true;
          el.inert = true; el.setAttribute('aria-hidden', 'true');
          mounted[page] = el;
          if (!el.classList.contains('learning-page')) el.scrollTop = positions.get(page) || 0;
          var cleanup = hooks.map(function (hook) { return hook(el, page); }).filter(function (fn) { return typeof fn === 'function'; });
          cleanups.set(page, cleanup);
        }
        if (active && mounted[active]) positions.set(active,pageScroll(active));
        // Hand focus back to shared chrome before disabling an outgoing page.
        if (typeof document !== 'undefined' && active && mounted[active] && mounted[active].contains(document.activeElement)) {
          var control = scene.querySelector('.hero-motion-toggle');
          if (control) control.focus({ preventScroll: true });
        }
        /* inPlace (refresh): the same route rebuilt from new content, not a navigation -- no exit,
           no entrance, no background fade, no transition state */
        var inPlace = !!settings.inPlace;
        var immediate = inPlace || state.get().paused || ArkUI.prefersReducedMotion();
        if (!inPlace) { scene.dataset.transition = 'running'; fadeCanvas('out'); }
        var outgoing = active;
        var stageSwap = isLifecycleStage(outgoing) && isLifecycleStage(page);
        var panel = continuity && continuity.begin(outgoing, page, mounted, settings.source, immediate);
        var zoomTransition = !stageSwap && !panel && !immediate && outgoing && (isLifecycle(outgoing) || isLifecycle(page));
        if (state.lifecycleRun) state.lifecycleRun.cancel();
        if(stageRetention)stageRetention.hold(mounted[outgoing],mounted[page],immediate || stageSwap);
        // Outgoing content must leave under its OWN route styles. Switching the
        // ancestor's data-page first reflows home cards into the incoming layout.
        /* A PAGE MAY START ITS OWN WAY OUT AT THE PRESS (2026-11-13, one world: pages never cut). el.arkLeave(nextPage) is called once, before the
           hide, with the catalog key of the page that comes next; it may return a promise, and the hide waits for it. The home uses it on the way
           to /auth (js/pages/intro.js): its hide takes no time, so its words and cards went in one frame while the 3D had 1250 ms left to play.
           Never with motion off, and never longer than 1 s: a promise that does not settle (a paused tab) must not hold the navigation */
        if (outgoing && !immediate && !stageSwap && mounted[outgoing] && typeof mounted[outgoing].arkLeave === 'function') {
          var leaving = null;
          try { leaving = mounted[outgoing].arkLeave(page); } catch (error) { if (window.console) console.error('[ark] page leave failed', error); }
          if (leaving && typeof leaving.then === 'function') await Promise.race([Promise.resolve(leaving).catch(function () {}), new Promise(function (resolve) { setTimeout(resolve, 1000); })]);
          if (ticket !== request) return false;
        }
        if (outgoing) await presence.hide(outgoing, immediate || stageSwap, zoomTransition ? { duration: lifecycleTiming.fadeMs, quick: true } : undefined);
        if (ticket !== request) return false;
        // Discard interrupted exits as well: no third page may leak into this handoff.
        Object.keys(mounted).forEach(function (key) { if (key !== page) remove(key); });
        // The page an in-place refresh held goes in the same task as its replacement appears.
        disposeHeld();
        run = zoomTransition ? lifecycleTiming.createRun() : null;
        state.lifecycleRun = run;
        scene.classList.toggle('is-lifecycle-transition',!!zoomTransition);
        active = page; var generation = ++commit;
        scene.dataset.page = page;
        state.navigate(page);
        writeHistory(page, settings.history, settings.query);
        if (mounted[page].arkRestore) mounted[page].arkRestore();
        if (typeof document !== 'undefined') {
          document.title = catalog[page].title;
          applyRouteMetadata(catalog[page]);
          if (typeof window !== 'undefined') window.dispatchEvent(new Event('ark:route-ready'));
        }
        report('', false); outlet.setAttribute('aria-busy', 'false');
        var panelRun = panel ? panel.commit(mounted[page], immediate) : Promise.resolve();
        if(stageRetention)stageRetention.commit(mounted[page]);
        var entering;
        if (stageSwap) {
          entering = presence.show(page, true).then(function () {
            if (stageRetention) stageRetention.activate(mounted[page]);
            return animateLifecycleInformation(mounted[page], immediate);
          });
        } else if (zoomTransition) {
          // The old page has already exited under its own styles. Reveal the
          // new page as the mesh begins moving; waiting for its late overlap
          // marker leaves a conspicuous blank content interval.
          entering = presence.enter(page, false, { duration: lifecycleTiming.fadeMs, quick: true });
        } else entering = presence.show(page, immediate).then(function () {
          if (stageRetention) stageRetention.activate(mounted[page]);
        });
        // The background fade-in starts strictly after the incoming content's own
        // entrance has already been kicked off above (presence.show/enter already
        // called, synchronously starting its first animation frame even though
        // `entering` itself is still a pending promise) -- never before it, so the two
        // transitions are layered, not racing to start at the same instant.
        if (!inPlace) fadeCanvas('in');
        // Reveal sets up its first animation frame synchronously. Restore scroll
        // now, before it paints, rather than jumping after the entry completes.
        restoreScroll(page);
        if (page !== 'zero') mounted[page].focus({ preventScroll: true });
        await Promise.all([entering,panelRun,run ? run.when('complete') : Promise.resolve()]);
        if (ticket !== request || generation !== commit) return false;
        Object.keys(mounted).forEach(function (key) { if (key !== active) remove(key); });
        scene.dataset.transition = 'idle';
        scene.classList.remove('is-lifecycle-transition');
        if (state.lifecycleRun === run) state.lifecycleRun = null;
        settle(page);

        return true;
      } catch (error) {
        if (ticket !== request) return false;
        restoreHeld();
        if(stageRetention)stageRetention.restore();
        outlet.setAttribute('aria-busy', 'false');
        scene.classList.remove('is-lifecycle-transition');
        if (run && state.lifecycleRun === run) { run.cancel(); state.lifecycleRun = null; }
        if (window.console) console.error('[ark] page failed to load:', page, error);
        report(active ? 'This page could not load. Your current page is still here.' : 'This page could not load. Please try again.', true);
        return false;
      }
    }
    /* Every plain in-site link routes in place (2026-11-09, navigation audit). A link the scene's own handler took
       (js/hero-motion.js: [data-scene-link], the header's links -- it calls preventDefault) is left alone; so is a
       click with a modifier key or a middle button (a new tab is the visitor's call), a link with a target or a
       download, another origin, or an address no page answers (a real file such as /sitemap.xml, or an unknown
       path: the browser loads it and the shell shows Not found). Without this, an <a href="/fxn/id"> written by a
       block, the footer, the fallback copy or a later navbar reloaded the whole shell: a black loader, the world
       built again, the stage lost. Installed once per document; a router made for a test (no document) skips it. */
    if (typeof document !== 'undefined' && document.addEventListener && !document.arkRouteLinks) {
      document.arkRouteLinks = true;
      document.addEventListener('click', function (event) {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        var link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
        if (!link || link.target || link.hasAttribute('download') || link.getAttribute('rel') === 'external') return;
        if (!ArkUI.route.pathMode) return;
        var to;
        try { to = new URL(link.getAttribute('href'), location.href); } catch (e) { return; }
        if (to.origin !== location.origin) return;
        /* a hash on the current page scrolls: the browser's job */
        if (to.pathname === location.pathname && to.search === location.search && to.hash) return;
        var page = resolve(to.pathname);
        if (page === 'notfound' || page === 'zero' && to.pathname !== '/' && !(catalog.zero && (catalog.zero.aliases || []).indexOf(to.pathname) >= 0)) return;
        event.preventDefault();
        navigate(page, { source: link, query: to.search.replace(/^\?/, '') || undefined });
      });
    }
    return {
      pages: mounted, navigate: navigate, url: url, resolve: resolve,
      get active() { return active; },
      get panelHost() { return continuity && continuity.host; },
      onMount: function (hook) { hooks.push(hook); },
      onSettle: function (hook) { settleHooks.push(hook); },
      onStatus: function (handler) { report = handler; },
      /* Rebuild the current route from the live registries. The CMS preview uses
         this after applying unsaved manifests/articles so the iframe renders the
         exact public page module again, rather than a second visual approximation. */
      /* opts.inPlace: the same route with new content -- not a navigation. The page showing stays
         until the rebuilt one replaces it in one task, with no exit/entrance animation, no
         background fade and its scroll position kept (the editor's canvas re-renders a draft
         this way: a route-change transition there flashed the page blank on every edit;
         regression: tests/page-router-refresh-in-place.cjs). */
      refresh: function (opts) {
        var page = active || requested;
        if (opts && opts.inPlace && active && mounted[active]) {
          positions.set(active, pageScroll(active));
          disposeHeld();
          held = { page: active, el: mounted[active], cleanups: cleanups.get(active) || [] };
          delete mounted[active]; cleanups.delete(active); active = null;
          modules.delete(page);
          return navigate(page, { history: 'none', query: ArkUI.route.search ? ArkUI.route.search() : '', inPlace: true });
        }
        if (active && mounted[active]) remove(active);
        active = null;
        modules.delete(page);
        return navigate(page, { history: 'none', query: ArkUI.route.search ? ArkUI.route.search() : '' });
      },
      retry: function () { return navigate(requested, requestedSettings); }
    };
  };
})();
