# Structural solver bake-off

**Question.** Which way of solving a frame of beam elements gives the right answer for the least CPU
time, without eating energy and without needing tiny steps?

**Method.** Every candidate runs the *same* co-rotational frame element, nodes, masses and loads
(`core/src/beam.h`). A load is applied suddenly to an undamped part at rest. The mean of the response
is the static deflection, its frequency the first natural frequency, its decay the damping the solver
adds by itself. A setting passes when deflection and frequency are within 3 % of the exact answer
and the added damping is below 0.1 % of critical. A sweep over step rate, iterations, mesh and
integrator finds every passing setting; the cheapest ones are then timed alone, best of five, over
4 simulated seconds. A setting that diverges in the longer run is thrown out.

Parts: a 1.5 m steel tube (50 x 2 mm, 21.9 Hz), a 3 m box rail (120 x 60 x 3 mm, 14.0 Hz), a 5 m
ladder frame twisted by a couple at its ends (28.6 Hz).

**Result.** CPU milliseconds per simulated second. Intel Xeon @ 2.10 GHz, one thread, clang 18 -O2,
128-bit SIMD:

| Part | Linearly implicit, direct | XPBD, small substeps | Vertex block descent | Node-beam baseline |
|---|---|---|---|---|
| Tube | **0.78** at 400 Hz | 101.8 at 64 kHz | 17.1 at 1600 Hz x 10 | 2.43 at 8 kHz |
| Rail | **0.42** at 200 Hz | 50.8 at 32 kHz | 8.4 at 800 Hz x 10 | 1.23 at 4 kHz |
| Ladder | **6.15** at 400 Hz | 212.6 at 32 kHz | 56.2 at 1600 Hz x 5 | not within tolerance (6.4 % off, 36.2 at 16 kHz) |

- **Energy.** The implicit midpoint and VBD-midpoint variants add no damping (below 0.0005 %). The
  textbook backward-Euler variants of XPBD and VBD never passed: 0.3 % at 20 kHz for XPBD and 10.5 %
  at 400 Hz for VBD.
- **Stability.** The direct solver was stable at every rate tried, down to 100 Hz. Accelerated VBD
  diverged for several settings that looked fine for the first second.
- **Why.** Steel parts are stiff and nearly unbranched. Their stiffness matrix factors with
  almost no fill-in, so an exact solve costs about as much as a few sweeps of an iterative method,
  which would need hundreds.

**Decision.** The linearly implicit co-rotational solver with a sparse block Cholesky
factorisation. The other two were deleted.

**Fairness notes.** The lattice of the baseline was allowed any radius up to 0.25 m, although the tube
it stands for is only 50 mm wide; a wide lattice needs fewer beams and a lower step rate. XPBD
and VBD ran scalar code per element, as did the winner's assembly. SIMD could speed them
up by perhaps 3x, which would not change the order.

**Rerun.** The code is in git history: check out the commit "Shunt: structural solver bake-off" and run

```bash
./dev.sh build && python3 bench/bakeoff/run.py
```
