#!/usr/bin/env bash
# Builds the browser engines with the expert pager: wllama 4.1.0 (llama.cpp 08c00f2) with the two patches of this folder.
#
#   bash build-web-engine.sh <work dir> <out dir>
#
# Writes <out dir>/wllama-pager.wasm (Chrome and other browsers with JSPI) and <out dir>/wllama-pager-compat.wasm
# (browsers without JSPI: asyncify), each a wasm file with its JS glue packed in, as wllama ships them, and prints their SHA-256.
# Both are built without WebGPU: they are for models whose experts are read from storage on the processor.
#
# Needs git, cmake, ninja or make, python3, node and a C++ compiler (for wasm-opt). Downloads Emscripten 4.0.20 and
# binaryen's source; the patched wasm-opt is what wllama's own build uses for its compat build (asyncify with wasm
# exceptions). Takes about an hour on four cores.
set -euo pipefail

WORK=$(realpath -m "${1:?work dir}")
OUT=$(realpath -m "${2:?out dir}")
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
EMSDK_VERSION=4.0.20
WLLAMA_TAG=4.1.0
LLAMA_COMMIT=08c00f2

mkdir -p "$WORK" "$OUT"
cd "$WORK"

if [ ! -d emsdk ]; then
  git clone --depth 1 https://github.com/emscripten-core/emsdk.git
fi
(cd emsdk && ./emsdk install "$EMSDK_VERSION" && ./emsdk activate "$EMSDK_VERSION")
# shellcheck disable=SC1091
source emsdk/emsdk_env.sh

if [ ! -d wllama ]; then
  git clone --branch "$WLLAMA_TAG" --depth 1 https://github.com/ngxson/wllama.git
  (cd wllama && git submodule update --init --depth 50 llama.cpp)
fi
(cd wllama/llama.cpp && test "$(git rev-parse --short=7 HEAD)" = "$LLAMA_COMMIT")
(cd wllama/llama.cpp && git apply "$HERE/llama-expert-pager.patch")
(cd wllama && git apply "$HERE/wllama-pager.patch")

# wasm-opt with wllama's asyncify patch, at the binaryen commit of this Emscripten
BINARYEN_COMMIT=$(emsdk/upstream/bin/wasm-opt --version | sed -E 's/.*-g([0-9a-f]+).*/\1/')
if [ ! -x binaryen/build/bin/wasm-opt ]; then
  git clone --filter=blob:none https://github.com/WebAssembly/binaryen.git
  (cd binaryen && git checkout "$BINARYEN_COMMIT" && git submodule update --init --depth 1 \
    && git apply ../wllama/scripts/binaryen-asyncify-try.patch \
    && cmake -S . -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTS=OFF -DBUILD_STATIC_LIB=ON -DENABLE_WERROR=OFF \
    && cmake --build build --target wasm-opt -j"$(nproc)")
fi
cp -n emsdk/upstream/bin/wasm-opt emsdk/upstream/bin/wasm-opt.orig || true
cp binaryen/build/bin/wasm-opt emsdk/upstream/bin/wasm-opt

cd wllama
for variant in main compat; do
  dir=build-$variant
  flags="-DEMSCRIPTEN_SYSTEM_PROCESSOR=wasm -DLLAMA_WASM_MEM64=OFF -DGGML_RPC=ON -DGGML_WEBGPU=OFF -DWLLAMA_TEST_BACKEND=OFF"
  if [ "$variant" = compat ]; then flags="$flags -DWLLAMA_COMPAT=ON"; fi
  mkdir -p "$dir"
  # shellcheck disable=SC2086
  (cd "$dir" && emcmake cmake .. $flags && emmake make wllama -j"$(nproc)")
done
node scripts/pack_wasm.js build-main/wllama.wasm "$OUT/wllama-pager.wasm"
node scripts/pack_wasm.js build-compat/wllama.wasm "$OUT/wllama-pager-compat.wasm"
cd "$OUT" && sha256sum wllama-pager.wasm wllama-pager-compat.wasm
