# Sources

What each claim in the project rests on. "Read first-hand" means the repository, standard or page
itself was opened during this work (December 2026). Prices are third-party reporting unless a
published list or spot price is named. arXiv identifiers resolve at `https://arxiv.org/abs/<id>`.

## Processor

| Source | Used for |
|---|---|
| `github.com/OpenXiangShan/XiangShan`, branches `kunminghu-v3` (7d6c8a6), `kunminghu-v2` (f2145ad), `kunminghu`, `nanhu`, `yanqihu` — read first-hand | Generations, parameters (`Parameters.scala`), instruction-set lists, build requirements, licence |
| `github.com/OpenXiangShan-Nanhu/OpenNanhu-V5` (7805021) — read first-hand | Efficiency core |
| <https://docs.xiangshan.cc/zh-cn/latest/tapeout/> and the repository README | Tape-out history, published SPEC figures |
| XiangShan Hot Chips 2024 slides (as cited upstream) | 3 GHz / 44 SPECint2006 design target |
| RISC-V RVA23 profile; Advanced Interrupt Architecture specification | Profile parity, APLIC/IMSIC |
| `github.com/YosysHQ/picorv32` (commit ef203c2b, ISC licence) — vendored unmodified in `third_party/` | Control core of the simulation prototype |

## Memory

| Source | Used for |
|---|---|
| JEDEC JESD209-5C (LPDDR5/5X) | 8533 Mb/s per pin, bandwidth ceiling |
| ONFI 5.1 / 5.2 | NV-LPDDR4 interface, 2400–3600 MT/s per channel |
| JEDEC UFS 4.0 / UFS 5.0 announcement (February 2026) | Managed-flash comparison points |
| Alizadeh et al., "LLM in a flash", arXiv 2312.11514; Cambricon-LLM, 2409.15654; KVNAND, 2512.03608; NVLLM, 2604.25699; Lever, 2605.16786; FLINT, 2608.25062 | Prior art: weights served from flash |
| HBFresh, 2611.36929; Synapse, 2611.29901; Straw, 2501.02517; Cai et al., 1805.03283 | Prior art: read disturb and refresh |
| US 10,691,537; arXiv 2607.19623; 2001.08806; 2001.03814 | Prior art: protection graded by bit significance |
| SmartQuant, 2407.15866; TRACE, 2509.03377; PagedMoE, 2611.03173; MatQuant; Any-Precision LLM; BitNest, 2610.02800; MoBiQuant, 2602.20191; Any-Rate, 2611.34402; FOREST, 2611.27701 | Prior art: bit-plane layouts, nested precision, speculation |
| Stripes (MICRO 2016); Bit Fusion (ISCA 2018); UNPU (ISSCC 2018); BitMoD (HPCA 2025) | Prior art: bit-serial accelerators |
| Leviathan et al., speculative decoding, arXiv 2211.17192; SpecInfer, arXiv 2305.09781 (ASPLOS 2024); Sequoia, arXiv 2402.12374 (NeurIPS 2024) | Prior art: draft-and-verify decoding and token trees; method of `npu/model/spec_tree.py` |
| Wilson and Kaplan, WKdm (1999); IBM MXT; Linux zram | Prior art: memory compression |
| SK hynix / Sandisk High Bandwidth Flash announcements (2026) | Industry direction |
| SmolLM2-135M-Instruct (HuggingFaceTB, Apache-2.0), bartowski's f16 GGUF conversion fetched, not vendored; pinned in `verification/fetch.py` | Measured weight statistics and plane sensitivity; draft model of the speculative-decoding measurement |
| SmolLM2-360M-Instruct and SmolLM2-1.7B-Instruct (HuggingFaceTB, Apache-2.0), GGUF conversions fetched, not vendored; pinned in `verification/fetch.py` | Target models of the speculative-decoding measurement |

## Graphics and software

