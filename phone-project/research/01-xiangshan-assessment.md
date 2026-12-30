# 01 — XiangShan assessment (first-hand)

Everything in this file was read from the XiangShan repositories and documentation on
2026-12-14, not from memory. Commit hashes are given so each claim can be re-checked.

## 1. What was inspected

| Repository / branch | Commit | Last commit date | What it is |
|---|---|---|---|
| `OpenXiangShan/XiangShan` `kunminghu-v3` (default branch; there is no `master` any more) | `7d6c8a6` | 2026-12-14 | Gen 3, V3. In active development. |
| `OpenXiangShan/XiangShan` `kunminghu-v2` | `f2145ad` | 2026-12-10 | Gen 3, V2. Supported release branch, still receiving fixes. |
| `OpenXiangShan/XiangShan` `kunminghu` | `5336528` | 2024-04-18 | Gen 3, V1. Frozen, never formally delivered. |
| `OpenXiangShan/XiangShan` `nanhu` | `997cd5b` | 2026-02-26 | Gen 2, V2. Basic support only. |
| `OpenXiangShan/XiangShan` `yanqihu` | `f633dc2` | 2025-12-18 | Gen 1. Basic support only. |
| `OpenXiangShan-Nanhu/OpenNanhu-V5` `main` | `7805021` | 2026-01-09 | Gen 2, V5. Efficiency-oriented, RVA23. |

Sources: the repositories themselves; `README.md` on `kunminghu-v3` ("Last updated: 2026/11/20");
<https://docs.xiangshan.cc/zh-cn/latest/tapeout/>.

## 2. Generations, with silicon evidence

All performance figures below are the XiangShan team's or their partners' published
numbers. None was measured by this project.

