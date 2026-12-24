# Creasefall

An original folded-paper battle royale for desktop browsers. Everything in it is made in code: models,
textures, lettering, interface, sounds and music. There are no downloaded images, models, fonts or recordings.

**Play it now:** https://creasefall.onrender.com, on a computer or on a phone held sideways.

**Where it stands:** all eight stages of the plan are finished. You can play a full match: leap from the lighthouse, glide to one
of eight landmarks, scavenge, fold cover, and outlast 99 opponents while the ink closes in. There is also a practice yard with
every weapon, fire, ink, wind, a scored target drill and two timed runs. Every defeat is shown again from the other side, and
there are 26 looks to earn, only by playing. [PROGRESS.md](PROGRESS.md) has the detail.

## Play

To run it yourself you need Node 22.18 or newer and a current browser. WebGPU is used where the browser has it, WebGL 2
everywhere else. The automatic checks run in Chromium on both. It has also been played in Firefox
and in WebKitGTK, which shares its engine with Safari.

```bash
npm install
```

```bash
npm run dev
```

Then open the address it prints and choose **Launch a match**, or **Practice yard** to try things out first. The game teaches its controls as you go.

| Action | Keyboard and mouse | Gamepad |
|---|---|---|
| Move, look | W A S D, mouse | Sticks |
| Jump, climb, open the plane in the air | Space | A / Cross |
| Sprint | Left Shift | Left stick press |
| Crouch, slide out of a sprint | C | B / Circle |
| Fire, aim | Left mouse, right mouse | RT / R2, LT / L2 |
| Reload, use, open, swap a weapon | R, E | X / Square, Y / Triangle |
| Fold a panel, slope, bridge, dome | Q, V, X, G (hold to keep folding) | D-pad left, up, right, down |
| Cut a door, window or gap, or shut it | F | View / Share |
| Change paper: card, foil, vellum | B | X / Square while folding |
| Use a gadget: fan, blotter, decoy, ribbon | Z | Right stick press |
| Swap gadgets | H | Y / Triangle when there is nothing to use |
| Swap shoulder | T | |
| Weapons | 1 to 3, wheel | LB, RB |
| Put on a sleeve, paste tears | 4, 5 | X / Square when there is nothing to reload |
| Map | M or Tab | On the pause page |
| Performance overlay | F3 | |

Every one of these can be changed under Settings, Controls.

On a touch screen the left thumb walks and the right thumb looks. Buttons for firing, aiming, jumping, crouching,
reloading, the four pieces and the fan or blotter sit under the right thumb, and a cut button appears when there is something to cut.

## Work on it

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Type check, then a production build in `dist/` |
| `npm test` | Simulation, folding, fire, ink, wind, bot, replay, looks, light, input, settings, sound and governor tests |
| `npm run test:browser` | Plays the built game in real Chromium on WebGPU, on WebGL 2 and on a phone-sized touch screen, then measures its cost. Build first. |
| `npm run check` | All of the above, and rewrites `tests.json` from the results |
| `npm run font` | Rebuilds the display font from `src/type/glyphs.ts` |

The browser checks use the globally installed `playwright` with its Chromium. Screenshots land in `e2e/out/`.

Address options: `?q=low`, `?q=medium` or `?q=high` fixes the picture quality, `?webgl` forces WebGL 2, and
`?fixed` turns off automatic resolution.

## How it is put together

| Path | What lives there |
|---|---|
| `src/sim/` | The game itself. Fixed 60 Hz, seeded, driven only by input commands. Imports nothing from rendering, sound or the browser. |
| `src/config/balance.ts` | Every balance value, typed |
| `src/replay/` | The tape of the last seconds, and the show that plays it back |
| `src/looks/` | What can be worn, and what has to be done for it |
| `src/render/` | three.js: the paper material, fighters, weapons, effects, sky, sea |
| `src/audio/` | Web Audio synthesis: effects, ambience, music |
| `src/ui/` | HUD, menus, lessons |
| `src/game/` | The loop that joins them, settings, the frame-rate governor |
| `tests/`, `e2e/` | Unit tests and the browser play-through |

The simulation reports what happened as events (`shot`, `damage`, `land`, …). Rendering, sound and interface read
those events and never write back, so the same simulation can run on a server.
