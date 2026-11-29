# /auth illustrations, parked 2026-11-13

The owner said on 2026-11-13: "the illustration work that we do have and that is not fitting into our auth that needs to be
parked and thats it."

The new /auth is the 3D world. It shows two options. Connect plays CARDIN on the home's frame. Initiate FXN ID plays the forge
(CARDINI, then IDBLANK to IDSAVED and IDOUT, fxn-3d world/portalgen site.html), with the left forge panel and the mech kit UI.
The pieces below drew pictures that this world replaced, so /auth no longer loads or runs them. Nothing was deleted. Each file
holds the removed blocks verbatim, each headed by its source file and its line numbers as they stood before parking.

| File | Came from | What it drew |
| --- | --- | --- |
| `1-idcard-stage.auth.js` | `js/pages/auth.js`: the `idStage` div, `WIZARD_SCREEN`, `cardInfo`, `CARD_SEEN`, `emitCard` and its five calls, `cardStage.release()` | The FXN ID card stage (`js/ark/fxn-id-card/fxn-id-card-stage.js`) beside the wizard and at the welcome pose when an ID was open. It fetched `fxn-id-card.js`, `fxn-id-card.css`, `js/vendor/fxn-3d/fxn-embed.js` and `assets/fxn-id-card/card-pack.js` (about 1.6 MB; 1.77 MB with `card-settled.png` for a browser without WebGL2). |
| `1-idcard-stage.auth.css` | `css/auth.css`: every `.auth-idcard` rule | The card's box and the rules that hid it outside its states and under the forge. |
| `2-world2-host-card.auth.js` | `js/pages/auth.js`: `sendCreate3d`, `face`, `findPva`, the `ArkWorldHost.select`/`state` calls in `paint` and on mount, the `authFace(null)` in `arkDispose` | The old world's auth stage and the PVA card face on its card. That host is parked (`js/ark/world-parked.js`: `owns()` is false, no `select` or `state`), so these calls drew nothing. |
| `2-world2-host-card.auth.css` | `css/auth.css`: `.auth-pva-box` | The off-screen box the PVA card was drawn in. |
| `3-authscene7.auth.js` | `js/pages/auth.js`: the `SCENE` object (authscene7 ARRIVE/MUTED/CONNECT), the non-`FLOW.on` branches of `sceneSeen`, `sceneHold`, `scenePlay` and `sceneArrive`, and FLOW's `'gate'` mode (`look: 'authscene7'`, `data-flow-at="auth"`) | The separate auth scene object and its plate layout. `FLOW.on` was always true and `FLOW.mode` always `'mute'`, so none of it ran. |
| `3-authscene7.auth.css` | `css/auth.css`: every `[data-scene="authscene7"]` rule | The chips laid on authscene7's plates, its veil strengths, and its hidden gate line and home link. In the live file each `.auth-world:not([data-scene="authscene7"])` became `.auth-world.hud-auth`: the same element and the same specificity, so the live plates did not move. |

## What stayed, and why

- `js/ark/fxn-id-card/` stays in place. /account imports `fxn-id-card.js` and `fxn-id-view.js` (`js/pages/account.js`, "your
  FXN ID"). `fxn-id-card-stage.js` is no longer imported by any page, but it stays beside them as the shared driver.
- The forge, the plates, the veil and the mech kit mapping are unchanged.
- The file logic, the gate logic and the PIN logic are unchanged. Every text and every field are unchanged.
- `js/pages/intro.js` still reads `data-flow-at="auth"` for the way back. Only the parked gate mode wrote that value. The `mute`
  branch beside it is the live one.

## How to bring a piece back

Paste its blocks back at the places the headers name, in `js/pages/auth.js` and `css/auth.css`. Then build the shell from
`flux/defxn`: `node scripts/build-ark-vendor.cjs --pages && node scripts/build-shell.cjs && node scripts/build-shell.cjs --check`.
To bring back the authscene7 plates, also restore the `:not([data-scene="authscene7"])` selectors in place of `.hud-auth`.
