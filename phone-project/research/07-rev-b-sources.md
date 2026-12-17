# Rev B sources

Every outside figure that rev B (`architecture/rev-b.md`) uses, with where it came from and how
it was read. Collected 9–15 December 2026.

**How a source was read.** *First-hand*: the file was downloaded or range-read and parsed by a
script in this repository. *Search*: the figure was seen in web-search result text quoting the
page, and the page itself was not opened. Treat search-only figures as one step less certain.

**Tags.** VERIFIED: the primary source states it. REPORTED: a secondary source, an analyst, or a
vendor's own marketing claim. ESTIMATE: ours. MEASURED: measured here on real files.

## Memory and wafer prices

| Figure | Tag | Source | Read |
|---|---|---|---|
| 512 Gb TLC wafer spot $10.069 on 7 Dec 2026, −20.46% in a week (from $12.659 on 30 Nov) | VERIFIED, spot not contract | [TrendForce, 9 Dec 2026](https://www.trendforce.com/news/2026/12/09/insights-memory-spot-price-update-512gb-tlc-nand-wafer-spot-prices-tumble-20-46-amid-inventory-sell-offs/); prior week [TrendForce, 2 Dec 2026](https://www.trendforce.com/news/2026/12/02/insights-memory-spot-price-update-512gb-tlc-wafer-spot-prices-fall-8-18-on-weak-nand-demand-outlook-for-the-coming-quarter/) | search |
| Same wafer $18.592 on 21 Oct 2026 (the cost model's high end) | REPORTED | a secondary analysis quoting TrendForce's weekly report of that date | search |
| Conventional DRAM contracts +10–15% and NAND contracts +15–20% quarter on quarter in 4Q26 | REPORTED, forecast | [TrendForce press release, 30 Sep 2026](https://www.trendforce.com/presscenter/news/20260930-13258.html) | search |
| Smartphone mobile DRAM contracts in 4Q26 flat to slightly higher, at elevated levels | REPORTED, forecast | [TrendForce, Mobile DRAM Contract Price 4Q26 (30 Oct 2026)](https://www.trendforce.com/research/download/RP261030GV); the report is paid, only its summary was seen | search |
| Mobile DRAM contracts up about 90% in 1Q26 and 93–98% in 2Q26 | REPORTED, forecasts | TrendForce forecasts as quoted in search results; the reports were not read | search |
| Mobile DRAM long-term agreements $500–1,350 per 64 GB, i.e. $7.8–21/GB | REPORTED | [Wccftech, May 2026](https://wccftech.com/mobile-dram-prices-expected-to-increase-by-100-quarter-over-quarter-as-long-term-agreements-now-getting-signed-at-prices-as-high-as-21-gb/), citing supply-chain reports | search |
| N7/N6 wafer about $9,500; N5/N4-family $16,000–18,500; 5 nm-class mask set $5–8 M and up | REPORTED, sources disagree | rev A's `research/04-process-and-silicon-cost.md`; a 3 nm mask set about $15 M ([Silicon Analysts](https://siliconanalysts.com/guide/tsmc-3nm-cost)) | search |

How the model uses them: `manufacturing/inputs.yaml` (rev A values and the `revisions:` section).
The DRAM price stays at $10/GB with the $7.8–21 range; the N4P wafer at $17,000 ($16,000–18,500);
the N4P mask set at $12 M with the range widened to $5–20 M because the sources disagree.

## Process technology

| Figure | Tag | Source | Read |
|---|---|---|---|
| N4P against N5: +11% performance, 22% better power efficiency, 6% more density | VERIFIED, foundry claim | [TSMC press release 2874, Oct 2021](https://pr.tsmc.com/english/news/2874) | search |
| N5 against N7: +15% speed at the same power or −30% power at the same speed; 1.8× logic density (1.84× in TSMC's IEDM 2019 paper) | REPORTED, foundry claim via press | [Tom's Hardware](https://www.tomshardware.com/news/tsmc-5nm-4nm-3nm-process-node-introduces-3dfabric-technology); [WikiChip](https://fuse.wikichip.org/?p=3398) | search |
| N6 against N7: 18% higher logic density, same performance and power | VERIFIED (density), REPORTED (power) | [TSMC press release 1989, Apr 2019](https://pr.tsmc.com/english/news/1989); [AnandTech](https://www.anandtech.com/show/14228) | search |
| N3E against N5: about 20% speed or over 30% power, about 1.6× logic density | VERIFIED, foundry claim | [TSMC technology platform pages](https://www.tsmc.com/english/dedicatedFoundry/technology/platform_smartphone_tech_advancedTech) | search |
| High-density SRAM bit cell: N7 0.027 µm², N5 0.021 µm², N3E 0.021 µm² (no shrink) | REPORTED | N7: TSMC, IEDM 2016 ("…a 0.027 µm² high density 6-T SRAM cell…"); N5 and N3E: [WikiChip on IEDM 2022](https://fuse.wikichip.org/?p=7343), [Tom's Hardware](https://www.tomshardware.com/news/no-sram-scaling-implies-on-more-expensive-cpus-and-gpus) | search (N7: paper title) |

How the model uses them (`soc/model/silicon_revb.py`, ESTIMATE): logic area N6 → N4P ×
1.18 / (1.84 × 1.06) = 0.61; SRAM × 0.021 / 0.027 = 0.78; analogue and I/O × 1.0. Energy per
operation 0.70 × 0.78 = 0.55 as claimed, reading the 22% as power at equal speed (0.57 if it is
read as performance per watt), and 0.75 after derating for a whole SoC.

## GPU

| Figure | Tag | Source | Read |
|---|---|---|---|
| E-Series (May 2025): Burst Processors, 35% lower average GPU power than D-Series; up to 200 TOPS INT8/FP8; licensable IP | REPORTED, vendor claim | [Imagination](https://www.imaginationtech.com/news/imagination-announces-e-series/); [TechPowerUp](https://www.techpowerup.com/336545/imagination-announces-e-series-gpu-ip-with-burst-processors-and-up-to-200-tops) | search |

A configuration of rev B's width exists and ships: the DXT-48-1536 in Google's Tensor G5 (table
below). Whether an E-series configuration of that width is offered, its area and its royalty are not
public: a licence discussion is needed. No independent measurement of the 35% was found.

## Game frame rates (for the SPECULATIVE estimate in `gpu/strategy.md`)

| Figure | Tag | Source | Read |
|---|---|---|---|
| Tensor G5 GPU: Imagination DXT-48-1536, 1,536 FP32 FLOPs per clock, 1.69 TFLOPS at 1.1 GHz | REPORTED | [Android Authority](https://www.androidauthority.com/tensor-g5-gpu-explained-3495089/) | Dec 2026 |
| Tensor G5 GPU clock | REPORTED | [Android Authority](https://www.androidauthority.com/tensor-g5-gpu-clock-3599280/) | Dec 2026 |
| Pixel 10 Pro: 3DMark Wild Life Extreme 3,172 | REPORTED, benchmark vendor | [UL Benchmarks](https://benchmarks.ul.com/hardware/phone/Google+Pixel+10+Pro+review) | Dec 2026 |
| Galaxy S20 (Snapdragon 865): Wild Life Extreme 1,106 | REPORTED, benchmark vendor | [UL Benchmarks](https://benchmarks.ul.com/hardware/phone/Samsung+Galaxy+S20+5G+%28SDM865%29+review) | Dec 2026 |
| Pixel 10 Pro XL in games: Valorant Mobile 60 fps (High), PUBG Mobile 60 (Smooth, Extreme), Wuthering Waves 44 (highest), Genshin Impact 29 (Highest) | REPORTED | [Notebookcheck](https://www.notebookcheck.net/Google-Tensor-G5-shows-mixed-results-in-new-Pixel-10-XL-gaming-test.1101321.0.html) | Dec 2026 |
| Pixel 10 Pro XL: Genshin Impact at max at the 60 fps cap at 7.2 W at first, about 40 fps later; 60% stability; PowerVR GPUs dropped from Genshin Impact's supported list | REPORTED | [Android Authority](https://www.androidauthority.com/pixel-10-pro-xl-gaming-benchmarks-3609172/) | Dec 2026 |
| Tensor G5 against Snapdragon in games | REPORTED | [Android Authority](https://www.androidauthority.com/tensor-g5-vs-snapdragon-game-performance-3654826/) | Dec 2026 |
| GPU stress-test stability 95.1% | REPORTED | [Notebookcheck](https://www.notebookcheck.net/Google-Pixel-10-Pro-XL-and-Tensor-G5-deliver-class-leading-stability-in-GPU-test.1097994.0.html) | Dec 2026 |
| GPU stress-test stability 85.6% | REPORTED | [HotHardware](https://hothardware.com/reviews/pixel-10-series-review?page=2) | Dec 2026 |
| Whole phone about 10 W at first, then about 5 W at about 25 fps in Genshin Impact | REPORTED | [Nasilemak Tech](https://nasilemaktech.com/google-pixel-10-pro-xl-review-tensor-g5/) | Dec 2026 |
| Snapdragon 8 Elite: Wuthering Waves 58.4 fps at 5.3 W (Geekerwan, as reported) | REPORTED | [Beebom](https://beebom.com/snapdragon-8-elite-benchmarks/) | Dec 2026 |
| N3E against N5: −34% power at the same speed | REPORTED | [AnandTech](https://www.anandtech.com/show/17452), [TSMC](https://www.tsmc.com/english/dedicatedfoundry/technology/platform_smartphone_tech_advancedTech) | Dec 2026 |
| BXT-32-1024 MC1 configuration (rev A's class) | VERIFIED, vendor | [Imagination](https://www.imaginationtech.com/product/img-bxt-32-1024-mc1/) | Dec 2026 |
| Genshin Impact on 2020 phones | REPORTED | [ungeek.ph](https://ungeek.ph/2020/10/testing-genshin-impact-on-budget-mid-range-and-flagship-smartphones) | Dec 2026 |

The reference GPU's own power is not published anywhere found; the model infers 3.5–6.5 W from the
whole-phone and SoC readings above and says so.

## Power regulator

| Figure | Tag | Source | Read |
|---|---|---|---|
| Stackable synchronous bucks of this class exist with differential remote sense at the load (e.g. TI TPS6287x, 6–15 A per device, ±1% DC accuracy) | VERIFIED, vendor | [TI TPS62873](https://www.ti.com/product/TPS62873) | Dec 2026 |

The droop model's regulator values (0.24 µH and 30 mΩ per phase, 2.4 MHz, 100–300 kHz loop) are
assumptions, not this or any part's figures.

## Flash

| Figure | Tag | Source | Read |
|---|---|---|---|
| 332-layer 1 Tb TLC, 4.8 Gb/s interface, ISSCC 2025 paper 30.2; 59% higher bit density than the 8th generation | VERIFIED, vendor | [Kioxia, 20 Feb 2025](https://americas.kioxia.com/en-us/business/news/2025/20250220-1.html) | search |
| BiCS10 1 Tb TLC sampling, up to 4.8 Gb/s, Toggle DDR 6.0 | VERIFIED, vendor | [Sandisk](https://investor.sandisk.com/news-releases/news-release-details/sandisk-announces-sampling-bics10-1tb-tlc-3d-nand-flash-memory) | search |
| Read time (tR) and plane count of these dies | not found | the same searches | — |

Without tR and plane counts for the newer dies, rev B keeps rev A's 512 Gb dies at 2400 MT/s; a
4 × 1 Tb, 4800 MT/s package is in the rejected list of `inventions/register.md` for that reason.

## Ternary models

| Figure | Tag | Source | Read |
|---|---|---|---|
| Ternary Bonsai 8B: every weight matrix ternary with one FP16 scale per 128 weights; trit × scale rebuilds every sampled weight exactly; zeros 37.25%; entropy 1.580 bits | MEASURED | [prism-ml/Ternary-Bonsai-8B-unpacked](https://huggingface.co/prism-ml/Ternary-Bonsai-8B-unpacked) (Apache-2.0) | first-hand |
| Same model in GGUF: architecture `qwen3`, 36 blocks, 8.188548 B parameters, all matrices ternary | MEASURED | [prism-ml/Ternary-Bonsai-8B-gguf](https://huggingface.co/prism-ml/Ternary-Bonsai-8B-gguf) | first-hand (header) |
| Ternary Bonsai 1.7B and 8B, 2-bit GGUF with 64-weight groups (`Q2_0_g64`): draft and target for the measured speculative-decoding acceptance (`verification/results/spec_tree_bonsai8b.json`, file hashes recorded) | MEASURED | [1.7B GGUF](https://huggingface.co/prism-ml/Ternary-Bonsai-1.7B-gguf), [8B GGUF](https://huggingface.co/prism-ml/Ternary-Bonsai-8B-gguf) | Dec 2026 |
| Ternary Bonsai 27B: architecture `qwen35`, 64 blocks, 26.896 B parameters; card names Qwen/Qwen3.6-27B as base, Apache-2.0 | MEASURED (header), VERIFIED (card) | [prism-ml/Ternary-Bonsai-27B-gguf](https://huggingface.co/prism-ml/Ternary-Bonsai-27B-gguf) | first-hand |
| Ternary Bonsai 8B averages 75.5 on six benchmarks (MMLU-Redux 72.6, MuSR 56.2, GSM8K 91.0, HumanEval+ 77.4, IFEval 81.8, BFCL 73.9); 16-bit Qwen3 8B 79.3 in the same comparison | REPORTED, publisher claim | PrismML's model cards and announcement, as quoted in search results | search |
| BitNet b1.58 2B4T: one BF16 scale per tensor; zeros 41.43%; entropy 1.564 bits | MEASURED | [microsoft/bitnet-b1.58-2B-4T](https://huggingface.co/microsoft/bitnet-b1.58-2B-4T) (MIT) | first-hand |

Licences and the 27B's base model were checked in the Hugging Face model API on 15 December 2026
(`license: apache-2.0` for both PrismML repositories, `mit` for BitNet). The 8B unpacked card names
no base model; its layout matches Qwen3 8B's. The scripts and sampling are in `memory/ternary/`;
results in `verification/results/ternary_stats.json`.

## Prior art checked for the rev B ideas

| Topic | References |
|---|---|
| Ternary packing at 1.6 bits and ternary accelerators | TerEffic, [arXiv 2502.16473](https://arxiv.org/abs/2502.16473) (FPGA, weights on chip); TeLLMe, [arXiv 2504.16266](https://arxiv.org/abs/2504.16266); TeLLMe v2, [arXiv 2510.15926](https://arxiv.org/abs/2510.15926); lookup-table accelerators, [arXiv 2604.25183](https://arxiv.org/abs/2604.25183); llama.cpp `TQ1_0` and bitnet.cpp `TL2` (CPU kernels) |
| Bitmap plus compacted signs (2 − z bits) | BITCOS, [arXiv 2609.16338](https://arxiv.org/abs/2609.16338): 29 checkpoints, zeros up to 51.5% |
| Current ramps and supply droop | [US 11,204,766](https://patents.google.com/patent/US11204766) (proactive di/dt mitigation); [US 9,753,525](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/9753525) (droop mitigation by licence state); [US 12,416,961](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/12416961) and [US 12,493,337](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/12493337) (inductive droop mitigation in a reconfigurable processor); [US 12,306,689](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/12306689) (compiler configuring that mitigation) |

Patents were found by web search and read only as far as their titles, abstracts and search
snippets. No patent attorney or professional search was involved.

## Memory research paths (not product plans)

| Figure | Tag | Source | Read |
|---|---|---|---|
| imec capacitor-less IGZO 2T0C DRAM cell: first functional cell at IEDM 2020 (over 400 s retention); 2021: over 10³ s retention, endurance over 10¹¹ cycles, gate lengths down to 14 nm | REPORTED, research results | [imec](https://www.imec-int.com/en/articles/capacitor-less-igzo-based-dram-cell-excellent-retention-endurance-and-gate-length-scaling); [imec](https://www.imec-int.com/en/articles/disrupting-dram-roadmap-capacitor-less-igzo-dram-technology); [EE Journal, Dec 2020](https://www.eejournal.com/industry_news/imec-demonstrates-capacitor-less-igzo-based-dram-cell-with-400s-retention-time/) | search |
| NEO Semiconductor 3D X-DRAM with IGZO: TCAD simulation predicts 10 ns, over 450 s retention, up to 512 Gb a chip; test chips expected in 2026 | REPORTED, simulation only | [eeNews Europe](https://www.eenewseurope.com/en/neo-semiconductor-adds-igzo-to-3d-dram-designs/) | search |

No cost per bit was found for either. They are listed so the research path is on record.
