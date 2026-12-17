#!/bin/bash
# Elaborate XiangShan Kunminghu-V2 `MinimalConfig` to SystemVerilog on a small machine.
#
# Verified on 2026-12-15 from a fresh clone: Ubuntu 24.04, 4 cores, a 14.3 GB memory limit,
# OpenJDK 21, mill 0.12.3. Record: verification/results/xiangshan-elaboration.md
#
# `make xiangshan-rtl` does all of this: it clones XiangShan at the commit the recorded results
# were made with, initialises the submodules, fetches mill 0.12.3 (checked SHA-256) and runs this
# script. By hand (XiangShan is MulanPSL-2.0 and is not vendored here):
#   git init XiangShan && cd XiangShan
#   git remote add origin https://github.com/OpenXiangShan/XiangShan
#   git fetch --depth 1 origin f2145ad6dd8cd2568711123c28ea5859ef1a60f6 && git checkout FETCH_HEAD
#   git submodule update --init --depth 1                           # includes ready-to-run
#   (cd rocket-chip && git submodule update --init --depth 1 cde hardfloat)   # nested, easy to miss
#   (cd openLLC && git submodule update --init --depth 1 openNCB)              # likewise
#   mill 0.12.3 on PATH, or MILL=/path/to/mill
#
# Usage: XS_HOME=/path/to/XiangShan [MILL=/path/to/mill] bash elaborate-xiangshan.sh
#
# Elaboration and firtool run one after the other. Upstream's flow pipes the circuit from the JVM
# into firtool while the JVM still holds it, so both are in memory at once; with the 8 GB heap the
# elaboration needs, that was more than this machine's 14.3 GB limit and the JVM was killed. Here the
# JVM writes the circuit to build/rtl/XSTop.fir (annotations inline) and exits, then firtool runs
# on that file with the options upstream's flow passes it. Peaks measured: 9.4 GiB for the first
# half, 6.3 GiB for the second. The output is byte for byte the same as the one-process flow's
# (all 1,858 files compared). DefaultConfig (the full Kunminghu core) needs far more memory
# (upstream says 128 GB) and was not attempted.
set -u
cd "${XS_HOME:?set XS_HOME to the XiangShan checkout}"
MILL=${MILL:-mill}
export NOOP_HOME=$PWD
echo "[$(date +%T)] step 1: compile (mill heap 6G)"
JAVA_OPTS="-Xmx6G -Xss256m" "$MILL" -i xiangshan.compile || { echo "COMPILE FAILED rc=$?"; exit 11; }

echo "[$(date +%T)] step 2: elaborate MinimalConfig to FIRRTL (fork heap 8G)"
JAVA_OPTS="-Xmx2G" "$MILL" -i -Djvm-xmx=8G -Djvm-xss=256m xiangshan.runMain top.TopMain \
  --target-dir build/rtl --config MinimalConfig --issue E.b --num-cores 1 --target chirrtl
rc=$?
echo "[$(date +%T)] ELAB rc=$rc"
[ $rc -eq 0 ] && [ -s build/rtl/XSTop.fir ] || { echo "ELABORATION FAILED"; exit 12; }

# The firtool Chisel itself would use: XiangShan's build resolves (and if need be downloads) it.
FIRTOOL=$(JAVA_OPTS="-Xmx1G" "$MILL" -i --ticker false show xiangshan.resolveFirtoolDeps 2>/dev/null \
          | grep -o '"/[^"]*firtool"' | tail -1 | tr -d '"')
[ -x "$FIRTOOL" ] || { echo "firtool not found (xiangshan.resolveFirtoolDeps gave '$FIRTOOL')"; exit 13; }
echo "[$(date +%T)] step 3: $("$FIRTOOL" --version | grep -o 'firtool-[0-9.]*'), FIRRTL to split SystemVerilog"
"$FIRTOOL" -format=fir -warn-on-unprocessed-annotations -output-annotation-file circt.anno.json \
  --repl-seq-mem --repl-seq-mem-file=XSTop.sv.conf -O=release --disable-annotation-unknown \
  --lowering-options=explicitBitcast,disallowLocalVariables,disallowPortDeclSharing,locationInfoStyle=none \
  --split-verilog -o=build/rtl build/rtl/XSTop.fir
rc=$?
echo "[$(date +%T)] FIRTOOL rc=$rc"
[ $rc -eq 0 ] || exit 14
rm -f build/rtl/XSTop.fir          # 1 GB, and reproducible from step 2

# Step 4: behavioural models for the memories the elaboration left as black boxes
# (array_*_ext). Needed to simulate the core (cpu/sim/run_xs_sim.py); upstream's own
# Makefile runs the same script.
echo "[$(date +%T)] step 4: memory models"
./scripts/gen_sep_mem.sh ./scripts/vlsi_mem_gen build/rtl/XSTop.sv.conf build/rtl || exit 15
ls build/rtl 2>/dev/null | wc -l
exit 0
