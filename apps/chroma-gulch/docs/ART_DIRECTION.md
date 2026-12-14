# Chroma Gulch - Art Direction

A warm, funny, slightly exaggerated spaghetti-western storybook. Everything is built in code
(three.js geometry, vertex colours, canvas textures) - no downloaded assets. This page is what a
contributor needs to add a model that looks like it belongs.

Code: `src/client/src/render/models/` (factories; the header of `index.js` is the API and file
map), shared look in `../materials.js`. Verify every change in the model viewer at game distance
before calling it done:

```bash
node tools/model-viewer/build.mjs          # bundles the viewer into dist/viewer (not dist/client)
node tools/model-viewer/serve.mjs          # static server on :8097; open /?m=cham:tail&s=walk&move
NODE_PATH=/usr/local/lib/node_modules_global PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers \
  node tools/model-viewer/shoot.cjs --out DIR cham_views birds_lineup   # sheets (sheets.cjs; all)
... shoot.cjs --out DIR --smoke            # every factory x kind x state, NaN check, tris, build ms
... shoot.cjs --out DIR world              # the real valley (World+Terrain+Scenery) with live models
```

Sheets set the clock explicitly, so a pose is the same every run. `viewer.js` documents the URL
parameters (`m` spec, `s` state, `cam`, `play`, `time`); `catalog.js` lists every model spec
(`cham:<role>`, `bird:<kind>:<gang>`, `egg:<kind>:<gang>`, `prop:<type>:<variant>`,
`struct:building:saloon`, `struct:landmark:windmill`, `struct:cover:wagon:magpie`, `struct:camp`,
`buggy`, `horse:paint`, `plane`).

## 1. Read at game distance first

The camera sits 6-9 m behind a chameleon during stealth and ~25 m overhead in fights. Design for
those two views, then add detail.

- **Silhouette before surface.** Each character must be identifiable as a black shape from the
  3/4 view and from straight above. Squint test: blur the screenshot; you should still name the
  role/kind.
- **Top-down = hats, tails, wings.** From 25 m the hat brim, the tail and gear on the back/shoulders
  are what you see. Give each role and bird job a distinct top-down shape *and* colour.
- **Big shapes, few of them.** Heads ~1/3 of a chameleon's height; hands and feet oversized;
  props 3-5 major masses each.
- **Value contrast between neighbours.** Hat vs. head, belly vs. back, beak vs. face. Never put
  two mid-values of similar hue next to each other on a key feature.

## 2. Shape language

| Family | Shapes | Shading |
|---|---|---|
| Props, buildings, vehicles | "Carved wooden toy": chunky boxes and low-sided cylinders, bevel-free, slightly wonky (2-6 degrees of lean, uneven plank lengths), nothing ruler-perfect | Flat-shaded Lambert with vertex colours (`propMaterial`), one shared material |
| Characters and creatures | Soft beans and teardrops, tapered limbs, oversized extremities, smooth curves for tails and necks | 4-step toon ramp (`toonMaterial`/`toonRamp`) |
| Chameleon skin | Same as characters | `paintableMaterial` (camouflage) - always, for every skin vertex |

Rules of thumb: round things for the living, blocky things for the made. Curves are reserved for
tails, necks, beaks, hats and eggs, so they read as "alive" or "precious" against the blocky town.

## 3. Palette (sRGB hex)

Gameplay colours come from shared data; do not invent replacements.

**Roles** (`ROLE_DEFS`): skin / accent (bandana, hat band, role gear)

| Role | Skin | Accent | Hat | Signature |
|---|---|---|---|---|
| Tongue | `#7FC64A` | `#E8476A` | tall pinched cattleman, tan `#B07A48` | lean, big underbite jaw, pink coil in the cheek |
| Tail | `#3FA98C` | `#F2A93B` | wide straw sombrero `#D8B46A` | stocky, huge spiral tail |
| Eyes | `#C8B63C` | `#4A7FD9` | short slouch hat `#6E5A48` + brass goggles `#C9A34A` | small body, giant turret eyes |
| Scales | `#B56FD0` | `#F2E24B` | flat-crowned gambler `#2E2632` + plume | tall crest sail, paint-pot bandolier |

Belly = skin mixed 45% toward `#FFF2C0`. Dorsal stripe = skin darkened ~25%.

