# Project APEX Blackwell: research findings and feasibility

Target: Lenovo LOQ 15AHP11 (machine type 83TN), AMD Ryzen 7 250, GeForce RTX 5050 Laptop GPU, 8 GB GDDR7, 115 W.
Comparison machine: your desktop, Ryzen 5 5600 + Radeon RX 6700 XT 12 GB, 32 GB DDR4-3200.
Research dates: December 2026. **Nothing below has been measured on your laptop or your desktop yet.** Every
number has a source, and every source is labelled with what kind of number it is. Where a conclusion depends on
your exact unit it says **pending diagnostics**. The Stage 1 code audit is in [AUDIT.md](AUDIT.md). How to
benchmark both machines so the results can be compared is in [PROTOCOL.md](PROTOCOL.md).

Classification used throughout (from the brief):

| Tag | Meaning |
|---|---|
| **CONFIRMED** | Confirmed and independently demonstrated |
| **SOURCE** | Supported by source code or vendor documentation, not yet tested on your hardware |
| **EXPERIMENTAL** | Plausible mechanism, needs a measured experiment |
| **THEORETICAL** | Possible in principle; no practical route found |
| **INCOMPATIBLE** | Technically incompatible with this hardware |

How to read the reference numbers: **median** = many laptops pooled across power limits (TGPs); **single** = one
reviewed device; **vendor** = the manufacturer's own claim; **snippet** = only seen in a search-result summary
because the page refused automated fetching (treat as unverified). Other machines have other CPUs, RAM, cooling
and drivers. Treat these numbers as a guide to direction, never as definitive. Your own `apex lab` runs replace them.

---

## 1. Verdict

| Target | Verdict |
|---|---|
| **A: beat the desktop** | **Split, by workload.** The laptop should win clearly in Blender (OptiX, about 2×), ray tracing (roughly level to ahead), CPU work (+17–26% in Cinebench), AV1 video encoding (the 6700 XT has none) and DLSS-supported games. The desktop should win native rasterisation (+14–28%), anything that needs more than 8 GB of VRAM or 16 GB of RAM, and, if your RAM really is a single module, memory-bound CPU work. No software setting closes the native raster gap. Section 2 has the table. |
| **B: RTX 5060 Laptop class** | **In memory-bandwidth-bound work (local LLM token generation): plausibly yes.** All three laptop GPUs have the same 128-bit, 384 GB/s GDDR7, so a memory overclock can put the 5050 ahead of a stock 5060 there. **In compute-bound work: no.** The 5060 has 30% more SMs on a bigger die (GB206). At 115 W it measures +23–35% in Time Spy Graphics. Clock offsets are estimated at +3–8%. |
| **C: RTX 5070 Laptop class** | Only in the bandwidth-bound case above. In compute-bound work the measured gap is +38–52% (Time Spy Graphics) and +41% (Steel Nomad). The only real route is different silicon: a 5070 system board (path P9). |
| **D: maximum performance per watt** | **Achievable and built.** Near the top of the voltage-frequency curve, power rises much faster than clock. `apex optimize` sweeps clock caps and keeps the lowest-power cap that still gives ≥90% of peak. The `efficiency` profile adds a CPU cap. The size of the saving on your chip is pending measurement. |

## 2. Target A: the laptop against your desktop

