# Controls

The game is played with a keyboard and mouse, a gamepad or a touch screen. It follows whichever
was used last: prompts show that device's keys or buttons, and the on-screen controls appear for a
finger and go away for a key or a controller.

## Keyboard, mouse and gamepad

| | Keyboard and mouse | Gamepad (standard mapping) |
|---|---|---|
| Move / look | W A S D / mouse | Left stick / right stick |
| Sprint / walk | Left Shift / Left Alt | A / light stick push |
| Jump / crouch | Space / Left Ctrl or C | X / left stick click |
| Aim / fire | Right mouse / left mouse | LT / RT |
| Reload / punch | R / Q | B |
| Switch weapon / holster | Mouse wheel or 1, 2 / X | LB, RB |
| Get in or out of a car | F | Y |
| Drive | W S A D, Space handbrake | RT, LT, left stick, A handbrake |
| Horn / headlights / siren | H / L / G | Left stick click / D-pad down |
| Look behind (driving) | C | Right stick click |
| Map / pause | M / Esc | Back / Start |
| Performance overlay | F3 | |

Jobs: walk into a yellow glowing cylinder on the street to take one (a car must roll to a stop in
it); follow the yellow GPS line on the minimap to each stop. See [missions](MISSIONS.md).

Keys can be rebound under Pause → Controls. Where the page cannot capture the mouse (an embedded
demo), hold a mouse button on the game to look around.

## Touch screen

| | |
|---|---|
| Move | Left thumb, anywhere in the lower left: a stick appears under it. Push past the dashed ring to run. |
| Look | Drag anywhere else. A finger dragged from the fire or aim button turns the view too, so one thumb can aim and shoot. |
| Fire / aim | The large button under the right thumb fires or punches (hold). Aim is a toggle: tap on, tap off. |
| Jump / crouch / reload | Their own buttons around the fire button (hold). |
| Weapons | The weapon button: tap for the next one, swipe sideways for the previous or next, hold to put it away. |
| Get in or out of a car | The door button, above the fire button. |
| Drive | Left thumb steers (sideways on the stick). Right thumb: accelerate, brake or reverse, handbrake, horn, headlights, look behind. |
| Map / pause | Top right. On the map: tap sets a waypoint, drag pans, pinch zooms; buttons zoom, centre on you and clear the waypoint. |

Several fingers work at once: move, look and fire together. Prompts ("Press … to get in") show the
on-screen button's icon in place of a key.

**Sideways.** The game plays on the long edge of the screen. A phone held upright is asked to
turn (play pauses meanwhile); turned, the page rotates with it and the game fills the screen.
A phone whose screen will not rotate (rotation lock on, or an app that never rotates its pages)
can choose "Play this way" with the top of the game to the left or to the right, and the game is
turned a quarter turn inside the upright page; "Play upright" keeps it upright. A tablet plays
upright. The choice is under Settings → Touch → Phone held upright (auto, top left, top right,
upright); the page rotating by itself resets it to auto.

**Back.** A swipe from the left edge of an iPhone's screen, or a back button, opens the pause
menu during play instead of leaving the game; back again from the pause menu leaves.

**Settings → Touch**: look sensitivity, on-screen controls (auto, on, off), phone held upright.
Pause → Full Screen fills the display where the browser allows it (not on an iPhone).

A phone starts on the `medium` quality preset (capped to a phone's memory: docs/PERFORMANCE.md);
lower it under Settings → Graphics if the game runs slowly. If the game closed unexpectedly, the
next start is lighter (low quality, one parked car, fewer cars on the road) and the title screen
says so; the loading and title screens show the build's label.

`?touch=1` shows the on-screen controls on any device, for trying them with a mouse.

## How it is built

- Gameplay reads actions and axes from `core/input.ts`, never a device. The on-screen controls are
  a third device that feeds the same actions (`setVirtual`, `setVirtualStick`, `addLook`), so no
  gameplay code knows about touch.
- `ui/touch/controller.ts` turns fingers into input (tested without a browser in
  `controller.test.ts`), `ui/touch/stick.ts` holds the stick's arithmetic, `ui/touch/buttons.ts`
  lists the buttons as data, and `ui/touch/TouchControls.tsx` only draws them.
- The whole game lives in the `#stage` element. Sideways turns the stage with CSS; styles measure
  against the stage (`cqw`, `cqh`, `@container stage`) and pointer code reads positions through
  `localPoint()` and `stageDelta()` (`core/device.ts`). See
  [conventions](CONVENTIONS.md#user-interface).
- `tests/e2e/touch.spec.ts` plays the game with real touch events on an emulated phone, on its
  long edge and upright.

## Known limits

- No aim assist yet: aiming with a thumb is harder than with a mouse.
- Tested on emulated phones in Chromium only, not on a physical phone or tablet, and not in
  Safari.
- An app's own edge gestures (swipe back) can take a finger that starts at the very edge of the
  screen; the game cannot prevent that from inside the page.
