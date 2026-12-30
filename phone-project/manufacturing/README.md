# Manufacturing preparation

**Status: paper only.** Nothing in this project has been fabricated, assembled or quoted. This
directory holds the cost model, the bill of materials exported from the board design, the
fabrication requirements and the test plan that a manufacturing programme would start from.

| File | What it is |
|---|---|
| `inputs.yaml` | Every price and assumption, each tagged VERIFIED, REPORTED or ESTIMATE with its source |
| `cost_model.py` | Die-yield model, per-subsystem bill of materials, three scenarios, non-recurring cost |
| `cost-breakdown.md` | Generated report (tables); regenerate with `python manufacturing/cost_model.py` |
| `results/cost_model.json` | Same results, machine-readable, every BOM line with its evidence tag |
| `bom/mainboard_bom.csv` | 94-line main-board BOM exported from the KiCad design (`motherboard/gen/export_bom.py`) |
| `test-plan.md` | Production and qualification tests, and which of them already run in simulation |

## 1. Result in one table

From `cost-breakdown.md` (central inputs, US dollars per phone):

| | A: prototype | B: small scale | C: large scale |
|---|---:|---:|---:|
| Units | 100 | 10,000 | 5,000,000 |
| Components | 2,230 | 619 | 443 |
| Assembly | 400 | 35 | 12 |
| Testing | 150 | 9 | 3.50 |
| Line yield assumed | 80% | 95% | 98% |
| Yield loss | 695 | 35 | 9 |
| **Unit manufacturing cost** | **3,475** | **698** | **467** (envelope 352 – 866) |
| Tooling | 150 k | 1.2 M | 9 M |
| SoC mask set + development programme | 259 M | 259 M | 259 M |
| Non-recurring cost per unit | 2.6 M | 26,020 | 54 |

Three things follow.

1. **Memory is 43% of the large-scale bill** (RAM 80 + storage 121 of 467). That is the 2026 market,
   not this design: analysts report DRAM overtaking the SoC as the most expensive part of a phone in
   2026. It is also why the architecture spends its effort on memory. Against a phone that keeps the
   same language model in DRAM (16 GB + managed flash), the model puts the saving at about US$88 per
   phone at central prices, 70 to 168 across the price range.
2. **The SoC is cheap to make and very expensive to create.** About US$21 per unit to manufacture;
   about US$72 once its mask set and development are spread over five million units; uneconomic at ten
   thousand. Scenarios A and B only make sense as steps of a programme aiming at C, or if the SoC has
   other customers.
