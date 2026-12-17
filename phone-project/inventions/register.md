# Invention register

Rule applied throughout: an idea is called ours only for the part no prior art was found for, and
"not found in our searches" is not the same as "new". Searches were web and arXiv searches made in
December 2026; no patent attorney or professional search was involved. Where the searches found the
idea already published, the entry says so and the idea is listed as **adopted**, not invented.

## Summary

| ID | Name | What survives as possibly ours | Novelty verdict | Validation status | Confidence |
|---|---|---|---|---|---|
| INV-01 | Weight Carousel | Replaying a fixed read schedule with no address translation on the read path, and tracking read disturb with one counter per extent because the schedule is deterministic | **Narrow.** Streaming weights from flash, and refreshing flash that serves LLM weights, are both published | RTL verified in two simulators against a behavioural flash model; no flash hardware tested | EXPERIMENTAL; disturb physics RESEARCH |
| INV-02 | Plane-mapped protection | Grading *refresh budgets* (not only ECC) per bit-plane extent, sized from measured sensitivity | **Mostly prior art.** Graded ECC by bit significance in NAND is patented (US 10,691,537); bit-plane fetch is published | Sensitivity measured on a real 135 M model; layout exercised in RTL | EXPERIMENTAL |
| INV-03 | Lamina lanes | Sizing a bit-serial engine's rows to storage bandwidth and spending the rest on lanes | **Low.** Bit-serial accelerators and batched inference are established | RTL verified, synthesised | IMPLEMENTABLE |
| INV-04 | Commons | Lending last-level-cache ways as directly addressed accelerator scratch memory | **Low and unbuilt.** Shared system caches and way partitioning exist | Specification only | SPECULATIVE |
| INV-05 | Ternary carousel path (rev B) | Decoding fixed-rate base-3 trits inside the flash-to-NPU stream, laid out to Lamina's plane beats, with scale-group results published in the same beat; the fixed-rate choice backed by measurement on two real model families | **Narrow.** Base-3 packing (TerEffic, llama.cpp TQ1_0), ternary accelerators (TeLLMe) and flash-resident weights are all published | RTL verified in two simulators on real Ternary Bonsai 8B weights; 7/7 planted bugs caught; synthesised | IMPLEMENTABLE |
| — | Start-up current ramp (rev B) | Nothing: staggered ramp-up and di/dt throttling are patented (e.g. US 11,204,766) | **None (adopted)** | RTL cycle-exact in two simulators; with the board's regulator modelled from its datasheet in ngspice, droop 20.3 → 6.4 mV for a 13.7 µs ramp in 32 stairs, 11.5 mV at the worst tolerance corner (the 107 ns ramp first sized reaches 10.0 mV) | IMPLEMENTABLE |
| — | Strata Page Compressor | Nothing: WKdm-class compressor, known since 1999 | **None (adopted)** | RTL verified; measured 1.93× vs lz4 2.45× | VERIFIED as built; demoted |
| — | HSS/LMS boot ROM | Nothing: RFC 8554 | **None (adopted)** | 22/22 tests incl. QEMU | VERIFIED in emulation |

The honest overall statement: the 2024–2026 literature on running language models from flash moved
quickly and covers the main ideas this project started with. What this repository adds is a
phone-scale integration, verified RTL for the streamer and engine, measurements on real weights and
real memory pages, and a quantified account of the one obstacle (read disturb) that decides whether
the approach works. It does not add a new class of memory.

---

## INV-01 — Weight Carousel

1. **Name.** Weight Carousel (`memory/rtl/strata_carousel.v`).
2. **Problem.** An on-device language model needs gigabytes of weights; in DRAM they cost $10–27/GB
   and need refresh power. Reading them through a general storage stack (UFS, file system, page
   cache) is slow and energy-hungry.
3. **How it works.** Weights live in SLC-mode extents on raw NAND across eight channels. Because a
   dense transformer reads every weight once per token in a fixed order, the controller replays a
   stored schedule: sequential multi-channel page reads with exact read-ahead, no logical-to-physical
   lookup, no command queue, data delivered straight to the NPU. One sweep reads each page of an
   extent exactly once, so read-disturb state is a single counter per extent; at a budget the extent
   is rewritten, preferably from the stream just read (no extra read pass) or while charging, onto
   rotating blocks.
4. **What is different.** Not the idea of flash-resident weights. The specific points are (a) no
   address translation on the read path, (b) extent-level disturb accounting that falls out of the
   deterministic schedule, (c) integration in a phone SoC with the same dies serving user storage.
