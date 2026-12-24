# Creasefall: progress

Plan: eight stages, each finished to a playable standard before the next one starts. Stages 0 to 4 are done.
Play the current build at https://creasefall.onrender.com.

| Stage | What | State |
|---|---|---|
| 0 | Project, debug overlay, test runner, this file, `tests.json` | Done |
| 1 | Test yard: movement, camera, five weapons, hit feedback | Done |
| 2 | Folding, refolding, damage, collapse. Also touch controls and hosting, added on request | Done |
| 3 | Fire, ink and wind acting on everything, with the fan and the blotter | Done |
| 4 | Island, loot, launch, closing zone, a full match with 10 simple bots | Done |
| 5 | Real bot behaviour, then 99 of them | Next |
| 6 | Art, animation, audio, menus, replay, cosmetics | Not started, though the look, menus and sound of what exists are meant to stay |
| 7 | Performance, balance, polish | Not started |

## What works now

- **The island:** about 1 km across, five islands joined by bridges, with eight landmarks that differ in outline, layout,
  loot and in one rule of their own: Pleat Harbor (pleated roofs throw you up), The Index (drawers to climb through a
  canyon), Origami Orchard (all of it burns), Blotter Marsh (pads that drink the ink), Lantern Row (warm air lifts planes),
  Staple Quarry (floods early), Corrugate (folding costs half) and Crane Roost (wind against the slope lifts planes, and everybody sees you).
  Between them lie smaller stops, bridges, woods and rocks.
- **A match:** one click from the title to the top of the lighthouse, a leap, a glide to wherever you look, then the last
  one folded wins. The result says who, what, from where and what they had left, or how you won, and one button starts the next.
  After a defeat the camera follows whoever is left.
- **Loot:** five rarities, refills, sheets, laminate sleeves, paste and gadgets lie about, and envelopes hold better things.
  Each landmark leans towards its own kind. Whoever goes down spills what they carried.
- **Mending:** a sleeve adds laminate and paste heals, each in its own time. Shooting stops it and uses nothing up.
- **The closing ink:** six phases towards one of eight hills. The map hatches what goes under next, at least 46 seconds
  ahead, and the ink ends up exactly on that line.
- **Map:** a printed chart, small in the corner and large on M, with the hatching, the last hill, your way to dry ground and whoever a decoy gave away.
- **Paper decoy and grapple ribbon:** the copy runs on, takes shots and tells you who fell for it. The ribbon pulls you to a ledge within 34 m.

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
- **Fire:** spreads through dry grass, card and vellum, faster downwind and uphill, and jumps between them. Foil does not
  burn. It burns itself out, leaves ash that cannot burn again, and brings down whatever stood on it. It sets fighters
  alight, a slide puts them out, and hot air over it lifts a plane.
- **Ink:** soaks paper to half its strength, climbs one storey into what stands on it, puts fires out and leaves things
  wet for a while. Wet paper and wet fighters cannot burn.
- **Wind:** holds a heading for 45 to 75 seconds, says six seconds ahead where it will turn, then swings round. It moves
  planes, fire, smoke, grass, flags and pinwheels. A wind rose on the screen shows it from where you stand.
- **Fan and blotter:** the fan shoves people, blows out near flames, drives a fire on, turns wax shots round and throws you
  up when aimed at your feet. The blotter drinks the ink in a circle around it and dries wet paper.
- **Things to do in the yard:** practice figures that stand, strafe and jump, a partner that shoots back and folds
  itself a wall when hurt, a 45-second ring-target drill, a timed movement course, a timed climb to a high ring by
  folding your own way up, a tower on one sheet to bring down,
  a straw field with a card shed to set alight, and a jetty with a tide to call in. The drill, the course and the climb save your best.
- **Interface:** title, pause, five settings pages (six on touch screens), full remapping for keyboard,
  mouse and gamepad, seventeen lessons that appear when they are useful, four colour palettes, reduced motion, five volume sliders.

## Measured

Taken on this build with `npm run test:browser`. The build machine has no graphics card, so it draws in software.

| Target | Result |
|---|---|
| 60 fps at 1080p on a mid-range laptop | **Not measured.** Software drawing manages a few frames a second, which says nothing about a real card. Needs a run on a real laptop: press F3 in the game. |
| Work per frame on the processor | 0.94 ms for simulation, animation and interface together with 363 pieces standing, and 2.1 ms with 490 squares of straw on fire, of a 16.7 ms budget |
| One simulation tick with ten bots on the island | 0.15 to 0.18 ms on average, 12 to 15 ms at worst. The worst ones are to be spread out in stage 5. |
| Under 300 draw calls | Island: 151 to 208 from the lamp, 217 in flight, 136 to 160 at the landmarks. Yard: 205 to 220. All at high quality. |
| Triangles | 419,000 to 792,000 on the island |
| Playable within 5 seconds of loading | 3.0 to 3.7 s on WebGPU and 4.0 to 4.8 s on WebGL 2, served from the same machine and drawn in software. Download is about 2 MB compressed, so a slow connection adds its own time. |
| Title to gliding within 15 seconds | 1.7 s after the click |
| The next match within 10 seconds | In the air 0.5 to 1.5 s after the click |
| Ten bots, a whole match | 5 to 9 minutes; the ink allows 10.3 |
| Press to action | The same frame: a new press runs a simulation tick at once |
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

