# Drivers

No kernel driver is written yet. This directory holds what the future drivers and today's
simulation share, so that they cannot drift apart:

| File | Purpose | Used by |
|---|---|---|
| `include/strata_regs.h` | Register map of the weight-tier carousel and the Lamina NPU | `soc/firmware/main.c` (runs on the RTL prototype in simulation, `soc/run_proto.py`); the kernel drivers planned in `operating-system/README.md` |

The driver list, its state and the order of work are in `operating-system/README.md`, section 3 and 6.
