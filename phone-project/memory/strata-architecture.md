# Strata memory architecture

Status: architecture + verified RTL for three blocks + measurements on real data + an analytical
model. No flash hardware has been tested. Confidence levels as in the rest of the project.

## 1. The idea in one paragraph

There is no cheaper mutable memory to invent on paper (`research/03-memory-technology-survey.md`):
every credible DRAM replacement needs a fab process that does not exist at phone volume. What *can*
be changed is which data pays DRAM prices. Strata sorts data by how it is used and gives each class
the cheapest memory that can serve it. The largest win is the class that today costs the most:
neural-network weights — gigabytes that are read-only, read in a fixed order, and read completely
for every token. They do not need a random-access memory at all.

## 2. Tiers

| Tier | Medium | Holds | Size in Strata One | Status |
|---|---|---|---|---|
| S | SRAM ("Commons" shared pool) | L3 cache, NPU activations and attention scratch, ISP lines | 12 MB | Specified (`architecture/soc-architecture.md` §3) |
| D | LPDDR5X | Everything mutable: app heaps, page cache, GPU surfaces, KV cache | 8 GB | Commodity |
| C | LPDDR5X, compressed | Cold anonymous pages | 2 GB pool holding ~3.9 GB | RTL verified; value marginal (section 4) |
| W | Raw 3D NAND, SLC mode, 8 channels | Model weights as bit-plane tracks | 20–60 GB of SLC extents | RTL verified against a behavioural flash; physics unvalidated |
| U | The same NAND dies, TLC mode | User storage (host-managed FTL) | Remainder of 512 GB | Specified only |

Classification of the parts, as the brief requires:

| Class | Parts |
|---|---|
| Existing commercial technology | LPDDR5X; 3D NAND dies; SLC-mode operation of TLC media; ONFI NV-LPDDR4 interface; LDPC; software page compression (zram) |
| Existing research / recent industry direction | Streaming LLM weights from flash (Apple "LLM in a flash", Cambricon-LLM, KVNAND, NVLLM, Lever); High Bandwidth Flash; bit-serial accelerators (Stripes, UNPU, Bit Fusion, BitMoD); nested-precision models (MatQuant, Any-Precision LLM, BitNest); WKdm-class compressors |
| New architectural arrangements of existing materials (this project) | INV-01 schedule-replayed weight tier with extent-level read-disturb accounting (narrow novelty; the refresh piggy-backed on inference reads is specified, not in the RTL); INV-03 lane-shared plane-stream engine (low novelty); INV-04 lendable SRAM pool (low novelty, unbuilt). INV-02, protection graded per bit-plane, turned out to be mostly prior art and is adopted rather than claimed. Verdicts and prior art: `inventions/register.md` |
| New physical memory devices needing laboratory research | None proposed. Candidates (gain-cell on logic, IGZO 2T0C, FeFET) are surveyed and left as a research path, not designed here. |

## 3. Tier W — the weight tier

### 3.1 Physical organisation

- Eight raw NAND dies (512 Gb TLC each), one per ONFI NV-LPDDR4 channel at 2400 MT/s, in a
  system-in-package beside the SoC. The controller is in the SoC (as Apple does for its storage);
  there is no UFS device.
- Regions of every die are operated in **SLC mode** for weights: faster page reads, far higher
  endurance, and much lower raw bit error rate than TLC, at one third of the density. At
  $0.157/GB for TLC die (VERIFIED spot price) SLC-mode capacity costs about $0.71/GB packaged
  (estimate) against $10–27/GB for DRAM.
- Weights are stored as **sign-magnitude bit-planes**. Each plane is its own extent ("track"),
  striped across the eight channels: track 0 holds every weight's sign bit, track 1 the most
  significant magnitude bit, and so on. One 8-bit scale per 32 weights is stored with the layer metadata.
