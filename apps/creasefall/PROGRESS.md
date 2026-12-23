# Creasefall: progress

Plan: eight stages, each finished to a playable standard before the next one starts. Stages 0 and 1 are done.

| Stage | What | State |
|---|---|---|
| 0 | Project, debug overlay, test runner, this file, `tests.json` | Done |
| 1 | Test yard: movement, camera, five weapons, hit feedback | Done |
| 2 | Folding, refolding, damage, collapse | Next |
| 3 | Fire, ink and wind acting on everything | Not started |
| 4 | Island, loot, launch, closing zone, a full match with 10 simple bots | Not started |
| 5 | Real bot behaviour, then 99 of them | Not started |
| 6 | Art, animation, audio, menus, replay, cosmetics | Not started, though the yard already has its final look, menus and sound |
| 7 | Performance, balance, polish | Not started |

## What works now

- **Movement:** walk, sprint, slide, crouch, mantle, jump with 100 ms coyote time and a 120 ms buffer, and the
  paper-plane glide with a limited charge.
- **Weapons:** all five at the brief's numbers, each with its own model, recoil, spread, falloff, sound, reload and
  tracer. Five rarities.
- **Hit feedback:** markers, damage numbers, laminate breaking, direction of incoming fire, a defeat card with who,
  what, from where and what they had left, and fighters that unfold into a flat sheet.
- **Things to do in the yard:** practice figures that stand, strafe and jump, one that shoots back, a 45-second
  ring-target drill with a saved best, and a timed movement course with a saved best.
- **Interface:** title, pause, five settings pages, full remapping for keyboard, mouse and gamepad, eight lessons
  that appear when they are useful, four colour palettes, reduced motion, five volume sliders.

## Measured

Taken on this build with `npm run test:browser`. The build machine has no graphics card, so it draws in software.

| Target | Result |
|---|---|
| 60 fps at 1080p on a mid-range laptop | **Not measured.** Software drawing manages 1 to 14 fps at 640x360, which says nothing about a real card. Needs a run on a real laptop: press F3 in the game. |
| Work per frame on the processor | 0.66 ms for simulation, animation and interface together, of a 16.7 ms budget |
| One simulation tick, 8 fighters | 0.06 to 0.09 ms |
| Under 300 draw calls | 162 to 169 at 1080p, high quality |
| Triangles | 191,000 to 200,000 |
| Playable within 5 seconds of loading | 2.3 s on WebGPU and 3.2 s on WebGL 2, served from the same machine. Download is about 2 MB compressed, 1.67 MB of it the Rapier physics engine, so a slow connection adds its own time. |
| Press to action | The same frame: a new press runs a simulation tick at once |
| Title to full control | 1.3 s |
| Time to defeat a full target at ideal range, perfect aim | Stapler 1.07 s, Band Repeater 1.33 s, Compass 1.67 s, Hole Punch 2.0 s, Wax Cannon 2.7 s |

## Decisions

**Simulation**
- `src/sim` imports nothing from rendering, sound or the browser. It takes input commands and gives back events.
- A new key press runs a tick immediately and the clock pays it back afterwards. The rate stays 60 Hz and the press
  does not wait up to 16.7 ms.
- Stalls longer than 100 ms are dropped, not replayed, so a hitch never makes the game lurch forward.
- The camera is part of the simulation (`src/sim/aim.ts`). What the crosshair covers is decided in one place, so what
  you see is what you hit. A shot whose muzzle is blocked hits the blocker.
- The camera is found by two sphere sweeps that start inside the body, so it cannot end up behind a wall.
- Rapier supplies shapes, rays and sweeps. Character movement is written by hand, because a physics-driven character
  cannot answer on the next tick with the exact speeds wanted here.
- A plane press made too close to the ground is remembered and opens the plane once there is room. Before this, a
  quick double tap off a ledge did nothing.

**Controls**
- Crouch is on C, not Ctrl. Ctrl+W closes the browser tab and a page cannot stop it.
- Mouse movement is ignored until the browser confirms it holds the pointer. Otherwise the view can jump on entry.
- Aim slowdown exists for gamepads only and can be switched off. It never moves the aim.

**Balance**
- The Hole Punch needs three shots at one a second, which is exactly two seconds. That is the top of the range asked
  for, and it follows from the brief's own numbers.
- The best rarity adds 8% damage but takes 24 to 30% off recoil, spread, reload and swap time.

**Look**
- One signal colour, magenta, is used for danger and nothing else. The four palettes change it and the
  laminate colour.
- Shapes are flat-shaded, with fold lines drawn in the material, not as geometry, so they cost no draw calls.
- The sea is made of folded triangles that tilt as whole facets. Three sizes blend by distance so none shimmer.
- The display font is drawn in `src/type/glyphs.ts` and built into a font file by a script.
- When frames are slow the game lowers resolution first, then quality, then the rest of the resolution. Quality only
  rises again in menus, where a hitch does not matter.
- WebGPU allows eight vertex buffers per draw, so each particle pool packs its data into one.

**Testing**
- `Game.advance()` steps exact frames, so browser checks give the same answer on any machine.
- `tests.json` is written from real results by `scripts/record-tests.ts` and is not edited by hand.

## Fixed at the end of stage 1

The three weakest things in the 1080p screenshots:
1. The sea was a muddy brown blur. It is now blue-black folded ink.
2. Unselected weapon tabs faded into the sand. They have darker stock and an edge.
3. The hidden score slip showed along the top of the screen. It now hides fully.

Found while checking those and also fixed: the plane sat so low in view that its wings were cut off, and a quick double
tap off a ledge did not open it.

## Known limits

- Real-card frame rate is unmeasured, as above.
- Firefox and Safari have not been tried. All checks run in Chromium.
- Gamepad support is tested with a simulated pad, not a physical one.
- Nobody has listened to the sound yet. Checks confirm that all 51 sounds are generated without errors, not that they
  sound good.
- A post between the camera and the player can hide them for a moment, for example on the launch tower. The camera
  never goes inside it, but the post does not fade out yet.
- The brief's 5-second defeat replay belongs to stage 6. The defeat card is there now, the replay is not.

## Next: stage 2

Panel, slope, bridge and dome with a ghost preview, snapping and continuous placing. Refolding to cut doors, windows
and gaps. Card, foil and vellum. Support tracing and collapse, with tests for damage and collapse written alongside.
