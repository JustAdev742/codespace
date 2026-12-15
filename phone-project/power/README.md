# Power: battery, charging, delivery, budgets

Models and their results. Every load figure is an estimate; nothing here was measured on hardware.

| File | What it is |
|---|---|
| `power_budget.yaml` | Load by use case in milliwatts, each an estimate |
| `power_model.py` → `results/power.json` | Battery life per use case |
| `pdn/pdn_core_rail_revA.cir`, `revB.cir`, `pdn/pdn_sim.py` → `results/pdn.json`, `results/pdn_impedance.png` | Impedance of the big-core supply rail from regulator to die, in ngspice |
| `pdn/droop_ramp.py`, `pdn/vrm_loop.py` → `results/droop_ramp.json`, `results/droop_loop.png` | Droop on a compute start, with the regulator lumped and with its control loop; sizes `npu/rtl/lamina_ramp.v` |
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

## Start-up droop (rev B, `results/droop_ramp.json`, `results/droop_loop.png`, `make droop`)

`pdn/droop_ramp.py` drives revision B of the network above with a 5 A load step in ngspice, with
the regulator modelled two ways:

1. **Lumped**, as in the impedance model: an ideal source behind 1 mΩ and 1 nH, no control loop.
2. **With its control loop** (`pdn/vrm_loop.py`): an averaged 3-phase buck with remote sense at
   the die, a PI voltage loop, an inner current loop (600 kHz), a 0.1 µs modulator delay and a duty
   clamp. Its values (0.24 µH and 30 mΩ per phase, 2.4 MHz, 18 A limit) are assumptions typical of
   a phone PMIC buck, not a chosen part. The loop gain is tuned in an AC run to cross unity at 100,
   200 or 300 kHz; at 200 kHz the phase margin is 57° and the gain margin 20 dB.

Deepest dip at the die, mV:

| Load start | Lumped | Loop 100 kHz | **Loop 200 kHz** | Loop 300 kHz |
|---|---:|---:|---:|---:|
| 5 A in one clock (0.1 ns) | 20.3 | 22.0 | **20.3** | 20.3 |
| `lamina_ramp` 8 × 4 clocks (0.11 µs) | 12.8 | 22.0 | **12.2** | 9.2 |
| `lamina_ramp` 8 × 128 clocks (3.4 µs) | — | 21.0 | **11.3** | 7.2 |
| `lamina_ramp` 8 × 512 clocks (13.7 µs) | — | 15.3 | **5.8** | 3.6 |
| `lamina_ramp` 32 × 128 clocks (13.7 µs), now the default | — | 14.1 | **4.3** | 2.2 |

With the loop there are two dips (`results/droop_loop.png`): the package resonance, within a few
nanoseconds (20.3 mV for an abrupt start), and the regulator's, about a microsecond later while its
inductor current catches up (12.2 mV at 200 kHz, close to ΔI ÷ (2π f_c C) with the 297 µF on the
rail). A ramp shorter than the 11 ns period of the 92.6 MHz resonance only removes the first. To
remove the second the ramp has to be slower than the regulator, and 32 stairs beat 8 of the same
length because each stair is itself a small abrupt step. The 13.7 µs ramp costs 1,984 beat slots
(6.6 µs) per start, against a weight sweep of about 94 ms. At 200 kHz the 16 mV of guard band it
removes is about 4.2% of the rail's dynamic power (2.2% for the short ramp); with a 100 kHz
regulator the short ramp removes nothing at all.

Also found: the battery's voltage (3.4 or 3.8 V) makes no difference, because a 5 A step never
drives the duty to its clamp; and ending a sweep at once overshoots by the same 20.3 mV fast and
12.2 mV slow, harmless at 0.75 V, so no ramp-down is built. "Averaged" means no switching ripple
and no imbalance between phases. The figures move with the chosen PMIC's real loop, which is why
three crossovers are shown; the earlier lumped figures are kept in the same file. Ramped starts and
di/dt limiting are prior art (US 11,204,766 and others in `inventions/register.md`); the GPU's
rail needs the same from its vendor.

## Power management

| Mechanism | State |
|---|---|
| Per-cluster voltage and frequency scaling, per-core power gating | Specified (`architecture/soc-architecture.md`); the cores expose the power-down handshake |
| Energy-aware scheduling across the 2 + 6 cores | Mainline Linux feature; needs an energy model measured on silicon |
| Skin-temperature budget instead of junction-temperature throttling | The thermal model gives the sustained ceiling and burst times the governor would enforce; governor not written |
| Learned prediction of load and thermal headroom ("AI-assisted" governor) | SPECULATIVE; not built or simulated. A table-driven governor from the thermal model comes first and sets the baseline a learned one would have to beat |
| Always-on island for sensors and wake words | Specified; 8 mW budget in standby |
