# Progress

Read this first, then `docs/DECISIONS.md`, `scorecard.json` and `git log`. Run `./dev.sh test` before changing anything.

## Done
- **Stage 1, foundations.** One-command build and test (`./dev.sh build | test | web | hashes`), the
  node-beam baseline (`baseline/`), test harness, deterministic math and SIMD layer.
- **Stage 2, drivable.** Brush tires, hardpoint suspension, implicit driveline, driver aids, vehicle
  files, C interface, npm package, procedural car bodies, and the playground (`playground/`):
  proving ground, five vehicles, chase and trackside cameras, effects, synthesised sound,
  telemetry, force overlay, tuning, slow motion and exact replay.

## Next
- Stage 3: structural solver bake-off.
- Stage 4: crashable cars. Until then a car body is rigid in the playground.

## Known problems
- The kart's brakes and gearing are not tuned (100-0 km/h is far too long).
- Trees look like toys up close.
- Steering wheels: the mapping is written but no wheel was available to test it.
- Soil and wet-road parameters still need their sources in `docs/VALIDATION.md`.

## How to check driving without hands
`playground/lap.html` runs a keyboard autopilot (key taps only, 180 ms reaction time) around the
handling course and reports laps, excursions and spins.
