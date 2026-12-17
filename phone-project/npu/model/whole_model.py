#!/usr/bin/env python3
"""A whole ternary language model run with the weight path's arithmetic.

What runs where (rev B)
  Every ternary matrix of the model (q, k, v, o, gate, up, down in all layers, and the tied
  embedding as the output head) goes through the arithmetic of the weight path: the activation
  vector is quantised to signed 8 bits with one scale per token (the engine's lanes take int8),
  Lamina forms exact integer partial sums per scale group, the scale stage multiplies
  each by its FP16 group scale, adds them exactly and rounds once to FP32 (npu/rtl/lamina_scale.v),
  and the token's activation scale is applied after that. Everything else (norms, rotary position,
  attention, SiLU, residual adds, sampling) is ordinary float32 on the CPU, as on the phone.

  Three runs of the same token ids are compared:
    float     the same model code with float32 activations and the dequantised weights
    hardware  the weight path's arithmetic above, through one function used for every matrix
    llama.cpp the model file in llama.cpp (llama-cpp-python), which checks the model code itself
  Rotary scaling is off on both sides (the file asks for YaRN for contexts past 8,192 tokens;
  these texts are far shorter), so the three runs differ only in the matrix arithmetic.

Scale groups
  The file stores one FP16 scale per 64 weights. In nearly every pair of 64-weight blocks the two
  scales are equal (the model was trained with groups of 128), but not in all: 178 of the 13.4
  million pairs differ, by up to about 0.8%. So the run uses groups of 64, exactly as stored; the
  engine's group size is a register (one 64-weight chunk here). Merging to 128 would halve the
  scale data in flash but change those blocks' weights slightly; the script measures that too.

Exactness of the hardware run
  The engine's group sums are integers of at most 64 * 127, and the scale stage adds the scaled
  group sums exactly before it rounds once, so its output is the correctly rounded FP32 of the
  exact dot product of the integer activations with t * s. The run forms that exact value with
  one float64 matrix product: every term q * t * s is an integer multiple of the unit of the row's
  smallest scale and below 2^(18 + span) such units (|q| < 2^7, a scale's significand < 2^11,
  span = the binades the row's scales spread over). A row has at most 2^13 terms, so every partial
  sum, in whatever order the library adds them, stays below 2^(31 + span) units: exact in
  float64's 53-bit significand while span stays below 21 (checked for every matrix when loading;
  at most 5 here). One conversion to float32 then gives the value the RTL produces. The script
  checks that against the scale stage's golden model (npu/model/scale_model.py), bit for bit, on
  real rows before it starts, and during the run it also computes the first rows of every chunk
  group by group, as the hardware does, and counts every output that differs.

Model file: Ternary-Bonsai-1.7B-Q2_0_g64.gguf (prism-ml, Apache-2.0), make fetch WHAT=bonsai-1.7b.
Usage: python3 -I npu/model/whole_model.py --model build/fetch/Ternary-Bonsai-1.7B-Q2_0_g64.gguf
"""
from __future__ import annotations

import argparse
import ctypes
import glob
import json
import math
import sys
import time
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "memory" / "model"))   # explicit: the script runs with python -I
sys.path.insert(0, str(HERE))
from gguf import GGUF  # noqa: E402
import scale_model as sm  # noqa: E402

