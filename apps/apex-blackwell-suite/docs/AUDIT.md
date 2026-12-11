# Stage 1 audit of the v0.1 suite, and what changed in 2.0

Audit of every file of the v0.1 "LOQ Blackwell Engineering Suite" (commit `39bcaed`) before it became APEX 2.0.
Nothing here was run on the LOQ or the desktop: no machine of yours was reachable from the cloud session. "Verified"
below means checked in a Linux container against the built-in simulator, a real OpenCL runtime (pocl, on the CPU)
and NVIDIA's `ptxas` assembler.

## 1. The claims you asked me to verify

| Claim about v0.1 | Result | How it was checked |
|---|---|---|
| Passes 55 simulated tests | **Confirmed.** 55 passed. | `pytest` on a clean checkout of `39bcaed` |
| Assembles PTX kernels for Blackwell | **Confirmed.** The FMA, bandwidth and stress kernels assemble for sm_120 (Blackwell), and also for sm_89 and sm_52. 3 more tests pass when `ptxas` is on PATH (58 in total). | CUDA 12.9 `ptxas` from NVIDIA's pip wheel. Assembling is not running: the kernels have never executed on a GPU. |
| Hardware discovery | Present, read-only. Never run on Windows. | Code read; simulated run |
| NVAPI bindings | Present. Public, read-only entry points only. Never run on hardware. | Code read |
| NVIDIA telemetry | Present (NVML). Tested against the simulator only. | Tests |
| GPU control | Present: NVML clock offsets, locked clocks and power limit within the driver's range. No voltage control. Never run on hardware. | Code read; tests |
| CUDA benchmark kernels | Present and self-verifying. Host-side expected values checked in Python; GPU execution untested. | Tests |
| Automated benchmarking, optimiser | Present. Simulator only. | Tests |
| Windows diagnostics | Present. Parse-checked and dry-run with PowerShell 7.5.9 on Linux; the Windows-only reads fail there, as expected. | `pwsh` parse check and dry run |

Today's count: **102 passed, 3 skipped** (the PTX tests skip without `ptxas`). pyflakes is clean.

## 2. Defects and gaps found, and what happened to each

Severity: **S** security, **C** correctness, **D** data accuracy, **G** missing capability the brief asks for.