5. **Physically possible?** Yes in principle: standard NAND operations. Whether SLC-mode 3D NAND
   tolerates the read rate is unmeasured (see field 9).
6. **Developed elsewhere?** Closely related work exists: Apple, "LLM in a flash" (arXiv 2312.11514);
   Cambricon-LLM (2409.15654); KVNAND (2512.03608); NVLLM (2604.25699); Lever (2605.16786); the High
   Bandwidth Flash standard (2026) and FLINT (2608.25062); HBFresh, selective refresh for LLM
   inference on HBF (2611.36929); Synapse, whose "Fortify" counts reads per word line and overlaps
   refresh with compute (2611.29901). Read reclaim itself is standard SSD practice (e.g. Straw,
   2501.02517). We did not find the single-counter-per-extent formulation, but it is a small step.
7. **Estimated benefit.** Model output, not measurement: 19.2 GB/s on 8 channels; an 8 B-parameter
   4-bit model at 4.1 sweeps/s with ~$3 of NAND instead of ~$43 of DRAM; 0.30 J flash I/O per sweep.
   Against UFS 5.0 the rate advantage is 1.6× (`memory/model/tier_model.py`).
8. **Manufacturing cost.** Eight 512 Gb dies ≈ $80 at the verified spot die price before packaging —
   but they replace a UFS device of the same capacity, so the increment is the wider package
   (about 144 signal balls) and an 8-channel PHY (~1.5 mm² of N6, estimate).
9. **Required research.** Read-disturb limit of the chosen die in SLC mode under full-block
   sequential reads (nominal assumption 10⁶ reads per block gives 868 sweeps between rewrites and
   12.9 years of endurance; 10⁵ gives 1.3 years). Vendor access to raw die and trim modes. An LDPC
   decoder at 19 GB/s. A host-managed flash translation layer for the user-storage half.
10. **Prototype pathway.** (a) Done: RTL + behavioural flash in simulation. (b) FPGA board with an
    ONFI NAND socket: measure read disturb and real stream rate on one channel. (c) 28 nm MPW test
    chip with the carousel, NPU tile and one NAND PHY. (d) Eight-channel SiP.

## INV-02 — Plane-mapped protection

1. **Name.** Plane-mapped protection (layout assumed by `strata_carousel`; evidence in
   `memory/model/plane_sensitivity.py`).
2. **Problem.** Uniform ECC and uniform refresh treat every stored bit as equally important;
   weight bits are not.
3. **How it works.** Store each bit-plane of the weights as its own flash extent. Give each extent
   the protection its significance needs: strong LDPC and a tight read-disturb budget for the sign
   and top magnitude planes, light ECC for the middle planes, no ECC and a budget a hundred times
   looser for the lowest planes. Streaming at reduced precision simply never reads the low extents.
4. **What is different.** Extending the grading from ECC strength to *refresh budget per plane*,
   sized from a measured sensitivity curve, with one disturb counter per plane extent.