Q2_0 = 42                     # ggml type: blocks of 64 weights, an FP16 scale then 64 two-bit codes (code - 1 = trit)
G = 64                        # weights per scale group: one Q2_0 block, one FP16 scale
TEXTS = {
    # public domain (1863); a text the model has likely seen
    "gettysburg": "Four score and seven years ago our fathers brought forth on this continent, a new nation, "
                  "conceived in Liberty, and dedicated to the proposition that all men are created equal. Now we "
                  "are engaged in a great civil war, testing whether that nation, or any nation so conceived and so "
                  "dedicated, can long endure. We are met on a great battle-field of that war. We have come to "
                  "dedicate a portion of that field, as a final resting place for those who here gave their lives "
                  "that that nation might live. It is altogether fitting and proper that we should do this. But, in "
                  "a larger sense, we can not dedicate -- we can not consecrate -- we can not hallow -- this ground. "
                  "The brave men, living and dead, who struggled here, have consecrated it, far above our poor power "
                  "to add or detract.",
    # this project's own text, which the model cannot have seen
    "project": "A weight sweep is one pass over all weights: one token without speculative decoding. The phone "
               "keeps the weights of its language model in flash, not in DRAM, and streams them through the "
               "weight carousel into the Lamina engine every time it produces a token. Ternary models store "
               "every weight as minus one, zero or plus one with one scale for each group of 128 weights, so "
               "the flash carries five weights in a byte instead of two bit-planes. The engine adds up signed "
               "activations as integers, and the scale stage after it multiplies each group's sum by the group's "
               "scale and rounds the result once. Whether the flash survives a million reads of each block is "
               "the one physical question the design depends on, and it has not been measured.",
}
PROMPT = "The main parts of a smartphone are"


