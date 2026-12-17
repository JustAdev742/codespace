# Waystone's models

<!-- Written by eval/model_cards.py. Edit models/catalog.json, not this file. -->

Waystone gives each open-weight model it offers a name from its own family, so the app can talk about Pebble or Boulder instead of file names. The names say what the model is for; each card says what it is based on, who made it, and what was measured. Waystone has not trained any of these models.

Downloads are in GB of 10^9 bytes; memory is in GB of 2^30 bytes, as operating systems report it.

| Model | Tier | Based on | Download | Memory needed | Measured here |
|---|---|---|---|---|---|
| [Pebble Lite](qwen3.5-0.8b-q4km.md) | Pebble | Qwen/Qwen3.5-0.8B (Alibaba Cloud (Qwen team)) | 0.53 GB | 0.8 GB | 1 evaluation run, calibration, speed |
| [Pebble](qwen3.5-2b-q4km.md) | Pebble | Qwen/Qwen3.5-2B (Alibaba Cloud (Qwen team)) | 1.28 GB | 1.5 GB | 1 evaluation run, calibration, speed |
| [Pebble Ternary](bonsai2-2b-q2.md) | Pebble | Qwen/Qwen3.5-2B (PrismML (ternary re-training of Qwen3.5-2B)) | 0.55 GB | 0.8 GB | speed |
| [Cobble](qwen3.5-4b-q4km.md) | Cobble | Qwen/Qwen3.5-4B (Alibaba Cloud (Qwen team)) | 2.74 GB | 3.0 GB | 1 evaluation run, calibration, speed |
| [Cobble Ternary](bonsai2-4b-q2.md) | Cobble | Qwen/Qwen3.5-4B (PrismML (ternary re-training of Qwen3.5-4B)) | 1.21 GB | 1.6 GB | 1 evaluation run, speed |
| [Boulder](qwen3.5-9b-q4km.md) | Boulder | Qwen/Qwen3.5-9B (Alibaba Cloud (Qwen team)) | 5.68 GB | 5.8 GB | speed |
| [Boulder Ternary](bonsai2-9b-q2.md) | Boulder | Qwen/Qwen3.5-9B (PrismML (ternary re-training of Qwen3.5-9B)) | 2.56 GB | 2.9 GB | speed |
| [Flint](gpt-oss-20b-mxfp4.md) | Boulder | openai/gpt-oss-20b (OpenAI) | 12.11 GB | 11.7 GB | 1 evaluation run, calibration, speed |
| [Boulder MoE](qwen3.6-35b-a3b-q2kxl.md) | Boulder | Qwen/Qwen3.6-35B-A3B (Alibaba Cloud (Qwen team)) | 12.29 GB | 11.8 GB | 1 evaluation run, speed |
| [Summit Ternary](bonsai2.5-27b-q2.md) | Summit | Qwen/Qwen3.8-27B (PrismML (ternary re-training of Qwen3.8-27B)) | 7.67 GB | 7.9 GB | not yet |
| [Summit](qwen3.8-27b-q4km.md) | Summit | Qwen/Qwen3.8-27B (Alibaba Cloud (Qwen team)) | 16.56 GB | 16.2 GB | not yet |
| [Summit MoE](qwen3.6-35b-a3b-q4km.md) | Summit | Qwen/Qwen3.6-35B-A3B (Alibaba Cloud (Qwen team)) | 22.13 GB | 21.0 GB | not yet |
| [Quarry Embeddings](embeddinggemma-2-q8.md) | Tool | google/embeddinggemma-2 (Google) | 0.31 GB | 0.6 GB | speed |
