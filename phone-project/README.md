# Strata One — an open smartphone platform, engineered on paper and in simulation

A phone platform built around an open RISC-V processor (XiangShan), with a memory architecture
that serves language-model weights from commodity flash instead of buying more DRAM.

**Status: no hardware exists.** What was checked was checked in simulation, emulation or by
design-rule checks; the thermal, battery-life, power and cost figures are model outputs. Nothing
here is production-ready. Start with
[`documentation/engineering-report.md`](documentation/engineering-report.md): what was built, what
the tests showed, and what is unproven.

## Rev B

[`architecture/rev-b.md`](architecture/rev-b.md) is the current revision. By the models in this
repository, against rev A:

- **Faster AI from the same flash.** Language-model weights stored as ternary digits, five to a
  byte and decoded inside the flash stream (`memory/rtl/strata_trit_unpack.v`, verified on real
  Ternary Bonsai 8B weights): an 8-billion-parameter model streams at 10.6 weight sweeps per second
  instead of 4.07, and a 27-billion-parameter model at 3.1.
- **Faster GPU and CPU at the same power.** N4P instead of N6, a GPU 1.5× wider at a lower clock:
  an estimated 1.4–1.6× sustained GPU throughput within the same 2.9 W, and 13–28% more clock for
  one CPU core at the same power.
- **Steadier supply.** Compute blocks start on a current ramp (`npu/rtl/lamina_ramp.v`) slow
  enough for the power regulator to follow: with the regulator's control loop modelled, supply
  droop on a 5 A start falls from 20.3 to 4.3 mV in ngspice.
- **Games, hypothetically.** No GPU exists, so no game has run. Scaling published results of the
  same-width GPU in the Pixel 10 Pro XL through this phone's power budget gives a SPECULATIVE
  estimate: Genshin Impact at its highest setting 21–33 fps, Wuthering Waves 27–41 fps
  (`gpu/strategy.md`).
- **Cheaper, in one configuration.** With 6 GB of DRAM and 256 GB of flash the phone costs about
  US$383 at 5 million units, against US$461 for rev A. Rev B with rev A's memory costs US$465,
  because N4P wafers cost more.

No new memory cell is claimed: the gain comes from arranging commodity flash and from a weight
format that existing models already use. The GPU figures assume a licence that has not been
discussed; the quality of the ternary models is their publisher's claim.

## What it looks like

![Layout drawing: front, back, inside and thickness stack](documentation/figures/strata-one-layout.svg)

A layout drawing to scale, generated from the design dimensions (`make drawing`), and pictures of
the mechanical model (`make mech`): every part as a solid in its place, checked for interference.

![Pictures of the mechanical model](documentation/figures/strata-one-cad.png)

![Exploded view](documentation/figures/strata-one-cad-exploded.png)

These are not renders of a product. The model is a space claim with no industrial design, and the
drawing and `mechanical/README.md` list what is assumed.

## What is in here

