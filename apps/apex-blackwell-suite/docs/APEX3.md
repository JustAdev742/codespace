# APEX 3.0: audit of 2.0, the ten improvements, and what was built

Status: 3.0.0.dev0, eight milestones on branch `claude/gracious-albattani-99iqsk`. **Nothing here has run on
the LOQ or the desktop**: no machine of yours could be attached to the cloud session. "Verified" means checked
in a Linux container against the built-in simulator, stand-in programs that answer like FFmpeg and Blender, a
real FFmpeg 6.1 (CPU encoders and decoders), real disk I/O and real CPU kernels. 189 tests pass, 3 skip without
NVIDIA's `ptxas`.

## 1. Audit of 2.0 against the APEX X brief

2.0 measured well (self-checking kernels, interleaved experiments, telemetry with limiter classification, lab
bundles that run on both machines, crash-proof recovery) but it could not answer the questions the X brief asks.

| # | Gap or defect in 2.0 | Why it mattered | Fixed in |
|---|---|---|---|
| 1 | Profiles were fixed templates: settings chosen by reasoning, applied whether or not they had been measured | The brief: "Each profile must have measured evidence. Do not use arbitrary settings." | m1: evidence engine. Goals resolve to the candidate that **measured** best against stock, or say `default` / `no difference` |
| 2 | No immutable baseline; any bundle could be called "stock" | "Establish an immutable stock baseline. Every optimisation must be compared against it." | m1: `apex baseline set` freezes a bundle read-only with its SHA-256; every load re-checks the hash |
| 3 | Results could be lost: a record appended after a torn line (power loss mid-write) was swallowed with it, in the ledger and the recovery journal | "Never delete failed benchmark results"; recovery must survive power loss | m1: torn-line-safe appends (newline first if the file ends mid-line), tested |
| 4 | Local AI was one llama-bench workload; nothing chose model, quantisation, offload or context for 8 GB | AI is a priority workload, and VRAM fit dominates speed | m1: `apex ai` (GGUF reader, VRAM/KV planner, model ranking, sweeps that keep OOM results) |
| 5 | UE5 was only a timed command or a PresentMon capture | UE5 is the critical priority, and editor/cook/shader time matters more than game FPS | m2: `apex ue5` (config resolver, hardware audit, benchmark suite, measured tuning, reversible apply) |
| 6 | No backend selection: Blender device and FFmpeg encoder were whatever the suite said, and Blender's silent CPU fallback went unseen | "For every application, identify the best available backend on each machine" | m3: `apex backend` (fallback-proof Blender probe, every FFmpeg encoder at equal bitrate with SSIM, launch profiles) |
| 7 | Profiles had to be applied by hand | Module E: "automatically detects applications and selects appropriate performance profiles" | m4: `apex auto` |
| 8 | No laptop-vs-desktop verdict across the 16 workload areas, and no model of what limits each | Success criteria: per-workload desktop / stock / optimised / gap / power / temperature / stability / configuration | m5: `apex report` |
| 9 | No storage measurement | Storage, responsiveness, asset loading and the DDC are in the matrix | m6: `apex storage` |
| 10 | CPU measured only through 7-Zip or Cinebench, and never sustained | CPU engine: sustained performance, thermal/power limits, comparison with the 5600 | m7: `apex cpu bench/sustain` |
| 11 | No look at the Windows stack | Windows optimisation engine, measurable and reversible | m8: `apex windows` |
| 12 | `pyproject.toml` did not package `apex.cmds` (found during 3.0) | `pip install .` would have lacked every 3.0 command | m2 |
| 13 | `lab compare` merged two workloads of the same name with different settings into one row | Wrong numbers in comparisons | m8 (and the report never had it) |
| 14 | `--yes` given to a subcommand reset the global flag (argparse defaults) | `apex --yes auto run` still asked | m8 |
| 15 | Video results (fps) would have counted as gaming evidence (found during 3.0) | Goal profiles must be resolved from the right workloads | m7 |

## 2. The ten highest-potential improvements, ranked

