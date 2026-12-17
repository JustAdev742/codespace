# Large open models on a phone

The question: can six of the strongest open models run on an iPhone 14 Pro inside the
Waystone web app, and how fast? The six are GLM-5.3, GLM-5.3-Flash, DeepSeek-V4.1-Flash,
MiniMax-M3, Qwen3.8-27B and Qwen4-35B-A3B.

The short answer:

- **Qwen4-35B-A3B** is the only one within reach. Its experts can be read from storage as
  needed, and that already works and is measured on a computer (section 3). On the
  iPhone it still needs browser-engine work (section 5). Projected: about one token per
  second, once the prompt is read.
- **Qwen3.8-27B** and the **four large models** would need a part of the model read from
  storage for every token: 6 to 15 GB. Projected: 3 to 25 seconds per token, and 93 to
  233 GB of storage for the four large ones. They are not usable on a phone. They belong
  on a computer.

Nothing in this document was run on an iPhone. Every iPhone number is a projection, and
section 4 shows how it was made.

## 1. What the iPhone allows a web page

| Limit | Value | Source |
|---|---|---|
| Memory of the device | 6 GB | Apple |
| Memory one Safari page may use before iOS closes it | about 1.5 GB on most iPhones; about 3 GB was measured on the iPhone 15 Pro | WebKit bug reports (sources at the end) |
| Memory WebAssembly can address | 4 GB: Safari on iOS has no 64-bit WebAssembly memory yet, only Safari Technology Preview | caniuse, WebKit release notes |
| Graphics processor | not usable: Safari rejects how this llama.cpp build sets up a model on WebGPU (`docs/WEB.md`) | measured in WebKit 26.6 |
| Threads | Safari runs the compat build, which runs on one thread unless the page is cross-origin isolated (`docs/WEB.md`) | measured in WebKit 26.6 |
| Storage read speed | about 1.45 GB/s sequential, measured on an iPhone 15 Pro Max; no figure found for the 14 Pro | Jazz Disk Bench, as reported |

## 2. The six models

Every size is read from the model files' own headers (GGUF): Qwen4's from the file on this
machine, the others over the network without downloading them. "Every token" means the weights each new token uses in full: dense
layers, shared experts and the output layer. It leaves out the token table and Qwen4's or
DeepSeek's lookup tables, which are read one row at a time, and the unused multi-token
prediction layers. "Experts per token" is what a token reads if no expert is in memory
already.

| Model | Licence | Parameters | Smallest file found | Every token | Experts per token |
|---|---|---|---|---|---|
| Qwen4-35B-A3B | Apache-2.0 | 56.8 B with its n-gram table, 3 B active | 22.3 GB, unsloth UD-IQ2_XXS (10.7 GiB of it n-gram table) | 1.78 GB | 0.30 GB |
| Qwen3.8-27B | Apache-2.0 | 27.8 B, dense | 6.18 GB, unsloth UD-IQ1_S | 5.76 GB | none, dense |
| GLM-5.3-Flash | MIT | 321 B | 93.1 GB, unsloth UD-IQ1_S | 6.15 GB | 2.33 GB |
| DeepSeek-V4.1-Flash | MIT | 763 B | 121 GB plus a 111 GB lookup table (ISTA IQ1_M, version 1017); 233 GB for version 1214 | 6.35 GB | 1.80 GB |
| MiniMax-M3 | MiniMax community licence | 427 B | 129.3 GB, unsloth UD-IQ1_M | 9.10 GB | 3.74 GB |
| GLM-5.3 | GLM-5.3 licence | 753 B | 216.7 GB, unsloth UD-IQ1_S | 14.79 GB | 6.18 GB |

Parameters and licences are from Hugging Face. The files are 1- to 2-bit quantisations:
the smallest that exist, and the most damaged. IST Austria's GSQ-RCO quantisations report
95% of the full Qwen4's benchmark average at 2.75 bits, and 98 to 101% from 3.25 bits up.
For DeepSeek-V4.1-Flash (version 1017) they report 98.7% at 1.75 bits. Those figures are the publisher's;
Waystone has not measured them.

On a phone with about 1.5 GB for the page, only Qwen4's every-token weights come near
fitting. For the others, most of those weights would have to be read from storage again
for every token.

## 3. What was built and measured: experts read from storage

