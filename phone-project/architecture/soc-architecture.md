# Strata S1 — SoC architecture

Status: architecture definition. Blocks marked **RTL in repo** exist and are verified in simulation
(`verification/results/`). Everything else is a specification of what must be licensed or designed.
Area figures are estimates for budgeting; none comes from a physical implementation.

## 1. CPU cluster

| | Big | Efficiency |
|---|---|---|
| Core | XiangShan **Kunminghu V2** (`kunminghu-v2`, commit `f2145ad`) | XiangShan **Nanhu V5** (OpenNanhu-V5, commit `7805021`) |
| Count | 2 | 6 |
| Pipeline | 6-wide decode/rename, ROB 160 | 4-wide, ROB 96 |
| ISA | RVA23, RVV 1.0 (VLEN 128), H extension, AIA | Configured to the same RVA23 profile (ADR-001 lists the gaps to close) |
| L1 / L2 | 64 KB I + 64 KB D / 1 MB private | 32–64 KB / 512 KB private |
| L3 | "Commons" 12 MB shared pool (section 3) | same pool |
| Target frequency on N6 | 2.5–3.0 GHz (upstream's simulated 7 nm-class target is 3 GHz; **no silicon evidence**) | 2.0–2.4 GHz |
| Evidence | Builds and elaborates here (`verification/results/xiangshan-elaboration.md`); third-party silicon at 12 nm | Third-party silicon at 14 nm class |

Why 2 + 6 (ADR-001): the phone can dissipate 2.9 W of SoC power indefinitely
(`thermal/results/thermal.json`). Two 6-wide cores at 3 GHz on N6 are estimated at 1.5–2 W each at
full load, so a third big core could never be used for longer than a burst. Six efficiency cores
carry sustained multi-threaded work, the Android/Linux background load and RVV kernels for the NPU.

DVFS: one rail per cluster, 0.55–0.95 V, 16 operating points. XiangShan exposes the `LowPowerIO`
core power-down handshake; the power-domain controller, retention strategy and the adaptive clock
that rides through supply droop (section 8) are ours to design.

## 2. Block inventory and make/buy

| Block | Source | Status | Area N6 (mm², est.) |
|---|---|---|---|
| 2× Kunminghu V2 + 1 MB L2 each | Open source (MulanPSL-2.0), hardened by us | Elaborates from source here; needs physical design | 6.0 |
| 6× Nanhu V5 + 512 KB L2 each | Open source, hardened by us | Not elaborated here | 6.6 |
| Commons shared SRAM pool, 12 MB | Foundry memory compiler + our controller | Specified | 5.0 |
| GPU | **Licensed** (Imagination B-series class); open Mesa `pvr` driver | To be licensed | 9.0 |
| Lamina NPU: 8 rows × 32 lanes + activation SRAM + sequencer | **Ours — RTL in repo** (`npu/rtl`) | Verified in two simulators; synthesised | 1.5 |
| Tier-W controller: `strata_carousel`, LDPC decoder, 8 NAND channel PHYs | Carousel **ours — RTL in repo**; LDPC and PHY licensed (the PHY with per-bit deskew on read and write: memory doc §3.1) | Carousel verified with behavioural flash | 2.5 |
| Tier-C page compressor (SPC) | **Ours — RTL in repo** (`memory/rtl`) | Verified; optional (section 4 of the memory doc) | 0.01 |
| LPDDR5X controller + PHY | **Licensed** | — | 5.0 |
| ISP (3 sensors, 50 MP, HDR) | **Licensed** core + our computational-photography software | — | 3.0 |
| Video codec (AV1/HEVC decode 4K120, HEVC encode 4K60) | **Licensed** | — | 3.5 |
| Display controller (DSI, DSC, 1–120 Hz VRR) | Ours or licensed | — | 1.0 |
| USB 3.2 Gen 2 + DisplayPort alt mode | **Licensed** controller + PHY | — | 1.8 |
| MIPI CSI-2 (3 ports) and DSI PHYs | **Licensed** | — | 2.2 |
| PCIe Gen 3 (modem, Wi-Fi) | **Licensed** | — | 1.2 |
| Audio DSP + always-on island (RV32 core, sensor hub) | Open RV32 core + ours | — | 1.0 |
| Security island (RV32, TRNG, OTP, SHA-2/AES) + boot ROM | Ours — **boot ROM in repo** (`firmware/bootrom`) | ROM verified in QEMU | 0.8 |
| DMA engines, CHI/AXI interconnect, debug, timers, GPIO, I²C/I³C, SPI, UART | Open (rocket-chip diplomacy, OpenLLC/OpenNCB) + ours | — | 2.0 |
| PLLs, PVT sensors, analog, eFuse | **Licensed** | — | 1.5 |
| Pad ring, ESD, integration overhead (~15%) | — | — | 9.0 |
| **Total** | | | **62.6** (the rows above, overhead row included); the cost model carries **72** = 62.6 + 15% contingency |

Measured sizes of our own blocks (`verification/results/synthesis.json`, Yosys, Nangate 45 nm
research library, reported as NAND2 equivalents): one 64-input select-and-add unit of the NPU is
about 5,700 gate equivalents with the default mapping (9,000 with the quick mapping script used
for the larger runs) since it was rebuilt as a single adder tree; the original two-tree form was
21,000. One row × lane of the engine including its share of control and a reduced activation store
is at most 14,600; the page compressor is 8,300 and its decompressor 12,200; the 4-track carousel
control is under 50,000, most of it FIFO flip-flops that become SRAM. A 256-unit Lamina array
(8 rows × 32 lanes) is therefore at most ~3.7 M gate equivalents — roughly 0.3 mm² at an assumed
14 M gate equivalents per mm² for N6 at 50–60% utilisation (**estimate**, to be replaced by
place-and-route). The 1.5 mm² budget in the table above also covers activation memory and the
sequencer and was left unchanged. The NPU is small because it is bandwidth-bound, which is the point.

Rev B (`architecture/rev-b.md`) moves this die to N4P: the same rows rescale to 47.0 mm², 54.0 mm²
with the same contingency, and 57 mm² with a GPU 1.5× wider (`soc/model/silicon_revb.py`; estimate).
Its weight path adds the trit unpacker (`memory/rtl/strata_trit_unpack.v`, about 0.01 mm²).

## 3. Commons: one shared SRAM pool

The CPU's L3, the NPU's activation and key/value scratch, and ISP line buffers each want megabytes
of fast SRAM, but rarely at the same time. S1 has one 12 MB pool behind the interconnect:

- 16 ways; by default all are L3. A controller can lend whole ways to the NPU or ISP as
  directly addressed scratch memory and reclaim them (flush, then re-enable).
- Ownership changes at task boundaries, driven by the kernel (a `resctrl`-style interface).

Prior art: shared system caches (Qualcomm LLCC, Apple's system-level cache), cache way partitioning
(Intel CAT). What is added is lending ways as non-cache scratch memory. Status: **SPECULATIVE →
IMPLEMENTABLE**; no RTL or model in this repository yet, so no benefit is claimed.

## 4. Memory map (physical)

| Range | Size | Use |
|---|---|---|
| `0x0000_1000 – 0x0000_1FFF` | 4 KB | Debug module |
| `0x0001_0000 – 0x0001_FFFF` | 64 KB | Boot ROM (mask) |
| `0x0200_0000 – 0x0200_FFFF` | 64 KB | CLINT (machine timer and software interrupts) |
| `0x0C00_0000 – 0x0C00_7FFF` | 32 KB | APLIC, machine domain |
| `0x0D00_0000 – 0x0D00_7FFF` | 32 KB | APLIC, supervisor domain |
| `0x1000_0000 – 0x1000_0FFF` | 4 KB | UART0 (16550) |
| `0x1001_0000 – 0x1008_FFFF` | 512 KB | UART1–2, I²C0–5, I³C, SPI0–3, GPIO, PWM, timers, watchdog |
| `0x1010_0000 – 0x101F_FFFF` | 1 MB | Clock, reset, power-domain controller, PVT sensors |
| `0x1020_0000 – 0x1020_FFFF` | 64 KB | Security island mailbox, OTP shadow |
| `0x2000_0000 – 0x2000_FFFF` | 64 KB | Tier-W carousel and flash controller |
| `0x2001_0000 – 0x2001_FFFF` | 64 KB | Lamina NPU |
| `0x2002_0000 – 0x2002_FFFF` | 64 KB | Tier-C compressor, Commons controller |
| `0x2400_0000 – 0x2400_7FFF` | 32 KB | IMSIC, machine level (8 harts) |
| `0x2800_0000 – 0x2800_7FFF` | 32 KB | IMSIC, supervisor level (8 harts) |
| `0x3000_0000 – 0x3FFF_FFFF` | 256 MB | PCIe ECAM and 32-bit memory window |
| `0x4000_0000 – 0x40FF_FFFF` | 16 MB | GPU |
| `0x4100_0000 – 0x413F_FFFF` | 4 MB | Display, DSI, ISP, CSI, video codec, audio |
| `0x4200_0000 – 0x420F_FFFF` | 1 MB | USB 3 (xHCI/dwc3-class), Type-C PHY |
| `0x8000_0000 – 0x2_7FFF_FFFF` | 8 GB | LPDDR5X (Tier D) |

The same map is expressed as a device tree in `operating-system/strata-s1.dtsi` (with the phone in `strata-one.dts`), which compiles with `dtc`.

## 5. Interrupts, timers, debug

RISC-V Advanced Interrupt Architecture, as XiangShan implements it: one IMSIC per hart (message
signalled interrupts, needed for PCIe and for KVM guests) and an APLIC for wired sources. The
machine timer is the CLINT that XiangShan's generator emits (SiFive-compatible, so Linux's binding
and OpenSBI cover it; an ACLINT has no Linux binding); `sstc` gives supervisor timers and the IMSIC
carries inter-processor interrupts. RISC-V debug module 0.13 over JTAG, `sdtrig` triggers.

## 6. Clock and power domains

| Domain | Rail | Notes |
|---|---|---|
| Big cluster | VDD_BIG 0.55–0.95 V DVFS | Per-core power gating via `LowPowerIO` |
| Efficiency cluster | VDD_LIT 0.50–0.85 V DVFS | Per-core gating |
| GPU | VDD_GPU 0.55–0.90 V DVFS | Off when the display is static |
| NPU + flash tier | VDD_AI 0.65–0.80 V | Off unless inferring |
| SoC logic, Commons | VDD_SOC 0.75 V | Commons ways retain at 0.5 V |
| Always-on island | VDD_AON 0.75 V from a 1 µA-class LDO | Wake sources, RTC, sensor hub |
| I/O, PHYs | 1.8 V, 1.2 V | |
| LPDDR5X | VDD1 1.8 V, VDD2H 1.05 V, VDD2L 0.9 V, VDDQ 0.5 V | From the PMIC |
| NAND | VCC 2.5 V, VCCQ 1.2 V | Power-gated per die outside inference and storage activity |

## 7. Security architecture

- Root of trust: mask boot ROM (`firmware/bootrom`) verifying the next stage with HSS/LMS-SHA256.
  The root public key hash and the anti-rollback floor live in OTP. 22/22 tests pass in QEMU. The same
  verifier rebuilt as a second-stage loader carries the chain to OpenSBI and an unmodified Linux 6.17
  kernel on 8 harts in QEMU, and refuses the image when one kernel bit is flipped
  (`verification/results/linux_boot.json`). The ROM is 4.7 KB.
- Security island: a separate RV32 core with its own ROM and RAM holds keys, drives the TRNG and
  OTP, and performs key derivation; the application cores reach it only through a mailbox.
- Memory protection: PMP/ePMP for M-mode firmware, `H` extension for a hypervisor-isolated trusted
  environment (the software stack for that is listed as work in `operating-system/`).
- Model weights in Tier W are public data; integrity is by per-extent hash, not encryption.

## 8. Known hard problems in the SoC

1. Timing closure of a 6-wide XiangShan core at 2.5–3 GHz on N6 has not been demonstrated by anyone
   in public; the frequency in this document is a target.
2. Nanhu V5 must be brought up to the same RVA23 profile as Kunminghu V2, or the scheduler must
   handle ISA asymmetry (ADR-001).
3. The CPU core rail's package/die resonance: the lumped PDN model meets its 4.5 mΩ target to
   60 MHz after one redesign but shows a 12 mΩ peak at 93 MHz (`power/results/pdn.json`). That needs
   on-die decoupling budgeted in the floorplan and droop-tolerant clocking.
4. A host-managed flash translation layer and LDPC pipeline at 19 GB/s are substantial designs that
   this repository only specifies.
