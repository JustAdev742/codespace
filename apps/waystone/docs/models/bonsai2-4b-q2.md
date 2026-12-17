# Cobble Ternary

<!-- Written by eval/model_cards.py from models/catalog.json and eval/results. Edit those, not this file. -->

A 4B model in a 1.2 GB download for devices short on storage or RAM.

| | |
|---|---|
| Waystone name | Cobble Ternary |
| Tier | Cobble: laptops and large phones |
| Based on | [Qwen/Qwen3.5-4B](https://huggingface.co/Qwen/Qwen3.5-4B), made by PrismML (ternary re-training of Qwen3.5-4B) |
| File | [`Ternary-Bonsai-2-4B-Q2_0.gguf`](https://huggingface.co/prism-ml/Ternary-Bonsai-2-4B-gguf/blob/50ebba61be85e5be07e8083db468ace0fc1bac43/Ternary-Bonsai-2-4B-Q2_0.gguf), packaged by PrismML, revision `50ebba61be85` |
| Quantisation | Q2_0 (ternary weights) |
| Licence | Apache-2.0 (the licence of the weights, set by their publisher) |
| Parameters | 4B |
| Architecture | Qwen3.5 hybrid transformer (gated linear-attention layers with full attention every fourth layer), text + optional vision projector; weights constrained to {-1, 0, +1} |
| Context window | up to 262,144 tokens; Waystone starts it at 8,192 |
| Download | 1.21 GB, SHA-256 `64a5183b44921bdb5ac4a6f5f92007821d6ebe5c66997d3c147fd214ab9433d4` |
| Memory needed | about 1.6 GB at the starting context (weights, context and working space; the app's own estimate) |
| Can do | tools, thinking, json |

Downloads are in GB of 10^9 bytes, as the hosting site lists them; memory is in GB of 2^30 bytes, as operating systems report it.

## What Waystone did, and did not do

Waystone did not train, fine-tune, merge or otherwise change this model. Cobble Ternary is Waystone's name for the file above, used as PrismML published it. The app downloads that exact revision, refuses the file unless its SHA-256 matches the one on this card, and runs it with llama.cpp on the device.

What Waystone adds is the work around the model: choosing which installed model answers each request, checking answers it can check (running code against tests, redoing arithmetic, checking formats and quoted sources), sending failed answers back for repair or on to a larger model, and retrieval from the user's own files. None of that changes the weights, and none of it sends anything off the device.

## Measured on Waystone's test machine

Four CPU cores of a cloud Xeon, 16 GB of memory, no graphics card. These are the model's own answers ("direct": no Waystone checks), graded by the evaluation suite in `eval/`; `docs/MEASUREMENTS.md` has the method and the comparisons.

| Date | Tasks | Setting | Solved | By category | Median time per task | Writing speed |
|---|---|---|---|---|---|---|
| 2026-12-17 | Trail | direct (no thinking) | 70/101 | reason 9/14, math 8/12, code 6/14, debug 5/8, instruct 6/12, extract 4/6, tools 8/8, longdoc 9/11, context 6/6, uncertain 9/10 | 22 s | 7.3 tokens/s |

Raw results: `eval/results/bonsai2-4b-q2-direct.jsonl`.

## Limits

- Small open models make mistakes that frontier models do not, and they state wrong things as confidently as right ones. Check anything that matters.
- It knows only what was in its training data, up to its publisher's cut-off. It cannot browse.
- Every number on this card comes from one machine; a phone or a laptop with a graphics card will be slower or faster.

## Attribution

Cobble Ternary is based on Qwen/Qwen3.5-4B by PrismML (ternary re-training of Qwen3.5-4B), used under the Apache-2.0 licence; the file was prepared by PrismML. Waystone is not affiliated with or endorsed by them, and the model's name belongs to its owner. Read the publisher's own model card for the training data, intended uses and any usage policy that comes with the weights.
