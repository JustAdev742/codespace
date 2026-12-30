# 02 — Competitive position: what this platform can and cannot beat

The brief asks for a phone that outperforms conventional smartphones in fourteen categories.
This file answers each one honestly before any architecture is drawn. Nothing here is a
measurement by this project.

## Where the 2026 flagship stands (public reporting, not re-measured)

- Application processors on 3 nm-class processes, heading to 2 nm; custom wide out-of-order
  cores clocked above 4 GHz.
- 12–16 GB LPDDR5X, with LPDDR6 entering production in 2026 H2; UFS 4.1, with UFS 5.0
  (up to 10.8 GB/s) published in February 2026 and sampling.
- Silicon-carbon batteries of 7,000 mAh and above with reported volumetric densities over
  900 Wh/L (manufacturer figures).
- Memory has become the most expensive part of the phone (Counterpoint, 2026 Q2).

## Category by category

| # | Category in the brief | Can a XiangShan-based platform lead? | Position we design for | Basis |
|---|---|---|---|---|
| 1 | CPU single-thread | **No** | 2020–2021 flagship class | Measured KMH-V2 silicon: >15 SPECint2006/GHz at 2.1 GHz on 12 nm. Flagship cores are several times faster. |
| 2 | CPU multi-thread | No | Mid-range 2026 class | 2 big + 6 efficiency cores; bounded by the same per-core gap. |
| 3 | GPU | No | Upper mid-range | Licensed GPU IP at an older node; no access to the largest custom GPUs. |
| 4 | AI acceleration — peak TOPS | No | Competitive mid-range | Compute is not the constraint for on-device LLMs; memory is. |
| 5 | AI — largest model that runs locally, per dollar | **Yes, plausible** | Lead | Weights held in NAND at ~1/60–1/170 the cost per GB of DRAM. Depends on `inventions/` INV-01. |
| 6 | Memory bandwidth | No for DRAM; **yes for read-only tensor streaming per dollar** | Parity on DRAM, lead on weight-tier capacity | LPDDR5X is a commodity; the weight tier is ours. |
| 7 | Memory efficiency (useful capacity per DRAM GB) | **Yes, plausible** | Lead | Hardware compression tier plus keeping weights out of DRAM. |
| 8 | Power efficiency | No at the transistor level | Behind by the process gap | An N6-class SoC uses roughly twice the energy per operation of an N3 SoC (foundry-published node-to-node gains compounded; estimate). |
| 9 | Battery life | **Yes, by capacity** | Lead or parity | A thicker device with a larger cell can offset SoC inefficiency. This is a packaging decision, not a silicon win. |
| 10 | Thermal — sustained performance | **Yes, plausible** | Lead in sustained/peak ratio | Lower peak power SoC, large vapor chamber, design to a skin-temperature budget rather than a 30-second benchmark. |
| 11 | Storage performance | Parity | Parity | Same NAND as everyone; SoC-integrated controller. |
| 12 | Connectivity | No | Parity minus | Discrete modem; flagships integrate it. |
| 13 | Camera processing | No | Mid-range | ISP is licensed IP; multi-frame and learned post-processing run on the GPU and CPU vector units (the NPU as built does not accelerate convolutions). |
| 14 | Long-term software support, repairability, manufacturing cost | **Yes** | Lead | Open ISA, upstream-first drivers, modular board, no per-core royalty. |

## What this means

The brief's fundamental philosophy — "maximum real-world performance per dollar and per watt" —
is achievable. "Outperform conventional smartphones in CPU performance" is not, with any open
core that exists today, at any node a new entrant can afford. Rather than hide that, the
architecture is built around the categories marked **Yes**:

1. Spend silicon and BOM where the user-visible bottleneck is in 2026: **memory**.
2. Design for the power the chassis can dissipate indefinitely, not for a burst.
3. Keep every interface open and documented so the device can be supported for a decade.

## Claims this project will not make

- That the phone is faster than a current flagship in CPU or GPU benchmarks.
- Any benchmark score for the SoC. No silicon exists. Figures quoted are XiangShan's or
  vendors' published numbers, or model outputs labelled as such.
- That Vulkan, Android CTS, or any carrier certification is met.
- That any PCB or chip in this repository is production-ready.