| Workload | RTX 5050 Laptop | RX 6700 XT | Who leads | Can APEX change it? |
|---|---|---|---|---|
| 3DMark Time Spy Graphics (DX12 raster) | 8941 median of 10 laptops (range 7166–9828). A 115 W LOQ should sit near the top: est. 9500–9800 | 11473, one review (reference card, Ryzen 9 5900X) | **Desktop +17–28%** | No. Clock offsets are estimated at +3–8%. DLSS Super Resolution beats the gap in supported games, but that is upscaled, not native, and must be labelled so. |
| 3DMark Steel Nomad (heavy modern raster) | 2130 (UL median) | 2424 (UL median) | **Desktop +14%** | Narrows it at best. |
| 3DMark Port Royal (ray tracing) | 6106, vendor claim at 115 W | 5839, one factory-overclocked card | **Laptop +5%** (low confidence: a vendor claim against one review) | RT-heavy and path-traced games are where RDNA2 is weakest. Expect the laptop's lead to grow there; to be measured. |
| Blender Cycles | 2963, Blender 4.5 OptiX median (145 runs) | 1462, Blender 4.5, backend not stated (snippet) | **Laptop about 2×** | Already ahead. The memory and core offsets add a little more. |
| llama.cpp token generation (model fits in VRAM) | No published measurement found | 88.4 t/s, Llama 2 7B Q4_0, Vulkan, flash attention on | **Expected level**: both GPUs have 384 GB/s | A memory overclock can tip it to the laptop. Measure with the `llama` workload. |
| llama.cpp prompt processing | No published measurement found | 1305 t/s, same model | **Expected laptop** (tensor cores, CUDA kernels) | To be measured |
| LLMs larger than ~7 GB | Spills to system RAM | 12 GB holds 13–14B models at Q4 | **Desktop** | Not by software. MoE models with experts on the CPU are the exception: there the laptop's faster CPU and DDR5 count (if dual-channel). |
| CPU, Cinebench 2024 multi / single | 831 / 101 (in a LOQ 15AHP11, PL1 43 W / PL2 53 W) | 657 / 85 (Ryzen 5 5600, snippet) | **Laptop +26% / +19%** | The `ue5_dev` and `max` profiles keep full boost. |
| System RAM bandwidth (theoretical) | 44.8 GB/s single-channel DDR5-5600; 89.6 GB/s dual-channel | 51.2 GB/s dual-channel DDR4-3200 | **Desktop if the laptop has one module; laptop +75% with two** | A second SODIMM (P6). `apex membench` measures it. |
| RAM / VRAM capacity | 16 GB / 8 GB | 32 GB / 12 GB | **Desktop** | Upgrade to 2×16 GB (P6). VRAM is fixed. |
| Video encoding | NVENC with AV1 encode | VCN 3.0: AV1 decode only, no AV1 encode | **Laptop** (feature) | n/a |
| Native 1080p games | Cyberpunk 2077 Ultra ~68 fps (11 laptops, 55–77) | No current-version data found (2021 review: 79 fps on v1.0, not comparable) | **Unknown: measure both** | `apex lab` with the same game build and settings on both machines |

