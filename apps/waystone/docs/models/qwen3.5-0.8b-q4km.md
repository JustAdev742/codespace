# Pebble Lite

<!-- Written by eval/model_cards.py from models/catalog.json and eval/results. Edit those, not this file. -->

Smallest starter model. Fast everyday chat on phones with 4 GB of RAM.

| | |
|---|---|
| Waystone name | Pebble Lite |
| Tier | Pebble: phones and small tablets |
| Based on | [Qwen/Qwen3.5-0.8B](https://huggingface.co/Qwen/Qwen3.5-0.8B), made by Alibaba Cloud (Qwen team) |
| File | [`Qwen3.5-0.8B-Q4_K_M.gguf`](https://huggingface.co/unsloth/Qwen3.5-0.8B-GGUF/blob/6ab461498e2023f6e3c1baea90a8f0fe38ab64d0/Qwen3.5-0.8B-Q4_K_M.gguf), packaged by Unsloth, revision `6ab461498e20` |
| Quantisation | Q4_K_M |
| Licence | Apache-2.0 (the licence of the weights, set by their publisher) |
| Parameters | 0.8B |
| Architecture | Qwen3.5 hybrid transformer (gated linear-attention layers with full attention every fourth layer), text + optional vision projector |
| Context window | up to 262,144 tokens; Waystone starts it at 4,096 |
| Download | 0.53 GB, SHA-256 `bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517` |
| Memory needed | about 0.8 GB at the starting context (weights, context and working space; the app's own estimate) |
| Can do | tools, thinking, json |

Downloads are in GB of 10^9 bytes, as the hosting site lists them; memory is in GB of 2^30 bytes, as operating systems report it.

## What Waystone did, and did not do

Waystone did not train, fine-tune, merge or otherwise change this model. Pebble Lite is Waystone's name for the file above, used as Unsloth published it. The app downloads that exact revision, refuses the file unless its SHA-256 matches the one on this card, and runs it with llama.cpp on the device.

What Waystone adds is the work around the model: choosing which installed model answers each request, checking answers it can check (running code against tests, redoing arithmetic, checking formats and quoted sources), sending failed answers back for repair or on to a larger model, and retrieval from the user's own files. None of that changes the weights, and none of it sends anything off the device.

## Measured on Waystone's test machine

Four CPU cores of a cloud Xeon, 16 GB of memory, no graphics card. These are the model's own answers ("direct": no Waystone checks), graded by the evaluation suite in `eval/`; `docs/MEASUREMENTS.md` has the method and the comparisons.

| Date | Tasks | Setting | Solved | By category | Median time per task | Writing speed |
|---|---|---|---|---|---|---|
| 2026-12-16 | Trail | direct (no thinking) | 34/101 | reason 2/14, math 2/12, code 1/14, debug 2/8, instruct 1/12, extract 4/6, tools 7/8, longdoc 4/11, context 3/6, uncertain 8/10 | 2 s | 21.6 tokens/s |

Raw results: `eval/results/q35-0.8b-q4km-direct.jsonl`.

On-device calibration, which the router learns from: 20 of 62 right (code 1/14, debug 0/10, extract 4/6, factual 3/4, grounded 3/6, instruct 0/6, math 2/6, reason 3/6, tools 4/4). Calibration runs the model through Waystone's checks, so it measures something different from the table above.

## Limits

- Small open models make mistakes that frontier models do not, and they state wrong things as confidently as right ones. Check anything that matters.
- It knows only what was in its training data, up to its publisher's cut-off. It cannot browse.
- Every number on this card comes from one machine; a phone or a laptop with a graphics card will be slower or faster.

## Attribution

Pebble Lite is based on Qwen/Qwen3.5-0.8B by Alibaba Cloud (Qwen team), used under the Apache-2.0 licence; the file was prepared by Unsloth. Waystone is not affiliated with or endorsed by them, and the model's name belongs to its owner. Read the publisher's own model card for the training data, intended uses and any usage policy that comes with the weights.
