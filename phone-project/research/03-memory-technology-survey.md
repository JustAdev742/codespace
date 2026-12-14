# 03 — Memory technology survey and feasibility

Purpose: decide whether a "radically cheaper, faster, lower-power memory" is physically
achievable for a phone, and where real leverage exists. Every technology is placed in one of the
four classes the brief requires:

- **C1** existing commercial technology
- **C2** existing research technology
- **C3** new architectural invention using existing materials (ours; see `inventions/`)
- **C4** new physical device requiring laboratory research

Density and cell-size figures are approximate values from published die analyses and vendor
papers. Where a number was checked against a source on 2026-12-14 the source is given; otherwise
it is marked *(literature, not re-verified)*.

## 1. The market fact that drives the whole design

| Item | Value | Date | Source | Confidence |
|---|---|---|---|---|
| DDR5 16 Gb (2G×8) spot, session average | US$54.00 per chip = **$27/GB** | 2026-12-14 | TrendForce DRAM spot page | VERIFIED (public spot quote) |
| 512 Gb TLC NAND wafer-level die, spot average | US$10.07 per die = **$0.157/GB** | 2026-12-07 | TrendForce NAND wafer spot page | VERIFIED (public spot quote) |
| LPDDR5 contract | about $10/GB after roughly 3× rise since 2025 Q1 | mid-2026 | SemiAnalysis via Wccftech | Reported, secondary |
| Mobile DRAM long-term agreements | $7.8–21 per GB ($500–1,350 per 64 GB) | 2026-05 | Wccftech citing a tipster | Reported, weak |
| Memory share of smartphone BOM | 40%; DRAM now the most expensive single part in premium phones | 2026 Q2 | Counterpoint Research | Reported, analyst |

At spot prices a gigabyte of DRAM costs about **170× a gigabyte of NAND**; at the reported
contract price about 60×. A phone carrying 16 GB of LPDDR5X is carrying $130–330 of DRAM.
The cheapest gigabyte of DRAM is the one the phone does not need.

## 2. Technology by technology

### Volatile, mutable

| Technology | Class | Cell / density | Speed | Standby | What limits it |
|---|---|---|---|---|---|
| 6T SRAM | C1 | ~0.02 µm² HD cell at 3–5 nm, ~30–38 Mb/mm² in macros *(literature)* | <1 ns | Leakage, no refresh | ~12× less dense than DRAM on wafers that cost ~4× more. Fine for caches, hopeless for gigabytes. |
| DRAM 1T1C (LPDDR5X/6) | C1 | ~0.45 Gb/mm² at 1β/1c *(literature)* | 10–20 ns core; LPDDR5X 8533 Mb/s per pin; LPDDR6 in production from 2026 H2 | Refresh, ~mW per GB | The capacitor. It does not scale below ~10 nm, cannot be made in a logic process, and its supply is being diverted to HBM. |
| HBM3E / HBM4 | C1 | Same cell, TSV stack, 1024–2048 I/O | >1 TB/s per stack | Refresh | Several times LPDDR cost per GB, thick, hot. Not a phone part. |
| LPW / LLW DRAM ("mobile HBM") | C1 emerging | DRAM, wide I/O, vertical wire or copper pillar fan-out | Samsung LPW reported at 204.8 GB/s and 1.87 pJ/bit | Refresh | Reported first phones 2027–2028. Still DRAM cost per bit, plus packaging. |
| 1T1C trench/stack eDRAM | C1 legacy | 2–3× SRAM density | 1–2 ns | Refresh | Needs capacitor process modules that foundry FinFET/GAA nodes do not offer. |
| 2T/3T gain-cell eDRAM in standard logic | C2 → C1 starting | ~2× SRAM density, no extra masks | ns-class, non-destructive read | Retention µs–ms at advanced nodes; needs refresh | Short retention; read margin. Commercialisation under way (RAAAM), open compilers exist (OpenGCRAM). |
| IGZO 2T0C capacitorless gain cell | C2 | BEOL-compatible, 4F² proposed with vertical transistors, stackable | Slower write (low-mobility oxide) | imec: >400 s (2020), >1000 s retention and >10¹¹ endurance (2021) | Variability, 3D integration, sense amplifiers. Research only. |
| 3D DRAM-on-logic (Winbond CUBE and similar) | C1 niche | 1–8 Gb DRAM die bonded to an SoC | Very wide, <1 pJ/bit claimed | Refresh | Custom die pairing; small capacities; supply chain. |

### Non-volatile