5. **Physically possible?** Yes.
6. **Developed elsewhere?** Largely, yes. US patent 10,691,537 (Sun et al., "Storing deep neural
   network weights in non-volatile storage systems using vertical error correction codes") forms
   ECC codewords from bits of equal significance with stronger codes for more significant bits.
   arXiv 2607.19623 builds an unequal-error-protection codec from bit-position sensitivity.
   Fetching only the needed bit-planes is in SmartQuant (2407.15866), TRACE (2509.03377) and, for
   SSD-resident models, PagedMoE (2611.03173). Sign-bit protection: arXiv 2001.08806.
7. **Estimated benefit.** Measured on SmolLM2-135M with 8-bit weights
   (`verification/results/plane_sensitivity.json`): bit error rates of 10⁻² in the three lowest
   planes leave KL divergence at ≤0.004 nats/token (baseline 0.0016), while the sign plane at 10⁻⁴
   already reaches 0.016. So three of eight planes need no ECC and two need little: roughly half of
   the ECC decode work and parity storage disappears, and the low extents can go ~100× longer
   between rewrites. Dropping planes as a speed knob does **not** work without retraining: top 5 of
   7 planes gives 87% top-1 agreement, top 4 gives 70%.
8. **Manufacturing cost.** None in hardware; a smaller LDPC decoder.
9. **Required research.** Repeat the sensitivity measurement on multi-billion-parameter models and
   with calibrated quantisers; check that error patterns of real flash (not independent random
   flips) behave the same; freedom-to-operate review against US 10,691,537.
10. **Prototype pathway.** Software first: extend `plane_sensitivity.py` to larger models and to
    burst errors. Then the FPGA/NAND rig of INV-01 with ECC disabled on the low extents.

## INV-03 — Lamina lanes

1. **Name.** Lamina (`npu/rtl/lamina_gemv.sv`).
2. **Problem.** When weights arrive at a fixed bandwidth, a conventional multiply-accumulate array
   is idle most of the time, yet each pass over the weights is expensive in I/O energy.
3. **How it works.** A multiplier-less engine consumes sign-magnitude bit-planes: each row × lane
   unit sums the activations selected by 64 weight bits per clock and shift-accumulates across
   planes. Rows are sized to the storage rate; additional lanes apply the same weight stream to
   further activation vectors (prompt tokens during prefill, nodes of a speculative tree, parallel
   requests), so one sweep's I/O energy is shared.
4. **What is different.** A sizing rule rather than a mechanism: rows from bandwidth, everything
   else to lanes.
5. **Physically possible?** Yes; verified RTL.
6. **Developed elsewhere?** Bit-serial accelerators: Stripes, Bit Fusion, UNPU, BitMoD. Batched
   matrix-vector products and tree-based speculative verification are standard. Not claimed as new.
7. **Estimated benefit.** Compute energy estimated at under 1 mJ per sweep per lane against 0.30 J
   of I/O, so a lane adds well under 1% energy for one more activation vector. Up to 14,600 gate
   equivalents per row × lane (synthesis upper bound, single-tree add unit).
   **Measured since** (`npu/README.md`, `verification/results/spec_tree_1700m.json`): with a draft
   model 13 times smaller than the target, one sweep yields 1.75 tokens with 2 lanes, 2.7 with 4,
   3.5 with 8, 4.2 with 16 and 4.8 with 32. The gain is real and it flattens: the step from 8 to
   32 lanes buys 38% for four times the lane area. On this evidence 8 to 16 lanes are justified
   for one user's decoding and the 32-lane figure is not; the extra lanes only pay for prefill
   and for serving several requests at once.
8. **Manufacturing cost.** About 0.3 mm² of N6 logic for 8 × 32 units (estimate from the gate count).
9. **Required research.** Place-and-route and power (the single-tree adder optimisation is done:
   5,735 against 21,050 gate equivalents per unit); the
   sequencer and the attention/normalisation path on RVV.
10. **Prototype pathway.** Done in simulation; next the FPGA prototype in `soc/`, then the MPW chip.

## INV-04 — Commons

1. **Name.** Commons shared SRAM pool.
2. **Problem.** L3 cache, NPU scratch and ISP line buffers each need megabytes of SRAM at different times.
3. **How it works.** One 12 MB pool of 16 ways; the kernel lends ways to accelerators as directly
   addressed memory and takes them back.
4. **What is different.** Lending cache ways as non-cache memory.
5. **Physically possible?** Yes.
6. **Developed elsewhere?** Shared system caches (Qualcomm LLCC, Apple) and way partitioning (Intel
   CAT) exist; scratchpad use of cache has been proposed in research. Not searched in depth; assume
   prior art.
7. **Estimated benefit.** Not quantified. No claim.
8. **Manufacturing cost.** Controller logic only; saves duplicated SRAM (not sized).
9. **Required research.** A workload model showing how often owners actually collide.
10. **Prototype pathway.** Trace-driven simulation before any RTL.

---

## INV-05 — Ternary carousel path (rev B)

1. **Name.** Ternary carousel path: `memory/rtl/strata_trit_unpack.v` and the `GROUP_CHUNKS` mode of
   `npu/rtl/lamina_gemv.sv`.
2. **Problem.** Tier W's speed is the flash's bandwidth divided by the bytes per token. Rev A's
   4-bit 8B model reads 4.72 GB per token: 4.07 tokens per second per sweep on eight channels.
   Ternary models now exist at 8B and 27B (Ternary Bonsai, Apache-2.0), but as distributed they use
   2-bit codes, 25% more than the information needs, and their one-scale-per-128-weights format
   would cost Lamina a bubble per group.
3. **How it works.** Trits are packed five per byte (base 3, 1.6 bits) in Lamina's beat order
   (chunk, row, column) with no padding anywhere. The unpacker takes 64 bytes per clock, decodes
   each byte through a 256-entry table of its five trits (rev B.1; the table is built at elaboration
   from a multiply by 171 and a shift, exact for every byte, and on an FPGA two tables share a block
   RAM), buffers 64-trit slots in eight banks and
   emits a sign plane and a non-zero plane per chunk, one beat per clock. Bytes 243–255 are not
   code words and are counted, so a flash error that escapes ECC is visible. In Lamina, the
   OP_MAG_LAST that closes a scale group also publishes and clears the accumulators, so groups
   cost no beat; the FP16 group scale is applied downstream.
4. **What is different.** Where the decoder sits (in the flash streaming path, so the 20% saving
   multiplies flash bandwidth, and the carousel keeps a fixed schedule with no per-block lengths),
   and the choice of fixed rate made on measurement: on Ternary Bonsai 8B (z = 0.3725) base 3 is
   within 1.3% of the order-0 entropy and smaller than a bitmap-plus-signs code; on BitNet b1.58
   2B4T (z = 0.414) it is within 2.3% (`memory/ternary/README.md`).
5. **Physically possible?** Yes: plain logic, verified in RTL.
6. **Developed elsewhere?** Base-3 packing at 1.6 bits: TerEffic (arXiv 2502.16473, FPGA, weights
   on chip), llama.cpp TQ1_0 and bitnet.cpp TL2 (CPU). Bitmap plus compacted signs: BITCOS (arXiv
   2609.16338). Ternary LLM accelerators: TeLLMe (arXiv 2504.16266) and TeLLMe v2 (2510.15926), the
   lookup-table generator of arXiv 2604.25183. Flash-resident weights: INV-01's references. Not found
   in our searches: base-3 decode inside a flash-to-NPU stream feeding a bit-plane engine. A small
   step from the published work.
7. **Estimated benefit.** Model output: Ternary Bonsai 8B at 10.6 sweeps/s from eight channels
   (8.6 with its 2-bit codes; rev A's 4-bit 8B 4.07, or 4.3 counting only the weights read per token
   as the ternary rows do); Ternary Bonsai 27B at 3.1 sweeps/s;
   flash I/O 0.113 J per 8B sweep against 0.295 J (`memory_tier_model.json`). How good the ternary
   models are is their publisher's claim (Bonsai 8B: average 75.5 on six benchmarks against 79.3 for
   Qwen3 8B in 16-bit), not measured here.
