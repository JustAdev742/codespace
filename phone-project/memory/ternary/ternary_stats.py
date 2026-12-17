#!/usr/bin/env python3
"""Statistics of real ternary language-model weights, read from Hugging Face with HTTP range requests.

Why
  Rev B streams ternary weights {-1, 0, +1} from the flash weight tier (Tier W). The format
  question is how many bits per weight the flash has to carry:
      2.000   two bit-planes (sign, non-zero)               what the Lamina engine consumes
      1.600   five trits per byte, base 3, fixed rate        prior art: TerEffic (arXiv 2502.16473),
                                                             llama.cpp TQ1_0, bitnet.cpp TL2
      2 - z   presence bitmap + compacted signs, variable    prior art: BITCOS (arXiv 2609.16338)
      H(p)    order-0 entropy of the trits                   lower bound for any per-weight code
  z is the fraction of zero weights. This measures z, p(+1), p(-1), H and the scale-group
  structure on real checkpoints, and checks that the base-3 code reproduces every sampled
  weight bit for bit.

Sources (data only: parsed by this script, nothing in them is executed)
  prism-ml/Ternary-Bonsai-8B-unpacked   Apache-2.0  FP16 safetensors, values = trit x group scale
  prism-ml/Ternary-Bonsai-8B-gguf       Apache-2.0  GGUF header only: tensor shapes and types
  prism-ml/Ternary-Bonsai-27B-gguf      Apache-2.0  GGUF header only
  microsoft/bitnet-b1.58-2B-4T          MIT         2-bit packed safetensors

Usage: python3 -I ternary_stats.py --cache DIR [--out results.json] [--sample-out trits.npz]
The cache directory should be a new, empty directory: it receives the downloaded byte ranges.
"""
from __future__ import annotations

import argparse
import json
import math
import struct
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "memory" / "model"))   # explicit: the script runs with python -I
sys.path.insert(0, str(HERE))
from gguf import GGUF  # noqa: E402
import trit_pack as tp  # noqa: E402

HF = "https://huggingface.co"
BONSAI = "prism-ml/Ternary-Bonsai-8B-unpacked"
BITNET = "microsoft/bitnet-b1.58-2B-4T"
GGUF_HEADERS = [("Ternary-Bonsai-8B", "prism-ml/Ternary-Bonsai-8B-gguf", "Ternary-Bonsai-8B-Q2_0.gguf"),
                ("Ternary-Bonsai-27B", "prism-ml/Ternary-Bonsai-27B-gguf", "Ternary-Bonsai-27B-Q2_0.gguf")]
PROJ = ["self_attn.q_proj", "self_attn.k_proj", "self_attn.v_proj", "self_attn.o_proj",
        "mlp.gate_proj", "mlp.up_proj", "mlp.down_proj"]


# ---------------------------------------------------------------- download helpers
def fetch(repo: str, fname: str, start: int, end: int, dest: Path) -> bytes:
    """Bytes [start, end] (inclusive) of a file in a Hugging Face repository, cached in dest."""
    if not dest.exists() or dest.stat().st_size != end - start + 1:
        dest.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["curl", "-sSL", "--fail", "--retry", "4", "-r", f"{start}-{end}", "-o", str(dest),
                        f"{HF}/{repo}/resolve/main/{fname}"], check=True)
    data = dest.read_bytes()
    if len(data) != end - start + 1:
        raise RuntimeError(f"short read for {fname} [{start},{end}]: {len(data)} bytes")
    return data


def repo_sizes(repo: str) -> dict[str, int]:
    out = subprocess.run(["curl", "-sSL", "--fail", f"{HF}/api/models/{repo}?blobs=true"],
                         check=True, capture_output=True).stdout
    info = json.loads(out)
    return {s["rfilename"]: int(s.get("size", 0)) for s in info.get("siblings", [])}


