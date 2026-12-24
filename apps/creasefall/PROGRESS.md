# Creasefall: progress

Plan: eight stages, each finished to a playable standard before the next one starts. All eight are done.
Play the current build at https://creasefall.onrender.com.

| Stage | What | State |
|---|---|---|
| 0 | Project, debug overlay, test runner, this file, `tests.json` | Done |
| 1 | Test yard: movement, camera, five weapons, hit feedback | Done |
| 2 | Folding, refolding, damage, collapse. Also touch controls and hosting, added on request | Done |
| 3 | Fire, ink and wind acting on everything, with the fan and the blotter | Done |
| 4 | Island, loot, launch, closing zone, a full match with 10 simple bots | Done |
| 5 | Real bot behaviour, then 99 of them | Done |
| 6 | Art, animation, audio, menus, replay, cosmetics | Done |
| 7 | Performance, balance, polish | Done |

## What works now

- **The island:** about 1 km across, five islands joined by bridges, with eight landmarks that differ in outline, layout,
  loot and in one rule of their own: Pleat Harbor (pleated roofs throw you up), The Index (drawers to climb through a
  canyon), Origami Orchard (all of it burns), Blotter Marsh (pads that drink the ink), Lantern Row (warm air lifts planes),
  Staple Quarry (floods early), Corrugate (folding costs half) and Crane Roost (wind against the slope lifts planes, and everybody sees you).
  Between them lie smaller stops, bridges, woods and rocks.
- **A match:** one click from the title to the top of the lighthouse, a leap, a glide to wherever you look, then the last
  one folded wins. The result says who, what, from where and what they had left, or how you won, and one button starts the next.
  After a defeat the camera follows whoever is left.
- **The replay:** every defeat is shown again, five seconds up to the last blow, which is slowed down. It looks over the shoulder
  of whoever did it, or from behind you at a press. A ruler underneath marks every hit. Any time you can skip it, watch it again from
  the result, or switch it off. The last defeat of a match you won can be watched too.
- **The end of a match:** the winner turns to the camera and cheers in a fall of folded flowers, and then the result comes up.
- **Looks:** 31 papers, prints, crests, planes and trails. Five are there from the start and 26 have a goal that is written on
  them with how far along you are. Nothing is for sale or drawn by lot, and none of them changes anything but looks. They are
  tried on a turning figure, and the result says what a match has earned.
- **Evening:** a match starts in the afternoon and ends at dusk. The sun sinks only while the ink rises, so any shadow tells how late it is.
- **Sound:** music in two halves, day and dusk, that gains voices and speed as the ink closes, with short pieces for winning,
  losing and the last two. Every landmark has small sounds of its own.
- **Ninety-nine opponents:** they see and hear only what a player in their place could, and need 250 to 600 ms to react. They
  scout, take cover, come round the side, fold walls and slopes, cut doors, mend, run out of rounds, lose their nerve, make
  mistakes, burn people out from behind card and get off low ground before the ink comes. Four temperaments want different
  things: hunters go looking, builders fold, scavengers collect, survivors keep away. Difficulty changes how well they see,
  aim, react and decide, never health or damage. Gentle, Even and Sharp are far enough apart that a new player and a good one both get a match.
- **News that matters:** defeats nearby, your own, and all of them once twelve are left. A note says when 50, 25, 10 and 5 stand.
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
| Work per frame on the processor | 0.96 ms for simulation, animation and interface together with 363 pieces standing, and 2.3 ms with 490 squares of straw on fire, of a 16.7 ms budget |
| One simulation tick with 99 bots | 1.0 to 1.3 ms on average over the first 400 s, 99 of 100 under 3.8 ms. In three whole matches (about 122,000 ticks) three took over 12 ms, the longest 17. Garbage per tick went from 910 KB to 305 KB. |
| Under 300 draw calls | Island: 154 to 207 from the lamp, 211 in flight, 136 to 164 at the landmarks. Yard: 206 to 221. All at high quality. The whole field of 99 in one view adds bodies, not calls. |
| Triangles | 417,000 to 949,000 on the island |
| Playable within 5 seconds of loading | 2.6 to 3.5 s on WebGPU and 3.7 to 5.0 s on WebGL 2 at the quality a new player gets, served from the same machine and drawn in software. From the live site, download of about 2 MB included, one run each took 3.8 s on WebGPU and 5.4 s on WebGL 2, so WebGL 2 can miss the target there. |
| Title to gliding within 15 seconds | 1.7 s after the click |
| The next match within 10 seconds | In the air 0.4 to 1.3 s after the click |
| A whole match lasts 10 to 12 minutes | 25 of 27 matches with 99 bots, over all eight hills and three difficulties, took 10.3 to 12.0 minutes. One on Sharp ended at 9.8, and one ran two seconds over 12. |
| How a match goes | Of 100, about 80 stand after one minute, 51 after two, 29 after three, 12 after five and 5 after nine. 0 to 6 are lost to the ink, 0 to 3 to a fall. |
| Weapons among the bots | Defeats per share of the time held: Stapler 1.14, Band Repeater 1.07, Compass 0.96 (it was 0.31 to 0.42 before the scope was fixed), Hole Punch 0.90, Wax Cannon 0.46, which is there to burn and shove |
| How hard it is | Duels won by a stand-in with 100 health and 50 laminate against Gentle, Even and Sharp: a new player who hits with 15 % of shots 77, 45 and 31 %, an average one (30 %) 98, 90 and 55 %, a good one (50 %) 98, 93 and 93 % |
| Something to do | The first opponent comes into sight 14 to 22 s after the start, wherever you land |
| Memory over five matches in a row | 246.6 to 248.0 MB of heap, with the same number of shapes and textures: nothing leaks |
| Press to action | The same frame: a new press runs a simulation tick at once |
| Loudness of the music | Measured from the rendered sound, before the volume sliders. The full score at dusk peaks at 1.3, down from 2.2 before it was turned down as voices join. A shot peaks at 0.9 before its own level. |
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

