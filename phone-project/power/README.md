# Power: battery, charging, delivery, budgets

Models and their results. Every load figure is an estimate; nothing here was measured on hardware.

| File | What it is |
|---|---|
| `power_budget.yaml` | Load by use case in milliwatts, each an estimate |
| `power_model.py` → `results/power.json` | Battery life per use case |
| `pdn/pdn_core_rail_revA.cir`, `revB.cir`, `pdn/pdn_sim.py` → `results/pdn.json`, `results/pdn_impedance.png` | Impedance of the big-core supply rail from regulator to die, in ngspice |
| Power tree and rail list | `motherboard/README.md` ("Power tree"), `motherboard/gen/design.py` |

## Battery and charging

| Item | Choice | Reason |
|---|---|---|
| Cell | Single 25.0 Wh (6,500 mAh) silicon-carbon pouch cell, 88 × 65 × 5.2 mm | Cells of this class ship in 2026 phones; single cell keeps protection and gauging simple |
| Solid-state cells | Not used | Not available in phone volumes; tracked as research (`research/06-battery-thermal-display-camera.md`) |
| Charging | USB-PD 3.1 with programmable supply up to 45 W; 2:1 switched-capacitor charger for the fast phase, buck charger with power path for trickle, top-off and running without a battery | A 25 Wh cell charges in under an hour at 45 W; 100 W-class charging needs split cells and proprietary protocols, shortens cell life and adds cost |
| Longevity | Charge limit option at 80%; temperature-compensated charge current; fuel gauge with external sense resistor | Supports the long-service-life goal |
| Removal | Pull-tab adhesive and a connector | Repairability |

Known issue: the flex connector that carries VBUS from the bottom board is under-rated for the
full charge current as drawn (`motherboard/README.md`, open items).

## Battery life (`results/power.json`)

Usable energy 23.75 Wh; 88% average conversion efficiency.

| Use | Load (W) | Hours | Largest consumer |
|---|---:|---:|---|
| Standby, screen off | 0.033 | 633 | Cellular idle |
| Reading and browsing, 60 Hz | 1.10 | 19.0 | Display |
| Video playback, 1080p | 0.84 | 24.9 | Display |
| Video call on 5G | 2.50 | 8.4 | Cellular transmit |
| 4K60 recording | 2.55 | 8.2 | Image processing and encode |
| Gaming, 120 Hz, at the thermal ceiling | 4.60 | 4.5 | SoC (set by `thermal/`, not by demand) |
| Continuous generation, 8-billion-parameter model from the flash tier | 2.70 | 7.7 | Eight NAND dies reading (1.2 W) |

One weight sweep costs about 0.75 J for the whole phone; a charge is about 113,000 sweeps.

## Core-rail delivery (`results/pdn.json`)

Target 4.5 mΩ for a 5 A step and 3% ripple on a 0.75 V rail.

| Revision | Result |
|---|---|
| A (first sizing) | **Failed**: above target from 0.18 MHz; 48 mΩ resonance at 141 MHz |
| B (3-phase regulator with higher loop bandwidth, doubled bulk, more capacitors under the package, 400 nF on-die) | Meets the target up to 60.7 MHz; 12.3 mΩ peak at 92.6 MHz remains, to be damped in the package design |

The model uses lumped estimates for the package and die; it is a sizing exercise, not a sign-off.

## Power management

| Mechanism | State |
|---|---|
| Per-cluster voltage and frequency scaling, per-core power gating | Specified (`architecture/soc-architecture.md`); the cores expose the power-down handshake |
| Energy-aware scheduling across the 2 + 6 cores | Mainline Linux feature; needs an energy model measured on silicon |
| Skin-temperature budget instead of junction-temperature throttling | The thermal model gives the sustained ceiling and burst times the governor would enforce; governor not written |
| Learned prediction of load and thermal headroom ("AI-assisted" governor) | SPECULATIVE; not built or simulated. A table-driven governor from the thermal model comes first and sets the baseline a learned one would have to beat |
| Always-on island for sensors and wake words | Specified; 8 mW budget in standby |