def safetensors_header(repo: str, fname: str, cache: Path) -> tuple[dict, int]:
    n = struct.unpack("<Q", fetch(repo, fname, 0, 7, cache / f"{fname}.len"))[0]
    if n > 50_000_000:
        raise RuntimeError("implausible safetensors header length")
    hdr = json.loads(fetch(repo, fname, 8, 8 + n - 1, cache / f"{fname}.hdr"))
    return hdr, 8 + n


# ---------------------------------------------------------------- statistics
def trit_stats(t: np.ndarray) -> dict:
    n = t.size
    p = {v: float(np.count_nonzero(t == v)) / n for v in (-1, 0, 1)}
    h = -sum(q * math.log2(q) for q in p.values() if q > 0)
    z = p[0]
    return {"weights": int(n), "p_minus": p[-1], "p_zero": z, "p_plus": p[1], "entropy_bits": h,
            "bits_two_planes": 2.0, "bits_base3": 1.6, "bits_bitmap_compacted_signs": 2.0 - z}


def group_size(w: np.ndarray) -> int:
    """Largest G in (32..512) such that every group of G consecutive inputs has one non-zero magnitude."""
    a = np.abs(w)
    best = 0
    for g in (32, 64, 128, 256, 512):
        if w.shape[1] % g:
            break
        ag = a.reshape(w.shape[0], -1, g)
        m = ag.max(axis=2, keepdims=True)
        if np.all((ag == m) | (ag == 0)):
            best = g
        else:
            break
    return best


