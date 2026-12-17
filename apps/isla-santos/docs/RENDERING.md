# Rendering

How the picture is made. The renderer itself (`src/client/render/renderer.ts`) is a Three.js
`WebGLRenderer` on WebGL2 drawing straight to the canvas; a post-processing pipeline can be
installed through `RenderSystem.setPipeline()` (the next stage of the world-look lane). World
geometry and its materials are described in `docs/WORLD_GENERATION.md`.

## Atmosphere

Sky, time of day, sun and moon light, ambient light, fog, reflections, exposure and the city's
night lights are one system: `registerAtmosphere(boot, options)` in
`src/client/render/atmosphere/`. It is called from `registerWorld` and knows nothing about the
island (the ground height under the camera and the city that glows at night are options), so
the test range can call it too.

```
engine.simTime ─▶ GameClock ─▶ SkyModel (CPU, pure) ─┬▶ lookup texture ─▶ sky dome, environment cube, water
   (sky/clock.ts)     (sky/skyModel.ts)              ├▶ sun / moon light, hemisphere fill, shadow map (lightRig.ts)
                                                     ├▶ fog data for every material (fog.ts)
                                                     ├▶ exposure (renderer.toneMappingExposure)
                                                     └▶ night(), dark ─▶ windows and signs (world/cityLights.ts)
```

| File | What it is |
|---|---|
| `sky/clock.ts` | The game clock: hours, day counter, speed. Pure. |
| `sky/ephemeris.ts` | Where the sun, the moon and the stars are. Pure. |
| `sky/atmosphere.ts` | The physical atmosphere: Rayleigh, haze (Mie), ozone, transmittance and multiple-scattering tables. Pure. |
| `sky/skyModel.ts` | The sky for a clock time: lookup table, lights, fog air, exposure target. Pure. |
| `atmosphere/system.ts` | The engine system (`atmosphere`, phase Camera + 60): runs the clock and writes everything below. |
| `atmosphere/skyShader.ts` | Shared uniforms and GLSL: `islaSky`, `islaClouds`, sun disc, moon, stars. |
| `atmosphere/skyDome.ts` | The sky on screen: one full-screen triangle at the far plane, drawn after the opaque world. |
| `atmosphere/skyEnvironment.ts` | `scene.environment`: a 64-pixel prefiltered cube of the current sky. |
| `atmosphere/fog.ts` | Aerial perspective patched into Three's shader chunks. |
| `atmosphere/lightRig.ts` | The shadow-casting key light and the hemisphere fill. |
| `atmosphere/tonemap.ts` | The tone curve (AgX with a look) as `CustomToneMapping`. |
| `atmosphere/noise.ts` | The 256² tiling noise texture for clouds, stars and the moon's face (seeded, generated at start). |
| `world/cityLights.ts`, `world/materials/facadeNight.ts` | Windows and signs by the clock. |

### Clock and sky geometry

- 24 game hours take 48 minutes of play (`DAY_REAL_SECONDS`). The clock advances with
  `engine.simTime`, so it stops when the game is paused and follows slow motion. Start options:
  `time=HH.h` (default 9.5) and `timeSpeed=multiplier`. Day 1 is the first day; the day counter
  increments at midnight.
- Latitude 24° N, sun declination +12° (early summer): noon elevation 78° = 90 − 24 + 12. The
  season was chosen on screen: the city grid is compass-aligned, and with this declination the
  morning and afternoon sun shines almost along the east–west avenues, so street floors get
  sun with one side in shade. (At +6° the reference street was in shade at 9:30 and 16:00, at
  −4° all day.)
- The clock is mapped onto the sun's hour angle piecewise-linearly so that sunrise is at 06:15,
  sunset at 19:15 and solar noon at 12:45 on every day: gameplay can rely on those times.
- The moon moves along its orbit with the day counter: a synodic month of 29.53 days, phase from
  its elongation, rising about 50 minutes later each day (a unit test measures 24.6 to 25.1 h
  between moonrises). Day 1 starts just before full moon so the first nights are moonlit.
- Stars turn about the celestial pole (24° above the northern horizon) with sidereal time.

### Units

