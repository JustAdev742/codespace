# APEX Blackwell Engineering Suite (`apex`)

Hardware intelligence, verified GPU tuning, CPU/GPU resource management, application optimisers (Unreal Engine 5,
local AI, Blender, video), a benchmark laboratory that also runs on your desktop, a desktop-replacement report, a
live dashboard and crash-proof recovery, for the **Lenovo LOQ 15AHP11** with the **GeForce RTX 5050 Laptop GPU**
(GB207) and AMD Ryzen 7 250.

| Read | For |
|---|---|
| [docs/RESEARCH.md](docs/RESEARCH.md) | Findings: laptop vs your RX 6700 XT desktop, vs RTX 5060/5070 Laptop, every technique classified, ranked paths, UE5/Blender/AI/gaming guidance |
| [docs/PROTOCOL.md](docs/PROTOCOL.md) | How to benchmark both machines so the numbers can be compared |
| [docs/APEX3.md](docs/APEX3.md) | Audit of 2.0, the ten ranked improvements and their status, how 3.0 fits together |
| [docs/UE5.md](docs/UE5.md) | Unreal Engine 5 optimiser: what it checks, the sources, what it will not do |
| [docs/AUDIT.md](docs/AUDIT.md) | Audit of v0.1, what was fixed, what persists across a reboot |

> Status: 3.0.0.dev0. Tested in a Linux container against the built-in simulator, a real OpenCL runtime, NVIDIA's
> PTX assembler, real FFmpeg (CPU paths), real disk I/O and real CPU kernels: 196 tests pass (3 more with `ptxas`).
> **Nothing has run on your laptop or desktop yet.** The first real run is the diagnostic below.

## The modules

| Module | Command |
|---|---|
| A Intelligence | `apex discover` (or `diagnostics\Run-Diagnostics.cmd`, no install), `apex advise`, `apex report` (what limits each workload) |
| B Performance Engine | `apex apply`, `apex restore`, `apex optimize` (best stable GPU settings + perf/W sweep) |
| C Resource Director | `apex profile list/show/apply/restore/compare/evidence`, `apex cpu status`, `apex model probe/fit` |
| D Thermal Intelligence | `apex model probe`, `apex cpu sustain` (burst vs sustained, power or heat), limiter classification in every run |
| E Workload Optimiser | `apex auto rules/add/remove/status/run` |
| F Benchmark Laboratory | `apex lab run/compare`, `apex baseline`, `apex ledger`, `apex cpu bench`, `apex storage bench`, `apex membench`, `apex opencl`, `apex bench`, `apex research` |
| G Application Optimiser | `apex ue5 ...`, `apex ai ...`, `apex backend video/blender/profiles`, `apex windows audit/apply/revert`, `apex storage placement` |
| H Dashboard | `apex dashboard` (local browser UI: live telemetry, active profile, what is applied, latest results) |
| I Recovery | `apex applied` (everything changed right now + its undo), `apex recover`, `apex recovery install/status/uninstall`, journal + watchdog behind every change |

## What it can change, and what it never touches

| Changes (documented interfaces only) | Never touches |
|---|---|
| GPU core clock offset (NVML) | Voltage |
| GPU memory clock offset (NVML) | VBIOS, EC or BIOS firmware |
| GPU clock cap (NVML locked clocks, which lowers voltage) | Power limit beyond the range the driver reports |
| GPU power limit, only if the driver reports an adjustable range | Kernel drivers, test-signing, Secure Boot, certificates |
| CPU: a copy of your Windows power plan named "APEX …" (boost mode, max/min processor state, EPP) | Lenovo firmware settings (read-only) |
| UE5: measured winners only, in your per-user `UserEngine.ini` (backed up, `apex ue5 revert`) | Windows security features (Memory Integrity is reported, never switched off) |
| Windows: three per-user values the Settings app writes (Game Mode, windowed-game optimisations, per-app GPU preference), `apex windows revert` | Windows services, administrator-only settings (HAGS, memory compression: reported, left to you) |

GPU changes are cleared by `apex restore`, a driver reset or a reboot. The CPU power plan survives a reboot, so it
is journalled and removed by `apex restore` or `apex recover`. See Recovery below.