# ------------------------------------------------------------------ model file
class Ternary:
    """One ternary matrix: trits (rows x cols, int8) and FP16 group scales (rows x cols/64)."""
    def __init__(self, raw: np.ndarray, rows: int, cols: int):
        blk = raw.reshape(rows, cols // 64, 18)
        self.scale = blk[:, :, :2].copy().view(np.float16)[:, :, 0]     # rows x cols/64, FP16
        self.unpaired = int((self.scale[:, 0::2] != self.scale[:, 1::2]).sum())
        a, b = self.scale[:, 0::2].astype(np.float64), self.scale[:, 1::2].astype(np.float64)
        self.unpaired_rel = float((np.abs(a - b) / np.maximum(np.abs(a), np.abs(b))).max())
        codes = blk[:, :, 2:]
        t = np.empty((rows, cols // 64, 16, 4), np.int8)
        for j in range(4):                                              # weight 4b + j sits in byte b, bits 2j..2j+1
            t[:, :, :, j] = ((codes >> (2 * j)) & 3).astype(np.int8) - 1
        if (t > 1).any():
            raise SystemExit("code 3 is not a trit")
        self.t = t.reshape(rows, cols)
        self.rows, self.cols = rows, cols
        e = np.frexp(np.abs(self.scale.astype(np.float64)))[1]
        self.scale_span = int((e.max(axis=1) - e.min(axis=1)).max())    # exactness bound: must stay below 21

    def dequant(self, r0: int = 0, r1: int | None = None) -> np.ndarray:
        r1 = self.rows if r1 is None else r1
        s = np.repeat(self.scale[r0:r1].astype(np.float32), G, axis=1)
        return self.t[r0:r1].astype(np.float32) * s


def load(path: str):
    g = GGUF(path)
    md = g.metadata
    arch = md["general.architecture"]
    cfg = {k: md[f"{arch}.{k}"] for k in ("block_count", "embedding_length", "feed_forward_length", "attention.head_count",
                                         "attention.head_count_kv", "rope.freq_base", "attention.layer_norm_rms_epsilon",
                                         "attention.key_length")}
    w = {}
    for name, info in g.tensors.items():
        n = int(np.prod(info.shape))
        if info.ggml_type == Q2_0:
            raw = np.frombuffer(g._m, dtype=np.uint8, count=n // 64 * 18, offset=g._data_start + info.offset)
            w[name] = Ternary(raw, info.shape[0], info.shape[1])
        else:
            w[name] = g.tensor(name)
    return cfg, w, g


def check_decode(w: dict, name: str) -> dict:
    """The trit decoding against ggml's own dequantiser, from the llama.cpp library llama-cpp-python installs."""
    libs = glob.glob(str(Path(sys.prefix) / "lib/python3*/site-packages/llama_cpp/lib/libggml-base.so"))
    if not libs:
        return {"checked": False, "why": "llama-cpp-python's libggml-base not found"}
    lib = ctypes.CDLL(libs[0])
    lib.dequantize_row_q2_0.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int64]
    m = w[name]
    rows = min(m.rows, 256)
    raw = np.empty((rows, m.cols // 64, 18), np.uint8)
    raw[:, :, :2] = np.ascontiguousarray(m.scale[:rows])[:, :, None].view(np.uint8).reshape(rows, -1, 2)
    codes = (m.t[:rows].reshape(rows, -1, 16, 4) + 1).astype(np.uint8)
    raw[:, :, 2:] = codes[..., 0] | codes[..., 1] << 2 | codes[..., 2] << 4 | codes[..., 3] << 6
    out = np.empty(rows * m.cols, np.float32)
    lib.dequantize_row_q2_0(np.ascontiguousarray(raw).ctypes.data, out.ctypes.data, rows * m.cols)
    same = np.array_equal(out.reshape(rows, m.cols), m.dequant(0, rows))
    return {"checked": True, "tensor": name, "rows": rows, "equal_to_ggml": bool(same)}


# ------------------------------------------------------------------ the two kinds of matrix product
STATS = {"products": 0, "weights_streamed": 0, "clipped": 0, "max_abs_group_sum": 0, "sampled_outputs": 0,
         "sampled_differences": 0}


def quantise(x: np.ndarray, bits: int = 8):
    """Per-token symmetric quantisation: integer activations as float32, and the per-token scale."""
    top = 2 ** (bits - 1) - 1
    a = np.abs(x).max(axis=1, keepdims=True).astype(np.float32) / np.float32(top)
    a[a == 0] = 1
    q = np.rint(x / a)
    STATS["clipped"] += int((np.abs(q) > top).sum())
    return np.clip(q, -top, top).astype(np.float32), a


def hw_matmul(x: np.ndarray, m: Ternary, bits: int = 8, chunk: int = 8192, sample: int = 64) -> np.ndarray:
    """The weight path: int activations, exact group sums, FP16 scales, one rounding to FP32, then the token scale.

    The engine sums each group as integers and the scale stage adds the scaled group sums exactly
    before its one rounding, so its output is the correctly rounded FP32 of the exact dot product of
    the integer activations with t * s. That exact value is formed here by one float64 matrix
    product per chunk of rows (see "Exactness of the hardware run" above). The first `sample` rows
    of every chunk are also computed the way the hardware does it, group sums first, and every one
    of those outputs must agree bit for bit (STATS: sampled_outputs, sampled_differences).
    """
    q, a = quantise(x, bits)
    T, ng = x.shape[0], m.cols // G
    q64 = q.astype(np.float64)
    qg = np.ascontiguousarray(q.reshape(T, ng, G).transpose(1, 0, 2))           # groups x T x 64
    out = np.empty((T, m.rows), np.float32)
    for r0 in range(0, m.rows, chunk):
        r1 = min(m.rows, r0 + chunk)
        wts = m.t[r0:r1].astype(np.float64).reshape(r1 - r0, ng, G)
        wts *= m.scale[r0:r1].astype(np.float64)[:, :, None]                    # t * s, exact
        out[:, r0:r1] = (q64 @ wts.reshape(r1 - r0, m.cols).T).astype(np.float32)   # exact sum, the one rounding
        s1 = min(r1, r0 + sample)                                              # the same rows, group by group
        tg = m.t[r0:s1].astype(np.float32).reshape(s1 - r0, ng, G).transpose(1, 2, 0)   # groups x 64 x rows
        p = np.matmul(qg, tg)                                                  # groups x T x rows: exact integers
        STATS["max_abs_group_sum"] = max(STATS["max_abs_group_sum"], int(np.abs(p).max()))
        ref = np.einsum("gtr,rg->tr", p.astype(np.float64), m.scale[r0:s1].astype(np.float64)).astype(np.float32)
        STATS["sampled_outputs"] += ref.size
        STATS["sampled_differences"] += int((ref.view(np.uint32) != out[:, r0:s1].view(np.uint32)).sum())
    STATS["products"] += 1
    STATS["weights_streamed"] += m.rows * m.cols
    return out * a


def float_matmul(x: np.ndarray, m: Ternary, chunk: int = 16384) -> np.ndarray:
    out = np.empty((x.shape[0], m.rows), np.float32)
    for r0 in range(0, m.rows, chunk):
        r1 = min(m.rows, r0 + chunk)
        out[:, r0:r1] = x @ m.dequant(r0, r1).T
    return out


# ------------------------------------------------------------------ the model (Qwen3 layout)
def rmsnorm(x, w, eps):
    return (x / np.sqrt((x.astype(np.float32) ** 2).mean(axis=-1, keepdims=True) + eps)) * w


def rope(x, pos, base):
    d = x.shape[-1]
    inv = base ** (-np.arange(0, d // 2, dtype=np.float64) * 2 / d)
    ang = pos[:, None].astype(np.float64) * inv[None, :]
    c, s = np.cos(ang).astype(np.float32)[:, None, :], np.sin(ang).astype(np.float32)[:, None, :]
    x1, x2 = x[..., : d // 2], x[..., d // 2:]
    return np.concatenate([x1 * c - x2 * s, x2 * c + x1 * s], axis=-1)


def forward(tokens, cfg, w, mm):
    T = len(tokens)
    eps, hd = cfg["attention.layer_norm_rms_epsilon"], cfg["attention.key_length"]
    nh, nkv = cfg["attention.head_count"], cfg["attention.head_count_kv"]
    emb = w["token_embd.weight"]
    x = np.stack([emb.dequant(t, t + 1)[0] for t in tokens]).astype(np.float32)   # a lookup, not a sweep
    pos = np.arange(T)
    mask = np.triu(np.full((T, T), -np.inf, np.float32), 1)
    for L in range(cfg["block_count"]):
        b = f"blk.{L}."
        h = rmsnorm(x, w[b + "attn_norm.weight"], eps)
        q = mm(h, w[b + "attn_q.weight"]).reshape(T, nh, hd)
        k = mm(h, w[b + "attn_k.weight"]).reshape(T, nkv, hd)
        v = mm(h, w[b + "attn_v.weight"]).reshape(T, nkv, hd)
        q = rope(rmsnorm(q, w[b + "attn_q_norm.weight"], eps), pos, cfg["rope.freq_base"])
        k = rope(rmsnorm(k, w[b + "attn_k_norm.weight"], eps), pos, cfg["rope.freq_base"])
        o = np.empty((T, nh, hd), np.float32)
        for hh in range(nh):
            kv = hh // (nh // nkv)
            sc = (q[:, hh] @ k[:, kv].T) / np.float32(math.sqrt(hd)) + mask
            sc = np.exp(sc - sc.max(axis=1, keepdims=True))
            o[:, hh] = (sc / sc.sum(axis=1, keepdims=True)) @ v[:, kv]
        x = x + mm(o.reshape(T, nh * hd), w[b + "attn_output.weight"])
        h = rmsnorm(x, w[b + "ffn_norm.weight"], eps)
        gate, up = mm(h, w[b + "ffn_gate.weight"]), mm(h, w[b + "ffn_up.weight"])
        x = x + mm((gate / (1 + np.exp(-gate))) * up, w[b + "ffn_down.weight"])
    return mm(rmsnorm(x, w["output_norm.weight"], eps), emb)          # tied output head: a sweep of the embedding


def log_softmax(z):
    z = z.astype(np.float64)
    m = z.max(axis=1, keepdims=True)
    return z - m - np.log(np.exp(z - m).sum(axis=1, keepdims=True))


def compare(tokens, runs: dict) -> dict:
    """Perplexity of each run on the text, and how often two runs pick the same next token."""
    nxt = np.array(tokens[1:])
    res = {"tokens": len(tokens)}
    for name, z in runs.items():
        lp = log_softmax(z[:-1])
        res[f"perplexity_{name}"] = round(float(np.exp(-lp[np.arange(len(nxt)), nxt].mean())), 3)
    names = list(runs)
    for i in range(len(names)):
        for j in range(i + 1, len(names)):
            a, b = runs[names[i]], runs[names[j]]
            res[f"same_top1_{names[i]}_vs_{names[j]}"] = round(float((a.argmax(1) == b.argmax(1)).mean()), 4)
            pa, pb = np.exp(log_softmax(a)), log_softmax(b)
            kl = (pa * (log_softmax(a) - pb)).sum(axis=1)
            res[f"mean_kl_{names[i]}_vs_{names[j]}"] = round(float(kl.mean()), 5)
    return res


def self_check(w: dict, rng) -> dict:
    """hw_matmul against the scale stage's golden model on real rows, bit for bit, before the 8-bit token scale."""
    names = ["blk.0.attn_q.weight", "blk.14.ffn_down.weight", "token_embd.weight"]
    n = bad = 0
    for name in names:
        m = w[name]
        rows = rng.choice(m.rows, 24, replace=False)
        sub = Ternary.__new__(Ternary)
        sub.t, sub.scale, sub.rows, sub.cols = m.t[rows], m.scale[rows], len(rows), m.cols
        x = rng.normal(size=(2, m.cols)).astype(np.float32) * 3
        q, _ = quantise(x)
        ps = np.einsum("tgc,rgc->gtr", q.reshape(2, -1, G).astype(np.int64), sub.t.reshape(len(rows), -1, G).astype(np.int64))
        for lane in range(2):
            psums = ps[:, lane, :]                                     # groups x rows
            ref = sm.block_outputs(psums, sub.scale.view(np.uint16).T, 1)
            mine = [int(v) for v in np.ascontiguousarray(_pre_scale(q[lane:lane + 1], sub)).view(np.uint32)[0]]
            n += len(ref)
            bad += sum(r != v for r, v in zip(ref, mine))
    return {"rows_checked": n, "matrices": names, "differ_from_golden_model": bad}


def _pre_scale(q, m: Ternary) -> np.ndarray:
    """The scale stage's FP32 output for integer activations q (1 x cols), before the token scale."""
    ng = m.cols // G
    p = np.matmul(q.reshape(1, ng, G).transpose(1, 0, 2), m.t.astype(np.float32).reshape(m.rows, ng, G).transpose(1, 2, 0))
    return np.einsum("gtr,rg->tr", p.astype(np.float64), m.scale.astype(np.float64)).astype(np.float32)


def llama_cpp_logits(path: str, tokens, n_threads: int):
    import llama_cpp
    llm = llama_cpp.Llama(model_path=path, n_ctx=max(64, len(tokens) + 8), logits_all=True, verbose=False, n_threads=n_threads,
                          rope_scaling_type=llama_cpp.LLAMA_ROPE_SCALING_TYPE_NONE, rope_freq_scale=1.0)
    llm.reset()
    llm.eval(tokens)
    z = np.array(llm.scores[: len(tokens)], dtype=np.float32)
    return llm, z


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=str(ROOT / "build/fetch/Ternary-Bonsai-1.7B-Q2_0_g64.gguf"))
    ap.add_argument("--out", default=str(ROOT / "verification/results/whole_model.json"))
    ap.add_argument("--generate", type=int, default=24, help="greedy tokens generated from the prompt by each run")
    ap.add_argument("--threads", type=int, default=4)
    a = ap.parse_args()
    t0 = time.time()
    cfg, w, g = load(a.model)
    tern = {k: v for k, v in w.items() if isinstance(v, Ternary)}
    res = {"what": "Ternary Bonsai 1.7B, every ternary matrix through the weight path's arithmetic (simulation of the arithmetic, no hardware)",
           "model": Path(a.model).name, "architecture": g.metadata["general.architecture"], "config": cfg,
           "ternary_matrices": len(tern), "ternary_weights": int(sum(m.rows * m.cols for m in tern.values())),
           "weights_read_per_token": int(sum(m.rows * m.cols for k, m in tern.items())),
           "largest_scale_span_in_a_row_binades": max(m.scale_span for m in tern.values()),
           "scale_group": G, "pairs_of_64_weight_blocks": int(sum(m.rows * m.cols // 128 for m in tern.values())),
           "pairs_with_two_different_scales": int(sum(m.unpaired for m in tern.values())),
           "largest_relative_difference_in_such_a_pair": round(max(m.unpaired_rel for m in tern.values()), 5),
           "decode_check": check_decode(w, "blk.0.attn_k.weight"),
           "golden_model_check": self_check(w, np.random.default_rng(1)), "load_seconds": round(time.time() - t0, 1)}
    if res["largest_scale_span_in_a_row_binades"] >= 21 or not res["decode_check"].get("equal_to_ggml", True) \
            or res["golden_model_check"]["differ_from_golden_model"]:
        print(json.dumps(res, indent=1))
        raise SystemExit("a check before the run failed")
    print(json.dumps({k: res[k] for k in ("ternary_matrices", "ternary_weights", "largest_scale_span_in_a_row_binades",
                                         "decode_check", "golden_model_check", "load_seconds")}))
    llm = None
    res["texts"] = {}
    for name, text in TEXTS.items():
        import llama_cpp
        if llm is None:
            llm = llama_cpp.Llama(model_path=a.model, n_ctx=8, vocab_only=True, verbose=False)
        tokens = llm.tokenize(text.encode(), add_bos=False, special=False)
        t1 = time.time()
        z_float = forward(tokens, cfg, w, float_matmul)
        for k in STATS:
            STATS[k] = 0
        z_hw = forward(tokens, cfg, w, hw_matmul)
        hw_stats = dict(STATS)
        lc, z_lc = llama_cpp_logits(a.model, tokens, a.threads)
        del lc
        r = compare(tokens, {"float": z_float, "hardware": z_hw, "llama_cpp": z_lc})
        r["hardware_run"] = {"matrix_products": hw_stats["products"], "activations_clipped": hw_stats["clipped"],
                             "largest_group_sum_in_sampled_rows": hw_stats["max_abs_group_sum"],
                             "outputs_also_computed_group_by_group": hw_stats["sampled_outputs"],
                             "of_those_differing": hw_stats["sampled_differences"]}
        r["seconds"] = round(time.time() - t1, 1)
        res["texts"][name] = r
        print(name, json.dumps(r))
    # greedy generation, recomputing the whole prefix at each step (no KV cache: simple, and the same in both runs)
    prompt = llm.tokenize(PROMPT.encode(), add_bos=False, special=False)
    gen = {}
    for name, mm in (("float", float_matmul), ("hardware", hw_matmul)):
        toks = list(prompt)
        for _ in range(a.generate):
            toks.append(int(forward(toks, cfg, w, mm)[-1].argmax()))
        gen[name] = toks[len(prompt):]
    import llama_cpp
    # logits_all: without it this llama-cpp-python keeps no logits at all, and every argmax would be token 0
    lc = llama_cpp.Llama(model_path=a.model, n_ctx=256, logits_all=True, verbose=False, n_threads=a.threads,
                         rope_scaling_type=llama_cpp.LLAMA_ROPE_SCALING_TYPE_NONE, rope_freq_scale=1.0)
    toks = list(prompt)
    for _ in range(a.generate):
        lc.reset()
        lc.eval(toks)
        last = np.asarray(lc.scores[len(toks) - 1])
        if not np.any(last):
            raise SystemExit("llama.cpp returned no logits for the last token")
        toks.append(int(np.argmax(last)))
    gen["llama_cpp"] = toks[len(prompt):]
    detok = lambda ts: llm.detokenize(ts).decode(errors="replace")
    res["generation"] = {"prompt": PROMPT, "greedy_tokens": a.generate,
                         **{f"text_{k}": detok(v) for k, v in gen.items()},
                         "tokens_same_hardware_vs_llama_cpp": sum(x == y for x, y in zip(gen["hardware"], gen["llama_cpp"])),
                         "tokens_same_hardware_vs_float": sum(x == y for x, y in zip(gen["hardware"], gen["float"])),
                         "first_difference_hardware_vs_llama_cpp": next((i for i, (x, y) in enumerate(zip(gen["hardware"], gen["llama_cpp"])) if x != y), None)}
    print(json.dumps(res["generation"]))
    res["seconds"] = round(time.time() - t0, 1)
    Path(a.out).write_text(json.dumps(res, indent=1) + "\n")
    print("->", a.out)


if __name__ == "__main__":
    main()
