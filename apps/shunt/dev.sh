#!/usr/bin/env bash
# One entry point for everything: ./dev.sh build | test [filter] | bench | web | hashes | all
set -euo pipefail
cd "$(dirname "$0")"
JOBS=$(nproc 2>/dev/null || sysctl -n hw.ncpu)

build() {
  local cxx=${CXX:-}
  [ -z "$cxx" ] && command -v clang++ >/dev/null && cxx=clang++
  cmake -S . -B build/native -G "$(command -v ninja >/dev/null && echo Ninja || echo 'Unix Makefiles')" ${cxx:+-DCMAKE_CXX_COMPILER=$cxx} >/dev/null
  cmake --build build/native -j "$JOBS"
}
tests() {  # shards run in parallel; every shard's output is printed when it finishes
  mkdir -p results
  local pids=() rc=0
  for ((i = 0; i < JOBS; i++)); do
    ./build/native/shunt_tests ${1:-} --shard $i/$JOBS --json results/test-$i.jsonl >results/test-$i.log 2>&1 & pids+=($!)
  done
  for ((i = 0; i < JOBS; i++)); do wait "${pids[$i]}" || rc=1; cat results/test-$i.log; done
  cat results/test-*.jsonl >results/tests.jsonl
  echo "---"; grep -h "FAIL \]" results/test-*.log || true
  [ $rc = 0 ] && echo "ALL TESTS PASSED" || echo "TESTS FAILED"
  return $rc
}
web() {  # WebAssembly module and the npm package's struct layout
  [ -n "${EMSDK:-}" ] || { [ -f /opt/emsdk/emsdk_env.sh ] && source /opt/emsdk/emsdk_env.sh >/dev/null 2>&1; } || true
  command -v emcmake >/dev/null || { echo "Emscripten is missing: https://emscripten.org/docs/getting_started/downloads.html" >&2; return 1; }
  mkdir -p build/tools
  ${CXX:-c++} -std=c++20 -Icore/include tools/layout.cpp -o build/tools/layout && build/tools/layout >js/src/layout.ts
  emcmake cmake -S . -B build/web -G "$(command -v ninja >/dev/null && echo Ninja || echo 'Unix Makefiles')" >/dev/null 2>&1
  cmake --build build/web -j "$JOBS"
}
arm() { cmake -S . -B build/arm64 -G "$(command -v ninja >/dev/null && echo Ninja || echo 'Unix Makefiles')" -DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR=aarch64 \
    -DCMAKE_CXX_COMPILER=aarch64-linux-gnu-g++ -DSHUNT_TESTS=OFF -DCMAKE_EXE_LINKER_FLAGS=-static >/dev/null && cmake --build build/arm64 -j "$JOBS"; }
hashes() {  # the same 60 s scene on every platform available here, one process per scene part
  mkdir -p results; rm -f results/hash-*.txt; local names=(x64-clang) rc=0
  run() { local n=$1; shift; for p in 0 1 2 3; do "$@" 60 $p >results/hash-$n.$p.txt & done; wait; cat results/hash-$n.[0-3].txt >results/hash-$n.txt; rm results/hash-$n.[0-3].txt; }
  build >/dev/null; run x64-clang ./build/native/shunt_hashes
  if command -v g++ >/dev/null; then
    cmake -S . -B build/gcc -DCMAKE_CXX_COMPILER=g++ -DSHUNT_TESTS=OFF >/dev/null && cmake --build build/gcc -j "$JOBS" >/dev/null
    names+=(x64-gcc); run x64-gcc ./build/gcc/shunt_hashes
  fi
  if web >/dev/null; then names+=(wasm); run wasm node build/web/shunt_hashes.cjs; fi
  if command -v qemu-aarch64 >/dev/null && command -v aarch64-linux-gnu-g++ >/dev/null; then arm >/dev/null; names+=(arm64); run arm64 qemu-aarch64 ./build/arm64/shunt_hashes; fi
  [ -s results/hash-x64-clang.txt ] || { echo "no hashes were produced"; return 1; }
  for n in "${names[@]}"; do
    if cmp -s results/hash-x64-clang.txt "results/hash-$n.txt"; then echo "$n: match ($(wc -l <"results/hash-$n.txt") hashes, last $(tail -1 "results/hash-$n.txt" | cut -d' ' -f3))"
    else echo "$n: DIFFERS, first at (part second hash) $(diff results/hash-x64-clang.txt "results/hash-$n.txt" | sed -n '2p')"; rc=1; fi
  done
  return $rc
}
cmd=${1:-help}; shift || true
case "$cmd" in
  build) build ;;
  test) build && tests "$@" ;;
  web) web && npm run build -w js ;;
  hashes) hashes ;;
  *) echo "usage: ./dev.sh build | test [filter] | web | hashes" ;;
esac
