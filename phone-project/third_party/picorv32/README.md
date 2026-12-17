# PicoRV32 (vendored)

`picorv32.v` and `COPYING` are unmodified copies from https://github.com/YosysHQ/picorv32
(branch `main`, commit `ef203c2b0a3fb793280f5114941416c425c5b461`, fetched 2026-12-14),
SHA-256 of `picorv32.v`: `0836050971b3c6cdd28ac3b1e5719a67fb645161912bef1e472e63995ceb0622`.

Licence: ISC (see `COPYING`). Copyright (C) 2015 Claire Xenia Wolf.

Used only as the management core of the FPGA/simulation prototype in `soc/`. It is not part of the
product SoC, whose cores are XiangShan (not vendored; see `cpu/`).
