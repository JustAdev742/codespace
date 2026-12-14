#!/bin/bash
# Elaborate XiangShan Kunminghu-V2 `MinimalConfig` to SystemVerilog on a small machine.
#
# Verified on 2026-12-14: Ubuntu 24.04, 4 cores, ~10 GB usable RAM (cgroup limit),
# OpenJDK 21, mill 0.12.3. Result: verification/results/xiangshan-elaboration.md
#
# Prerequisites (not vendored here; XiangShan is MulanPSL-2.0, fetched from upstream):
#   git clone --depth 1 -b kunminghu-v2 https://github.com/OpenXiangShan/XiangShan
#   cd XiangShan && git submodule update --init --depth 1
#   (cd openLLC && git submodule update --init --depth 1 openNCB)   # nested, easy to miss
#   git submodule update --init --depth 1 ready-to-run              # needed by packDifftestResources
#   mill 0.12.3 on PATH
#
# Usage: XS_HOME=/path/to/XiangShan bash elaborate-xiangshan.sh
#
# A 10 GB fork heap gets the JVM killed by the OOM killer at ~9.4 GB RSS on this
# machine; 8 GB completes. DefaultConfig (the real Kunminghu core) needs far more
# memory (upstream says 128 GB) and was not attempted.
set -u
cd "${XS_HOME:?set XS_HOME to the XiangShan checkout}"
export NOOP_HOME=$PWD
echo "[$(date +%T)] step 1: compile (mill heap 6G)"
JAVA_OPTS="-Xmx6G -Xss256m" mill -i xiangshan.compile || { echo "COMPILE FAILED rc=$?"; exit 11; }
echo "[$(date +%T)] step 2: elaborate MinimalConfig (fork heap 8G)"
JAVA_OPTS="-Xmx2G" mill -i -Djvm-xmx=8G -Djvm-xss=256m xiangshan.runMain top.TopMain \
  --target-dir build/rtl --config MinimalConfig --issue E.b --num-cores 1 \
  --firtool-opt "--repl-seq-mem --repl-seq-mem-file=XSTop.sv.conf" \
  --target systemverilog --split-verilog \
  --firtool-opt "-O=release --disable-annotation-unknown --lowering-options=explicitBitcast,disallowLocalVariables,disallowPortDeclSharing,locationInfoStyle=none"
rc=$?
echo "[$(date +%T)] ELAB rc=$rc"
ls build/rtl 2>/dev/null | wc -l
exit $rc
