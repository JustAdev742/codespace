# Strata One rev B: faster, cheaper, steadier

Rev B keeps the phone, the board and the software stack of rev A and changes four things: the
weight format, the silicon node, the GPU's width and clock, and how compute blocks start. A
cheaper memory configuration is offered beside it. Every figure below comes from a script in this
repository; none is a measurement of hardware, because no hardware exists.

Confidence levels as everywhere: VERIFIED, IMPLEMENTABLE, EXPERIMENTAL, RESEARCH, SPECULATIVE.

## What it buys

| | Rev A | **Rev B** | Rev B value |
|---|---:|---:|---:|
| Unit cost, 5 M units (range) | $467.35 (352–866) | **$472.02** (357–869) | **$389.96** (288–675) |
| Unit cost, 10 k units | $698.22 | $722.58 | $616.77 |
| SoC process, die | N6, 72 mm² | N4P, 57 mm² | N4P, 57 mm² |
| DRAM / flash | 8 GB / 8 × 512 Gb | 8 GB / 8 × 512 Gb | 6 GB / 4 × 512 Gb |
| 8B language model, flash-streamed (weight sweeps/s) | 4.07 (4-bit) | **10.6** (ternary) | 5.3 |
| 8B ternary model held in DRAM instead | — | 25.0 | 25.0 |
| 27B language model, flash-streamed | 1.3 (4-bit) | **3.1** (ternary) | 1.6 |
| One CPU core, sustained clock at the same power | 1 | 1.13–1.28 | 1.13–1.28 |
| GPU sustained throughput at the same 2.9 W | 1 | 1.42–1.63 | 1.42–1.63 |
| Supply droop on a 5 A start, the board's regulator modelled from its datasheet | 20.3 mV | **6.4 mV** (11.5 mV at the worst tolerance corner) | the same |
| 8B ternary: tokens per weight sweep, 8 lanes (measured acceptance) | — | 3.87 | 3.87 |
| Genshin Impact, highest setting (SPECULATIVE, scaled) | 14–17–22 fps | 21–26–33 fps | as rev B |
| Battery: reading / video / camera / LLM (hours) | 19.0 / 24.9 / 8.2 / 7.7 | 20.6 / 26.3 / 9.2 / 8.4 | as rev B |
| LLM weight sweeps per charge | 112,820 | **320,242** | — |

A weight sweep is one pass over all weights: one token without speculative decoding, 3.87 at 8
lanes with Ternary Bonsai 1.7B drafting for the 8B (measured, `npu/README.md`). Game frame rates
are a scaled estimate, not a benchmark (`gpu/strategy.md`). Sources: `manufacturing/cost-breakdown.md` §8,
`verification/results/memory_tier_model.json`, `verification/results/silicon_revb.json`,
`power/results/droop_ramp.json`, `power/results/power_revb.json`, `verification/results/spec_tree_bonsai8b.json`,
`verification/results/fps_model.json`. The 1.13–1.42 figures use foundry
claims derated to 75% energy per operation; 1.28–1.63 take the claims as stated. The 4-bit rows
count all 8.0 B weights as read per sweep, the ternary rows the 7.57 B actually read (the token
embedding is a lookup); on the ternary rows' basis rev A's 8B would be 4.3 sweeps/s, not 4.07.

## Decisions

### B1. Ternary weights, five per byte, decoded in the flash stream — IMPLEMENTABLE

Measured on real checkpoints (`memory/ternary/README.md`): Ternary Bonsai 8B and 27B (PrismML,
Apache-2.0; the 8B has Qwen3 8B's layout, the 27B's card names Qwen3.6 27B as its base) are
ternary in every weight matrix with one FP16 scale per 128 weights; trit × scale rebuilds every
sampled weight bit for bit. Zeros are 37% of weights (41% in BitNet b1.58 2B4T), entropy 1.58
bits. Five trits per byte (1.6 bits) is within 1.3% of that bound, so a fixed-rate code was
chosen: the carousel keeps a fixed schedule.

