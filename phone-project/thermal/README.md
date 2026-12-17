# Thermal

Decision record: `architecture/adr/ADR-008-thermal.md`.

`thermal_sim.py` is a three-layer, two-dimensional finite-volume model of the phone (display side,
metal mid-frame with spreader, back cover; 3 mm cells over 163 × 77 mm). Heat enters under each
component's footprint, spreads in the mid layer, crosses to both skins and leaves by natural
convection and radiation. Material values are handbook estimates. **It has not been compared with
a physical phone.** Results: `results/thermal.json`, `results/skin_temperature.png`.

The heat sources sit where the board puts them: the SoC, charger and radio footprints are read
from the board placement through `mechanical/params.py`, the same file the mechanical model uses.
(An earlier version placed the SoC by hand, 9 mm from where the board has it; the results moved by
a few percent when that was corrected.) The 0.35 W of the power ICs is spread over the five
core-rail regulators round the SoC (U40–U44, TI TPS6287x) as well as the always-on and platform
PMICs and the two chargers; before the core rails had their own regulators it sat on the PMICs
alone, and moving it changed the results by at most 0.01 W and 2 seconds.

## Sustained SoC power at a 43 °C skin limit

The rest of the phone is assumed to dissipate 1.7 W.

| Ambient | Graphite only | With the 114 × 53 mm vapour chamber |
|---|---:|---:|
| 25 °C | 2.1 W | **2.9 W** |
| 35 °C | 0.16 W | 0.38 W |

The second row is the uncomfortable one: in a 35 °C room a hand-held phone that must stay under
43 °C at the skin has almost no budget for the SoC, with or without a vapour chamber. Every phone
faces this; products relax the skin limit or dim the display. The 2.9 W figure used throughout this
project is a 25 °C figure.

## Bursts at 25 °C: seconds until the skin limit

| | 6 W | 8 W |
|---|---:|---:|
| Graphite only | 53 | 29 |
| Vapour chamber | 335 | 211 |
| Vapour chamber + 600 J phase-change buffer | 501 | 337 |

The phase-change buffer buys about two minutes and no steady-state gain for roughly 3 cm³ that the
battery could use instead; it was rejected.

## What follows for the design

- The vapour chamber is worth +41% sustained SoC power and a sixfold longer burst.
- Four large cores cannot run together inside 2.9 W; hence two (`ADR-001`).
- The sustained-gaming and model-generation rows of the battery model use this ceiling.
- Validation needs the mock-up in `documentation/prototype-roadmap.md` (step P4).
