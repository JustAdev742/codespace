# Prototype roadmap

What can be built, in what order, what each step proves and roughly what it costs. Steps are ordered
so that the cheapest experiment that could kill the idea comes first. Costs are estimates unless
marked; none is a quotation. Software milestones are in `operating-system/README.md` §6.

## Where the project stands

| Step | What exists | Evidence |
|---|---|---|
| P0 | **Simulation prototype (done).** A small SoC (RISC-V control core, emulated flash, weight carousel, Lamina NPU) runs firmware that streams real model weights from "flash" through the carousel into the NPU and checks every result against the golden model. Built with rev B's ternary path, the same firmware then runs two passes of ternary sweeps on a real Ternary Bonsai 8B slice: packed base-3 bytes striped over the four flash tracks, the unpacker, Lamina in scale-group mode and the FP16 scale stage, every FP32 result bit-exact. | `soc/run_proto.py`: PASS in Verilator and Icarus at five array sizes, 305,112 cycles for the default 4 rows × 2 lanes, with refills of the scale banks during a sweep and three aborted sweeps; 15 of 15 planted bugs caught (`verification/results/prototype_soc.json`) |
| P0 | **The same firmware on the XiangShan core (done).** The generated Kunminghu core replaces the small control core, with the weight path on its AXI bus. | `cpu/sim/run_xs_sim.py`: PASS in Verilator, 120,288 cycles, 32 of 32 results in each of 4 sweeps, and 2 sweeps aborted on purpose after which the block is idle and runs again (`verification/results/xiangshan_sim.json`) |
| P0 | **Verified boot to Linux in emulation (done).** | `firmware/tests/boot_linux.py`: 8/8 (`verification/results/linux_boot.json`) |
| P0 | **Linux driver against the RTL (done at prototype scale).** Linux in QEMU, every register access carried to a Verilator build of the weight path. | `drivers/run_driver_test.py`: 43/43 with bit-plane and ternary sweeps, scale refill during a sweep and recovery by abort; 17 planted faults caught (`verification/results/linux_driver.json`) |
| P0 | **Flash-management core against a NAND simulator (done).** | `operating-system/flash/run_tests.py`: 12/12 on 5 seeds, 8 planted faults caught (`verification/results/flash_ftl.json`) |
| P0 | **Mechanical model (done).** Every part as a solid, no interference; STEP file. | `mechanical/build_cad.py` (`verification/results/mechanical.json`) |
| P0 | **Main board placed and rule-checked (done); routed by machine as a study (done): 99.3% of connections, every rail joined to its regulator, no DRC violations besides the 20 open connections (eight NAND control pins and the 1.8 V regulator's feedback among them), NAND byte lanes delay-matched to 1.6–16.6 ps (3 ps needed; the PHY's per-bit deskew takes the rest), the core rails' DC drop checked, no impedance work.** | `motherboard/gen/check.py`, `make route`, `make ir-drop` (`verification/results/motherboard.json`, `motherboard_routing.json`, `nand_length_matching.json`, `motherboard_ir_drop.json`) |
| P0 | **FPGA fit of the prototype SoC.** Place-and-route only; nothing was loaded on a board. | Section "FPGA fit" below |
| P0 | **Rev B ternary path in simulation (done).** Base-3 weight bytes decoded by `strata_trit_unpack` into Lamina with scale groups, then the FP16 scale stage `lamina_scale` (one FP32 rounding per output), on real Ternary Bonsai 8B weights and scales; a start-up current ramp for the weight stream, sized against a modelled regulator loop. The path is also inside the simulation prototype above. | `memory/tb/run_trit_tb.py`, `npu/tb/run_scale_tb.py`, `npu/tb/run_ramp_tb.py`: PASS in Verilator and Icarus (`verification/results/trit_path.json`, `scale_stage.json`, `lamina_ramp.json`); `power/results/droop_ramp.json` |

No hardware exists. Everything from P1 on needs equipment this project does not have.

## Steps