**The match**
- The launch is a leap from the lamp, not a ride. It is over in seconds, it is the same height for everybody, and where you
  land depends on how you fly.
- The ink rises to a line that leans towards the last hill, so far land goes first even when it is high. Each phase takes a
  fixed share of the dry land, which gives every hill the same pace.
- Weapons are never swapped by themselves. Everything else is picked up by walking over it.
- Whoever goes down in the same instant shares the place and is counted once. If the last two go together, nobody wins.
- Bots use the buttons a player has: every one of their actions is an input command.
- Opponents learn of each other only through a contact list, filled by a view check against walls and by the same sounds the
  player hears.
- The land and buildings cast shadows through merged copies that are never drawn themselves. That took the view from the
  lamp from 332 draw calls to 208 without changing the picture.

**Fire, ink and wind**
- One rule set, applied to everything alike. Every flame gives heat to its neighbours each tenth of a second, multiplied by
  the wind towards them and by how much higher they lie. Something catches at 1 and cools by itself, so a gap or a
  headwind can stop a fire. Nothing about spreading is random, so it replays exactly.
- Dry ground is a grid of 2 m squares. Ash cannot burn again, so a burnt strip is a firebreak. In the yard the straw
  grows back; in a match it will not.
- Only folded pieces and dry grass burn. Trees, crates and buildings that belong to the map do not, and dry
  fields are kept clear of them so that this never looks wrong.
- Whoever lights a fire gets the credit for what it does, however far it has spread. The same goes for a shove: whoever
  fans you into the ink or off a ledge is named on the defeat card.
- The wind moves planes, flames, smoke and loose paper, but does not bend shots. Aim has to stay learnable.
- The wind runs on its own random stream, so nothing the players do changes when it turns.
- A blotter is a circle in which the ink is simply lower. Everything that asks how deep the ink is gets the same answer.
- The brief lists four utility items. Fan and blotter act on fire and ink, so they came now. The paper decoy and the
  grapple ribbon come with loot in stage 4, the decoy because it needs bots to fool.
- The sparring partner knows one thing about fire: get away from it, get up to speed and slide it out.

**Controls**
- The fan and blotter share one button (Z, right stick press, or a touch button) and one to swap (H). On a gamepad every
  button was taken, so the use button swaps them while there is nothing to use, and the shoulder swap lost its button.
  A player who had moved any of these keeps their own choice.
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
- Sheets have no limit in the yard. On the island a piece costs 10 and you can carry 500 of each paper.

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

## Fixed at the end of stage 4

The three weakest things found by playing it and looking at the screenshots:
1. The camera flew through the lighthouse on the way up. It now goes round it.
2. The map was blank the first time it was opened, and the hatching was made of blocks. It is now drawn as fine printed lines.
3. The title word was lost against the land, and lay under the menu on phones. The view, its colour and its size changed.

Also fixed: two fighters who went down in the same instant were counted twice, the view from high up went over the draw call
limit (332, now 208), WebGL 2 took 5.1 s to load (the island is now folded while the browser prepares the graphics), and one
lesson could not be completed if you were quick.

## Fixed at the end of stage 3

The three weakest things found by playing it and looking at the screenshots:
1. A thread of wind passing close to the camera drew a thick white bar across the picture. Threads now keep clear of it.
2. On a gamepad the button names ran across the icons on the tabs, a fault left over from stage 2. They are now short
   letters and arrows.
3. On a small phone the weapon card covered part of the cut button. The button moved, and a browser check now looks for
   overlapping buttons at four screen sizes.

Loading on WebGL 2 had grown to between 5 and 6 seconds with the new effects. Shaders are now built side by side there,
which brought it back to about 4.

Also fixed: smoke looked like cog wheels, the wall of ink around a blotter had pale stripes, falling into ink drew a
large upright ring, and shadows on straw were green.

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
- Nobody has listened to the sound yet. Checks confirm that all 75 sounds are generated without errors, not that they
  sound good.
- Smoke hides things from people but not yet from bots. That comes with stage 5.
- A match against ten bots is over in 5 to 9 minutes, because ten are not many. The ink itself allows 10.3 minutes. This is to be judged with 99.
- The brief's 5-second defeat replay belongs to stage 6. The defeat card is there now, the replay is not.

## Next: stage 5

Bots that scout, flank, build, panic, retreat and make mistakes, that use fire and wind on purpose, and 99 of them, with a
cheaper simulation far away. Tests for perception, reaction time and aim error written alongside.