| Source | Used for |
|---|---|
| Mesa release notes (25.3, 26.1) and the `pvr` driver documentation; Khronos conformant-products list | State of the open PowerVR Vulkan driver |
| linux-firmware (PowerVR firmware for TH1520, July 2026) | RISC-V precedent |
| RISE project announcement of the Android 17 developer build (2026-10-14); Alibaba DAMO report on Android 16 for RVA23 (May 2026); Android GKI change removing RISC-V (2024) | State of Android on RISC-V |
| Linux 6.17 (Ubuntu package `linux-image-6.17.0-38-generic`, riscv64), OpenSBI 1.7, BusyBox 1.36.1 — package hashes checked against the Ubuntu index | Verified-boot demonstration |
| RFC 8554 (HSS/LMS), NIST SP 800-208 — RFC test vectors run | Secure boot |

## Prices (collected 2026-12-14; see `manufacturing/inputs.yaml` for how each is used)

| Source | Figure | Tag |
|---|---|---|
| Europractice 2026 price list | TSMC 28HPC+ shuttle €10,609 first mm² + €919 per 0.1 mm²; 16FFC €30,592 + €2,827; GF 22FDX €17,820/mm²; 12LP+ €27,500/mm² | VERIFIED (published list) |
| TrendForce spot update, 2026-12-09 (<https://www.trendforce.com/news/2026/12/09/insights-memory-spot-price-update-512gb-tlc-nand-wafer-spot-prices-tumble-20-46-amid-inventory-sell-offs/>) | 512 Gb TLC wafer spot US$10.069 per die on 7 December, down from US$12.659 a week earlier and US$18.592 on 21 October | VERIFIED (published spot) |
| Digi-Key UK listing, Murata GRM035R60G475ME15D | 4.7 µF 0201: £0.05035 at 1,000; £0.03685 at 10,000 | VERIFIED (distributor list, read through a search result) |
| siliconanalysts.com wafer-price tracker; DigiTimes/Nikkei via Tom's Hardware | N7/N6 wafer about US$9,500 (8,100–10,900); mask-set ranges | REPORTED |
| wccftech citing supply-chain reports, May 2026 (<https://wccftech.com/mobile-dram-prices-expected-to-increase-by-100-quarter-over-quarter-as-long-term-agreements-now-getting-signed-at-prices-as-high-as-21-gb/>); TrendForce mobile DRAM page, 2026-12-04 | Mobile DRAM agreements US$7.8–21 per GB; fourth-quarter contract prices flat to slightly up | REPORTED |
| Counterpoint Research, "Reshuffling the BoM: component cost dynamics amid memory price spikes", July 2026 (<https://counterpointresearch.com/en/insights/reshuffling-the-bom-componentcost-dynamics-amid-memory-price-spikes>) | DRAM overtakes the SoC as the costliest phone component; mid-range bill of materials +52% year on year with memory at 40%; LTPO-to-LTPS reversal saves US$3–5 | REPORTED |
| wccftech, October 2025 (<https://wccftech.com/snapdragon-8-elite-gen-5-price-per-unit-significantly-higher-than-snapdragon-8-elite/>) | Snapdragon 8 Elite Gen 5 US$240–280; Dimensity 9500 US$180–200 | REPORTED (leak) |
| TD Cowen via AppleInsider and others, October 2024 | iPhone 16 Pro Max: display US$80, rear cameras US$80, frame US$19, total US$485 | REPORTED (analyst estimate) |
| BloombergNEF 2026 battery price survey via pv-magazine and Energy-Storage.news, 2026-12-07 | Average lithium-ion cell US$80/kWh, pack US$117/kWh | REPORTED |
| Panox Display "AMOLED display price guide 2026" | 6.7-inch panels US$72–128 above 10,000 units | REPORTED (vendor guide, unverified) |

No unit price could be found in public sources for: image sensors and camera modules, modem and
RF front-end parts, PMICs, vapour chambers, any-layer boards in volume, package and test services.
Those lines are estimates in the cost model.

## Tools

Verilator 5.020, Icarus Verilog 12.0, Yosys 0.33, nextpnr-ecp5, Nangate Open Cell Library 45 nm
(fetched, not vendored), ngspice, KiCad 9.0.9, QEMU 8.2.2, GCC for RISC-V, Device Tree Compiler,
NumPy/SciPy/Matplotlib, mill 0.12.3 and Chisel 6 for XiangShan.
