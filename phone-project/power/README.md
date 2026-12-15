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

### Rev B (`results/power_revb.json`, `make power-revb`)

The same model with rev B's SoC loads scaled by 0.75 (N4P, foundry claims derated) and the ternary
8B model streaming from the flash tier:

| Use | Load (W) | Hours, rev B | Hours, rev A |
|---|---:|---:|---:|
| Reading and browsing, 60 Hz | 1.01 | 20.6 | 19.0 |
| Video playback, 1080p | 0.80 | 26.3 | 24.9 |
| Video call on 5G | 2.34 | 8.9 | 8.4 |
| 4K60 recording | 2.26 | 9.2 | 8.2 |
| Gaming at the thermal ceiling | 4.60 | 4.5 | 4.5 |
| Continuous generation, ternary 8B from the flash tier | 2.50 | 8.4 | 7.7 |

Gaming runs at the same thermal ceiling, so its battery life does not change; rev B does an
estimated 1.4–1.6× more GPU work within it. One weight sweep costs about 0.27 J for the whole phone
(0.75 J in rev A with a 4-bit model); a charge is about 320,000 sweeps.

## Core-rail delivery (`results/pdn.json`)

Target 4.5 mΩ for a 5 A step and 3% ripple on a 0.75 V rail.

| Revision | Result |
|---|---|
| A (first sizing) | **Failed**: above target from 0.18 MHz; 48 mΩ resonance at 141 MHz |
| B (3-phase regulator with higher loop bandwidth, doubled bulk, more capacitors under the package, 400 nF on-die) | Meets the target up to 60.7 MHz; 12.3 mΩ peak at 92.6 MHz remains, to be damped in the package design |

The model uses lumped estimates for the package and die; it is a sizing exercise, not a sign-off.

## Start-up droop (rev B, `results/droop_ramp.json`, `make droop`)

`pdn/droop_ramp.py` drives revision B of the network above with a 5 A load step of different rise
times in an ngspice transient:

| Rise time | Droop (mV) |
|---|---:|
| 0.1 ns (one clock) | 20.3 |
| 1 ns | 20.1 |
| 3 ns | 18.5 |
| 10–300 ns | 12.7–12.8 |
| 1 µs | 12.2 |
| `npu/rtl/lamina_ramp.v`: 8 steps of 4 clocks at 300 MHz (107 ns) | 12.8 |

A start slower than the period of the 92.6 MHz resonance (about 11 ns) does not excite it; after
that the droop is set by the regulator and bulk capacitance, which the model has only as lumped
parts with no control loop. The 7.5 mV of guard band no longer needed is about 2% of the rail's
dynamic power; the ramp costs 14 beat slots per start. Ramped starts and di/dt limiting are prior
art (US 11,204,766 and others in `inventions/register.md`); the GPU's rail needs the same from its
vendor.

## Power management

| Mechanism | State |
|---|---|
| Per-cluster voltage and frequency scaling, per-core power gating | Specified (`architecture/soc-architecture.md`); the cores expose the power-down handshake |
| Energy-aware scheduling across the 2 + 6 cores | Mainline Linux feature; needs an energy model measured on silicon |
| Skin-temperature budget instead of junction-temperature throttling | The thermal model gives the sustained ceiling and burst times the governor would enforce; governor not written |
| Learned prediction of load and thermal headroom ("AI-assisted" governor) | SPECULATIVE; not built or simulated. A table-driven governor from the thermal model comes first and sets the baseline a learned one would have to beat |
| Always-on island for sensors and wake words | Specified; 8 mW budget in standby |