## Step 1: run the diagnostic and send me the result

No install needed:

1. Copy the `diagnostics` folder to the laptop.
2. Right-click `Run-Diagnostics.cmd` and choose **Run as administrator**. Admin is needed for the Lenovo firmware
   WMI tables and the Secure Boot state; without it you get a partial report.
3. Send back the `LOQ-Diagnostics-<date>.zip` it writes to your Desktop.

It is read-only: WMI and registry reads, `nvidia-smi -q`, `powercfg /q`, event-log counts, and Lenovo WMI
**getter** methods from a fixed allow-list. No setter is ever called. Serial numbers and UUIDs are replaced with
`REDACTED` unless you pass `-NoRedact`. Version 2.0 adds RAM module details, Resizable BAR, GPU scheduling, CPU power
plan, display refresh rates, Memory Integrity state and WHEA / unexpected-shutdown counts.

## Install (Windows 11, both machines)

1. On the LOQ, a current NVIDIA Game Ready or Studio driver.
2. Double-click `install\Install-APEX.cmd`. It runs for your Windows user only, needs no administrator rights and
   changes no GPU, CPU, Windows or firmware setting. It:
   - finds Python 3.10+ from python.org. Without one, rerun it as `install\Install-APEX.cmd -InstallPython`, which
     installs python.org's Python for your user with winget. The **Microsoft Store** build of Python is refused: it
     writes AppData files and registry values to a private per-app copy, so UE config edits and per-user Windows
     settings would never reach UE or Windows (APEX also refuses those two writes if it finds itself under it);
   - installs APEX into its own virtual environment, `%LOCALAPPDATA%\APEX\app\venv` (dependency: `nvidia-ml-py`);
   - adds an `apex` command to your user PATH and a Start menu folder **APEX Blackwell**: Dashboard, Command Prompt,
     Command Prompt (administrator), Restore stock settings, Hardware diagnostics, APEX folder, Uninstall APEX.

   Run it again to upgrade. **Uninstall APEX** first runs `apex recover` and `apex applied`. If anything APEX changed
   is still in place, it lists the undo commands and stops (`-Force` overrides), because those commands live in the
   install it would delete. Your results, baselines and ledger in `%LOCALAPPDATA%\APEX\gpu0` are never deleted.

   For development, the manual way still works: `py -m venv .venv`, `.venv\Scripts\activate`, `pip install -e .`
