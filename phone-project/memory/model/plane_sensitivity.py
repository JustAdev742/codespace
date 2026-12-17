#!/usr/bin/env python3
"""End-to-end test of the two assumptions behind plane-mapped precision, on a real LLM.

  A1  Streaming only the top-K magnitude bit-planes of the weights gives a usable
      lower-precision model (so precision can be chosen per token at run time).
  A2  Bit errors matter far less in low-order planes than in high-order planes
      (so the flash extents holding different planes can get different ECC / scrub).

Method: run SmolLM2-135M (llama architecture, float16 GGUF) in a plain numpy
forward pass. The reference is the float model. Test models replace all 210
transformer-block weight matrices by sign-magnitude codes (one scale per 32
weights), optionally truncated to K planes or with random bit flips injected into
one plane. Token embeddings and norm gains stay float (they are not streamed).
Metrics over reference-generated continuations: mean KL(reference || test) per
token, and how often the test model's most likely next token equals the reference's.

This is a 135 M-parameter model; bigger models are usually more tolerant, so read
the numbers as a conservative indication, not a prediction for a 3-8 B model.

Usage: plane_sensitivity.py MODEL.gguf [--out results.json] [--quick]
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from gguf import GGUF  # noqa: E402
from weight_stats import GROUP, dequantise, quantise  # noqa: E402

PROMPTS = [
    ["The", "Ġcapital", "Ġof", "ĠFrance", "Ġis"],
    ["Once", "Ġupon", "Ġa", "Ġtime", ",", "Ġthere", "Ġwas", "Ġa"],
    ["Water", "Ġis", "Ġmade", "Ġof", "Ġhydrogen", "Ġand"],
    ["In", "Ġthe", "Ġmorning", ",", "Ġshe", "Ġopened", "Ġthe", "Ġdoor", "Ġand"],
]


class Model:
    def __init__(self, g: GGUF):
        md = g.metadata
        self.n_layer = md["llama.block_count"]
        self.n_head = md["llama.attention.head_count"]
        self.n_kv = md["llama.attention.head_count_kv"]
        self.eps = md["llama.attention.layer_norm_rms_epsilon"]
        self.base = md["llama.rope.freq_base"]
        self.tokens = md["tokenizer.ggml.tokens"]
        self.w = {n: g.tensor(n).astype(np.float32) for n in g.tensors}
        self.dim = self.w["token_embd.weight"].shape[1]
        self.hd = self.dim // self.n_head
        self.matrix_names = [n for n in self.w if n.startswith("blk.") and self.w[n].ndim == 2]

    def _norm(self, x, gain):
        return x / np.sqrt((x * x).mean(-1, keepdims=True) + self.eps) * gain

    def _rope(self, x):
        # x: (T, heads, hd). llama.cpp convention: rotate pairs (2i, 2i+1).
        t = np.arange(x.shape[0], dtype=np.float32)[:, None]
        inv = self.base ** (-np.arange(0, self.hd, 2, dtype=np.float32) / self.hd)
        ang = t * inv[None, :]
        c, s = np.cos(ang)[:, None, :], np.sin(ang)[:, None, :]
        x0, x1 = x[..., 0::2], x[..., 1::2]
        out = np.empty_like(x)
        out[..., 0::2] = x0 * c - x1 * s
        out[..., 1::2] = x0 * s + x1 * c
        return out

    def logits(self, ids: list[int], w: dict | None = None) -> np.ndarray:
        w = w or self.w
        T = len(ids)
        x = self.w["token_embd.weight"][ids]
        mask = np.triu(np.full((T, T), -1e30, dtype=np.float32), 1)
        rep = self.n_head // self.n_kv
        for l in range(self.n_layer):
            p = f"blk.{l}."
            h = self._norm(x, self.w[p + "attn_norm.weight"])
            q = self._rope((h @ w[p + "attn_q.weight"].T).reshape(T, self.n_head, self.hd))
            k = self._rope((h @ w[p + "attn_k.weight"].T).reshape(T, self.n_kv, self.hd))
            v = (h @ w[p + "attn_v.weight"].T).reshape(T, self.n_kv, self.hd)
            k = np.repeat(k, rep, axis=1)
            v = np.repeat(v, rep, axis=1)
            att = np.einsum("thd,shd->hts", q, k) / np.sqrt(self.hd) + mask[None]
            att = np.exp(att - att.max(-1, keepdims=True))
            att /= att.sum(-1, keepdims=True)
            o = np.einsum("hts,shd->thd", att, v).reshape(T, self.dim)
            x = x + o @ w[p + "attn_output.weight"].T
            h = self._norm(x, self.w[p + "ffn_norm.weight"])
            gate = h @ w[p + "ffn_gate.weight"].T
            x = x + ((gate / (1.0 + np.exp(-gate))) * (h @ w[p + "ffn_up.weight"].T)) @ w[p + "ffn_down.weight"].T
        return self._norm(x, self.w["output_norm.weight"]) @ self.w["token_embd.weight"].T


def log_softmax(z):
    z = z - z.max(-1, keepdims=True)
    return z - np.log(np.exp(z).sum(-1, keepdims=True))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("model")
    ap.add_argument("--out")
    ap.add_argument("--quick", action="store_true", help="fewer tokens and configurations")
    args = ap.parse_args()
    t_start = time.time()
    m = Model(GGUF(args.model))
    tok_id = {t: i for i, t in enumerate(m.tokens)}
    rng = np.random.default_rng(1)
    new_tokens = 16 if args.quick else 40

    # ---- reference continuations (float model, temperature 0.7)
    seqs, texts = [], []
    for words in PROMPTS[: 2 if args.quick else 4]:
        ids = [tok_id[w] for w in words]
        for _ in range(new_tokens):
            lp = log_softmax(m.logits(ids)[-1].astype(np.float64) / 0.7)
            ids.append(int(rng.choice(len(lp), p=np.exp(lp))))
        seqs.append(ids)
        texts.append("".join(m.tokens[i] for i in ids).replace("Ġ", " ").replace("Ċ", "\\n"))
    ref_lp = [log_softmax(m.logits(s).astype(np.float64)) for s in seqs]
    ref_top = [lp.argmax(-1) for lp in ref_lp]
    n_pos = sum(len(s) for s in seqs)
    print(f"reference text ({n_pos} positions):")
    for t in texts:
        print("   ", t[:150])

    def evaluate(w: dict) -> dict:
        kl, agree = 0.0, 0
        for s, rl, rt in zip(seqs, ref_lp, ref_top):
            tl = log_softmax(m.logits(s, w).astype(np.float64))
            kl += float((np.exp(rl) * (rl - tl)).sum())
            agree += int((tl.argmax(-1) == rt).sum())
        return {"kl_nats_per_token": round(kl / n_pos, 5), "top1_agreement": round(agree / n_pos, 4)}

    results = {"model": Path(args.model).name, "positions": n_pos, "group": GROUP, "reference_text": texts, "bits": {}}
    bers = [1e-3] if args.quick else [1e-4, 1e-3, 1e-2]
    for bits in ([8] if args.quick else [8, 4]):
        nmag = bits - 1
        codes = {n: quantise(m.w[n], bits) for n in m.matrix_names}

        def build(shift=0, flip_plane=None, ber=0.0, seed=0):
            r = np.random.default_rng(seed)
            w = dict(m.w)
            for n, (q, sc) in codes.items():
                sgn = q < 0
                mag = np.abs(q).astype(np.uint8)
                if flip_plane is not None:
                    hit = r.random(q.shape) < ber
                    if flip_plane == nmag:          # sign plane
                        sgn = sgn ^ hit
                    else:
                        mag = mag ^ (hit.astype(np.uint8) << flip_plane)
                mag = (mag >> shift) << shift
                w[n] = dequantise(np.where(sgn, -mag.astype(np.int16), mag.astype(np.int16)).astype(np.int8), sc)
            return w

        entry = {"full": evaluate(build()), "top_k_planes": {}, "bit_errors_in_one_plane": {}}
        print(f"\n{bits}-bit sign-magnitude, all planes: {entry['full']}")
        for k in range(nmag - 1, 0, -1):
            entry["top_k_planes"][str(k)] = e = evaluate(build(shift=nmag - k))
            print(f"  top {k} of {nmag} magnitude planes ({(k + 1) / bits:4.0%} of the bits): {e}")
        for plane in range(nmag, -1, -1):
            name = "sign" if plane == nmag else f"mag{plane}"
            entry["bit_errors_in_one_plane"][name] = {}
            for ber in bers:
                entry["bit_errors_in_one_plane"][name][f"{ber:g}"] = e = evaluate(build(flip_plane=plane, ber=ber, seed=plane))
                print(f"  bit errors only in {name:5s} at BER {ber:g}: {e}")
        results["bits"][str(bits)] = entry
    results["seconds"] = round(time.time() - t_start, 1)
    if args.out:
        Path(args.out).write_text(json.dumps(results, indent=2))
        print("wrote", args.out)


if __name__ == "__main__":
    main()
