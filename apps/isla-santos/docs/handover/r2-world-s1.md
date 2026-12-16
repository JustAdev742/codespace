# Handover: round 2, world look, stage 1 (sky, time of day and light)

Branch `r2/world-s1`. Keep this file current.

## Done
- Pure model, first pieces (not wired into the game yet):
  - `src/client/render/sky/clock.ts`: game clock (24 h in 48 real minutes, day counter, skip and set, save state).
  - `src/client/render/sky/ephemeris.ts`: sun, moon (phase and rise time move from day to day) and star rotation for latitude 24 N. Solar noon is at 12:45 on the clock so sunrise is about 6:15 and sunset about 19:15.
  - `src/client/render/sky/atmosphere.ts`: physical atmosphere (transmittance table, multiple-scattering table, sky ray march giving Rayleigh+multiple and Mie parts).

## In progress
- High-level sky model (keyframes, twilight, moon and night terms, light colours, fog ring, exposure) and its unit tests.

## Next
- three.js side under `src/client/render/atmosphere/`: fog chunk patch, dome, sky environment cube, light rig with snapped shadows, the `atmosphere` system, `registerAtmosphere(boot, options)`.
- World integration: water on the new sky and fog, facade night schedule, remove `tempLighting.ts`.
- Browser test, screenshots, measurements, `docs/RENDERING.md`.

## Known problems
- Nothing is wired in yet: the game still runs on `tempLighting.ts`.

## How to run
- `npx vite --port 5181 --strictPort`, then `http://localhost:5181/?quality=high&notitle&spawn=156.2,-252.3,1.571`.