`engine/llama-expert-pager.patch` lets llama.cpp keep a mixture-of-experts model's experts
in the model files. It reads the ones each token needs into a cache of a fixed size, using
the processor alone. Upstream llama.cpp's cache works only with a GPU.
`engine/README.md` describes it. Qwen4's 10.7 GiB n-gram table stays in the file as well,
and each token reads only its rows.

Qwen4-35B-A3B (unsloth UD-IQ2_XXS, 22.3 GB). The machine is the project's 4-core Xeon with
no GPU (`MEASUREMENTS.md`, section 1). The question was "Explain why the sum of the first n
odd numbers is n squared", with 96 tokens out, temperature 0 and 4 threads. The files were
in the operating system's cache, so these reads came from memory, not from the disk.

| Expert cache | Writing, warm | Reading the prompt, warm | Experts found in the cache | Read per token | Memory used |
|---|---|---|---|---|---|
| Whole model in memory, no patch | 6.65 tokens/s | 23.3 tokens/s | | | 22 GB mapped |
| 256 MiB (388 MiB allocated: 16-token batches need at least that) | 5.52 tokens/s | 12.9 tokens/s | 20% | 228 MB | 2,897 MiB |
| 512 MiB | 5.98 tokens/s | 13.5 tokens/s | 52% | 141 MB | 3,039 MiB |
| 1 GiB | 5.43 tokens/s | 12.5 tokens/s | 70% | 88 MB | 3,531 MiB |

- **Same answer.** At every cache size the answer was word for word the one the
  unpatched build gave with the whole model in memory.
- **Memory with the 256 MiB cache:**
  - 2,008 MiB of weights stay in memory: attention 776, other dense layers 457, output
    layer 338, token table 273 and shared expert 128 MiB.
  - The expert cache takes 388 MiB.
  - The conversation state takes 163 MiB, for 4,096 tokens.
- **Fewer threads,** with the 512 MiB cache:

| Threads | Writing | Reading the prompt |
|---|---|---|
| 1 | 2.06 tokens/s | 5.25 tokens/s |
| 2 | 3.68 tokens/s | 8.59 tokens/s |

So a 35-billion-parameter model whose file is 22 GB answers at 5.5 tokens/s on this machine
in about 3 GB of memory. On a computer that is usable now. The desktop app does not use the
patch yet.

### In the browser

The same patch, with `engine/wllama-pager.patch`, runs in wllama, the web app's engine. Test:
Chromium (headless) on this machine, the Chrome build (JSPI), 4 threads, cross-origin isolated.
The two 11 GB files went into a file input. The page built the 13 parts of
`gguf-resplit.ts` from header bytes and slices of those files, copying nothing. wllama loaded
them with `moe_disk`, a 512 MiB expert cache and 16-token batches. Prompt: "Explain in three
sentences why the sky is blue.", greedy, thinking off. The script is `ui/e2e/web-big-moe.mts`;
the log is `eval/results/web-qwen4-pager-chromium.log`.

| | Result |
|---|---|
| Parts accepted by the loader | 13 of 13 |
| Loading | 64.5 s |
| First token | 145 s |
| Writing | about 15 s per token |
| Peak memory of all browser processes | 4,063 MiB |
| Answer, 16 tokens | "The sky is blue because sunlight, which contains all colors of the visible spectrum," |

- **It works, and it is the right model's answer.** A 57-billion-parameter model ran in a
  browser's 32-bit WebAssembly. Its experts and n-gram table were read from the files as
  needed.
- **The speed is this machine's disk, not the engine.** The section 3 runs had the 22 GB
  files in the operating system's cache. Here the browser and another job competed for this
  machine's 16 GB of memory, so the expert reads went to the disk. The disk reads about
  5 MB/s in random 1 MB reads, and at about 140 MB a token that alone is about 15 to 30 s.
- **Batched reads were tried.** One read per expert piece became one batch per layer, read
  in parallel. The answer stayed the same. The speed did not improve, because the disk
  serves parallel reads no faster.
- **The batches are kept,** because they cut the engine's pauses from one per expert piece
  to one per batch, and in Safari's build each pause is costly.
- **Not measured:** an iPhone's own speed. Its storage is far faster than this machine's
  disk. Section 4's projection stands until a phone is measured.

### Layer streaming: one layer of dense weights in memory

The expert cache leaves the dense weights in memory: attention, the shared expert, the
router and the norms, 1.36 GiB for Qwen4. That is more than an iPhone page may use by
itself.

