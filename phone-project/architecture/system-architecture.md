# Strata One — system architecture

Status of this document: architecture definition (Phase 2). Nothing described here has been
manufactured. Each number carries a confidence level: **VERIFIED** (standard, public quote, or
measured in this repository), **IMPLEMENTABLE**, **EXPERIMENTAL**, **RESEARCH**, **SPECULATIVE**.
Numbers produced by this repository's models name the script that produced them.

## 1. What the phone is for

A phone built around one observation: in 2026 the scarce resource in a phone is DRAM, not compute
(`research/03-memory-technology-survey.md`: DRAM is 60–170× the price of NAND per gigabyte and
about 40% of a phone's bill of materials). Strata One keeps a modest, commodity 8 GB of LPDDR5X and
moves the largest read-only data in the device — neural-network weights — into a wide raw-NAND tier
read by a purpose-built streamer and a bit-plane NPU. Everything else is chosen for sustained
performance per watt, long software life on an open ISA, and repairability.

It does **not** beat a 2026 flagship on peak CPU or GPU benchmarks (`research/02-competitive-position.md`).

## 2. Top-level block diagram

```
                         ┌───────────────────────── Strata S1 SoC (TSMC N6, ~72 mm²) ─────────────────────────┐
  6.7" LTPO AMOLED ◄─DSI─┤ display ctrl   2× Kunminghu V2 (big)   6× Nanhu V5 (efficiency)    security island │
  3 cameras ───────CSI──►│ ISP            └────────── "Commons" shared SRAM pool (12 MB) ──────────┘  (RV32)   │
  USB-C (USB3 + DP) ◄───►│ USB3/DP PHY    GPU (licensed PowerVR class)    Lamina NPU ◄── strata_carousel      │
  5G modem ◄──── PCIe ──►│ PCIe           video codec   audio DSP + always-on island (RV32)   SPC, DMA, NoC   │
  Wi-Fi 7/BT ◄─ PCIe/SDIO┤                LPDDR5X controller + PHY          8× NAND channel PHY + LDPC        │
                         └──────────────────────┬───────────────────────────────────┬────────────────────────┘
                                                 │ 64 DQ, 8533 Mb/s                  │ 8 × ONFI NV-LPDDR4, 2400 MT/s
                                     Tier D  8 GB LPDDR5X (PoP)          Tier W/U  8 × 512 Gb 3D NAND dies (SiP)
                                                                          SLC-mode weight extents + TLC user storage
   Core PMIC (9 phases) + platform PMIC (6 bucks, 12 LDOs) ── 2:1 switched-capacitor charger ── 6,500 mAh Si-C cell ── USB-PD 45 W PPS
```

## 3. Key parameters

| Item | Value | Confidence | Basis |
|---|---|---|---|
| Outline | 163 × 77 × 8.4 mm, about 221 g | IMPLEMENTABLE | Mechanical stack in section 5; mass is a bottom-up estimate (`mechanical/README.md`) |
| Display | 6.7" LTPO AMOLED, 1260 × 2800, 1–120 Hz | IMPLEMENTABLE | Commodity panel class, several suppliers |
| SoC | Strata S1: 2× Kunminghu V2 + 6× Nanhu V5 (RVA23), licensed GPU, Lamina NPU, N6 | EXPERIMENTAL | `architecture/soc-architecture.md` |
| CPU performance | Kunminghu V2 silicon: >15 SPECint2006/GHz at 2.1 GHz on 12 nm (published by others) | VERIFIED for that silicon; our N6 frequency is unknown | `research/01-xiangshan-assessment.md` |
| DRAM (Tier D) | 8 GB LPDDR5X, 68 GB/s peak | VERIFIED (JEDEC) | Commodity |
| Compressed memory (Tier C) | +1.9 GB effective from a 2 GB pool at a measured 1.93× | VERIFIED ratio on our workloads; EXPERIMENTAL as a product claim | `verification/results/page_compression.json` |
| Flash (Tier W + user storage) | 8 raw NAND dies × 512 Gb on 8 channels; SoC-integrated controller | EXPERIMENTAL | `memory/strata-architecture.md` |
| Weight streaming rate | 19.2 GB/s nominal (8 × 2.4 GB/s) | Model output from datasheet-class inputs; **not measured** | `memory/model/tier_model.py` |
| 8 B-parameter model, 4-bit | 4.1 weight sweeps/s, 0.30 J of flash I/O per sweep, weights cost ~$3 of NAND instead of ~$43 of DRAM | Model output | same |
| Battery | 6,500 mAh silicon-carbon, 25.0 Wh | IMPLEMENTABLE | Commercial cells of this class ship in 2026 phones |
| Charging | 45 W USB-PD PPS, 2:1 switched-capacitor stage | IMPLEMENTABLE | Commodity charger ICs |
| Cooling | 114 × 53 mm vapour chamber + graphite | IMPLEMENTABLE | Sized in `thermal/thermal_sim.py` |
| Sustained SoC power, 25 °C ambient, 43 °C skin | 2.9 W with vapour chamber (2.1 W with graphite only) | Model output, unvalidated against hardware | `thermal/results/thermal.json` |
| Battery life | 19 h reading, 25 h video, 4.5 h sustained gaming, 7.7 h continuous LLM generation | Model output from estimated loads | `power/results/power.json` |
| Cameras | 50 MP 1/1.3" main (OIS), 50 MP ultrawide, 12 MP front | IMPLEMENTABLE | Commodity sensors |
| Radios | Discrete 5G sub-6 modem, Wi-Fi 7/BT 5.4, dual-band GNSS, NFC | IMPLEMENTABLE | Merchant chipsets; no modem designed here |
| Ingress protection | IP68 design target | IMPLEMENTABLE (requires gasket and test validation) | Standard construction |
| Software | Linux mainline-first; Android (AOSP) on RVA23 as a development build | EXPERIMENTAL | `operating-system/README.md` |
| Secure boot | Mask ROM verifying HSS/LMS-SHA256 signatures | VERIFIED in QEMU (22/22 tests) | `verification/results/secure_boot.json` |

## 4. Subsystem decisions

| Subsystem | Decision | Alternatives considered | Why |
|---|---|---|---|
| Application CPU | 2 big + 6 efficiency, both from XiangShan, both RVA23 | 4+4; 1+3+4; big cores only | ADR-001. Sustained power ceiling is 2.9 W; two big cores already exceed it at full load. Same ISA on both clusters keeps the scheduler simple. |
| Process | TSMC N6 | 28 nm, 12/16 nm, N4, N3 | ADR-002. Half the wafer price of N4/N3; IP availability; the core's IPC bounds performance more than the node does. |
| GPU | Licensed Imagination PowerVR-class IP with the open Mesa `pvr` driver | Open GPU IP; own design; other vendors | ADR-003. No open GPU core is close to phone class; Vulkan is claimed only after conformance on our configuration. |
| NPU | Lamina: bit-plane streaming matrix-vector engine with lanes, plus the efficiency cores' RVV for everything else | Conventional MAC array | ADR-004. LLM decode is bounded by weight bandwidth; a bandwidth-bound engine is small, so silicon goes to lanes. |
| Memory | Strata tiers: 8 GB LPDDR5X + compressed pool + wide NAND weight tier | 16–24 GB LPDDR5X; UFS 4.x/5.0 for weights | ADR-005. Cost per useful gigabyte. |
| Storage | The same 8 raw NAND dies, host-managed by the SoC | Separate UFS 4.1 device | ADR-006. One set of dies does both jobs; removes the UFS controller and M-PHY. Costs us a flash translation layer to write and qualify. |
| Cellular | Discrete merchant modem on PCIe | Integrated modem | No modem IP is available to a new entrant; certification rides on the vendor's stack. |
| Boot security | Hash-based signatures (LMS/HSS) | RSA-3072, ECDSA P-384, ML-DSA | ADR-007. Security rests on SHA-256 only; tiny verifier; stateful signing is acceptable for a factory-controlled root. |
| Thermal | Vapour chamber + graphite, no phase-change buffer | Graphite only; PCM | ADR-008. Model: the chamber is worth +41% sustained power; 3 g of PCM buys about two minutes of burst and costs 3 cm³ of battery. |
| Board | Main board + bottom daughter board, all modules on connectors | Single board; stacked (sandwich) board | Repairability; the battery keeps its full footprint. |

## 5. Mechanical stack (through the thickness, at the SoC)

| Layer | Thickness (mm) | Note |
|---|---|---|
| Cover glass + OLED + touch + polariser | 1.30 | |
| Display adhesive / foam / graphite | 0.25 | |
| Aluminium mid-frame plate with vapour chamber set in | 0.55 | Chamber 0.30 mm |
| Thermal interface (gel) to SoC shield | 0.15 | |
| Shield can + SoC package-on-package (SoC + LPDDR5X) | 1.45 | PoP: 0.85 mm SoC + 0.60 mm DRAM |
| Main PCB, 10-layer any-layer HDI | 0.65 | |
| Back-side components (NAND SiP, PMIC, passives, SIM socket) + shield | 1.60 | Tallest part assumed 1.4 mm |
| Free height | 0.80 | Speaker volume, taller parts |
| Antenna carrier | 0.80 | |
| NFC coil, ferrite, graphite film | 0.25 | |
| Back glass | 0.60 | |
| **Total** | **8.40** | The same as at the battery: 5.2 mm cell, frame plate, glass and a 0.4 mm swelling allowance |

The cell sets the thickness. The electronics need 6.4 mm at the board; the other 2.0 mm is allocated
above (0.4 mm more for back-side parts, the antenna carrier, 0.8 mm free). The camera island stands
2.55 mm above the back: the main camera is taken as 8.2 mm tall (`mechanical/README.md`).

Plan view (dimensions in `mechanical/params.py`, shared with the thermal model and the board): main
board 56 mm down the phone × 69 mm across it at the top, with the rear cameras, the front camera and
the earpiece in its cut-out; battery 88 × 65 × 5.2 mm in the middle; speaker, USB-C board and haptic
motor at the bottom, linked by a flex beside the cell. `mechanical/build_cad.py` builds all of it
as solids and checks every part against every other for interference (none). Drawn to scale in
`documentation/figures/strata-one-layout.svg`; pictures of the model in
`documentation/figures/strata-one-cad.png`.

## 6. Repairability and longevity

- Battery held by pull-tab adhesive and a connector, not glue under the cell.
- Display, cameras, USB-C daughter board, speaker and earpiece are separate modules on board-to-board
  connectors. Twelve screws of one type.
- Storage and DRAM are soldered in the SoC stack (package-on-package and system-in-package). This is a
  repairability cost accepted for signal integrity at 8533 Mb/s and 2400 MT/s.
- Software longevity comes from an open ISA profile (RVA23) and a mainline-first kernel policy:
  every driver is written to be upstreamable, and the GPU uses an open Mesa driver.

## 7. Known weak points, stated plainly

1. Peak CPU and GPU performance are a generation or more behind 2026 flagships.
2. The NAND weight tier's read-disturb budget rests on literature values from planar flash; the
   real 3D-NAND behaviour in SLC mode is unmeasured and could make the tier impractical
   (`memory/strata-architecture.md`, section 6).
3. No certified Android device has shipped on RISC-V; Google Mobile Services certification has no
   public path today.
4. A custom N6 SoC costs US$150–400 M to develop (`research/04-process-and-silicon-cost.md`).
   The low unit cost in the bill of materials applies only at volume, after that investment.
5. The manufacturing cost model (`manufacturing/cost-breakdown.md`) puts the phone at about US$461
   per unit at five million units (envelope 348–855), 44% of it memory and storage at December 2026
   prices, and two thirds of the total resting on estimates rather than quotations.
6. At 35 °C ambient the 43 °C skin limit leaves about 0.37 W for the SoC (`thermal/README.md`).
