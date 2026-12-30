# Power: battery, charging, delivery, budgets

Models and their results. Every load figure is an estimate; nothing here was measured on hardware.

| File | What it is |
|---|---|
| `power_budget.yaml` | Load by use case in milliwatts, each an estimate |
| `power_model.py` → `results/power.json` | Battery life per use case |
| `pdn/pdn_core_rail_revA.cir`, `revB.cir`, `revC.cir`, `pdn/pdn_sim.py` → `results/pdn.json`, `results/pdn_impedance.png` | Impedance of the big-core supply rail from regulator to die, in ngspice |
| `pdn/tps6287x_design.py` → `results/tps6287x_design.json` | The five core-rail regulators sized by their datasheet's procedure: compensation, capacitors, straps, checks |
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

## Core-rail regulators (`pdn/tps6287x_design.py` → `results/tps6287x_design.json`, `make regulators`)

Each of the SoC's five core rails has its own regulator on the board: a TI TPS6287x (TPS62870, 71
and 72 are the 6, 9 and 12 A members of one pin-compatible family in a 2.55 × 3.55 mm package) with
a 92 nH Coilcraft XEL4012 inductor, switching at 2.25 MHz from the battery rail. The script follows
the design procedure of the datasheet (TI SLVSGC5E, section 9.2). It first recomputes the
datasheet's own worked example and requires the printed results, then sizes each rail. It is the
one place the values are kept: the board generator, the loop model below and the device tree read
them from it.

| Rail | Part | Peak load (estimate) | RZ, CC | Output capacitance: nominal, least | Loop crossover, most to least capacitance | I²C |
|---|---|---:|---|---:|---:|---|
| VDD_BIG, 2 big cores | TPS62872 | 7 A | 1.5 kΩ, 3.9 nF | 341, 204 µF | 172–344 kHz | bus A, 0x41 |
| VDD_GPU | TPS62872 | 7 A | 1.1 kΩ, 5.6 nF | 263, 158 µF | 182–364 kHz | bus A, 0x40 |
| VDD_LIT, 6 small cores | TPS62871 | 4 A | 750 Ω, 10 nF | 209, 126 µF | 183–366 kHz | bus A, 0x43 |
| VDD_SOC | TPS62870 | 3 A | 360 Ω, 8.2 nF | 152, 91 µF | 183–365 kHz | bus B, 0x41 |
| VDD_AI, Lamina and the weight path | TPS62870 | 2 A | 0 Ω, 5.6 nF | 97, 58 µF | 187–373 kHz | bus B, 0x40 |

- **What is from the datasheet:** the equations, the part's transconductance, time constant,
  current limits and tolerances, the inductor, and the rule that the loop must cross below a quarter
  of the switching frequency (562.5 kHz).
- **What is estimated:** every load step and peak current (there is no silicon), and how much of a
  ceramic capacitor's value is left under bias, temperature and ageing (60% least, 120% most).
- **Checks, all passing:** enough capacitance to stay in regulation, the datasheet's 40 µF
  minimum, inductance in range, peak inductor current below the least current limit, the greatest
  current limit below the inductor's saturation current, load within rating, input in range.
- **One case not met:** if VDD_BIG's or VDD_GPU's whole load step vanished at once with the
  capacitors at their least, the datasheet's equation asks for 225 µF and 161 µF against 204 µF
  and 158 µF fitted. It is met when the load falls over 0.10 µs or longer (0.02 µs for the GPU).
  The transient model below puts the rise at 18–19 mV for that corner, inside the ±22.5 mV budget.
- **Loss at peak load:** 0.48 W in each 12 A part's FETs and inductor at 7 A, by typical resistances.

Start-up voltages come from a strap resistor on each part and are changed over I²C for voltage
scaling. Linux has a driver for the family (`drivers/regulator/tps6287x-regulator.c`).

## Core-rail delivery (`results/pdn.json`, `make pdn`)

Target 4.5 mΩ for a 5 A step and 3% ripple on a 0.75 V rail.

| Revision | Result |
|---|---|
| A (first sizing) | **Failed**: above target from 0.18 MHz; 48 mΩ resonance at 141 MHz |
| B (assumed 3-phase regulator, doubled bulk, more capacitors under the package, 400 nF on-die) | Meets the target up to 60.7 MHz; 12.3 mΩ peak at 92.6 MHz remains, to be damped in the package design |
| C (the board as designed: one TPS62872 and ten 22 µF capacitors in place of eight) | 3.66 mΩ at most up to 20 MHz; the same 12.3 mΩ peak at 92.6 MHz, which is set by the package and die, not the board |

