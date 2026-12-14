# ADR-008: Cooling: vapour chamber and graphite; no phase-change buffer

Status: accepted (architecture phase).

**Evidence.** `thermal/thermal_sim.py` (three-layer finite-volume model, unvalidated against
hardware), 25 °C ambient, 43 °C skin limit, 1.7 W of non-SoC heat:

| Configuration | Sustained SoC power | Burst at 8 W from idle |
|---|---|---|
| Graphite only | 2.0 W | 27 s |
| **114 × 53 mm vapour chamber + graphite** | **2.9 W** | 200 s |
| + 600 J phase-change buffer (≈3 g, ≈3 cm³) | 2.9 W (no change) | 328 s |

**Decision.** Vapour chamber. The phase-change buffer adds two minutes of burst for the volume of
roughly 2.5 Wh of battery and nothing in steady state, so it is rejected.

**Honest limit.** At 35 °C ambient the same 43 °C limit leaves under 0.4 W for the SoC; like every
phone, Strata One must relax the skin limit or throttle hard in hot weather.
