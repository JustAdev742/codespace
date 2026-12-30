# Software platform: boot chain, kernel, drivers, bring-up

Status levels as in the rest of the project. "Mainline" means a driver exists in upstream Linux
today; it does not mean it has run on this (non-existent) chip.

## 1. What runs today

`firmware/tests/boot_linux.py` boots an unmodified Ubuntu RISC-V kernel to a shell script in QEMU
through the project's own verified-boot chain (`verification/results/linux_boot.json`, 8/8 checks):

```
mask ROM ──verifies (HSS/LMS-SHA256)──► second-stage loader ──verifies──► one signed image:
                                                                          OpenSBI 1.7 │ device tree │ Linux 6.17 │ initial RAM disk
```

| Check | Result |
|---|---|
| ROM accepts the signed second-stage loader | pass |
| Loader accepts the signed 50 MB Linux image | pass |
| OpenSBI starts, kernel starts, userspace reached | pass |
| All 8 harts online; interrupts through APLIC + IMSIC (the S1's interrupt architecture) | pass |
| Clean power-off (exit code 0) | pass |
| One flipped bit inside the kernel: loader refuses, neither OpenSBI nor the kernel runs | pass |

To run it: `make fetch WHAT=linux`, then `make linux` (under a minute here). The three Ubuntu
packages it boots (45 MB) are pinned by SHA-256 in `verification/fetch.py`.

What this does and does not show. It shows the boot ROM, the image format, the signing tool and the
hand-off to OpenSBI and Linux work, on the interrupt architecture the S1 uses, with every byte that
runs after the ROM covered by a signature. It runs on QEMU's generic `virt` machine: none of the
S1's own peripherals is modelled. The second-stage loader is the ROM's
verifier rebuilt with different addresses; a product loader also has to train the LPDDR5X PHY and
read the image from flash, which is not written.

`operating-system/strata-s1.dtsi` and `strata-one.dts` describe the real SoC and phone. They compile
with `dtc` without warnings and pass Linux 6.17's binding schemas with the bindings in `bindings/`
(`make dts-check`: 61 nodes with a compatible, no errors; the four placeholder nodes have no
binding until their suppliers are chosen). The five core-rail regulators (TI TPS6287x, on two I²C
buses) are checked against the regulator design as well: part, name and start-up voltage. `bindings/README.md` lists what the check changed.

Two pieces of the S1's own software now exist and are tested, both without hardware:

| Piece | Where | Tested how | Result |
|---|---|---|---|
| Linux driver for the weight path (carousel, Lamina, result memory) as the RTL prototype packages it | `drivers/linux/strata_wp.c`, `drivers/README.md` | Linux 6.17 in QEMU, with every register access carried to a Verilator build of the RTL | 43 of 43 checks, including ternary sweeps with scales refilled mid-sweep and recovery by abort; 17 of 17 planted faults caught (`verification/results/linux_driver.json`) |
| Flash-management layer for raw NAND (both storage tiers) | `operating-system/flash/` | Against a NAND simulator: power cuts, wear-out, bad blocks, read disturb, corruption | 12 of 12 tests on 5 seeds and under sanitizers; 8 of 8 planted faults caught (`verification/results/flash_ftl.json`) |

Neither has touched silicon or a NAND device, and the glue between them is not written.

## 2. Boot chain on the phone

| Stage | Runs from | Job | Status |
|---|---|---|---|
| Mask ROM | ROM, M-mode | Verify and start stage 2; anti-rollback floor; refuse on any failure | **Runs in QEMU** (22/22 tests); 4.7 KB |
| Second-stage loader | SRAM | Clocks, PMIC, LPDDR5X training (PHY vendor code), flash read, verify stage 3 | Verifier runs in QEMU; hardware set-up not written |
| OpenSBI | DRAM, M-mode | SBI services, hart start/stop, suspend, system reset | Generic platform runs in QEMU; S1 platform support (power domains, suspend) to write |
| U-Boot (development only) | S-mode | Fastboot, recovery, boot-slot selection | Port to write; products can boot the kernel directly from OpenSBI |
| Linux | S-mode | — | Section 3 |

Signing: hash-based signatures (RFC 8554). Stateful signing fits a factory root and a build server
with a hardware security module; it does not fit Android Verified Boot's per-partition signing
as shipped (RSA/ECDSA), so the chain switches to AVB's own keys at the kernel boundary, with the
AVB public key inside the LMS-signed image. A/B slots for every signed image; the anti-rollback
floor lives in one-time-programmable memory and only moves forward after a successful boot.

## 3. Kernel and driver work

Policy: mainline first. Every block is either chosen because a mainline driver exists, or gets a
driver written to upstream standards. Out-of-tree vendor kernels are what end software support
early on Android phones; avoiding them is the long-term-support strategy.

| Function | Driver | State | Work |
|---|---|---|---|
| CPU, MMU, vector, hypervisor | arch/riscv, RVA23 | Mainline | Errata workarounds found in silicon bring-up |
| Interrupts | `irq-riscv-imsic`, `irq-riscv-aplic` | Mainline; exercised in the QEMU boot above | None expected |
| Timers | SBI timer / `sstc` | Mainline | None |
| Console, I²C, SPI, GPIO | `8250`, `i2c-ocores`, `spi-sifive`, `gpio-sifive` | Mainline | Device tree only (the reason these open blocks were chosen) |
| Clocks, resets, power domains | new `clk-strata-s1`, `reset-strata-s1`, genpd provider | **To write** | Depends on the system-controller specification, itself not written |
| CPU frequency and idle | new cpufreq driver; SBI HSM/SUSP for idle | **To write** | Needs measured operating points; energy model for the scheduler needs silicon |
| Thermal | new PVT-sensor driver; mainline power-allocator governor | **To write** | Skin-temperature model from `thermal/thermal_sim.py` as the starting calibration |
| PMICs, chargers, fuel gauge | regulator / power_supply drivers of the selected parts | Depends on selection | Selection criterion: a mainline driver exists |
| User storage (Tier U) | new blk-mq block driver over the flash-management layer; f2fs or ext4 above | Flash-management layer: **reference implementation, tested in simulation** (`operating-system/flash/`). Block driver, NAND controller driver and LDPC: **to write** | See the note under this table. Still the largest software item in the project |
| Weight tier (Tier W) and NPU | `strata_wp` (`drivers/linux/`): one driver for the carousel, the engine and the result memory, as the prototype packages them | **Written; tested against the RTL in co-simulation** (prototype scale: 32 rows of results, one track set) | Split into a carousel driver and a `drivers/accel` driver for the product; extent allocation from the flash layer, scrub scheduling, integrity hashes, a user-space runtime back end (section 5) |
| Compressed memory (Tier C) | `zram` + zstd/lz4 | Mainline | Optional `strata-spc` compressor through the kernel crypto API |
| Shared cache pool | new `strata-commons` (resctrl-style) | **To write** | No RTL yet; lowest priority |
| Display | new DRM/KMS driver for the display controller; panel driver | **To write** | DSI host from licensed IP may bring a mainline bridge driver |
| GPU | `drm/imagination` + Mesa `pvr` | Mainline for some cores | Conformance on the licensed configuration is unverified (`research/05-gpu-ip-and-software-ecosystem.md`) |
| Cameras | sensor drivers (many mainline), CSI-2 receiver, new ISP driver + libcamera pipeline handler | Mostly **to write** | Image-quality tuning is a programme of its own |
| Video codec | V4L2 driver of the licensed core | Depends on selection | Criterion: a mainline V4L2 driver exists |
| Audio | ASoC machine driver, amplifier codec drivers | Machine driver **to write** | — |
| USB 3 / Type-C / PD | `dwc3`, `typec`/`tcpm` | Mainline | Glue driver, PHY driver from the PHY vendor |
| PCIe | Depends on the licensed controller | Usually mainline | — |
| Modem | WWAN driver of the selected modem | Depends on selection | Criterion: mainline WWAN driver; telephony stack and certification come from the vendor |
| Wi-Fi / Bluetooth | mainline for several Wi-Fi 7 PCIe chips | Depends on selection | Firmware blobs from the vendor |
| Sensors, NFC, haptics | IIO, NFC, input subsystems | Mostly mainline | Device tree |
| Security island | new mailbox driver + key-store service | **To write** | Trusted-execution design (hypervisor-isolated or M-mode) is open |

Count: about a dozen drivers to write from scratch, three of them large (flash management, ISP,
display), plus the two firmware stages. One is written at prototype scale (the weight path) and one
has its core written (flash management).

**User storage: what was planned and what was built.** The decision record chose a zoned block
device with f2fs in zoned mode, which keeps the mapping table small because the file system does
the log-structuring. The reference layer in `operating-system/flash/` is instead page-mapped, like
a conventional solid-state drive: it was the shorter way to one pool of blocks shared by both
tiers, one power-loss mechanism for both, and tests that can cut power at every single NAND
operation. The cost is the map: 4 bytes per 16 KB page is about 128 MB of RAM for 512 GB, and it is
rebuilt by scanning at mount, which a product cannot afford. Two ways forward, neither started:
checkpoint the map on flash and keep the page-mapped design, or keep this layer's block management
(wear, bad blocks, read disturb, extents) and expose zones above it as first planned. The choice
needs measurements on real NAND and is left open.

## 4. Operating systems

| Target | Purpose | Assessment |
|---|---|---|
| Mainline Linux + a mobile shell (postmarketOS-class) | Bring-up vehicle; first usable system | **IMPLEMENTABLE**. Everything in section 3 lands here first. |
| Android (AOSP) on RVA23 | The product target | **EXPERIMENTAL**. AOSP accepts RISC-V; no certified RISC-V Android device exists and Google Mobile Services certification has no public path. Apps with ARM-only native code do not run. |

Android hardware layers needed: graphics (DRM hwcomposer + gralloc on Mesa), audio, camera
(libcamera's Android layer), sensors (IIO), power, thermal, health, Wi-Fi, Bluetooth, GNSS and radio
(vendor), KeyMint/Gatekeeper (needs the trusted-execution design), and an inference delegate for
the NPU. None is written.

## 5. Running a language model on the tiers

1. A model package is installed: weights are converted to bit-plane tracks and written into
   Tier W extents; a manifest with per-extent hashes goes to the file system.
2. The runtime (a llama.cpp-style back end) opens `/dev/accel/accelN`, maps activation buffers, and
   for each layer issues one sweep: the carousel streams the planes, Lamina returns the products.
3. Everything that is not a large matrix-vector product (attention over the key/value cache,
   normalisation, sampling) runs on the efficiency cores with RVV.
4. The driver watches per-track read counters and rewrites extents the hardware flags for scrub.

Steps 2 and 4 are what `soc/firmware/main.c` does on the prototype, at register level, in simulation.

## 6. Bring-up roadmap

| Step | Deliverable | Exit test | State |
|---|---|---|---|
| S0 | Verified boot chain to Linux in emulation | `boot_linux.py` 8/8 | **Done** |
| S1 | QEMU machine model `strata-s1` (memory map of `strata-s1.dtsi`, device models for the carousel and NPU derived from the Python golden models) | `strata-one.dts` boots; firmware of the RTL prototype runs unchanged on the model | Replaced in part: QEMU's `virt` machine with one added device that forwards the weight-path registers to the RTL itself (`drivers/cosim/`). No full S1 machine model |
| S2 | Carousel and Lamina kernel drivers | A small language model generates text through the drivers in emulation; results equal the golden model | **Driver done at prototype scale**: sweeps through `/dev/strata-wp` equal the golden model for bit-plane and ternary weights, 43 of 43 checks, with recovery by abort. No language-model runtime on top yet: a whole ternary model runs in the weight path's arithmetic in Python (`npu/model/whole_model.py`), not through the driver |
| S3 | FPGA platform: XiangShan (Nanhu) on a large FPGA board + carousel + Lamina + a raw NAND daughter card | Linux boots on the FPGA; a sweep from real NAND matches the golden model; read-disturb measured | Not started; needs hardware (see `documentation/prototype-roadmap.md`) |
| S4 | Flash management for Tier U | A file system survives power-cut and wear tests on real NAND | **Core written, passes those tests against a NAND simulator** (`operating-system/flash/`); nothing on real NAND, no block driver |
| S5 | Display, GPU, camera pipelines on the vendor's FPGA or evaluation platforms | Mobile shell renders; camera preview | Needs IP licences |
| S6 | Test-chip and SoC silicon bring-up | Boot ROM → Linux on silicon | Needs tape-out |
| S7 | Android bring-up and compatibility test suite | CTS/VTS pass rate tracked per release | After S5 |
| S8 | Long-term maintenance: upstream every driver; monthly security releases | Kernel version skew under one release | Continuous |
