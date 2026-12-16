# Lamina: the neural processing unit

Decision record: `architecture/adr/ADR-004-npu.md`. Novelty assessment: `inventions/register.md`
(INV-03: low; bit-serial accelerators are established, the contribution is the sizing rule).

## Idea

Generating one token of a language model reads every weight once. The arithmetic is cheap; moving
the weights is not. Lamina is therefore built around the weight stream:

- Weights are stored as **sign-magnitude bit-planes** and arrive as a stream from the flash weight
  tier (`memory/rtl/strata_carousel.v`). Lamina never stores them.
- Each clock, one 64-column plane word per row selects which activations to add
  (`rtl/lamina_dot64.sv`), and a shift-accumulate stage weighs the plane (`rtl/lamina_gemv.sv`).
  There are no multipliers.
- **Rows** are sized to what memory can deliver: 8 rows × 64 weight bits per clock at 300 MHz equals
  the 19.2 GB/s of the eight flash channels (the 400 MHz target leaves margin). More rows would idle.
- **Lanes** are where spare silicon goes: each lane holds another activation vector and reuses the
  same weight stream, so one pass over the weights serves up to 32 token candidates (batched or
  tree-speculative decoding).
- Sending fewer planes computes at lower precision and moves proportionally fewer bits. Measured on a
  real model this degrades output quickly unless the model is trained for it, so it is **not** used as
  a speed knob (`verification/results/plane_sensitivity.json`).

Everything that is not weight × activation (attention between activations, normalisation, sampling)
runs on the efficiency cores' vector units.

## Files

| File | Purpose |
|---|---|
| `rtl/lamina_dot64.sv` | One 64-input signed select-and-add unit (single balanced tree; original form kept as reference) |
| `rtl/lamina_gemv.sv` | Rows × lanes engine, stream protocol, activation store, accumulators |
| `model/lamina_model.py` | Bit-exact Python golden model; also generates test vectors |
| `tb/tb_lamina_gemv.v`, `tb/run_tb.py` | Self-checking testbench, run in Verilator and Icarus, with mutation checks |
| `tb/tb_dot64_equiv.v` | Single-tree add unit against the original two-tree form and a behavioural sum |
| `tb/vectors/real_w_codes.npy` | A 16 × 576 slice of real SmolLM2-135M weights, 4-bit quantised |
| `rtl/lamina_ramp.v` | Rev B: raises the weight stream's duty in steps after a start, so the core rail sees a ramp instead of a step |
| `tb/tb_lamina_ramp.v`, `tb/run_ramp_tb.py` | The ramp against its specification, four sizes including the 32 × 128 default, two simulators, planted bugs |
| `rtl/lamina_scale.v` | Rev B: applies each group's FP16 scale to Lamina's integer partial sums and rounds each output once to FP32 |
| `model/scale_model.py` | Exact golden model of the scale stage, itself checked against numpy and an exact rational search |
| `tb/tb_lamina_scale.v`, `tb/run_scale_tb.py` | The scale stage against the model: 10 cases, error flags, two simulators, planted bugs |

## Verification results (`verification/results/npu_gemv.json`)

| Case | Rows × lanes | Columns | Planes sent | Result |
|---|---|---|---|---|
| Random 4-bit weights, all planes | 8 × 1 | 256 | 3 of 3 | PASS in both simulators |
| Same, top 2 planes | 8 × 1 | 256 | 2 of 3 | PASS |
| Same, top plane only | 8 × 1 | 256 | 1 of 3 | PASS |
| Random 8-bit weights | 4 × 2 | 128 | 7 of 7 | PASS |
| Extreme values (overflow corners) | 4 × 4 | 128 | 3 of 3 | PASS |
| Real SmolLM2 weights | 8 × 2 | 576 | 3 of 3 | PASS |

Four deliberate faults injected into the RTL were all caught (4 of 4). The engine also runs inside
the integrated prototype (`soc/`), fed by the carousel from an emulated flash under firmware control.