- **Channel timing.** At 2400 MT/s a bit lasts 417 ps. On the machine-routed board the members of
  a byte lane still differ by 1.6–16.6 ps after serpentines (median 7.0 ps; two of the eight lanes
  within 3 ps; `verification/results/nand_length_matching.json`), against the ±3 ps a matched
  layout would hold, and the package traces add an amount not yet known. The licensed channel PHY
  must therefore deskew each DQ bit against its strobe, on read and on write: a range of at least
  160 ps in steps no coarser than 1/64 of a bit (6.5 ps), so that what is left after training is
  within the ±3 ps the board budget assumed. The 160 ps was set when the lanes were 25–81 ps apart
  (twice the worst lane, leaving as much again for the packages); it is kept because the packages'
  share is still unknown, and the board now uses about 17 ps of it. The deskew is trained at
  power-up and again as the temperature moves. Commercial ONFI PHYs list per-bit deskew
  on both paths ([M31's ONFI PHY](https://www.m31tech.com/product/onfi-phy/), for example); a
  particular PHY's range and step are in its datasheet, which this project has not seen.
  **IMPLEMENTABLE**, as a requirement on licensed IP. A hand layout with room for serpentines would
  leave the PHY less to do.

### 3.2 Streaming (`memory/rtl/strata_carousel.v`)

The carousel replays a fixed schedule: for each 64-column chunk it takes one beat from the sign
track and one from each magnitude track in use, and hands them to the NPU with the stream opcodes
`lamina_gemv` expects. There is no logical-to-physical lookup, no command queue and no host
round-trip on the read path; pages are requested ahead of need whenever a track's FIFO has room for
a whole page, so the flash is never stalled mid-page.

Verified in simulation (`verification/results/carousel.json`): five cases including a slice of real
SmolLM2 weights and 8-bit weights at reduced precision, five consecutive sweeps each, in Verilator
and Icarus, results equal to plain integer linear algebra; the flash model confirms every page of an
active track is read exactly once per sweep and tracks beyond the requested precision are never
read. Each case also aborts sweeps (seven to ten per case), every second one aimed at a clock in
which a track would raise its next page request, found by looking inside the carousel: after each
abort every request raised is answered and every page on its way taken in, no new page is
requested, the read counts match the model with the aborted pages included, and the next sweep's
results are exact. 11 of 11 deliberately injected bugs are caught, six of them in the abort.

### 3.3 What it buys — model, not measurement

`memory/model/tier_model.py` (inputs and their confidence in `tier_inputs.yaml`):

| Weights for | Store | GB per sweep | GB/s | Sweeps/s | Flash/DRAM I/O J per sweep | Cost of the weight store |
|---|---|---|---|---|---|---|
| 3 B params, 4-bit | DRAM | 1.59 | 40.8 | 25.6 | 0.05 | $15.94 (contract) |
| | UFS 5.0 | 1.59 | 10.8 | 6.8 | 0.13 | $0.38 |
| | Tier W ×8 | 1.77 | 19.2 | 10.8 | 0.11 | $1.25 |
| 8 B params, 4-bit | DRAM | 4.25 | 40.8 | 9.6 | 0.14 | $42.50 (contract), $114.75 (spot) |
| | UFS 4.0 | 4.25 | 4.2 | 1.0 | 0.91 | $1.00 |
| | UFS 5.0 | 4.25 | 10.8 | 2.5 | 0.35 | $1.00 |
| | Tier W ×8 | 4.72 | 19.2 | 4.1 | 0.30 | $3.34 |
| | Tier W ×16 | 4.72 | 38.4 | 8.1 | 0.30 | $3.34 |

Read this table honestly:

- A "sweep" is one pass over the weights. With one lane it yields one token. The NPU's lanes let
  one sweep serve many activation vectors — all tokens of a prompt during prefill, or the nodes of a
  speculative decoding tree — so tokens per second can exceed sweeps per second. Measured on small
  models with greedy decoding (`npu/README.md`): 3.5 tokens per sweep with 8 lanes and 4.8 with 32,
  before the cost of running the draft model. Not measured at the 8 B size.
- DRAM is faster per sweep. Tier W ×8 reaches 42% of DRAM's sweep rate for an 8 B model at 8% of the
  memory cost; ×16 reaches 85%.
- A UFS 5.0 device gets 62% of Tier W ×8's rate with no new silicon. The advantage of Tier W over
  simply waiting for UFS 5.0 is a factor of 1.6 in rate at 8 channels, plus things a UFS device
  hides: SLC-mode extents, exact disturb accounting, per-plane protection, and no M-PHY power. If
  the read-disturb problem below is solved inside UFS firmware just as well, the case for Tier W
  narrows to those. That is a real possibility and is recorded as such.
- Flash I/O energy is about twice DRAM's per bit. For an 8 B model the flash costs 1.2 W while
  streaming; the whole phone draws about 3.1 W from the battery during generation, or roughly
  0.75 J per sweep (`power/results/power.json`).

Rev B adds ternary weights (`memory/ternary/README.md`, `architecture/rev-b.md`): real ternary
models store each weight as −1, 0 or +1 with one FP16 scale per 128 weights, packed here at five
trits a byte (1.6 bits) and decoded in the stream by `memory/rtl/strata_trit_unpack.v`.

| Weights for | Store | GB per sweep | Sweeps/s | I/O J per sweep | Flash life at 10⁶ reads per block |
|---|---|---|---|---|---|
| 8 B ternary, 1.6 bits (Ternary Bonsai 8B) | DRAM | 1.63 | 25.0 | 0.05 | — |
| | Tier W ×8 | 1.81 | 10.6 | 0.11 | 31.0 years |
| | Tier W ×4 (rev B value configuration) | 1.81 | 5.3 | 0.11 | 31.0 years |
| 27 B ternary, 1.6 bits (Ternary Bonsai 27B) | Tier W ×8 | 6.14 | 3.1 | 0.38 | 9.4 years |
| 27 B, 4-bit, for comparison | Tier W ×8 | 15.13 | 1.3 | 0.94 | 3.8 years |

The ternary rows count the weights read per token (all but the token embedding); the 4-bit 8 B
rows above count all 8 B. A 27 B model rewrites 371 GB of flash a day at the nominal usage, which is
why its life is shorter: read disturb (section 6) matters more, not less, with larger models.

### 3.4 Compute side (`npu/rtl`)

`lamina_gemv` consumes the plane stream: per clock, each row × lane unit adds up the activations
selected by 64 weight bits, with a shift-accumulate across planes. Verified against golden integer
results in two simulators with 4 of 4 injected bugs caught (`verification/results/npu_gemv.json`).
At 19.2 GB/s and a 400 MHz clock, 8 rows keep up with the flash; lanes multiply useful work per
sweep at about 14,600 gate equivalents each row × lane (upper bound, `verification/results/synthesis.json`).
Compute energy is estimated at under 1 mJ per sweep per lane — three orders of magnitude below the
I/O energy — which is why lanes are nearly free and bandwidth is everything.

## 4. Tier C — compressed pages, measured and demoted

`memory/rtl/spc_compress.v` / `spc_decompress.v` implement a WKdm-class word-pattern compressor
(known technique, not claimed as ours): one 32-bit word per clock, 16-entry dictionary, 8,300 +
12,200 gate equivalents. RTL equals the Python golden model on 13 pages including real process
memory, in two simulators, 5 of 5 injected bugs caught (`verification/results/spc_rtl.json`).

Measured on 32,000 real anonymous pages from four workloads we ran ourselves — CPython, Node/V8, a
JVM and native C (`verification/results/page_compression.json`):

| Compressor | Ratio |
|---|---|
| SPC (this hardware) | **1.93×** (4.4% of pages stored raw) |
| lz4 | 2.45× |
| zstd level 3 | 3.96× |

Conclusion: the hardware compressor works but loses to software lz4 on ratio, and software
decompression of a 4 KB page already takes only a few microseconds on a big core. A 2 GB compressed
pool yields +1.9 GB effective memory with SPC (worth about $19 of DRAM at the reported contract
price); the same pool under zstd would yield more. **Decision: Tier C ships as Linux zram with
zstd/lz4; SPC stays in the repository as a verified, optional low-energy accelerator, not a
headline feature.** This is an idea that was built, measured and found to be worth little.

## 5. Measurements that shaped Tier W

All on real SmolLM2-135M weights (Apache-2.0), 106 M weights in 210 matrices.

| Question | Result | Consequence |
|---|---|---|
| Can quantised weights be compressed losslessly? (`weight_stats.json`) | 4-bit codes have 3.59 bits of entropy; zlib-9 gives 1.10× | **Rejected.** No weight compressor in the tier. |
| Are bit-planes sparse enough to skip zero words? | 0.00% all-zero 64-bit words in every plane | **Rejected.** No zero-skip logic in the NPU. |
| Does dropping low planes give a cheap low-precision model? (`plane_sensitivity.json`, 8-bit stored) | Top 6 of 7 magnitude planes: KL 0.009 nats/token, effectively free. Top 5: KL 0.057, top-1 agreement 87%. Top 4: 70%. Top 3: 49%. | Only the last plane is free on this model without retraining. Truncation is **not** a general speed knob; nested-precision speculation needs models trained for it (prior art: MatQuant, BitNest). |
| Do bit errors matter equally in all planes? (same file, 8-bit) | Errors at a rate of 10⁻² in the three lowest planes: KL ≤ 0.004 (indistinguishable from the 0.0016 baseline for the two lowest). The sign and top two magnitude planes degrade visibly already at 10⁻⁴–10⁻³ (sign plane at 10⁻⁴: KL 0.016). | **Supported.** Protection can be graded by plane: strong ECC and tight scrub budgets on the top three planes, light ECC on the middle two, none on the lowest three. |
| How good is naive 4-bit quantisation here? | KL 0.31, top-1 agreement 68% against the float model | Our round-to-nearest quantiser is not good enough at 4 bits on a 135 M model. Published calibrated 4-bit methods do far better on multi-billion-parameter models; we have not reproduced that. The architecture stores 8-bit planes (storage is cheap) and streams 7 of them by default. |

The model is small; larger models are usually more tolerant, so these numbers are a conservative
indication, not a prediction for an 8 B model.

## 6. The scientific obstacle: read disturb

Every sweep reads every page of the weight extents, and each read weakly disturbs the other pages
of its block. `tier_model.py`, 8 B model, 8 channels, heavy use (50,000 sweeps/day):

| Assumed disturb limit (reads per block before rewrite) | Sweeps between rewrites | Rewritten per day | Endurance |
|---|---|---|---|
| 10⁵ (pessimistic) | 87 | 2,720 GB | 1.3 years |
| 10⁶ (planar-SLC literature figure, used as nominal) | 868 | 272 GB | 12.9 years |
| 10⁷ (optimistic) | 8,681 | 27 GB | 129 years |

The limit for 3D charge-trap NAND in SLC mode is **not known to us**; the only citable figures are
from planar flash. Between the pessimistic and optimistic ends the tier goes from impractical to
comfortable. This is the single most important unknown in the memory architecture. Confidence:
**RESEARCH**.

How the design responds:

1. **Exact accounting.** One sweep reads each page of an extent once, so one counter per extent
   replaces per-block read counters (`stat_reads`, `scrub_req` in the carousel; verified).
2. **Refresh piggy-backed on inference.** The data needed to rewrite an extent is the data the
   sweep has just read and corrected. The controller reprograms a slice of the image into fresh
   blocks from the stream as it goes; no extra read pass. (Specified; not in the RTL yet.)
3. **Rotation.** Rewrites land on different blocks each time, spreading program/erase wear across
   the free SLC pool; endurance above assumes 25% of the device is available for rotation.
4. **Graded budgets.** The three lowest planes tolerate bit error rates a hundred times higher
   (section 5), so their extents can run far past the limit of the top planes.
5. **Charge-time scrub.** Whatever is still owed is rewritten when the phone is on a charger.

The first laboratory task of the whole project is therefore a read-disturb characterisation of the
chosen die in SLC mode with full-block sequential reads (`documentation/prototype-roadmap.md`).

## 7. What Strata does not claim

- No new memory cell, material or process.
- No measured token rates; every rate is a model output from datasheet-class inputs.
- No claim that Tier W is faster than DRAM. It is cheaper per gigabyte of weights by roughly 13×
  at contract prices and more at spot, at 0.4–0.85× the sweep rate.