3. Recommended: [HWiNFO64](https://www.hwinfo.com/) with *Settings → Shared Memory Support* on, for GPU hotspot,
   memory junction temperature, CPU package power and CPU temperature.
4. Optional external workloads: [Blender Benchmark CLI](https://opendata.blender.org/),
   [llama.cpp](https://github.com/ggml-org/llama.cpp) `llama-bench`, [PresentMon](https://github.com/GameTechDev/PresentMon),
   7-Zip, 3DMark (no CLI in the Steam edition; the runner asks you to type the score while it records telemetry).

No CUDA toolkit is needed: the built-in kernels are PTX that the driver compiles. Changing settings needs an
**Administrator** terminal. Read-only commands work without it.

## Usage

Every command that changes settings prints exactly what it will do and asks first (`-y` skips the question). Add
`--simulate` to any command to run it against the built-in simulated GPU and see what it does without hardware.

**Find out what you have and what limits it**

```bash
python -m apex discover                 # identification report with plain-language findings
```

```bash
python -m apex dashboard                # live dashboard in your browser (local only)
```

```bash
python -m apex advise --duration 120    # play/work for 2 min: says whether GPU, CPU, VRAM or heat limits it
```

```bash
python -m apex model probe              # measures how CPU power heats the GPU and whether they share a budget
```

```bash
python -m apex membench --mts 5600 --modules 1   # RAM bandwidth; single vs dual channel
```

**Benchmark (both machines)**

```bash
python -m apex lab run --suite examples/lab-suite.json --label loq-stock
```

```bash
python -m apex lab compare apex-results/lab-desktop-<time> apex-results/lab-loq-stock-<time>
```

**Tune**

```bash
python -m apex optimize                 # best *stable* GPU settings + perf/W cap (about 1-2 hours)
```

```bash
python -m apex profile list             # stock, gaming, gaming_cool, ue5_dev, render, ai, max, efficiency
```

```bash
python -m apex profile compare stock gaming gaming_cool max --plan examples/plan-profiles-game.json
```

```bash
python -m apex profile apply gaming_cool --keep    # leave applied until 'apex restore'
```

```bash
python -m apex apply --core 150 --mem 1000         # raw GPU offsets; Ctrl+C restores stock
```

```bash
python -m apex restore                  # GPU back to stock, APEX power plan removed
```

**Desktop-replacement report** (the final verdict: 16 areas, desktop vs laptop stock vs optimised)

```bash
python -m apex baseline set apex-results/lab-loq-stock-<time> --name loq-stock
```

```bash
python -m apex report --desktop apex-results/lab-desktop-<time> --stock baseline:loq-stock --optimised apex-results/lab-loq-gaming-<time>
```

**Unreal Engine 5** (see [docs/UE5.md](docs/UE5.md))

```bash
python -m apex ue5 audit --project D:\NY\NY.uproject      # hardware-aware findings, each with the test that proves it
```

```bash
python -m apex ue5 suite --project D:\NY\NY.uproject      # editor open, cold DDC fill, cook, C++ rebuild for apex lab
```

```bash
python -m apex ue5 tune --project D:\NY\NY.uproject --workload ddc_fill_cold --cold-ddc D:\ddc-test --workers 12,14 --allow-zen
```

**Local AI**

```bash
python -m apex ai plan C:\models\model.gguf --ctx 8192      # what fits in 8 GB, KV cache, offload split, expected speed
```

```bash
python -m apex ai sweep C:\models\model.gguf --exe C:\tools\llama.cpp\llama-bench.exe
```

**Backends, CPU, storage, Windows**

```bash
python -m apex backend blender --blender C:\Blender\blender.exe --scene C:\scenes\classroom.blend
```

```bash
python -m apex backend video --ffmpeg C:\tools\ffmpeg\bin\ffmpeg.exe
```

```bash
python -m apex cpu bench                # verified CPU kernels, 1 thread and all threads
```

```bash
python -m apex cpu sustain --seconds 300    # burst vs sustained; with HWiNFO open it names power or heat
```

```bash
python -m apex storage bench --path C:\apex-bench    # own file only, every block verified, deleted afterwards
```

```bash
python -m apex windows audit            # read-only: Lenovo mode, AC, hybrid vs dGPU display, ReBAR, Game Mode, ...
```

**Workload optimiser**

```bash
python -m apex auto rules               # which app maps to which goal, and what each goal resolves to now
```

```bash
python -m apex auto run                 # applies each app's measured goal profile while it runs; Ctrl+C restores
```

### Goal profiles

Nine goals resolve to the candidate configuration that **measured** best against stock on that kind of work
(`apex profile compare --goal <goal>`), or say `default` (not measured yet), `stock-best` or `no difference`:
`max_gaming`, `max_ue5`, `max_render`, `max_ai`, `max_cpu`, `max_gpu`, `max_efficiency`, `balanced`,
`max_combined`. `apex profile list` shows what each resolves to today; `apex profile evidence` shows the data.

### Candidate configurations

| Profile | CPU (Windows power plan) | GPU | Use |
|---|---|---|---|
| `stock` | unchanged | stock | baseline |
| `gaming` | boost aggressive, EPP 25 | validated offsets | CPU-sensitive games |
| `gaming_cool` | boost off, max state 99%, EPP 50 | validated offsets | GPU-bound games: frees shared heat and power for the GPU |
| `ue5_dev` | boost aggressive, EPP 10 | memory offset only | Editor, shader compiles, cooking |
| `render` | boost "efficient", EPP 50 | validated offsets | Blender OptiX/CUDA |
| `ai` | boost "efficient", EPP 40 | memory offset | llama.cpp with the model in VRAM |
| `max` | boost aggressive, EPP 0 | validated offsets | maximum combined throughput (measure against `gaming_cool`) |
| `efficiency` | max state 99%, EPP 70 | perf/W clock cap | quiet, cool, Target D |

"Validated offsets" come from `apex optimize`. Until it has run, the GPU part stays at stock and the profile says so.

## Recovery (Component 7)

`apex applied` lists everything APEX has changed right now, each with the command that undoes it: a kept GPU
profile or live offsets that differ from the stock snapshot, APEX power schemes, interrupted changes in the journal,
per-user Windows values, UE config edits and the logon task. Exit code 0 means nothing is applied, 3 means something
is. The dashboard shows the same list.

A normal exit handler isn't enough, so there are four layers:

1. **In-process**: normal exit, Ctrl+C, Ctrl+Break, closing the console, exceptions.
2. **Write-ahead journal** (`%LOCALAPPDATA%\APEX\journal.jsonl`, flushed to disk): every change is recorded *before*
   it is made, with its undo and the boot it belongs to. Any later `apex` command replays what was left open.
3. **Watchdog**: a small detached process watches the `apex` process that made the change. If that process
   disappears (End task, crash), the watchdog restores stock.
4. **Logon task** (optional, `apex recovery install`): after a Windows crash, power loss or restart, runs
   `apex recover --quiet` at your next logon and removes a leftover APEX power plan. GPU settings are already gone
   after a reboot.

`apex recovery status` shows whether the task is installed; `apex recovery uninstall` removes it. A driver reset
(TDR) puts the GPU back to stock by itself; research and optimise runs record it as instability.

## Safety design

* **Two layers of limits.** Every value must be inside the driver's reported range *and* inside APEX's caps
  (core −500..+250 MHz, memory −1000..+1500 MHz, clock cap ≥ 900 MHz). `--expert` widens the caps to the driver
  range only. There is no voltage setting.
* **Readback check** after every change. A mismatch restores stock.
* **Stability detection**: the GPU kernels check their own results (exact FP32 arithmetic, hashed memory patterns).
  Driver resets (Event 4101) and `nvlddmkm` errors during a run mark it unstable. Bandwidth that falls as the memory
  clock rises is treated as GDDR7 error retry, the early sign of instability.
* **Temperature watchdog**: hold, research and optimise restore stock at 90 °C (`--temp-abort`). The GPU's own
  thermal protection is never touched.
* **Concurrency**: a second `apex` process never restores stock under a live one.
* `monitor` and `bench` change nothing, but like every command they first finish a recovery left open by a crashed
  run.
* Every Windows tool (`powercfg`, `schtasks`, PowerShell) runs by its absolute System32 path, never through PATH.
* The dashboard listens on 127.0.0.1 only, with a random token, a Host-header check and a strict content policy.
  Its only action, Restore stock, needs the token.

## Rollback procedure

| What was changed | How to undo |
|---|---|
| GPU settings from `apex` | `python -m apex restore`. If it reports a failure: `python -m apex restore --zero` (all offsets to 0, locks cleared). If that fails too: reboot. NVML clock settings don't survive a reboot. |
| CPU power plan "APEX …" | `python -m apex restore` or `python -m apex recover`. By hand: `powercfg /list`, `powercfg /setactive SCHEME_BALANCED`, then `powercfg /delete <APEX plan GUID>`. |
| Logon task | `python -m apex recovery uninstall`, or delete "APEX Blackwell Recovery" in Task Scheduler. |
| UE5 settings from `apex ue5 apply` | `python -m apex ue5 revert` (restores your original `UserEngine.ini`; refuses if you edited it since, `--force` overrides). |
| Windows values from `apex windows apply` | `python -m apex windows revert` (restores each previous value; leaves values you changed since). |
| Workload optimiser | Ctrl+C or close it: stock is restored; a crash is undone by the watchdog / `apex recover`. |
| Saved state | Delete `%LOCALAPPDATA%\APEX\` (stock snapshot, journal, kept profile, tuned settings, evidence, baselines). This doesn't change any setting; run `restore` and the reverts first. |
| Not sure what is applied | `apex applied` lists each change with its undo command. |
| The APEX install itself | Start menu → Uninstall APEX (refuses while changes are applied; keeps your results). By hand: delete `%LOCALAPPDATA%\APEX\app`, the Start menu folder *APEX Blackwell*, and `%LOCALAPPDATA%\APEX\app\bin` from your user PATH. |
| Lenovo settings | APEX doesn't change them. Vantage → restore defaults, or Fn+Q to cycle modes. |
| Firmware | Never changed by APEX. |

### If you previously installed Nvpwrcontrol v1.x

`apex discover` reports leftovers. To remove them, in an Administrator terminal:

```bash
sc stop Nvpwr
```

```bash
sc delete Nvpwr
```

```bash
bcdedit /set testsigning off
```

Then open `certlm.msc` and delete "Nvpwr Local Test Cert" from *Trusted Root Certification Authorities* and
*Trusted Publishers*. Delete `C:\Windows\System32\drivers\Nvpwr.sys` if present. Re-enable Secure Boot in BIOS setup
(F2 at power-on), and reboot.

## Layout

| Path | What |
|---|---|
| `diagnostics/` | Zero-install, read-only collector (`Run-Diagnostics.cmd`, `Collect-LOQDiagnostics.ps1`) |
| `install/` | Per-user Windows installer and uninstaller (`Install-APEX.cmd`, `Install-APEX.ps1`, `Uninstall-APEX.ps1`) |
| `apex/discover.py` | Component 1: discovery and findings |
| `apex/backend.py`, `apex/nvapi.py` | NVML backend (telemetry and the only GPU write path); public NVAPI, read-only |
| `apex/controller.py` | Component 2: profiles, limits, snapshot, crash marker, restore |
| `apex/cpu_policy.py` | CPU power plans via `powercfg`, journalled |
| `apex/optimizer.py` | Component 3: stability-first search and perf/W sweep |
| `apex/resource.py`, `apex/model.py`, `apex/cpuload.py` | Component 4: profiles, bottleneck advice, thermal/power model, CPU load generator |
| `apex/lab.py`, `apex/research.py`, `apex/workloads.py` | Component 5: lab bundles and comparisons, interleaved experiments, all workloads |
| `apex/cuda.py`, `apex/kernels.py`, `apex/opencl.py`, `apex/membench.py` | Self-verifying CUDA and OpenCL kernels; RAM bandwidth |
| `apex/dashboard/` | Component 6: local web dashboard |
| `apex/recovery.py`, `apex/applied.py` | Component 7: journal, watchdog, logon task; the list of everything applied right now |
| `apex/telemetry.py`, `apex/winperf.py`, `apex/hwinfo.py` | Sampling and limiter classification; Windows counters; HWiNFO shared memory |
| `apex/gpu_db.py` | Device IDs, specs and sourced reference results with their labels |
| `apex/evidence.py` | Ledger, immutable baselines, goal profiles resolved from measurements |
| `apex/matrix.py` | Desktop-replacement matrix, bottleneck model, ranked next changes (`apex report`) |
| `apex/ai.py` | GGUF reader, VRAM/KV planner, llama-bench sweeps |
| `apex/ue5.py`, `apex/procs.py` | UE5 config resolver, audit, suite, tuning, reversible apply; memory and process sampling |
| `apex/backends.py` | FFmpeg and Blender backend measurement, video/Blender lab workloads, launch profiles |
| `apex/director.py` | Workload optimiser (process rules to goal profiles) |
| `apex/cpubench.py`, `apex/storage.py` | Verified CPU kernels and sustained test; verified uncached storage benchmark and placement |
| `apex/winopt.py` | Windows audit and reversible per-user registry writes |
| `apex/cmds/` | The 3.0 command groups |
| `apex/sim.py` | Simulated GPU, CPU and platform budget, used by tests and `--simulate` (invented constants) |
| `examples/` | Lab suites for the LOQ and the desktop, research and profile-compare plans |

## Tests

```bash
pip install -e .[test]
```

```bash
pytest
```

The tests run against the simulator, so no GPU is needed. With `ptxas` on PATH they also assemble the CUDA kernels
for sm_52, sm_89 and sm_120 (Blackwell). OpenCL tests run when an OpenCL runtime is present (pocl works).
