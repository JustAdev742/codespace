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
- `damage/torn_off_parts_come_to_rest`: 12 s. Small parts leave a 130 km/h crash at up to 43 m/s
  and slide with a friction of 0.45, which stops them after 9.8 s at best. 8 s was wrong.
- Tunnelling at 400 km/h: no node and no wheel may end up behind a wall without thickness. For two
  cars the test looks at how much of the closing speed is gone. It does not ask which cabin ends up
  where, because a low car running under a tall one is real.
- `crash/momentum_side`: the guard "they did meet" asks for 20 % of the momentum to change hands,
  was 30 %. The bound on momentum itself is untouched (0.1 %, measured 0.000005 %).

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

## 9. Two solvers share one structure: implicit when calm, explicit during an impact
The implicit frame solver runs at 400 Hz while a structure only bends. While members are folding,
its Newton iteration needs so many rounds that short explicit steps are cheaper, so awake structure
is then stepped at 4 kHz (`impact.cpp`), and up to three times as fine above 200 km/h. An undamaged
car never uses it. The scorecard counts these substeps.

Both solvers use the same elements, limits and ledger, and a crash must balance within 2 % in either.

## 10. Folded members
- Collapse load and hardening of a folding thin-walled member follow the mean crushing force
  (Wierzbicki and Abramowicz 1983), so energy absorbed does not depend on the element length.
- A member folded shut is a solid block of the same metal: thicker, so stronger. Bending and shear
  are measured against sqrt(length^2 + stub^2). Without that term a member a few millimetres long
  turns any moment into an unbounded shear force and creates energy.
- The block spring is the stiffest one the substep can follow. It changes only when the member
  shuts, and the energy difference is booked.
- Plastic work is booked against the mean of the elastic stress before and after the substep, which
  is what the leapfrog step really does.

## 11. Free parts turn with the implicit midpoint rule
A torn-out axle thrown end over end has 100 times more inertia across than along. An explicit
rotation step that is off by 0.07 mrad per substep turned into 400 rad/s^2 of spin, and one wreck
gained 3.5 % energy in 30 s. The implicit midpoint rule with a Cayley map (Austin, Krishnaprasad and
Wang 1993) keeps momentum and energy exactly. Same wreck: 0.24 %.

## 12. Contacts look ahead
A step of 2.5 ms at 400 km/h is 28 cm. In an impact each part keeps contacts with every surface it
could reach within the step, not only those it already touches. A part pressed flat gets a stiffer
second branch, or single nodes pass through a wall without thickness.

## 13. Wrecks go back to sleep
Structure that has moved with its part for 60 ms joins a rigid cluster again, in its new shape and
with its locked-in stress. Parts jammed against each other wake each other only when they approach
faster than 0.3 m/s or crush each other, because static squeeze is not news. Joints that have been
torn rub, at 5 to 10 % of critical damping for a loose panel.
Sleeping structure wakes when a member on its edge reaches 71 % of its yield load (half of the
squared yield measure). At 35 % twice as much of the car was awake, for the same crush depth within
1 % (4 % for the pickup) in twelve barrier runs from 25 to 100 km/h.
The test that torn-off parts come to rest runs for 20 s instead of 12: one bracket left a 260 km/h
closing-speed crash upward at 23 m/s, flew for 5 s and slid for 4 more. Its speed limit went from
0.6 to 0.05 m/s.

## 14. Cars at rest sleep
A car in which nothing has moved faster than 5 mm/s or 0.01 rad/s for a second, with the throttle
closed, is no longer stepped (`rest.cpp`). Its engine idles on, its tires cool and leak. It wakes
when its controls change, something pushes it, a moving car or host body comes near, or the world
changes. Falling asleep removes the last residue of kinetic energy, which is booked. The tires
remember what they held, so waking up moves a car parked on a slope by less than 0.1 mm.

Three things had kept wrecks awake for good, and all three were missing or wrong physics:
- A member folded to a stub kept its full bending stiffness over a few centimetres. That is stiffer
  than the substep can follow, and it buzzed at the substep frequency with 1 kW made and destroyed.
  Its stiffness is now limited to (omega h)^2 < 1, and the energy taken out is booked.
- Hub bearings and pads had no drag, so a wheel in the air spun forever: now 0.12 % of the brake's
  capacity, 2 to 4 N m on a car.
- Ball joints had no friction, so a wheel hanging from its last arm swung for minutes: now 2 N m per
  joint (workshop manuals specify 1 to 3.5 N m of turning torque).

## 15. CVT ratio control
The ratio now closes in on its target at 8 per second instead of jumping to the full rate. The jump
took so much momentum out of the engine at once that it could spin a front wheel, and whether it did
depended on the timestep: 0-100 km/h differed by 3 % between 400 and 800 Hz, now by 0.7 %.