| Step | Build | Proves | Exit criterion | Cost (estimate) |
|---|---|---|---|---|
| **P1** | **NAND characterisation rig.** Raw 3D-NAND packages on a small FPGA board with an ONFI interface. | The one physical unknown: SLC-mode page read time, read disturb under full-block sequential reads, retention after disturb. | A measured reads-per-block limit for the candidate die, with error-rate curves per bit position. **Go/no-go for the weight tier:** the model needs about 10⁶ reads per block for a 13-year life; at 10⁵ it is 1.3 years and the tier is redesigned or dropped (`verification/results/memory_tier_model.json`). | US$10–30 k, 2–3 months |
| P2 | Prototype SoC on an FPGA board with a real NAND daughter card replacing the flash emulator, and rev B's trit unpacker between carousel and Lamina. | The carousel against real flash timing and real bit errors; scrub accounting. | Golden-model match over 10⁶ sweeps including injected and natural bit errors. | A few thousand dollars on top of P1 |
| P3 | Large-FPGA platform: a Nanhu-class XiangShan core, carousel, Lamina (8 rows × 2–4 lanes), NAND card, DRAM, Linux. | The software stack: kernel drivers, runtime, a small language model generating text with weights served from flash. Token rate and I/O energy against the model. | A 1–3 billion-parameter model generates correct text; measured sweeps per second within 30% of the model's prediction for the platform. | US$10–50 k |
| P4 | Thermal mock-up: machined mid-frame, vapour chamber, heater die, battery blank, glass. | `thermal/thermal_sim.py`: the 2.9 W sustained figure at 43 °C skin. | Measured skin temperature within 2 °C of the model at 2, 3 and 4 W. | US$5–15 k |
| P5 | 28 nm shuttle test chip, about 10 mm²: Lamina tile, carousel, trit unpacker, compressor, NAND channel logic. | Energy per operation, timing, area of the project's own blocks in silicon. | Measured energy per lane-bit against the 20 fJ assumption (scaled for node). | **€93 k of shuttle silicon (Europractice 2026 list price: 10,609 + 90 × 919 = 93,319)** plus packaging, boards and tools |
| P6 | Routed main board with a merchant RISC-V or development module standing in for the S1, real PMICs, display, cameras, modem module. | Board, power delivery, antennas, display and camera paths, mechanical fit. | Power-rail impedance and signal integrity measured against `power/pdn` and `motherboard/si`. | US$150–400 k |
| P7 | 16/12 nm shuttle chip with a Nanhu-class core and NAND channel PHY. | Core integration and the analogue interface on a FinFET node. | Linux boots; NAND channel at target rate. | About €285 k of shuttle silicon (list price arithmetic) plus the rest |
| P8 | Full S1 on N4P (rev B; N6 in rev A) and the scenario-A engineering build of 100 phones. | The product. | Boot ROM to Android on silicon. | US$150–400 M programme (`research/04-process-and-silicon-cost.md`) |

P1 to P5 together cost well under one million dollars and settle the memory architecture's central
claims: NAND read disturb (P1), the streamer on real flash (P2), the software stack and token rate
(P3), the sustained-power figure (P4) and the energy of the project's own blocks in silicon (P5).
The board (P6), core integration with the NAND channel at full rate (P7), and the SoC's frequency
and area on N6 (P8) are settled only by the later steps. P8 is a different order of commitment and
should not start before P1 to P5 pass.

## FPGA fit of the prototype SoC

Open-source flow (Yosys `synth_ecp5`, nextpnr), target Lattice ECP5 LFE5U-85F (83,640 LUT4),
25 MHz constraint. Result files: `verification/results/prototype_soc_fpga.json` (`make fpga`) and
`prototype_soc_fpga_8x2.json` (`make fpga-large`) and `prototype_soc_fpga_8x2_ternary.json`
(`make fpga-large-ternary`). Each run first simulates the same configuration
in both simulators.
**No bitstream was loaded on hardware**; this shows the design fits and meets timing in the tools.

