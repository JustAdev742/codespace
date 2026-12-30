#!/bin/bash
# Build qemu-system-riscv64 with the strata-cosim device (drivers/cosim/qemu).
#   bash drivers/cosim/build_qemu.sh /path/to/qemu-9.2.0 [jobs]
# Written against QEMU 9.2.0. Needs ninja, glib and pixman development files.
set -euo pipefail
SRC=${1:?path to an unpacked QEMU 9.2 source tree}
JOBS=${2:-$(nproc)}
HERE=$(cd "$(dirname "$0")" && pwd)
python3 "$HERE/qemu/patch_virt.py" "$SRC"
mkdir -p "$SRC/build" && cd "$SRC/build"
../configure --target-list=riscv64-softmmu --disable-docs --disable-tools --disable-guest-agent \
             --disable-werror --disable-kvm --disable-slirp --disable-vnc --disable-sdl --disable-gtk \
             --disable-curses --disable-capstone
ninja -j"$JOBS" qemu-system-riscv64
ls -la "$SRC/build/qemu-system-riscv64"
