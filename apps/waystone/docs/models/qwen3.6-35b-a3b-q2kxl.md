# Boulder MoE

<!-- Written by eval/model_cards.py from models/catalog.json and eval/results. Edit those, not this file. -->

Coding model for machines with 16 GB of memory: Qwen3.6-35B-A3B, 35B parameters of which about 3B work on each token, in a 12.3 GB file. On Waystone's 22 coding and debugging tasks it solved 21, writing 6.8 tokens a second on four CPU cores without a graphics card.

| | |
|---|---|
| Waystone name | Boulder MoE |
| Tier | Boulder: desktops and gaming PCs |
| Based on | [Qwen/Qwen3.6-35B-A3B](https://huggingface.co/Qwen/Qwen3.6-35B-A3B), made by Alibaba Cloud (Qwen team) |
| File | [`Qwen3.6-35B-A3B-UD-Q2_K_XL.gguf`](https://huggingface.co/unsloth/Qwen3.6-35B-A3B-GGUF/blob/a483e9e6cbd595906af30beda3187c2663a1118c/Qwen3.6-35B-A3B-UD-Q2_K_XL.gguf), packaged by Unsloth, revision `a483e9e6cbd5` |
| Quantisation | UD-Q2_K_XL (Unsloth dynamic 2-bit, important layers kept at higher precision) |
| Licence | Apache-2.0 (the licence of the weights, set by their publisher) |
| Parameters | 35B in total, about 3B active for each token (mixture of experts) |
| Architecture | Qwen3.6 mixture-of-experts transformer, 35B total with about 3B active per token |
| Context window | up to 262,144 tokens; Waystone starts it at 8,192 |
| Download | 12.29 GB, SHA-256 `96b9c0af5c77a4ecaabe3983175112b5ece763261c1ece12b2494b692a70dad7` |
| Memory needed | about 12.1 GB at the starting context (weights, context and working space; the app's own estimate) |
| Can do | tools, thinking, json |

Downloads are in GB of 10^9 bytes, as the hosting site lists them; memory is in GB of 2^30 bytes, as operating systems report it.

## What Waystone did, and did not do

Waystone did not train, fine-tune, merge or otherwise change this model. Boulder MoE is Waystone's name for the file above, used as Unsloth published it. The app downloads that exact revision, refuses the file unless its SHA-256 matches the one on this card, and runs it with llama.cpp on the device.

What Waystone adds is the work around the model: choosing which installed model answers each request, checking answers it can check (running code against tests, redoing arithmetic, checking formats and quoted sources), sending failed answers back for repair or on to a larger model, and retrieval from the user's own files. None of that changes the weights, and none of it sends anything off the device.

## Measured on Waystone's test machine

Four CPU cores of a cloud Xeon, 16 GB of memory, no graphics card. These are the model's own answers ("direct": no Waystone checks), graded by the evaluation suite in `eval/`; `docs/MEASUREMENTS.md` has the method and the comparisons.

| Date | Tasks | Setting | Solved | By category | Median time per task | Writing speed |
|---|---|---|---|---|---|---|
| 2026-12-17 | Trail | direct (no thinking) | 21/22 | code 13/14, debug 8/8 | 29 s | 6.8 tokens/s |

Raw results: `eval/results/q36-35b-a3b-q2kxl-direct.jsonl`.

## Limits

- Small open models make mistakes that frontier models do not, and they state wrong things as confidently as right ones. Check anything that matters.
- It knows only what was in its training data, up to its publisher's cut-off. It cannot browse.
- Every number on this card comes from one machine; a phone or a laptop with a graphics card will be slower or faster.

## Attribution

Boulder MoE is based on Qwen/Qwen3.6-35B-A3B by Alibaba Cloud (Qwen team), used under the Apache-2.0 licence; the file was prepared by Unsloth. Waystone is not affiliated with or endorsed by them, and the model's name belongs to its owner. Read the publisher's own model card for the training data, intended uses and any usage policy that comes with the weights.
