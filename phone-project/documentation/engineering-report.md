# Strata One — engineering report

Date: 2026-12-15. This report states what was designed, what was built and tested, what the tests
showed, and what remains unproven. Confidence labels: VERIFIED (demonstrated here or supported by
reliable evidence), IMPLEMENTABLE, EXPERIMENTAL, RESEARCH, SPECULATIVE.

## 1. Bottom line

- **No hardware exists.** Everything "verified" below was verified in simulation, emulation, or by
  rule checks on design files. No chip, board or phone was made; no supplier was asked for a price.
- **The phone does not beat a 2026 flagship in CPU or GPU speed and is not claimed to.** The open
  XiangShan core that has silicon behind it is several times slower single-threaded than current
  flagship cores. The platform is designed to win on memory cost for on-device AI, sustained (not
  burst) performance, repairability and software lifetime.
- **The memory architecture is the contribution, and its novelty is narrower than hoped.** Serving
  language-model weights from flash is published work (2023–2026). What this project adds is a
  phone-scale design built from commodity parts, verified RTL for the streamer and the engine it
  feeds, measurements on real weights and real memory pages, and a quantified account of the one
  physical unknown — NAND read disturb — that decides whether it works. No new memory cell is proposed.
- **It is not cheap in absolute terms.** The model puts large-scale manufacturing cost at about
  US$467 per phone (envelope 352–866), of which memory and storage are 43% at December 2026 prices.
  The architecture's saving against keeping the same model in DRAM is about US$88 per phone. The
  custom SoC costs about US$21 to make and US$150–400 million to create.
- **Rev B (§11) is faster and, in one configuration, cheaper.** Ternary weights decoded in the
  flash stream raise the modelled weight-sweep rate of an 8-billion-parameter model from 4.07 to
  10.6 per second and bring a 27-billion-parameter model to 3.1; N4P and a GPU 1.5× wider at lower
  clock give an estimated 1.4–1.6× sustained GPU throughput at the same 2.9 W; a value configuration
  (6 GB DRAM, 256 GB flash) costs about US$390 against rev A's US$467. Rev B with rev A's memory
  costs US$472, because N4P wafers cost more.
- **The cheapest experiment that could kill the idea costs about US$10–30 thousand** (a NAND
  characterisation rig) and is the recommended next step.
- **Most of what could be finished without a factory, a laboratory or a licence has been done**
  (§4, §10): the processor core runs the firmware in simulation, a Linux
  driver drives the RTL, flash-management software passes power-cut and wear tests against a NAND
  simulator, a mechanical model of the whole phone has no interference, the board is routed by
  machine to 99.3% of its connections with every rail joined to its regulator, and the gain from the
  NPU's lanes is measured. §10 lists what is still missing: what cannot be done here, and two pieces
  of software work that could be.

## 2. Deliverables requested and where they are

| Requested | Where | State |
|---|---|---|
| Complete smartphone architecture | `architecture/system-architecture.md`, 8 decision records in `architecture/adr/` | Complete on paper |
| Custom processor design | `architecture/soc-architecture.md`, `cpu/README.md`, `cpu/sim/`, `operating-system/strata-s1.dtsi` | Architecture and block inventory; CPU foundation elaborated from source and simulated with the project's weight path on its bus; no full SoC RTL (no GPU, memory controller, display, modem interface) |
| GPU and AI accelerator strategy | `gpu/strategy.md` (licensed, no API claimed); `npu/` (own RTL) | GPU: strategy only. NPU: verified RTL |
| Innovative memory architecture | `memory/strata-architecture.md`, `memory/rtl`, `memory/model` | Architecture, verified RTL for two blocks, models, measurements |
| Complete motherboard design | `motherboard/` (KiCad 9 project generated from one design description) | Schematic complete at net level, board placed and rule-checked; a machine-routed copy makes 99.3% of the connections with no design-rule violations and every rail joined to its regulator, but 20 pins are open (a board made from it would not work), the NAND lanes are matched to 1.6–16.6 ps where 3 ps is needed, impedance is not controlled, and of current only the core rails' DC drop is checked |
| Battery and cooling design | `thermal/`, `power/`, `research/06-battery-thermal-display-camera.md` | Models with results; unvalidated against hardware |
| Software and firmware strategy | `operating-system/README.md`, `firmware/`, `drivers/`, `operating-system/flash/` | Boot chain runs to Linux in QEMU; one S1 driver written and tested against the RTL; flash-management core written and tested against a simulator; the other drivers are not written |
| Physical design | `mechanical/` (generated CadQuery model, STEP file), `documentation/figures/` | Space-claim model with interference, envelope, height and mass checks; no industrial design |
| Engineering source files | RTL, testbenches, firmware, models, generators (see §4) | In repository, reproducible with `make` |
| Simulation and verification results | `verification/results/`, `power/results/`, `thermal/results/`, `motherboard/si/results/` | §4 |
| Realistic manufacturing BOM | `manufacturing/bom/mainboard_bom.csv` (94 lines), `manufacturing/results/cost_model.json` | Parts are classes, not selected part numbers, except standard passives |
| Cost breakdown | `manufacturing/cost-breakdown.md`, three scenarios | 65% of the large-scale total rests on estimates |
| Prototype roadmap | `documentation/prototype-roadmap.md` | Complete |
| Inventions and validation status | `inventions/register.md` | §5 |

