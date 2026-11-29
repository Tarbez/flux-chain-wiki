/* BRUSH WIPE (owner order, 2026-11-12: "once click those fade brush motion then animates to that page"). Layer: app (a site part, no business word).
   One reusable page transition: a painted brush stroke crosses the screen left to right in the page's canvas colour (about 600 ms), the caller's
   `go` runs while the stroke covers the view, then the stroke sweeps off to the right and the new page shows (about 400 ms). Total at most 1 s.
   Why one part: any link can use it (ArkBrushWipe.link(anchor) / ArkBrushWipe.run(href, go)); today only the home cards do, js/pages/intro.js.
   The stroke is an inline SVG path with a ragged brush edge, drawn here (no image file, no font). Reduced motion: a plain 150 ms fade, no stroke.
   Why `go` is the caller's: the router (js/ark/page-router.js) already knows every in-site address; the wipe never decides where a link goes. */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg', COVER_MS = 600, OFF_MS = 400, FADE_MS = 150, SETTLE_MAX_MS = 700, busy = false;
  function still() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  /* The stroke's outline in a 0..100 box (stretched to the screen): a flat left side (off screen when parked), a ragged right edge made of
     bristle tongues of uneven length, one every 4 units, so the leading edge reads as a loaded brush, not a straight wall. The run of lengths is
     fixed arithmetic (no random), so every wipe draws the same stroke. */
  function strokePath(grow) {
    var d = 'M-30 ' + (-grow) + ' L96 ' + (-grow), y;
    for (y = 0; y <= 100; y += 4) {
      var tongue = 1.5 + ((y * 7) % 11) * 0.28 + ((y * 3) % 5) * 0.2;
      /* each bristle is a rounded tongue (a quadratic through its tip), not a spike */
      d += ' Q' + (96 + tongue * 2 + grow) + ' ' + (y + 1) + ' ' + (95 + grow) + ' ' + (y + 4);
    }
    return d + ' L96 ' + (100 + grow) + ' L-30 ' + (100 + grow) + ' Z';
  }
  function build() {
    var wrap = document.createElement('div'); wrap.className = 'brush-wipe'; wrap.setAttribute('aria-hidden', 'true');
    var svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('preserveAspectRatio', 'none');
    var edge = document.createElementNS(NS, 'path'), body = document.createElementNS(NS, 'path');
    edge.setAttribute('d', strokePath(1.6)); edge.setAttribute('class', 'brush-wipe-edge');
    body.setAttribute('d', strokePath(0)); body.setAttribute('class', 'brush-wipe-body');
    svg.append(edge, body); wrap.appendChild(svg); document.body.appendChild(wrap); return wrap;
  }
  function slide(el, from, to, ms, easing) {
    return new Promise(function (done) {
      var a = el.animate([{ transform: 'translateX(' + from + '%)' }, { transform: 'translateX(' + to + '%)' }], { duration: ms, easing: easing, fill: 'forwards' });
      a.onfinish = done; a.oncancel = done;
    });
  }
  /* run(href, go): wipes, calls go() once the view is covered, waits for the address to change (or SETTLE_MAX_MS), then reveals. A second call
     while one runs only calls go(), so a double click never stacks two strokes. */
  function run(href, go) {
    if (busy || !document.body || !document.documentElement.animate) { go(); return; }
    busy = true;
    var root = document.documentElement, before = location.href;
    function finish(wrap) { if (wrap) wrap.remove(); root.classList.remove('brush-wiping'); busy = false; }
    if (still()) {
      var veil = build(); veil.classList.add('is-plain'); root.classList.add('brush-wiping');
      veil.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, fill: 'forwards' }).onfinish = function () {
        go();
        setTimeout(function () { var o = veil.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, fill: 'forwards' }); o.onfinish = function () { finish(veil); }; }, 60);
      };
      return;
    }
    var wrap = build(), svg = wrap.firstChild; root.classList.add('brush-wiping');
    slide(svg, -135, 0, COVER_MS, 'cubic-bezier(.5,0,.3,1)').then(function () {
      go();
      var t0 = performance.now();
      (function wait() {
        if (location.href !== before || performance.now() - t0 > SETTLE_MAX_MS) {
          /* two frames: the new page mounts and shows before the stroke leaves it */
          requestAnimationFrame(function () { requestAnimationFrame(function () {
            slide(svg, 0, 135, OFF_MS, 'cubic-bezier(.6,0,.4,1)').then(function () { finish(wrap); });
          }); });
        } else setTimeout(wait, 30);
      })();
    });
  }
  /* link(a): for a plain left click on an in-site <a href>, wipes then lets the link do its normal click, so the router's own rules still apply.
     A click with a modifier key, a middle button, a target or a download is left alone (a new tab is the visitor's call). */
  function link(a) {
    a.addEventListener('click', function (e) {
      if (a.dataset.wiped || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target || a.hasAttribute('download')) return;
      e.preventDefault(); e.stopPropagation();
      run(a.href, function () { a.dataset.wiped = '1'; a.click(); delete a.dataset.wiped; });
    });
  }
  window.ArkBrushWipe = { run: run, link: link };
  if (window.ArkUI) window.ArkUI.brushWipe = run;
})();
