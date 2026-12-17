# Waystone models

Waystone does not ship language-model weights of its own, and **no model weights were
trained by this project** for this milestone. Each tier is a role (`docs/ARCHITECTURE.md`,
section 3) filled by an open-weight model that is downloaded unmodified from its publisher's
or packager's repository, pinned to a repository revision and a SHA-256, and credited by name
wherever it appears. Section 5 lists the models this project plans to train, and marks every
one of them as planned.

Units: downloads are in GB of 10^9 bytes, as the hosting site lists them; memory is in GB of
2^30 bytes, as operating systems report it.

## 1. The catalog

All entries are Apache-2.0 and need no sign-up to download. The catalog is
`models/catalog.json`; `waystone models list` shows it with this device's fit and speed.
Every model also has a card in `docs/models/`, written from the catalog and the measured
results by `eval/model_cards.py`: what it is based on, who made it, its file and checksum,
and what was measured here.

| Tier | Model | Publisher (packager) | Parameters | Architecture | Context: max / default | Download | Memory it needs | Status here |
|---|---|---|---|---|---|---|---|---|
| Pebble Lite | Qwen3.5-0.8B, Q4_K_M | Alibaba Qwen team (Unsloth) | 0.8B | Hybrid transformer: gated linear-attention layers, full attention every fourth layer | 262k / 4k | 0.53 GB | 0.8 GB | Trail, calibration, speed |
| Pebble | Qwen3.5-2B, Q4_K_M | Alibaba Qwen team (Unsloth) | 2B | As above | 262k / 8k | 1.28 GB | 1.5 GB | Trail, calibration, speed |
| Pebble Ternary | Ternary Bonsai 2 2B, Q2_0 | PrismML (ternary re-training of Qwen3.5-2B) | 2B | As above, weights in {-1, 0, +1} | 262k / 8k | 0.55 GB | 0.8 GB | Speed only |
| Cobble | Qwen3.5-4B, Q4_K_M | Alibaba Qwen team (Unsloth) | 4B | As Pebble | 262k / 8k | 2.74 GB | 3.0 GB | Trail, calibration, speed |
| Cobble Ternary | Ternary Bonsai 2 4B, Q2_0 | PrismML | 4B | Ternary | 262k / 8k | 1.21 GB | 1.6 GB | Speed only |
| Boulder | Qwen3.5-9B, Q4_K_M | Alibaba Qwen team (Unsloth) | 9B | As Pebble | 262k / 8k | 5.68 GB | 5.8 GB | Speed only |
| Boulder Ternary | Ternary Bonsai 2 9B, Q2_0 | PrismML | 9B | Ternary | 262k / 8k | 2.56 GB | 2.9 GB | Speed only |
| Flint | gpt-oss-20b, MXFP4 | OpenAI (ggml-org) | 21B, 3.6B active per token | Mixture of experts: 24 layers, 32 experts with 4 active per token, attention alternating between full and a 128-token window; always reasons, at an effort level Waystone sets | 131k / 8k | 12.11 GB | 11.7 GB | Trail code and debugging, speed |
| Boulder MoE | Qwen3.6-35B-A3B, UD-Q2_K_XL | Alibaba Qwen team (Unsloth) | 35B, about 3B active per token | Mixture of experts, same family as Summit MoE, in Unsloth's dynamic 2-bit file | 262k / 8k | 12.29 GB | 12.1 GB | Trail code and debugging, speed |
| Summit Ternary | Ternary Bonsai 2.5 27B, Q2_0 | PrismML (ternary re-training of Qwen3.8-27B) | 27B | Dense transformer, ternary | 262k / 8k | 7.67 GB | 7.8 GB or more | Catalogued only |
| Summit | Qwen3.8-27B, UD-Q4_K_M | Alibaba Qwen team (Unsloth) | 27B | Dense transformer | 262k / 8k | 16.56 GB | 16.0 GB or more | Catalogued only |
| Summit MoE | Qwen3.6-35B-A3B, UD-Q4_K_M | Alibaba Qwen team (Unsloth) | 35B, about 3B active per token | Mixture of experts | 262k / 8k | 22.13 GB | 21.2 GB or more | Catalogued only |
| Quarry Embeddings | EmbeddingGemma 2, Q8_0 | Google (ggml-org) | 0.3B | Text-embedding encoder | 2k / 2k | 0.31 GB | 0.6 GB | Used by retrieval tests |

"Memory it needs" is Waystone's own estimate at the default context window: the weights plus
the memory each token of context takes, plus 250 MB of overhead. For the three Summit models
the catalog does not yet record the memory per token, so Waystone assumes 48 KB per token, and
the real figure may be higher, hence "or more". On a graphics card the same figure is the video
memory needed; nothing has been measured on one.

"Trail, calibration, speed" means the model went through the evaluation suite and the
on-device calibration and its speed was measured (`docs/MEASUREMENTS.md`). "Trail code and
debugging" means only those 22 tasks (section 4.1 there). "Speed only"
models were downloaded and timed but not evaluated for accuracy. "Catalogued only" models are
listed with their publisher's facts; the larger ones do not fit the 16 GB test machine.

## 2. Speed on the test machine

Four virtual Xeon cores, no graphics card, weights memory-mapped, 4 threads:

| Model | Writing | Reading the prompt | Load time | Source |
|---|---|---|---|---|
| Qwen3.5-0.8B Q4_K_M | 30.1 tokens/s | 337 tokens/s | 1.6 s | `waystone measure`, quiet machine |
| Qwen3.5-2B Q4_K_M | 14.5 tokens/s | 159 tokens/s | 1.2 s | `waystone measure`, quiet machine |
| Qwen3.5-4B Q4_K_M | 6.8 tokens/s | 71 tokens/s | 1.5 s | `waystone measure`, quiet machine |

