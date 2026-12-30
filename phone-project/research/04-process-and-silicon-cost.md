# 04 — Process node, silicon cost and what custom silicon really costs

## 1. Price data collected (2026-12-14)

| Item | Value | Source | Confidence |
|---|---|---|---|
| TSMC N2 wafer | ~US$30,000 | Press reports of supply-chain figures | Reported |
| TSMC N3 wafer | ~US$18,000–25,000 | siliconanalysts.com tracker; press | Reported, wide range |
| TSMC N5/N4 wafer | ~US$16,000–18,500 | same | Reported |
| TSMC N7/N6 wafer | ~US$9,500 (range 8,100–10,900) | siliconanalysts.com tracker | Reported |
| TSMC 28 nm wafer | ~US$3,000 (range 2,550–3,450) | same | Reported |
| 12/16 nm wafer | No standalone public figure found | — | Unknown; interpolated $4,000–6,000 in the cost model, flagged ESTIMATE |
| Price trend | +5–10% on advanced nodes in 2026; up to +10% on 12/16/28 nm from 2027 | DigiTimes/Nikkei via Tom's Hardware | Reported |
| Full mask set, 28 nm | US$0.8–3 M | Semiconductor Engineering; siliconanalysts guides | Reported, sources disagree |
| Full mask set, 16 nm | US$1.5–5 M | same | Reported, sources disagree |
| Full mask set, 7 nm | US$3.5–15 M | same | Reported, sources disagree by 4× |
| Full mask set, 5 nm | US$5–8 M (some sources much higher) | same | Reported |
| MPW, TSMC 28 HPC+ | €10,609 for the first mm², €919 per additional 0.1 mm² | Europractice 2026 price list | **VERIFIED** (published list price for members) |
| MPW, TSMC 16 FFC | €30,592 first mm², €2,827 per additional 0.1 mm² | Europractice 2026 price list | **VERIFIED** |
| MPW, GlobalFoundries 22FDX | €17,820/mm² (standard) | Europractice 2026 price list | **VERIFIED** |
| MPW, GlobalFoundries 12LP+ | €27,500/mm² (standard) | Europractice 2026 price list | **VERIFIED** |

TSMC does not publish wafer prices. Every wafer and mask figure above is third-party reporting
and should be replaced by a foundry quote before any decision that depends on it.

## 2. Node options for the application SoC

Energy per operation relative to N3 is a rough compounding of foundry-published node-to-node
power reductions (12 nm→N7 about −55%, N7→N5 about −30%, N5→N3 about −25–30%). It is an
ESTIMATE, not a characterised number.

| Node | Wafer (reported) | Mask set (reported) | Energy/op vs N3 (est.) | XiangShan evidence | Assessment |
|---|---|---|---|---|---|
| 28 nm planar | $3.0k | $0.8–3 M | ~8× | Yanqihu 1.3 GHz; Nanhu V3 1.5 GHz | Too slow and too hot for the application SoC. Right for the first test chip. |
| 12/16 nm FinFET | $4–6k (est.) | $1.5–5 M | ~4–4.5× | Nanhu V5 2 GHz; KMH V2 2.1 GHz in SpacemiT V100 | Only node with shipped KMH V2 silicon. Viable but inefficient for a phone. |
| N7/N6 | $9.5k | $3.5–15 M | ~2× | KMH design target ("7 nm tier", 3 GHz, simulated) | **Selected for the product SoC.** Mature EUV node, broad IP availability (LPDDR5X, MIPI, USB PHYs), half the wafer price of N4/N3. |
| N5/N4 | $16–18.5k | $5–8 M+ | ~1.4× | none | Second-generation target once volume exists. |
| N3 | $18–25k | higher | 1× | none | Not justified: the core's IPC, not the node, bounds performance; cost doubles. |

Decision recorded in `architecture/adr/ADR-002-process-node.md`.

## 3. Die cost model

`manufacturing/cost_model.py` computes die cost from wafer price, die area, defect density and
edge loss (Murphy yield model), then adds package, test and NRE amortisation. Inputs are in
`manufacturing/inputs.yaml` with a source and a confidence tag on every line. The area budget
that feeds it is in `architecture/soc-architecture.md`.

## 4. What it costs to get there — not inexpensive

Order-of-magnitude programme costs. These are the author's engineering estimates built from the
price table above and typical team sizes; they are not quotes.

| Stage | What | Estimated cost | Basis |
|---|---|---|---|
| T0 | FPGA prototypes of NPU and memory-tier blocks | US$10–50 k | Dev boards, tools |
| T1 | 28 nm MPW test chip, ~10 mm² (NPU tile, stream controller, compressor, PHY-less) | ~€93 k silicon (10,609 + 90 × 919 = 93,319) plus packaging, boards, EDA | Europractice list price — VERIFIED arithmetic on a verified price |
| T2 | 16/12 nm MPW, ~10 mm², with a Nanhu-class core | ~€285 k silicon (30,592 + 90 × 2,827) | Europractice list price |
| T3 | Full SoC on N6: licences (GPU, ISP, codec, PHYs, LPDDR PHY, standard cells, memory compilers), EDA, mask set, verification, 150–300 engineers for 2–3 years | **US$150–400 M** | Industry reporting of 7 nm-class SoC programme costs; highly uncertain |
| T4 | Carrier certification, modem integration, regulatory | US$5–20 M | Estimate |

A custom phone SoC is a nine-figure programme. The inventions in this repository are arranged
so that their value can be proven at T0–T1 for well under one million dollars, before anyone
commits to T3.