`memory/rtl/strata_trit_unpack.v` decodes 64 bytes a clock into Lamina's sign and non-zero planes;
Lamina publishes one partial sum per scale group in the same beat (`GROUP_CHUNKS`). Verified on
real weights in Verilator and Icarus, 9 of 9 planted bugs caught, one beat per clock
(`verification/results/trit_path.json`). Lamina needs 12 rows at 300 MHz (or 8 at 400 MHz) to
take two planes per chunk at the flash's 19.2 GB/s: 0.03–0.08 mm² more (estimate).

The FP16 scale stage after Lamina is built (`npu/rtl/lamina_scale.v`): it multiplies each group's
integer partial sums by the group's scale into an exact fixed-point sum and rounds once to FP32,
so every output is the correctly rounded value of the exact dot product. Chained after the
unpacker and Lamina on real Bonsai 8B weights and their real scales, 16 of 16 outputs are exact
in both simulators; 16 of 16 planted bugs caught in its own testbench (`verification/results/scale_stage.json`).
Size for the product's 8 rows × 32 lanes: about 0.68 million NAND2-equivalents (upper bound), 18%
of Lamina.

The whole path also runs inside the integrated prototype SoC, under its firmware: packed bytes
striped across the four flash tracks, a gearbox into the unpacker's 64-byte beats, Lamina with the
scale-group size set by a register, and the stage's two banks refilled while a sweep runs: the
weight stream waits at each row block until its bank is loaded, and an interrupt reports each
bank as it frees. An abort stops the carousel and resets the datapath so that software can recover
from a stalled or failed sweep. Two passes on a real Bonsai 8B slice (four row blocks) give
bit-exact FP32 results in both simulators at five array sizes, the firmware's three aborts leave
the block idle, and fifteen planted bugs (thirteen in the RTL, two in the flash image) each make
it fail (`verification/results/prototype_soc.json`). The Linux driver runs the same sweeps through a
new ioctl (`drivers/README.md`). On the ECP5-85F the 4 × 2 build with the path first placed and routed
at 68% of the LUTs and 26.2 MHz against 25 MHz, after two fixes: the unpacker's multiplies by 171
are written as shifts and adds (as `*` they took 518 of the device's 156 multiplier blocks), and
the scale stage converts to FP32 one clock after its multiply-accumulate (in one clock the path
took 58.7 ns). At 8 rows that path needed 99% of the logic cells and did not fit this FPGA. The
rev B.1 unpacker decodes bytes by table (block RAMs on an FPGA) and writes its slot buffer in place;
with it the 4 × 2 build takes 55% of the logic cells at 31.7 MHz and the 8 × 2 build, the product's
row count, fits at 75% and 25.3 MHz against the 25 MHz target (a 1% margin). The abort and the scale
refill then cost that margin (24.7 MHz); a register in front of Lamina and the scale stage's factor
and scale picked a clock ahead restored it, without changing any result or clock at the blocks'
ports: 8 × 2 now reaches 26.6 MHz in 76% of the logic cells and 4 × 2 32.1 MHz in 55%.

Placement policy: a model whose weights fit in free DRAM runs from DRAM (8B ternary: 1.6 GB, 25
sweeps/s); larger models stream from flash (27B: 3.1 sweeps/s), with the draft model for
speculation in DRAM. Rev A would stream the same 27B model in 4-bit at 1.3 sweeps/s, with a flash
life of 3.8 years instead of 9.4. In 4-bit it needs 13.6 GB and cannot be held in 8 GB of DRAM; in
ternary it needs 5.5 GB, which would leave too little for the system.

Quality is the publisher's claim, not ours: Ternary Bonsai 8B averages 75.5 on six benchmarks
against 79.3 for 16-bit Qwen3 8B in PrismML's comparison.

### B2. N4P instead of N6 — IMPLEMENTABLE, figures ESTIMATE

Sustained performance is bounded by the 2.9 W the phone can shed, so energy per operation decides.
TSMC claims 30% less power at the same speed from N7 to N5 (N6 has N7's power) and 22% better
power efficiency from N5 to N4P ([TSMC](https://pr.tsmc.com/english/news/2874)): 0.70 × 0.78 =
0.55× energy per operation against N6 as claimed (0.57× if the 22% means performance per watt),
taken as 0.75× after derating for a whole SoC. Area: rev A's block table rescaled by type (logic
×0.61, SRAM ×0.78, analogue and I/O ×1.0) gives 54.0 mm² with rev A's contingency, 57 mm² with the
wider GPU (`soc/model/silicon_revb.py`). Cost: die $11.71 → $16.21, masks $9 M → $12 M (above
the reported $5–8 M, which some sources exceed; modelled range $5–20 M); +$4.67 per phone at 5 M
units, but +$24 at 10 k and +$1,170 at 100 units, where an N4P wafer at about 1.8 times the price
weighs more. The node is a volume decision. N3E was not chosen: its SRAM bit cell does not shrink
from N5 (0.021 µm² in both), and about a quarter of this die is SRAM.

Correction found on the way: rev A's area table sums to 62.6 mm², not "62 + 9"; the 72 mm² the cost
model carries is the table plus 15% contingency. `architecture/soc-architecture.md` now says so.

### B3. A GPU 1.5× wider at lower clock — IMPLEMENTABLE, figures ESTIMATE

Under a fixed power cap, more execution units at lower voltage do more work: dynamic power goes as
V²f and V falls with f. The alpha-power-law model (generic 5 nm-class parameters; sensitivity in
`silicon_revb.json`) gives 1.24× sustained throughput for 1.5× width (+2.9 mm², +$0.84 a die) and
1.43× for 2×, with nothing more beyond 2.5× where the voltage reaches its floor. 1.5× is chosen: it
gains at every parameter tried (+8% if the voltage floor is 0.60 V, +28% at best) and costs little.
The candidate GPU moves to the Imagination E-series class, which its vendor says uses 35% less
average power than its D-series
([Imagination](https://www.imaginationtech.com/news/imagination-announces-e-series/)). That claim
is not counted in the figures above, and whether the open Mesa driver will support the E-series
is not known; if not, a B- or D-series configuration of the same width keeps the open driver
(`gpu/strategy.md`). A configuration of this width exists and ships: the DXT-48-1536 (1,536 FP32
FLOPs per clock) in Google's Tensor G5
([Android Authority](https://www.androidauthority.com/tensor-g5-gpu-explained-3495089/)); whether
the E-series offers one, and the royalty, need a licence discussion. No graphics API is claimed:
no driver has been run on any configuration here.

Hypothetical game frame rates (SPECULATIVE; `gpu/model/fps_model.py`): scaling that GPU's
published results on the Pixel 10 Pro XL through our power budget, node and clock gives a
sustained 0.98 TFLOPS (0.83–1.13), about 0.76 of the Pixel in its sustained game tests. Wuthering
Waves at its highest setting: 27–34–41 fps (10th–50th–90th percentile); Genshin Impact at its
highest: 21–26–33 fps; PUBG Mobile and Valorant Mobile at settings capped at 60: at least
37–46–56. The CPU is not modelled, and Genshin Impact no longer lists PowerVR GPUs as supported.
Full table and caveats in `gpu/strategy.md`.

The CPU stays 2 + 6 XiangShan cores: width does not help one thread, and the core's design, not
the node, limits single-thread speed (`research/01-xiangshan-assessment.md`). On N4P one core runs 13–28% faster at the
same power.

### B4. Start compute blocks on a ramp — IMPLEMENTABLE

On the core-rail delivery network (`power/pdn`, its revision C: the capacitors the board carries),
with the regulator modelled as the part the board has on that rail (`power/pdn/vrm_loop.py`: an
averaged model of a TI TPS62872 with the loop values its datasheet's procedure gives; crossover
202 kHz, phase margin 77°; how fast its modulator responds is assumed), a 5 A step in one clock
gives two dips: 20.3 mV within 3 ns from the package resonance, and 10.0 mV about 1.7 µs later
while the regulator's current catches up (18.3 mV with the capacitors and loop at their weakest).
The first ramp, 8 stairs of 4 clocks (107 ns), removes only the first dip. `npu/rtl/lamina_ramp.v`
now defaults to 32 stairs of 128 clocks (13.7 µs at 300 MHz), which the regulator can follow:
6.4 mV nominal and 11.5 mV at the worst tolerance corner, for 1,984 lost beat slots (6.6 µs) per
start against a weight sweep of about 94 ms. The 14 mV of margin no longer needed at nominal is
about 3.7% of that rail's dynamic power (2.4% at the worst corner). An earlier version of this
study assumed a three-phase regulator and gave 4.3 mV; the figures here are for the single-phase
part the board carries (`power/README.md`). Both ramp sizes are cycle-exact in two simulators, 3 of
3 planted bugs caught. The technique is not ours (US 11,204,766 and others in
`inventions/register.md`); the model is of the part's datasheet, not a measurement, and the GPU
rail needs the same from its vendor.

### B5. The value configuration — IMPLEMENTABLE

6 GB of DRAM and four NAND dies (256 GB) on the same board: $82 less. It is cheaper because the
models do not live in DRAM: Tier C compression makes 6 GB behave like about 7.4 GB (a quarter of
DRAM as a pool compressed at the measured 1.93×, as `memory_tier_model.json` does for 8 GB), the 8B
ternary model still fits in DRAM when the phone is otherwise idle, and from flash it streams at
5.3 sweeps/s, faster than rev A's 8B.

## New memory and storage technology: what is real

The brief asked for new RAM and storage technology that makes the phone cheap. The honest account:

- **Built and verified here (architectural, existing materials).** The weight tier on raw SLC-mode
  NAND (INV-01), now carrying ternary weights at 1.6 bits (INV-05). This is where the cost goes
  down: model weights cost about $0.71/GB of packaged SLC-mode flash (die and package at December
  spot prices) instead of $7.8–21/GB of DRAM, and the phone needs less DRAM because models are not
  resident.
- **Considered and rejected.** Three-level NAND cells holding one trit each (capacity is not the
  limit and commodity dies would need two reads); variable-rate ternary codes (no gain on real
  weights); a hardware page compressor as a headline (software lz4 wins). Details in
  `inventions/register.md`.
- **Research paths, not product plans.** Capacitor-less IGZO 2T0C DRAM cells (imec: over 10³ s
  retention, unlimited endurance, gate lengths down to 14 nm, 2021) could one day sit on top of logic
  as a dense KV-cache store; 3-D DRAM such as NEO Semiconductor's 3D X-DRAM has only simulation
  results, with test chips expected in 2026. Neither has a cost per bit that can be checked, and
  this project has no process access to try them. RESEARCH.

## Prices behind the costs (December 2026)

- NAND: 512 Gb TLC wafers fell to $10.069 spot on 7 December (−20.46% in a week; TrendForce). The
  model already uses that price; it is a spot price, not a contract.
- DRAM: TrendForce forecast steep mobile DRAM contract rises through the first half of 2026; for
  4Q26 it expects conventional DRAM contracts up 10–15% and smartphone DRAM flat to slightly up,
  at those elevated levels. Long-term agreements are reported at $7.8–21/GB. The model keeps
  $10/GB with that range; at $21/GB the 2 GB the value configuration saves is worth $42, not $20.
- Wafers: N6 about $9,500, N4-class $16,000–18,500 (reported). Sources in
  `research/07-rev-b-sources.md`.

## Still not done

The GPU licence (a configuration of the right width exists; whether an E-series one does, its
royalty and the open driver's support do not); the vendor's simulation model or a bench
measurement of the chosen regulator, to replace the assumed modulator speed in the droop model; and
everything rev A also lacked: silicon, a board, and the read-disturb measurement that decides
whether the flash weight tier lasts.
