# Summit

<!-- Written by eval/model_cards.py from models/catalog.json and eval/results. Edit those, not this file. -->

For 24 GB GPUs or 32 GB of RAM. Catalogued from its publisher's files; not yet measured by this project.

| | |
|---|---|
| Waystone name | Summit |
| Tier | Summit: workstations with a lot of memory |
| Based on | [Qwen/Qwen3.8-27B](https://huggingface.co/Qwen/Qwen3.8-27B), made by Alibaba Cloud (Qwen team) |
| File | [`Qwen3.8-27B-UD-Q4_K_M.gguf`](https://huggingface.co/unsloth/Qwen3.8-27B-GGUF/blob/4af51b3542f775b0a8e4b310bfb3f17e01c306c9/Qwen3.8-27B-UD-Q4_K_M.gguf), packaged by Unsloth, revision `4af51b3542f7` |
| Quantisation | Q4_K_M |
| Licence | Apache-2.0 (the licence of the weights, set by their publisher) |
| Parameters | 27B |
| Architecture | Qwen3.8 27B transformer |
| Context window | up to 262,144 tokens; Waystone starts it at 8,192 |
| Download | 16.56 GB, SHA-256 `1bce504dfecd84153666928a41d8a66706f0158d3a317bc5196b72819d7dc529` |
| Memory needed | about 16.2 GB at the starting context (weights, context and working space; the app's own estimate) |
| Can do | tools, thinking, json |

Downloads are in GB of 10^9 bytes, as the hosting site lists them; memory is in GB of 2^30 bytes, as operating systems report it.

## What Waystone did, and did not do

Waystone did not train, fine-tune, merge or otherwise change this model. Summit is Waystone's name for the file above, used as Unsloth published it. The app downloads that exact revision, refuses the file unless its SHA-256 matches the one on this card, and runs it with llama.cpp on the device.

What Waystone adds is the work around the model: choosing which installed model answers each request, checking answers it can check (running code against tests, redoing arithmetic, checking formats and quoted sources), sending failed answers back for repair or on to a larger model, and retrieval from the user's own files. None of that changes the weights, and none of it sends anything off the device.

## Measured on Waystone's test machine

Four CPU cores of a cloud Xeon, 16 GB of memory, no graphics card. These are the model's own answers ("direct": no Waystone checks), graded by the evaluation suite in `eval/`; `docs/MEASUREMENTS.md` has the method and the comparisons.

Nothing yet. Until it has been measured here, the app treats this model's accuracy as unknown and estimates its speed from its size.

## Limits

- Small open models make mistakes that frontier models do not, and they state wrong things as confidently as right ones. Check anything that matters.
- It knows only what was in its training data, up to its publisher's cut-off. It cannot browse.
- Every number on this card comes from one machine; a phone or a laptop with a graphics card will be slower or faster.

## Attribution

Summit is based on Qwen/Qwen3.8-27B by Alibaba Cloud (Qwen team), used under the Apache-2.0 licence; the file was prepared by Unsloth. Waystone is not affiliated with or endorsed by them, and the model's name belongs to its owner. Read the publisher's own model card for the training data, intended uses and any usage policy that comes with the weights.
