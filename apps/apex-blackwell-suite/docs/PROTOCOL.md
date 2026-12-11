# Benchmark protocol: LOQ and desktop

The goal is numbers you can trust: the same work and settings on both machines, repeated, interleaved, with the
conditions recorded. `apex lab` does the repeating, interleaving and recording; this page covers the parts only you
can control.

## 0. Once per machine

1. Install Python 3.11+ and APEX (README → Install). On the desktop, NVML and CUDA parts are skipped
   automatically; OpenCL, RAM, 7-Zip, Blender (HIP), llama.cpp (Vulkan or ROCm build), PresentMon and timed commands
   all run.
2. Install the tools you want to compare: Blender Benchmark CLI, llama.cpp `llama-bench`, 7-Zip, PresentMon 2.x,
   3DMark. **Use the same versions on both machines.** Put the same model file (for example `llama-2-7b.Q4_0.gguf`,
   the scoreboard model) on both.
3. Optional: HWiNFO64 with *Settings → Shared Memory Support* on. It gives CPU package power, CPU Tctl and GPU hotspot
   on both machines.
4. Copy `examples/lab-suite.json` (LOQ) or `examples/lab-suite-desktop.json` (desktop). Edit the paths and delete
   what you don't have. **Change paths only.** Any other change makes `lab compare` report "settings differ".

## 1. Conditions (every session)

| | LOQ | Desktop |
|---|---|---|
| Power | 245 W adapter connected, battery above 50% | — |
| Mode | Lenovo **Performance** mode (Fn+Q, red LED). Don't switch during a run. | Default BIOS settings, or whatever you normally run. Record it. |
| Display path | dGPU-direct for games (Lenovo GPU mode, or exclusive full-screen so Advanced Optimus switches) | — |
| Placement | Flat desk, rear vents clear, same spot each time, lid open | Side panel as usual |
| Background | Close browsers, launchers' overlays, RGB tools, Afterburner, Vantage panels | Same |
| Temperature | Note the room temperature. Start cold (idle 5 min). | Same |
| Driver | Record the version (APEX records it in the bundle). Don't update between runs you want to compare. | Same |
| APEX state | `python -m apex restore` before a stock baseline | — |

## 2. Stock baselines

```bash
python -m apex discover
```

```bash
python -m apex membench --mts 5600 --modules 1
```

(Use `--modules 2` if the collector reports two modules. On the desktop use `--mts 3200 --modules 2`.)

```bash
python -m apex lab run --suite my-suite.json --label loq-stock --repeats 3
```

```bash
python -m apex lab run --suite my-suite.json --label desktop --repeats 3
```

Each run writes `apex-results/lab-<label>-<time>/bundle.json` and `bundle.md`. The order is round-robin
(A B C, A B C, A B C), so heat soak and background drift spread over every workload instead of hurting the last one.
A coefficient of variation (CV) above ~3% means the conditions moved: find out why before trusting the run.

## 3. Compare

```bash
python -m apex lab compare apex-results/lab-desktop-<time> apex-results/lab-loq-stock-<time> --out compare
```

The first bundle is the baseline. Every cell gives the mean, SD, CV and % against the baseline, plus one of three
notes:
- **within noise**: the difference is smaller than twice the combined SD. Not a result.
- **settings differ: not like for like**: different settings or backend (OptiX vs HIP, CUDA vs Vulkan). A platform
  comparison, not a code-path comparison. Correct, but say so when you quote it.
- **reference rows**: sourced numbers from other machines, each labelled median / single / vendor / theoretical.

### The desktop-replacement report

```bash
python -m apex report --desktop apex-results/lab-desktop-<time> --stock baseline:loq-stock --optimised apex-results/lab-loq-<profile>-<time>
```

Sorts every workload into the 16 areas (gaming, UE5, Blender, AI, CPU, GPU, video encode/decode, shaders, assets,
compression, storage, multitasking, memory bandwidth, rendering, responsiveness), compares only matching settings,
and names what limits the laptop in each area. Give `--optimised` once per profile bundle; each workload takes the
best comparable one. For it to compare everything:

- **Same Python version on both machines.** The built-in CPU kernels use the Python's zlib and liblzma; results from
  different versions are excluded, not compared.
- **Storage workloads on the drive you work from.** Keep `path` on the drive that holds the project and caches;
  the folder name may differ between machines, the test sizes may not.
- **Video with `"encoder": "auto"` / `"hwaccel": "auto"`.** Each machine then uses its own fastest hardware path
  (NVENC vs AMF), labelled "best backend each".
- **Three or more repeats.** With fewer, the report marks results as indicative.

## 4. Tuned runs (LOQ only)

1. `python -m apex optimize` finds the best stable GPU settings and a perf/W cap, and saves them.
2. `python -m apex profile compare stock gaming gaming_cool max efficiency --plan examples/plan-profiles-game.json`
   measures the CPU/GPU profiles on real workloads, interleaved, and restores stock afterwards.
3. `python -m apex profile apply <best> --keep`, then `python -m apex lab run --suite my-suite.json --label loq-<best>`.
4. `python -m apex restore` when done. A reboot also clears GPU settings, but **not** the power plan; `apex recover`
   (or the logon task) removes it.

## 5. Games and UE5 with PresentMon

- **Native first.** Run with DLSS/FSR off and frame generation off. That is the number to compare across machines.
- **Upscaled.** A second workload entry with its own `name` (for example `cyberpunk_1080p_ultra_dlssq`). Compare
  DLSS Quality against FSR Quality only with a note: same internal resolution, different image quality.
- **Frame generation.** Set `"frame_generation": "2x"`, `"3x"` or `"4x"` to match the game setting. APEX reports
  presented and displayed fps, and derives native fps from the factor, labelled as derived (PresentMon has no DLSS
  frame-type value). AMD FSR-FG and AFMF frames are labelled by PresentMon itself.
- **Latency.** With Reflex on, `MsPCLatency` is reported; compare latency only between runs with the same Reflex
  setting.
- **UE5.** Measure a packaged Development build, not the editor. Add an auto-playing Level Sequence (camera
  fly-through through the densest blocks) to the benchmark map, launch with `-benchmark` (fixed time step, so every
  run renders the same frames), fixed resolution, `-fullscreen`.
- **UE5 compile and cook times.** Empty the local Derived Data Cache before each `ue5_shader_compile` run, otherwise
  it measures a cache hit. Keep the same engine version and project revision on both machines.

## 6. What not to do

- Don't compare a laptop median from a review site with your own desktop result and call it definitive. Use your
  own runs on both machines.
- Don't compare an upscaled or frame-generated number with a native one.
- Don't change one thing and re-run only that one configuration later. Interleave (that is what `profile compare`
  and `research` do), or re-run the baseline in the same session.
- Don't trust a single run, and don't hide a failed one. Unstable profiles are listed in the report with the reason.
