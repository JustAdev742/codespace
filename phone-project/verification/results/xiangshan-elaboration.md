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
- The generated RTL was later simulated with this project's own Verilator bench, not upstream's
  difftest flow (which needs more memory than this machine has): `cpu/README.md`,
  `verification/results/xiangshan_sim.json`. It was not linted or synthesised. No benchmark was run.
- The generated RTL is not committed to this repository (80 MB, reproducible, upstream licence
  MulanPSL-2.0 allows redistribution but there is no reason to duplicate it).

## 2026-12-15: elaboration split in two, from a fresh clone

`make xiangshan-rtl` was added: it clones XiangShan at the same commit into `build/src/XiangShan`,
initialises the submodules (including `rocket-chip`'s `cde` and `hardfloat` and `openLLC`'s
`openNCB`), fetches mill 0.12.3 through `verification/fetch.py` and runs the script. Its first run,
from a fresh clone, on the same kind of machine with a 14.3 GB memory limit for this session's
commands, failed the same way the 10 GB-heap attempt above did:

| Step | Result | Evidence |
|---|---|---|
| Scala compile, fresh `out/` (Scala libraries already in the local cache) | PASS | 194 s |
| Elaboration and firtool in one process, 8 GB heap | **FAIL** | `Memory cgroup out of memory: Killed process (java) ... anon-rss:8246396kB` while firtool, its child, held about 5.9 GB |

The JVM keeps the circuit while firtool, which it starts, converts it, so the two peaks add up. The
script now runs them one after the other, with the options upstream's flow passes to firtool:

| Step | Result | Time | Peak memory (all of this session's commands) |
|---|---|---|---|
| Elaboration to FIRRTL (`--target chirrtl`; 1.06 GB `XSTop.fir`, annotations inline) | PASS | 119 s | 9.4 GiB |
| firtool 1.62.1 on that file, split SystemVerilog | PASS | 215 s | 6.3 GiB |
| Comparison with the 2026-12-14 output | **identical** | — | all 1,858 files firtool writes, byte for byte, and `metadata/` |

The 25 memory models (`array_*_ext.v`) come from the next step, `gen_sep_mem.sh`, as before.

The whole of `make xiangshan-rtl` with this script, from a fresh clone with nothing of XiangShan on
disk (the Scala libraries already in the local cache): clone and submodules 26 s, compile 170 s,
elaboration 129 s, firtool 216 s, memory models 1 s; **546 s in all, peak 10.1 GiB** for this
session's commands. All 1,883 files of `build/rtl`, memory models included, are byte for byte the
same as the 2026-12-14 output, and the 1 GB `XSTop.fir` is deleted once firtool has used it.