The layer streamer (`engine/README.md`) keeps them in the files too. It reads each layer's
dense weights into one 72 MiB buffer just before the layer runs. Every graph (each token
while writing, each 16-token batch while reading the prompt) reads all 40 layers again.

**The desktop engine on this machine, files in the operating system's cache.** Same
prompt, greedy, 512 MiB expert cache, 4 threads:

| | Experts from storage | Experts and dense layers from storage |
|---|---|---|
| Memory after loading | 3,039 MiB | 1,487 MiB |
| Peak memory | | 1,688 MiB |
| Reading the prompt | 13.5 tokens/s | 7.6 tokens/s |
| Writing | 5.98 tokens/s | 1.92 tokens/s |
| Answer, 32 tokens | | "The sky is blue because sunlight, which contains all colors of the visible spectrum, passes through Earth's atmosphere where tiny gas molecules scatter shorter wavelengths—like blue and" |

- **The answer is the same, word for word.** The first 16 tokens match the experts-only
  engine and the browser runs.
- **What streaming read.** The counters (`LLAMA_LAYER_STREAMER_STATS`): 40 groups,
  1,361 MiB streamed, a 72.3 MiB slot.
- **42 loads per graph, not 40.** One operation of layer 1 runs before layer 0 has
  finished, so layers 0 and 1 are each read twice, about 7% more reading.
- **Read speed.** From the operating system's cache the reads ran at about 7 GB/s; an
  iPhone's storage is about 1.45 GB/s (section 1).

**Safari's engine in Chromium.** Run as an iPhone runs it: the compat build, one thread,
not cross-origin isolated. Same prompt, greedy, 6 tokens:

| | Dense in memory, 512 MiB experts | Streaming, 512 MiB experts | Streaming, 256 MiB asked (388 MiB minimum) |
|---|---|---|---|
| Engine's model buffer in memory | 1,972 MiB | 611 MiB | 611 MiB |
| Expert cache | 531 MiB | 531 MiB | 388 MiB |
| Peak memory of the page's process | 3,528 MiB | 2,280 MiB | 1,928 MiB |
| Peak memory of all browser processes | 4,058 MiB | 2,802 MiB | 2,429 MiB |
| Loading | 20.6 s | 24.0 s | 27.1 s |
| First token | 67.8 s | 89.5 s | 89.9 s |
| Answer | "The sky is blue because sunlight" | the same | the same |

- **Speed.** A 12-token run wrote at 2.8 s per token with the dense weights in memory and
  6.7 s per token streaming.
- **Why streaming was slower here.** In this test every read goes through a slice of a
  file the user picked, which the browser copies into JavaScript memory first. The app
  reads its own storage (OPFS) straight into the engine's memory. That path was not
  measured with Qwen4: this machine has no room for a 22 GB copy.
- **What fills the 1,928 MiB process.** About 1.19 GB is the engine's own memory:
  - the model buffer, 611 MiB (the token table, 273 MiB, and the output head, 333 MiB);
  - the expert cache, 388 MiB: its pools must hold the 128 distinct experts a 16-token
    batch can choose in one layer;
  - the streaming buffer, 72 MiB;
  - the conversation state, 113 MiB.

  The rest is the browser page, the compiled engine and the copies of those reads.

Logs and counters:
- Safari's engine runs: `eval/results/web-qwen4-run-compat-1t.log` and
  `web-qwen4-run-compat-1t-stream.log` (12 tokens), and `web-qwen4-mem-*.log` and
  `web-qwen4-mem2-s1-c256.log` (memory);
- the desktop counters: `eval/results/native-qwen4-layer-streamer-stats.json` and
  `native-qwen4-layer-streamer-pager-stats.json`.

## 4. Projection for the iPhone

**The browser's speed relative to native.** The same 0.8B model was measured on this
machine, in the browser engine (`docs/WEB.md`) and natively (llama-bench, same day as the
measurements above):

| | Native | Browser, main build | Browser, Safari's compat build |
|---|---|---|---|
| Writing | 9.94 (1 thread), 18.3 (2 threads) tokens/s | 12.6 tokens/s on 2 threads: 0.69 of native | 4.3 tokens/s on 1 thread: 0.43 of native |
| Reading the prompt | 111.6 (1 thread), 210.3 (2 threads) tokens/s | 28 to 29 tokens/s: 0.14 of native | 9.2 to 9.9 tokens/s: 0.085 of native |

