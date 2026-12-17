# Round 2, world look, stage 1: sky, time of day and light

Branch `r2/world-s1`. Design and measurements: `docs/RENDERING.md` (Atmosphere).

## Done

- **Clock** (`src/client/render/sky/clock.ts`): 24 game hours in 48 minutes on `engine.simTime`,
  day counter, speed, `time=` and `timeSpeed=` start options, `getState()` / `setState()` on the
  system. `GameClockToken` and `EnvironmentToken` are provided completely (weather is `clear`,
  wetness / rain / visibility / wind are constants until the weather stage).
- **Sun, moon, stars** (`sky/ephemeris.ts`): latitude 24° N, declination +12° (noon 78°),
  sunrise 06:15, sunset 19:15; moon phase and rise time move with the day counter.
- **Sky model** (`sky/atmosphere.ts`, `sky/skyModel.ts`): physical atmosphere baked into a
  64 × 32 × 3 lookup table, keyframes time-sliced and blended; sun / moon / fill light, fog air,
  exposure all from the same model.
- **Rendering** (`src/client/render/atmosphere/`): sky dome (sun disc, moon with phase, stars,
  Milky Way, city glow, two cloud layers with three variants by quality), fog patched into
  Three's shader chunks for every material, a 64-pixel prefiltered environment cube, one
  shadow-casting key light with texel snapping plus a hemisphere fill, eye adaptation, AgX tone
  curve with a look as `CustomToneMapping`.
- **World integration**: `tempLighting.ts` is deleted; `registerWorld` calls
  `registerAtmosphere`; the water reads the atmosphere (reflection, fog, underwater); windows
  and signs follow the clock (`world/cityLights.ts`, `materials/facadeNight.ts`, per-window
  switch-on time and bedtime in the facade shader, block-averaged for far facades); buildings
  and terrain cast shadows at every level of detail.
- **Night look (second pass, after the far city merge)**: the city's light at street level
  (`SkyTuning.streetLight`, `islaStreetLight` in `atmosphere/fog.ts`, added to the indirect
  diffuse light of every lit material): warm street floors and lower storeys, upper floors dark
  around their lit windows, from the air a lit carpet with dark towers. Much lower uniform city
  fill, dimmer moon, saturated window lamps (`fLampColor`). By day: bounce fill 26 % → 12 % so
  shade is cool and deep; tone look power 1.25, saturation 1.35. A clock jump restarts an
  environment refresh that was under way (it used to finish the old sky: dark reflections after
  a jump).
- **Night from the air (third pass, 17 Dec)**: the street light now knows what is street.
  Terrain, roads, pavements and the track bed define `ISLA_GROUND` (the share they get: roads
  and pavements 1, open ground 0.2, raised to 1 where the far terrain paints roads), so they
  keep it at any distance and on slopes; roofs above the lamps (3 m → 10 m above the street)
  get almost none, walls fade as before. From the air at 22:00 roofs are moonlit and dark,
  yards dim, pavements along the streets lit; at street level the picture is unchanged (mean
  pixel difference 0.7 / 255 at 22:00). The glass's mirrored street (`facadeReflect.ts`) gets
  the same light at the mirrored point (`islaStreetLightAt`). Unit test:
  `world/materials/groundMaterials.test.ts`.