8. **Manufacturing cost.** 84,300 NAND2 equivalents for the rev B.1 unpacker, 129,800 before it (Yosys, quick
   mapping, an upper bound): under 0.01 mm² at N4P (estimate). Lamina needs 12 rows at 300 MHz (or 8 at
   400 MHz) to keep up with two planes per chunk: 0.03–0.08 mm² more (4 rows × 32 lanes at
   5,700–14,600 gate equivalents each, `synthesis.json`; estimate). No memory added.
9. **Required research.** The downstream scale multiply (FP16 × integer per group) is built and
   verified (`npu/rtl/lamina_scale.v`, every FP32 output correctly rounded on real weights; a
   standard operation, not part of the novelty claim). Quality of ternary models on the phone's tasks. Read disturb as INV-01 (the 27B model
   rewrites 371 GB a day at the nominal usage; endurance 9.4 years at the nominal disturb limit).
10. **Prototype pathway.** (a) Done: RTL chain on real weights in two simulators. (b) Done in the
    tools: the prototype SoC with the unpacker between carousel and Lamina and the scale stage after
    it runs its firmware on a real Bonsai 8B slice in two simulators and under the Linux driver, and
    places and routes on an ECP5-85F at 4 rows × 2 lanes (55% of the logic cells, 32.1 MHz against
    25 MHz) and at the product's 8 rows (76%, 26.6 MHz). With the unpacker before rev B.1 the
    8-row build needed 99% of the logic cells and did not fit. Not loaded on a board.
    (c) The 28 nm test chip of INV-01.

## Ideas tested and rejected

