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

## Known gaps

- No driver or runtime. The register interface is fixed in `drivers/include/strata_regs.h` and
  exercised by `soc/firmware/main.c`; the plan is in `operating-system/README.md`.
- Convolution and attention are not accelerated. Image and speech models with large dense layers
  benefit; others run on the CPU vector units or the GPU.
- Whether tree-speculative decoding makes the lanes useful depends on the acceptance rate for the
  model in use. Published results exist (Lever, FOREST); nothing was measured here.