## 3. The platform in one page

| | Choice | Confidence |
|---|---|---|
| SoC | "Strata S1", TSMC N6 class, about 72 mm² (budget) | IMPLEMENTABLE; area unverified |
| CPU | 2 × XiangShan Kunminghu V2 + 6 × Nanhu V5, RVA23 | IMPLEMENTABLE; frequency on N6 unknown |
| GPU | Licensed PowerVR B-series class with the open Mesa driver | IMPLEMENTABLE; **no Vulkan or OpenGL ES conformance claimed** |
| NPU | "Lamina": bit-plane streaming engine, 8 rows × 32 lanes, no multipliers | EXPERIMENTAL; RTL verified |
| Memory | "Strata" tiers: 12 MB shared SRAM pool; 8 GB LPDDR5X; compressed pages in software; weights in SLC-mode raw NAND on 8 SoC-driven channels (19.2 GB/s modelled); user storage on the same dies | Tiers S, D, C: IMPLEMENTABLE. Weight tier: EXPERIMENTAL, disturb physics RESEARCH |
| Secure boot | Hash-based signatures (RFC 8554) from a 4.7 KB mask ROM | VERIFIED in emulation |
| Board | 56 × 69 mm, 10-layer any-layer HDI, 539 parts, modules on connectors | Placed and checked; routed by machine as a study (20 of 2,740 connections open) |
| Battery, charging | 25 Wh silicon-carbon cell; 45 W USB-PD | IMPLEMENTABLE |
| Cooling | 114 × 53 mm vapour chamber and graphite; 2.9 W sustained SoC power at 43 °C skin (model) | Model output |
| Display, cameras | 6.7-inch LTPO AMOLED 1–120 Hz; 50 MP main, 50 MP ultrawide, 12 MP front | IMPLEMENTABLE (commodity) |
| Radios | Discrete merchant 5G modem, Wi-Fi 7, GNSS, NFC | IMPLEMENTABLE; nothing designed here |
| Software | Mainline-first Linux; Android on RISC-V as a development target | Linux: IMPLEMENTABLE. Android product: EXPERIMENTAL (no certification path found) |

## 4. What was tested and what the tests showed

Every row can be re-run (`make help`). "Two simulators" means Verilator and Icarus Verilog, which
share no code; "mutation" means deliberate faults were injected to confirm the test fails.

