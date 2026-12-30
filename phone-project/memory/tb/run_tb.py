#!/usr/bin/env python3
"""Run the SPC compressor/decompressor testbench against the Python golden model.

Pages: synthetic corner cases (zero, incompressible, pointer-like, small integers,
end-of-page alignments) plus real anonymous pages captured from a native process
by memory/model/collect_pages.py. Runs in Verilator and Icarus, then repeats with
deliberately broken RTL to prove the testbench detects faults.

Usage: run_tb.py [--out results.json] [--build DIR]
"""
from __future__ import annotations

import argparse
import json
import random
import struct
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "memory" / "model"))
sys.path.insert(0, str(ROOT / "verification"))
import simlib  # noqa: E402
import spc  # noqa: E402

RTL = [ROOT / "memory/rtl/spc_compress.v", ROOT / "memory/rtl/spc_decompress.v"]
TB = HERE / "tb_spc.v"
W = spc.PAGE_WORDS

MUTATIONS = [
    ("spc_compress.v", "wire [5:0]  flen  = is_zero ? 6'd2 : is_exact ? 6'd6 : is_partial ? 6'd16 : 6'd34;",
                       "wire [5:0]  flen  = is_zero ? 6'd2 : is_exact ? 6'd6 : is_partial ? 6'd16 : 6'd32;"),
    ("spc_compress.v", "if (is_partial || is_miss) dict[idx] <= in_data;", "if (is_miss) dict[idx] <= in_data;"),
    ("spc_compress.v", "wire        last_full = emit && flushing && (nbits == 7'd32);", "wire        last_full = 1'b0;"),
    ("spc_decompress.v", "if (tag == 2'b10) dict[fidx] <= w_dec;", ""),
    ("spc_decompress.v", "(tag == 2'b10) ? {dval[31:10], acc[15:6]} :", "(tag == 2'b10) ? {dval[31:10], acc[14:5]} :"),
]


def build_pages() -> list[tuple[str, list[int]]]:
    rnd = random.Random(20261214)
    pages: list[tuple[str, list[int]]] = []
    pages.append(("all_zero", [0] * W))                                   # 2048 bits: ends exactly on a word
    pages.append(("incompressible", [rnd.getrandbits(32) | 1 for _ in range(W)]))   # all MISS: back-pressure path
    base = rnd.getrandbits(32) & ~0x3FF
    pages.append(("pointer_like", [(base + rnd.randrange(1024)) if rnd.random() < 0.7 else 0 for _ in range(W)]))
    vals = [rnd.randrange(1, 64) for _ in range(8)]
    pages.append(("small_ints", [rnd.choice(vals) for _ in range(W)]))
    pages.append(("zeros_then_miss", [0] * (W - 1) + [0xDEADBEEF]))        # 64 bits buffered when the page ends
    pages.append(("miss_then_zeros", [0xCAFEF00D] + [0] * (W - 1)))
    mixed = []
    bases = [rnd.getrandbits(32) & ~0x3FF for _ in range(24)]             # more bases than dictionary slots
    for _ in range(W):
        r = rnd.random()
        mixed.append(0 if r < 0.2 else rnd.getrandbits(32) if r < 0.4 else rnd.choice(bases) + rnd.randrange(1024))
    pages.append(("mixed_collisions", mixed))
    real = (HERE / "vectors" / "native_pages.bin").read_bytes()
    for k in range(len(real) // 4096):
        pages.append((f"real_native_{k}", list(struct.unpack(f"<{W}I", real[k * 4096:(k + 1) * 4096]))))
    return pages


def write_vectors(d: Path, pages) -> list[dict]:
    d.mkdir(parents=True, exist_ok=True)
    cexp: list[int] = []
    meta: list[int] = []
    info = []
    for name, words in pages:
        out, bits, counts = spc.compress_words(words)
        assert spc.decompress_words(out) == words
        meta += [len(cexp), len(out), bits, counts[0], counts[1], counts[2]]
        cexp += out
        info.append({"page": name, "compressed_words": len(out), "ratio": round(W / len(out), 3),
                     "tags_zero_exact_partial_miss": counts, "stored_raw": len(out) > spc.RAW_LIMIT_WORDS})
    (d / "pages.mem").write_text("\n".join(f"{w:08x}" for _, ws in pages for w in ws) + "\n")
    (d / "cexp.mem").write_text("\n".join(f"{w:08x}" for w in cexp) + "\n")
    (d / "meta.mem").write_text("\n".join(f"{w:08x}" for w in meta) + "\n")
    (d / "vectors.vh").write_text(f"`define TB_N_PAGES {len(pages)}\n`define TB_N_CWORDS {len(cexp)}\n")
    return info


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "verification/results/spc_rtl.json"))
    ap.add_argument("--build", default=str(ROOT / "build/spc"))
    args = ap.parse_args()
    d = Path(args.build)
    info = write_vectors(d, build_pages())
    sims = simlib.run_two_sims("tb_spc", [TB, *RTL], d)
    for name, s in sims.items():
        print(f"{name:10s} {s['result']} {s['detail']}")
    mutants = simlib.mutation_check("tb_spc", [TB], RTL, d, MUTATIONS)
    killed = sum(m["killed"] for m in mutants)
    print(f"mutation check: {killed}/{len(mutants)} deliberate bugs detected")
    ok = simlib.both_pass(sims) and killed == len(mutants)
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps({"all_pass": ok, "pages": info, "simulators": sims,
                                          "mutation_check": mutants}, indent=2))
    print("ALL PASS" if ok else "FAILURES PRESENT", "->", args.out)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
