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
  the file too. Each token reads only the rows it needs.
- A test hook, environment variable `LLAMA_FILE_BACKED=<regex>`, that puts the tensors
  the regex matches in that buffer.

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

The measurements are in `docs/BIG-MODELS.md`.
