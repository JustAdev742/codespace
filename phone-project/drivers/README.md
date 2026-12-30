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
loads, binds through the device tree, and passes 43 of 43 checks:

| Area | Checks |
|---|---|
| Bring-up | Module loads; device node appears; capabilities read from the hardware match the build; the hardware reports that it can abort a sweep |
| Bit-plane sweeps | Seven sweeps (all planes, one plane dropped, all planes, after a scrub, after each of two stuck sweeps, after the module is reloaded): 32 of 32 results equal the golden model each time |
| Ternary weights (rev B) | Two passes over a slice of Ternary Bonsai 8B (8 weight rows × 2,048 inputs, taken as 16 rows × 1,024) stored as base-3 bytes (five weights a byte) with an FP16 scale per 128 weights, in two sweeps of three row blocks and one: 32 of 32 FP32 results equal the golden model bit for bit each time. A sweep of three row blocks has more blocks than the scale stage has banks, so the driver refills a bank while the sweep runs |
| Interrupt | Three sweeps end on exactly three interrupts (`/proc/interrupts`) |
| Read-disturb bookkeeping | Page-read counters per track; scrub requests for the tracks past their budget; acknowledging clears those tracks only; after the stuck sweeps the counters have moved by exactly the pages the hardware read (18 a track) |
| Recovery | A bit-plane sweep one page short of its stream times out after 100 ms and the next sweep is exact; the same stuck sweep in a child process that is killed after 50 ms, and the next sweep is exact; a stuck ternary sweep times out and the next is exact, so the engine and the bank order were reset; a scale that is not a number fails with `EIO`, the error is reported (scale errors 0x8) and the next sweep is exact, so the flag was cleared; the module unloads and loads again and its first ternary sweep is exact, so binding reset the hardware |
| Refusals | Sweep before a layer is set; a lane that does not exist; a layer larger than the result memory; more planes than exist; an unaligned read; reading past the last result; a ternary sweep larger than the result memory; a scale group that does not divide the row |

The same test is then run against 17 copies of the driver with one fault planted each, and all 17
fail it, as they must:

- bit-plane path (5): scale register not set, activations misplaced, interrupt never enabled,
  results read one word off, scrub acknowledged on the wrong tracks;
- ternary path (5): scale banks not alternated between row blocks, bank order not carried from
  one sweep to the next, neighbouring rows' scales swapped, the engine left in ternary mode for the
  next bit-plane sweep, the carousel's layer registers not restored for it;
- refilling a bank during a sweep (3): the bank-free interrupt not enabled, no wait for the bank
  to be free, the third row block's scales written to the other bank;
- recovery (4): a sweep given up on is not aborted, the bank order is kept after an abort, scale
  errors are left in the hardware, the hardware is not reset when the driver binds.

### The ternary sweep

`STRATA_WP_TERNARY_SWEEP` runs one sweep of a layer stored as base-3 bytes (`npu/README.md`,
"Ternary weights"). The caller passes the layer's shape (chunks per row, row blocks, chunks per
scale group), where the packed bytes sit on each track, and the FP16 scales. The results come back
through `pread` as FP32 words, already scaled.

The scale stage has two banks and takes them in turn, one per row block, across sweeps as well as
within one. The driver loads the first two row blocks' scales before it starts the sweep. For each
later block it waits for the interrupt that says the bank this block will take is free (the bank
the block two earlier used) and writes the scales then, while the stream runs on. If the driver is
late, the hardware's row-block gate holds the stream at the block boundary until the bank is
published, so a late refill costs time, never wrong results. One call therefore covers as many row
blocks as the result memory holds (`STRATA_WP_CAP_LONG_TERNARY`; hardware without the gate keeps
the old limit of two). The next ordinary sweep puts the engine back into bit-plane mode and
rewrites the carousel's layer registers, which the ternary sweep had changed.

### Recovery

The RTL has an abort (system register +18, bit 0): the carousel stops and takes in the pages it has
already requested from the flash, the engine, the unpacker and the scale stage are held in reset,
which empties the scale banks and clears their error flags, and result capture and the pending
events are cleared. The block reports the abort in its status register until it is over. The
driver aborts:

- when it gives up on a sweep, because the sweep timed out (2 s by default, or the caller's
  timeout) or because the waiting process was killed; the call returns `ETIMEDOUT` or the kill
  error, and the next call works;
- when the scale stage reports an error, because its flags stay set until the stage is reset; the
  call returns `EIO` with the flags in `scale_errors`;
- once when it binds, so that it starts from a known state whatever used the block before.

An abort turns interrupts off, waits until the status register says it is over (at most 100 ms),
and resets the driver's own copy of the bank order to bank 0, as the hardware's is. Hardware built
without the abort behaves as before: a stuck sweep leaves every later call failing with `EBUSY`.

Two changes to the RTL came out of writing this. The block's `running` output, which tells a
simulation host that it needs clocks, now stays high until an abort is over, or the co-simulation
would stop clocking the block halfway through one. And the sweep-complete and bank-free events are
now set after the register writes in the same clock, so an event that arrives in the clock in which
software clears the previous one is kept; before, the driver's wait for a bank could miss it and
time out.

The first run of the real driver, before any of this, failed one check: six interrupts for three
sweeps. The cause was in my QEMU device, not the driver or the RTL: it repeated the interrupt level
on every register access, and QEMU's interrupt controller counts each repeat. It now reports
changes only.

## What this does and does not establish

- The driver's register sequence, its interrupt handling, its recovery from sweeps that cannot
  finish and its user-space interface work against the RTL, under a real kernel.
- The processor and the bus are QEMU's, not XiangShan and the SoC interconnect. Bus timing,
  clock and reset control, power management and suspend are not exercised.
- It is the prototype's packaging: one device for carousel and engine, a flash image built into
  the RTL, activations and scales written word by word. The product has a storage-side driver fed
  by the flash layer (`operating-system/flash`), a compute driver for the engine (Linux's `accel`
  subsystem is the natural home), and activations and scales by DMA. Those are not written.
- An abort gets the block back; it does not save the aborted sweep's partial results, and nothing
  retries the sweep. That is left to the caller.
- The binding passes Linux 6.17's schema checker, with its example (`make dts-check`,
  `verification/results/dt_schema.json`).
