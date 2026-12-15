# Strata One — an open smartphone platform, engineered on paper and in simulation

A phone platform built around an open RISC-V processor (XiangShan), with a memory architecture
that serves language-model weights from commodity flash instead of buying more DRAM.

**Status: no hardware exists.** What was checked was checked in simulation, emulation or by
design-rule checks; the thermal, battery-life, power and cost figures are model outputs. Nothing
here is production-ready. Start with
[`documentation/engineering-report.md`](documentation/engineering-report.md): what was built, what
the tests showed, and what is unproven.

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
| `research/` | First-hand assessment of XiangShan; surveys of memory technology, process cost, GPU IP, software, battery/thermal/display/camera; `sources.md` | — |
| `architecture/` | System and SoC architecture; 8 decision records | — |
| `inventions/` | Invention register with prior-art checks and rejected ideas | — |
| `cpu/` | Build recipe for the XiangShan foundation; a simulation of the generated core with the weight path on its bus | Elaborated to 1.6 M lines of SystemVerilog; the core runs the prototype firmware in Verilator and gets the golden model's results |
| `gpu/` | Strategy: licensed GPU, open driver, no API claimed before conformance | — |
| `npu/` | "Lamina" NPU: RTL, golden model, testbench | Two simulators, mutation checks, real model weights |
| `memory/` | "Strata" memory tiers: weight carousel and page compressor RTL, models, measurements | Two simulators, mutation checks, 32,000 real memory pages, a real model |
| `soc/` | Integrated prototype: control core + emulated flash + carousel + NPU running firmware | Two simulators, five array sizes; placed and routed for an ECP5-85F FPGA (not loaded on a board) |
| `firmware/` | Hash-based-signature boot ROM, second-stage loader, image tools | 22 boot ROM tests (RFC 8554 vectors and the ROM's code on the host; 8 boots in QEMU, one good image and seven refused); boots unmodified Linux 6.17 on 8 harts through the verified chain |
| `operating-system/` | Device trees and their bindings, software plan; flash-management layer for raw NAND (`flash/`) | Device tree passes Linux 6.17's binding schemas (`make dts-check`); flash layer: 12 tests against a NAND simulator on 5 seeds, 8 planted faults caught |
| `drivers/` | Shared register map; Linux driver for the weight path; co-simulation harness | Linux 6.17 in QEMU driving the RTL itself: 19 checks, 5 planted faults caught |
| `mechanical/` | Space-claim model of the whole phone (CadQuery), STEP file, mass table | Interference by solid boolean on every touching pair: 0; first-guess layout rejected by the same check |
| `motherboard/` | KiCad 9 project generated from one design description: 471 parts, 10 layers; impedance solver; a grid router and a machine-routed copy of the board | ERC, DRC, schematic parity, fault injection. Routed copy: 98.8% of connections and no DRC violations besides the 31 open connections; four power rails short of their regulator; NAND lanes delay-matched to 25–81 ps (3 ps needed); not impedance- or power-integrity checked |
| `power/`, `thermal/` | Battery-life model, core-rail impedance (ngspice), skin-temperature model | Models; not validated on hardware |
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
it asks api.github.com for its latest release.