**Qwen4 in Safari's compat build, one thread:**
- **Writing:** 2.06 × 0.43 ≈ 0.9 tokens/s on one core of this machine. One iPhone 14 Pro
  core may be faster; that is not measured.
- **Reading from storage:** with a cache of about 256 MB, each token reads about 0.23 GB,
  about 0.16 s at 1.45 GB/s.
- **Altogether:** about one token per second.
- **Reading the prompt:** 5.25 × 0.085 ≈ 0.45 tokens/s, so a 150-token prompt waits about
  five minutes. Saving the processed system prompt would leave only each new message to
  read.

**The other five, if the engine could stream their weights.** Each token reads everything
that does not stay in memory: the every-token weights minus about 1 GB kept, plus the
experts. Computing takes about 0.55 s per GB of weights: Qwen4's projected 1.13 s per token
for its 2.07 GB, scaled by size. That is crude.

| Model | Storage on the phone | Read per token | Seconds per token |
|---|---|---|---|
| Qwen4-35B-A3B | 22 GB | 0.23 GB | about 1.1 to 1.3 |
| Qwen3.8-27B | 6.2 GB | 4.8 GB | about 3 to 7 |
| DeepSeek-V4.1-Flash | 121 to 233 GB | 7.2 GB | about 5 to 9 |
| GLM-5.3-Flash | 93 GB | 7.5 GB | about 5 to 10 |
| MiniMax-M3 | 129 GB | 11.8 GB | about 8 to 15 |
| GLM-5.3 | 217 GB | 20 GB | about 14 to 25 |

The low end assumes reading and computing overlap fully; the high end adds them. Speculative
decoding checks several drafted tokens with one read of the weights, so it saves reading,
but each checked token still costs the computing, which is already 3 to 12 s per token.

## 5. What it would take on the iPhone

**Qwen4-35B-A3B.** Steps 1 to 3 are done and tested in Chromium (section 3):

1. Done: the patch is ported to the llama.cpp inside wllama, Waystone's browser engine, and
   its file reads are batched (`engine/wllama-pager.patch`).
2. Done: `ui/src/local/gguf-resplit.ts` plans parts under 1.9 GiB, each with a new header,
   from byte ranges of the original files. It is not yet wired into the app's download.
3. Done, differently from the first plan: the n-gram table is cut into 13 row ranges of
   about 0.85 GiB, not 16 tables by hash head. Row ranges need no change to the hashing.
4. Done: what stays in memory went from 2.0 GB to about 1.2 GB with the layer streamer,
   not by storing fewer bits. The page's process still peaked at 1.93 GB in Chromium.
   Next:
   - read the token table by rows (saves 273 MiB);
   - smaller batches while reading the prompt, which lets the expert cache shrink;
   - measure the app's own storage path, which skips the copies.
5. Save the processed system prompt.
6. Download 22 GB into the browser's storage. Safari allows a site a share of the disk, so
   the phone needs that much free space.

**Qwen3.8-27B and the four large models** need what is now built:
- the expert cache, for the four mixtures of experts;
- the layer streamer, for everything else, Qwen3.8-27B's dense layers included.

Memory then holds one layer, the token table and the output head. What stops them is
storage and computing:
- **Storage:** 93 to 233 GB for the four large ones.
- **Time:** every token computes 3 to 12 times Qwen4's active weights, about 3 to 25 seconds
  per token by section 4.

The streamer reads a layer when the graph reaches it. Reading the next layer while the
current one computes is not built. On a computer with enough
memory for their every-token weights (6 to 15 GB) and a fast SSD, the expert patch of
section 3 is the approach that applies. This machine has about 8 GB of free disk, so none
of their files could be tried here.

## Sources

- WebKit bug 277848 and its mailing-list copy, on the memory a Safari page may use on an
  iPhone: https://bugs.webkit.org/show_bug.cgi?id=277848,
  https://lists.webkit.org/pipermail/webkit-unassigned/2024-August/1177964.html
- 64-bit WebAssembly memory in Safari: https://caniuse.com/wf-wasm-memory64
- iPhone 15 Pro Max storage speed (Jazz Disk Bench), as reported:
  https://wccftech.com/galaxy-s24-ultra-storage-speeds-up-to-75-percent-faster-than-iphone-15-pro-max/amp/
- Model sizes, licences and parameter counts: the models' Hugging Face pages and the GGUF
  headers of `unsloth/*-GGUF` and `ISTA-DASLab/*-GSQ-RCO-GGUF`.
