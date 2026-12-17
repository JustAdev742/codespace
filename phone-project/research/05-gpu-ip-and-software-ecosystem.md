# 05 — GPU, other SoC IP, and the software ecosystem

## 1. GPU options

| Option | Vulkan status (as found 2026-12-14) | RISC-V precedent | Assessment |
|---|---|---|---|
| Imagination PowerVR Rogue (B-series BXE/BXM/BXS/BXT, D-series) — licensed IP | Open-source Mesa `pvr` driver shipped in Mesa 25.3 (Oct 2025); **conformant to Vulkan 1.2 on BXS-4-64 and BXM-4-64 only**; OpenGL ES through Zink from Mesa 26.1. Proprietary DDK remains available to licensees. | Yes: BXM-4-64 in T-Head TH1520, firmware upstream in linux-firmware (July 2026); BXE in StarFive JH7110 | **Selected.** Only high-performance mobile GPU family with RISC-V silicon history and an upstream open driver. |
| Arm Mali / Immortalis | Panfrost/Panthor open drivers exist | No public licence path for a RISC-V host was found | Rejected on availability. |
| VeriSilicon Vivante | etnaviv open driver, limited Vulkan | Some | Fallback for a low-end variant. |
| Open-source GPU RTL (Vortex/Skybox, MIAOW, Nyuzi) | Research; no conformant Vulkan stack | Vortex is RISC-V based | Rejected for product. Useful for FPGA bring-up of the display path. |
| Design a GPU in-house | — | — | Rejected. A conformant mobile GPU and its driver are a multi-year programme of their own. |

Target configuration: a BXT-class multi-core configuration sized in `architecture/soc-architecture.md`.

**What we may claim:** the SoC is designed to run the Mesa `pvr` Vulkan driver. Conformance on the
configuration we would license is unverified; the open driver's conformance today covers two
small configurations. Until our configuration passes the Vulkan CTS on our silicon, the phone has
no Vulkan claim. The fallback is the vendor DDK.

## 2. Make / buy for the rest of the SoC

| Block | Decision | Reason |
|---|---|---|
| CPU cores | Open (XiangShan) + in-house integration | The premise of the project. |
| NPU | **In-house** (`npu/`) | Differentiator; tied to the memory architecture. |
| Memory tier controller, compressor, stream scheduler | **In-house** (`memory/`) | Differentiator. |
| LPDDR5X controller + PHY | Licensed | Analog, process-specific, must be silicon-proven. |
| NAND host interface (Toggle/ONFI PHY, LDPC) | PHY licensed; LDPC and FTL in-house or licensed | PHY is analog; FTL is firmware. |
| GPU | Licensed (Imagination) | Section 1. |
| ISP | Licensed core + in-house post-processing software | Mature IP exists. Multi-frame and learned processing run on the GPU and CPU vector units; the Lamina NPU as built accelerates dense matrix-vector products, not convolutions. |
| Video codec (AV1/HEVC/H.264 decode, HEVC/AV1 encode) | Licensed | Standards-essential patents and conformance. |
| Display controller, MIPI DSI/CSI controllers | Licensed or open (controllers are digital and tractable); D-PHY/C-PHY licensed | PHYs are analog. |
| USB 3.2 / DisplayPort Alt-Mode / PCIe controllers + combo PHY | Licensed | Compliance. |
| Audio DSP | In-house on a small RISC-V core | Simple. |
| Security subsystem, boot ROM | **In-house** (`firmware/`), built on open components (e.g. OpenTitan-class crypto blocks) | Must be auditable. |
| Always-on island (RV32) | Open core + in-house | Small. |
| PLLs, sensors, I/O, standard cells, SRAM compilers | Foundry / licensed | Process-specific. |

## 3. Operating system reality

| Topic | Status found | Consequence |
|---|---|---|
| Linux on RISC-V | Mainline; RVA23 hardware exists (SpacemiT K3, XuanTie-based boards) | Base bring-up is ordinary work. |
| Android on RISC-V | Google removed RISC-V from the Generic Kernel Image in 2024 while AOSP continues to accept patches. Alibaba DAMO reported Android 16 on RVA23 (May 2026). RISE released an **Android 17 v1.0 developer build** for two RVA23 boards on 2026-10-14, described as not production-ready or certified. | Android userspace runs on RVA23. There is **no certified RISC-V Android device and no GMS path** visible. We target AOSP without Google certification, and a mainline Linux mobile stack in parallel. |
| App compatibility | Java/Kotlin apps are architecture-neutral. Apps with native ARM libraries need a RISC-V build or binary translation; no production-grade ARM→RISC-V translator for Android was found. | A real gap. Stated in the roadmap, not hidden. |
| GPU driver | Mesa `pvr`, upstream | Good. |
| Modem | Discrete; Linux WWAN (MHI/QMI or vendor RIL) | Vendor RIL binaries are usually ARM-only; a risk item. |

Exact driver and kernel work items are listed in `operating-system/README.md`.
