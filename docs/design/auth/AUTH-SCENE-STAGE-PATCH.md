# /auth scene: the stage change needed to swap in authscene1

Layer: app (site UI). Written by "Build > Auth > arrive, mute, connect", 2026-11-12. For the coordinator; js/ark/stage.js belongs to another editor.

Why. js/pages/auth.js asks the stage for the scene by `ArkUI.stage.showPortal({ hold })`. showPortal can draw only its `PORTAL = 'portal101'` object
(js/ark/stage.js, `portalFrame`). Studio document authscene1 is a different object, so its hold names alone cannot be shown.

Change. `showPortal(opts)` takes `opts.object` (default `PORTAL`). `portalFrame(hold, object)` writes it into `f.dataset.stageObject` and into the
address (`?o=<object>&alone=1&bg=...&hold=...`). A frame made for another object counts as "not taken" when the object differs (the same test
`taken` already makes for `hold`). The CSS that matches `[data-stage-object="portal101"]` (css/world-pages.css, css/motion.css) then no longer
applies to it, which is wanted: /auth's own muting rule (css/auth.css, "MUTED") is the only filter it gets.

Then in js/pages/auth.js: `SCENE` gets `object: 'authscene1'` and three hold names (arrive, muted, connect), and `sceneHold` passes `object`.
That is the whole swap.