| Idea | Why it looked good | Evidence | Verdict |
|---|---|---|---|
| Lossless compression of quantised weights in the tier | Less flash I/O per token | 4-bit codes carry 3.59 bits of entropy; zlib-9 1.10×, lzma 1.10× (`weight_stats.json`) | Rejected: 10% is not worth a decompressor at 19 GB/s |
| Skipping all-zero words in bit-planes | Sparse planes would save adds and I/O | 0.00% of 64-bit plane words are zero in every plane of real weights | Rejected |
| Plane truncation as a run-time speed knob / self-speculation | Read fewer planes for a faster draft | Top 5 of 7 planes: 87% top-1 agreement; top 4: 70% (`plane_sensitivity.json`) | Rejected without nesting-aware training (prior art: MatQuant, BitNest) |
| Hardware page compressor as a headline feature | "More RAM for free" | SPC 1.93× vs lz4 2.45× vs zstd 3.96× on 32,000 real pages | Demoted to an option; software zram is better on ratio |
| Phase-change thermal buffer | Longer bursts | 600 J (≈3 g) adds ~2 minutes at 8 W; no steady-state gain (`thermal.json`) | Rejected: the volume is worth more as battery |
| Replicating weight extents to dilute read disturb | N copies, each read 1/N as often | Arithmetic: rewrites per day are unchanged; only refresh latency improves | Rejected as an endurance measure |
| A new memory cell (gain cell on logic, IGZO 2T0C, FeFET) designed here | Cheaper mutable memory | No process access; cannot be validated on paper (`research/03-memory-technology-survey.md`) | Not attempted; research path only |
| In-flash computation (analog or digital inside the NAND die) | Removes the I/O bottleneck | Requires custom NAND dies from a memory vendor | Rejected for a first product |
| Embedded FPGA "longevity fabric" | Field-upgradable accelerators | Commercial eFPGA IP exists; 5–10× area of hard logic | Deferred; not novel |
| Four big cores | Benchmark parity | 2.9 W sustained ceiling | Rejected (ADR-001) |
| Variable-rate ternary code in hardware (presence bitmap + compacted signs) | Fewer bits when many weights are zero | 1.628 bits on Ternary Bonsai 8B vs 1.600 for base 3; 1.586 on BitNet 2B4T (0.9% less) (`ternary_stats.json`) | Rejected: no gain worth a variable schedule |
| Three-level NAND cells, one weight per cell | 1.585 bits per cell instead of SLC's 1 | Capacity is not the limit (27B ternary uses 6.1 GB of ~170 GB SLC-mode space); on commodity dies a 3-level read needs two page reads, halving the stream rate. Prior art not searched | Rejected on engineering grounds |
| 4 × 1 Tb dies at 4,800 MT/s instead of 8 × 512 Gb at 2,400 | Half the channels, same capacity | Die array rate unknown: 6 planes at an assumed 25 µs SLC read give 3.9 GB/s per die, 15.7 GB/s in all (−18%) | Deferred until a datasheet gives tR |
| N3E instead of N4P | Lower energy per operation | SRAM bit cell barely shrinks from N5 and a third of the die is SRAM; costlier masks | Deferred |
| A GPU of our own design | No royalty | No Vulkan driver stack; years of work; the brief forbids API claims without one | Rejected |

## Prior art consulted

| Topic | Reference |
|---|---|
| Weights streamed from flash | Alizadeh et al., "LLM in a flash", arXiv 2312.11514; Cambricon-LLM, arXiv 2409.15654; KVNAND, arXiv 2512.03608; NVLLM, arXiv 2604.25699; Lever, arXiv 2605.16786; FLINT, arXiv 2608.25062 |
| Refresh / read disturb for flash-resident models | HBFresh, arXiv 2611.36929; Synapse, arXiv 2611.29901; Straw, arXiv 2501.02517; Cai et al., read-disturb characterisation, arXiv 1805.03283 |
| Graded protection by bit significance | US 10,691,537; arXiv 2607.19623; arXiv 2001.08806; arXiv 2001.03814 |
| Bit-plane layout and precision-proportional fetch | SmartQuant, arXiv 2407.15866; TRACE, arXiv 2509.03377; PagedMoE, arXiv 2611.03173 |
| Nested precision and speculation | MatQuant; Any-Precision LLM; BitNest, arXiv 2610.02800; MoBiQuant, arXiv 2602.20191 |
| Bit-serial accelerators | Stripes (MICRO 2016); Bit Fusion (ISCA 2018); UNPU (ISSCC 2018); BitMoD (HPCA 2025) |
| Memory compression | Wilson & Kaplan WKdm (1999); IBM MXT; zram |
| Hash-based signatures | RFC 8554; NIST SP 800-208 |
| Ternary packing and accelerators | TerEffic, arXiv 2502.16473; TeLLMe, arXiv 2504.16266; TeLLMe v2, arXiv 2510.15926; LUT accelerators, arXiv 2604.25183; BITCOS, arXiv 2609.16338; llama.cpp TQ1_0; bitnet.cpp TL2 |
| Supply droop and current ramps | US 11,204,766 (proactive di/dt mitigation); US 9,753,525 (droop mitigation by licence state); staggered ramp-up and current-ramp control in reconfigurable processors (US 12,416,961; US 12,493,337) |
| Capacitor-less and 3-D DRAM (research paths only) | imec IGZO 2T0C (IEDM 2020, 2021); NEO Semiconductor 3D X-DRAM (TCAD projections, test chips expected 2026) |
