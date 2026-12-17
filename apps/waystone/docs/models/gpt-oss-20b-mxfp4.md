# Flint

<!-- Written by eval/model_cards.py from models/catalog.json and eval/results. Edit those, not this file. -->

Coding and maths model for machines with 16 GB of memory: OpenAI's open-weight gpt-oss-20b, 21B parameters of which 3.6B work on each token. On Waystone's 22 coding and debugging tasks it solved 20, on four CPU cores without a graphics card. It always reasons before it answers; Waystone chooses how hard. Use is also subject to OpenAI's gpt-oss usage policy.

| | |
|---|---|
| Waystone name | Flint |
| Tier | Boulder: desktops and gaming PCs |
| Based on | [openai/gpt-oss-20b](https://huggingface.co/openai/gpt-oss-20b), made by OpenAI |
| File | [`gpt-oss-20b-MXFP4.gguf`](https://huggingface.co/ggml-org/gpt-oss-20b-GGUF/blob/41e8a94d15d62070b36cf4553a0250717ecf46b8/gpt-oss-20b-MXFP4.gguf), packaged by ggml-org, revision `41e8a94d15d6` |
| Quantisation | MXFP4 (experts) with 8-bit attention, as published |
| Licence | Apache-2.0 (the licence of the weights, set by their publisher) |
| Parameters | 20.9B in total, about 3.6B active for each token (mixture of experts) |
| Architecture | Mixture-of-experts transformer: 24 layers, 32 experts with 4 active per token, attention alternating between full and a 128-token sliding window |
| Context window | up to 131,072 tokens; Waystone starts it at 8,192 |
| Download | 12.11 GB, SHA-256 `27cd6c432c7672cb812a92f611cf3ba7bbc35928262bb1e1253ff4ee6ae35901` |
| Memory needed | about 11.7 GB at the starting context (weights, context and working space; the app's own estimate) |
| Can do | tools, thinking, json |

Downloads are in GB of 10^9 bytes, as the hosting site lists them; memory is in GB of 2^30 bytes, as operating systems report it.

## What Waystone did, and did not do

Waystone did not train, fine-tune, merge or otherwise change this model. Flint is Waystone's name for the file above, used as ggml-org published it. The app downloads that exact revision, refuses the file unless its SHA-256 matches the one on this card, and runs it with llama.cpp on the device.

What Waystone adds is the work around the model: choosing which installed model answers each request, checking answers it can check (running code against tests, redoing arithmetic, checking formats and quoted sources), sending failed answers back for repair or on to a larger model, and retrieval from the user's own files. None of that changes the weights, and none of it sends anything off the device.

## Measured on Waystone's test machine

Four CPU cores of a cloud Xeon, 16 GB of memory, no graphics card. These are the model's own answers ("direct": no Waystone checks), graded by the evaluation suite in `eval/`; `docs/MEASUREMENTS.md` has the method and the comparisons.

| Date | Tasks | Setting | Solved | By category | Median time per task | Writing speed |
|---|---|---|---|---|---|---|
| 2026-12-17 | Trail | reasoning effort low | 20/22 | code 12/14, debug 8/8 | 59 s | 5.0 tokens/s |

Raw results: `eval/results/gpt-oss-20b-mxfp4-low.jsonl`.

On-device calibration, which the router learns from: 60 of 62 right (code 14/14, debug 9/10, extract 6/6, factual 4/4, grounded 6/6, instruct 6/6, math 6/6, reason 5/6, tools 4/4). Calibration runs the model through Waystone's checks, so it measures something different from the table above.

## Limits

- Small open models make mistakes that frontier models do not, and they state wrong things as confidently as right ones. Check anything that matters.
- It knows only what was in its training data, up to its publisher's cut-off. It cannot browse.
- Every number on this card comes from one machine; a phone or a laptop with a graphics card will be slower or faster.

## Attribution

Flint is based on openai/gpt-oss-20b by OpenAI, used under the Apache-2.0 licence; the file was prepared by ggml-org. Waystone is not affiliated with or endorsed by them, and the model's name belongs to its owner. Read the publisher's own model card for the training data, intended uses and any usage policy that comes with the weights.