## Size (`verification/results/synthesis.json`; Yosys, Nangate 45 nm research library)

| Block | NAND2 equivalents |
|---|---:|
| One select-and-add unit, single balanced tree (current) | 5,735 |
| The same unit in its original two-tree form | 21,050 |
| One row × lane including control share (upper bound, quick mapping) | 14,626 |
| 8 rows × 32 lanes (extrapolated) | about 3.7 million, roughly 0.3 mm² on N6 at an assumed density |

The add unit was first written as two gated chains, one for positive and one for negative terms,
subtracted at the root. Since −x = ~x + 1, one tree of conditionally inverted activations plus a
population count of the negative terms gives the same sum with 73% fewer gates. Both forms are in
`rtl/lamina_dot64.sv` (parameter `SINGLE_TREE`); `tb/tb_dot64_equiv.v` checks them against each
other and a behavioural sum on corner and random vectors (20,532 in both simulators in the
regression; 200,532 in Verilator during development).

Not placed and routed for silicon: no timing closure and no power figure. On an FPGA the engine is
placed and routed inside the prototype SoC (`documentation/prototype-roadmap.md`). The energy per operation used in the
system model (20 fJ per lane-bit) is an estimate made before this optimisation and was not revised.

## What the lanes buy: measured tokens per weight sweep

One sweep of the weights can check several candidate tokens at once, one per lane. With
speculative decoding a small draft model proposes a tree of likely continuations, the target model
checks every node in one sweep, and decoding advances by every token the target agrees with. The
text produced is exactly what the target would have written alone.

`model/spec_tree.py` measures the agreement instead of assuming it (`make spec`). The target writes
greedy continuations of 16 prompts (explanations, code, a story, arithmetic, a translation); the
draft reads the same text and the rank it gave each of the target's tokens is recorded; a tree is
built for each lane count from the ranks on half of the prompts and decoding is replayed on the
other half, then the halves are swapped. Draft: SmolLM2-135M. Targets: SmolLM2-360M (2,560 tokens)
and SmolLM2-1.7B (2,355 tokens), which share its tokenizer.

| Lanes | 360M target: tree | chain | 1.7B target: tree | chain | Draft runs per sweep (1.7B, tree) |
|---:|---:|---:|---:|---:|---:|
| 1 | 1.00 | 1.00 | 1.00 | 1.00 | 0 |
| 2 | 1.78 | 1.78 | 1.75 | 1.75 | 1 |
| 4 | 2.86 | 2.86 | 2.71 | 2.71 | 3 |
| 8 | 3.83 | 3.83 | 3.49 | 3.49 | 7 |
| 16 | 4.51 | 4.39 | 4.18 | 3.87 | 12 |
| 32 | 5.33 | 4.52 | 4.81 | 3.99 | 23 |

The draft's first choice was the target's token 79% of the time against the 360M
target and 76% against the 1.7B target; its second choice 10%, its third 5% (1.7B).
"Chain" is ordinary speculative decoding, one guess per position.

What this says about the design:

- **Eight lanes turn one sweep into about 3.5 tokens** with a draft 13 times smaller than the
  target. Up to eight lanes the best tree is a plain chain; branching only pays from 16 lanes.
- **Returns fall quickly.** Going from 8 to 32 lanes adds 38% more tokens per sweep for four times
  the lane area. The product's 32 lanes are not justified by this measurement alone; 8 to 16
  would be, with the rest reserved for serving several requests at once. That is a finding
  against the current sizing and is recorded as such in `inventions/register.md` (INV-03).
- **The draft is not free.** Each sweep needs the draft to run once per tree node that has
  children: 7 times for 8 lanes. If one draft run costs a fraction r of one target sweep, the gain
  is tokens-per-sweep ÷ (1 + runs × r). With the tier model's figures (a target sweep from flash
  at 4.07 per second; a 0.5-billion-parameter draft in DRAM at 9.6 sweeps per second per 8 billion
  parameters, so r ≈ 0.026) 8 lanes would give 3.49 ÷ 1.18 ≈ 3.0 times the token rate. Both
  factors in that example are model outputs, and the acceptance was measured on smaller models
  than the example assumes.