**Gangs** (`GANGS`): feather / accent

| Gang | Feather | Accent | Species read |
|---|---|---|---|
| Glitter Magpies | `#23262E` | `#3FB6C8` | sleek, long tail, white belly/shoulders, teal sheen, gold bling |
| Dust Vultures | `#4A3B36` | `#D94F3A` | hunched, bald pink head `#D99A88`, cream ruff `#E8DCC4` |
| Reedwater Herons | `#8FA3B8` | `#E8C23A` | tall, S-neck, stilt legs, yellow dagger beak, black plume |
| Don Gallo's Roost | `#8E2B22` | `#E9B93A` | roosters and hens, red comb `#D3312B`, green-black sickles |

**Valley ground** (`GROUND` in world.js) - the camouflage targets: sand `#D7A862`, pale sand
`#E5CB93`, red dust `#C8754A`, red rock `#A94F2E`, grass `#8BA353`, dry grass `#C6B45C`, forest
`#55703F`, needles `#7C5C3C`, marsh `#4C8177`, reed `#77984A`, salt `#EAE2CE`, road `#B48A5B`,
rock `#7E746C`.

**Made things**: wood `#9A6B40`, dark wood `#6B4630`, pale wood `#C49A62`, iron `#4A4644`,
canvas `#E2D3AA`, rust red paint `#B5412F`, cream trim `#F0DEB0`, brass `#C9A34A`, gold `#E9B93A`.

**Eggs**: shell tints by gang index - posse `#F3E9D2`, magpie `#BFDFE8`, vulture `#E9DCC6`,
heron `#CFE3BF`, rooster `#F2E2B0`; speckles are the shell darkened. Golden Egg `#F5C542`.

## 4. Material rules

- One `propMaterial()` for every static prop/building/vehicle body. Colour lives in vertex colours.
  A second mesh only for: canvas-textured signs, emissive (fire, lamp glass) or animated parts.
