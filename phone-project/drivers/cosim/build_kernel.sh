#!/bin/bash
# Build the small RV64 Linux kernel the driver test boots (drivers/run_driver_test.py).
#   bash drivers/cosim/build_kernel.sh /path/to/linux-6.17 [jobs]
# Needs riscv64-linux-gnu-gcc, flex, bison, bc. About 5 minutes on 4 cores.
set -euo pipefail
SRC=${1:?path to an unpacked Linux source tree}
JOBS=${2:-$(nproc)}
HERE=$(cd "$(dirname "$0")" && pwd)
M="make -C $SRC ARCH=riscv CROSS_COMPILE=riscv64-linux-gnu-"
$M tinyconfig
"$SRC/scripts/kconfig/merge_config.sh" -m -O "$SRC" "$SRC/.config" "$HERE/kernel.config"
$M olddefconfig
missing=0
for o in $(grep -o '^CONFIG_[A-Z0-9_]*' "$HERE/kernel.config"); do
  grep -q "^$o=y" "$SRC/.config" || { echo "not set after olddefconfig: $o"; missing=1; }
done
[ $missing -eq 0 ] || exit 3
$M -j"$JOBS" Image modules
ls -la "$SRC/arch/riscv/boot/Image" "$SRC/Module.symvers" "$SRC/usr/gen_init_cpio"
