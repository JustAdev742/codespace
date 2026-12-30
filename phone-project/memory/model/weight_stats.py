#!/usr/bin/env python3
"""Measure properties of real LLM weights that the memory architecture depends on.

Questions answered with data instead of assumptions:
  Q1  How compressible are low-bit quantised weights losslessly?        (entropy, zlib, lzma)
  Q2  How sparse are the bit-planes of sign-magnitude weights?          (zero-skipping value)
  Q3  What does dropping low-order magnitude planes cost in accuracy?    (nested precision)

Input: a float16 GGUF model. Quantisation here is our own symmetric sign-magnitude
scheme (1 sign bit + B-1 magnitude bits, one scale per group of 32 weights along a
row), chosen because it is what the bit-plane NPU in npu/rtl consumes.

Usage: weight_stats.py MODEL.gguf [--out results.json] [--export-dir DIR]
"""
from __future__ import annotations

import argparse
import json
import lzma
import sys
import zlib
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from gguf import GGUF  # noqa: E402

GROUP = 32  # weights sharing one scale factor


def quantise(w: np.ndarray, bits: int) -> tuple[np.ndarray, np.ndarray]:
    """Symmetric sign-magnitude quantisation. Returns (codes int8, scales float32).

    w is (rows, cols) with cols a multiple of GROUP. codes are in
    [-(2**(bits-1)-1), +(2**(bits-1)-1)].
    """
    rows, cols = w.shape
    g = w.reshape(rows, cols // GROUP, GROUP)
    qmax = (1 << (bits - 1)) - 1
    absmax = np.abs(g).max(axis=2, keepdims=True)
    scale = np.where(absmax > 0, absmax / qmax, 1.0).astype(np.float32)
    q = np.clip(np.rint(g / scale), -qmax, qmax).astype(np.int8)
    return q.reshape(rows, cols), scale.reshape(rows, cols // GROUP)


def dequantise(q: np.ndarray, scale: np.ndarray) -> np.ndarray:
    rows, cols = q.shape
    return (q.reshape(rows, cols // GROUP, GROUP).astype(np.float32) * scale[:, :, None]).reshape(rows, cols)


def entropy_bits(counts: np.ndarray) -> float:
    p = counts[counts > 0] / counts.sum()
    return float(-(p * np.log2(p)).sum())


def plane_stats(plane: np.ndarray) -> dict:
    """plane: (rows, cols) of 0/1 with cols a multiple of 64."""
    density = float(plane.mean())
    h = 0.0 if density in (0.0, 1.0) else float(-(density * np.log2(density) + (1 - density) * np.log2(1 - density)))
    words = plane.reshape(plane.shape[0], -1, 64)
    zero_words = float((words.sum(axis=2) == 0).mean())
    return {"density": density, "entropy_bits_per_bit": h, "zero_word_fraction_64": zero_words}


def analyse(model_path: str, bits_list=(4, 6, 8)) -> dict:
    gg = GGUF(model_path)
    names = [n for n, t in gg.tensors.items()
             if len(t.shape) == 2 and n.endswith(".weight") and "token_embd" not in n
             and t.shape[1] % 64 == 0 and t.shape[1] % GROUP == 0]
    result: dict = {
        "model": Path(model_path).name,
        "architecture": gg.metadata.get("general.architecture"),
        "name": gg.metadata.get("general.name"),
        "matrices_analysed": len(names),
        "weights_analysed": 0,
        "by_bits": {},
    }
    mats = {n: gg.tensor(n) for n in names}
    result["weights_analysed"] = int(sum(m.size for m in mats.values()))

    for bits in bits_list:
        qmax = (1 << (bits - 1)) - 1
        hist = np.zeros(2 * qmax + 1, dtype=np.int64)
        nmag = bits - 1
        plane_acc = [dict(ones=0, total=0, zero_words=0, words=0) for _ in range(nmag + 1)]  # sign + magnitudes
        raw_bytes = bytearray()
        err_num = {k: 0.0 for k in range(1, nmag + 1)}
        err_den = 0.0
        for n, w in mats.items():
            q, scale = quantise(w, bits)
            hist += np.bincount((q.astype(np.int16) + qmax).ravel(), minlength=2 * qmax + 1)
            mag = np.abs(q).astype(np.uint8)
            sign = (q < 0).astype(np.uint8)
            planes = [sign] + [((mag >> k) & 1) for k in range(nmag - 1, -1, -1)]  # sign, MSB..LSB
            for acc, pl in zip(plane_acc, planes):
                acc["ones"] += int(pl.sum())
                acc["total"] += pl.size
                wsum = pl.reshape(pl.shape[0], -1, 64).sum(axis=2)
                acc["zero_words"] += int((wsum == 0).sum())
                acc["words"] += wsum.size
            if bits == 4:
                # pack two codes per byte the way a 4-bit store would
                u = (q.astype(np.int16) + 8).astype(np.uint8).ravel()
                raw_bytes += (u[0::2] | (u[1::2] << 4)).tobytes()
            # nested precision: keep only the top k magnitude planes
            err_den += float((w.astype(np.float64) ** 2).sum())
            for k in range(1, nmag + 1):
                shift = nmag - k
                qk = (np.sign(q) * ((mag >> shift) << shift)).astype(np.int8)
                err_num[k] += float(((dequantise(qk, scale) - w).astype(np.float64) ** 2).sum())

        entry = {
            "code_entropy_bits": entropy_bits(hist),
            "nominal_bits": bits,
            "lossless_saving_bound_pct": 100.0 * (1 - entropy_bits(hist) / bits),
            "planes": {},
            "relative_mse_keeping_top_k_magnitude_planes": {str(k): err_num[k] / err_den for k in err_num},
        }
        labels = ["sign"] + [f"mag{nmag - 1 - i}" for i in range(nmag)]
        for lab, acc in zip(labels, plane_acc):
            d = acc["ones"] / acc["total"]
            h = 0.0 if d in (0.0, 1.0) else -(d * np.log2(d) + (1 - d) * np.log2(1 - d))
            entry["planes"][lab] = {
                "density": d,
                "entropy_bits_per_bit": float(h),
                "zero_word_fraction_64": acc["zero_words"] / acc["words"],
            }
        if bits == 4:
            raw = bytes(raw_bytes)
            entry["real_compressors"] = {
                "packed_bytes": len(raw),
                "zlib9_ratio": len(raw) / len(zlib.compress(raw, 9)),
                "lzma_ratio": len(raw) / len(lzma.compress(raw, preset=6)),
            }
        result["by_bits"][str(bits)] = entry
    return result


def export_test_matrix(model_path: str, out_dir: Path, rows: int = 16, bits: int = 4) -> dict:
    """Export a slice of a real FFN matrix as bit-planes for the NPU testbench."""
    gg = GGUF(model_path)
    name = next(n for n in gg.tensors if n.endswith("ffn_up.weight"))
    w = gg.tensor(name)[:rows, :]
    cols = (w.shape[1] // 64) * 64
    w = w[:, :cols]
    q, _ = quantise(w, bits)
    out_dir.mkdir(parents=True, exist_ok=True)
    np.save(out_dir / "real_w_codes.npy", q)
    return {"tensor": name, "rows": rows, "cols": cols, "bits": bits}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("model")
    ap.add_argument("--out")
    ap.add_argument("--export-dir")
    args = ap.parse_args()
    res = analyse(args.model)
    if args.export_dir:
        res["exported_test_matrix"] = export_test_matrix(args.model, Path(args.export_dir))
    print(f"model: {res['name']} ({res['architecture']}), {res['matrices_analysed']} matrices, "
          f"{res['weights_analysed'] / 1e6:.1f} M weights")
    for bits, e in res["by_bits"].items():
        print(f"\n== {bits}-bit sign-magnitude, group {GROUP} ==")
        print(f"  code entropy            : {e['code_entropy_bits']:.3f} bits of {bits} "
              f"(lossless saving bound {e['lossless_saving_bound_pct']:.1f}%)")
        if "real_compressors" in e:
            rc = e["real_compressors"]
            print(f"  zlib -9 / lzma on packed: {rc['zlib9_ratio']:.3f}x / {rc['lzma_ratio']:.3f}x")
        for lab, p in e["planes"].items():
            print(f"  plane {lab:5s}: density {p['density']:.3f}  entropy {p['entropy_bits_per_bit']:.3f}  "
                  f"all-zero 64-bit words {100 * p['zero_word_fraction_64']:.2f}%")
        mse = e["relative_mse_keeping_top_k_magnitude_planes"]
        print("  relative MSE keeping top-k magnitude planes: " +
              ", ".join(f"k={k}: {v:.4f}" for k, v in mse.items()))
    if args.out:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.out).write_text(json.dumps(res, indent=2))
        print(f"\nwrote {args.out}")


if __name__ == "__main__":
    main()
