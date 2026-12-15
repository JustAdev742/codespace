#!/usr/bin/env python3
"""Ternary weight path: packed base-3 bytes -> strata_trit_unpack -> lamina_gemv, in two simulators.

Cases: a block of real Ternary Bonsai 8B weights (memory/ternary/sample_trits_bonsai8b.npz), random
multi-block streams with an incomplete last scale group, a 4-row engine with a 1024-bit input, a
stream holding every one of the 243 code words, and a stream with a corrupted byte that must be
counted. A planted-bug check confirms the testbench notices each deliberate error, and a run
without gaps or stalls measures the beats per cycle.

Usage: run_trit_tb.py [--out results.json] [--build DIR]
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "memory" / "ternary"))
sys.path.insert(0, str(ROOT / "verification"))
import trit_pack as tp  # noqa: E402
import simlib  # noqa: E402

RTL = [ROOT / "memory/rtl/strata_trit_unpack.v", ROOT / "npu/rtl/lamina_dot64.sv", ROOT / "npu/rtl/lamina_gemv.sv"]
TB = HERE / "tb_trit_chain.v"
OP_SIGN, OP_MAG_LAST, OP_COMMIT = 0, 2, 3


def write_case(d: Path, t: np.ndarray, rows: int, in_bytes: int, lanes: int, group: int,
               x: np.ndarray, corrupt_tail: bool = False) -> dict:
    total_rows, k = t.shape
    blocks, chunks = total_rows // rows, k // 64
    seq = np.concatenate([tp.stream_order(t[b * rows:(b + 1) * rows]) for b in range(blocks)])
    beat_trits = 5 * in_bytes
    n_in = -(-seq.size // beat_trits)
    packed = tp.pack_base3(np.concatenate([seq, np.zeros(n_in * beat_trits - seq.size, np.int8)]))
    used = -(-seq.size // 5)
    bad = 0
    if corrupt_tail:
        assert used < packed.size, "no unused tail byte in the last beat"
        packed[-1] = 247
        bad = 1
    d.mkdir(parents=True)
    with open(d / "in.mem", "w") as f:
        for beat in packed.reshape(n_in, in_bytes):
            f.write(bytes(beat[::-1]).hex() + "\n")
    cap = max(chunks, 2)
    chunk_aw = max(1, (cap - 1).bit_length())
    act = np.zeros((lanes, cap, 64), np.int8)
    act[:, :chunks] = x.reshape(lanes, chunks, 64)
    with open(d / "act.mem", "w") as f:
        for w in act.reshape(-1, 4).astype(np.uint8):
            f.write(f"{int(w[0]) | int(w[1]) << 8 | int(w[2]) << 16 | int(w[3]) << 24:08x}\n")
    beats, ys = [], []
    for b in range(blocks):
        blk = t[b * rows:(b + 1) * rows]
        for sgn, nz in tp.planes(blk):
            beats += [(OP_SIGN, sgn), (OP_MAG_LAST, nz)]
        beats.append((OP_COMMIT, 0))
        g = group if group else chunks
        for c0 in range(0, chunks, g):
            cols = slice(64 * c0, 64 * min(c0 + g, chunks))
            y = blk[:, cols].astype(np.int64) @ x[:, cols].astype(np.int64).T        # rows x lanes
            word = 0
            for r in range(rows):
                for l in range(lanes):
                    word |= (int(y[r, l]) & 0xFFFFFFFF) << ((r * lanes + l) * 32)
            ys.append(word)
    dig = (rows * 64 + 2 + 3) // 4
    (d / "beats.mem").write_text("".join(f"{(op << (rows * 64)) | v:0{dig}x}\n" for op, v in beats))
    (d / "y.mem").write_text("".join(f"{w:0{rows * lanes * 8}x}\n" for w in ys))
    (d / "trit_params.vh").write_text(
        f"`define TB_ROWS {rows}\n`define TB_IN_BYTES {in_bytes}\n`define TB_LANES {lanes}\n"
        f"`define TB_CHUNKS {cap}\n`define TB_CHUNK_AW {chunk_aw}\n`define TB_LANE_AW 1\n"
        f"`define TB_GROUP {group}\n`define TB_CFG_CHUNKS {chunks}\n`define TB_CFG_BLOCKS {blocks}\n"
        f"`define TB_N_IN {n_in}\n`define TB_N_ACT {lanes * cap * 16}\n`define TB_N_BEATS {len(beats)}\n"
        f"`define TB_N_Y {len(ys)}\n`define TB_EXP_BAD {bad}\n")
    return {"rows": rows, "in_bytes": in_bytes, "lanes": lanes, "group_chunks": group, "row_blocks": blocks,
            "cols": k, "weights": int(t.size), "zero_fraction": float(np.mean(t == 0)),
            "packed_bytes_used": int(used), "input_beats": int(n_in), "lamina_beats": len(beats),
            "results": len(ys), "bits_per_weight_streamed": 8 * used / t.size}


def cases() -> list[dict]:
    rng = np.random.default_rng(20261215)

    def rand_t(r, k, z=0.4):
        u = rng.random((r, k))
        return np.where(u < z, 0, np.where(u < z + (1 - z) / 2, 1, -1)).astype(np.int8)

    def acts(lanes, k):
        return rng.integers(-128, 128, size=(lanes, k)).astype(np.int8)

    real = np.load(ROOT / "memory/ternary/sample_trits_bonsai8b.npz")["trits"]          # 8 x 2048
    rows, k = 8, 192
    seq = tp.unpack_base3(np.arange(243, dtype=np.uint8), 1215)
    seq = np.concatenate([seq, rand_t(1, rows * k - seq.size)[0]])
    all_codes = seq.reshape(k // 64, rows, 64).transpose(1, 0, 2).reshape(rows, k)
    t3 = rand_t(24, 192)
    x3 = acts(2, 192)
    return [
        dict(name="real_bonsai8b_down_proj", t=real, rows=8, in_bytes=64, lanes=2, group=2, x=acts(2, 2048)),
        dict(name="rand_3blocks_odd_chunks", t=t3, rows=8, in_bytes=64, lanes=2, group=2, x=x3),
        dict(name="rows4_in1024bit", t=rand_t(8, 640, 0.35), rows=4, in_bytes=128, lanes=2, group=2, x=acts(2, 640)),
        dict(name="all_243_codes_no_groups", t=all_codes, rows=8, in_bytes=64, lanes=2, group=0, x=acts(2, k)),
        dict(name="corrupt_tail_byte", t=t3, rows=8, in_bytes=64, lanes=2, group=2, x=x3, corrupt=True),
    ]


MUTATIONS = [
    ("strata_trit_unpack.v", "wire [15:0] m0 = v0 * 16'd171;", "wire [15:0] m0 = v0 * 16'd170;"),        # digit extraction
    ("strata_trit_unpack.v", "(d[2*j +: 2] == 2'd0);   // trit -1", "(d[2*j +: 2] == 2'd2);   // trit -1"),  # sign plane
    ("strata_trit_unpack.v", "sgn[s] <= sgn[s + CH_SLOTS];", "sgn[s] <= sgn[s];"),                        # buffer shift
    ("strata_trit_unpack.v", "if (chunk_cnt + 16'd1 == cfg_chunks)", "if (chunk_cnt == cfg_chunks)"),      # commit placement
    ("strata_trit_unpack.v", "stat_bad_bytes <= stat_bad_bytes + popcount(dec_bad);", "stat_bad_bytes <= stat_bad_bytes;"),
    ("lamina_gemv.sv", "if (a_gend) begin", "if (1'b0) begin"),                                           # group publish
    ("lamina_gemv.sv", "if (GROUP_CHUNKS == 0 || dirty) begin", "if (GROUP_CHUNKS == 0) begin"),          # last partial group
]
MUTATION_CASE = "corrupt_tail_byte"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "verification/results/trit_path.json"))
    ap.add_argument("--build", default=str(ROOT / "build/trit"))
    a = ap.parse_args()
    build = Path(a.build)
    tp.check_div3()
    ok, results = True, []
    for c in cases():
        d = build / c["name"]
        if d.exists():
            shutil.rmtree(d)
        info = write_case(d, c["t"], c["rows"], c["in_bytes"], c["lanes"], c["group"], c["x"], c.get("corrupt", False))
        sims = simlib.run_two_sims("tb_trit_chain", [TB, *RTL], d)
        ok &= simlib.both_pass(sims)
        results.append({"case": c["name"], **info, "simulators": sims})
        print(f"{c['name']:26s} rows={info['rows']} blocks={info['row_blocks']} cols={info['cols']:5d} "
              f"z={info['zero_fraction']:.3f} {info['bits_per_weight_streamed']:.3f} b/w  "
              + "  ".join(f"{k}={v['result']} ({v['detail'][:60]})" for k, v in sims.items()))
    thr = simlib.run_two_sims("tb_trit_chain", [TB, *RTL], build / "real_bonsai8b_down_proj", ["+nogap"])
    ok &= simlib.both_pass(thr)
    print("no gaps, no stalls (real block): " + "  ".join(f"{k}={v['result']} ({v['detail'][:70]})" for k, v in thr.items()))
    mut = simlib.mutation_check("tb_trit_chain", [TB], RTL, build / MUTATION_CASE, MUTATIONS)
    killed = sum(m["killed"] for m in mut)
    ok &= killed == len(mut)
    print(f"mutation check: {killed}/{len(mut)} deliberate bugs detected")
    Path(a.out).write_text(json.dumps({"all_pass": ok, "cases": results, "throughput_run": thr, "mutation_check": mut}, indent=1))
    print("ALL PASS" if ok else "FAILURES PRESENT", "->", a.out)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