The other models' rows are added when they have been re-measured on the quiet machine; their
earlier timings were taken while the machine was busy (`docs/MEASUREMENTS.md`, section 2.1).
Until a model has run on a device, Waystone shows an estimate marked with "~", from the
speed predictor in `docs/ARCHITECTURE.md` section 6.

## 3. Download size by quantisation

Exact sizes from the repositories the catalog pins. The catalog uses Q4_K_M (or Unsloth's
UD-Q4_K_M for the large models), the usual balance of size and quality; any of these files
can be imported instead with `waystone models import`.

| Model | Q3_K_M | Q4_K_M | Q5_K_M | Q6_K | Q8_0 | BF16 |
|---|---|---|---|---|---|---|
| Qwen3.5-0.8B | 0.47 | 0.53 | 0.59 | 0.64 | 0.81 | 1.52 |
| Qwen3.5-2B | 1.11 | 1.28 | 1.44 | 1.57 | 2.01 | 3.78 |
| Qwen3.5-4B | 2.29 | 2.74 | 3.14 | 3.53 | 4.48 | 8.42 |
| Qwen3.5-9B | 4.67 | 5.68 | 6.58 | 7.46 | 9.53 | 17.92 |

| Model | UD-Q3 | UD-Q4_K_M | UD-Q5_K_M | UD-Q6_K | Q8_0 |
|---|---|---|---|---|---|
| Qwen3.8-27B | 13.15 (Q3_K_XL) | 16.56 | 19.87 | 21.98 | 29.05 |
| Qwen3.6-35B-A3B | 16.60 (Q3_K_M) | 22.13 | 26.46 | 29.31 | 36.90 |

| Ternary model | PTQ1_0 | PQ2_0 | Q2_0 (catalog) |
|---|---|---|---|
| Bonsai 2 2B | 0.43 | 0.52 | 0.55 |
| Bonsai 2 4B | 0.95 | 1.15 | 1.21 |
| Bonsai 2 9B | 2.00 | 2.42 | 2.56 |
| Bonsai 2.5 27B | 5.99 | 7.25 | 7.67 |

Image understanding would add a vision projector per model (0.20 GB for 0.8B, 0.67 GB for
2B and 4B, 0.92 GB for 9B, F16). Those files exist upstream; Waystone does not use them yet.

## 4. Strengths and limits, as measured

Accuracy figures are from Trail (`docs/MEASUREMENTS.md`, sections 4 and 5), answering
directly without Waystone's routing or checks.

- **Qwen3.5-0.8B** (34 of 101). Good at tool calls (7 of 8) and at saying it does not know
  (8 of 10). Poor at reasoning (2 of 14), maths (2 of 12) and code (1 of 14). Its job in
  Waystone is fast replies to simple requests, and first attempts that a check can confirm.
- **Qwen3.5-2B** (48 of 101). Better at reasoning (7 of 14) and instructions (6 of 12), still
  weak at code (4 of 14) and long documents (3 of 11).
- **Qwen3.5-4B** (76 of 101). Strong on long documents (10 of 11), conversation context
  (6 of 6) and debugging (6 of 8); the weak spots are maths (6 of 12) and exact instruction
  constraints (7 of 12). Waystone sends written-out arithmetic to its calculator for this
  reason.
- **All three** read long prompts slowly on a CPU (71 to 337 tokens per second here), so a
  long document costs seconds to tens of seconds before the first word.
- **For comparison**, Claude Opus 5.5 solved 99 to 100 of the same 101 tasks. None of these
  models is close to it on maths, code or multi-step reasoning.
- **Ternary models** are half the download of the Q4_K_M files and write at a similar speed,
  but read prompts several times slower with today's CPU kernels, and their accuracy has not
  been measured here.

## 5. Models this project plans to train

None of these exists yet. Each will be described as trained only when it has been, with the
data, the compute and the evaluation that produced it.

| Model | What it is | Size | Training | Data | Compute (estimate) | Licence |
|---|---|---|---|---|---|---|
| Wayfinder classifier | Predicts the kind of task, its difficulty, and whether the first model's answer will pass | 20 to 100 million parameters (a small text encoder) | Supervised fine-tuning | Route cards the device has produced, kept on the device; checks give the labels | CPU, hours | Apache-2.0 |
| Tool and format adapters | Low-rank adapters for Pebble and Cobble: calculator use, repair after a traceback, strict JSON | Rank 16 to 64, tens of MB | Supervised fine-tuning on filtered transcripts | Answers from larger open models (Apache-2.0) that passed Assay's checks: tests run, JSON parses, sums agree. Never outputs of services whose terms forbid training on them | One 24 GB graphics card, 1 to 3 days | Apache-2.0 |
| Grounding verifier | Scores whether an answer is supported by the passages it cites | 100 to 300 million parameters | Supervised fine-tuning | Question, passage and answer triples, with unsupported answers made by perturbing supported ones | One graphics card, about a day | Apache-2.0 |
| Quantised variants | 3-bit and ternary variants of the tiers | As the tier | None unless measurements justify it | Not applicable | Not applicable | As the base model |

The order and the reasoning are in `docs/ARCHITECTURE.md`, section 9. Each adapter or
classifier would be evaluated by the same calibration and Trail runs as the models above,
before and after, on the same devices.

## 6. Runtimes

Waystone runs every model with llama.cpp's `llama-server`, started on the loopback interface
with a per-session key. The same engine covers CPU, Vulkan, Metal and CUDA builds; this
project has measured only the CPU build. The base models are also published by their authors
in safetensors format, which other runtimes (MLX, ONNX Runtime, ExecuTorch, MLC-LLM) can
convert; Waystone does not use those today, and `docs/ARCHITECTURE.md` section 5 explains the
choice.