| Directory | Contents | Tested how |
|---|---|---|
| `research/` | First-hand assessment of XiangShan; surveys of memory technology, process cost, GPU IP, software, battery/thermal/display/camera; `sources.md`; rev B sources (`07-rev-b-sources.md`) | — |
| `architecture/` | System and SoC architecture; 8 decision records; rev B (`rev-b.md`) | — |
| `inventions/` | Invention register with prior-art checks and rejected ideas | — |
| `cpu/` | Build recipe for the XiangShan foundation; a simulation of the generated core with the weight path on its bus | Elaborated to 1.6 M lines of SystemVerilog; the core runs the prototype firmware in Verilator and gets the golden model's results |
| `gpu/` | Strategy: licensed GPU, open driver, no API claimed before conformance; hypothetical game frame rates (`model/fps_model.py`) | Frame rates are a scaled estimate, SPECULATIVE |
| `npu/` | "Lamina" NPU: RTL, golden model, testbench; scale-group output, the FP16 scale stage and a start-up current ramp (rev B) | Two simulators, mutation checks, real model weights and scales |
| `memory/` | "Strata" memory tiers: weight carousel and page compressor RTL, models, measurements; ternary weight format and its unpacker (`ternary/`, rev B) | Two simulators, mutation checks, 32,000 real memory pages, real models; the unpacker on real Ternary Bonsai 8B weights |
| `soc/` | Integrated prototype: control core + emulated flash + carousel + NPU running firmware; rev B silicon model (`model/`: node, area, GPU width under the power cap) | Two simulators, five array sizes, bit-plane and ternary weights; placed and routed for an ECP5-85F FPGA at 26.2 MHz with the ternary path (not loaded on a board) |
| `firmware/` | Hash-based-signature boot ROM, second-stage loader, image tools | 22 boot ROM tests (RFC 8554 vectors and the ROM's code on the host; 8 boots in QEMU, one good image and seven refused); boots unmodified Linux 6.17 on 8 harts through the verified chain |
| `operating-system/` | Device trees and their bindings, software plan; flash-management layer for raw NAND (`flash/`) | Device tree passes Linux 6.17's binding schemas (`make dts-check`); flash layer: 12 tests against a NAND simulator on 5 seeds, 8 planted faults caught |
| `drivers/` | Shared register map; Linux driver for the weight path; co-simulation harness | Linux 6.17 in QEMU driving the RTL itself, bit-plane and ternary sweeps: 27 checks, 9 planted faults caught |
| `mechanical/` | Space-claim model of the whole phone (CadQuery), STEP file, mass table | Interference by solid boolean on every touching pair: 0; first-guess layout rejected by the same check |
| `motherboard/` | KiCad 9 project generated from one design description: 471 parts, 10 layers; impedance solver; a grid router and a machine-routed copy of the board | ERC, DRC, schematic parity, fault injection. Routed copy: 98.8% of connections and no DRC violations besides the 31 open connections; four power rails short of their regulator; NAND lanes delay-matched to 25–81 ps (3 ps needed); not impedance- or power-integrity checked |
| `power/`, `thermal/` | Battery-life model (rev A and rev B), core-rail impedance and start-up droop with the regulator's control loop (ngspice), skin-temperature model | Models; not validated on hardware |
| `manufacturing/` | Cost model with sourced inputs, BOM, fabrication requirements, test plan | — |
| `documentation/` | Engineering report, prototype roadmap | — |
| `verification/` | Shared test library and every result file | — |
| `third_party/picorv32` | Unmodified upstream control core for the prototype (ISC licence) | — |

## Reproduce

```bash
make venv
```

```bash
make quick
```

`make help` lists every check. Some need files that are fetched rather than vendored (a 45 nm
research cell library, a small language model, three Ubuntu RISC-V packages); the Makefile says
which. System tools: Verilator, Icarus Verilog, Yosys, nextpnr, ngspice, QEMU, a RISC-V GCC,
the device-tree compiler and KiCad 9. Five checks need more and are not part of `make quick`:
the device-tree schema check (it downloads the Linux 6.17 source once), the XiangShan
simulation (the generated RTL), the driver test (a kernel tree and a patched QEMU), the
mechanical model (CadQuery) and the board routing (KiCad 9's Python module, a C compiler and
about 45 minutes on four cores; Freerouting and a JDK only for the comparison); each
directory's README says how.

## Ground rules this project kept

- No benchmark figure is given for hardware that does not exist.
- A price is either a published price, a reported price or an estimate, and is labelled as such.
- An idea is called an invention only for the part no prior art was found for; the searches were
  not professional patent searches.
- Negative results are kept: a hardware compressor that loses to software, a precision knob that
  does not work, a first place-and-route that did not fit and what it took to make it fit.

## Third-party material

XiangShan (MulanPSL-2.0) is referenced by commit and not vendored. PicoRV32 (ISC) is vendored
unmodified. Linux, OpenSBI and BusyBox are used as unmodified Ubuntu packages by one test and are
not redistributed. SmolLM2-135M (Apache-2.0) supplied measured weight statistics; a small slice of
its quantised weights is included as a test vector. SmolLM2-360M and SmolLM2-1.7B (Apache-2.0) were
run for the speculative-decoding measurement and are not included. QEMU 9.2.0 and Linux 6.17 are
built from source for the driver test, with one added QEMU device kept here as a file to copy in.
Freerouting 2.1.0 (GPL-3.0) is run as a program on an exported file and is not included; at start-up
it asks api.github.com for its latest release. Ternary Bonsai 8B and 27B (PrismML, Apache-2.0) and
BitNet b1.58 2B4T (Microsoft, MIT) were measured by range reads; a 4.6 KB slice of Ternary Bonsai
8B's weight signs is included as a test vector, with its licence (`memory/ternary/`).