| Subject | Method | Result | Record |
|---|---|---|---|
| XiangShan Kunminghu V2 builds from source | Compile and elaborate `MinimalConfig` | 1,833 files, 1.63 M lines of SystemVerilog; first attempt killed for memory, second passed | `verification/results/xiangshan-elaboration.md` |
| XiangShan core running the project's firmware | The generated core in Verilator with memory, a console and the weight path (`strata_periph`) on its AXI bus; the prototype's firmware rebuilt for RV64 | A hello program passes in 14,411 cycles; the weight-path firmware passes in 120,288 cycles with 32 of 32 results equal to the golden model in each of 4 sweeps, around two sweeps aborted on purpose (one stalled a page short, one in mid-stream). About 600 simulated cycles per second, so nothing larger was run | `xiangshan_sim.json` |
| NPU RTL | 6 cases incl. real model weights, two simulators, mutation; the redesigned add unit against its original form on 20,532 vectors | All pass; 4 of 4 faults caught | `npu_gemv.json` |
| Weight carousel RTL | 5 cases against behavioural flash, two simulators, mutation | All pass; 5 of 5 faults caught | `carousel.json` |
| Page compressor RTL | 13 pages incl. real process memory, two simulators, mutation | All pass; 5 of 5 faults caught | `spc_rtl.json` |
| Page compression ratio | 32,000 real pages from four workloads | Own compressor 1.93×; lz4 2.45×; zstd 3.96×. **The hardware compressor loses to software and was demoted to an option.** | `page_compression.json` |
| Weight compressibility | Real model, 4-bit codes | 3.59 bits of entropy; 1.10× with zlib. **In-tier weight compression rejected.** | `weight_stats.json` |
| Bit-plane sensitivity | Real 135 M-parameter model, 188 positions | Dropping low planes degrades output fast (top-4 of 7 planes: KL 0.28). **Plane truncation rejected as a speed knob.** Low planes tolerate far higher bit-error rates, which the protection scheme uses. | `plane_sensitivity.json` |
| Memory tiers | Analytical model with tagged inputs | 8-billion-parameter 4-bit model: 4.07 weight sweeps per second from flash against 9.6 from DRAM, 0.99 from UFS 4.0; 0.30 J per sweep; 12.9-year life **if** a block survives 10⁶ reads, 1.3 years at 10⁵ | `memory_tier_model.json` |
| Gate counts | Yosys, Nangate 45 nm | NPU add unit 5,735 NAND2 equivalents after a redesign (21,050 before, −73%); one row × lane at most 14,626; compressor 8,281 + 12,165; carousel control 47,934; rev B.1 trit unpacker (8 rows, 64 bytes a clock) at most 84,300 | `synthesis.json` |
| Integrated prototype SoC | RISC-V control core + emulated flash + carousel + NPU, firmware-driven, two simulators, five array sizes; built with rev B's ternary path | "PROTOTYPE PASS": 3 bit-plane sweeps, 32 of 32 results each equal the golden model; then 2 passes of ternary sweeps on a real Ternary Bonsai 8B slice (16 rows of 1,024 in four row blocks, the scale banks refilled during a sweep), 32 of 32 FP32 results bit-exact each; a stalled sweep and two running ones aborted and recovered; the four other sizes pass; 15 of 15 planted bugs caught (13 in the RTL, 2 in the flash image) | `prototype_soc.json` |
| Prototype on FPGA | Open-source place and route for ECP5-85F | With the ternary path: 4 rows × 2 lanes take 55% of the logic cells at 32.1 MHz against a 25 MHz target, and 8 × 2 (the product's row count) takes 76% at 26.6 MHz, a 6% margin. The abort and the scale refill first cost the 8 × 2 build its margin (24.7 MHz); a register in front of Lamina and the scale stage's factor and scale picked a clock ahead restored it, changing no result and no clock at the blocks' ports. With the unpacker before rev B.1 the 8 × 2 build packed to 99% and did not fit. Without the ternary path: 8 × 2 50% of the LUTs and 31.7 MHz on the current RTL (28.9 before the register in front of Lamina); 4 × 2 30% and 37.8 MHz (run before the ternary path went in). 8 × 4 does **not** route on this device (92% full). The first RTL did not fit (124%); two faults were found and fixed, and two more when the ternary path went in: multiplies by a constant on multiplier blocks, and a 58.7 ns path in the scale stage (`documentation/prototype-roadmap.md`). Nothing was loaded on a board. | `prototype_soc_fpga.json`, `prototype_soc_fpga_8x2.json`, `prototype_soc_fpga_8x2_ternary.json` |
| Boot ROM | RFC 8554 vectors; QEMU: one good image and seven kinds of bad image | 22 of 22 | `secure_boot.json` |
| Verified boot to Linux | ROM → loader → OpenSBI 1.7 → unmodified Linux 6.17 on 8 harts, QEMU | 8 of 8, including refusal of a kernel with one flipped bit | `linux_boot.json` |
| Linux driver for the weight path | Linux 6.17 in QEMU; a QEMU device forwards every register access to a Verilator build of the RTL, whose interrupt drives the guest | 43 of 43 checks (bit-plane sweeps and ternary sweeps through `/dev/strata-wp` equal the golden model, the ternary ones bit for bit in FP32, with scale banks refilled during a sweep; interrupt, time-out, recovery by abort, bad-argument, unload and reload paths); 17 of 17 planted faults caught | `linux_driver.json` |
| Flash-management layer | 12 tests against a NAND simulator with wear-out, bad blocks, read disturb and power loss during any program or erase; 5 seeds; address and undefined-behaviour sanitizers | All pass. 2,359 random power cuts and 840 cuts placed at every single NAND operation: no acknowledged write lost, no extent half-written, no block leaked. Write amplification 2.9–5.8. 8 of 8 planted faults caught | `flash_ftl.json` |
| Device tree | `dtc`; dtschema 2026.12 against Linux 6.17's binding schemas, with 7 new bindings and a patch to 8 existing ones; the regulator nodes compared with the regulator design; 9 planted faults | Compiles without warnings; 61 nodes with a compatible, 0 errors; the five core-rail regulators' parts, names and start-up voltages match the design; 8 of 8 binding examples pass; 9 of 9 faults caught. The check changed the CPU extension lists, the timer (now XiangShan's CLINT) and five compatibles | `dt_schema.json`, `operating-system/bindings/` |
| Main board | KiCad ERC, netlist comparison, DRC with schematic parity, 6 injected faults | 0 errors; 489 of 489 nets identical to the design description; 0 violations; 6 of 6 faults caught | `motherboard.json` |
| Main board routing | A grid router written here (any-layer vias, negotiated congestion) for the signals; power planes shaped around every via; supply links; KiCad's DRC and connectivity count | 2,720 of 2,740 connections made (99.3%): 10 signal and 10 supply pins open, every rail joined to its regulator (In3 carries rail islands in its ground); KiCad's DRC finds no rule violations and lists the 20 open connections as unconnected items. NAND byte lanes, routed alone first and given serpentines while the board is still empty, differ by 1.6–16.6 ps within a lane (3 ps needed; 2 of 8 lanes meet it). Core rails' DC drop from regulator to SoC balls: 7.5–16.5 mV mean, at most 3.0 mV between the balls of a rail. On an earlier revision, Freerouting 2.1.0 on the same plan, given 424 vias in the ball-grid pads and stopped after two passes (24 min) while still improving, left 273 of the 561 signal connections open, against 3. | `motherboard_routing.json`, `nand_length_matching.json`, `motherboard_ir_drop.json`, `motherboard_routing_freerouting.json` |
| Trace impedance | Own 2-D field solver, validated against the exact stripline formula (error ≤ 0.11%) | 50 Ω at 40 µm in stripline; 90 Ω pairs only where one reference plane is cut; **100 Ω pairs not reachable in this stack-up** | `motherboard/si/results/impedance.json` |
| Core power delivery | ngspice impedance sweep | Revision B meets 4.5 mΩ to 60.7 MHz; peak 12.3 mΩ at 92.6 MHz to be handled in the package | `power/results/pdn.json` |
| Thermal | 3-layer finite-volume model, heat sources placed from the board | 2.9 W sustained with the vapour chamber, 2.1 W without; a phase-change buffer adds two to three minutes of burst and was rejected | `thermal/results/thermal.json` |
| Mechanical fit | Every part as a solid (475); a solid boolean on each of the 486 pairs whose boxes touch; envelope, part heights, thermal path | 0 interferences, nothing outside 163 × 77 × 8.4 mm but the camera island and keys, stack closes at 8.40 mm. The check found four faults in the first layout (the thermal model had the SoC 9 mm down the phone and 7 mm across from where the board puts it; a flex over two connectors; the SIM tray's path through a microphone and spring pads; a camera in the island wall), all fixed. Mass 221 g, of which 156 g rests on estimates | `mechanical.json` |
| What the NPU's lanes buy | Tree-speculative decoding replayed on real models: draft SmolLM2-135M, targets 360M and 1.7B, 16 prompts, greedy, trees fitted on half and tested on the other half | Tokens per weight sweep with the 1.7B target: 1.75 at 2 lanes, 2.71 at 4, 3.49 at 8, 4.18 at 16, 4.81 at 32, before the draft model's own cost. **The gain flattens: 32 lanes are not justified by one user's decoding** | `spec_tree_1700m.json` |
| Battery life | Power model from estimated loads | Reading 19 h, video 25 h, gaming 4.5 h, continuous model generation 7.7 h | `power/results/power.json` |
| Ternary weights (rev B) | Real checkpoints by HTTP range reads: Ternary Bonsai 8B (58.7 M weights sampled), BitNet b1.58 2B4T (416.8 M) | Every sampled weight rebuilds exactly from its trit and one FP16 scale per 128; zeros 37.3% and 41.4%; entropy 1.580 and 1.564 bits; five trits per byte (1.6 bits) within 1.3% and 2.3% of it. **A variable-rate code was rejected: it would gain almost nothing.** | `ternary_stats.json` |
| Ternary unpacker into the NPU (rev B) | `strata_trit_unpack` feeding Lamina with scale groups; 5 cases incl. real Bonsai 8B weights and a corrupt byte; two simulators; mutation | All pass; one beat per clock (65 beats in 69 cycles); 9 of 9 faults caught | `trit_path.json` |
| FP16 scale stage after the NPU (rev B) | `lamina_scale` against an exact golden model (itself checked on all 65,536 FP16 values and 20,000 roundings); 10 cases incl. non-finite scales and 4 error cases; two simulators; mutation | All pass; 16 of 16 faults caught; chained after the unpacker and Lamina on real Bonsai 8B weights and scales, 16 of 16 FP32 outputs correctly rounded (9 of 9 faults caught in the chain) | `scale_stage.json`, `trit_path.json` |
| A whole ternary model on the weight path's arithmetic (rev B) | Ternary Bonsai 1.7B end to end, all 197 ternary matrices (1.72 billion weights) with 8-bit activations, exact group sums, FP16 scales and one rounding, in Python; against float32 activations and llama.cpp | The same 24 generated tokens in all three; perplexity 23.18 against float's 23.05 (Gettysburg Address) and 72.76 against 73.39 (unseen text); 4.47 million outputs also computed group by group, all bit-exact; not the RTL or the driver | `whole_model.json` |
| Speculative decoding on the ternary models (rev B) | Ternary Bonsai 1.7B drafting for Ternary Bonsai 8B, 16 prompts, 2,560 tokens, greedy, halves swapped | 78.9% first-choice agreement; tokens per weight sweep 2.84 at 4 lanes, 3.87 at 8, 4.57 at 16, 5.42 at 32 | `spec_tree_bonsai8b.json` |
| Start-up current ramp (rev B) | `lamina_ramp` against its specification, four sizes incl. the 32 × 128 default, two simulators, mutation | Cycle-exact; 3 of 3 faults caught | `lamina_ramp.json` |
| Supply droop on a start (rev B) | ngspice transient on the core-rail network; regulator lumped, then as the board's TPS62872 with the loop values of its datasheet, at three tolerance corners and two assumed modulator speeds | Nominal (202 kHz crossover, 77° margin): 20.3 mV for 5 A in one clock, 10.0 mV with the 107 ns ramp, **6.4 mV with the 13.7 µs ramp** (1,984 beat slots a start); 11.5 mV at the worst corner. The earlier 4.3 mV came from an assumed three-phase regulator | `power/results/droop_ramp.json` |
| Game frame rates (rev B) | **SPECULATIVE scaling**, not a test: published Pixel 10 Pro XL results scaled by power budget, node and clock, 20,000-sample Monte Carlo | Sustained 0.98 TFLOPS (0.83–1.13); Genshin Impact highest 21–26–33 fps, Wuthering Waves highest 27–34–41 fps; CPU not modelled | `fps_model.json` |
| Process node and GPU width (rev B) | Alpha-power-law model under the 2.9 W cap; foundry claims taken as stated and derated | GPU 1.5× wide on N4P: 1.42–1.63× rev A's sustained throughput; one CPU core 13–28% more clock at the same power; die 57 mm² | `silicon_revb.json` |
| Battery life, rev B | The same power model, SoC energy ×0.75, ternary 8B | Reading 20.6 h, video 26.3 h, camera 9.2 h, gaming 4.5 h, generation 8.4 h; 320,242 sweeps a charge against 112,820 | `power/results/power_revb.json` |
| Cost | Yield and BOM model | §1 | `manufacturing/cost-breakdown.md` |

## 5. Inventions and their validation status

Prior-art searches were web and arXiv searches; no professional patent search was made. "Not found"
is not "new". Full entries, each with the ten requested fields: `inventions/register.md`.

| ID | Name | What may be ours | Novelty | Validated how far |
|---|---|---|---|---|
| INV-01 | Weight Carousel | Replaying a fixed read schedule with no address translation on the read path; one read-disturb counter per extent because the schedule is deterministic | Narrow | RTL verified against a behavioural flash model; **no real flash** |
| INV-02 | Plane-mapped protection | Refresh budgets graded per bit-plane from measured sensitivity | Mostly prior art (graded ECC by bit significance is patented) | Sensitivity measured on a real model |
| INV-03 | Lamina lanes | Sizing a bit-serial engine's rows to storage bandwidth and spending spare area on lanes | Low | RTL verified and synthesised; the gain measured on small models (3.5 tokens per sweep at 8 lanes, 4.8 at 32), which argues for fewer lanes than specified |
| INV-04 | Commons | Lending last-level-cache ways as accelerator scratch memory | Low | Specification only |
| INV-05 | Ternary carousel path (rev B) | Decoding fixed-rate base-3 trits inside the flash stream into the NPU's plane beats, with scale-group results in the same beat | Narrow (base-3 packing and ternary accelerators are published) | RTL verified on real weights in two simulators |
| — | Start-up current ramp (rev B) | Nothing (staggered ramp-up and di/dt limiting are patented) | None — adopted | RTL verified; droop modelled in ngspice |
| — | Page compressor | Nothing (WKdm class, 1999) | None — adopted | Verified; loses to lz4 |
| — | Hash-based boot ROM | Nothing (RFC 8554) | None — adopted | Verified in emulation |

Ten further ideas were tested or analysed and rejected; the register lists each with its evidence.

## 6. Against the goals of the brief

| Goal | Outcome |
|---|---|
| CPU performance beyond conventional phones | **Not met and not achievable** with the open core available today. Rev B's N4P gives one core an estimated 13–28% more clock at the same power. |
| GPU performance | Unknown in absolute terms: depends on a licensed configuration; no frame rate is given. Rev B's 1.5× width on N4P: an estimated 1.4–1.6× rev A's sustained throughput at the same power. |
| AI acceleration, memory capacity for AI per dollar | The design's strong point on paper: an 8-billion-parameter model without buying 8 more GB of DRAM. Sweep rate is about 40% of a DRAM-resident model's; lanes with speculative decoding yield about 3.5 tokens per sweep at 8 lanes (measured on small models, before the draft model's cost). Unproven in hardware. |
| Memory bandwidth | LPDDR5X is unchanged. The flash tier adds a 19.2 GB/s read-mostly path (modelled). |
| Power efficiency, battery life | 25 Wh cell and a 2.9 W sustained ceiling; model outputs only |
| Thermal: no throttle after 30 seconds | Designed for the sustained figure; burst above it is limited to minutes by design |
| Storage performance | Raw NAND on 8 channels is faster than UFS 4.0 for sequential reads; it needs flash-management software, whose core is now written and tested against a simulator but has never met a NAND device |
| Long-term software support | Mainline-first driver policy; open boot chain. Android certification path not found. |
| Repairability | Modules on connectors, pull-tab battery, documented pin-outs |
| Very low manufacturing cost | **Not met in absolute terms** at 2026 memory prices; a relative saving of about US$88 on memory. Rev B's value configuration: about US$390 (envelope 288–675). |
| New memory technology | No new device. A new arrangement of commodity memory with narrow novelty, and in rev B a ternary weight format decoded in the stream. Capacitor-less IGZO DRAM and 3-D DRAM are recorded as research paths with no checkable cost. |

## 7. Weak points a reviewer should press on

1. **Read disturb in SLC-mode 3D NAND under full-block sequential reads.** No citable figure was
   found; the model's central value comes from older planar-flash literature. Everything in the
   weight tier depends on it.
2. **Supply.** Raw NAND dies with documented SLC-mode behaviour are sold under agreement by a
   handful of vendors, some of whom are developing their own flash-for-inference products.
3. **Flash management software** for user storage on raw NAND is a large, risky item that managed
   flash would have avoided. Its core exists and passes power-cut and wear tests against a
   simulator; error correction, the NAND controller driver, a map that survives on flash and the
   Linux block driver do not, and a simulator returns clean data where real NAND returns bit errors.
4. **Lane count.** Measured on small models, tree-speculative decoding yields 3.5 tokens per sweep
   with 8 lanes and 4.8 with 32. The specified 32 lanes rest on prefill and multi-request use,
   which were not measured; the measurement was not made at the 8-billion-parameter size.
5. **Area, frequency and power of the SoC** are budgets. The only synthesis was of the project's own
   small blocks on a research library.
6. **Hot weather.** The 2.9 W sustained figure is for 25 °C. At 35 °C ambient the same model leaves
   0.37 W for the SoC under a 43 °C skin limit (`thermal/README.md`).
7. **The board is routed only by machine**: 20 pins open, NAND control pins and the 1.8 V
   regulator's feedback among them, NAND lanes matched only to 1.6–16.6 ps (the PHY's deskew is
   specified to take the rest), no impedance control, and of current only the core rails' DC drop. The ball map is preliminary, one
   connector is under-rated for charging current and the 100 Ω camera and display pairs do not fit
   the stack-up (`motherboard/README.md`).
8. **Android**: no production binary translator for ARM-only native code, no certification path.
9. **Cost**: two thirds of the bill is estimated; memory prices moved by tens of percent within
   weeks during this work.
10. **The programme cost** of the SoC cannot be recovered by a small manufacturer.

## 8. Phases

| Phase | Done | Not done |
|---|---|---|
| 1 Research | XiangShan read first-hand; memory, process, GPU, software and hardware surveys | — |
| 2 Architecture | System and SoC architecture, decision records | — |
| 3 Invention | Four candidates with prior-art checks; ten rejections | Professional patent search |
| 4 Detailed engineering | RTL for NPU, carousel, compressor; firmware; models; generated KiCad project and a machine-routed variant of it; a Linux driver; flash-management core; mechanical model | Full SoC RTL; a board routed to signal-integrity rules; industrial design; every other driver |
| 5 Verification | §4 | Anything on hardware |
| 6 Prototype | Simulation prototype; the XiangShan core running its firmware; Linux driving the RTL; verified boot to Linux in emulation; FPGA place and route | Any physical prototype |
| 7 Manufacturing preparation | Cost model, BOM, fabrication requirements, test plan | Quotations, supplier selection, design for test |

## 9. Next steps

In order: P1 NAND characterisation; P2–P3 FPGA platform with real flash and Linux drivers; P4
thermal mock-up; P5 test chip. See `documentation/prototype-roadmap.md`. A decision to start the
full SoC should wait for P1–P5.

## 10. What is not finished, and why it cannot be finished here

The request to finish everything that was not done has two halves. What software alone could
finish is in §4. The rest needs things this environment does not have; the table lists them.
Two pieces of software work could still be done here and are not; they follow the table.

| Not finished | What it needs | What exists instead |
|---|---|---|
| The SoC as silicon; any chip | A foundry agreement, a process design kit under non-disclosure, commercial sign-off tools, licensed GPU, DDR and SerDes cores, masks; US$150–400 million for the product chip, about €93 thousand of shuttle silicon for a first test chip | Verified RTL for the project's own blocks, synthesised on a research library and placed and routed for an FPGA |
| Full SoC RTL | The licensed blocks above; XiangShan's memory compiler outputs for the target process | The CPU core simulated with the project's blocks on its bus |
| Anything measured on hardware: NAND read disturb, energy per operation, core frequency, skin temperature, battery life, radio performance | The parts and a laboratory. The first of these, a NAND characterisation rig, is the cheapest (US$10–30 thousand) and decides whether the weight tier works | Models with their inputs tagged as published, reported or estimated |
| A bitstream running on an FPGA board | A board | Place-and-route results; the same RTL passing in two simulators |
| A language model running through the driver and the RTL | An FPGA board: in simulation the RTL streams tens of thousands of weights per run, and a 1.7-billion-weight model is far out of reach | The whole Ternary Bonsai 1.7B model in the weight path's arithmetic, bit-exact against the scale stage's golden model and generating the same text as float and llama.cpp; the driver tested on prototype-sized sweeps against the RTL |
| A fabricated or fabricable board | Selected parts with real land patterns and pin-outs, package co-design for the SoC and NAND ball maps, signal- and power-integrity simulation with 3-D solvers, RF matching and antenna design, fabricator review | A placed, rule-checked board and a machine-routed variant with its open connections counted (`motherboard/README.md`) |
| GPU with a graphics API | A licence, and conformance runs on the licensed configuration | A strategy; no API is claimed |
| Drivers for display, cameras, modem, audio, power management, clocks | The selected parts and licensed cores, and hardware or vendor models to run against | A written plan with the state of each (`operating-system/README.md`) |
| Android as a product | A device, the compatibility test suites, and a certification path for RISC-V that does not exist publicly | Linux booting through the verified chain in emulation |
| Supplier prices | Quotations under agreement | A cost model with every input labelled as verified, reported or estimated |
| Industrial design; tooling; drop, water and dust qualification | Designers, tool makers, test houses, physical samples | A space-claim model with no interference and a mass table |
| A professional prior-art search | A patent attorney | Web and arXiv searches, recorded with each invention |

Software work that could still be done here:

- **The 20 open pins.** Every rail now reaches its regulator: In3, a ground plane, carries the
  memory, analog and peripheral rails as islands, which two power layers could not hold. Still
  open are eight NAND control pins, two PCIe wires, three pull-ups, six decoupling positions and
  the 1.8 V regulator's feedback pin (`motherboard/README.md` lists each and what it breaks).
  Which nets are left open moves with the routing order; joining them needs neighbouring tracks
  moved, which the router does not do. The feedback pin should get its own sense net, as the
  memory rails' have; that changes the netlist and so needs a fresh route.
- **NAND lanes to 3 ps.** Routed alone first and matched while the board is still empty, the
  lanes are 1.6–16.6 ps apart (median 7.0; two of eight within 3 ps), against 25–81 ps when they
  were matched after everything else was routed. Holding 3 ps everywhere needs more room beside
  the lanes than the ball grids leave; until a hand layout finds it, the channel PHY's per-bit
  deskew, specified in `memory/strata-architecture.md` §3.1, has to absorb the rest.

## 11. Rev B

The request after rev A was to make the phone cheaper, faster, lower in power and more stable.
`architecture/rev-b.md` has the decisions; `research/07-rev-b-sources.md` the outside figures.

| Change | Why | Status |
|---|---|---|
| Ternary weights, five to a byte, decoded in the flash stream | Real ternary models (Ternary Bonsai 8B and 27B, BitNet b1.58) store every weight as −1, 0 or +1 with a scale per group; at 1.6 bits a weight (1.73 with scales) the flash carries about 2.5 times the weights per second of 4-bit | IMPLEMENTABLE: unpacker, engine and FP16 scale stage verified on real weights and scales, every output correctly rounded |
| SoC on N4P instead of N6 | Sustained speed is capped by the 2.9 W the phone can shed, so energy per operation decides | IMPLEMENTABLE; foundry claims derated to 75% energy per operation |
| GPU 1.5× wider at lower clock | More units at lower voltage do more work under a power cap; gains taper beyond 2× | IMPLEMENTABLE; a configuration of this width ships (DXT-48-1536, Tensor G5); needs a licence. Game frame rates: a SPECULATIVE scaled estimate only |
| Current ramp on starts | A 5 A step in one clock droops 20.3 mV; with the board's regulator modelled from its datasheet, a 13.7 µs ramp in 32 stairs brings it to 6.4 mV (11.5 mV at the worst tolerance corner) | IMPLEMENTABLE; technique adopted from prior art |
| Value configuration: 6 GB DRAM, 256 GB flash | Models no longer need to live in DRAM | IMPLEMENTABLE; US$390 a phone at 5 million units |

What rev B does not change: the CPU core (no wider core makes one thread faster at this power), the
board, the battery and the absence of hardware. Since rev B was first written, the scale stage
after the engine is built and verified, the droop model has the regulator's control loop (and the
ramp was re-sized against it), speculative-decoding acceptance is measured on the ternary models,
and a scaled, SPECULATIVE estimate of game frame rates exists (`gpu/strategy.md`). The ternary
path now also runs inside the integrated prototype under its firmware (bit-exact FP32 on a real
Bonsai 8B slice as four row blocks with scales refilled during the sweep, three aborted sweeps,
five array sizes, 15 planted bugs caught) and under the Linux driver (43 of 43 checks, including
recovery by abort), and it places and routes on the ECP5-85F at 4 rows × 2 lanes (32.1 MHz against
25 MHz) and, with the rev B.1 unpacker, at the product's 8 rows (76% of the logic cells, 26.6 MHz).
A whole ternary model, Ternary Bonsai 1.7B, runs end to end in the weight path's arithmetic and
generates the same text as float and as llama.cpp (`npu/README.md`). The core rails have real
regulators, TI's TPS6287x, whose datasheet loop the droop model uses. What is still not done: the
GPU licence, the vendor's simulation model or a bench measurement of those regulators' loop (its
modulator speed is still assumed), a model running through the driver on an FPGA board, and the
read-disturb measurement (P1) that decides whether the weight tier lasts — with a 27B model it
rewrites 371 GB a day and lasts 9.4 years at the nominal limit.