Ranked by expected real-world gain on your workloads first, then feasibility, risk and effort. Expected gains
are the mechanism and its order of magnitude, not measurements: none exists yet.

| Rank | Improvement | Expected real-world effect | Feasibility | Risk | Effort | Status |
|---|---|---|---|---|---|---|
| 1 | **Local AI optimiser** | Largest single lever for AI. A model that fits in VRAM reads weights at 384 GB/s; layers that spill read at the single-channel 44.8 GB/s, about 8.6 times slower per byte (spec-sheet arithmetic). Picking the quantisation, context, KV cache type and offload split decides that | High: all from GGUF headers and llama-bench | None (no settings change) | M | **Done** (m1): `apex ai inspect/plan/models/sweep` |
| 2 | **UE5 pipeline optimiser** | By the engine's default rule (as read from its source; confidence in `docs/UE5.md`) UE leaves 8 of the LOQ's 16 threads out of shader compiling; DDC on OneDrive, a full drive or a non-Dev-Drive volume, and 16 GB of RAM, cost editor time. Gains come from measured variants, not assumed | High | Low: command-line variants, per-user ini only for measured winners, reversible | L | **Done** (m2): `apex ue5 discover/audit/suite/tune/apply/revert/logs` |
| 3 | **Evidence engine, immutable baseline, ledger** | No speed by itself: it stops regressions and makes every profile a measured one | High | None | M | **Done** (m1): `apex baseline`, `apex ledger`, `apex profile evidence`, `--goal` |
| 4 | **Backend selector** (Blender, FFmpeg, llama.cpp) | Where the wrong backend is in use the gap is large: OptiX vs CUDA in Cycles, NVENC vs a CPU encoder, a CUDA vs Vulkan llama.cpp build. Measured per scene/codec on each machine | High | None | M | **Done** (m3): `apex backend video/blender/profiles` |
| 5 | **Workload optimiser** | Applies the measured goal profile while the app runs, so the gains from 3 happen without remembering to switch | High | Low: same recovery as every APEX change; only measured goals by default | M | **Done** (m4): `apex auto` |
| 6 | **Desktop-replacement matrix and bottleneck model** | Points the effort at what actually limits each area (RAM capacity vs GPU power vs CPU), and is the final report the brief asks for | High | None | M | **Done** (m5): `apex report` |
| 7 | **Storage lab and placement** | Small to moderate: mostly where the project, DDC and caches live (OneDrive, free space, Dev Drive) | High | None: own test file only, every block verified | M | **Done** (m6): `apex storage bench/drives/placement` |
| 8 | Video lab | Merged into 4 (encode and decode workloads, `apex backend video`) | - | - | - | **Done** (m3, m5) |
| 9 | **CPU engine** | Moderate for CPU-bound work: shows the sustained clock after the boost window and whether power (PPT/STAPM) or heat sets it; profile comparisons then pick the policy | High | None (benchmark); power plans are reversible | M | **Done** (m7): `apex cpu bench/sustain`, `examples/plan-cpu.json` |
| 10 | **Windows audit** | Can be large for single items: battery vs AC, Lenovo Performance mode, hybrid vs dGPU display path (every frame copied through the iGPU in hybrid mode). Small for the rest | High | Low: reads; three per-user values, journalled and reversible | M | **Done** (m8): `apex windows audit/apply/revert/status` |

Added after the ten (m10, m11):

* **Dashboard panels** for the latest result of each kind and for everything applied right now.
* **`apex applied`**: one list of every change APEX has in place (kept GPU profile or live offsets that differ from
  stock, APEX power schemes, interrupted journal entries, per-user Windows values, UE config edits, the logon task),
  each with its undo command. Exit code 3 while anything is applied.
* **A per-user Windows installer** (`install\Install-APEX.cmd`). No admin; venv under `%LOCALAPPDATA%\APEX\app`;
  Start menu shortcuts (elevated where NVML needs it); `apex` on the user PATH, written without expanding
  `%VARS%`. The uninstaller refuses while `apex applied` lists anything and never deletes results.