Sources (all in `apex/gpu_db.py` with their labels):
- 3DMark: Time Spy from Notebookcheck ([5050 L](https://www.notebookcheck.net/Nvidia-GeForce-RTX-5050-Laptop-Benchmarks-and-Specs.934804.0.html), [6700 XT review](https://www.notebookcheck.net/The-new-mid-range-The-AMD-Radeon-RX-6700-XT-Desktop-GPU-is-equipped-with-12-GB-of-VRAM.528182.0.html)); Steel Nomad from UL ([5050 L](https://benchmarks.ul.com/hardware/gpu/NVIDIA%20GeForce%20RTX%205050%20(notebook)+review), [6700 XT](https://benchmarks.ul.com/hardware/gpu/AMD+Radeon+RX+6700+XT+review)); Port Royal from [NVIDIA via Notebookcheck](https://www.notebookcheck.net/RTX-5050-laptop-GPU-goes-official-with-GDDR7-VRAM-and-33-3-wider-bus-than-RTX-4050.1043215.0.html) and [The FPS Review](https://www.thefpsreview.com/2021/06/22/asus-tuf-gaming-radeon-rx-6700-xt-oc-edition-review/4/).
- Blender: [itechlevel, citing Open Data](https://itechlevel.com/best-laptop-for-blender/) (opendata.blender.org refused automated fetching) and [cpugate](https://cpugate.com/gpu-specs/amd_radeon_rx_6700_xt) (snippet).
- llama.cpp: the [Vulkan scoreboard](https://github.com/ggml-org/llama.cpp/discussions/10879).
- CPU: Notebookcheck's [LOQ 15AHP11 review](https://www.notebookcheck.net/Eyesore-or-eye-catcher-Lenovo-LOQ-15-gaming-laptop-review.1338691.0.html) and [cpu-monkey](https://www.cpu-monkey.com/en/cpu-AMD_Ryzen_5_5600) (snippet).
- RX 6700 XT specs: [KitGuru](https://www.kitguru.net/components/graphic-cards/dominic-moass/amd-rx-6700-xt-review/) (40 CUs, 13.2 TFLOPS, 192-bit 16 Gbps = 384 GB/s, 96 MB Infinity Cache, 230 W).
- AV1: AMD's [creator support table](https://www.amd.com/en/products/graphics/radeon-for-creators/video-editing.html) and [VCN](https://en.wikipedia.org/wiki/Video_Core_Next) (AV1 encode arrives with VCN 4.0 / RDNA3).

**What this means for replacing the desktop.** For Blender, ray tracing, CPU-heavy work (compiles, cooks), video
and DLSS games, the laptop should already be the faster machine. For native-resolution rasterisation it will be
roughly 15–25% slower, and nothing in software changes that. For your UE5 open-world project the binding limits
are **memory capacity**: 8 GB VRAM against 12 GB, and 16 GB of RAM where Epic recommends 32 GB ([Epic's hardware
specifications](https://dev.epicgames.com/documentation/en-us/unreal-engine/hardware-and-software-specifications-for-unreal-engine)
list 32 GB of RAM and 8 GB of VRAM as recommended). A 2×16 GB DDR5-5600 kit fixes the RAM side and the
single-channel problem together. That is the single highest-value change available.

## 3. The silicon: 5050 against 5060 and 5070 Laptop

| | RTX 5050 Laptop (yours) | RTX 5060 Laptop | RTX 5070 Laptop |
|---|---|---|---|
| Die | **GB207** | GB206 | GB206 |
| PCI device IDs | 0x2D98, 0x2DD8 | 0x2D19, 0x2D59 | 0x2D18, 0x2D58 |
| SMs / CUDA cores | 20 / 2560 | 26 / 3328 | 36 / 4608 |
| Memory | 8 GB GDDR7 24 Gbps, 128-bit, 384 GB/s | same | same (NVIDIA's figure) |
| LOQ 15AHP11 boost / TGP | 2662 MHz / 115 W | 2497 MHz / 115 W | 2347 MHz / 115 W |
| FP32 peak at that boost | 13.6 TFLOPS | 16.6 TFLOPS (+22%) | 21.6 TFLOPS (+59%) |
| Time Spy Graphics, Notebookcheck median | 8941 (range 7166–9828) | 12052; 12135 in a 115 W LOQ 15AHP10 | 13562 |
| Steel Nomad, UL median | 2130 | 2639 (+24%) | 3012 (+41%) |
| Blender 4.5 OptiX median | 2963 | 3494 (+18%) | 4014 (+35%) |
| Cyberpunk 2077 1080p Ultra, laptop average | ~68 fps | ~85 fps; 88.5 in a LOQ 15AHP11 at 105 W | ~100 fps |

Sources:
- Device IDs: NVIDIA's [open-gpu-kernel-modules README](https://github.com/NVIDIA/open-gpu-kernel-modules/blob/main/README.md).
- Boost and TGP: [Lenovo PSREF](https://psref.lenovo.com/syspool/Sys/PDF/LOQ/LOQ_15AHP11/LOQ_15AHP11_Spec.PDF).
- Core counts: [NVIDIA](https://www.nvidia.com/en-us/geforce/laptops/compare/). GDDR7 24 Gbps: [NVIDIA](https://www.nvidia.com/en-us/geforce/news/rtx-5050-desktop-gpu-and-laptops/).
- GB207 (20 SMs, all enabled on RTX 5050 parts; 32 MB L2): [TechPowerUp](https://www.techpowerup.com/review/gigabyte-geforce-rtx-5050-gaming-oc/).
- Benchmarks: Notebookcheck GPU pages ([5050](https://www.notebookcheck.net/Nvidia-GeForce-RTX-5050-Laptop-Benchmarks-and-Specs.934804.0.html), [5060](https://www.notebookcheck.net/Nvidia-GeForce-RTX-5060-Laptop-Benchmarks-and-Specs.934941.0.html), [5070](https://www.notebookcheck.net/NVIDIA-GeForce-RTX-5070-Laptop-Benchmarks-and-Specs.934942.0.html)) and UL.

> Correction to v0.1: it quoted 9784 as the 5050 Laptop Time Spy Graphics median. The page gives a median of 8941
> over 10 laptops; 9784 is near the top of the range. The gaps above are recomputed. Because the 5050 median pools
> low-power laptops, the honest range for a 115 W LOQ is the *top-of-range* figure: +23% to the 5060, +38% to the 5070.

What that means:

* **The 5060/5070 Laptop are not "unlocked 5050s".** They are a different, larger die. The extra SMs do not exist on
  GB207, and RTX 5050 parts already ship with all 20 of GB207's SMs enabled. There is nothing fused off to recover.
  `apex discover` checks your device ID and core count.
* **Memory is the one area of parity.** Same bus width, same GDDR7 data rate, same capacity. Bandwidth-bound work
  runs at about the same speed on all three, and the 5050 can move ahead with a memory overclock.
* **At an equal 115 W, the wider GPUs are also more efficient.** They run lower clocks and voltage for the same work.
  That is why the 5070's measured lead is smaller than its theoretical one: it is power-limited. The 5050's own
  route is better voltage-frequency operating points (P4) and more of the shared power budget (P7).

## 4. CPU, memory and the shared power budget

**Ryzen 7 250.** Zen 4, 8 cores / 16 threads, 3.3–5.1 GHz, 16 MB L3, 4 nm. Notebookcheck describes it as a rebadged
Ryzen 7 8840U ([Notebookcheck](https://www.notebookcheck.net/AMD-Ryzen-7-250-Processor-Benchmarks-and-Specs.945901.0.html);
AMD's page lists a 28 W default TDP but refused fetching: snippet). Lenovo runs it well above that in the LOQ:
PL1 43 W / PL2 53 W in both the 15AHP10 and 15AHP11 reviews. That is why it outscores the desktop's Ryzen 5 5600.
Games are also sensitive to cache and memory latency, and the 5600 has 32 MB of L3. So "CPU-bound game on laptop vs
desktop" is a measurement, not a conclusion.

**System RAM.** PSREF lists two DDR5-5600 SODIMM slots, dual-channel capable, up to 32 GB. Both LOQ 15 reviews found
16 GB as **one module** (15AHP11: "two SO-DIMM slots (one empty)"; 15AHP10: "unfortunately only single-channel").
If yours is the same, the laptop has *less* RAM bandwidth than the desktop (44.8 vs 51.2 GB/s theoretical). The
collector reports the module count, and `apex membench --mts 5600 --modules N` measures copy bandwidth and says
whether it behaves as single or dual channel. **Pending diagnostics.**

**The power budget (EXPERIMENTAL, built and ready to measure).**
* The 15AHP10 review states "115 watts (including Dynamic Boost)".
* The 15AHP11 review lists its RTX 5060 at **105 W**. The likeliest reading is a 105 W base plus 10 W of Dynamic
  Boost that the platform moves from CPU to GPU when the CPU is lightly loaded. The collector's Lenovo cTGP and PPAB
  getters will show your firmware's split. **Pending diagnostics.**
* In the same review, the whole system drew 167 W in Cyberpunk and 197 W at maximum load, on a 245 W adapter. At
  stock the adapter is not the limit; the firmware budget and the shared heat pipes are.

So in a GPU-bound game, every watt and degree the CPU doesn't use can go to the GPU. In a CPU-bound game the
opposite holds. That is the CPU/GPU Resource Manager's job:
* `apex advise` records your real workload and classifies it: GPU power-, thermal- or V/F-limited, CPU main-thread
  bound, VRAM-full, or shared-budget-limited.
* `apex model probe` measures the coupling directly: how many °C each CPU watt adds to the GPU, and whether the GPU
  is held below its own limit while the CPU is busy.
* `apex profile compare gaming gaming_cool` measures whether capping CPU boost helps *your* game.

## 5. VBIOS and firmware

| Approach | Tag | Why |
|---|---|---|
| Cross-flash a 5060/5070 Laptop VBIOS | **INCOMPATIBLE** | Different die (GB206 vs GB207) and device ID. The VBIOS initialises that die's memory controllers, clocks and floorsweeping configuration, so a GB206 image can't drive a GB207. NVIDIA's flash tool and the GPU's secure boot also reject images whose signature or board/device binding doesn't match. Best case it is rejected; worst case the GPU won't initialise and needs an external SPI programmer to recover. |
| Edit the VBIOS power tables (custom VBIOS) | **THEORETICAL / blocked** | NVIDIA GPU firmware has been cryptographically signed since Pascal. The boot ROM and FWSEC verify it, and no public signing bypass exists for Blackwell. A modified image won't run. |
| Official Lenovo VBIOS/BIOS updates | **CONFIRMED (vendor path)** | The only legitimate firmware changes. Watch Lenovo's support page for 83TN. The discovery report records your BIOS/EC/VBIOS versions, so a change can be checked against the baseline. |
| Modify GSP-RM firmware | **INCOMPATIBLE** | Signed and verified in hardware. |
| Modify the Lenovo Embedded Controller firmware | **Excluded** | No public tooling, no recovery path, real chance of an unbootable laptop. Violates "never automatically modify firmware" and "no irreversible changes". |

`apex discover` reads the VBIOS version, PCI subsystem ID and revision without touching the flash chip.

## 6. Driver and power-management interfaces

| Interface | What it can do | Suite use | Tag |
|---|---|---|---|
| **NVML** (`nvidia-ml-py`, official) | Telemetry; `nvmlDeviceSetClockOffsets` (core/memory offset on the V/F curve); locked clock ranges; power limit **within the constraints the driver reports** | Telemetry and all GPU control | **SOURCE** |
| **NVAPI, public entry points** ([NVIDIA/nvapi](https://github.com/NVIDIA/nvapi), R620) | VBIOS string, PCI IDs, core count, GSP firmware version, P-state 2.0 table (driver offset ranges, base voltages), thermal sensors | Read-only discovery | **SOURCE** |
| NVAPI private entry points (`ClkVfPoints*`, `SetPstates20`) | What MSI Afterburner uses to edit the V/F curve | **Not used** (undocumented structs for Blackwell) | **EXPERIMENTAL** |
| NVIDIA Dynamic Boost (NVPCF, `ACPI\NVDA0820`) | Shifts power between CPU and GPU by load. The LOQ's 115 W probably includes it (section 4). | Detected; exploited indirectly through CPU profiles | **SOURCE** |
| **Windows power plans** (`powercfg`: PERFBOOSTMODE, PROCTHROTTLEMAX/MIN, PERFEPP) | CPU Precision Boost mode, maximum/minimum processor state, energy-performance preference | **CPU control**: a copy of your active plan named "APEX …", journalled and reversible | **SOURCE** |
| **Windows performance counters** (PDH) | CPU utilisation per core, effective clock, GPU engine utilisation, dedicated VRAM, energy meters | Telemetry on both machines, including the AMD desktop | **SOURCE** |
| **Lenovo firmware WMI** (`root\WMI`, `LENOVO_*`) | cTGP, PPAB (Dynamic Boost), GPU temperature limit, CPU PL1/PL2, fan tables, power mode, GPU mode. Mapped from [Lenovo Legion Toolkit](https://github.com/BartoszCichecki/lenovolegiontoolkit) source | **Getters only**, in the collector. Setters are never called. | **SOURCE** (Legion); LOQ coverage **pending diagnostics** |
| Kernel-mode access (BAR0 registers, fuses, PMU) | Raw hardware | **Not used**: needs a kernel driver, and an unsigned one is ruled out | Excluded |

Hotspot temperature: NVIDIA removed the hotspot sensor from its public APIs on RTX 50
([TweakTown](https://www.tweaktown.com/news/112640/geforce-rtx-50-series-hotspot-temperature-readings-wont-be-added-to-msi-afterburner/index.html?type=News)).
HWiNFO restores it by reverse-engineered means, and APEX reads HWiNFO's shared memory when HWiNFO runs with shared
memory enabled (hotspot, memory junction, CPU package power, CPU Tctl).

## 7. Power-limit engineering and the Nvpwrcontrol audit

Repositories inspected (nothing executed): [LevinAi-arch/nvpwrcontrol](https://github.com/LevinAi-arch/nvpwrcontrol),
which is where [rtx-5070ti-laptop-160w-power-limit](https://github.com/LevinAi-arch/rtx-5070ti-laptop-160w-power-limit)
redirects. Its README warns that `nvpwrcontrol.site` is **not** the official site.

**How v1.x works (source read):**
* It ships `Nvpwr.sys`, a kernel driver signed with a self-made "Nvpwr Local Test Cert". The installer adds that
  certificate to **Trusted Root** and **TrustedPublisher** and runs `bcdedit /set testsigning on`, which requires
  **Secure Boot off**.
* It accepts one exact `nvlddmkm.sys` build (616.92), then writes to hard-coded offsets inside NVIDIA's kernel driver
  (cTGP base, delta, upper bound) and calls internal NVIDIA functions by address.
* The device object has no security descriptor, so any local process could talk to it.
* The RTX 5050/5060/5070 120–140 W profiles are labelled **EXPERIMENTAL** in its own code.
* v2.3.0+ claims a user-mode method, but that code and the paid "Pro" build are **closed source**.
* No controlled, reproducible measurement on an LOQ 15AHP11 was found.

**Verdict: excluded.** v1.x breaks four of your rules: an unknown kernel driver; test-signing with Secure Boot off;
a self-signed root certificate; and patching another vendor's kernel memory. v2.3+ is unauditable.
`apex discover` flags leftovers, and the README explains how to remove them.

**Would more power even help?** Only when the GPU is *power-limited below its maximum voltage*. The `limiter`
column of every APEX report answers that per workload. Even where it is power-limited:
* the 245 W adapter feeds everything at once;
* the heat pipes are shared and sized for 115 W across all three GPU options;
* the VRM on a 5050 board may be smaller than on a 5070 board (unknown without the hardware maintenance manual);
* at the top of the curve, power scales roughly with f·V², so +20% power buys perhaps +3–6% clock (estimate).

The sanctioned lever is Lenovo's own interface (P3). The free lever is moving the CPU's share to the GPU (P7).

## 8. Engineering paths, ranked

Ranking = expected real-world gain × feasibility ÷ risk. Gains are estimates until measured on your machine.

| # | Path | Tag | Expected gain | Risk | Status in APEX |
|---|---|---|---|---|---|
| P6 | **Second SODIMM: 2×16 GB DDR5-5600** (if the collector finds one module) | CONFIRMED ([Notebookcheck on a single-channel LOQ](https://www.notebookcheck.net/Lenovo-LOQ-Essential-15IRX11-review-RTX-gaming-on-single-channel-RAM.1372071.0.html)) | Large in CPU-bound games, 1% lows, UE5 editor and cooks; doubles RAM capacity for UE5 | None (reversible hardware add, user-serviceable slots per PSREF) | Detected by collector and `membench` |
| P1 | **Operating conditions**: Performance mode on AC, dGPU/direct display path for games, current driver, Resizable BAR on, nothing else on the GPU | CONFIRMED (generally) | 0–15% in games | None | `discover` checks the display path, ReBAR, HAGS, power plan, battery |
| P2 | **Memory overclock** (NVML memory offset) | SOURCE | +5–12% bandwidth: LLM tokens/s beyond a stock 5060/5070; small in games | Low: errors show first as *falling* bandwidth, which the optimiser detects | `optimize`, `research`, `apply` |
| P7 | **Shift the shared budget from CPU to GPU** in GPU-bound work (`gaming_cool`) | EXPERIMENTAL | A few % from Dynamic Boost and cooler heat pipes; a loss in CPU-bound games | Low (Windows power plan, journalled) | **Built**: `profile`, `advise`, `model probe` |
| P4 | **V/F efficiency**: clock caps, or an Afterburner curve undervolt | SOURCE / CONFIRMED | Better sustained clocks, lower temperature and noise, 0–5%; the perf/W lever for Target D | Low (lower voltage) | Caps in `optimize` perf/W sweep and `efficiency` profile |
| P5 | **Core clock offset** (NVML) | SOURCE | +2–8% when power-limited | Low/medium: errors and driver resets detected, the optimiser backs off | `optimize`, `research`, `apply` |
| P3 | **Lenovo cTGP / PPAB through firmware WMI** | SOURCE (Legion), **pending diagnostics** on LOQ | 0–10% if the firmware reports headroom; zero if 115 W is already the ceiling (likely) | Low, if done through Lenovo's methods within reported limits | Getters only. A setter would be proposed for your approval only if your firmware reports headroom. |
| P10 | DLSS 4 Super Resolution / Multi Frame Generation, Reflex | CONFIRMED (the [5050 Laptop supports MFG](https://www.nvidia.com/en-us/geforce/laptops/compare/)) | Large *effective* fps gains | None | Reported separately: native, upscaled, generated, displayed, latency |
| P8 | **Cooling**: raised rear, clean fans; repaste only if the hotspot-to-edge delta is large | CONFIRMED (generally) | Only if the limiter is thermal | Low; repaste may affect warranty | Limiter and hotspot telemetry show whether it matters |
| P9 | **5060/5070 system board (FRU swap)** | THEORETICAL, needs the 15AHP11 HMM and FRU list | The only route to real 5060/5070 silicon | Cost, availability, warranty; compatibility unverified | Not software |
| ✗ | SM unlock / fuse changes | INCOMPATIBLE | n/a | n/a | GB207 has no extra SMs |
| ✗ | Cross-flash or custom VBIOS | INCOMPATIBLE / blocked | n/a | Bricking | Not attempted |
| ✗ | Nvpwrcontrol v1 / v2.3+ / Pro | Excluded | Unknown on LOQ | Section 7 | Not used; leftovers detected |
| ✗ | Custom kernel driver, GSP/EC modification | Excluded | n/a | Security, bricking | Not used |
| ✗ | Turning off Memory Integrity (HVCI) or other Windows security for fps | Excluded | Small, game-specific | Lowers a security boundary | Reported only, never recommended |

## 9. Workload guidance

These are documented engine and tool settings, not hardware changes. Each one is a measured A/B with
`apex lab` or `apex profile compare`, never assumed.

**Unreal Engine 5 (large open-world New York).** Your limits on this laptop are VRAM (8 GB), system RAM (16 GB)
and, for compiles and cooks, CPU power.
* *VRAM.* `stat streaming` and `r.Streaming.PoolSize` keep the texture pool inside budget. Watch the dashboard's
  VRAM tile: `apex advise` flags ≥95% as paging over PCIe, which shows up as streaming hitches. The editor uses more
  VRAM than a packaged build, so measure performance in a packaged build (the fly-through in
  `examples/plan-profiles-game.json`).
* *Nanite and Virtual Shadow Maps* scale with resolution: render the viewport at a lower screen percentage and
  upscale with TSR or NVIDIA's DLSS plugin for UE5.
* *Lumen.* Its scalability levels trade the most GPU time; compare High against Epic in the fly-through.
* *World Partition* streaming distances set how much is resident at once: the first knob when VRAM is full.
* *Shader compilation, DDC fill and cooking* are CPU- and RAM-bound. Use the `ue5_dev` profile (full boost,
  performance EPP). Keep the Derived Data Cache on the NVMe SSD. Time them with the `timed` workloads in
  `examples/lab-suite.json` on both machines. With 16 GB of RAM, many parallel shader workers can page; the RAM
  upgrade (P6) matters most here.
* *Draw-call overhead* in dense city blocks is CPU main-thread work. Instancing and HLODs (and Nanite for static
  meshes) cut it. `apex advise` shows whether the main thread or the GPU is the limit.

**Blender.** Use OptiX, not CUDA, on RTX: it uses the RT cores and is what the 2963 median measures. When a scene
exceeds 8 GB of VRAM, Cycles falls back to system memory, slowly. Simplify's texture limit and instancing keep scenes
in VRAM. Persistent data speeds animation renders. Use the `render` profile (GPU does the work, CPU kept cool).

**Local AI (llama.cpp, CUDA build).**
* Pick model and quantisation to fit 8 GB *with* the KV cache: 7–8B at Q4_K_M/Q5_K_M with full offload (`-ngl 99`).
* Flash attention (`-fa`) plus a quantised KV cache (`--cache-type-k q8_0 --cache-type-v q8_0`) roughly halves cache
  memory, buying context length.
* For MoE models larger than VRAM, keep attention on the GPU and experts on the CPU (`--n-cpu-moe N` or `-ot`). Then
  system-RAM bandwidth decides speed, and dual-channel RAM roughly doubles it.
* Token generation is VRAM-bandwidth-bound, so the memory offset (P2) and the `ai` profile matter. Prompt processing
  is compute-bound, so the core offset and power do.
* Measure tg and pp separately. They respond to different settings.

**Gaming.**
* Keep four numbers apart: native, upscaled (DLSS SR), presented/displayed with frame generation, and latency.
  PresentMon's FrameType has no DLSS value, so APEX derives native fps from the declared frame-generation factor and
  labels it derived. The definitive native number is a run with frame generation off.
* Frame generation needs hardware-accelerated GPU scheduling on (the collector reports it).
* Use the dGPU-direct path (Lenovo GPU mode or Advanced Optimus in exclusive full-screen) for high frame rates.
* Use `gaming` for CPU-bound titles and `gaming_cool` for GPU-bound ones. `apex advise` tells you which a game is.

## 10. Comparison table to fill

`apex lab run` on both machines plus `apex lab compare` fills this. Until then the yours-columns stay empty on purpose.

| Benchmark | Desktop (yours) | LOQ stock (yours) | LOQ best stable (yours) | 5060 L ref | 5070 L ref | LOQ power | LOQ max temp | Stable |
|---|---|---|---|---|---|---|---|---|
| Time Spy Graphics | pending | pending | pending | 12135 (single, 115 W LOQ) | 13562 (median) | | | |
| Steel Nomad | pending | pending | pending | 2639 (UL median) | 3012 (UL median) | | | |
| Port Royal | pending | pending | pending | ~+18% vs 5050 (vendor, no absolute) | ~+33% vs 5050 (vendor) | | | |
| Blender 4.5 (OptiX / HIP) | pending | pending | pending | 3494 (median) | 4014 (median) | | | |
| llama.cpp tg128, Llama 2 7B Q4_0 | pending (ref 88.4, Vulkan) | pending | pending | none found | none found | | | |
| llama.cpp pp512 | pending (ref 1305) | pending | pending | none found | none found | | | |
| Cyberpunk 2077 1080p Ultra, native | pending | pending | pending | 88.5 (single, LOQ 15AHP11, 105 W) | ~100 (average) | | | |
| UE5 shader compile / cook (s) | pending | pending | pending | n/a | n/a | | | |
| RAM copy bandwidth (GB/s) | pending | pending | pending | n/a | n/a | | | |

## 11. Lenovo-specific notes

* PSREF lists the 245 W slim-tip adapter for every GPU option; 115 W for all three GPUs; Advanced Optimus and G-SYNC
  on both panels; two DDR5-5600 SODIMM slots.
* No hardware maintenance manual for the 15AHP11 was found. Whether the 5050 and 5070 boards share a heatsink FRU is
  **unknown**.
* Lenovo Legion Toolkit (archived July 2025) has no LOQ-specific handling. Legion settings are not assumed to apply,
  which is why the collector reads the capability tables your firmware publishes before anything is proposed.
* Lenovo Vantage, Afterburner and APEX write overlapping settings. Close the others during APEX runs.
