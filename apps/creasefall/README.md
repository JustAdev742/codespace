# Creasefall

An original folded-paper battle royale for desktop browsers. Everything in it is made in code: models,
textures, lettering, interface, sounds and music. There are no downloaded images, models, fonts or recordings.

**Where it stands:** stages 0 and 1 of 8 are finished. What you can play today is the Proof Yard, a practice
island with the full movement set, all five weapons, a scored target drill and a timed course. Building, fire,
rising ink, the island and the 99 bots are not in the game yet. [PROGRESS.md](PROGRESS.md) has the detail.

## Play

Needs Node 22.18 or newer and a current desktop browser. WebGPU is used where the browser has it, WebGL 2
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
| Swap shoulder | Q | Right stick press |
| Weapons | 1 to 5, wheel | LB, RB |
| Performance overlay | F3 | |

Every one of these can be changed under Settings, Controls.

## Work on it

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Type check, then a production build in `dist/` |
| `npm test` | Simulation, input, settings and governor tests |
| `npm run test:browser` | Plays the built game in real Chromium on WebGPU and on WebGL 2, then measures its cost. Build first. |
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
