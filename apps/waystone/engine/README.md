# Engine patches

Waystone runs models with llama.cpp. This folder holds the changes Waystone makes to it.
Nothing here is part of the shipped app yet.

## `llama-expert-pager.patch`: experts read from storage, without a GPU

A mixture-of-experts model uses only a few of its experts for each token. Qwen4-35B-A3B,
for example, has 256 experts in each of its 40 layers and uses 8 of them per token. The
patch keeps the experts in the model files and reads only the ones the next token needs.
Recently used experts stay in a cache of a fixed size in memory. Upstream llama.cpp has a
cache like this (`--moe-cache-mib`), but it works only with a GPU. The patch adds the same
for the processor alone.

What the patch adds, against llama.cpp commit `3f4c934`:

- `src/llama-expert-pager.{h,cpp}`: the cache. Layers whose expert tensors have the same
  type and shape share one pool of slots, so a busy layer can use slots a quiet layer is
  not using. When the slots run out, it evicts the expert unused for longest. One custom
  operation in the graph turns the router's expert numbers into slot numbers and reads the
  missing experts before the matrix multiplication. It also counts cache hits, misses,
  bytes read and read time.
- A file-backed buffer type, `llama_file_backed_buft_init(path)` in `llama.h`. Tensors
  placed in it take no memory, and their bytes are read from the model files when needed.
  It is named `MoEDisk`, the same name as the buffer wllama, the browser build, already uses
  for this, so the cache works with either.
- Qwen4's n-gram table (`per_layer_token_embd`, 10.7 GiB in the file we use) can stay in
  the file too. Each token reads only the rows it needs. The table may also come as
  consecutive row ranges, `per_layer_token_embd.part0`, `.part1` and so on, which the model
  reads as one table. That is how a 32-bit browser build holds it: no buffer there can be
  larger than 1 GiB, and the table is ten times that.
- Batched reads. The cache asks for all the experts a layer is missing in one call, and the
  n-gram table for all the rows of a batch in one call (`ggml_backend_tensor_get_n`). The
  file-backed buffer serves a batch with several reads in parallel, which an SSD does much
  faster than one read at a time.
- A layer streamer, `llama_layer_streamer` in the same files. The cache above handles the
  experts. The layer streamer handles the rest of each layer: attention, the shared expert,
  the router and the norms. When those weights are in the file-backed buffer too, the
  streamer gives each layer's weights an address in one shared buffer the size of the
  largest layer (72 MiB for Qwen4). Then the scheduler's evaluation callback reads a
  layer's weights into it just before the first operation that uses them.
  - **Checks:** the streamer plans the reads from the graph's order of operations, and
    stops with an error if the scheduler runs them in any other order, or if one operation
    needs two layers at once.
  - **Memory:** for Qwen4, one 72 MiB buffer instead of 1.36 GiB.
  - **Cost:** every layer is read from storage once for each graph the model runs (once
    per batch of tokens).
  - **Stats:** the environment variable `LLAMA_LAYER_STREAMER_STATS=<path>` writes its
    counters to a file.
- A test hook, environment variable `LLAMA_FILE_BACKED=<regex>`, that puts the tensors
  the regex matches in that buffer.

The same patch applies to llama.cpp commit `08c00f2`, the one wllama 4.1.0 builds on.

The cache turns on when `--moe-cache-mib` is set, no GPU is present, and the experts are
in the file-backed buffer.

### Build and run

```bash
git clone https://github.com/ggml-org/llama.cpp && cd llama.cpp && git checkout 3f4c934
```

```bash
git apply /path/to/apps/waystone/engine/llama-expert-pager.patch
```

```bash
cmake -B build -G Ninja -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DLLAMA_CURL=OFF && cmake --build build --target llama-server
```

```bash
LLAMA_FILE_BACKED='(blk\.([0-9]|[1-3][0-9])\.ffn_(gate|up|down|gate_up)_exps\.weight|per_layer_token_embd\.weight)$' \
  build/bin/llama-server -m Qwen4-35B-A3B-UD-IQ2_XXS-00001-of-00002.gguf \
  --fit off --lazy-mode off --load-mode none --moe-cache-mib 512 -ub 16 -b 512 -c 4096 -t 4
```

What the flags do:
- `--fit off`: the memory fit step expects a GPU when a cache size is set.
- `--lazy-mode off`: otherwise the lazy loader takes the n-gram table before the override applies.
- `--load-mode none`: reads the weights that stay in memory instead of mapping the whole 22 GB file.

## `wllama-pager.patch`: the same in the browser

wllama is the WebAssembly build of llama.cpp that the web app runs. It already reads experts
from the model files for its GPU cache (`moe_disk`). This patch, against wllama 4.1.0:

- also puts the n-gram table's row ranges (`per_layer_token_embd.partN`) in that buffer, so
  Qwen4's table is read from storage, row by row;
- gives the buffer a batched read. A batch of ranges of one file is one call into JavaScript:
  from the web app's storage (OPFS) with its synchronous handle, or from a file the user picked
  with several reads in flight at once. The engine then pauses once per batch, not once per
  expert, which matters most in Safari's build, where each pause is expensive.

- turns on the layer streamer for a model whose first file holds the key
  `wllama.stream_dense = true`. All the layers' weights then go in the file-backed buffer.
  The web app writes this key when it splits a model for a phone (`streamDense` in
  `ui/src/local/gguf-resplit.ts`), because wllama's JavaScript has no option for it.

With the llama.cpp patch applied as well, wllama's `moe_disk` option and a cache size turn on
the pager in the browser.

### Build

```bash
bash build-web-engine.sh /path/to/work /path/to/out
```

It builds both browser engines without WebGPU:
- `wllama-pager.wasm`, for browsers with JSPI (Chrome);
- `wllama-pager-compat.wasm`, for Safari.

## Files for a 32-bit browser

`ui/src/local/gguf-resplit.ts` plans a new split of a model whose files or tensors are too
large for 32-bit WebAssembly. Every new part is a fresh GGUF header followed by byte ranges of
the original files, so nothing is converted again. Tensors over 900 MiB are cut into row
ranges.

For Qwen4-35B-A3B (two files of about 11 GB) it plans 13 parts, all under 1.9 GiB. The n-gram
table becomes 13 row ranges. llama.cpp's own GGUF reader accepts all 13 headers: 924 tensors,
21.78 GiB.

The measurements are in `docs/BIG-MODELS.md`.
