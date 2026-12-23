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
cmd=${1:-help}; shift || true
case "$cmd" in
  build) build ;;
  test) build && tests "$@" ;;
  *) echo "usage: ./dev.sh build | test [filter]" ;;
esac
