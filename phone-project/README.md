# Strata One

**An open smartphone platform, engineered on paper and in simulation.** A RISC-V phone that keeps
its AI model in ordinary flash and streams it through an engine built for that, instead of paying
for more DRAM. Every part of it has a design file, a model or a test in this directory, and most of
them can be re-run on an ordinary Linux PC.

> [!IMPORTANT]
> **No hardware exists.** No chip, board or phone has been made, and no supplier has quoted a
> price. "Verified" here means verified in simulation, in emulation or by design-rule checks. The
> thermal, battery, cost and frame-rate figures are model outputs. Nothing here is
> production-ready. Last verified 15 December 2026; see [Staying up to date](#staying-up-to-date).

[What it is](#what-it-is) · [Looks](#what-it-looks-like) · [At a glance](#at-a-glance) ·
[What runs today](#what-runs-today) · [Results](#results-rev-b) · [Game frame rates](#game-frame-rates-speculative) ·
[**Run it in software**](#run-it-in-software) · [Boot the phone's software](#boot-the-phones-software-in-an-emulator) ·
[Staying up to date](#staying-up-to-date) · [Repository map](#repository-map) · [Not done](#what-is-not-done) ·
[Questions](#questions)

## What it is

Phones that run language models locally hold the model's weights in DRAM, so a bigger model means
more DRAM, and DRAM is now among the most expensive parts of a phone: in this project's cost model,
8 GB of LPDDR5X costs US$80 at December 2026 prices, more than the display. Strata One keeps the
weights in flash instead and reads them in a fixed order, the same way every time, at the full
speed of eight flash channels:

```
 8 raw NAND dies          weights in SLC mode; user storage on the same dies
      │  8 channels, 19.2 GB/s
      ▼
 weight carousel          streams every weight page in a fixed order, at full speed
      ▼
 trit unpacker (rev B)    five ternary weights a byte, into sign and non-zero planes
      ▼
 Lamina engine            8 rows × 32 lanes of adders, no multipliers
      ▼
 FP16 scale stage         one exact rounding to FP32 per output
      ▼
 CPU                      picks the next token
```

- **Processor:** the open [XiangShan](https://github.com/OpenXiangShan/XiangShan) RISC-V cores, two
  Kunminghu V2 and six Nanhu V5, in a custom SoC called S1. IMPLEMENTABLE.
- **Memory:** the "Strata" tiers: an SRAM pool, LPDDR5X, compressed pages, and model weights in
  raw flash streamed by the carousel into the Lamina engine. It saves about US$88 a phone against
  holding the same model in DRAM. EXPERIMENTAL: whether the flash survives the reads is the one
  physical unknown (RESEARCH).
- **Rev B:** ternary weights (−1, 0, +1), five to a byte, decoded inside the stream. An
  8-billion-parameter model streams at 10.6 weight sweeps a second instead of 4.07. Modelled.
- **Built for sustained load:** the cooling, power and clock choices are sized for what the phone
  can hold indefinitely (2.9 W for the SoC at 43 °C skin, in a 25 °C room), not for a 30-second
  benchmark.

A weight sweep is one pass over all of a model's weights: one token without speculative decoding,
up to 3.87 tokens with 8 lanes (measured acceptance, less the draft model's cost, which is not
measured). The CPU and GPU are **not** faster than a 2026 flagship's, and this project does not
claim they are; see [what it is weakest at](#where-it-falls-short).

## What it looks like

![Layout drawing: front, back, inside and thickness stack](documentation/figures/strata-one-layout.svg)

A drawing to scale from the design dimensions (`make drawing`), and pictures of the mechanical
model (`make mech`): every part as a solid in its place, checked for interference.

![Pictures of the mechanical model](documentation/figures/strata-one-cad.png)

![Exploded view](documentation/figures/strata-one-cad-exploded.png)

These are not renders of a product. The model claims space for each part and has no industrial
design; the drawing and [`mechanical/README.md`](mechanical/README.md) list what is assumed.

## At a glance

| | Rev B choice | Confidence |
|---|---|---|
| Size, mass | 163 × 77 × 8.4 mm; 220.6 g in the CAD model (64.3 g from solid volumes, the rest estimated) | Model |
| Display | 6.7-inch LTPO AMOLED, 1260 × 2800, 1–120 Hz | IMPLEMENTABLE (commodity) |
| SoC "S1" | TSMC N4P, about 57 mm² (rev A: N6, 72 mm²) | IMPLEMENTABLE; area unverified |
| CPU | 2 × XiangShan Kunminghu V2 + 6 × Nanhu V5, RVA23 | IMPLEMENTABLE; clock on N4P unknown |
| GPU | Licensed Imagination class (DXT-48-1536 width) with the open Mesa `pvr` driver | IMPLEMENTABLE; **no Vulkan or OpenGL ES conformance claimed** |
| NPU "Lamina" | Bit-plane streaming engine, 8 rows × 32 lanes, no multipliers; ternary unpacker and FP16 scale stage | EXPERIMENTAL; RTL verified |
| Memory | 12 MB shared SRAM pool; 8 GB LPDDR5X (6 GB in the value configuration) | IMPLEMENTABLE |
| Flash | 8 × 512 Gb NAND dies on 8 SoC-driven channels: weights in SLC mode at 19.2 GB/s, user storage on the same dies | EXPERIMENTAL; read disturb RESEARCH |
| Secure boot | Hash-based signatures (RFC 8554) checked by a 4.7 KB mask ROM | VERIFIED in emulation |
| Board | 56 × 69 mm, 10-layer any-layer HDI, 539 parts, modules on connectors | Placed and rule-checked; routed by machine as a study |
| Battery, charging | 25 Wh silicon-carbon cell; 45 W USB-PD | IMPLEMENTABLE |
| Cooling | 114 × 53 mm vapour chamber and graphite | Model output |
| Cameras | 50 MP 1/1.3-inch main with optical stabilisation, 50 MP ultrawide, 12 MP front | IMPLEMENTABLE (commodity) |
| Radios | Discrete 5G modem, Wi-Fi 7, GNSS, NFC | IMPLEMENTABLE; nothing designed here |
| Software | Mainline Linux first; AOSP on RISC-V as a development target | Linux IMPLEMENTABLE; Android EXPERIMENTAL |

Confidence levels throughout: VERIFIED (demonstrated here or by reliable evidence), IMPLEMENTABLE,
EXPERIMENTAL, RESEARCH, SPECULATIVE.

## What runs today

All of this runs in software, and [Run it in software](#run-it-in-software) shows how to re-run it.

| Piece | Checked by | Result |
|---|---|---|
| Lamina NPU | RTL in Verilator and Icarus against a Python golden model, real SmolLM2 weights | 6 of 6 cases; 4 of 4 planted bugs caught |
| Weight carousel | RTL against a behavioural flash model, with aborted sweeps | 5 of 5 cases; 11 of 11 planted bugs |
| Ternary path (rev B) | Unpacker into Lamina on real Ternary Bonsai 8B weights | Bit-exact; 9 of 9 planted bugs |
| FP16 scale stage (rev B) | Exact golden model, real Bonsai scales | 16 of 16 outputs correctly rounded; 16 of 16 planted bugs |
| Start-up current ramp (rev B) | Cycle-exact in two simulators | 4 of 4 cases; 3 of 3 planted bugs |
| Page compressor | RTL against its golden model on 13 page types | Pass; 5 of 5 planted bugs. It loses to software lz4 (1.93× against 2.45×) and is kept as a negative result |
| Integrated prototype SoC | A PicoRV32 control core running firmware, emulated flash, carousel, Lamina and the ternary path, in two simulators at five array sizes, with three aborted sweeps | Pass; 15 of 15 planted bugs |
| XiangShan core | The generated core runs the same firmware with the weight path on its bus | 32 of 32 results equal the golden model in each of 4 sweeps; 2 aborted sweeps recover |
| FPGA fit | Yosys and nextpnr for a Lattice ECP5-85F | With the ternary path: 4 × 2 takes 55% of the logic cells at 32.1 MHz, and 8 × 2 (the product's row count) takes 76% at 26.6 MHz against a 25 MHz target. 8 × 2 without it: 51% of the LUTs, 28.85 MHz (run before the abort and the register in front of Lamina). Never loaded on a board |
| Boot ROM | RFC 8554 test vectors, host tests, QEMU | 22 of 22; seven tampered images refused |
| Linux boot | ROM → loader → OpenSBI 1.7 → Linux 6.17 in QEMU, 8 harts, APLIC and IMSIC interrupts | 8 of 8 checks |
| Linux driver | Linux 6.17 in QEMU driving the RTL itself through a co-simulation bridge | 43 of 43 checks, including recovery by abort; 17 of 17 planted faults |
| A whole ternary model (rev B) | Ternary Bonsai 1.7B, all 197 ternary matrices in the weight path's arithmetic (a Python model of it, not the RTL), against the float model and llama.cpp | Same 24 generated tokens as both; perplexity within 1% of float; 4.47 million outputs recomputed group by group, as the hardware does, all bit-exact |
| Flash management | Against a NAND simulator: power cuts, wear, 5 seeds, sanitizers | 12 of 12 tests; 8 of 8 planted faults |
| Device tree | Linux 6.17's binding schemas | 0 errors over the 61 nodes with a compatible (4 placeholder blocks have no schema yet); the five core-rail regulators match their design; 9 of 9 planted faults |
| Main board | KiCad 9: electrical and design rules, netlist parity, fault injection | 489 of 489 nets match; 6 of 6 injected faults found. The machine-routed copy makes 99.3% of its connections and joins every rail to its regulator |
| Mechanical model | CadQuery: solid intersection of every touching pair | 0 interferences in 486 pairs |

103 bugs and faults were planted on purpose across eleven of these tests, and every one made its
test fail. Planting them shows that a test can fail; it does not show that a test catches
everything.

## Results (rev B)

[`architecture/rev-b.md`](architecture/rev-b.md) is the current revision. Every figure comes from
a script in this directory; none is a hardware measurement.

| | Rev A | **Rev B** | Rev B value |
|---|---:|---:|---:|
| Cost per phone at 5 million units (range) | $467.35 (352–866) | **$472.02** (357–869) | **$389.96** (288–675) |
| Cost per phone at 10 thousand units | $698.22 | $722.58 | $616.77 |
| DRAM / flash | 8 GB / 512 GB | 8 GB / 512 GB | 6 GB / 256 GB |
| 8B language model streamed from flash (weight sweeps/s) | 4.07 (4-bit) | **10.6** (ternary) | 5.3 |
| 27B language model streamed from flash | 1.3 | **3.1** | 1.6 |
| One CPU core: sustained clock at the same power | 1 | 1.13–1.28 | as rev B |
| GPU: sustained throughput within the same 2.9 W | 1 | 1.42–1.63 | as rev B |
| Supply droop on a 5 A start (ngspice, the board's regulator modelled from its datasheet) | 20.3 mV | **6.4 mV** (11.5 mV at the worst tolerance corner) | the same |
| Battery: reading / video / 4K camera / gaming / AI generation (hours) | 19.0 / 24.9 / 8.2 / 4.5 / 7.7 | 20.6 / 26.3 / 9.2 / 4.5 / 8.4 | as rev B |

- **Sustained power:** the skin-temperature model holds the SoC at 2.92 W with a 43 °C skin limit
  in a 25 °C room, and at 0.37 W in a 35 °C room (`thermal/results/thermal.json`).
- **Cost:** two thirds of the large-scale total rests on estimates
  ([`manufacturing/cost-breakdown.md`](manufacturing/cost-breakdown.md)). Making one rev B SoC costs
  about US$25 (rev A's: US$21); creating it costs US$150–400 million. Rev B with rev A's memory costs
  more than rev A because N4P wafers cost more.
- **The value configuration** (6 GB of DRAM, four flash dies) costs US$82 less than rev B and still
  streams the 8B model faster than rev A did (5.3 sweeps a second against 4.07), because the model
  does not have to live in DRAM.
- **A whole model on the weight path's arithmetic:** Ternary Bonsai 1.7B runs end to end with all
  197 of its ternary matrices (1.72 billion weights) computed as the weight path computes them:
  8-bit activations, exact integer sums per group of 64, FP16 scales and one rounding to FP32
  (`make whole-model`, `verification/results/whole_model.json`). From "The main parts of a
  smartphone are" it generates the same 24 tokens as the float model and as llama.cpp ("the screen,
  the keyboard, the battery, the processor, and the camera. The screen is the main display, and").
  Perplexity is 23.18 against float's 23.05 on the Gettysburg Address and 72.76 against 73.39 on a
  paragraph of this project the model cannot have seen. The difference from float comes from the
  8-bit activations; the integer and scale arithmetic is exact. This is a Python model of the
  arithmetic, checked bit for bit against the scale stage's golden model; no RTL or driver ran a
  model this size.

## Game frame rates (SPECULATIVE)

> [!NOTE]
> No GPU exists, so no game has run. These numbers scale published results of the same-width GPU
> in the Pixel 10 Pro XL (Tensor G5) to this phone's lower clock and power budget. They are
> estimates with wide ranges, not benchmarks.

| Game | Setting | Rev B fps (low–middle–high) | Rev A fps |
|---|---|---:|---:|
| Wuthering Waves | Highest | 27–34–41 | 18–22–27 |
| Wuthering Waves | Medium | 44–56–60 | 29–37–47 |
| Genshin Impact | Highest | 21–26–33 | 14–17–22 |
| Genshin Impact | Medium | 34–44–57 | 22–29–38 |
| PUBG Mobile | Smooth, Extreme frame rate | at least 37–46–56 | at least 24–30–37 |
| Valorant Mobile | High | at least 37–46–56 | at least 24–30–37 |

The ranges are the 10th, 50th and 90th percentiles of 20,000 draws over the model's uncertain
inputs. The rev B GPU comes out at 0.83–0.98–1.13 TFLOPS, about 1.4–1.9 times a Snapdragon 865 in
3DMark Wild Life Extreme. Medium rows assume medium settings cost 0.5–0.7 times the GPU work of
highest, which is an assumption. The CPU is not modelled: its big core is Snapdragon 865 class
single-threaded, so the heaviest games may be CPU-limited below these figures. Genshin Impact is
reported to have dropped PowerVR GPUs from its supported list. Model: `make fps`
([`gpu/model/fps_model.py`](gpu/model/fps_model.py)); method and sources:
[`gpu/strategy.md`](gpu/strategy.md).

## Run it in software

Tested on Ubuntu 24.04.5 with 4 cores and 15 GB of memory. Other recent Linux distributions should
work with the same tools. macOS and Windows have not been tried; on Windows, WSL 2 with Ubuntu is the
likeliest route.

### 1. Install the tools (once)

The quick check needs these:

```bash
sudo apt-get update && sudo apt-get install -y --no-install-recommends git curl make build-essential python3-venv verilator iverilog ngspice gcc-riscv64-unknown-elf qemu-system-misc device-tree-compiler
```

The optional steps further down need more, listed with each. All of them at once:

```bash
sudo apt-get install -y --no-install-recommends yosys nextpnr-ecp5 gcc-riscv64-linux-gnu libc6-dev-riscv64-cross flex bison bc ninja-build pkg-config libglib2.0-dev libpixman-1-dev libfdt-dev openjdk-21-jdk-headless
```

KiCad 9, for the board steps, comes from the KiCad project's own package archive:

```bash
sudo add-apt-repository -y ppa:kicad/kicad-9.0-releases && sudo apt-get update && sudo apt-get install -y --no-install-recommends kicad kicad-symbols kicad-footprints
```

### 2. Get the code and the Python environment (once)

```bash
git clone --branch claude/wonderful-curie-fid5ba https://github.com/JustAdev742/codespace
```

```bash
cd codespace/phone-project
```

```bash
make venv
```

The project is on that branch until [pull request 8](https://github.com/JustAdev742/codespace/pull/8)
is merged; after that, leave `--branch` out. `make venv` creates `.venv/` with the newest versions of
the packages in [`requirements.txt`](requirements.txt), which took 13 seconds here; `make
venv-locked` installs instead the exact versions this release was verified with
([`requirements.lock`](requirements.lock)).

### 3. Run the quick check

```bash
make quick
```

This runs every check that needs no download, about 35 minutes on 4 cores: the chip blocks in
two simulators with their planted bugs, the integrated prototype SoC, the flash-management tests,
the boot ROM in QEMU, and the memory, thermal, power, droop, silicon, frame-rate, impedance and cost
models. The tests print `PASS` or `ALL PASS` and the models print their figures; each step rewrites
its file in `verification/results/` (or `power/results/`, `thermal/results/`,
`manufacturing/results/`), and `make` stops at the first failure. The last line says that every step
passed.

When it finishes, `git status` shows which result files were rewritten. The results are committed,
so `git diff` shows exactly what changed against the recorded run. In a fresh clone on the machine
above, the quick check took 34 minutes and changed nothing but the elapsed `seconds` fields of seven
files. Another machine or newer Python packages may move a model's last digits; a `FAIL` is never
expected.

### 4. Go further

`make help` lists every target. The ones beyond the quick check:

| What | Commands | Time on 4 cores | Downloads | Needs besides the quick check's tools |
|---|---|---|---|---|
| Boot Linux through the verified chain | `make fetch WHAT=linux`, `make linux` | under a minute | 45 MB | — |
| The Linux driver against the RTL | `make driver-deps`, `make driver` | 3 minutes once, then 1 minute | 289 MB | `gcc-riscv64-linux-gnu`, `flex`, `bison`, `bc`, `ninja-build`, glib and pixman headers |
| Device tree against Linux's binding schemas | `make dts-check` | about 1 minute | 150 MB, fetched by the target itself (the same file `make driver-deps` uses) | — |
| Gate counts | `make fetch WHAT=synth`, `make synth` | 7 minutes | 7 MB | `yosys` |
| FPGA place and route | `make fpga` (also `fpga-large`, `fpga-large-ternary`) | 25 minutes | — | `yosys`, `nextpnr-ecp5` |
| The XiangShan core running the firmware | `make xiangshan-rtl`, `make xiangshan-sim` ([below](#run-the-xiangshan-core)) | 9 minutes to generate, then 12 | 166 MB, plus mill's Scala libraries | A JDK (21 here), 10 GB of memory |
| Flash management, full | `make flash` | 7 minutes | — | — |
| Main board: generate and check | `make board` | about 1 minute | — | KiCad 9 |
| Main board: route | `make route` (then `make route-plot`) | 25 minutes | — | KiCad 9, a C compiler; for the plot, Node with Playwright and Pillow |
| The same board through Freerouting, for comparison | `make fetch WHAT=autoroute`, `make autoroute` | 30 minutes | 67 MB | KiCad 9, a JDK |
| Mechanical model | [below](#mechanical-model) | about 1 minute | CadQuery 2.8 and its dependencies, 1.7 GB installed | — |
| Weight statistics of a real model | `make fetch WHAT=model`, `make weights` (also `make planes`, 15 minutes) | 1 minute | 271 MB | — |
| Speculative decoding on the ternary models | [below](#ai-measurements) | over 11 minutes (the 8B model's pass alone) | 2.8 GB | `llama-cpp-python` 0.3.38 |
| Ternary model statistics | `make ternary-stats CACHE=new-empty-dir` | depends on the connection | about 300 MB in range reads | — |
| Real memory pages, compression | `make pages` | about 3 minutes | — | Node.js and a JDK (it reads the memory of workloads it starts itself). Results vary by machine: a re-run here gave 1.92× for the hardware compressor against lz4's 2.46× (recorded: 1.93× and 2.45×) |

Every download goes through [`verification/fetch.py`](verification/fetch.py), which checks it
against the SHA-256 of the file the committed results were made with and stops if upstream has
changed it. `make fetch-list` shows what it can fetch; files land in `build/fetch/`, and each
target finds them there unless you point it elsewhere (`make linux KERNEL_DEB=/path/to/file.deb`).

### Boot the phone's software in an emulator

The phone's boot chain and kernel run in QEMU today, on QEMU's generic RISC-V machine with the
interrupt controllers the S1 uses. Three levels, each building on the last:

**The boot ROM** (part of `make quick`). The mask ROM checks a signed image with hash-based
signatures, boots it, and refuses seven bad images: a flipped payload bit, a flipped signature bit,
a changed header, another key, an older version, an image aimed at the ROM's own memory and an
empty slot:

```bash
make boot
```

**Linux through the verified chain.** The ROM verifies a second-stage loader, which verifies one
signed image holding OpenSBI, the device tree, an unmodified Ubuntu Linux 6.17 kernel and a small
RAM disk. Eight harts come up and the system powers off cleanly; a flipped bit in the kernel makes
the loader refuse it:

```bash
make fetch WHAT=linux
```

```bash
make linux
```

The last lines of the console (`verification/results/linux_boot.json` keeps a longer excerpt):

```
STRATA-LINUX: harts online 8
STRATA-LINUX: isa		: rv64imafdcvh_zicbom_zicboz_zicntr_zicond_zicsr_zifencei_zihintntl_…
STRATA-LINUX: memory MemTotal:        2002000 kB
STRATA-LINUX: interrupt controllers:       2 APLIC       2 aplic
STRATA-LINUX: done
ALL PASS (8 s) -> …/phone-project/verification/results/linux_boot.json
```

**The project's own driver driving the project's own hardware.** Linux runs in a QEMU that has one
added device, which passes every register access to a Verilator build of the weight-path RTL in a
second process; the driver programs the carousel and Lamina, sleeps on the RTL's interrupt and reads
back results that must equal the golden model's. `make driver-deps` downloads Linux 6.17 and QEMU
9.2.0, adds the device to QEMU and builds both:

```bash
make driver-deps
```

```bash
make driver
```

It reports 43 checks, from `module loads` through ternary sweeps whose scales are refilled
mid-sweep, a stalled sweep recovered by abort and a module reload, and then plants 17 faults in
copies of the driver and expects each to fail.
[`drivers/README.md`](drivers/README.md) explains the bridge.

What this does not include: the S1's own peripherals (display, cameras, modem, audio, power) have
no models or drivers, so there is no screen, no user interface and no Android. AOSP on RISC-V is the
product target and has not been built here; [`operating-system/README.md`](operating-system/README.md)
lists every driver and port it needs and what state each is in.

### Run the XiangShan core

The phone's CPU core is generated from XiangShan's Chisel sources, which are not kept here
(MulanPSL-2.0). Two commands build it and run the prototype firmware on it:

```bash
make xiangshan-rtl
```

```bash
make xiangshan-sim
```

`make xiangshan-rtl` clones XiangShan into `build/src/XiangShan` at the commit the recorded results
were made with (`f2145ad6`, Kunminghu V2), fetches its submodules and [mill](https://mill-build.org)
0.12.3 (checked SHA-256), and generates 1,833 SystemVerilog files (1.63 million lines) of XiangShan's
reduced `MinimalConfig` with [`cpu/elaborate-xiangshan.sh`](cpu/elaborate-xiangshan.sh). It needs a
JDK and about 10 GB of free memory: the script runs Chisel and firtool one after the other, and the
whole run peaked at 10.1 GiB here, where upstream's flow runs them together and went past this
machine's 14.3 GB limit. From a fresh clone it took 9 minutes, with mill's Scala libraries already
downloaded, and every one of the 1,883 files it writes to `build/rtl` came out byte for byte the
same as the recorded run's.

`make xiangshan-sim` verilates the core, compiles it and runs two programs at
550 to 600 cycles a second: `hello` (14,411 cycles) and the prototype firmware driving the carousel
and Lamina on the core's bus (120,288 cycles: four sweeps with 32 of 32 results equal to the golden
model, and two sweeps aborted on purpose). On the fresh clone it took 12 minutes and gave the same
cycle counts as the record of that day; the firmware has since grown the two aborted sweeps.

To use a XiangShan checkout of your own, set `XS_HOME=` for the first and `XS_RTL=` for the second.
Upstream's full-size configuration needs on the order of 128 GB of memory and was not attempted.
[`cpu/README.md`](cpu/README.md) has the details.

### Mechanical model

CadQuery's CAD kernel and the packages it pulls in (VTK among them) take 1.7 GB installed, so they
live in their own environment, outside `.venv`:

```bash
python3 -m venv cadvenv && cadvenv/bin/pip install -r mechanical/requirements.txt
```

```bash
make mech CADPY=cadvenv/bin/python
```

It rebuilds every part as a solid from the board placement and the design dimensions, checks every
touching pair for interference, checks the envelope, the component heights and the mass, exports a
STEP file and renders the two pictures above. [`mechanical/README.md`](mechanical/README.md).

### AI measurements

`make spec` measures how many tokens a weight sweep yields with tree-speculative decoding, using
Ternary Bonsai 1.7B to draft for Ternary Bonsai 8B, as recorded in
`verification/results/spec_tree_bonsai8b.json`. It needs `llama-cpp-python` in the project
environment; installing it compiles llama.cpp from source:

```bash
.venv/bin/pip install llama-cpp-python==0.3.38
```

```bash
make fetch WHAT=spec
```

```bash
make spec
```

The result goes to `build/spec_tree.json`, so the committed file is left alone for comparison. The
SmolLM2 pairs of [`npu/README.md`](npu/README.md) run the same way after `make fetch
WHAT=spec-smollm2`, with `DRAFT=build/fetch/smollm2-135m-f16.gguf`,
`TARGET=build/fetch/smollm2-360m-instruct-q8_0.gguf` and an empty `SPEC_FLAGS=`.

### Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `make venv` fails with `ensurepip is not available` | Install `python3-venv` (or `python3.12-venv`) |
| `missing: build/fetch/...` | The step needs a download: run the `make fetch` command it names |
| `MISMATCH ... kept as *.mismatch` from `make fetch` | Upstream changed the file. The results were made with the pinned one; `make fetch-check` shows which source changed |
| A download stops halfway | Run the same `make fetch` again: it resumes |
| `make quick` stops at `soc` or `boot` with a compiler error | `riscv64-unknown-elf-gcc` is missing: install `gcc-riscv64-unknown-elf` |
| A simulator step reports a different cycle count | Expected for the timing runs only; a `FAIL` is not expected and is worth reporting |
| `make xiangshan-rtl` is killed | Not enough memory: its elaboration step peaked at 9.4 GiB here and its firtool step at 6.3 GiB. Close other programs or use a machine with 12 GB or more free; the details are in `verification/results/xiangshan-elaboration.md` |
| `make route` or `make board` cannot import `pcbnew` | KiCad 9's Python module is missing or built for another Python than `/usr/bin/python3` |

## Staying up to date

**Last verified:** 15 December 2026, on Ubuntu 24.04.5 LTS, 4 cores, 15 GB of memory. With these
versions:

| Tool | Version | Tool | Version |
|---|---|---|---|
| Python | 3.13.18 (3.12 or later should do) | QEMU (`make boot`, `make linux`) | 8.2.2, Ubuntu's |
| Verilator | 5.020 | QEMU with the co-simulation device | 9.2.0, built by `make driver-deps` |
| Icarus Verilog | 12.0 | Linux for the driver test | 6.17, built by `make driver-deps` |
| Yosys | 0.33 | `riscv64-unknown-elf-gcc` | 13.2.0 |
| nextpnr-ecp5 | 0.6 | `riscv64-linux-gnu-gcc` | 13.3.0 |
| ngspice | 42 | dtc, dtschema | 1.7.0, 2026.12 |
| KiCad | 9.0.9 | OpenJDK, mill | 21.0.13, 0.12.3 |
| CadQuery | 2.8.0 | llama-cpp-python | 0.3.38 |
| XiangShan | commit `f2145ad6` (Kunminghu V2) | firtool | 1.62.1, the one XiangShan's Chisel 6.7.0 resolves |

**To bring your copy up to date** and see whether anything moved:

```bash
git pull && make quick && git status --short
```

A result file that changes in more than its timings is news: either the code changed or a tool
behaves differently.

**Downloads are pinned.** The Ubuntu packages, the kernel and QEMU sources, the cell library,
Freerouting, mill and the language models are fixed to exact files, the models to fixed Hugging Face
commits and XiangShan to one commit, so a re-run uses what the committed results used. Python packages are the exception:
`make venv` takes the newest, which keeps you current, and `make venv-locked` takes the verified
ones, which reproduces this release exactly (numpy 2.5.5, SciPy 1.18.1 and the rest of
`requirements.lock`). To see whether the pinned files are all still
available, without downloading anything:

```bash
make fetch-check
```

Moving to a newer kernel, QEMU or model means changing its entry in
[`verification/fetch.py`](verification/fetch.py), re-running the targets that use it, and
committing the new results with the new pin; the kernel and QEMU versions are pinned in the driver
and boot scripts as well.

**Where the current state is written down:** [`architecture/rev-b.md`](architecture/rev-b.md) for
the design, [`documentation/engineering-report.md`](documentation/engineering-report.md) for what
was tested and what is unproven (dated), [`documentation/prototype-roadmap.md`](documentation/prototype-roadmap.md)
for what comes next, and the [pull request](https://github.com/JustAdev742/codespace/pull/8) for the
latest round of changes.

**The outside world, as of December 2026** (sources in [`research/`](research/)):

- **Android on RISC-V:** Google took RISC-V out of the Android Generic Kernel Image in 2024, and
  AOSP still accepts RISC-V patches. Alibaba reported Android 16 on RVA23 in May 2026, and RISE
  released an Android 17 developer build for two RVA23 boards on 14 October 2026, described as not
  production-ready. No certified RISC-V Android phone exists and no route to Google's certification
  is public; apps with ARM-only native code do not run without a RISC-V build.
- **XiangShan:** Kunminghu V2 is the generation with silicon behind it and is what this project
  uses; Kunminghu V3 is wider on paper and still evolving upstream
  ([`research/01-xiangshan-assessment.md`](research/01-xiangshan-assessment.md)).
- **GPU driver:** Imagination's GPUs have an upstream open driver in Mesa (`pvr`); this project
  claims no API conformance until it has run the conformance tests on a licensed configuration.
- **Ternary models:** Ternary Bonsai 8B and 27B (PrismML) and BitNet b1.58 2B4T (Microsoft) are
  ternary in every weight matrix; their quality figures are their publishers' claims
  ([`memory/ternary/README.md`](memory/ternary/README.md)).
- **Prices:** memory prices moved fast through late 2026; the cost model's inputs are dated and
  labelled (`manufacturing/inputs.yaml`), and `make cost` recomputes everything from them.

## Repository map

| Directory | Contents | Tested how |
|---|---|---|
| [`research/`](research/) | Assessment of XiangShan; surveys of memory technology, process cost, GPU IP and software, battery, thermal, display and camera; [`sources.md`](research/sources.md) and the rev B sources | — |
| [`architecture/`](architecture/) | System and SoC architecture, 8 decision records, [rev B](architecture/rev-b.md) | — |
| [`inventions/`](inventions/) | Invention register with prior-art checks and rejected ideas | — |
| [`cpu/`](cpu/) | Build recipe for the XiangShan core; a simulation bench with the weight path on its bus | Elaborated to 1.63 M lines; runs the prototype firmware in Verilator |
| [`gpu/`](gpu/) | Strategy (licensed GPU, open driver, no API claimed) and the frame-rate model | Frame rates are SPECULATIVE |
| [`npu/`](npu/) | Lamina: RTL, golden model, testbenches; scale groups, the FP16 scale stage, the start-up ramp | Two simulators, planted bugs, real weights and scales |
| [`memory/`](memory/) | The Strata tiers: carousel and page-compressor RTL, models, measurements; the ternary format and its unpacker | Two simulators, planted bugs, 32,000 real memory pages, real models |
| [`soc/`](soc/) | The integrated prototype SoC and its firmware; the rev B silicon model | Two simulators, five array sizes; FPGA place and route |
| [`firmware/`](firmware/) | Hash-based-signature boot ROM, second-stage loader, image tools | 22 tests; boots Linux in QEMU |
| [`operating-system/`](operating-system/) | Device trees and bindings, the software plan, the flash-management layer | Binding schemas; NAND simulator with planted faults |
| [`drivers/`](drivers/) | Shared register map, the weight-path Linux driver, the co-simulation bridge | Linux in QEMU against the RTL |
| [`mechanical/`](mechanical/) | Space-claim model of the whole phone (CadQuery), STEP file, mass table | Interference, envelope, heights |
| [`motherboard/`](motherboard/) | KiCad 9 project generated from one design description; impedance solver; grid router and routed copy | ERC, DRC, parity, fault injection |
| [`power/`](power/), [`thermal/`](thermal/) | Battery-life model, core-rail impedance and start-up droop (ngspice), skin-temperature model | Models; not validated on hardware |
| [`manufacturing/`](manufacturing/) | Cost model with sourced inputs, BOM, fabrication requirements, test plan | — |
| [`documentation/`](documentation/) | [Engineering report](documentation/engineering-report.md), [prototype roadmap](documentation/prototype-roadmap.md), figures | — |
| [`verification/`](verification/) | Shared test library, the gate-count and download scripts, most result files | — |
| [`third_party/picorv32`](third_party/picorv32) | Unmodified upstream control core for the prototype (ISC licence) | — |

### Change something and check it again

Each part has one command that re-checks it, so a change can be tested where it is made:

| You changed | Run |
|---|---|
| `npu/rtl/` | `make npu ramp scale trit soc` |
| `memory/rtl/` | `make carousel spc trit soc` |
| `soc/rtl/`, `soc/firmware/`, `drivers/include/strata_regs.h` | `make soc`, then `make driver` and `make xiangshan-sim` if you have them |
| `drivers/linux/`, `drivers/test/` | `make driver` |
| `firmware/` | `make boot linux` |
| `operating-system/*.dts*` or `drivers/linux/*.yaml` | `make dts dts-check` |
| `operating-system/flash/` | `make flash` |
| `motherboard/gen/design.py` | `make board`, then `make route mech` |
| `manufacturing/inputs.yaml` | `make cost` |
| `power/`, `thermal/` | `make power power-revb pdn droop thermal` |

## What is not done

| Not done | What it needs |
|---|---|
| Any chip, board or phone | A foundry, licensed GPU, DDR and SerDes cores, masks: US$150–400 million for the product SoC |
| The NAND read-disturb measurement that decides whether the weight tier works | A characterisation rig, about US$10–30 thousand; the recommended next step |
| Full SoC RTL: memory controller, interconnect, display, ISP, codecs | The licensed blocks |
| A GPU with a graphics API | A licence and conformance runs |
| Drivers for display, cameras, modem, audio, power and clocks | Selected parts and their cores or models |
| Android as a product | A device, the compatibility suites, and a certification path for RISC-V that is not public |
| A board ready to make | Real parts for 47 placeholders, hand layout to join the 20 pins the machine route leaves open (NAND control pins and the 1.8 V regulator's feedback among them), NAND lanes matched to 3 ps (1.6–16.6 ps now), signal- and power-integrity simulation, RF design |
| Industrial design, tooling, drop and water testing | Designers, tool makers, test houses |
| Supplier prices | Quotations |
| A professional patent search | A patent attorney |

The full list, with what exists instead of each, is §10 of the
[engineering report](documentation/engineering-report.md); the order of work is the
[prototype roadmap](documentation/prototype-roadmap.md).

### Where it falls short

- **CPU and GPU speed:** XiangShan's silicon-proven core is several times slower single-threaded
  than a 2026 flagship's, and the GPU sits well below a 2026 flagship's (about 1.4–1.9 times a 2020
  Snapdragon 865 in the speculative model). The platform aims to win on AI memory cost, sustained
  performance, repairability and software lifetime instead.
- **Cost in absolute terms:** about US$472 a phone at scale (US$390 in the value configuration) is
  not cheap, and the SoC is a US$150–400 million commitment.
- **Novelty:** serving model weights from flash is published work. What may be new is the
  fixed-schedule streamer and how the engine is sized to it; the
  [invention register](inventions/register.md) separates the two.
- **Negative results kept:** the hardware page compressor loses to software, and dropping low-order
  weight bits is not a usable speed control.

## Questions

**Can I buy one, or build one?** No. Nothing has been manufactured. The
[prototype roadmap](documentation/prototype-roadmap.md) puts the cheapest experiment that could kill
the idea first: a NAND test rig (about US$10–30 thousand, estimated), then the prototype SoC on an
FPGA board with real flash. Its first five steps together are estimated at well under a million
dollars; the phone itself is a US$150–400 million programme.

**Does it run Android?** Not yet. Linux 6.17 boots in an emulator through the phone's own verified
boot chain, and the project's driver runs the weight path under it. Android on RISC-V exists only as
developer builds and demonstrations (December 2026), so Android is an EXPERIMENTAL target;
[`operating-system/README.md`](operating-system/README.md) lists every piece it needs.

**Would it be fast?** At running language models on the phone, that is what it is built for: an
8-billion-parameter ternary model streams from flash at 10.6 weight sweeps a second in the model.
At ordinary CPU and GPU work, no: XiangShan's core is several times slower single-threaded than a
2026 flagship's, and the GPU comes out at about 1.4–1.9 times a Snapdragon 865 in the speculative
model.

**Why not just put in more DRAM?** Cost. In the cost model 8 GB of LPDDR5X costs US$80 at December
2026 prices, more than the display, while the flash the phone needs for storage anyway can also hold
the model. Streaming from flash saves about US$88 a phone against holding the same model in DRAM.

**Why RISC-V and XiangShan?** The instruction set is open and royalty-free, and XiangShan is an
open-source high-performance core whose Kunminghu V2 generation is in shipping silicon (six cores in
SpacemiT's V100, as the vendor reports). The project can read, change and simulate the real core,
and does (`make xiangshan-sim`). [`research/01-xiangshan-assessment.md`](research/01-xiangshan-assessment.md)
compares the generations.

**What could make the idea fail?** Wear from reading. Every sweep reads every weight page, and
SLC-mode 3D NAND has to survive about a million reads per block between rewrites. At that limit and
heavy use (50,000 sweeps a day) the model gives the flash 31 years with the 8B ternary model and 9.4
with the 27B; the life scales with the limit, so at a tenth of it a tenth of those. Nobody has published the limit for
this kind of flash, and the roadmap's first step measures it
([`memory/strata-architecture.md`](memory/strata-architecture.md) §6).

## Ground rules this project kept

- No benchmark figure is given for hardware that does not exist; the frame rates are labelled
  SPECULATIVE and the method is published.
- A price is a published price, a reported price or an estimate, and says which.
- An idea is called an invention only for the part no prior art was found for; the searches were
  not professional patent searches.
- Every result file is produced by a script in this directory, almost all of them through the
  `Makefile`; the downloaded inputs the results depend on are pinned by SHA-256 or commit.
- Negative results stay in, with what it took to find them.

## Third-party material

| Material | Licence | How it is used |
|---|---|---|
| [XiangShan](https://github.com/OpenXiangShan/XiangShan) | MulanPSL-2.0 | Referenced by commit and built from upstream; not kept here |
| [PicoRV32](third_party/picorv32) | ISC | Kept unmodified as the prototype's control core |
| Linux, OpenSBI, BusyBox (Ubuntu packages) | GPL-2.0, BSD-2-Clause, GPL-2.0 | Downloaded and run unmodified by `make linux`; not redistributed |
| Linux 6.17 and QEMU 9.2.0 sources | GPL-2.0 | Downloaded and built by `make driver-deps`; the one added QEMU device is kept here as a file to copy in |
| SmolLM2-135M, 360M and 1.7B Instruct (Hugging Face) | Apache-2.0 | Measured; a 16 × 576 slice of 135M's quantised weights is included as a test vector |
| Ternary Bonsai 1.7B, 8B and 27B (PrismML) | Apache-2.0 | Measured; a 4.6 KB slice of 8B's weight signs is included as a test vector with its licence (`memory/ternary/`) |
| BitNet b1.58 2B4T (Microsoft) | MIT | Measured by range reads; nothing included |
| Nangate 45 nm Open Cell Library | Nangate's terms, in the file's header | Fetched from OpenROAD-flow-scripts for research gate counts; not redistributed |
| Freerouting 2.1.0 | GPL-3.0 | Run as a program for the routing comparison (`make autoroute`); not included. At start-up it asks api.github.com for its latest release |
| mill 0.12.3 (Maven Central) | MIT | Run as XiangShan's build tool by `make xiangshan-rtl`; not included |