- Attention over a tree of candidates and the bookkeeping for rejected branches run on the CPU and
  are not costed here.

**On the ternary models (rev B).** The same measurement with Ternary Bonsai 1.7B drafting for
Ternary Bonsai 8B (PrismML, 2-bit GGUF files with 64-weight groups, which store the same ternary
values; 16 prompts, 2,560 target tokens, greedy, the models' "no thinking" chat format):

| Lanes | 1 | 2 | 4 | 8 | 16 | 32 |
|---|---:|---:|---:|---:|---:|---:|
| Tokens per sweep, tree | 1.00 | 1.78 | 2.84 | **3.87** | 4.57 | 5.42 |
| Tokens per sweep, chain | 1.00 | 1.78 | 2.84 | 3.87 | 4.44 | 4.59 |

The draft's first choice was the 8B's token 78.9% of the time (second 10.8%, third 3.7%). With
the 8B's 10.6 weight sweeps a second from flash (`architecture/rev-b.md`), 8 lanes would give
about 3.87 ÷ (1 + 7 r) times that in tokens a second, r being one draft run's cost as a fraction
of a sweep; the draft's cost and the CPU's tree bookkeeping are not measured.
`verification/results/spec_tree_bonsai8b.json` (model hashes included).

Results: `verification/results/spec_tree_360m.json`, `spec_tree_1700m.json` (with the model file
hashes and the start of each continuation, to show the text is ordinary prose and code). Prior work
on tree-structured speculation: SpecInfer and Sequoia (this script uses Sequoia's assumption that
acceptance depends on the draft's rank, and builds its tree greedily by path probability instead of
by Sequoia's dynamic programme), and for flash-resident weights Lever and FOREST
(`research/sources.md`).

## Rev B: ternary weights and scale groups

Ternary models need two planes per chunk (sign and non-zero) instead of four for 4-bit codes.
`memory/rtl/strata_trit_unpack.v` turns base-3 bytes from the flash into exactly those two beats,
and `lamina_gemv` has a `GROUP_CHUNKS` parameter: the beat that closes a scale group publishes the
group's partial sums and clears the accumulators in the same clock, so one result leaves per group
with no stall. With `GROUP_CHUNKS = 0` the engine behaves as before; the original tests and planted
bugs still pass. With `GROUP_RUNTIME = 1` the group size comes from an input instead of the
parameter, so one engine serves both kinds of sweep (the prototype SoC sets it by register). The chain is tested end to end on real Ternary Bonsai 8B weights
(`verification/results/trit_path.json`, `memory/ternary/README.md`).

At the flash's 19.2 GB/s of base-3 bytes (96 G trits a second) the engine needs 12 rows at 300 MHz
or 8 rows at 400 MHz. `lamina_ramp.v` brings a start up over 32 stairs of 128 clocks (13.7 µs),
slow enough for the regulator to follow: in ngspice, with the regulator's control loop modelled,
the core rail's droop on a 5 A start falls from 20.3 to 4.3 mV, for 1,984 beat slots per start
(`power/README.md`).

### The scale stage (`rtl/lamina_scale.v`)

Lamina adds up ±activations as integers; each group of 128 weights has an FP16 scale. The stage
after it multiplies every group's partial sums by that group's scale and adds the groups up, then
rounds each output once to FP32. It keeps the sum exact: an FP16 value is an 11-bit integer times
a power of two, so each product is an integer shifted into a fixed-point accumulator whose last
bit is 2⁻²⁴ (the smallest FP16 step), wide enough that no sum can overflow. The only rounding is
the final one, to nearest with ties to even, so the result is the correctly rounded FP32 of the
exact sum, which no floating-point accumulation order gives. Scales sit in two banks: software
fills one while the other is in use (an error flag catches a write to the busy bank). A group whose
scale is infinite or NaN turns its row's output into NaN. Lamina's new `y_end` pulse marks each
block's end, so a block with a missing or extra group is flagged instead of shifting every later
result.

| Check | Result |
|---|---|
| Golden model against numpy and an exact rational search | All 65,536 FP16 patterns decode; 13,563 roundings against numpy and 6,437 against the exact search agree; 5 hand-made edge cases |
| Stage against the model, Verilator and Icarus (`run_scale_tb.py`) | 10 cases (1 to 4 steps a group, 1 to 16 groups, extreme values, non-finite scales, 4 error cases) pass; back-to-back blocks 40 beats in 406 cycles; 14 of 14 planted bugs caught |
| Chained after the unpacker and Lamina (`memory/tb/run_trit_tb.py`) | Real Ternary Bonsai 8B weights (layer 21 `down_proj`) with their real FP16 scales: 16 of 16 outputs equal the correctly rounded FP32; 96 more on random blocks; 9 of 9 planted bugs caught |
| Size (Yosys, Nangate 45 nm, upper bound) | 108,070 NAND2-equivalents for 8 multiply units serving 16 outputs; about 9,600 per unit. For the product's 8 rows × 32 lanes, about 0.68 million, 18% of Lamina's own 3.74 million |

The multiply sits after the integer sums, so its cost is per group, not per weight: one multiply
per 128 weights per output. The FP32 conversion runs one clock after the last multiply-accumulate
of a block, on registered sums. In one clock, multiply, add and convert took 58.7 ns on the FPGA
(17 MHz against its 25 MHz target); the chip gets the same two-step path at 3.3 ns a clock (no
timing analysis for N4P has been run). The register costs 3.5% of the stage. Sharing the FP32 converters, or narrowing the accumulators to each
row's known exponent range, would cut the size further; neither is built.

### In the integrated prototype (`soc/`)

The whole ternary path also runs inside the prototype SoC, under its firmware
(`soc/rtl/strata_periph.v` built with `TERNARY = 1`, `soc/run_proto.py`):

- the packed bytes of a sweep are dealt beat by beat to the four flash tracks in the order the
  carousel reads them, so all four tracks stream at once;
- a small gearbox joins carousel beats (ROWS × 8 bytes) into the unpacker's 64-byte beats;
- Lamina runs in scale-group mode with the group size set by a register (`GROUP_RUNTIME`), so
  the same engine still serves bit-plane sweeps;
- the firmware loads each row block's FP16 scales into the scale stage's two banks before a
  sweep, and results land in a result memory split into as many banks as the scale stage writes
  words per clock.

The firmware runs two passes over a real Ternary Bonsai 8B slice (8 rows × 1,024 inputs, 8 scale
groups per row) with different activations, after the bit-plane test. Every FP32 result equals the
golden model bit for bit, in Verilator and Icarus, at all five array sizes
(`verification/results/prototype_soc.json`). The planted bugs checked there (beat order in the
gearbox, scale-bank select, group mode off, result addressing, a code word changed in flash and a
byte that is not a code word) each make the firmware report a failure. The Linux driver runs the
same sweeps through `/dev/strata-wp` (`drivers/README.md`). On the ECP5-85F the 4 × 2 build with
the path places and routes at 31.7 MHz against its 25 MHz target, and the 8 × 2 build at 25.3 MHz
in 75% of the logic cells (`documentation/prototype-roadmap.md`). Before the rev B.1 unpacker the
8-row build needed 99% of the logic cells and did not fit.

## Known gaps

- No runtime. A Linux driver exists at prototype scale and is tested against the RTL
  (`drivers/README.md`); nothing above it runs a model through it yet.
- Convolution and attention are not accelerated. Image and speech models with large dense layers
  benefit; others run on the CPU vector units or the GPU.
- The measurement of what the lanes buy (section above) was repeated at the 8-billion-parameter
  size on the ternary models, with greedy decoding only; sampling, thinking-mode text and the
  draft's own cost are not measured.