3. **Two thirds of the total rests on estimates.** Only the NAND die and the five core regulators
   (TI's own tier prices, used for scenarios A and B) have published prices, and only the DRAM price is reported; merchant chips, display, cameras and assembly have no public unit
   prices and no quotation was sought. The first act of a real programme is to replace them.

Scenario A as costed needs S1 silicon. The prototypes that can be built *before* silicon (FPGA
platform, 28 nm test chip of the project's own blocks for about €93 k of shuttle silicon) are in
`documentation/prototype-roadmap.md`.

## 2. Cost decisions already taken in the design

| Decision | Effect | Evidence |
|---|---|---|
| 8 GB DRAM, model weights in SLC-mode raw NAND | −US$88 against 16 GB + managed flash | `cost-breakdown.md` §5; depends on the weight tier working |
| Raw NAND on SoC-driven channels, no UFS controller | Removes the managed-flash margin; adds a flash-management software burden | `operating-system/README.md` §3 |
| N6 instead of N4/N3 | Wafer about half the price; core IPC bounds performance, not the node | ADR-002 |
| 2 big + 6 efficiency cores | Die area and sustained power; four big cores cannot be cooled | ADR-001 |
| NPU sized to storage bandwidth (about 0.3 mm² of logic) | No large NPU that the memory system cannot feed | `npu/README.md` |
| Discrete merchant modem | No modem development; certification rides on the vendor | `architecture/system-architecture.md` |
| Vapour chamber, no phase-change buffer | +45% sustained power for about US$3.50 (estimate) | ADR-008 |
| Modules on connectors, pull-tab battery | Repair without heat or solvents; costs about US$1.2 of connectors | `motherboard/README.md` |
| No charger in the box | About US$3–4 | — |

Options left open: 6 or 4 NAND dies instead of 8 (−30 or −60 dollars, with proportionally lower
weight-streaming rate and capacity); an LTPS panel instead of LTPO (reported saving US$3–5, at the cost
of the 1 Hz idle mode the power model relies on).

## 3. Fabrication requirements

| Item | Requirement | Open issue |
|---|---|---|
| SoC wafer | TSMC N6 class, 72 mm² budget, about 865 gross dies per 300 mm wafer | No physical design; area is a budget |
| SoC package | Flip-chip package-on-package, 13 × 13 mm, 961 balls at 0.4 mm, memory interface on top | Ball map is preliminary (`motherboard/README.md`); needs substrate design and package co-simulation |
| DRAM | 8 GB LPDDR5X in a package-on-package outline, stacked on the SoC at board assembly | Standard part |
| NAND SiP | 8 known-good 512 Gb dies, each on its own NV-LPDDR4 channel, 11.5 × 13 mm | **Supply:** NAND vendors sell wafers or known-good dies under agreement, not on the open market; SLC-mode operation and read-disturb limits need the vendor's data. Fallback: standard raw-NAND BGA packages on a larger footprint. |
| Main board | 10 layers, any-layer HDI, 0.65 mm, 50 µm track and gap, 0.2 mm microvia pads, low-loss dielectric (εr 3.6) | 50 µm features need a modified semi-additive process; the board in the repository is placed and checked, and routed only by machine as a study (37 connections open, no signal- or power-integrity work) |
| Board assembly | 01005 passives, 0.4 mm BGA, package-on-package stacking, underfill on SoC and SiP, shield cans; both sides | Standard smartphone line capability |
| Mechanics | Machined aluminium mid-frame with the vapour chamber set in, glass front and back, gaskets for IP68 | A space-claim CAD model exists (`mechanical/`: CadQuery, STEP, interference and mass checks); no mechanical design for tooling; IP68 is a target |
| Battery | 25 Wh silicon-carbon pouch cell, 88 × 65 × 5.2 mm, protection circuit | Cell to be sourced and qualified (IEC 62133-2, UN 38.3) |

## 4. Yield assumptions

| Step | A | B | C | Basis |
|---|---:|---:|---:|---|
| Defect density (per cm²) | 0.30 | 0.20 | 0.09 | Estimate: first lot, early ramp, mature node |
| Die yield, Murphy model, 72 mm² | 80.9% | 86.7% | 93.8% | Computed |
| Package and final-test yield | 98% | 98% | 98% | Estimate |
| Phone line yield (after rework) | 80% | 95% | 98% | Estimate |

The model charges failed units at full cost. Real lines recover most modules from failed units, so
the yield-loss line is pessimistic at scale and optimistic for a first build.

## 5. Tooling

| | A | B | C |
|---|---|---|---|
| Silicon | Engineering lot, sockets, bench boards | Probe card, load board, production test program | Multi-site probe cards and load boards, burn-in boards, second-source OSAT |
| Board | Stencils, bring-up fixtures | Panel tooling, functional-test fixture | Multiple lines, automatic optical and X-ray inspection programs |
| Mechanics | Machined housings, printed fixtures | Single-cavity moulds, machining fixtures, antenna tooling | Multi-cavity tooling, automated glass and frame lines |
| Test | Bench instruments | One RF calibration station, one camera station, leak tester | Station farms sized to line rate |
| Estimated cost | US$60–400 k | US$0.6–2.5 M | US$5–18 M |

## 6. Before any of this is real

1. Physical design of the SoC, or at least of its largest blocks, to replace the area budget.
2. Quotations: foundry, packaging house, NAND and DRAM vendors, panel, camera modules, modem chipset.
3. Routing of the main board by a layout engineer (the machine-routed copy is a starting point, not a layout) and signal- and power-integrity sign-off on the routed design.
4. Measurements on real NAND of SLC-mode read time, read disturb and retention (decides the weight tier).
5. Mechanical design and a thermal prototype to validate `thermal/thermal_sim.py`.