| NPU rows × lanes | RTL revision | Synthesis | Place and route |
|---|---|---|---|
| **4 × 2 with the ternary path** | **Current: rev B.1 unpacker, abort, scale refill during a sweep, a register in front of Lamina, the scale stage's factor and scale picked a clock ahead** | 29,813 LUT4, 4,399 carry cells, 6,126 flip-flops, 50 block RAMs, 6 multiplier blocks | **Routed: 43,507 of 83,640 LUT4 (52%; 55% of logic cells); 32.1 MHz against the 25 MHz target.** The default router took 5.8 minutes; slowest path: the scale stage's FP32 conversion (31.2 ns, 19.3 of it routing) |
| 4 × 2 with the ternary path | Abort and scale refill, before those two registers | 29,478 LUT4, 4,415 carry cells, 816 RAM cells (16 × 4), 5,868 flip-flops, 50 block RAMs, 6 multiplier blocks | Routed: 43,204 of 83,640 LUT4 (52%; 55% of logic cells); 30.6 MHz against the 25 MHz target. The default router took 7.3 minutes |
| 4 × 2 with the ternary path | Rev B.1 unpacker, before the abort and the refill | 29,427 LUT4, 4,383 carry cells, 816 RAM cells (16 × 4), 5,856 flip-flops, 50 block RAMs, 6 multiplier blocks | Routed: 43,089 of 83,640 LUT4 (52%; 55% of logic cells); 31.7 MHz against the 25 MHz target. The default router took 12.6 minutes |
| **8 × 2 with the ternary path** (the product's row count) | **Current, as the first row** | 36,819 LUT4, 7,640 carry cells, 9,605 flip-flops, 59 block RAMs, 10 multiplier blocks | **Routed: 58,627 of 83,640 LUT4 (70%; 76% of logic cells); 26.6 MHz against the 25 MHz target**, a margin of 6%. `router2`, 4.6 minutes; placement 4.9 minutes; slowest path: the scale stage's multiply-accumulate from the registered scale (37.7 ns, 27.2 of it routing) |
| 8 × 2 with the ternary path | The register in front of Lamina, scale select not yet registered | 36,837 LUT4, 7,640 carry cells, 9,605 flip-flops, 59 block RAMs, 10 multiplier blocks | Routed: 58,645 LUT4 (70%; 76% of logic cells); **24.9 MHz, 0.3% short of the 25 MHz target.** Slowest path: the scale stage's step counter, through the multiplexer that picks each unit's scale, into the multiplier (40.1 ns, 29.5 of it routing) |
| 8 × 2 with the ternary path | Abort and scale refill, before both registers | 36,389 LUT4, 7,656 carry cells, 9,090 flip-flops, 59 block RAMs, 10 multiplier blocks | Routed: 58,229 LUT4 (70%; 76% of logic cells); **24.7 MHz, short of the 25 MHz target.** A carousel FIFO read, two stream multiplexers and Lamina's add tree in one clock path |
| 8 × 2 with the ternary path | Rev B.1 unpacker, before the abort and the refill | 36,282 LUT4, 7,624 carry cells, 1,088 RAM cells, 9,077 flip-flops, 59 block RAMs, 10 multiplier blocks | Routed: 58,058 of 83,640 LUT4 (69%; 75% of logic cells); 25.3 MHz against the 25 MHz target, a margin of 1%. `router2`, 4.6 minutes; placement 10 minutes |
| 4 × 2 with the ternary path | Unpacker before rev B.1 | 40,208 LUT4, 6,534 carry cells, 560 RAM cells (16 × 4), 7,380 flip-flops, 18 block RAMs, 6 multiplier blocks | Routed: 56,636 of 83,640 LUT4 (68%; 72% of logic cells); 26.2 MHz against the 25 MHz target. The default router took 12.5 minutes |
| 4 × 2 with the ternary path | Scale stage multiplying, adding and converting to FP32 in one clock | 39,814 LUT4, 6,534 carry cells, 7,227 flip-flops, 18 block RAMs | Routed at 67%, but 17.0 MHz: that one-clock path took 58.7 ns |
| 4 × 2 with the ternary path | Unpacker's constant multiplies written with `*` | 31,768 LUT4, 518 multiplier blocks | **Failed:** synthesis put the 512 multiplies by 171 on multiplier blocks, 518 against the device's 156 |
| 4 × 2, bit-plane path only | Before the ternary path (run on 2026-12-15) | 14,493 LUT4, 544 RAM cells (16 × 4), 3,515 flip-flops, 17 block RAMs | Routed: 25,231 of 83,640 LUT4 (30%); 37.8 MHz against the 25 MHz target |
| **8 × 2** (the product's row count), bit-plane path only | **Current** | 23,427 LUT4, 6,713 carry cells, 800 RAM cells, 5,602 flip-flops, 24 block RAMs | **Routed: 41,653 of 83,640 LUT4 (50%; 55% of logic cells); 31.7 MHz against 25 MHz.** `router2`, 5.7 minutes; placement 1.6 minutes; slowest path: from the NPU's chunk register into its activation store (31.5 ns, 24.2 of it routing) |
| 8 × 2, bit-plane path only | Before the abort and the register in front of Lamina | 24,243 LUT4, 6,713 carry cells, 800 RAM cells, 5,083 flip-flops, 24 block RAMs | **Routed: 42,469 of 83,640 LUT4 (51%); 28.9 MHz against 25 MHz.** Needs nextpnr's `router2` (132 s): on the first run the default router had not finished after 20 minutes of routing |
| 8 × 2 with the ternary path | Unpacker before rev B.1 | 51,694 LUT4, 9,902 carry cells, 11,628 flip-flops, 27 block RAMs, 10 multiplier blocks | **Did not fit:** packed to 82,662 of 83,640 logic cells (99%); the placer was stopped after 4 minutes, still far from a legal placement |
| 8 × 4 | Current | 36,845 LUT4, 12,549 carry cells, 1,056 RAM cells, 7,190 flip-flops, 24 block RAMs | **Does not route.** It packs to 92% of the logic cells; the default router was far from finishing after 19 minutes of routing, and `router2` stalled at about 19,000 overused wires after 20 passes and was stopped. This size passes in simulation; on an FPGA it needs a larger device |
| 4 × 2 | Single-tree add unit, memories still in flip-flops | 67,911 LUT4, 36,277 flip-flops, 17 block RAMs | 90% of the LUT4s; stopped when the synthesis log showed the cause |
| 1 × 2 | First | 35,229 LUT4, 22,812 flip-flops, 11 block RAMs | Routed at 49% of the LUT4s but only 4.8 MHz |
| 2 × 2 | First | 51,932 LUT4, 27,300 flip-flops, 13 block RAMs | Not finished: stopped by this environment's time limit after about 70 minutes |
| 4 × 2 | First | 85,470 LUT4, 36,276 flip-flops, 17 block RAMs | **Failed:** 103,832 of 83,640 logic cells (124%) |

The rev B ternary path (the unpacker with its gearbox, and the FP16 scale stage) is built into the
4 × 2 configuration, and it took two fixes to fit. Written with `*`, the unpacker's 512 multiplies
by 171 went onto multiplier blocks, 518 against the device's 156; written as shifts and adds they
map to logic. The scale stage multiplied, added into its 76-bit accumulator and converted to FP32
in one clock, 58.7 ns; the conversion now has a clock of its own, as the chip's 3.3 ns clock would
also want (no timing analysis has been run for its process).
With that unpacker the slowest path was a carousel FIFO read through its four chained divisions by 3
into its slot buffer (38.2 ns), and the path added about 31,000 to the LUT4 count, most of it the
64-byte-a-clock decode, so at 8 rows it packed to 99% of the device and did not fit.

Rev B.1 (December 2026) rebuilds the unpacker to fit: each byte is decoded by a 256-entry table,
two tables to a block RAM, with a register after the decode, and the slot buffer is eight banks
written in place instead of a shifting register (84,300 NAND2 equivalents against 129,800 as chip
logic). It passes `make trit` and `make soc`, and both ternary builds were placed and routed again
with it on 2026-12-16. At 4 × 2 the design went from 72% of the logic cells to 55% and from 26.2 to
31.7 MHz; the slowest path is now inside the scale stage. At 8 × 2, the product's row count, it
fit: 75% of the logic cells and 25.3 MHz against the 25 MHz target, a margin of 1%. Its slowest
path (39.5 ns, 31.3 ns of it routing) ran from a carousel FIFO's read pointer through the FIFO
memory and the unpacker's input multiplexer into the NPU's add unit.

The abort and the scale refill during a sweep, added the same day, cost that margin: the 8 × 2
build gave 24.7 MHz, with a carousel FIFO read, two stream multiplexers and Lamina's add tree in
one clock path. Two registers restored it, and neither changes what any port sees in any clock:

1. A register between the stream multiplexers and Lamina (`soc/rtl/strata_periph.v`), the step
   the slowest path above called for. With it the build gave 24.9 MHz, 0.3% short, and the slowest
   path had moved into the scale stage: from its step counter through the multiplexer that picks
   each multiply unit's scale and factor into the multiplier (40.1 ns, 29.5 ns of it routing).
2. In the scale stage (`npu/rtl/lamina_scale.v`), each unit's factor and scale are now picked a
   clock ahead and registered, so no multiplexer sits in front of the multiplier. Its tests give
   the same results in the same clocks as before, with two more planted bugs for the new
   registers; in the 45 nm library its flip-flop count is unchanged and its area grows 0.4%.

With both, the 8 × 2 build reaches 26.6 MHz in 76% of the logic cells, a 6% margin, and the 4 × 2
build 32.1 MHz in 55%. The slowest paths are now the scale stage's multiply-accumulate from the
registered scale (8 × 2, 37.7 ns) and its FP32 conversion (4 × 2, 31.2 ns); in both most of the
delay is routing. Place and route is not deterministic to a few per cent (see below), so the 6%
margin is a margin, not a guarantee.

The 8 × 2 build without the ternary path was run again on the current RTL: 31.7 MHz in 50% of the
LUTs, where the runs before the register in front of Lamina gave 28.9, 26.8 and 28.6 MHz. Some of
that gain may be place and route's own spread, which is a few per cent from run to run; the 8 × 4
row was not run again.

What the failed attempts found, in order of effect:

1. **Memories built from flip-flops.** The carousel FIFOs and the NPU's activation store were
   written so that synthesis could not recognise them as memories (the FIFO wrote its storage
   inside an asynchronously reset block; the activation store had 32 read addresses into one
   array). About 33,000 flip-flops and their read multiplexers resulted. Both are now one-write,
   one-read memories and map to RAM cells. An earlier revision of this page blamed the adders
   for the size; the synthesis log showed that was wrong.
2. **The add unit.** One balanced tree in place of two gated chains (`npu/README.md`).
3. **A script fault.** With one NPU row the weight image is four times longer and overran the
   emulated flash, so the 1 × 2 run failed in simulation. The flash is now sized from the
   configuration, and `soc/run_proto.py` simulates four other array sizes on every run.

Without the ternary path the critical path used to run from a FIFO read pointer through the RAM
read and the add tree to the first pipeline register. The register in front of Lamina now splits
it, and the slowest path runs from the NPU's chunk register into its activation store (31.5 ns,
24.2 ns of it routing).

What this means for P2 and P3: an ECP5-85F is enough for the carousel, the control core and an
8-row, 2-lane engine, the product's row count, with the ternary path at 25 MHz (76% of the logic
cells) or without it. Four lanes at eight rows, a XiangShan core or DRAM need the larger device P3
already assumes. No board was priced or selected.
