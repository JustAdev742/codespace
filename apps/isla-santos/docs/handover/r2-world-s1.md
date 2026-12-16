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
- **Tests**: `src/client/render/sky/*.test.ts`, `src/client/world/materials/facadeNight.test.ts`
  (30 tests), `tests/e2e/world-atmosphere.spec.ts`.
- **Docs**: `docs/RENDERING.md` (new), `docs/WORLD_GENERATION.md` (lighting section replaced).

## How to run and see it

```
npx vite --port 5181
http://localhost:5181/?quality=high&notitle&spawn=156.2,-252.3,1.571&time=18.9&timeSpeed=20
```

Console: `__ISLA__.call('setTime', 19)`, `('setTimeSpeed', 60)`, `('environmentState')`,
`('atmosphereTune', { cover: 0.6 })`, `('atmosphereShow', 'fog', false)`,
`('worldNight', 1)` / `('worldNight')`.

Screenshots of this stage: `/tmp/claude-0/s/871260139195/scratchpad/shots/r2-world-s1/final-*.png`
(the scratchpad is not permanent; reshoot with `tools/screenshot.ts` and `setTime`).

## Known problems

- Clouds are layered 2D (three shells on high and ultra), not ray-marched volumes: from below
  they read as flat-bottomed fields with some body, near the horizon as streaks. No cloud
  shadows on the ground.
- Night streets have no street lamps yet (next stage): the street floor is lit only by the
  moon and the city fill, so walls read blue-grey and the asphalt dark. On moonless nights
  (about days 12 to 26 of the month at 01:00) there is no key light and no shadows.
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

## Next (stage 2 of the lane)

- Post-processing pipeline (`RenderSystem.setPipeline`): move exposure and the tone curve into
  it (`toneMapGlsl()`), bloom for the sun disc, windows and signs, ambient occlusion.
- Shadow cascades.
- Weather: drive `AtmosphereApi.clouds`, `wind`, the air's `haze` (`atmosphereTune`), and the
  constants behind `EnvironmentToken` (wetness, rain, visibility).
- Street lamps and vehicle lamps on `EnvironmentToken.night()`.
