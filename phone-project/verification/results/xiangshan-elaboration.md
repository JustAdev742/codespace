# XiangShan build and elaboration in this environment

Date: 2026-12-14. Machine: Ubuntu 24.04, 4 cores, 15 GB RAM visible, processes killed at about
10 GB resident (memory cgroup). Tools: OpenJDK 21, mill 0.12.3, Chisel 6 (as pinned by XiangShan).
Source: `OpenXiangShan/XiangShan`, branch `kunminghu-v2`, commit `f2145ad6dd8cd2568711123c28ea5859ef1a60f6`.
Script: `cpu/elaborate-xiangshan.sh`.

| Step | Result | Evidence |
|---|---|---|
| `mill xiangshan.compile` (Scala compile of XiangShan + rocket-chip + submodules) | **PASS** | Completed; incremental re-run 82–98 s |
| Chisel hardware elaboration, `MinimalConfig`, 1 core | **PASS** | "There were 133 warning(s) during hardware elaboration" (width warnings in rocket-chip/coupledL2), 116 s |
| FIRRTL → SystemVerilog (firtool), 10 GB heap | **FAIL** | JVM killed by the kernel: `Memory cgroup out of memory: Killed process 4825 (java) ... anon-rss:9446840kB` |
| FIRRTL → SystemVerilog (firtool), 8 GB heap | **PASS** | exit code 0 after 323 s; output below |

Output of the passing run (`build/rtl`):

| Item | Value |
|---|---|
| SystemVerilog files | 1,833 |
| Modules | 1,832 |
| Total lines | 1,626,101 |
| Size | 80 MB |
| Top module | `XSTop` (AXI4 memory / peripheral / DMA ports, as generated) |
| Largest files | `DecodeUnitComp.sv` 4.0 MB, `Rob.sv` 2.6 MB, `CtrlBlock.sv` 1.8 MB, `Backend.sv` 1.8 MB, `MemBlock.sv` 1.6 MB |
| Side outputs | `XSTop.dts`, `XSTop.json`, `XSTop.graphml`, MBIST CSVs, SRAM replacement config `XSTop.sv.conf` |

## What this does and does not show

- It shows that the chosen CPU foundation builds from source with open tools on a modest machine,
  and that the build recipe in `cpu/elaborate-xiangshan.sh` is correct, including two submodule steps
  that the top-level instructions do not make obvious (`openLLC/openNCB`, `ready-to-run`).
- `MinimalConfig` is XiangShan's reduced configuration (6-wide decode/rename is kept, but ROB 48,
  store queue 20, small caches and TLBs). It is **not** the performance configuration this phone would
  ship; `DefaultConfig` needs a machine with on the order of 128 GB RAM according to upstream. All
  performance statements in this project about Kunminghu V2 come from published silicon and upstream
  documentation (see `research/01-xiangshan-assessment.md`), not from this run.
- The generated RTL was **not** simulated, linted or synthesised here. Running upstream's own
  Verilator/difftest flow on the core needs more memory than this machine has. No benchmark was run.
- The generated RTL is not committed to this repository (80 MB, reproducible, upstream licence
  MulanPSL-2.0 allows redistribution but there is no reason to duplicate it).
