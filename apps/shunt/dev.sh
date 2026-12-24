#!/usr/bin/env bash
# One entry point for everything: ./dev.sh build | test [filter] | asan | robust [runs] [first] | web | pack | web-test | unreal | unity | godot | schema | hashes | bench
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
  if [ -z "${1:-}" ] && command -v node >/dev/null; then schema --check || rc=1; fi
  echo "---"; grep -h "FAIL \]" results/test-*.log || true
  [ $rc = 0 ] && echo "ALL TESTS PASSED" || echo "TESTS FAILED"
  return $rc
}
asan() {  # the same tests with address and undefined-behaviour checks (g++), with fewer random runs because each takes 30 times as long
  mkdir -p build/asan results
  local flags=(-O1 -g1 -std=c++20 -msse4.1 -ffp-contract=off -fsanitize=address,undefined -Icore/include -Itests -Wno-misleading-indentation "-DSHUNT_ROOT=\"$PWD\"") new f
  new=$(ls -t core/src/*.h core/include/shunt/*.h tests/*.h baseline/*.h bench/*.h | head -1)
  for f in core/src/*.cpp tests/*.cpp baseline/{car,nodebeam}.cpp bench/parts.cpp; do local o=build/asan/$(basename "$f").o; if [ "$f" -nt "$o" ] || [ "$new" -nt "$o" ]; then echo "$f"; fi; done |
    ASAN_FLAGS="${flags[*]@Q}" xargs -P "$JOBS" -I{} bash -c 'eval "g++ $ASAN_FLAGS -c {} -o build/asan/$(basename {}).o"'
  g++ "${flags[@]}" build/asan/*.o -o build/asan/tests
  local pids=() rc=0
  for ((i = 0; i < JOBS; i++)); do SHUNT_RUNS=${SHUNT_RUNS:-12} ./build/asan/tests ${1:-} --shard $i/$JOBS >results/asan-$i.log 2>&1 & pids+=($!); done
  for ((i = 0; i < JOBS; i++)); do wait "${pids[$i]}" || rc=1; done
  grep -h "FAIL \]\|runtime error\|ERROR: Address\|SUMMARY" results/asan-*.log | sort | uniq -c | head -20 || true
  [ $rc = 0 ] && echo "ALL TESTS PASSED WITH ADDRESS AND UB CHECKS" || echo "CHECKS FAILED, see results/asan-*.log"
  return $rc
}
robust() {  # as many random runs as you like, 100 to a process; prints every fault and the largest errors
  local runs=${1:-10000} first=${2:-0}; mkdir -p results; rm -f results/robust-*.log
  seq "$first" 100 $((first + runs - 1)) | xargs -P "$JOBS" -I{} bash -c 'n=$(('$((first + runs))' - {})); SHUNT_FROM={} SHUNT_RUNS=$((n < 100 ? n : 100)) ./build/native/shunt_tests robust.random_runs >results/robust-{}.log 2>&1 || true'
  grep -h "^    seed\|not finite\|terminate\|Segmentation" results/robust-*.log | sort -t' ' -k6n || true
  cat results/robust-*.log | awk '/^    runs  /{r += $2} /broken parts/{b += $(NF-0)} /^    simulated/{t += $2} /^    faults/{f += $2} /largest energy gain/{if ($4 > g) g = $4} /largest energy loss/{if ($4 < l) l = $4} /^    wall time/{w += $3}
    END{printf "%d runs, %d with bent or broken parts, %.0f car seconds, %d faults; energy books off by at most %+.2f%% and %+.2f%%\n", r, b, t, f, g, l; exit (f > 0 || r != '"$runs"')}'
}
webtests() {  # the npm package in Node and in a headless browser, the two examples, the quick start page and the playground; needs ./dev.sh pack and Playwright
  mkdir -p results; local rc=0; node js/test/node.mjs >results/web-node.log 2>&1 & local a=$!; node js/test/browser.mjs "$@" >results/web-browser.log 2>&1 & local b=$!
  node js/test/quickstart.mjs "$@" >results/web-quickstart.log 2>&1 & local c=$!
  { npm run build -w playground && node playground/test/pace.mjs && node playground/test/playground.mjs "$@" && node playground/test/phone.mjs "$@"; } >results/web-playground.log 2>&1 & local d=$!
  wait $a || rc=1; wait $b || rc=1; wait $c || rc=1; wait $d || rc=1; cat results/web-node.log results/web-browser.log results/web-quickstart.log; grep -E '^ok|PASSED|rror' results/web-playground.log; return $rc
}
schema() {  # schema/vehicle.schema.json from the fields the reader knows; --check only compares
  mkdir -p build/tools; [ build/tools/fields -nt build/native/libshunt.a ] || ${CXX:-c++} -O1 -std=c++20 -msse4.1 -ffp-contract=off -w tools/fields.cpp build/native/libshunt.a -o build/tools/fields
  build/tools/fields | node tools/schema.mjs "$@"
}
web() {  # WebAssembly module and the npm package's struct layout
  [ -n "${EMSDK:-}" ] || { [ -f /opt/emsdk/emsdk_env.sh ] && source /opt/emsdk/emsdk_env.sh >/dev/null 2>&1; } || true
  command -v emcmake >/dev/null || { echo "Emscripten is missing: https://emscripten.org/docs/getting_started/downloads.html" >&2; return 1; }
  mkdir -p build/tools
  ${CXX:-c++} -std=c++20 -Icore/include tools/layout.cpp -o build/tools/layout && build/tools/layout >js/src/layout.ts
  emcmake cmake -S . -B build/web -G "$(command -v ninja >/dev/null && echo Ninja || echo 'Unix Makefiles')" >/dev/null 2>&1
  cmake --build build/web -j "$JOBS"
  emcmake cmake -S . -B build/web-mt -DSHUNT_THREADS=ON -G "$(command -v ninja >/dev/null && echo Ninja || echo 'Unix Makefiles')" >/dev/null 2>&1
  cmake --build build/web-mt -j "$JOBS" --target shunt_web ${THREADED_BENCH:+shunt_bench}
}
arm() { cmake -S . -B build/arm64 -G "$(command -v ninja >/dev/null && echo Ninja || echo 'Unix Makefiles')" -DCMAKE_SYSTEM_NAME=Linux -DCMAKE_SYSTEM_PROCESSOR=aarch64 \
    -DCMAKE_CXX_COMPILER=aarch64-linux-gnu-g++ -DSHUNT_TESTS=OFF -DCMAKE_EXE_LINKER_FLAGS=-static >/dev/null && cmake --build build/arm64 -j "$JOBS"; }
hashes() {  # the same 60 s scene on every platform available here, one process per scene part
  mkdir -p results; rm -f results/hash-*.txt; local names=(x64-clang) rc=0
  run() { local n=$1; shift; for p in 0 1 2 3 4 5; do "$@" 60 $p >results/hash-$n.$p.txt & done; wait; cat results/hash-$n.[0-5].txt >results/hash-$n.txt; rm results/hash-$n.[0-5].txt; }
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
  asan) asan "$@" ;;
  robust) build >/dev/null && robust "$@" ;;
  web) web && npm run build -w js ;;
  pack) web && npm run build -w js && mkdir -p release && rm -f release/shunt-physics-*.tgz && npm pack -w js --pack-destination release --silent && cp build/web/nodebeam.{mjs,wasm} release/ ;;
  web-test) webtests "$@" ;;
  unreal) node adapters/unreal/package.mjs --check ;;
  unity) node adapters/unity/package.mjs --check ;;      # needs the .NET 8 SDK
  godot)      # needs GODOT_CPP (a clone of godot-cpp), GODOT (a Godot 4.3+ editor) and scons
    for target in template_debug template_release; do (cd adapters/godot && scons target=$target -j"$(nproc)" | tail -1); done
    node adapters/godot/package.mjs --check ;;
  schema) build && schema "$@" ;;
  hashes) hashes ;;
  bench) build && { web >/dev/null 2>&1 || echo "no browser build, only native numbers" >&2; } && node bench/scorecard.mjs "$@" ;;
  *) echo "usage: ./dev.sh build | test [filter] | asan [filter] | robust [runs] [first] | web | pack | web-test [picture folder] | unreal | unity | godot | schema | hashes | bench [--quick] [--no-browser]" ;;
esac