- Canvas maps are drawn at runtime and cached, and only these exist: sign boards and lettering
  (`signs.js`: buildings, landmarks, the plane's "DUST DEVIL"), egg speckles and the Golden Egg's
  engraving and sparkle (`eggs.js`), the campfire glow halo, the plane's prop blur disc. Without
  a `document` (node tests) signs, the halo and the sparkle are skipped; eggs and the prop disc
  fall back to plain colour.
- Characters: one skinned mesh per material. Chameleons have exactly two: **skin**
  (`paintableMaterial`, vertex-coloured) and **gear** (toon, vertex-coloured), plus a hand-held
  prop on the gear material for Eyes (slingshot) and Scales (brush) and dizzy stars only while
  dazed. Birds have one; Don Gallo adds glowing eyes and the loose feathers of his storm.
- **Gear is never painted.** Hat, bandana, belt, eyes/pupils, goggles, bandolier, eggs stay their
  own colour when a chameleon is camouflaged. Skin, belly, limbs, tail, casque and crest are painted.
- Scatter props (`buildProp`) used with instance tints (rock, bush, scrub) keep light, near-neutral
  vertex colours so the tint decides the hue.
- Geometry and bind data are cached at module level per role/kind/gang; instances only create
  bones, skeletons and (where state is per-instance) materials. The first build of a type costs
  5-45 ms (geometry), later ones well under 5 ms; `prewarmModels()` in `index.js` pays the first
  builds up front (call it behind a loading screen).
- Budgets (triangles): chameleon 4,000; bird 2,200; miniEmu 500; megaGull 3,000; boss 6,000;
  buggy 4,500; horse 2,500; plane 4,500; egg 300; building 1,800; landmark 2,500; cover 400;
  scatter prop 60-260.

## 5. Silhouette rules per character

- **Tongue**: tallest and thinnest; forward-thrust head with a jutting lower jaw; a pink spiral
  visible at the corner of the mouth. Lash pose = a straight pink line from the mouth.
- **Tail**: widest; low centre of mass; a tail coil as big as the torso, carried high behind;
  second egg sits in the coil.
- **Eyes**: shortest; the head is wider than the shoulders because of two turret eyes that never
  look the same way; goggles on the hat catch the light.
- **Scales**: tall and upright; a ridged sail of scales from crown to tail; round paint pots in
  four bright colours across the chest; a brush.
- **Birds**: species first (magpie tail, vulture hunch, heron S-neck, rooster comb), then the job
  as gear readable from above: sentry = hat, patrol = lantern + armband, sitter = bonnet + shawl,
  pecker = boxing gloves on the wings, runner = goggles + long scarf, spitter = pea bandolier +
  peashooter, vultureEye = spyglass and a big wingspan.
- **Don Gallo**: 3.6 m, chest out, towering comb, gambler hat, sash, gold chain, gold spurs.
  Always the biggest, reddest thing on screen.

**Vehicles and mounts** (all in the physics frame: +z forward, +x LEFT, origin as the physics
module defines it; seats are anchors on the seat surface at the physics seat positions, except
the buggy's two rear riders: `BUGGY.SEATS` puts them at x ±0.5, inside the crate, so they sit on
fender jump seats at x ±0.9, y 0.45, z -1.22, facing backwards).

- **Buggy**: buckboard-meets-dune-buggy in wood, red paint and iron; the straw-lined crate is
  the brightest, most open shape on it so the eggs read from behind and above. Nothing taller
  than the driver's shoulders between the driver and the crate.
- **Horses**: stocky storybook mustangs, five coats (bay, chestnut, palomino, black, paint) with
  socks and blazes; western saddle with a striped blanket, bedroll, saddlebags, lasso. Gait from
  speed (four-beat walk, trot, rocking gallop to 13 m/s), hooves IK-planted; ears and tail act.
- **Plane** ("Dust Devil"): rickety red-and-cream crop-duster biplane, ring-cowled radial,
  yellow dust hopper, spray bar, patched wings, horseshoes nailed to the fin. Three open cockpits
  (`PLANE.SEATS`) and a wicker egg basket behind them (`cargo`, strapped down when loaded). It is
  built level; the sim's 0.1 rad nose-up rest pitch puts the tail wheel on the ground, and the
  main gear telescopes so the wheels stay planted at any attitude.

**Scatter props** (`scatter.js`): chunky faceted masses with two-tone painted facets, 60-260
triangles, origin at the ground (scenery.js sinks them 0.08 m). Silhouettes must match the
colliders in `world.js` (trunk radius, height); a tree's canopy may overhang, its trunk may not.

## 6. Animation principles

- **Everything is damped.** Every state blend is a damped parameter; nothing snaps between poses.
  One-shots fade in and out and cross-fade when interrupted.
- **Feet plant.** Leg IK places stance feet on the ground moving backwards at the body's real
  speed; stride length and cadence come from speed (sneak 2.2 m/s tiptoe, walk 4.6, carry 3.6
  waddle, sprint 7.2 with a flight phase).
- **Overlap and lag.** Tails, hat brims, scarves and crests trail the body with springs; heads
  lead turns; the body leans into turns and acceleration.
- **Anticipation, action, follow-through** on every one-shot (attack, toss, emotes). Comic timing:
  hold the extreme pose a beat.
- **Chameleon eyes drift independently** at idle (separate random-ish timers per eye), converge
  on the aim direction in fights.
- **Readable states for birds.** Suspicious = neck stretched, frozen stare. Alert = wings out,
  head back, beak open. Distracted = pecking. Sleep = head tucked. Stunned = wobble + stars.
  Down = on its back, legs up.
- Secret actions (the Cuckoo's `busy` and `whistle`) must look identical to the innocent version.

## 7. Do / Don't

Do:
- Check every new model from 3/4 at 7 m and top-down at 25 m in the viewer.
- Reuse cached geometry; share materials across instances unless they carry per-instance state.
- Keep eggs visually identical regardless of origin - there is no "fake egg" look, ever.
- Give buildings finished backs and sides; nothing in the valley is a film-set facade.
- Keep cover pieces inside their `COVER` footprint (`src/shared/nests.js`) - birds' sight and
  collisions use those shapes.

Don't:
- Don't add textures beyond the canvas maps listed in section 4, or any downloaded asset.
- Don't paint gear, or leave skin unpainted.
- Don't let a model pop between states, slide its feet, or freeze when idle.
- Don't use pure black or pure white; darkest is `#15100E`, brightest `#FFF8EC`.
- Don't exceed the triangle budgets; measure with the viewer's stats.
