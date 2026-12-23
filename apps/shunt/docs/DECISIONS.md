# Decisions

Newest at the bottom. Each entry: what was chosen, why, and what would change it.

## 1. Name: Shunt
Racing slang for a crash. No physics library on npm, PyPI or GitHub search used it when this started.

## 2. Determinism is built in, not bolted on
128-bit SIMD only (SSE4.1, NEON, WASM SIMD128), `-ffp-contract=off`, no fast-math, own trig, exp and
log. 128 bits is the widest vector all three targets share, so the lane count and the order of
additions are the same everywhere. Cost: x64 builds do not use AVX. The baseline solver is held to
the same rule, so the comparison stays fair.

## 3. Linearly implicit midpoint for everything stiff
`(2M/dt + D + K dt/2) y = F(x + v dt/2, v)`, `v' = v + 2y`, `x' = x + (v + y) dt`.
Unconditionally stable for linear springs, second order, and it adds no damping of its own: an
undamped spring rings forever. Backward Euler would have been simpler but removes energy.

## 4. The energy ledger books work, not formulas
Every loss is measured as force times the rate at mid step, using the forces that were really
applied. Tire loss is ground work minus the change in stored tire energy. Separate loss formulas
per effect drifted by about 5 % in hard cornering; this closes to 0.1 % or better.

## 5. Test bounds that were set or changed with a reason
- `capi/momentum_after_push`: 0.90 to 1.08. The pushed car rolls on its wheels, so part of the
  impulse goes into wheel spin and rolling drag. Strict momentum conservation is tested between
  two cars instead, where no ground force is involved.
- Yaw response against the bicycle model: the car under test is generated without toe, camber or
  limited-slip differential, because the bicycle model has none of them.
- Baseline (node-beam) energy ledger: 5 %. This bound applies to the baseline only.
- Double lane change: ISO 3888-1 gates at 80 km/h with stability control off. One steering model
  drives every car.

## 6. Replays re-simulate
The playground restores a snapshot and feeds back the same inputs instead of storing poses. It
costs little memory, works at any speed and from any camera, and it exercises determinism every
time someone presses P. Props belong to another engine (Rapier), so their poses are logged.

## 7. The car body is generated in the core
Every adapter gets the same body, and the crash model deforms exactly the mesh that is drawn.

## 8. Structural solver: linearly implicit frame elements with a direct sparse solve
Chosen from data, see `docs/bakeoff.md`. 11 to 130 times cheaper than XPBD and 9 to 22 times cheaper
than vertex block descent at equal error, and it runs at 200 to 400 Hz where they need 800 Hz to
64 kHz.