* **A Microsoft Store Python guard.** That build redirects AppData and registry writes to a private copy, so a UE
  config edit or a per-user Windows value would silently never take effect. The installer skips it, and
  `apex windows apply` / `apex ue5 apply` refuse to run under it.

Still open: a native (non-browser) dashboard window, and anything that needs your hardware first (section 4).

## 3. How the pieces fit

```
apex lab run (both machines) ──► bundles ──► apex baseline set (stock, frozen)
        │                                           │
        ├─ workloads: cpu, storage, video_encode/decode, blender_render, unreal, llama, presentmon, 3DMark ...
        │
apex profile compare --goal X ──► evidence ──► goal profiles resolve to the measured winner ──► apex auto
        │
apex report --desktop D --stock baseline:loq-stock --optimised O1 --optimised O2
        └─► 16-area matrix + bottleneck per workload + ranked next changes
```

Advisors that change nothing: `apex ai plan`, `apex ue5 audit`, `apex storage placement`, `apex windows audit`,
`apex advise`, `apex discover`. Everything that changes a setting asks first, journals the change before making
it, and has a revert command.

### The report's rules

* Two results are compared only when their settings match: the same spec hash (**like for like**) or the same
  spec apart from the backend (**best backend each**: OptiX vs HIP, NVENC vs AMF, CUDA vs Vulkan llama.cpp),
  which is the comparison the brief asks for and is labelled as such. Different model, scene, resolution, frame
  generation or software version (CPython/zlib for the CPU kernels) is listed as excluded, never compared.
* A difference counts when it exceeds twice the combined standard deviation **and** 2%. Fewer than three valid
  runs on a side marks the result indicative.
* Native, upscaled and generated frames stay separate (PresentMon workloads declare frame generation; a
  frame-generation run never stands in for a native one).
* The bottleneck comes from the run's own telemetry (RAM commit, VRAM, GPU busy and NVML limiter flags, CPU
  utilisation, the encoder that ran); when there is none, a prior is shown and labelled "prior (not measured)".
* Failed runs stay in the bundle and the ledger and show in the Stability column.

### Data safety in the storage lab

The storage benchmark writes only its own file, refuses to start without the file size plus a margin of free
space, and deletes it afterwards. Every 4 KiB block carries its block number and a write generation; every read,
and a full re-read at the end, is compared with what was written. A mismatch is reported as a data integrity
failure with exit code 3, never as a speed.

### Instability in the CPU engine

Every CPU operation's output is compared with a reference computed at the start. A wrong result (an unstable
curve-optimiser setting, overheating) fails the run instead of producing a score.

## 4. What needs your hardware

In order:

1. `diagnostics\Run-Diagnostics.cmd` (as administrator; read-only) and send the zip.
   Then `install\Install-APEX.cmd` on both machines (per-user, no admin, changes nothing).
2. `python -m apex discover`, `python -m apex windows audit`, `python -m apex storage placement --folder "UE project=<path>"`.
3. On the LOQ at stock: `python -m apex lab run --suite examples/lab-suite.json --label loq-stock`, then
   `python -m apex baseline set apex-results/lab-loq-stock-<time> --name loq-stock`.
4. On the desktop: `python -m apex lab run --suite examples/lab-suite-desktop.json --label desktop` (same Python
   version on both machines, so the CPU kernels compare).
5. `python -m apex report --desktop <desktop bundle> --stock baseline:loq-stock`: the first real matrix.
6. Then, guided by its ranked list: `apex ue5 audit/suite/tune`, `apex ai sweep`, `apex backend blender/video`,
   `apex profile compare --goal ...`, `apex optimize`, and the report again with `--optimised`.

## 5. Limits that do not move

From `docs/RESEARCH.md`, unchanged by anything here: GB207 has 20 SMs and a 128-bit bus, and no software,
firmware or VBIOS route adds SMs, RT cores or bus width. The 8 GB VRAM ceiling against the desktop's 12 GB is
physical. APEX's job is to get the most out of what is there, and to show honestly where the desktop still wins.
