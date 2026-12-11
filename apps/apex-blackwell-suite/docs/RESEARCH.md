# Project Blackwell Unlock: research findings and feasibility (Stages 1 and 3)

Target: Lenovo LOQ 15AHP11 (machine type 83TN), AMD Ryzen 7 250, GeForce RTX 5050 Laptop GPU, 8 GB GDDR7, 115 W.
Date of research: December 2026. Nothing below has been measured on your laptop yet. Every hardware claim
links to its source; everything that depends on your exact unit is marked **pending diagnostics**.

Classification used throughout (from the brief):

| Tag | Meaning |
|---|---|
| **CONFIRMED** | Confirmed and independently demonstrated |
| **SOURCE** | Supported by source code or vendor documentation, not yet tested on your hardware |
| **EXPERIMENTAL** | Plausible mechanism, needs a measured experiment |
| **THEORETICAL** | Possible in principle; no practical route found |
| **INCOMPATIBLE** | Technically incompatible with this hardware |

---

## 1. Verdict

| Target | Verdict |
|---|---|
| **A: maximum practical RTX 5050 performance** | Achievable with documented interfaces. The levers are core and memory clock offsets, V/F efficiency (clock caps), Lenovo's own power modes, the display path (dGPU/MUX), system RAM configuration and cooling. Expected gain in GPU-bound work: single-digit to low-double-digit percent, measured per workload by the suite. |
| **B: RTX 5060 Laptop class** | **In memory-bandwidth-bound work (local LLM token generation): yes, plausibly beyond it.** All three GPUs have the same 128-bit, 384 GB/s GDDR7 and 8 GB, so a memory overclock puts the 5050 ahead of a stock 5060/5070 in that workload. **In compute-bound work (games, Blender, UE5, 3DMark): no documented route closes the ~23% gap.** The 5060 has 30% more SMs on a different die. |
| **C: RTX 5070 Laptop class** | Only in the bandwidth-bound case above. For compute-bound work the gap is ~39% measured / ~59% theoretical, and the only real path is different silicon: a replacement system board with the 5070 soldered on (section 6, path P9). |

The rest of this document shows how those conclusions were reached and what the software does about them.

## 2. The silicon

| | RTX 5050 Laptop (yours) | RTX 5060 Laptop | RTX 5070 Laptop |
|---|---|---|---|
| Die | **GB207** | GB206 | GB206 |
| PCI device IDs | 0x2D98, 0x2DD8 | 0x2D19, 0x2D59 | 0x2D18, 0x2D58 |
| SMs / CUDA cores | 20 / 2560 | 26 / 3328 | 36 / 4608 |
| Memory | 8 GB GDDR7, 128-bit, 384 GB/s | same | same |
| LOQ 15AHP11 boost / TGP | 2662 MHz / 115 W | 2497 MHz / 115 W | 2347 MHz / 115 W |
| FP32 peak at that boost | 13.6 TFLOPS | 16.6 TFLOPS (+22%) | 21.6 TFLOPS (+59%) |
| Time Spy Graphics, Notebookcheck median | ~9784 | ~12052 (+23%) | ~13561 (+39%) |