| Generation | Process, frequency (published) | SPECint2006 (published) | Silicon status | Confidence |
|---|---|---|---|---|
| Yanqihu | 28 nm, 1.3 GHz | 7.03 /GHz measured | Taped out 2021-07, returned 2022-01, boots Debian | VERIFIED (team's silicon measurement) |
| Nanhu V2 | 14 nm, 2 GHz at typical/0.9 V/85 °C | about 10 /GHz | In a partner product, "region of 100,000 units" shipped | VERIFIED (team's statement) |
| Nanhu V3 | 28 nm (cut-down core), 1.5 GHz | about 10 /GHz class | Inside Innosilicon's Fantasy 3 GPU (2025 Q3) as management core | VERIFIED (team's statement) |
| Nanhu V5 | 12 nm, 2 GHz at typical/1.0 V/85 °C | about 10 /GHz class | Test chip; architecture frozen 2025 Q4 | VERIFIED (team's statement) |
| Kunminghu V1 | — | — | Test chip by "Company C", not formally delivered | VERIFIED |
| Kunminghu V2 | 12 nm, 2.1 GHz max | "exceeds 15 /GHz" measured | Six cores in SpacemiT V100 server CPU (2026 Q3) | VERIFIED (vendor-reported silicon) |
| Kunminghu V2 (design target) | "7 nm tier", 3 GHz | 44.0 base (Hot Chips 2024 slides) | Simulation target, not silicon | IMPLEMENTABLE |
| Kunminghu V3 | — | — | No tape-out; "still evolving rapidly" | EXPERIMENTAL |

The single most important number for this project is the measured one: **Kunminghu V2
silicon delivers a little over 15 SPECint2006 per GHz, and the only shipping silicon
runs at 2.1 GHz on 12 nm**. That is about 32 SPECint2006. The 44-at-3-GHz figure is a
simulated 7 nm-class target that no public silicon has demonstrated.

## 3. Micro-architecture parameters read from source

`src/main/scala/xiangshan/Parameters.scala`, `XSCoreParameters` defaults on each branch.

| Parameter | Nanhu V5 | Kunminghu V2 | Kunminghu V3 |
|---|---|---|---|
| Decode / rename width | 4 / 4 | 6 / 6 | 8 / 8 |
| Commit width | 8 | 8 | 8 |
| ROB entries | 96 | 160 (with ROB compression; RAB 256) | 160 (RAB 352) |
| Integer physical registers | 128 | 224 | 224 |
| Load / store pipelines | 2 / 1 | 3 / 2 | 3 / 2 |
| Virtual load queue / store queue | 56 / 32 | 72 / 56 | 120 / — |
| Vector | RVV 1.0, VLEN 128 | RVV 1.0, VLEN 128 | RVV 1.0, VLEN 128 |
| Hypervisor (H) | yes | yes | yes |
| Virtual memory | Sv39, Sv48 | Sv39, Sv48 | Sv39, Sv48 |
| Branch prediction | — | uFTB + FTB (2048×4) + TAGE-SC (4×4096) + ITTAGE (5 tables) + RAS 16/32 | Rewritten BPU (`abtb`, `mbtb`, `utage`, `tage`, `sc`, `ittage`), two-fetch frontend |
| L1 D-cache default | — | 128 sets × 8 ways × 64 B = 64 KB, SECDED | — |
| L2 (`KunminghuV2Config`) | — | 1 MB, 8-way, 4 banks, inclusive, BOP + receiver prefetch, CHI | — |
| L3 (`DefaultConfig`) | — | 16 MB, 16-way, 4 banks, non-inclusive | — |
| Scala source size (`src/main/scala`) | 114 k lines | 125 k lines | 168 k lines |

Kunminghu V2's declared ISA list (`ISAExtensions`, same file) covers the RVA23 profile and more:
`imafdcvh` plus, among others, `zba zbb zbc zbs zcb zicond zfa zfh zvbb zvfh zvkt zacas zawrs
zicbom zicbop zicboz sstc svpbmt svnapot svinval smaia ssaia sdtrig zkn zknd zkne zknh zksed zksh`
and pointer masking (`smmpm smnpm ssnpm supm`). Three points matter for a phone:

- `zknh` (SHA-2 instructions) accelerates the hash-based secure boot chosen in `firmware/`.
- `smaia`/`ssaia` (Advanced Interrupt Architecture, IMSIC) is what Linux and KVM on RISC-V expect
  for modern platforms.
- Both Nanhu V5 and Kunminghu V2 are RVA23 with VLEN = 128 and H. **That ISA identity is what
  makes a heterogeneous cluster legal**: the scheduler can migrate any task between them.

The core exposes a hardware power-down handshake (`LowPowerIO` in `Bundle.scala`:
`i_cpu_pwrdown_req_n`, `o_cpu_pwrdown_ack_n`, `i_cpu_iso_en`, `i_cpu_sw_rst_n`, `o_cpu_no_op`),
which is the hook a per-core power domain controller needs. DVFS is not in the core; it belongs
to the SoC (PLL, PMIC interface, level shifters) and is specified in `architecture/`.

## 4. Build requirements and what this environment can do

- Chisel 6 / mill 0.12.3 / Java. Default JVM heap in the Makefile is 40 GB (`JVM_XMX ?= 40G`).
- The V3 README states `DefaultConfig` needs **128 GB RAM**, and that single-threaded Verilator
  model generation needs about 100 GB.
- This environment has 4 cores and 15 GB. A full-size XiangShan cannot be simulated here.
- What was attempted instead: compile `kunminghu-v2` and elaborate `MinimalConfig` to
  SystemVerilog with a 10 GB heap. The outcome is recorded in
  `verification/results/xiangshan-elaboration.md` — including if it failed.

## 5. Licence

XiangShan is under the **Mulan Permissive Software License v2** (MulanPSL-2.0). It is a permissive
licence with an explicit patent grant, comparable in effect to Apache-2.0: commercial use,
modification and closed derivatives are allowed; the licence text and notices must be kept.
Submodules carry their own licences (rocket-chip: Apache-2.0/BSD; others MulanPSL-2.0).
This project does **not** vendor XiangShan source. `cpu/` holds configuration and integration
files that reference pinned commits.

This is a reading of the licence text, not legal advice. Before a tape-out a lawyer must review
the full dependency tree, including the patent position of anything added around the core.

## 6. Which generation to build on

The README's own guidance is: Nanhu V5 for performance/efficiency balance, Kunminghu V2 for
downstream customisation and RVA23, Kunminghu V3 only for people improving XiangShan itself.

| Option | For | Against | Decision |
|---|---|---|---|
| Kunminghu V3 as big core | 8-wide; highest future performance | Unstable by the team's own statement; no silicon; functionality "may not yet be stable" | Rejected for first silicon. Kept as the upgrade path (same interfaces). |
| Kunminghu V2 as big core | Silicon-proven in a shipping product; RVA23; maintained; CHI interface; low-power handshake | 15 /GHz is 2020-flagship class, not 2026 | **Selected** |
| Nanhu V5 as efficiency core | 4-wide OoO, RVA23, VLEN 128, CHI, power-management features, 12 nm silicon | Not a tiny in-order core; no public area/power data | **Selected** |
| Small in-order RVA23 core for background work | Lowest leakage | No open RVA23 in-order core with H+V of comparable maturity was found; modern phone SoCs have largely dropped in-order cores | Rejected for the application cluster. A small RV32 core is used only for the always-on island. |

Result: **2 × Kunminghu V2 + 6 × Nanhu V5**, all RVA23/VLEN 128. Justification and the
alternatives considered are in `architecture/adr/ADR-001-cpu-cluster.md`.

## 7. What XiangShan does not provide

XiangShan is a CPU core with caches and a simulation SoC wrapper. A phone SoC additionally needs,
and this project must source or design: GPU, NPU, ISP, video codec, display controller, LPDDR
controller and PHY, storage controller, USB/PCIe controllers and PHYs, MIPI CSI/DSI, audio DSP,
security subsystem and boot ROM, always-on island, PLLs, thermal sensors, DVFS and power-gating
control, DFT, and the whole analog/mixed-signal periphery. The make/buy split is in
`architecture/soc-architecture.md` section 9.

## 8. Honest position against shipping phones

- Measured Kunminghu V2: ~32 SPECint2006 at 2.1 GHz on 12 nm.
- If a 7 nm-class implementation reached the 3 GHz design target, 44–50 SPECint2006. This is an
  unproven projection.
- Current flagship phone cores are several times faster single-threaded. **A XiangShan-based
  phone cannot beat a 2026 flagship in single-thread CPU performance, and this project does not
  claim it will.** The platform has to win on cost, memory capacity for AI per dollar, sustained
  (not peak) performance, repairability and software lifetime. See `research/02-competitive-position.md`.
