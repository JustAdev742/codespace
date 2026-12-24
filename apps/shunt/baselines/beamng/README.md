# Captures from BeamNG.drive

Empty. **BeamNG.drive has not been measured.** Every ratio in `scorecard.json` compares Shunt with the node-beam solver in `baseline/`, which uses the same method but
is not BeamNG.

To compare with the real thing, record a run yourself and put it here as one JSON file per run:

```json
{
  "tool": "BeamNG.drive 0.36, physics debug app",
  "vehicle": "name and configuration",
  "scenario": "drive | crash_56 | cars",
  "machine": "CPU, clock, memory, operating system",
  "cpu_ms_per_second": 0,
  "worst_frame_ms": 0,
  "cars_at_60_fps": 0,
  "how": "how the numbers were read"
}
```

`./dev.sh bench` copies what it finds here into `scorecard.json` under `beamng`, next to Shunt's own numbers for the same scenario, and does nothing else with it: another machine or another
vehicle makes the two hard to compare, and the file says which they were. Please do not add game files, vehicles or JBeam code.