Sources: device IDs from the supported-GPU table in [NVIDIA open-gpu-kernel-modules README](https://github.com/NVIDIA/open-gpu-kernel-modules/blob/main/README.md)
(the GB207 range is 0x2D80–0x2DFF, GB206 is 0x2D00–0x2D7F); boost and TGP for all three LOQ 15AHP11 GPUs from
[Lenovo PSREF](https://psref.lenovo.com/syspool/Sys/PDF/LOQ/LOQ_15AHP11/LOQ_15AHP11_Spec.pdf); core counts from
[NVIDIA's laptop comparison](https://www.nvidia.com/en-us/geforce/laptops/compare/); GB207 details (20 SMs, all enabled
on RTX 5050 parts, 32 MB L2, 149 mm²) from [TechPowerUp](https://www.techpowerup.com/review/gigabyte-geforce-rtx-5050-gaming-oc/);
3DMark medians from Notebookcheck ([5050](https://www.notebookcheck.net/Nvidia-GeForce-RTX-5050-Laptop-Benchmarks-and-Specs.934804.0.html),
[5060](https://www.notebookcheck.com/Nvidia-GeForce-RTX-5060-Laptop-Grafikkarte-Benchmarks-und-Spezifikationen.940150.0.html),
[5070](https://www.notebookcheck.net/NVIDIA-GeForce-RTX-5070-Laptop-Benchmarks-and-Specs.934942.0.html)); TweakTown reports
the 5050 Laptop about [18% slower than the 5060 Laptop](https://www.tweaktown.com/news/105998/nvidia-launches-geforce-rtx-5050-laptop-gpu-18-slower-than-rtx-5060/index.html).

What that means:

* **The 5060/5070 Laptop are not "unlocked 5050s".** They are a different, larger die. The extra SMs do not
  exist on GB207. RTX 5050 Laptop parts already ship with all 20 of GB207's SMs enabled, so there is nothing
  fused off to recover. Your exact device ID and core count are checked by `lbes discover`. (A
  [rumoured desktop 5050 variant on GB206](https://wccftech.com/nvidia-geforce-rtx-5050-9-gb-specs-leak-gb206-gpu-2560-cores-gddr7-130w/)
  would still have its spare SMs disabled by one-time-programmable fuses that signed firmware reads at boot.
  The discovery report flags it if your device ID is in the GB206 range.)
* **Memory is the one area of parity.** Same bus width, same GDDR7 data rate, same capacity. Workloads limited
  by memory bandwidth (LLM token generation, some compute kernels) run at roughly the same speed on all three.
  The 5050 can move ahead with a memory overclock.
* **At an equal 115 W, the 5060/5070 also win on efficiency.** A wider GPU runs at lower clocks and voltage for
  the same work, which is why the 5070's measured lead (+39%) is smaller than its theoretical one (+59%): it is
  power-limited. The 5050 can't buy that efficiency back. Its own route is better V/F operating points (section 6, P4).

## 3. VBIOS and firmware

| Approach | Tag | Why |
|---|---|---|
| Cross-flash a 5060/5070 Laptop VBIOS | **INCOMPATIBLE** | Different die (GB206 vs GB207) and device ID. The VBIOS initialises that die's memory controllers, clocks and floorsweeping configuration. A GB206 image can't drive a GB207, and NVIDIA's flash tool and the GPU's secure boot reject images whose signature or board/device binding doesn't match. Best case it is rejected. Worst case the GPU won't initialise and needs an external SPI programmer to recover. |
| Edit the VBIOS power tables (custom VBIOS) | **THEORETICAL / blocked** | NVIDIA GPU firmware has been cryptographically signed since Pascal. The boot ROM and FWSEC verify it, and no public signing bypass exists for Blackwell. A modified image won't run. |
| Official Lenovo VBIOS/BIOS updates | **CONFIRMED (vendor path)** | The only legitimate firmware changes. Track Lenovo's support page for 83TN. The discovery report records your current BIOS/EC/VBIOS versions so a change can be checked against the baseline. |
| Modify GSP-RM firmware | **INCOMPATIBLE** | Signed and verified in hardware. The GSP owns power management on Blackwell, which is why driver-level hacks now patch the kernel driver instead (see Nvpwrcontrol). |
| Modify the Lenovo Embedded Controller firmware | **Excluded** | No public tooling, no recovery path, real chance of an unbootable laptop. Violates "never automatically modify firmware" and "no irreversible changes". |

`lbes discover` reads the VBIOS version string, PCI subsystem ID and revision (NVML and public NVAPI) without
touching the flash chip. Reading a full VBIOS image needs nvflash. That is a reasonable future step for archiving
your stock image (read-only `nvflash --save`), but it isn't needed for anything the suite does.

## 4. Driver and power-management interfaces

What exists, and what the suite uses:

| Interface | What it can do | Suite use | Tag |
|---|---|---|---|
| **NVML** (`nvidia-ml-py`, official) | Telemetry; `nvmlDeviceSetClockOffsets` (core/memory offset on the V/F curve); locked clock ranges; power limit **within the constraints the driver reports** | Telemetry + all control | **SOURCE** |
| **NVAPI, public entry points** ([NVIDIA/nvapi](https://github.com/NVIDIA/nvapi), R620) | VBIOS string, PCI IDs incl. revision, core count, architecture, GSP firmware version, P-state 2.0 table (driver offset ranges, base voltages), thermal sensors | Read-only discovery | **SOURCE** |
| NVAPI private entry points (`ClkVfPoints*`, `ClkPropTopRels*`, `SetPstates20`) | What MSI Afterburner uses for V/F curve editing | **Not used** (undocumented structs for Blackwell). The IDs found in the Nvpwrcontrol notes are listed in the code comments for reference only. | **EXPERIMENTAL** |
| NVIDIA Dynamic Boost (NVPCF, `ACPI\NVDA0820`) | Shifts power between CPU and GPU based on load. NVIDIA quotes laptop graphics power including Dynamic Boost, so the LOQ's 115 W probably includes it (Lenovo calls it PPAB). The collector's PPAB getter confirms this. | Detected by the collector | **SOURCE** |
| **Lenovo firmware WMI** (`root\WMI`, `LENOVO_*`) | cTGP, PPAB (Dynamic Boost), GPU temperature limit, CPU PL1/PL2, fan tables, power mode, MUX/iGPU mode. Mapped from [Lenovo Legion Toolkit](https://github.com/BartoszCichecki/lenovolegiontoolkit) source (`LENOVO_GPU_METHOD`, `LENOVO_OTHER_METHOD.GetFeatureValue/SetFeatureValue`, capability IDs such as `0x0202FF00` GPU configurable TGP and `0x0201FF00` GPU power boost) | **Getters only**, in the collector. Setters are never called. | **SOURCE** (Legion); LOQ coverage **pending diagnostics** |
| Kernel-mode access (BAR0 registers, fuses, PMU) | Raw hardware | **Not used**: needs a kernel driver, and an unsigned one is ruled out | Excluded |

Hotspot temperature: NVIDIA removed the hotspot sensor from its public APIs on RTX 50
([TweakTown](https://www.tweaktown.com/news/112640/geforce-rtx-50-series-hotspot-temperature-readings-wont-be-added-to-msi-afterburner/index.html?type=News)).
[HWMonitor 1.65](https://www.techpowerup.com/350755/hwmonitor-v1-65-brings-back-hotspot-reading-for-nvidia-rtx-50-series),
[GPU-Z 2.71](https://www.pcgameshardware.de/GPU-Z-Software-255577/News/GPU-Z-271-RTX-50-Hotspot-GDDR7-Temperaturen-1554852/)
and HWiNFO restore it by reverse-engineered means. The suite doesn't replicate that. It reads HWiNFO's
shared-memory interface instead (hotspot, memory junction, CPU package power), when HWiNFO is running with
shared memory enabled.

## 5. Power-limit engineering and the Nvpwrcontrol audit

Repositories inspected: [LevinAi-arch/nvpwrcontrol](https://github.com/LevinAi-arch/nvpwrcontrol), which is where
[LevinAi-arch/rtx-5070ti-laptop-160w-power-limit](https://github.com/LevinAi-arch/rtx-5070ti-laptop-160w-power-limit)
redirects. Both URLs are the same repository. The full history was read, including the v1.x source (PR #15) and the
v2.3.0 commit. Nothing was executed. The current README warns that `nvpwrcontrol.site` is **not** the official
site; the project's own site is on `workers.dev`.

**How v1.x works (source read):**

* It ships `Nvpwr.sys`, a kernel driver signed with a self-made "Nvpwr Local Test Cert". The installer adds
  that certificate to the machine's **Trusted Root** and **TrustedPublisher** stores and runs
  `bcdedit /set testsigning on`. That requires **Secure Boot to be disabled**.
* The driver accepts only one exact `nvlddmkm.sys` build (616.92, checked by PE timestamp and size). It then
  writes to hard-coded offsets inside NVIDIA's kernel driver (for example `RVA_GPU_GLOBAL 0x013B2E18`; it
  writes the cTGP base at `+0x3D14`, the delta at `+0x3D18` and an upper bound at `+0x3D24`) and calls internal
  NVIDIA functions by address.
* The device object is created without a security descriptor, so any local process could talk to it.
* The RTX 5050/5060/5070 120–140 W profiles are labelled **EXPERIMENTAL** in its own code and are only offered
  when the live OEM ceiling reads exactly 115 W. Only the 5070 Ti 145/150/160 W profiles are marked verified,
  by the author, on other laptops.
* v2.3.0+ claims a user-mode method with no unsigned driver
  ([windowsforum](https://windowsforum.com/news/nvpwrcontrol-2-3-0-beta-removes-unsigned-driver-for-rtx-50-laptop-gpu-power-tuning.447202/)),
  but that code and the paid "Pro" build are **closed source**. They can't be audited.
* Independent evidence: news coverage ([KitGuru](https://www.kitguru.net/components/graphic-cards/joao-silva/nvpwrcontrol-modding-tool-lets-users-raise-laptop-gpu-power-limits/))
  repeats user benchmark claims from Reddit. No controlled, reproducible measurement on an LOQ 15AHP11 was found.

**Verdict: excluded.** v1.x breaks four of your rules: it is an unknown kernel driver, it needs test-signing,
Secure Boot off and a self-signed root certificate, and it patches another vendor's kernel memory. A wrong offset
there means a blue screen at best and silent misbehaviour at worst. v2.3+ is unauditable. **Tag: SOURCE (v1.x
mechanism is real code), excluded by your safety requirements.** If you have ever installed it, `lbes discover`
flags leftover services, driver files and certificates, and the README explains how to remove them.

**Would more power even help on this laptop? (EXPERIMENTAL, answerable with the suite.)** Extra power only helps
when the GPU is *power-limited below its maximum voltage*. If at 115 W the GPU already sits at the top of its V/F
curve (NVML shows no power-cap flag), more watts change nothing. The research report's *Limiter* column answers
this for every workload. Even where the GPU is power-limited:

* The 245 W adapter feeds the CPU, the GPU, the panel, the fans and battery charging at once. Lenovo sizes the platform budget for 115 W of GPU.
* The cooling system shares heat pipes between CPU and GPU and is designed for the same 115 W across the
  5050/5060/5070 SKUs. That part is encouraging: the same heatsink is rated for a 5070 at 115 W. But it doesn't
  mean it has headroom above 115 W.
* VRM components on a 5050 board may be fewer or smaller than on a 5070 board. Unknown without the hardware
  maintenance manual (HMM) and board photos.
* Power scales with f·V². At the top of the curve, +20% power buys perhaps +3–6% clock (estimate). On that
  estimate, a GB207 at 140 W would still be ~15–20% short of a 5060 at 115 W in compute-bound work.

The safe way to find out whether the platform allows more GPU power is Lenovo's own interface. See P3.

## 6. Engineering paths, ranked (Stage 3)

Ranking = expected real-world gain × feasibility ÷ risk. Gains are estimates until the suite measures them on
your machine.

| # | Path | Tag | Expected gain | Risk | Status in the suite |
|---|---|---|---|---|---|
| P1 | **Operating conditions**: Lenovo Performance mode (Fn+Q) on AC, dGPU-only/MUX mode for games, current NVIDIA driver, nothing else loading the GPU | CONFIRMED (generally) | Estimate 0–15% in games, mostly from the display path and CPU budget | None | `discover` checks the display path. Benchmark protocol in README. |
| P2 | **Memory overclock** (NVML memory offset) | SOURCE | +5–12% bandwidth. Directly raises LLM tokens/s **beyond a stock 5060/5070**. Small gains in games. | Low: GDDR7 retries errors, so instability first shows up as *falling* bandwidth, which the optimiser detects. Reboot clears it. | `optimize`, `research`, `apply` |
| P3 | **Lenovo cTGP / PPAB through firmware WMI** | SOURCE (Legion), **pending diagnostics** on LOQ | 0–10% if the firmware reports a maximum above the current value. Zero if 115 W is already the ceiling (likely). | Low, if done through Lenovo's own documented methods within the firmware's reported Min/Max | Getters in collector. A setter will be proposed for your approval only if your firmware reports headroom. |
| P4 | **V/F efficiency**: clock caps (supported), or curve undervolt with MSI Afterburner (signed, widely used) | SOURCE / CONFIRMED (Afterburner) | Better sustained clocks when power- or thermal-limited, lower temperatures and noise; 0–5% performance | Low (lower voltage) | Caps in `optimize` (kept only if they measurably help). `bench` measures any Afterburner curve you apply. |
| P5 | **Core clock offset** (NVML) | SOURCE | +2–8% when power-limited (the offset lifts the whole curve, so the same watts buy more MHz); more in lightly loaded scenes | Low/medium: errors and driver resets are detected, then the optimiser backs off and restores stock | `optimize`, `research`, `apply` |
| P6 | **System RAM to dual channel** (if the collector finds one SODIMM) | CONFIRMED ([Notebookcheck on a single-channel LOQ](https://www.notebookcheck.net/Lenovo-LOQ-Essential-15IRX11-review-RTX-gaming-on-single-channel-RAM.1372071.0.html)) | Can be large in CPU-bound games and 1% lows; none in pure GPU work | None (reversible hardware add) | Detected by the collector |
| P7 | **Shift the shared thermal and power budget from CPU to GPU** (cap CPU boost in GPU-bound work, e.g. Windows "maximum processor state", or Lenovo CPU PL settings if exposed) | EXPERIMENTAL | Possibly a few % in GPU-bound work via lower heat-pipe temperature and Dynamic Boost; loss in CPU-bound games | Low (Windows setting, reversible) | Planned: measured with `research` once your telemetry shows thermal or Dynamic Boost interaction |
| P8 | **Cooling**: raised rear, cooling pad, dust cleaning; repaste only if the hotspot-to-edge delta is large | CONFIRMED (generally) | Only if the limiter is thermal | Low; repaste may affect warranty | Limiter and hotspot telemetry tell you whether it matters |
| P9 | **Replace the system board with the RTX 5060/5070 version (FRU swap)** | THEORETICAL, needs the 15AHP11 HMM and FRU list | The only route to real 5060/5070 silicon (+23% / +39% Time Spy) | Cost, availability, warranty; board/heatsink/BIOS compatibility must be verified from Lenovo FRU data | Not software. Laptop GPUs are soldered to the system board, so each GPU option is a different system board part. Verify part numbers and heatsink compatibility in the HMM. |
| P10 | DLSS 4 Super Resolution / Multi Frame Generation, Reflex | CONFIRMED | Large *effective* fps gains in supported games | None | Not a hardware change. Benchmarks must compare like for like (frame generation frames are not rendered frames). |
| ✗ | SM unlock / fuse changes | INCOMPATIBLE | n/a | n/a | GB207 has no extra SMs |
| ✗ | Cross-flash 5060/5070 VBIOS; custom VBIOS | INCOMPATIBLE / blocked | n/a | Bricking | Not attempted |
| ✗ | BGA swap of a GB206 onto this board | THEORETICAL | n/a | Extreme. Would also need straps, VBIOS, power stages and memory configuration matched to the die. | Not attempted |
| ✗ | Nvpwrcontrol v1 / v2.3+ / Pro | Excluded | Unknown on LOQ | See section 5 | Not used; remnants detected |
| ✗ | Custom kernel driver, GSP/EC modification | Excluded | n/a | Security and bricking | Not used |

**Most promising route to "5060/5070 class":** local LLM inference. At stock all three GPUs share 384 GB/s, and
token generation for a model that fits in 8 GB (for example 7–8B parameters at Q4) is bandwidth-bound. P2 (memory
OC) plus P1 (no other GPU load, dGPU mode) is expected to put a stock-clocked 5070 Laptop *behind* this 5050 in
tokens/s, while the 5070 stays ~1.4–1.6× ahead in prompt processing (compute-bound). The
`examples/plan-ai-and-render.json` plan measures exactly this.

## 7. Benchmark plan and comparison table

Baseline first, always: `lbes discover`, then `lbes research` with stock included (it is added automatically), then
modifications. The research report fills a table of this shape. Nothing in the 5050 columns is filled in until
it is measured on your laptop.

| Benchmark | Stock 5050 (yours) | Best stable 5050 (yours) | RTX 5060 Laptop ref | RTX 5070 Laptop ref | Gain | Power | Max temp | Stable |
|---|---|---|---|---|---|---|---|---|
| 3DMark Time Spy Graphics | pending | pending | 12052 (NBC median) | 13561 (NBC median) | | | | |
| 3DMark Steel Nomad | pending | pending | look up on the day | look up on the day | | | | |
| Blender Benchmark (OptiX, samples/min, 3 scenes) | pending | pending | [opendata.blender.org](https://opendata.blender.org/) median for the same Blender version | same | | | | |
| llama.cpp tg128, 8B Q4_K_M (tokens/s) | pending | pending | run the same model and build, or use published llama-bench results with matching settings | same | | | | |
| llama.cpp pp512 (tokens/s) | pending | pending | as above | as above | | | | |
| Built-in FP32 FMA (TFLOPS) | pending | pending | 16.6 theoretical | 21.6 theoretical | | | | |
| Built-in VRAM read (GB/s) | pending | pending | 384 theoretical | 384 theoretical | | | | |
| Game (PresentMon avg / 1% low) | pending | pending | review data at the same settings | same | | | | |

Caveats on references: Notebookcheck medians come from many laptops with different CPUs, RAM, cooling and
drivers. When a reference comes from a laptop with a different CPU, compare only GPU sub-scores (Time Spy
*Graphics*, not overall). For UE5: there is no standard UE5 benchmark binary. Use a shipped UE5 game's built-in
benchmark through the PresentMon workload, or a packaged UE5 sample project run with `-benchmark`, using the
`command` workload.

## 8. Lenovo-specific notes

* PSREF lists the 245 W slim-tip adapter for all GPU options, 115 W for all three GPUs, Advanced Optimus and
  G-SYNC on both panel options, and two DDR5-5600 SODIMM slots (dual channel, up to 32 GB).
* No hardware maintenance manual for the 15AHP11 was found at the time of research. The 15AHP10 HMM is the
  closest reference. Whether the 5050 and 5070 boards of the 15AHP11 share a heatsink FRU is **unknown**. Check the HMM when Lenovo publishes it.
* Lenovo Legion Toolkit (archived July 2025) contains no LOQ-specific handling. Settings from Legion laptops must
  not be assumed to apply. That is why the collector reads the capability tables your firmware itself publishes
  (`LENOVO_CAPABILITY_DATA_00/01`) before anything else is proposed.
* Lenovo Vantage and other tuning tools write the same firmware and driver settings. Close Afterburner and avoid
  changing Vantage modes while the research runner is active, or results get mixed.

## 9. What the software does about all this

* `lbes discover`: Component 1 plus the Stage 2 collector. Read-only.
* `lbes monitor`: live telemetry, with HWiNFO hotspot and CPU package power when available.
* `lbes apply / restore`: Component 2. Only verified NVML settings, inside the driver's range *and* the
  suite's tighter caps. Stock snapshot, crash marker, readback check, restore on Ctrl+C, console close or error.
* `lbes research`: Component 3. Repeated, order-rotated runs; stock always included; telemetry CSV for every
  run; Windows driver-reset events recorded; unstable profiles dropped; Markdown and JSON report.
* `lbes optimize`: Component 4. Baseline noise, memory ladder (stops on errors or bandwidth regression), core
  ladder with verified stress at every step, clock caps only when power/thermal-limited, long final validation
  with step-back.

The suite deliberately has **no voltage control, no power-limit override beyond the driver's reported range, no
firmware writes and no kernel driver.**
