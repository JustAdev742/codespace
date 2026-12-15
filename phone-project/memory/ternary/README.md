# Ternary weights (rev B)

Rev B stores language-model weights as trits {−1, 0, +1}, five per byte, and unpacks them in
hardware between the flash weight streamer and the Lamina NPU. This directory holds the
measurement of real ternary models and the reference model of the stream format.

| File | What it is |
|---|---|
| `ternary_stats.py` | Reads real checkpoints from Hugging Face with HTTP range requests (about 300 MB of a 16 GB release) and measures zero fraction, entropy, scale-group size and packing size; checks that trit × group scale rebuilds every sampled FP16 weight bit for bit. `make ternary-stats CACHE=<new empty dir>` |
| `trit_pack.py` | Reference model: base-3 packing, the stream order the RTL expects, the plane words Lamina receives, and the divide-by-3 multiply the RTL uses (checked for all 256 byte values) |
| `sample_trits_bonsai8b.npz` | 8 rows × 2,048 trits of layer 21's `down_proj` from Ternary Bonsai 8B, used by `make trit` |
| `LICENSE-Apache-2.0.txt` | Licence of the sample's source model |

The RTL is `memory/rtl/strata_trit_unpack.v`; its test is `memory/tb/run_trit_tb.py` (`make trit`).

## Measured (verification/results/ternary_stats.json)

| | Ternary Bonsai 8B | BitNet b1.58 2B4T |
|---|---:|---:|
| Weights sampled | 58.7 M (6 of 36 layers, 7 projections each, plus head and embedding rows) | 416.8 M (6 of 30 layers, whole tensors) |
| Zero fraction z | 0.3725 (per tensor 0.315–0.427) | 0.4143 (0.364–0.547) |
| Order-0 entropy | 1.580 bits | 1.564 bits |
| Two bit-planes | 2.000 bits | 2.000 bits |
| Base 3, five per byte (rev B) | **1.600 bits** | **1.600 bits** |
| Presence bitmap + compacted signs, 2 − z | 1.628 bits | 1.586 bits |
| Scale | one FP16 per 128 weights in every tensor (0.125 bits) | one per tensor |

All Bonsai tensors, embedding and output head included, are ternary (GGUF type 42, 2.125 bits
as distributed); 7.567 of its 8.189 billion weights are read per token (all but the embedding).
For Ternary Bonsai 27B the figures are 25.62 of 26.90 billion.

**Decision: fixed-rate base 3.** It is within 1.3% of the entropy bound on Bonsai and 2.3% on
BitNet, smaller than the variable-rate bitmap format on Bonsai and 0.9% larger on BitNet, and it
keeps the weight stream a fixed schedule (the carousel needs no index and no per-block length).
A variable-rate code can save at most the gap to the entropy: under 2.5% here.

## Prior art

Five trits per byte is not new: TerEffic (arXiv 2502.16473) stores ternary weights at 1.6 bits on
an FPGA, and llama.cpp's TQ1_0 and bitnet.cpp's TL2 use base-3 packing in software. The bitmap
format is BITCOS (arXiv 2609.16338). What rev B adds is the place of the decoder (in the flash
streaming path, so the saving multiplies flash bandwidth), its fixed-rate layout matched to
Lamina's plane beats, and scale-group publishing in Lamina without a bubble. See
`inventions/register.md`, INV-05.

## Attribution

`sample_trits_bonsai8b.npz` is derived from
[prism-ml/Ternary-Bonsai-8B-unpacked](https://huggingface.co/prism-ml/Ternary-Bonsai-8B-unpacked)
by PrismML, licensed under the Apache License 2.0 (`LICENSE-Apache-2.0.txt`). Change made: only the
signs of an 8 × 2,048 block of one weight matrix are kept (values −1, 0, +1); the scales are dropped.
BitNet b1.58 2B4T ([microsoft/bitnet-b1.58-2B-4T](https://huggingface.co/microsoft/bitnet-b1.58-2B-4T))
is MIT-licensed and is only measured, not redistributed.
