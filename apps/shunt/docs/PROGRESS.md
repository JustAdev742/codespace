# Progress

Read this first, then `docs/DECISIONS.md`, `scorecard.json` and `git log`. Run `./dev.sh test` before changing anything.

## Done
- **Stage 1, foundations.** One-command build and test (`./dev.sh build | test | web | hashes`), the
  node-beam baseline (`baseline/`), test harness, deterministic math and SIMD layer.
- **Stage 2, drivable.** Brush tires, hardpoint suspension, implicit driveline, driver aids, vehicle
  files, C interface, npm package, procedural car bodies, and the playground (`playground/`):
  proving ground, five vehicles, chase and trackside cameras, effects, synthesised sound,
  telemetry, force overlay, tuning, slow motion and exact replay.

- **Stage 3, solver bake-off.** Three structural solvers on the same tube, rail and frame
  (`docs/bakeoff.md`); a linearly implicit co-rotational frame solver with a direct solve won.
- **Stage 4, crashable (nearly done).** Generated frame of 65 to 69 nodes per car, plasticity, folding,
  fracture, skin contact, self-contact, car against car, panels and wheels that come off, damage that
  changes driving (toe, shafts, radiator, tires), deforming mesh in the playground, sleep.
- **Baseline car** (`baseline/car.cpp`): 458 nodes, 2494 beams, 2000 Hz; `bench/whole.cpp` compares it.

## Next
- Stage 4 rest: flex modes for the undamaged body, host forces through the C interface.
- `./dev.sh bench` and `scorecard.json`, then make driving and the tail of a crash cheaper.
- Stage 5: motorcycle, truck and trailer, remaining powertrains and suspensions, soft ground checks.
- Stage 6: detail levels, thread tests, 10,000-run robustness test, showcase polish.
- Stage 7: Unreal, Unity, Godot, quick starts.

## Known problems
- Crash cost is not yet 5x below the baseline (measured about 1x before optimisation, see scorecard).
- Loose wheels that topple make or lose up to about 1 % of the crash energy.
- The kart's brakes and gearing are not tuned (100-0 km/h is far too long).
- Trees look like toys up close.
- Steering wheels: the mapping is written but no wheel was available to test it.
- Soil and wet-road parameters still need their sources in `docs/VALIDATION.md`.

## How to check driving without hands
`playground/lap.html` runs a keyboard autopilot (key taps only, 180 ms reaction time) around the
handling course and reports laps, excursions and spins.