Scene-referred linear light in which **a white wall facing the noon sun has radiance about 1**
(the sun's irradiance on the ground at noon is about π; measured: luminance 3.09 at noon).
The real sky is a million times darker at night than at noon. Part of the eye's adaptation is
folded into the light itself (`naturalGain` scales sunlight and the sunlit sky up as the sun
sinks; the moon is far brighter than the real one), so exposure only covers a factor of about
2.6 between noon (1.18) and night (3.1), and everything that emits its own light can use one
brightness all day. Guide for emissive surfaces: 0.04–0.2 for a lit room behind glass, about 0.6
for a light fitting, 0.9 for the brightest colour of a sign. Higher values bleach to white on
the night's tone curve.

### The model and its lookup

`sky/atmosphere.ts` is a single-scattering atmosphere on a round planet (radius 6360 km, top at
6460 km): Rayleigh (scale height 8 km), haze as Mie scattering (scale height 1.2 km,
Cornette–Shanks phase, g = `mieG`), ozone absorption, a precomputed transmittance table
(64 × 32) and a multiple-scattering table (32 × 16) in the manner of Hillaire 2020. It is too
slow per pixel, so `SkyModel` bakes the sky into a table over compass azimuth and elevation:
**64 × 32 texels, rows crowding towards the horizon (elevation = 90° · v²)**, three blocks
stacked in one half-float RGBA texture:

| Block | Holds |
|---|---|
| 0 | Everything that varies slowly: Rayleigh and multiple scattering of the sun's and the moon's light, the night sky's own glow (airglow) |
| 1 | The sun's light scattered once by haze, without the phase function |
| 2 | The same for the moon |

The sharp glow around the sun and the moon is applied per pixel, so the small table can hold it:
`radiance(v) = B0(v) + B1(v) · phase(v · sun) + B2(v) · phase(v · moon) + cityGlow(v)`.
`SkyModel.radiance()` evaluates exactly that on the CPU (tests and tools).

From the same table the model derives, every time the table changes: the sky's irradiance on
level ground, its mean radiance (cloud ambient), zenith and horizon colours, a ring of 16
horizon colours at two elevations (the fog), the extinction of three layers of air at the
camera (the fog), the bounce and city fill light, and the exposure target. The sun's and the
moon's direct light come from the transmittance table every frame.

### Update schedule

- Every frame: the clock, sun, moon and star directions, the direct light of sun and moon
  (`computeFrame`: a few hundred arithmetic operations), the uniforms, the key light and the
  exposure. No allocations.
- **Keyframes.** A table is baked for a moment in time. Three keyframes exist: the two the
  current table is blended from and the next one, which is baked a few rows per frame while the
  clock runs towards it. Keyframes are 4 game minutes apart at normal speed (8 s of play) and
  never less than 0.75 s of real time apart at any speed; the bake is spread over 80 % of that
  interval. The blended table is recomputed and uploaded (64 × 96 half floats) when the blend
  has moved by 1/32. A clock jump (`setTime`, loading a save) bakes two keyframes at once. A
  stopped clock bakes nothing.
- **Environment cube.** Refreshed when the sun has moved 1.5°, the ambient or key light has
  changed by 4–5 %, the clock jumped, or 12 s have passed (clouds drift). A refresh is spread
  over 6 frames: two for the six faces of the sky (three faces each), then one per level of
  the filtered chain. A clock jump runs a fresh refresh to the end in that frame, even if one
  was under way (that one would show the sky from before the jump). Between refreshes
  `scene.environmentIntensity` follows the ambient light, so the map never lags the brightness.
- Exposure follows its target with a time constant of 1.6 s of real time, and jumps with the
  clock.

### Sky dome, sun, moon, stars, clouds

One full-screen triangle at the far plane, drawn after the opaque world with the depth test, so
only pixels where sky shows are shaded. Per pixel: two bilinear lookups in the table plus the
haze lobes; below the horizon the colour distant land and sea fade into; a sun disc with limb
darkening and HDR radiance (42 × the sun's irradiance on the ground, well above 1 for bloom); a
moon disc lit from the sun's side with the correct phase and a face from the noise texture;
stars of varied magnitude in a hashed grid on the celestial sphere with a slow twinkle, the
Milky Way as a faint band, all fading with dusk and under a bright moon; a warm glow low over
the city at night by where the camera is. The output is dithered (±0.5/255) against banding.

Clouds are two layers on spherical shells (cumulus 1700 m, cirrus 9000 m) from the noise
texture (R billows, G cells, B streaks, A slow fields), drifting with `EnvironmentToken.wind()`:

- **Cumulus** are a height field, not a threshold: noise above the cover level is rescaled to
  0–1 so each cloud is a mound with a thick middle and thin edges, with small cells carved out
  of the edges. A second sample a short step towards the light gives the slope (bright side,
  shaded side); height dims the base; thin edges towards the light shine (silver lining). They
  are lit by the sun *at their own altitude* (pink after the ground has lost the sun) or the
  moon, by the mean sky, by the lit ground and by the city at night.
- **Cirrus** are stretched streak noise in patches, lit from above.
- Three variants (`skyCloudsGlsl`): 0 = one sample per layer, flat light (quality low, the
  environment cube, the water's reflection); 1 = lit; 2 = lit, three shells 210 m apart
  composited front to back (`settings.quality.volumetricClouds`: high and ultra), which gives
  the clouds bodies that shift against each other. This is layered 2D, not ray-marched volume.
- Parameters the weather stage drives: `AtmosphereApi.clouds` = `{ cover, density, cirrus,
  cirrusOpacity }` (defaults 0.34, 0.62, 0.42, 0.5). Layer heights are constants in
  `skyShader.ts`.

### Light

- **Key light.** One `DirectionalLight` with the one shadow map: the sun by day, the moon at
  night. Colour and intensity come from the transmittance table (white at noon, golden, then
  red at the horizon; the moon blue-white, a full moon high in the sky about 1/27 of the noon
  sun). The handover from sun
  to moon happens while the light is dark (a unit test checks luminance below 0.002 at every
  handover of a month). The direction is quantised to 0.0007 rad and the shadow focus snapped
  to the shadow map's texels, so shadows do not crawl as the camera or the sun moves. The
  shadow box follows the camera: at street level its radius is clamp(quality shadow distance
  × 0.5, 60, 260 m); from the air it grows, in quarter-octave steps so the texel size holds
  still, to cover the ground the camera looks at (up to 2.4 km away) with correspondingly
  coarser texels. Cascades are the next stage's work.
- **Fill.** A `HemisphereLight`: from below, sunlight bounced off the ground (warm, 12 % of the
  light on level ground: kept low so that shade stays cool and deep instead of flat grey) and,
  when it gets dark, a faint glow of the light-polluted sky (`cityFill`). From above only a
  small share: the sky's light already arrives through `scene.environment`.
- **Street light.** At night a city is lit from below: lamps, shopfronts and signs light the
  street floor and the lower storeys, while the upper floors stay dark around their windows.
  Until street lamps are lights of their own, `SkyTuning.streetLight` (warm, irradiance 0.3 /
  0.22 / 0.135, coming up with `dark` as the sun sinks from +6° to −6°) is added to the indirect
  diffuse light of every lit material (`islaStreetLight` in `fog.ts`, patched into
  `lights_fragment_maps`, so terrain, roads, facades, the far city, cars and people all get
  it). The street's own surfaces define `ISLA_GROUND` as the share they get, at any distance
  and on any slope: roads and pavements 1, the track bed 0.5, open ground (yards, lots, parks)
  0.2, raised to 1 where the far terrain's overlay paints roads and pavements
  (`gStreetLit`, `groundMaterials.ts`). Everything else takes its height above the street
  from the ground under the camera: within 350 m of the camera walls fade from full at 2 m to
  10 % at 26 m, and faces turned up (roofs) from full at 3 m to 3 % at 10 m, since the lamps
  stand below them; beyond 1 km walls get a mean of 22 % and roofs 3 %. So from the air at
  night roofs are moonlit and dark and the streets between them keep the city's light (before
  16 Dec roofs got up to half of it and open ground a fifth: the low-rise city read as a lit
  grey carpet with dark roads). Faces turned up get more than walls, undersides little. It is
  full within 0.8 × the `cityGlow` radius of its centre (2200 m around the island's centre)
  and falls to 15 % beyond 1.7 × (roads, villages, the port). `islaStreetLightAt()` gives the
  same light at any point for shaders that light points they invent: the street mirrored in
  glass (`facadeReflect.ts`) lights its mirrored pavement, road and facades with it. It is
  written to fog data entries 54 and 55 (`writeStreetLight`), so a scene without the
  atmosphere's fog has none.
- **Sky ambient and reflections.** `scene.environment` (below).
- All streamed buildings and terrain cast shadows at every level of detail
  (`world/streaming/streamer.ts`), so aerial views have shadows too. The far mask mesh does not.

### Fog and aerial perspective

`atmosphere/fog.ts` replaces Three's fog chunks and the tone-mapping chunk once at import, so
**every material that supports Three's fog gets it**, in linear light before tone mapping:

```
colour = colour · T + fogColour(view direction) · (1 − T)
T = exp(−Σ βᵢ · path through layer i)        three layers: Rayleigh (8 km), haze (1.2 km), ground mist (150 m)
```

The fog colour is the sky near the horizon in the direction of view (16 compass bearings × 2
elevations from the table, with the sun's haze lobe per pixel), so far mountains turn
blue-grey, the skyline glows towards a low sun, and nothing glows at night. Each layer thins
exponentially with height, integrated along the view ray, which is what makes valleys hazier
than ridges; the ground mist is thickest shortly after sunrise (06:24) and gone by late
morning. Between 68 % and 93 % of the camera's far distance everything melts into the fog
colour, and the dome draws the same colour at and below the horizon: no far-plane edge and no
seam between terrain, ocean and sky.

The fog is active only while `scene.fog` is the object from `createAtmosphereFog()` (a
`FogExp2` with negative density); scenes with ordinary fog render as before. A `ShaderMaterial`
with `fog: true` gets it by merging `THREE.UniformsLib.fog` and including Three's fog chunks
(the water does). Under water the same function switches to the water's colour and density.

### Reflections (`scene.environment`)

Three r187 expects a prefiltered cube map (mip 0 a mirror, the last mip the diffuse average).
Its `PMREMGenerator` renders 256-pixel faces with many samples: far too slow to follow the sun.
`skyEnvironment.ts` renders the sky (table, clouds, a ground half lit by the current light) into
a **64-pixel cube** and filters it into the same layout in place: the texture object never
changes, so no shader is recompiled. Glass towers, car paint and water therefore reflect the
hour. The water also takes its reflection and horizon colours from the same uniforms
(`AtmosphereApi.skyUniforms`, `skyGlsl`, `cloudGlsl`).

### Exposure and tone curve

`exposureFor(key)`: the scene key is the light on level ground (key light and sky). Exposure is
1.27 at solar noon, 1.69 at 09:00, 3.04 at 19:00 and capped at 3.1 from sunset to sunrise,
followed smoothly. It is written to `renderer.toneMappingExposure`; the next stage moves it
into the pipeline.

The tone curve is AgX with a look (power 1.25, saturation 1.35: AgX bleaches bright saturated
colours towards white, so the look puts back the colour of sunlit walls and lit windows)
installed as Three's
`CustomToneMapping` (`tonemap.ts`; `toneMapGlsl()` gives the same function to a post-processing
pipeline, `toneMap()` is the CPU reference used by tools). The renderer's own tone mapping is
restored when the atmosphere is disposed.

### Night in the city

`world/cityLights.ts` drives `FacadeMaterial.night` from the clock and `EnvironmentToken.night()`
through `facadeNight()`: an *evening phase* against which every window compares its own
switch-on time (spread through dusk) and bedtime (spread from 23:00 to dawn; a fifth of the lit
windows stay on all night). Signs come on early in the dusk. Far facades use the same pattern,
averaged over blocks of windows by distance so it does not shimmer. The far city
(`world/streaming/farCity.ts`: every building beyond the streamed cells as instanced boxes)
draws through the facade material's own fragment stage and shares its uniforms, so its windows
follow the same clock, and as a `MeshStandardMaterial` it gets the fog, the key light and the
street light like everything else. Window lamps are more saturated than real ones
(`fLampColor` in `facadeMaterial.ts`) because the tone curve bleaches them towards beige.
Street and vehicle lamps are the next stage: they should read `EnvironmentToken.night()` (0
with the sun above +2°, 1 below −8°) or the earlier `AtmosphereApi.model.frame.dark` (+6° to
−6°); once they exist, `SkyTuning.streetLight` should come down by what they add.

### Debug commands

`setTime(hours, day?)`, `setTimeSpeed(multiplier)`, `environmentState()` (everything above as
numbers, including costs), `atmosphereTune({ field: value })` (sky tuning, clouds,
`exposureBias`), `atmosphereShow(part, on)` with part `dome`, `fog`, `shadows`, `fill`, `key`
or `environment`, and `worldNight(phase?, rooms?, signs?)` to override the city lights.

### Measured costs

Measured in Chromium with SwiftShader (software WebGL2, no GPU) at `quality=high`, 1280 × 720,
at the downtown reference spot (`spawn=156.2,-252.3,1.571`): 40 consecutive frames per state
after 12 warm-up frames, from the engine profiler's entries (`__ISLA__.call('stats')`,
un-smoothed per frame by inverting its exponential smoothing; the browser's timer resolves
0.1 ms). Every frame advanced 1/12 s of simulated time (the engine's largest step under
software rendering), so a machine drawing 60 frames a second spreads the same bake work over
five times as many frames. The machine (4 cores) was shared with two other agents' browsers
and servers, so single frames carry pauses that are not the system's own (the 13.4 ms maximum
at noon fell on a frame in which `city-lights`, normally under 0.01 ms, also took 13.5 ms).

| State | `atmosphere` CPU ms per frame: mean / median / max (17 Dec) | (16 Dec, second run) | (16 Dec, first run) | Keyframes baked | Environment refreshes |
|---|---|---|---|---|---|
| Noon, clock at 1× | 1.97 / 0.5 / 22.8 | 1.20 / 0.4 / 13.4 | 0.80 / 0.5 / 4.5 | 0 (a bake in progress) | 3 |
| Sunset (19:00), clock at 1× | 1.01 / 0.5 / 5.7 | 0.94 / 0.6 / 5.4 | 0.56 / 0.4 / 1.8 | 0 (a bake in progress) | 4 |
| Noon, clock stopped | 0.45 / 0.2 / 4.3 | 0.23 / 0.2 / 1.7 | 0.30 / 0.2 / 2.1 | 0 | 3 (the 12 s timer) |
| Sunset, clock at 20× | 3.13 / 2.4 / 10.3 | 2.59 / 2.1 / 8.7 | 1.70 / 1.9 / 3.8 | 4 | 6 |

The 17 Dec run (after the street light pass, which changed shaders only) took about 1.9 s of
wall time per frame on a machine shared with the other lane's and the principal's browsers
and tests, so the means and maxima carry their pauses (the medians agree with the earlier
runs). Keyframe bakes
in that run: 5.4 to 12.5 ms.

- One keyframe bake: 5.2 to 16 ms of CPU in the browser (`environmentState().cost.keyframeMs`;
  5.2 to 8.8 ms on a quiet machine), spread over the frames of 80 % of the keyframe interval;
  5 to 9 ms in Node (the unit tests bake about 150 pairs in 2 s). At normal clock speed one
  keyframe is due every 8 s of play.
- One environment refresh: 1.0 to 3.8 ms of CPU to submit all six steps
  (`cost.envRefreshMs`; 6.8 ms the first time, when its shaders compile), one step per frame.
  The GPU side cannot be measured on this machine (software rendering).
- `water` 0.01 to 0.02 ms and `city-lights` under 0.01 ms per frame (medians 0).
- The street light adds a few arithmetic operations per frame on the CPU and one function per
  lit pixel (two uniform reads, four smoothsteps).
- The scene at that spot, far city included: 212 to 270 draw calls and 1.44 to 1.61 million
  triangles per frame including the shadow pass (buildings and terrain cast shadows at every
  level of detail), JS heap 215 MB.
- Per frame the system allocates nothing: vectors, colours and typed arrays are members.
- Three's `PMREMGenerator` is not used at all, so its cost was not measured.

### What is approximated

- Single scattering plus an isotropic multiple-scattering term; no ground-to-sky bounce beyond a
  constant albedo; the planet's shadow at twilight comes from the transmittance of the sun's
  path, not from a separate umbra model.
- The lookup table holds one sky for the camera's altitude near sea level (0.1 km): the sky
  from a mountain top is not darker or bluer.
- The sun's season is fixed (declination +12°) and the clock-to-hour-angle mapping is
  piecewise linear, so the sun's speed across the sky changes slightly at noon.
- The moon's orbit is a circle with a sinusoidal inclination; its light is scaled far above the
  real ratio (see Units).
- Fog: three exponential layers and a horizon colour per bearing, not a per-pixel in-scattering
  integral; no shadows in the fog (no light shafts).
- Clouds are 2D shells (three on high and ultra), with no shadows on the ground and no change of
  the fog under them. They are not ray-marched volumes.
- One shadow map around the camera: at street level shadows end at the edge of the shadow box
  (60 to 260 m by quality); from high up the box grows and shadows turn soft and blocky.
  Cascades are planned for the next stage.
- The environment cube is 64 pixels a face and filtered with few samples: sharp reflections of
  the sky are soft, and buildings do not appear in reflections.
- Weather is a constant (`clear`); wetness, rain, visibility and wind are constants until the
  weather stage.
