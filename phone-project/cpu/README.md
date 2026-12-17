# CPU: a heterogeneous XiangShan cluster

Decision record: `architecture/adr/ADR-001-cpu-cluster.md`. First-hand source inspection:
`research/01-xiangshan-assessment.md`. XiangShan is not vendored; this directory holds the build
recipe against pinned upstream commits (MulanPSL-2.0, a permissive licence with a patent grant).

## Configuration

| | Performance cores | Efficiency cores |
|---|---|---|
| Core | 2 × Kunminghu V2, `OpenXiangShan/XiangShan` branch `kunminghu-v2`, commit `f2145ad` | 6 × Nanhu V5, `OpenXiangShan-Nanhu/OpenNanhu-V5`, commit `7805021` |
| Why this generation | The branch upstream recommends for downstream use; the only third-generation core with third-party silicon | Small, taped out, same instruction-set profile |
| Why not Kunminghu V3 | 8-wide and faster on paper, but upstream describes it as still evolving and it has no silicon | — |
| Pipeline (read from source) | 6-wide decode and rename, 160-entry reorder buffer, 3 load and 2 store pipelines | 4-wide, 96-entry reorder buffer, 2 load and 1 store pipelines |
| Branch prediction | Upstream's: micro-BTB, 2048 × 4 BTB, TAGE-SC with four 4096-entry tables, 5-table ITTAGE, return stack | Upstream's |
| Instruction set | RVA23: RV64 IMAFDCVH, vector length 128, hypervisor, bit-manipulation, scalar and vector crypto | Same profile (required: see open work) |
| Private caches | 64 KB L1 data, 1 MB L2 | 512 KB L2 |
| Shared cache | 12 MB "Commons" pool, also lendable to accelerators (`inventions/register.md`, INV-04; specified, not built) | |
| Interrupts | RISC-V Advanced Interrupt Architecture (APLIC + IMSIC) | |

## Performance: what is known and what is not

| Statement | Basis |
|---|---|
| Kunminghu V2 measures a little over 15 SPECint2006 per GHz, about 32 at 2.1 GHz on 12 nm | Published by the XiangShan team and its silicon partner |
| At the 3 GHz "7 nm tier" design target that would be 44–50 | Upstream's simulation target; **no silicon has shown it** |
| Frequency on N6 for this project | Unknown; no physical design |
| Against 2026 flagship phone cores | Several times slower single-threaded. This project does not claim otherwise (`research/02-competitive-position.md`) |

No benchmark was run by this project.

## What was built here

**Elaboration.** `elaborate-xiangshan.sh` compiles Kunminghu V2 and elaborates its reduced
`MinimalConfig` to SystemVerilog on a 4-core machine: 1,833 files, 1.63 million lines, top module
`XSTop`. It runs Chisel and firtool one after the other instead of together, as upstream's flow
does, so that the two never hold memory at the same time: the peaks were 9.4 GiB and 6.3 GiB, and
the output is byte for byte what the one-process flow gives. Record, including the attempts the
kernel killed for memory: `verification/results/xiangshan-elaboration.md`. The full-size
configuration needs on the order of 128 GB and was not attempted.

```bash
make xiangshan-rtl
```

`make xiangshan-rtl` clones XiangShan into `build/src/XiangShan` at commit
`f2145ad6dd8cd2568711123c28ea5859ef1a60f6` (the one recorded above), initialises the submodules
(including the nested `rocket-chip` and `openLLC` ones, which a plain `git submodule update` misses),
fetches mill 0.12.3 through `verification/fetch.py` and runs the script. With a checkout of your
own: `XS_HOME=/path/to/XiangShan MILL=/path/to/mill bash cpu/elaborate-xiangshan.sh`.

**Simulation.** `sim/run_xs_sim.py` builds a Verilator model of that generated `XSTop` and runs
two bare-metal RV64 programs on it. Result: `verification/results/xiangshan_sim.json`.

| Program | What it shows | Result |
|---|---|---|
| `sim/fw/hello.c` | The core leaves reset, fetches from the AXI memory port, runs C, and prints through the AXI peripheral port; the program checks its own arithmetic | Pass, 14,411 cycles |
| `soc/firmware/main.c` (the prototype SoC's firmware, recompiled for RV64) | The XiangShan core programs the weight carousel and the Lamina engine (`soc/rtl/strata_periph.v`) through its peripheral port, runs four sweeps and reads back the results, and aborts two more (one stalled a page short of its stream, one in mid-stream) | Pass, 120,288 cycles; 32 of 32 results match the golden model in every completed sweep; after each abort the block is idle and the next sweep is exact |

The bench is `sim/gen_tb.py` (wires `XSTop` to `sim/axi_ram256.sv` and `sim/axi_periph64.sv`;
inputs it does not drive are tied low) with `sim/sim_main.cpp`. The build is 270 generated C++
files (665 MB) and took 3–4 minutes to verilate and 5–6 to compile here (two runs); the model then
runs at 550 to 600 simulated cycles per second.

```bash
make xiangshan-sim          # or XS_RTL=/path/to/XiangShan/build/rtl
```

What this does and does not establish:

- It is the first time in this project that the processor and the project's own blocks run
  together: the same carousel and engine RTL as the prototype SoC, driven by XiangShan instead of
  the small PicoRV32 stand-in.
- `MinimalConfig` is upstream's reduced configuration, one core, with small caches and
  predictors. It is not the phone's configuration and its cycle counts say nothing about
  performance. No benchmark was run.
- The bus bridge is a simulation model, one transfer at a time. The product's interconnect, the
  second core type, interrupts, and the debug and power interfaces are not exercised.
- The generated RTL was not synthesised.

## Work this project would have to add to XiangShan

| Item | Why | State |
|---|---|---|
| Profile parity between the two core types | Linux can migrate tasks freely only if both expose the same extensions | Declared lists match on paper; needs verification, and back-porting where they differ |
| Cluster integration: 2 + 6 cores on one coherent interconnect with the Commons pool as last-level cache | Upstream configurations are homogeneous | Not started |
| Per-core power domains and frequency/voltage scaling | The cores expose a power-down handshake; clocks, level shifters and the PMIC interface belong to the SoC | Specified in `architecture/soc-architecture.md` |
| Physical design on N6 | All frequency and area figures depend on it | Not started; needs commercial tools and a foundry kit |
| Verification at SoC level | Upstream verifies cores (difftest against a reference model); the cluster, power states and interconnect are ours | Not started |
