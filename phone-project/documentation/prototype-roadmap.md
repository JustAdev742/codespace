# Prototype roadmap

What can be built, in what order, what each step proves and roughly what it costs. Steps are ordered
so that the cheapest experiment that could kill the idea comes first. Costs are estimates unless
marked; none is a quotation. Software milestones are in `operating-system/README.md` §6.

## Where the project stands

| Step | What exists | Evidence |
|---|---|---|
| P0 | **Simulation prototype (done).** A small SoC (RISC-V control core, emulated flash, weight carousel, Lamina NPU) runs firmware that streams real model weights from "flash" through the carousel into the NPU and checks every result against the golden model. | `soc/run_proto.py`: PASS in Verilator and Icarus, 60,738 cycles (`verification/results/prototype_soc.json`) |
| P0 | **Verified boot to Linux in emulation (done).** | `firmware/tests/boot_linux.py`: 8/8 (`verification/results/linux_boot.json`) |
| P0 | **Main board placed and rule-checked (done); not routed.** | `motherboard/gen/check.py` (`verification/results/motherboard.json`) |
| P0 | **FPGA fit of the prototype SoC.** Place-and-route only; nothing was loaded on a board. | Section "FPGA fit" below |

No hardware exists. Everything from P1 on needs equipment this project does not have.

## Steps

| Step | Build | Proves | Exit criterion | Cost (estimate) |
|---|---|---|---|---|
| **P1** | **NAND characterisation rig.** Raw 3D-NAND packages on a small FPGA board with an ONFI interface. | The one physical unknown: SLC-mode page read time, read disturb under full-block sequential reads, retention after disturb. | A measured reads-per-block limit for the candidate die, with error-rate curves per bit position. **Go/no-go for the weight tier:** the model needs about 10⁶ reads per block for a 13-year life; at 10⁵ it is 1.3 years and the tier is redesigned or dropped (`verification/results/memory_tier_model.json`). | US$10–30 k, 2–3 months |
| P2 | Prototype SoC on an FPGA board with a real NAND daughter card replacing the flash emulator. | The carousel against real flash timing and real bit errors; scrub accounting. | Golden-model match over 10⁶ sweeps including injected and natural bit errors. | A few thousand dollars on top of P1 |
| P3 | Large-FPGA platform: a Nanhu-class XiangShan core, carousel, Lamina (8 rows × 2–4 lanes), NAND card, DRAM, Linux. | The software stack: kernel drivers, runtime, a small language model generating text with weights served from flash. Token rate and I/O energy against the model. | A 1–3 billion-parameter model generates correct text; measured sweeps per second within 30% of the model's prediction for the platform. | US$10–50 k |
| P4 | Thermal mock-up: machined mid-frame, vapour chamber, heater die, battery blank, glass. | `thermal/thermal_sim.py`: the 2.9 W sustained figure at 43 °C skin. | Measured skin temperature within 2 °C of the model at 2, 3 and 4 W. | US$5–15 k |
| P5 | 28 nm shuttle test chip, about 10 mm²: Lamina tile, carousel, compressor, NAND channel logic. | Energy per operation, timing, area of the project's own blocks in silicon. | Measured energy per lane-bit against the 20 fJ assumption (scaled for node). | **€95 k of shuttle silicon (Europractice 2026 list price, verified arithmetic)** plus packaging, boards and tools |
| P6 | Routed main board with a merchant RISC-V or development module standing in for the S1, real PMICs, display, cameras, modem module. | Board, power delivery, antennas, display and camera paths, mechanical fit. | Power-rail impedance and signal integrity measured against `power/pdn` and `motherboard/si`. | US$150–400 k |
| P7 | 16/12 nm shuttle chip with a Nanhu-class core and NAND channel PHY. | Core integration and the analogue interface on a FinFET node. | Linux boots; NAND channel at target rate. | About €285 k of shuttle silicon (list price arithmetic) plus the rest |
| P8 | Full S1 on N6 and the scenario-A engineering build of 100 phones. | The product. | Boot ROM to Android on silicon. | US$150–400 M programme (`research/04-process-and-silicon-cost.md`) |

P1 to P5 together cost well under one million dollars and settle every technical claim the
architecture rests on. P8 is a different order of commitment and should not start before they pass.

## FPGA fit of the prototype SoC

Open-source flow (Yosys `synth_ecp5`, nextpnr), target Lattice ECP5 LFE5U-85F, 25 MHz constraint.
Result file: `verification/results/prototype_soc_fpga.json`.

| Configuration (NPU rows × lanes) | Synthesis | Place and route |
|---|---|---|
| 4 × 2, original two-tree add unit | 85,470 LUT4, 36,276 flip-flops, 17 block RAMs | **Failed:** needs 103,832 of 83,640 logic cells (124%) |
| 2 × 2, original add unit | 51,932 LUT4, 27,300 flip-flops, 13 block RAMs | **Not finished:** stopped by this environment's time limit after about 70 minutes |
| 1 × 2, original add unit | — | Running when this revision was committed; result in the file above |
| With the single-tree add unit (`npu/rtl/lamina_dot64.sv`, about a quarter of the size) | — | To be re-run |

The NPU's select-and-add trees dominate: an ECP5 has no fast wide adders to map them to. A product
FPGA prototype (P3) would use a larger device. No bitstream was loaded on hardware.