**Opponents**
- A bot has a mind and a pair of thumbs. The mind knows only its contacts: who it saw, heard or was hit by, where, and how long
  ago. The thumbs make the same input commands a player makes, with a turning speed and an aim error.
- Seeing takes a clear line, a field of view and time. Being far, crouched, still, or behind vellum or smoke takes longer. What was
  half noticed is kept between looks.
- Aim error grows with distance, with how fast either of the two moves, and with stress. It shrinks the longer a target is watched.
- Nerve is one number. Hits, near misses, numbers and fire lower it. When it breaks, the temperament decides what happens:
  run, fold a box, freeze, or shoot wildly.
- Whether to fight is a guess at the odds from what the bot has and what it saw, and it is sometimes wrong.
- Far from the player (150 m, back at 135) bots think less often and walk without the physics engine, at the same speed and on the
  same ground. Nothing else about them changes, and the switch happens where nobody can tell.
- Finding the way uses two maps: 8 m squares for the whole island and 1 m squares close by. At most one long search runs in a tick.
- The title screen plays a match of 24, because it is only a backdrop.
- Everybody has a thin cut-paper edge that grows with distance, and clothes that nothing on the island is dyed in. Before this,
  people at 60 m could not be told from straw.
- Far sounds share twelve voices. A battle across the island is a murmur and never takes the place of the steps behind you.

**Replay, looks and light**
- The replay is a tape, not a second run of the match. After every tick the last seconds of everything visible are written down.
  It is ready at once, and it only reads the simulation, so a match plays the same with it or without.
- A replay is shown by the same fighters, weapons, effects and sounds as the match. It cannot show something that did not happen.
- Goals for looks lean on different ways to play: folding, gliding, finding places and the yard count as much as unfolding others.
- What is in the album stays there, even if a goal should change later.
- Bots wear outfits of their own, so nobody mistakes one for the player.
- The light has no clock. It follows the ink, and even the last hour keeps enough light from above to see everybody by.
- Music gets fuller as the ink closes, not louder. Each voice is turned down as others join, so that steps can still be heard.
- A weapon that is not in use lies across the chest, where its shape can be seen from behind. It is level again on the frame it
  fires, and the shot leaves from there.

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
- Matches in the browser checks are real ones with a new seed each time. Until the check about a defeat, nobody may shoot the player, who stands in the open while other
  things are looked at.
- `tests.json` is written from real results by `scripts/record-tests.ts` and is not edited by hand.

**Performance and balance (stage 7)**
- `Math.hypot` is slow and leaves garbage in the engine browsers use, so everything goes through `hypot` in `src/core/math.ts`.
- A bot's long way across the island is searched in pieces of 900 squares a tick, one bot at a time. The answer is the same as before, it only comes a few ticks later.
- On WebGL 2 the first frame is drawn once without asking for the result of any shader, so that all of them are built side by side. The engine's own
  way covers neither shadows nor what is laid over the picture. This leans on one inner method of three.js 0.188 (`_completeCompile`). Without it the game loads as before, only slower.
- The picture governor compares before and after. If a plainer picture brings no speed, because the screen or the browser caps the rate or the
  processor is the slow part, it puts the good picture back and accepts that pace.
- A bot under fire only retreats to a place its attacker cannot see. One that is cornered, or has just run, turns and fights.
- How bold bots are depends on how many are left for the time. A crowd that thins too fast grows careful, one that lingers goes looking. This is what keeps
  matches of every kind near the same length, without touching health, damage or aim.
- Difficulty is judged with a stand-in for a person, who turns, reacts and misses at set rates, in duels against every kind of bot at 12, 20 and 32 m.
- The early flood phases are longer than before (128 and 82 s) and the last ones shorter (50 and 46 s): time to scavenge first, pressure at the end.
- A lesson card in a match makes room after 40 seconds if nobody does what it says, and comes back in the next match.
- What an opponent had left is written down at the moment of the defeat, not read when the sheet opens.

