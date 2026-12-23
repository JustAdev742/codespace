# Creasefall: progress

Plan: eight stages, each finished to a playable standard before the next one starts. Stages 0, 1 and 2 are done.
Play the current build at https://creasefall.onrender.com.

| Stage | What | State |
|---|---|---|
| 0 | Project, debug overlay, test runner, this file, `tests.json` | Done |
| 1 | Test yard: movement, camera, five weapons, hit feedback | Done |
| 2 | Folding, refolding, damage, collapse. Also touch controls and hosting, added on request | Done |
| 3 | Fire, ink and wind acting on everything | Next |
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
- **Folding:** panel, slope, bridge and dome in card, foil and vellum. A ghost shows where the next piece goes and says
  why it cannot. A press folds on the same tick, and holding the key keeps folding as you move and turn.
- **Refolding:** aim low at a panel for a door, at eye height for a window, at the top for a gap. Slopes, bridges and
  domes have cuts of their own. Your own piece is cut at once, somebody else's takes 0.8 s.
- **Damage and collapse:** pieces crack as they wear, crumple when torn down, and everything that has lost its path to
  the ground falls, from the cut upwards.
- **Things to do in the yard:** practice figures that stand, strafe and jump, a partner that shoots back and folds
  itself a wall when hurt, a 45-second ring-target drill, a timed movement course, a timed climb to a high ring by
  folding your own way up, and a tower on one sheet to bring down. The drill, the course and the climb save your best.
- **Interface:** title, pause, five settings pages (six on touch screens), full remapping for keyboard,
  mouse and gamepad, thirteen lessons that appear when they are useful, four colour palettes, reduced motion, five volume sliders.

## Measured

Taken on this build with `npm run test:browser`. The build machine has no graphics card, so it draws in software.

| Target | Result |
|---|---|
| 60 fps at 1080p on a mid-range laptop | **Not measured.** Software drawing manages 1 to 14 fps at 640x360, which says nothing about a real card. Needs a run on a real laptop: press F3 in the game. |
| Work per frame on the processor | 0.41 to 0.49 ms for simulation, animation and interface together, of a 16.7 ms budget |
| One simulation tick, 8 fighters | 0.07 to 0.08 ms |
| Under 300 draw calls | 198 to 206 at 1080p, high quality. 210 with 334 folded pieces in view. |
| Triangles | 205,000 to 214,000, and 436,000 with 334 folded pieces in view |
| Playable within 5 seconds of loading | 2.1 s on WebGPU and 3.2 to 4.1 s on WebGL 2, served from the same machine. 4.2 s from the hosted site on WebGL 2, download included, over this machine's fast connection. Download is about 2 MB compressed, 1.67 MB of it the Rapier physics engine, so a slow connection adds its own time. |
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
- Aim slowdown exists for gamepads and touch and can be switched off. It never moves the aim.
- Four piece keys fold straight away instead of opening a building mode first. A setting brings back "show me first".
- Q was the shoulder swap and now folds a panel, because the most used piece deserves the best key. Shoulder is on T.
  A save from before this keeps every key the player had chosen, and a new action never takes one of them.
- On touch screens the weapon comes back by itself after folding. With keys and pads the sheet stays in hand. Both can
  be changed.

**Folding**
- Pieces sit on a world grid of 4 m squares and 3.2 m storeys, so two people's pieces always line up.
- Support is a search from the ground through shared edges, run only when something is added, cut or removed.
- A fresh piece starts weak and grows to full strength: card 90 to 150 in 1.6 s, foil 60 to 380 in 7 s, vellum 50 to 90
  in 1 s. Card is the best panic wall and foil the best plan.
- A piece may lift or push a body a little to make room. If it cannot, it refuses and says so.
- Folding behind a wall you already have goes to the square you stand in first, not to the far side.
- The dashed outline of a cut hides while you run and fold, where it was only in the way. The key still works.
- Sheets have no limit in the yard. The cost of 10 a piece and the limit of 500 are in place for the island.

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
- The hosted copy is a static site on Render. Its automatic deploys do not notice pushes to this branch, so each
  release is started by hand and then checked in a browser.
- `tests.json` is written from real results by `scripts/record-tests.ts` and is not edited by hand.

## Fixed at the end of stage 2

The three weakest things found by playing it and looking at the screenshots:
1. Folding a dome around yourself threw a grey sheet across the whole view for a moment. That dome is now simply there.
2. Rapid fire bleached a wall almost white, which hid the cracks that show how worn it is. The flash is much softer.
3. A post between the camera and the player hid them, a limit left over from stage 1. Slim things on the line of sight
   now turn see-through.

Also fixed: the ghost flickered red behind a piece just placed, cracks were grainy, the folding floor had no look of
its own, the piece tabs covered the health card in small windows, and a lesson could cover the defeat card.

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
- Touch controls are tested with simulated fingers on a phone-sized Chromium window, not on a physical phone.
- Gamepad support is tested with a simulated pad, not a physical one.
- Nobody has listened to the sound yet. Checks confirm that all 66 sounds are generated without errors, not that they
  sound good.
- Nothing burns yet. Which papers catch fire is set in the balance file, but the Wax Cannon only does damage until
  stage 3 adds fire.
- The brief's 5-second defeat replay belongs to stage 6. The defeat card is there now, the replay is not.

## Next: stage 3

Fire that spreads across card and dry grass, faster downwind. Ink that soaks pieces, halves their strength and stops
them burning. Wind that shifts and moves gliding, fire and smoke. Tests for fire spread written alongside.