def bonsai(cache: Path, layers: list[int], rows_per_block: int, blocks: int) -> tuple[dict, np.ndarray, np.ndarray]:
    sizes = repo_sizes(BONSAI)
    shards = sorted(f for f in sizes if f.endswith(".safetensors"))
    where = {}
    for s in shards:
        hdr, base = safetensors_header(BONSAI, s, cache / "bonsai")
        for k, v in hdr.items():
            if k != "__metadata__":
                where[k] = (s, base, v)
    names = [f"model.layers.{l}.{p}.weight" for l in layers for p in PROJ] + ["lm_head.weight", "model.embed_tokens.weight"]
    per_tensor, groups, all_t = [], set(), []
    exact = True
    keep = keep_scales = None
    for name in names:
        shard, base, v = where[name]
        if v["dtype"] not in ("F16", "BF16"):
            raise RuntimeError(f"{name}: unexpected dtype {v['dtype']}")
        out_dim, in_dim = v["shape"]
        a0 = v["data_offsets"][0]
        starts = [int(i * (out_dim - rows_per_block) / max(blocks - 1, 1)) for i in range(blocks)]
        parts = []
        for r0 in starts:
            b0 = base + a0 + r0 * in_dim * 2
            raw = fetch(BONSAI, shard, b0, b0 + rows_per_block * in_dim * 2 - 1,
                        cache / "bonsai" / f"{name}.r{r0}")
            parts.append(np.frombuffer(raw, dtype="<f2" if v["dtype"] == "F16" else "<u2").reshape(rows_per_block, in_dim))
        w16 = np.concatenate(parts)
        if v["dtype"] == "BF16":   # widen bf16 to f32 bit patterns
            w = (w16.astype(np.uint32) << 16).view(np.float32)
        else:
            w = w16.astype(np.float32)
        g = group_size(w)
        groups.add(g)
        t = np.sign(w).astype(np.int8)
        # exact reconstruction: trit x per-group magnitude, compared bit for bit with the source
        if g:
            scale = np.abs(w).reshape(w.shape[0], -1, g).max(axis=2)
            rec = (t.reshape(w.shape[0], -1, g) * scale[:, :, None]).reshape(w.shape).astype(np.float32)
            neg_zero = int(np.count_nonzero((w == 0) & np.signbit(w)))
            ok = bool(np.array_equal(rec, w))
            smin = float(scale[scale > 0].min()) if np.any(scale > 0) else 0.0
            srange = float(np.log2(scale.max() / smin)) if smin else 0.0
        else:
            ok, neg_zero, srange = False, 0, 0.0
        exact &= ok
        rt = tp.unpack_base3(tp.pack_base3(t.ravel()), t.size)
        exact &= bool(np.array_equal(rt, t.ravel()))
        st = trit_stats(t)
        kind = name.split(".")[-2] if "layers" in name else name.split(".")[0] if name.startswith("lm_head") else "embed_tokens"
        layer = int(name.split(".")[2]) if "layers" in name else None
        per_tensor.append({"tensor": name, "kind": kind, "layer": layer, "shape": [out_dim, in_dim],
                           "rows_sampled": int(w.shape[0]), "group_size": g, "exact_reconstruction": ok,
                           "negative_zeros": neg_zero, "scale_range_log2": srange, **st})
        all_t.append(t.ravel())
        if name == f"model.layers.{layers[len(layers) // 2]}.mlp.down_proj.weight":
            keep = t[:8, :2048].copy()     # 8 rows x 2048 inputs: the RTL test sample
            if g:                          # and its FP16 group scales (exact: F16 source), as bit patterns
                keep_scales = scale[:8, :2048 // g].astype(np.float16).view(np.uint16).copy()
        print(f"  {name:45s} G={g:3d} z={st['p_zero']:.3f} H={st['entropy_bits']:.3f} exact={ok}", flush=True)
    allt = np.concatenate(all_t)
    by_kind = {}
    for k in sorted({p["kind"] for p in per_tensor}):
        ts = [p for p in per_tensor if p["kind"] == k]
        n = sum(p["weights"] for p in ts)
        by_kind[k] = {"weights": n, "p_zero": sum(p["p_zero"] * p["weights"] for p in ts) / n,
                      "entropy_bits": sum(p["entropy_bits"] * p["weights"] for p in ts) / n}
    return ({"repo": BONSAI, "license": "apache-2.0", "layers_sampled": layers,
             "rows_per_tensor": rows_per_block * blocks, "group_sizes_found": sorted(groups),
             "all_exact": exact, "overall": trit_stats(allt), "by_kind": by_kind, "tensors": per_tensor}, keep, keep_scales)


def bitnet(cache: Path, layers: list[int]) -> dict:
    fname = "model.safetensors"
    hdr, base = safetensors_header(BITNET, fname, cache / "bitnet")
    per, all_t = [], []
    bad_codes = 0
    for l in layers:
        for p in PROJ:
            name = f"model.layers.{l}.{p}.weight"
            v = hdr[name]
            if v["dtype"] != "U8":
                raise RuntimeError(f"{name}: expected packed U8, found {v['dtype']}")
            a0, a1 = v["data_offsets"]
            raw = np.frombuffer(fetch(BITNET, fname, base + a0, base + a1 - 1, cache / "bitnet" / name), dtype=np.uint8)
            codes = np.stack([(raw >> (2 * i)) & 3 for i in range(4)])
            bad_codes += int(np.count_nonzero(codes == 3))
            t = codes.astype(np.int8).ravel() - 1      # 0,1,2 -> -1,0,+1 (transformers' BitNet unpacking)
            st = trit_stats(t)
            per.append({"tensor": name, "kind": p.split(".")[-1], "layer": l, "packed_shape": v["shape"], **st})
            all_t.append(t)
            print(f"  {name:45s} z={st['p_zero']:.3f} H={st['entropy_bits']:.3f}", flush=True)
    allt = np.concatenate(all_t)
    return {"repo": BITNET, "license": "mit", "layers_sampled": layers, "invalid_codes": bad_codes,
            "overall": trit_stats(allt), "tensors": per}


def gguf_census(cache: Path) -> list[dict]:
    """Shapes and storage of every tensor, from the GGUF header alone (first 24 MB of the file)."""
    res = []
    for label, repo, fname in GGUF_HEADERS:
        size = repo_sizes(repo)[fname]
        head = cache / "gguf" / f"{fname}.head"
        fetch(repo, fname, 0, min(size, 24 << 20) - 1, head)
        g = GGUF(str(head))
        infos = sorted(g.tensors.values(), key=lambda t: t.offset)
        data_bytes = size - g._data_start
        rows = []
        for i, t in enumerate(infos):
            nxt = infos[i + 1].offset if i + 1 < len(infos) else data_bytes
            n = int(np.prod(t.shape))
            rows.append({"name": t.name, "type": t.ggml_type, "params": n, "bytes": nxt - t.offset})
        by_type = {}
        for r in rows:
            d = by_type.setdefault(r["type"], {"params": 0, "bytes": 0, "tensors": 0})
            d["params"] += r["params"]; d["bytes"] += r["bytes"]; d["tensors"] += 1
        for d in by_type.values():
            d["bits_per_weight"] = 8 * d["bytes"] / d["params"]
        embed = sum(r["params"] for r in rows if r["name"].startswith("token_embd"))
        total = sum(r["params"] for r in rows)
        ternary_types = [t for t, d in by_type.items() if 2.0 < d["bits_per_weight"] < 2.3]
        tern = sum(r["params"] for r in rows if r["type"] in ternary_types)
        other_bytes_streamed = sum(r["bytes"] for r in rows
                                   if r["type"] not in ternary_types and not r["name"].startswith("token_embd"))
        res.append({"model": label, "repo": repo, "file": fname, "file_bytes": size,
                    "architecture": g.metadata.get("general.architecture"),
                    "block_count": g.metadata.get(f"{g.metadata.get('general.architecture')}.block_count"),
                    "params_total": total, "params_token_embedding": embed,
                    "params_ternary": tern, "ternary_types": ternary_types,
                    "params_streamed_per_token": total - embed,
                    "bytes_streamed_other_types": other_bytes_streamed,
                    "by_type": {str(k): v for k, v in sorted(by_type.items())}})
        print(f"  {label}: {g.metadata.get('general.architecture')} total {total/1e9:.3f} B params, "
              f"ternary {tern/1e9:.3f} B, embedding {embed/1e9:.3f} B, types "
              + ", ".join(f"{k}:{v['bits_per_weight']:.3f}b" for k, v in sorted(by_type.items())), flush=True)
    return res


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", required=True)
    ap.add_argument("--out", default=str(ROOT / "verification/results/ternary_stats.json"))
    ap.add_argument("--sample-out", default=str(HERE / "sample_trits_bonsai8b.npz"))
    ap.add_argument("--layers", default="0,7,14,21,28,35")
    ap.add_argument("--bitnet-layers", default="0,6,12,18,24,29")
    ap.add_argument("--rows", type=int, default=64, help="rows per sampled block")
    ap.add_argument("--blocks", type=int, default=4, help="row blocks per tensor")
    a = ap.parse_args()
    cache = Path(a.cache)
    print("GGUF headers:")
    census = gguf_census(cache)
    print("Ternary Bonsai 8B (FP16 unpacked):")
    lay = [int(x) for x in a.layers.split(",")]
    bon, keep, keep_scales = bonsai(cache, lay, a.rows, a.blocks)
    print("BitNet b1.58 2B4T (packed):")
    bit = bitnet(cache, [int(x) for x in a.bitnet_layers.split(",")])
    if keep is not None:
        extra = {} if keep_scales is None else {"scales_f16": keep_scales}
        np.savez_compressed(a.sample_out, trits=keep, source=np.array(f"{BONSAI} (Apache-2.0)"),
                            tensor=np.array(f"model.layers.{lay[len(lay) // 2]}.mlp.down_proj.weight rows 0-7, inputs 0-2047"), **extra)
    out = {"what": "zero fraction, entropy and packing size of real ternary weights", "gguf_census": census,
           "ternary_bonsai_8b": bon, "bitnet_b158_2b4t": bit}
    Path(a.out).write_text(json.dumps(out, indent=1))
    for lab, d in (("Bonsai-8B", bon["overall"]), ("BitNet-2B4T", bit["overall"])):
        print(f"{lab}: z={d['p_zero']:.4f} H={d['entropy_bits']:.4f} bits, bitmap+signs={d['bits_bitmap_compacted_signs']:.4f}, base3=1.6")
    print("exact reconstruction of every sampled Bonsai weight:", bon["all_exact"], "->", a.out)


if __name__ == "__main__":
    main()