The model uses lumped estimates for the package and die; it is a sizing exercise, not a sign-off.
The regulator is a resistance and an inductance here (for C: 1 ÷ loop gain, 2.26 mΩ, and the
1.75 nH that takes over at the loop's 206 kHz crossover); the droop study has the loop itself.

## Start-up droop (`results/droop_ramp.json`, `results/droop_loop.png`, `make droop`)

`pdn/droop_ramp.py` drives the network above with a 5 A load step in ngspice, with the regulator
modelled two ways:

1. **Lumped**, on revision B: an ideal source behind 1 mΩ and 1 nH, no control loop. Kept as the
   earlier result.
2. **With its control loop**, on revision C (`pdn/vrm_loop.py`): an averaged model of the TPS62872
   on this rail, sensing at the die. The loop gain and its integrator are the datasheet's (gain
   442 A/V, zero at 18.8 kHz); nothing is tuned.
   - **Assumed:** how fast the part's modulator makes the inductor current follow the command,
     because the datasheet gives no small-signal model. Two versions are run: fast (bandwidth of
     half the switching frequency, lag of one on-time) and slow (a quarter, and half a period).
   - **Corners:** nominal; least capacitance with the weakest loop (inductor +30%, time constant
     −30%); least capacitance with the strongest loop (the reverse).

Loop on this network:

| Corner | Crossover | Phase margin, fast / slow modulator | Gain margin, fast / slow |
|---|---:|---:|---:|
| Nominal | 202 kHz | 77° / 65° | 24 / 15 dB |
| Least capacitance, weakest loop | 183 kHz | 76° / 65° | 28 / 13 dB |
| Least capacitance, strongest loop | 597 kHz | 59° / **15°** | 17 / **3 dB** |

The last row is every tolerance at its limit at once. It crosses above the datasheet's 562.5 kHz
rule, which the datasheet's procedure allows because it adds tolerances as a root sum of squares.
Whether that corner is safe therefore rests on the modulator assumption: comfortable if fast, thin
if slow. The vendor's simulation model or a bench measurement would settle it; more capacitance or
a smaller RZ would remove the question at the cost of a deeper dip.

Deepest dip at the die, mV:

| Load start | Lumped (rev B) | **Nominal** | Least capacitance, weakest loop | Least capacitance, strongest loop |
|---|---:|---:|---:|---:|
| 5 A in one clock (0.1 ns) | 20.3 | **20.3** | 20.4 | 20.4 |
| `lamina_ramp` 8 × 4 clocks (0.11 µs) | 12.8 | **10.0** | 18.3 | 8.7 |
| `lamina_ramp` 8 × 128 clocks (3.4 µs) | — | **10.6** | 17.1 | 7.2 |
| `lamina_ramp` 8 × 512 clocks (13.7 µs) | — | **7.8** | 12.4 | 5.2 |
| `lamina_ramp` 32 × 128 clocks (13.7 µs), the default | — | **6.4** | 11.3 | 3.7 |

Fast modulator; the slow one changes each figure by at most 1.5 mV (worst 11.5 mV with the default
ramp, 19.3 mV with the short one).

With the loop there are two dips (`results/droop_loop.png`): the package resonance, within a few
nanoseconds (20.3 mV for an abrupt start), and the regulator's, one to two microseconds later while
its inductor current catches up (10.0 mV nominal, 18.3 mV at the weakest corner). A ramp shorter
than the 11 ns period of the 92.6 MHz resonance only removes the first. To reduce the second the
ramp has to be slower than the regulator, and 32 stairs beat 8 of the same length because each
stair is itself a small abrupt step. The 13.7 µs ramp costs 1,984 beat slots (6.6 µs) per start,
against a weight sweep of about 94 ms. The 14 mV of guard band it removes at nominal is about 3.7%
of the rail's dynamic power (2.4% at the weakest corner, where it removes 9 mV).

**Changed from the earlier study:** with an assumed three-phase regulator tuned to 200 kHz, the
default ramp gave 4.3 mV. With the chosen single-phase part it gives 6.4 mV, and 11.5 mV at the
worst corner. Every case stays inside the ±22.5 mV budget.

Also found: the battery's voltage (3.4 or 3.8 V) makes no difference, because a 5 A step never
drives the duty to its clamp; and ending a sweep at once overshoots by the same 20.3 mV fast and
10.0 mV slow (18.3–19.3 mV at the weakest corner), inside the budget at 0.75 V, so no ramp-down is
built. "Averaged" means no switching ripple. Ramped starts and di/dt limiting are prior art
(US 11,204,766 and others in `inventions/register.md`); the GPU's rail needs the same from its
vendor.

## Power management

| Mechanism | State |
|---|---|
| Per-cluster voltage and frequency scaling, per-core power gating | Specified (`architecture/soc-architecture.md`); the cores expose the power-down handshake |
| Energy-aware scheduling across the 2 + 6 cores | Mainline Linux feature; needs an energy model measured on silicon |
| Skin-temperature budget instead of junction-temperature throttling | The thermal model gives the sustained ceiling and burst times the governor would enforce; governor not written |
| Learned prediction of load and thermal headroom ("AI-assisted" governor) | SPECULATIVE; not built or simulated. A table-driven governor from the thermal model comes first and sets the baseline a learned one would have to beat |
| Always-on island for sensors and wake words | Specified; 8 mW budget in standby |
