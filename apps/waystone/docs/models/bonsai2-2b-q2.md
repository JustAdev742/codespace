# Pebble Ternary

<!-- Written by eval/model_cards.py from models/catalog.json and eval/results. Edit those, not this file. -->

A 2B model in a 0.55 GB download. Slower to read long prompts on today's CPU kernels.

| | |
|---|---|
| Waystone name | Pebble Ternary |
| Tier | Pebble: phones and small tablets |
| Based on | [Qwen/Qwen3.5-2B](https://huggingface.co/Qwen/Qwen3.5-2B), made by PrismML (ternary re-training of Qwen3.5-2B) |
| File | [`Ternary-Bonsai-2-2B-Q2_0.gguf`](https://huggingface.co/prism-ml/Ternary-Bonsai-2-2B-gguf/blob/a6032a5089ac27e96be3a80c7b42d1ad0bd89887/Ternary-Bonsai-2-2B-Q2_0.gguf), packaged by PrismML, revision `a6032a5089ac` |
| Quantisation | Q2_0 (ternary weights) |
| Licence | Apache-2.0 (the licence of the weights, set by their publisher) |
| Parameters | 2B |
| Architecture | Qwen3.5 hybrid transformer (gated linear-attention layers with full attention every fourth layer), text + optional vision projector; weights constrained to {-1, 0, +1} |
| Context window | up to 262,144 tokens; Waystone starts it at 8,192 |
| Download | 0.55 GB, SHA-256 `c2893fa6f951daee8b7263d5f49b455e57989ef56417a22125b03566dc560650` |
| Memory needed | about 0.8 GB at the starting context (weights, context and working space; the app's own estimate) |
| Can do | tools, thinking, json |

Downloads are in GB of 10^9 bytes, as the hosting site lists them; memory is in GB of 2^30 bytes, as operating systems report it.

## What Waystone did, and did not do

Waystone did not train, fine-tune, merge or otherwise change this model. Pebble Ternary is Waystone's name for the file above, used as PrismML published it. The app downloads that exact revision, refuses the file unless its SHA-256 matches the one on this card, and runs it with llama.cpp on the device.

What Waystone adds is the work around the model: choosing which installed model answers each request, checking answers it can check (running code against tests, redoing arithmetic, checking formats and quoted sources), sending failed answers back for repair or on to a larger model, and retrieval from the user's own files. None of that changes the weights, and none of it sends anything off the device.

## Measured on Waystone's test machine

Four CPU cores of a cloud Xeon, 16 GB of memory, no graphics card. These are the model's own answers ("direct": no Waystone checks), graded by the evaluation suite in `eval/`; `docs/MEASUREMENTS.md` has the method and the comparisons.

Nothing yet. Until it has been measured here, the app treats this model's accuracy as unknown and estimates its speed from its size.

## Limits

- Small open models make mistakes that frontier models do not, and they state wrong things as confidently as right ones. Check anything that matters.
- It knows only what was in its training data, up to its publisher's cut-off. It cannot browse.
- Every number on this card comes from one machine; a phone or a laptop with a graphics card will be slower or faster.

## Attribution

Pebble Ternary is based on Qwen/Qwen3.5-2B by PrismML (ternary re-training of Qwen3.5-2B), used under the Apache-2.0 licence; the file was prepared by PrismML. Waystone is not affiliated with or endorsed by them, and the model's name belongs to its owner. Read the publisher's own model card for the training data, intended uses and any usage policy that comes with the weights.
