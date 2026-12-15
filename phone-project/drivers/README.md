# Drivers

One Linux driver is written and tested: `linux/strata_wp.c`, for the weight path (carousel, Lamina
engine, result memory) as the RTL prototype packages it. The rest of the driver list, its state
and the order of work are in `operating-system/README.md`, sections 3 and 6.

| File | Purpose |
|---|---|
| `include/strata_regs.h` | Register map, shared by the prototype firmware (`soc/firmware/main.c`), the Linux driver and the RTL (`soc/rtl/strata_periph.v`) so they cannot drift apart |
| `include/uapi/strata_wp.h` | The driver's user-space interface: six ioctls and `pread` on `/dev/strata-wp` |
| `linux/strata_wp.c` | The driver: platform device matched from the device tree, one interrupt, a misc character device |
| `linux/strata,weight-path-proto.yaml` | Device-tree binding for it |
| `test/wp_test.c` | User-space test; runs as `/init` of a one-file RAM disk |
| `cosim/` | What lets Linux in QEMU talk to the RTL: a QEMU device (`qemu/strata_cosim.c`), a server holding a Verilator build of the RTL (`rtl_server.cpp`), and recipes for the kernel and QEMU builds |
| `run_driver_test.py` | Builds everything, boots it, checks the console, plants faults |

## How the driver is tested

The driver has no hardware to run on, and a software model of the hardware would only test the
driver against my reading of the RTL. So the test uses the RTL itself:

```
   Linux 6.17 (RV64) in QEMU                          a second process
   ┌────────────────────────────────┐                 ┌─────────────────────────────┐
   │ /init = test/wp_test.c         │                 │ rtl_server: Verilator build │
   │   ioctl / pread                │                 │ of soc/rtl/strata_periph.v  │
   │ strata_wp.ko                   │   UNIX socket   │ (flash image, carousel,     │
   │   readl / writel / interrupt ──┼── strata-cosim ─┼─ Lamina engine, results)    │
   └────────────────────────────────┘   QEMU device   └─────────────────────────────┘
```

Every register access the driver makes becomes a bus access on the RTL; while a sweep runs, QEMU
hands the RTL clock cycles in guest time; the RTL's interrupt output drives QEMU's interrupt
controller, and the driver sleeps until it fires. The flash image and the expected results come
from the Python golden model, exactly as in the prototype SoC test.

```bash
make driver-deps    # once: fetches Linux 6.17 and QEMU 9.2.0 (checked SHA-256) and builds both
make driver
```

`make driver-deps` unpacks the two sources into `build/src/` and runs the two build scripts. To
use sources you already have instead:

```bash
bash drivers/cosim/build_kernel.sh /path/to/linux-6.17
bash drivers/cosim/build_qemu.sh   /path/to/qemu-9.2.0
make driver LINUX=/path/to/linux-6.17 QEMU=/path/to/qemu-9.2.0/build/qemu-system-riscv64
```

The kernel is a `tinyconfig` build with the options in `cosim/kernel.config`, and QEMU is built for
the one RISC-V target only, so the two builds took about 3 minutes together on 4 cores.

Result (`verification/results/linux_driver.json`): the module builds without warnings at `W=1`,
loads, binds through the device tree, and passes 27 of 27 checks:

| Area | Checks |
|---|---|
| Bring-up | Module loads; device node appears; capabilities read from the hardware match the build |
| Sweeps | Five sweeps of bit-plane weights (all planes, one plane dropped, all planes, again after a scrub, and again after the ternary sweeps): 32 of 32 results equal the golden model each time |
| Ternary weights (rev B) | The hardware reports the ternary path; two passes over a layer of 8 rows × 1,024 weights stored as base-3 bytes (five weights a byte) with an FP16 scale per 128 weights: 16 of 16 FP32 results equal the golden model bit for bit each time; then each lane's bit-plane activations reload |
| Interrupt | Three sweeps end on exactly three interrupts (`/proc/interrupts`) |
| Read-disturb bookkeeping | Page-read counters per track; scrub requests for the tracks past their budget; acknowledging clears those tracks only |
| Refusals | Sweep before a layer is set; a lane that does not exist; a layer larger than the result memory; more planes than exist; an unaligned read; reading past the last result; a ternary sweep of more row blocks than the scale stage has banks; a scale group that does not divide the row |

The same test is then run against nine copies of the driver with one fault planted each. Five are
in the bit-plane path (scale register not set, activations misplaced, interrupt never enabled,
results read one word off, scrub acknowledged on the wrong tracks) and four in the ternary path
(scale banks not alternated between row blocks, neighbouring rows' scales swapped, the engine left
in ternary mode for the next bit-plane sweep, the carousel's layer registers not restored for it).
All nine fail the test, as they must.

### The ternary sweep

`STRATA_WP_TERNARY_SWEEP` runs one sweep of a layer stored as base-3 bytes (`npu/README.md`,
"Ternary weights"). The caller passes the layer's shape (chunks per row, row blocks, chunks per
scale group), where the packed bytes sit on each track, and the FP16 scales. For each row block the
driver writes the scales into one of the scale stage's two banks, alternating, then programs the
carousel to deal the bytes across the tracks and starts the engine. The results come back through
`pread` as FP32 words, already scaled. Because there are two banks, one call covers at most two
row blocks (eight rows at the prototype's size); a larger layer takes several calls. The next
ordinary sweep puts the engine back into bit-plane mode and rewrites the carousel's layer
registers, which the ternary sweep had changed.

The first run of the real driver failed one check: six interrupts for three sweeps. The cause was
in my QEMU device, not the driver or the RTL: it repeated the interrupt level on every register
access, and QEMU's interrupt controller counts each repeat. It now reports changes only.

## What this does and does not establish

- The driver's register sequence, its interrupt handling and its user-space interface work
  against the RTL, under a real kernel.
- The processor and the bus are QEMU's, not XiangShan and the SoC interconnect. Bus timing,
  clock and reset control, power management and suspend are not exercised.
- It is the prototype's packaging: one device for carousel and engine, a flash image built into
  the RTL, activations written word by word. The product has a storage-side driver fed by the
  flash layer (`operating-system/flash`), a compute driver for the engine (Linux's `accel`
  subsystem is the natural home), and activations by DMA. Those are not written.
- A sweep that never completes returns a timeout, and the test covers that through a planted
  fault; the RTL has no soft reset yet, so the driver cannot recover the hardware afterwards.
- The binding passes Linux 6.17's schema checker, with its example (`make dts-check`,
  `verification/results/dt_schema.json`).
- Loading one block's scales while the previous block runs is not written: the driver loads both
  banks before it starts the sweep.
