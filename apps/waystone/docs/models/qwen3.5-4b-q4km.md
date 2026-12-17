# Cobble

<!-- Written by eval/model_cards.py from models/catalog.json and eval/results. Edit those, not this file. -->

Laptop model: stronger reasoning and coding, longer documents.

| | |
|---|---|
| Waystone name | Cobble |
| Tier | Cobble: laptops and large phones |
| Based on | [Qwen/Qwen3.5-4B](https://huggingface.co/Qwen/Qwen3.5-4B), made by Alibaba Cloud (Qwen team) |
| File | [`Qwen3.5-4B-Q4_K_M.gguf`](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/blob/e87f176479d0855a907a41277aca2f8ee7a09523/Qwen3.5-4B-Q4_K_M.gguf), packaged by Unsloth, revision `e87f176479d0` |
| Quantisation | Q4_K_M |
| Licence | Apache-2.0 (the licence of the weights, set by their publisher) |
| Parameters | 4B |
| Architecture | Qwen3.5 hybrid transformer (gated linear-attention layers with full attention every fourth layer), text + optional vision projector |
| Context window | up to 262,144 tokens; Waystone starts it at 8,192 |
| Download | 2.74 GB, SHA-256 `00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4` |
| Memory needed | about 3.0 GB at the starting context (weights, context and working space; the app's own estimate) |
| Can do | tools, thinking, json |

Downloads are in GB of 10^9 bytes, as the hosting site lists them; memory is in GB of 2^30 bytes, as operating systems report it.

## What Waystone did, and did not do

Waystone did not train, fine-tune, merge or otherwise change this model. Cobble is Waystone's name for the file above, used as Unsloth published it. The app downloads that exact revision, refuses the file unless its SHA-256 matches the one on this card, and runs it with llama.cpp on the device.

What Waystone adds is the work around the model: choosing which installed model answers each request, checking answers it can check (running code against tests, redoing arithmetic, checking formats and quoted sources), sending failed answers back for repair or on to a larger model, and retrieval from the user's own files. None of that changes the weights, and none of it sends anything off the device.

## Measured on Waystone's test machine

Four CPU cores of a cloud Xeon, 16 GB of memory, no graphics card. These are the model's own answers ("direct": no Waystone checks), graded by the evaluation suite in `eval/`; `docs/MEASUREMENTS.md` has the method and the comparisons.

| Date | Tasks | Setting | Solved | By category | Median time per task | Writing speed |
|---|---|---|---|---|---|---|
| 2026-12-16 | Trail | direct (no thinking) | 76/101 | reason 11/14, math 6/12, code 9/14, debug 6/8, instruct 7/12, extract 5/6, tools 7/8, longdoc 10/11, context 6/6, uncertain 9/10 | 23 s | 5.5 tokens/s |

Raw results: `eval/results/q35-4b-q4km-direct.jsonl`.

On-device calibration, which the router learns from: 57 of 62 right (code 11/14, debug 10/10, extract 6/6, factual 4/4, grounded 6/6, instruct 4/6, math 6/6, reason 6/6, tools 4/4). Calibration runs the model through Waystone's checks, so it measures something different from the table above.

## Limits

- Small open models make mistakes that frontier models do not, and they state wrong things as confidently as right ones. Check anything that matters.
- It knows only what was in its training data, up to its publisher's cut-off. It cannot browse.
- Every number on this card comes from one machine; a phone or a laptop with a graphics card will be slower or faster.

## Attribution

Cobble is based on Qwen/Qwen3.5-4B by Alibaba Cloud (Qwen team), used under the Apache-2.0 licence; the file was prepared by Unsloth. Waystone is not affiliated with or endorsed by them, and the model's name belongs to its owner. Read the publisher's own model card for the training data, intended uses and any usage policy that comes with the weights.