## Fixed at the end of stage 7

The three weakest things found by playing it and looking at the screenshots:
1. Burnt land was a flat black hole that swallowed fighters. It is now charred paper: every fold keeps a tone of its own and pale ash lies on it in drifts.
2. In a small window the marks covered much of the picture, and the text of the result ran under its buttons. The marks are now smaller there, and the
   sheet has two columns with its buttons always in view.
3. The card about the map stayed up for a whole match if you never opened it. It now gives up after 40 seconds.

A bug that mattered more than any of them came out of the numbers: bots aimed the Compass as if they were still looking over the shoulder, and so hit
with 8 shots in 100 at any distance, and never at 25 m. They now aim through the scope as you do. A test holds it in place and fails on the old code.

Also fixed: the result could say that somebody "had left 0 health, 0 laminate", when they had gone down first, and the governor could leave the picture
plain for good on a 50 Hz screen.

Two of the browser suite's own measurements were wrong and have changed. The one that counts draw calls from the air had drawn two pictures in one browser frame,
and the engine leaves out the scene in the second, so it once reported a single call. It now waits for a new frame and refuses impossible counts. And the player of the
WebGL 2 run was once defeated by a bot in the middle of checks that have nothing to do with it, which took five of them down.

## Fixed at the end of stage 6

The three weakest things found by playing it and looking at the screenshots:
1. The player's own weapon could not be seen. The body hid all five, so they looked alike from behind.
2. The great lanterns, which give Lantern Row its name, were smooth pink blobs up close. They are now pleated, printed and hooped.
3. White planks hung under planes a few metres away. The cut-paper edge was decided corner by corner and tore figures apart; it is
   now decided for each figure as a whole. This one had been there since stage 5.

Also fixed: the new music was more than twice as loud as a shot, the result sheet ran off small phones, the looks page showed the plane instead of
the figure when opened from a result, the first lesson could cover the name of a landmark, and a browser that reported the release
of the mouse late could pause the match after a skipped replay.

Two browser checks were wrong and have changed. The one for the 60 Hz clock had been passing on WebGL 2 without a single frame,
because the test itself had stopped the clock. It now needs at least three real frames, and gets them. The one that turns away from the
whole field counted decoys and the fallen as if they were part of the crowd, and so failed by luck. It now puts them aside and allows
nobody but the player to be drawn.

## Fixed at the end of stage 5

The three weakest things found by playing it and looking at the screenshots:
1. People blended into the land. They now have a paper edge and dyed clothes.
2. Bots got stuck: in cracks, behind stairs, in boxes of their own paper, and in the middle of the sea. The causes are below.
3. The sound of 99 people was a pile. Every shot on the island took a full voice, and shots were let past the limit.

What the new tests and long runs brought to light:
- Strangers that a bot had half noticed were forgotten at the next look, so it almost never spotted anybody by eye.
- Searches for a way across the island gave up too early, and the bot then set off in a straight line through the sea. 16 of the 56
  ways between landmarks were lost like this. The search is now finished every time, with a fifteenth of the work, which also removed
  nearly all slow ticks.
- One bridge from stage 4 led nowhere. It was moved.
- Far bots could walk partly into walls, because only the middle of the body was checked.
- Under a low ceiling, jumping at a steep edge pushed the head into the ceiling. This one affected players as well.
- Bots who panicked in the ink folded a box around themselves and drowned in it.

Also fixed: on phones the warnings covered the news and pickup notes covered the prompt, and somebody caught trembling in a crack
could stay there for minutes.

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
- The automatic checks run in Chromium. The game was also played by hand in Firefox 162 on WebGL 2, where it loads, plays and takes the mouse, and in
  WebKitGTK 2.52, which shares its engine with Safari, where sound ran as well. Neither was timed on a graphics card, and Safari itself has not been tried.
  Firefox here had no sound device, so its sound is unchecked.
- Touch controls are tested with simulated fingers on a phone-sized Chromium window, not on a physical phone.
- Gamepad support is tested with a simulated pad, not a physical one.
- Nobody has listened to the sound yet. Checks confirm that all 95 sounds are generated without errors and how loud the
  music is, not that any of it sounds good.
- Two of 27 matches fell outside 10 to 12 minutes: one at 9.8, on Sharp, and one two seconds over 12.
- The matches measured are bots among themselves, and difficulty was tuned with a stand-in. No person has judged it yet.
- Looks and records are kept in the browser. Clearing its data, or another browser, starts them afresh.

## Next

All stages of the plan are finished. What would help most is what this machine cannot give: a frame rate from a real graphics card (F3 in the game), a match on
a real phone and with a real gamepad, somebody's ears, and whether the opponents feel fair.
