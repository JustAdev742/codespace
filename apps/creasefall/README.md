# Creasefall

An original folded-paper battle royale for desktop browsers. Everything in it is made in code: models,
textures, lettering, interface, sounds and music. There are no downloaded images, models, fonts or recordings.

**Play it now:** https://creasefall.onrender.com, on a computer or on a phone held sideways.

**Where it stands:** stages 0 to 3 of 8 are finished. What you can play today is the Proof Yard, a practice island
with the full movement set, all five weapons, folding (building, cutting openings, damage and collapse), fire that
spreads, ink that soaks, wind that turns, a fan and a blotter to work them with, a scored target drill, a timed course
and a timed climb. The main island, the match with its closing ink and the 99 bots are not in the game yet. [PROGRESS.md](PROGRESS.md) has the detail.

## Play

To run it yourself you need Node 22.18 or newer and a current browser. WebGPU is used where the browser has it, WebGL 2
everywhere else. It is tested in Chromium on both; Firefox and Safari have not been tried yet.

```bash
npm install
```

```bash
npm run dev
```

Then open the address it prints and choose **Enter the Proof Yard**. The game teaches its controls as you go.

| Action | Keyboard and mouse | Gamepad |
|---|---|---|
| Move, look | W A S D, mouse | Sticks |
| Jump, climb, open the plane in the air | Space | A / Cross |
| Sprint | Left Shift | Left stick press |
| Crouch, slide out of a sprint | C | B / Circle |
| Fire, aim | Left mouse, right mouse | RT / R2, LT / L2 |
| Reload, use | R, E | X / Square, Y / Triangle |
| Fold a panel, slope, bridge, dome | Q, V, X, G (hold to keep folding) | D-pad left, up, right, down |
| Cut a door, window or gap, or shut it | F | View / Share |
| Change paper: card, foil, vellum | B | X / Square while folding |
| Swing the fan, lay down the blotter | Z | Right stick press |
| Swap between them | H | Y / Triangle when there is nothing to use |
| Swap shoulder | T | |
| Weapons | 1 to 5, wheel | LB, RB |
| Performance overlay | F3 | |

Every one of these can be changed under Settings, Controls.

On a touch screen the left thumb walks and the right thumb looks. Buttons for firing, aiming, jumping, crouching,
reloading, the four pieces and the fan or blotter sit under the right thumb, and a cut button appears when there is something to cut.

## Work on it

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Type check, then a production build in `dist/` |
| `npm test` | Simulation, folding, fire, ink, wind, input, settings, sound and governor tests |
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
| `src/render/` | three.js: the paper material, fighters, weapons, effects, sky, sea |
| `src/audio/` | Web Audio synthesis: effects, ambience, music |
| `src/ui/` | HUD, menus, lessons |
| `src/game/` | The loop that joins them, settings, the frame-rate governor |
| `tests/`, `e2e/` | Unit tests and the browser play-through |

The simulation reports what happened as events (`shot`, `damage`, `land`, …). Rendering, sound and interface read
those events and never write back, so the same simulation can run on a server.
