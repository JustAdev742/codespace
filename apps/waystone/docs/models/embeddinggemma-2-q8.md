# Quarry Embeddings

<!-- Written by eval/model_cards.py from models/catalog.json and eval/results. Edit those, not this file. -->

Optional: adds meaning-based search to the keyword index for your documents.

| | |
|---|---|
| Waystone name | Quarry Embeddings |
| Tier | Tool: not a chat model |
| Based on | [google/embeddinggemma-2](https://huggingface.co/google/embeddinggemma-2), made by Google |
| File | [`embeddinggemma-2-Q8_0.gguf`](https://huggingface.co/ggml-org/embeddinggemma-2-GGUF/blob/6ea3e3a309d12a4779cfda98b8c19800d2d5da71/embeddinggemma-2-Q8_0.gguf), packaged by ggml-org, revision `6ea3e3a309d1` |
| Quantisation | Q8_0 |
| Licence | Apache-2.0 (the licence of the weights, set by their publisher) |
| Parameters | 0.3B |
| Architecture | EmbeddingGemma 2 text-embedding encoder |
| Context window | up to 2,048 tokens; Waystone starts it at 2,048 |
| Download | 0.31 GB, SHA-256 `2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135` |
| Memory needed | about 0.6 GB at the starting context (weights, context and working space; the app's own estimate) |
| Can do | embeddings |

Downloads are in GB of 10^9 bytes, as the hosting site lists them; memory is in GB of 2^30 bytes, as operating systems report it.

## What Waystone did, and did not do

Waystone did not train, fine-tune, merge or otherwise change this model. Quarry Embeddings is Waystone's name for the file above, used as ggml-org published it. The app downloads that exact revision, refuses the file unless its SHA-256 matches the one on this card, and runs it with llama.cpp on the device.

What Waystone adds is the work around the model: choosing which installed model answers each request, checking answers it can check (running code against tests, redoing arithmetic, checking formats and quoted sources), sending failed answers back for repair or on to a larger model, and retrieval from the user's own files. None of that changes the weights, and none of it sends anything off the device.

## Measured on Waystone's test machine

Four CPU cores of a cloud Xeon, 16 GB of memory, no graphics card. These are the model's own answers ("direct": no Waystone checks), graded by the evaluation suite in `eval/`; `docs/MEASUREMENTS.md` has the method and the comparisons.

Nothing yet. Until it has been measured here, the app treats this model's accuracy as unknown and estimates its speed from its size.

## Limits

- It does not write answers. It turns passages and questions into vectors so that Waystone's search can find the passages that match a question; a chat model then answers from them.
- Search can miss a passage that is worded very differently from the question.
- Every number on this card comes from one machine; a phone or a laptop with a graphics card will be slower or faster.

## Attribution

Quarry Embeddings is based on google/embeddinggemma-2 by Google, used under the Apache-2.0 licence; the file was prepared by ggml-org. Waystone is not affiliated with or endorsed by them, and the model's name belongs to its owner. Read the publisher's own model card for the training data, intended uses and any usage policy that comes with the weights.