| Technology | Class | Density | Read | Write / endurance | Verdict for a phone |
|---|---|---|---|---|---|
| 3D NAND (TLC, SLC mode) | C1 | ~15–29 Gb/mm², 218–332 layers; ~$0.16/GB | Page read ~40 µs (Kioxia's ISSCC 2025 result implies this baseline); Toggle DDR 6.0 interface 4.8 Gb/s = 600 MB/s per 8-bit channel | Slow, block erase; SLC ~10⁵ cycles *(literature)* | Cheapest bits by two orders of magnitude. Latency is fatal for random access and irrelevant for scheduled streaming. |
| Low-latency SLC NAND (Z-NAND, XL-FLASH) | C1 | Lower (short strings, SLC) | Single-digit µs *(vendor literature, not re-verified)* | Better than TLC | Attractive but single-sourced and priced above TLC. |
| High Bandwidth Flash (HBF) | C1 emerging | 8/16-high TSV NAND stacks, up to 512 GB | Spec grades 0.4–3.0 TB/s over UCIe | NAND | Standard published 2026-08-04; samples early 2027; datacentre package. Too thick and costly for a phone today. |
| STT-MRAM | C1 embedded | 1T1MTJ, ~0.03–0.05 µm² at 22–16 nm *(literature)* | ~ns–10 ns | 0.1–1 pJ/bit; endurance trades against retention | Replaces eFlash. Not dense enough for main memory. Suitable for boot code and secure storage. |
| SOT-/VCMA-MRAM | C2 | — | sub-ns possible | — | Research. Candidate for cache, not for gigabytes. |
| ReRAM | C1 embedded | 1T1R at 40–12 nm | ns-class | 10⁴–10⁶ cycles | Small embedded NVM. On Europractice's 2026 list as a TSMC 22 nm option. |
| HfO₂ FeRAM (1T1C) | C2 | DRAM-like | DRAM-like, **destructive read** | 10¹⁰–10¹⁵ claimed | Read-heavy workloads consume endurance. Rejected for weights (see section 5). |
| FeFET | C2 → C1 niche | 1T | ns read | 10⁴–10⁶ | Offered on GlobalFoundries 28 SLPe (Europractice lists it at €15,080/mm² MPW). Small arrays. |
| CBRAM | C1 niche | Small arrays | — | Limited | Not a gigabyte technology. |
| PCM / 3D XPoint | C1 discontinued | Cross-point | ~100 ns–1 µs | 10⁶–10⁸ | Optane was withdrawn in 2022 on cost. Selector-only memory is research. |

### Memory with computation

| Technology | Class | Note |
|---|---|---|
| DRAM processing-in-memory (Samsung HBM-PIM / LPDDR5-PIM, SK hynix AiM, UPMEM) | C1/C2 | Works, but requires DRAM vendors to build custom dies. |
| In-flash computing for LLMs: Cambricon-LLM (2024), KVNAND (2025), NVLLM (2026) | C2 | Simulation results. All need a custom NAND die or wafer-to-wafer bonded logic. |
| SK hynix "High Bandwidth Storage": DRAM + NAND in one mobile package | C1 announced | Reported for 2029–2031. |

## 3. Why there is no cheaper mutable memory to invent on paper

Cost per bit is, to first order, `(wafer cost per mm²) × (cell area) / (array efficiency × layers)`.

- DRAM's cell is already ~6F² at F ≈ 12 nm. Only a smaller cell or more layers beats it.
- Every capacitor-free candidate (gain cells, MRAM, ReRAM, FeFET) has a *larger* planar cell
  than DRAM. They win against SRAM, not against DRAM.
- The one route to structurally cheaper mutable memory is **monolithic 3D stacking of
  capacitor-free cells**, the way NAND went vertical. IGZO 2T0C is the leading candidate and it is
  a laboratory technology with open problems in variability, write speed and sensing.

Conclusion, stated plainly: **this project cannot invent a cheaper DRAM replacement by design
work alone, and does not claim to.** A new storage material without a fab and a characterisation
lab would be fiction. What can be engineered today is the *architecture*: put each class of data
on the cheapest medium that meets its real latency and bandwidth need.

## 4. Where the leverage actually is

What occupies a phone's DRAM, and what each class really requires:

| Data class | Typical share on an AI-capable phone | Mutable? | Latency need | Access pattern | Cheapest adequate medium |
|---|---|---|---|---|---|
| LLM / vision model weights | 2–8 GB | **No** | None if scheduled | Whole-tensor sweeps in a known order | NAND, streamed |
| Cold anonymous pages (background apps) | 2–5 GB | Yes, rarely | ~10–100 µs acceptable | Sparse | Compressed DRAM, then NAND |
| File-backed page cache (code, resources) | 2–4 GB | No | ns for hot code | Random | DRAM for hot pages only |
| Hot heap, stacks, KV cache, activations | 2–4 GB | Yes | ns | Random | DRAM |
| GPU textures and render targets | 0.5–2 GB | Mostly no / yes | ns | Random / streaming | DRAM |
| Short-lived on-die buffers (NPU activations, tile buffers, line buffers) | tens of MB | Yes, lifetime µs–ms | ns | Streaming | SRAM today; gain cells need no refresh if retention ≥ data lifetime |

The shares are engineering estimates, not measurements; they exist to show the structure of the
problem. Two rows carry most of the opportunity:

1. **Weights are read-only and consumed in a fixed order.** NAND's 40 µs latency disappears when
   reads are issued 40 µs before the data is needed. What remains is bandwidth and energy per
   bit, which is an interface and packaging question, not a physics barrier.
2. **Cold anonymous pages compress.** Android already does this in software (zram). Doing it in
   the memory controller removes the CPU cost and most of the latency.

## 5. Ideas examined and rejected

| Idea | Why it fails |
|---|---|
| MRAM or ReRAM as main memory | Cell several times larger than DRAM and made on logic wafers: more expensive per bit, not less. |
| FeRAM for model weights | 1T1C ferroelectric read is destructive; every read is a write-back. At tens of full-model reads per second a 10¹² endurance budget is consumed in months of heavy use. |
| Execute-in-place of application code from NAND | Random 4 KB reads at ~40 µs each turn every instruction-cache miss chain into a page-fault-class stall. Needs a sub-µs NVM that is not available at NAND cost. |
| TSV-stacked DRAM or HBM in the phone | Solves bandwidth, worsens the actual 2026 problem (DRAM cost and supply), adds thickness and heat. |
| Custom compute-in-flash NAND die (Cambricon-LLM/NVLLM style) | Technically promising, but requires a NAND vendor to tape out a custom array or bonded logic wafer. A new entrant cannot buy that; it contradicts "realistic manufacturing pathway". Kept as a research track only. |
| "Compress the model weights losslessly" | Measured on real 4-bit weights in `memory/model/weight_stats.py`: see `verification/results/` for the entropy actually obtained. Quantised weights are close to incompressible; the idea is kept only where the measurement supports it. |
| A new storage material proposed without a lab | Not science. |

## 6. Prior art that constrains our novelty claims

Found by search on 2026-12-14. These are close to what this project builds; none is ours.

| Work | Date | What it already covers |
|---|---|---|
| "LLM in a flash" (Apple), arXiv 2312.11514 | 2023-12 | Running LLMs with weights in flash, sparsity-aware loading, row–column bundling. |
| Cambricon-LLM, arXiv 2409.15654 | 2024-09 | NPU + dedicated NAND chiplet, in-flash compute, on-die ECC for weights, 70B models. |
| KVNAND, arXiv 2512.03608 | 2025-12 | Weights and KV cache both in compute-enabled 3D NAND, DRAM-free. |
| NVLLM, arXiv 2604.25699 | 2026-04 | Wafer-to-wafer stacked NAND + logic, page-level FFN weight access. |
| Lever, arXiv 2605.16786 | 2026-05 | Speculative decoding on smartphones with the target model flash-resident; I/O-aware token trees. |
| HBF standard (SK hynix, Sandisk) | 2026-08 | High-bandwidth NAND stacks for inference. |
| FOREST, arXiv 2611.27701 | 2026-11 | Tree speculation across HBF, RRAM and HBM. |
| Any-Precision LLM (2024), MatQuant (2025), MoBiQuant arXiv 2602.20191, BitNest arXiv 2610.02800, Any-Rate arXiv 2611.34402 | 2024–2026 | Nested / bit-plane weight formats, bit-major packing in separate memory regions, bit-nested speculative decoding. |
| BitMoD and earlier bit-serial accelerators (Stripes, UNPU, Bit-Pragmatic, Laconic) | 2016–2025 | Bit-serial arithmetic, bit-level sparsity. |
| IBM MXT, Compresso, TMCC, ZeroPoint IP; Apple WKdm; Linux zram | 1999–2022 | Hardware and software main-memory compression. |
| Qualcomm LLCC system cache; GainSight; Refrint | 2013–2025 | Shared partitioned system cache; lifetime-guided gain-cell memories. |

The consequence for `inventions/`: the *idea* of streaming weights from flash, the *idea* of
bit-nested speculation and the *idea* of hardware memory compression are all taken. What is left
to contribute is a specific hardware realisation that uses commodity parts, plus a small number
of mechanisms for which no prior art was found. Each is graded there.