| # | Where | Sev | Finding | Status |
|---|---|---|---|---|
| 1 | `discover.py` | S | Launched the collector as `powershell.exe` through PATH. A `powershell.exe` planted earlier on PATH would run, elevated if `apex` was. | **Fixed** (`05942b2`): one helper, `winsys.powershell_exe()`, gives the absolute System32 path. Every Windows tool (`powercfg`, `schtasks`, PowerShell) now runs by absolute path. |
| 2 | `gpu_db.py`, `RESEARCH.md` | D | The RTX 5050 Laptop Time Spy Graphics reference was 9784. Re-reading Notebookcheck shows a **median of 8941** over 10 laptops (range 7166 to 9828). 9784 is near the top of that range. | **Fixed.** 8941 with its range. The verdicts in RESEARCH.md are recomputed. |
| 3 | `research.py` | D | The headline "% of RTX 5060/5070" mixed theoretical spec peaks with measured medians without saying which. | **Fixed.** Every reference carries `kind` (median, single device, vendor claim, theoretical) and `read` (page or search snippet). `best_reference` prefers measured over theoretical, and every report shows the label. |
| 4 | `discover.py` | D | Said "GB207 laptop parts use an x8 link" with no source. | **Fixed.** The finding now reports only what the driver says. |
| 5 | `cli.py` (`apply --keep`) | C | `kept_profile.json` said a profile was applied even after a reboot had cleared it. | **Fixed.** The boot id is recorded; a kept profile from an earlier boot is recognised as gone. |
| 6 | `controller.py` | C | Restore ran only in-process. Task Manager's End task, a crash in native code, a Windows crash or power loss skipped it, and recovery happened only when you next ran `apex`. | **Fixed.** Four layers: in-process handlers; an fsync'd write-ahead journal (`journal.jsonl`) written *before* each change; a detached watchdog that restores when the parent dies; and an optional logon task (`apex recovery install`) that runs `apex recover` after a restart. Section 3 explains which settings survive a reboot. |
| 7 | `controller.py` | C | Two `apex` processes shared one crash marker. The second could restore stock under the first. | **Fixed.** The marker records PID and boot. A live owner in the same boot is left alone. |
| 8 | `controller.py` | C | The stock snapshot is captured once and never refreshed. After a driver update or a Lenovo mode change, "stock" can be stale. | **Documented.** `apex restore --zero` sets offsets to 0 and clears locks without the snapshot. Delete `stock_state.json` to capture again. |
| 9 | `cli.py` | C | `monitor` and `bench` are described as read-only but call crash recovery, so they restore stock if a crash marker exists. | **Documented.** Intended behaviour, now stated in the README. |
| 10 | `optimizer.py` | G | Optimised FP32 throughput only. Nothing for perf/W (Target D) or real workloads. | **Fixed.** Perf/W sweep of clock caps (keeps the lowest-power cap within 90% of peak). Workload objectives through `research` and `profile compare` plans. |
| 11 | `workloads.py` | G/C | PresentMon parsing gave one fps number. No split between presented, displayed and generated frames, no latency, and an ambiguous "1% low". | **Fixed.** Presented, displayed and dropped frames; app-rendered vs generated frames where PresentMon can tell, otherwise derived from the declared frame-generation factor and labelled as derived; PC latency; both 1% low definitions. |
| 12 | (whole suite) | G | No CPU telemetry or control. The brief makes CPU/GPU co-optimisation central. | **Fixed.** `winperf.py` (Windows performance counters), `cpu_policy.py` (reversible power plans), `model.py` (coupled thermal model, shared budget), `resource.py` (profiles, `advise`). |
| 13 | (whole suite) | G | Ran only on NVIDIA, so it could not measure your desktop. | **Fixed.** OpenCL kernels (same self-checks) and `lab.py` bundles that run on the RX 6700 XT. |
| 14 | (whole suite) | G | No GUI. | **Fixed.** `apex dashboard`: local-only browser UI. |
| 15 | `lab.py` | C | (Found during 2.0.) The settings hash counted folders, so the same model in a different folder on the desktop read as "settings differ". | **Fixed.** Folders are dropped from the hash; file names, scenes, maps and options still count. Backends that differ (OptiX vs HIP, CUDA vs Vulkan) are flagged. |
| 16 | `Collect-LOQDiagnostics.ps1` | C | Lenovo `GetFeatureValue` may reject capability IDs whose mode byte is `FF` on LOQ firmware. | **Open, harmless.** Getter only, wrapped in error handling. Your diagnostic output will show which IDs answer. |
| 17 | `sim.py` | D | Simulator constants (thermal resistances, CPU power, the 165 W platform budget) are invented. | **Labelled.** Simulator output is never used as evidence about the laptop; it only exercises the code paths. |
| 18 | `cuda.py`, `nvapi.py`, `hwinfo.py`, `winperf.py`, collector | C | Reviewed and unit-tested where possible (ctypes types, c_void_p host pointers, event timing, struct versions for NVAPI R620, PDH status codes), but **never executed on the target hardware**. | **Open.** First real run is Stage 7. |

## 3. Persistence: what survives what

This is why recovery has four layers.

| Setting | Survives app crash | Survives driver reset (TDR) | Survives reboot | Recovery |
|---|---|---|---|---|
| NVML clock offsets, locked clocks | yes | no (the driver reloads at stock) | **no** | journal, watchdog; a reboot clears it |
| NVML power limit (only if the driver allows) | yes | no | no | same |
| Windows power plan "APEX …" (CPU profile) | yes | yes | **yes** | journal replay at next `apex` run or at logon (task); `apex restore` |
| Lenovo firmware settings | not changed by APEX | — | — | — |

A profile you keep with `--keep` is deliberately left in place. It is undone by `apex restore`, and the CPU part by
`apex recover` only after a reboot.

## 4. What 2.0 adds (components from the brief)

| Component | Module | Command |
|---|---|---|
| 1 Hardware Intelligence | `discover.py`, collector 2.0 | `apex discover`, `diagnostics\Run-Diagnostics.cmd` |
| 2 Performance Controller | `controller.py`, `cpu_policy.py` | `apex apply`, `apex restore`, `apex cpu status` |
| 3 Intelligent Optimiser | `optimizer.py` | `apex optimize` |
| 4 CPU/GPU Resource Manager | `resource.py`, `model.py`, `cpuload.py` | `apex profile`, `apex advise`, `apex model probe/fit` |
| 5 Benchmark Laboratory | `lab.py`, `research.py`, `workloads.py`, `opencl.py`, `membench.py` | `apex lab run/compare`, `apex research`, `apex membench`, `apex opencl` |
| 6 Diagnostic Dashboard | `dashboard/` | `apex dashboard` |
| 7 Automatic Recovery | `recovery.py` | `apex recover`, `apex recovery install/status/uninstall` |