- **Far city** (principal's, merged): its far buildings use the facade fragment stage and
  uniforms, so their windows follow the clock and they get fog and street light; checked with
  `farCity()` / `farCitySettle()` and aerial shots at 12, 19 and 22 h; its unit tests pass.
- **Tests**: `src/client/render/sky/*.test.ts` (including the street light: off by day, rising
  through dusk, warm), `src/client/world/materials/facadeNight.test.ts`,
  `tests/e2e/world-atmosphere.spec.ts`.
- **Docs**: `docs/RENDERING.md` (new), `docs/WORLD_GENERATION.md` (lighting section replaced).

## How to run and see it

```
npx vite --port 5181
http://localhost:5181/?quality=high&notitle&spawn=156.2,-252.3,1.571&time=18.9&timeSpeed=20
```

Console: `__ISLA__.call('setTime', 19)`, `('setTimeSpeed', 60)`, `('environmentState')`,
`('atmosphereTune', { cover: 0.6 })`, `('atmosphereShow', 'fog', false)`,
`('worldNight', 1)` / `('worldNight')`.

Screenshots of this stage: `/tmp/claude-0/s/871260139195/scratchpad/shots/r2-world-s1/v3-downtown-*.png`
(street, ten hours), `v1-skyline-*`, `v2-skyline-*`, `v2-high-*` (far city from the air),
`v1-beach-*`, `v1-ocean-12`, `v1-corona-6_6`, `v2-low-downtown-*` (quality low); after the
third night pass `w2-downtown-22`, `w2-downtown-19_8`, `w2-aerial-22`, `w2-high-22`,
`w3-skyline-6_2`, `w3-skyline-19_2`, `w3-skyline-22`, `w3-downtown-19_0`, `w3-downtown-5_5`
(scripts in `scratchpad/r2ws1b/*.json`; `w1-*` are an intermediate state). The scratchpad
is not permanent; reshoot with `tools/screenshot.ts --script` and `setTime` (wait about 9 s
after a jump under software rendering).

## Last checks (17 Dec, after merging the principal's branch at 0f8e9e91)

`npm run typecheck` passes; `npm test` 52 files, 477 tests passed (50 skipped: PostgreSQL and
Redis not running); browser tests (all but `online.spec.ts`) 11 passed in 10.7 min;
`node tools/check-demo.mjs` all 29 checks passed. The same four also passed before that merge
(50 files / 460 tests, 11 browser tests in 12.2 min, 28 demo checks).

## Known problems

- Clouds are layered 2D (three shells on high and ultra), not ray-marched volumes: from below
  they read as flat-bottomed fields with some body, near the horizon as streaks. No cloud
  shadows on the ground.
- Night streets have no street lamps yet (next stage): the street light is one even warm
  light, no pools under lamps, no light from individual shopfronts. When lamps exist, lower
  `SkyTuning.streetLight` by what they add. On moonless nights (about days 12 to 26 of the
  month at 01:00) there is no key light and no shadows.
- Without bloom (next stage) lit windows seen from afar read as pale beige-white dots rather
  than glowing amber; the sun disc has no glare.
- Lit windows are dim and pale from afar: at 22:00 from 300 m over downtown the brightest
  window pixels are about (130, 114, 104) of 255, saturation 0.2 (measured on
  `w2-aerial-22.png`), so towers read as beige patterns, not glowing amber points. Raising
  `ROOM_LAMP` bleaches the rooms at street level under the current tone curve; this wants the
  next stage's bloom and tone curve in the pipeline.
- From the air the roads themselves stay darker than the pavements beside them (far asphalt
  albedo 0.055 under the same light): the lit grid reads through the pavements. Lamps as
  objects (next stage) will draw the lines.
- Shop and lobby interiors (principal's `facadeInterior.ts`) stay bright white behind the glass
  at every hour (lobbies never close): plausible for lobbies, a little flat by day.
- Lit rooms behind glass are flat-shaded boxes: readable, not rich. The room model lives in
  `facadeMaterial.ts` (`fRoom`).
- At 18:12 the reference street (east–west, towers on both sides) is entirely in shade: the low
  sun does not reach the canyon floor. Golden light shows on the avenues that point at the sun
  and on the skyline.
- One shadow map: at street level shadows end 60 to 260 m from the camera (by quality); from
  the air the box grows and shadows get coarse.
- The environment cube shows sky, clouds and a flat ground colour: buildings are not in
  reflections.
- The test range (`world=range`) does not call `registerAtmosphere`; it keeps its own lights
  and fog. If the principal calls it there, remove the range's own lights, fog and environment.
- Save games do not carry the clock yet: `AtmosphereSystem.getState()` / `setState()` exist
  (through `AtmosphereToken`), the save format (principal's) does not call them.

## Next (stage 2 of the lane)

- Post-processing pipeline (`RenderSystem.setPipeline`): move exposure and the tone curve into
  it (`toneMapGlsl()`), bloom for the sun disc, windows and signs, ambient occlusion.
- Shadow cascades.
- Weather: drive `AtmosphereApi.clouds`, `wind`, the air's `haze` (`atmosphereTune`), and the
  constants behind `EnvironmentToken` (wetness, rain, visibility).
- Street lamps and vehicle lamps on `EnvironmentToken.night()`.
