#!/usr/bin/env python3
"""Ternary weight path: packed base-3 bytes -> strata_trit_unpack -> lamina_gemv -> lamina_scale, in two simulators.

Cases: a block of real Ternary Bonsai 8B weights (memory/ternary/sample_trits_bonsai8b.npz), random
multi-block streams with an incomplete last scale group, a 4-row engine with a 1024-bit input, a
stream holding every one of the 243 code words, and a stream with a corrupted byte that must be
counted. A planted-bug check confirms the testbench notices each deliberate error, and a run
without gaps or stalls measures the beats per cycle.

Every case except the corrupted one also runs the FP16 scale stage (npu/rtl/lamina_scale.v): the
real block uses the model's own FP16 group scales, the others random ones. Each expected FP32
output is checked here, before simulation, to be the correctly rounded value of the exact product
sum_c t[r][c] * s[r][c // G] * x[l][c], so the hardware is held to the true dot product, not
only to the golden model's arithmetic.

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
sys.path.insert(0, str(ROOT / "npu" / "model"))
import trit_pack as tp  # noqa: E402
import simlib  # noqa: E402
import scale_model as sm  # noqa: E402
from fractions import Fraction  # noqa: E402

RTL = [ROOT / "memory/rtl/strata_trit_unpack.v", ROOT / "npu/rtl/lamina_dot64.sv", ROOT / "npu/rtl/lamina_gemv.sv",
       ROOT / "npu/rtl/lamina_scale.v"]
TB = HERE / "tb_trit_chain.v"
OP_SIGN, OP_MAG_LAST, OP_COMMIT = 0, 2, 3


def write_case(d: Path, t: np.ndarray, rows: int, in_bytes: int, lanes: int, group: int,
               x: np.ndarray, corrupt_tail: bool = False, scales: np.ndarray | None = None) -> dict:
    """scales: FP16 bit patterns, total_rows x groups-per-row (None: no scale stage)."""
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
    g = group if group else chunks
    n_groups = -(-chunks // g)
    macs = rows * lanes // 2
    scw, zs, checked = [], [], 0
    for b in range(blocks):
        blk = t[b * rows:(b + 1) * rows]
        for sgn, nz in tp.planes(blk):
            beats += [(OP_SIGN, sgn), (OP_MAG_LAST, nz)]
        beats.append((OP_COMMIT, 0))
        psums = []
        for c0 in range(0, chunks, g):
            cols = slice(64 * c0, 64 * min(c0 + g, chunks))
            y = blk[:, cols].astype(np.int64) @ x[:, cols].astype(np.int64).T        # rows x lanes
            word = 0
            for r in range(rows):
                for l in range(lanes):
                    word |= (int(y[r, l]) & 0xFFFFFFFF) << ((r * lanes + l) * 32)
            ys.append(word)
            psums.append(y.reshape(-1))
        if scales is not None:
            sc = scales[b * rows:(b + 1) * rows].T                                    # groups x rows
            out = sm.block_outputs(np.array(psums), sc, lanes)
            for gi in range(n_groups):
                scw.append(sum(int(sc[gi, r]) << (16 * r) for r in range(rows)))
            for st in range(rows * lanes // macs):
                zs.append(sum(out[st * macs + j] << (32 * j) for j in range(macs)))
            # the expected value must be the correctly rounded exact dot product
            for r in range(rows):
                wq = [Fraction(float(np.array([sc[c // (64 * g), r]], np.uint16).view(np.float16)[0])) * int(blk[r, c])
                      for c in range(k)]
                for l in range(lanes):
                    exact = sum((wq[c] * int(x[l, c]) for c in range(k) if blk[r, c]), Fraction(0))
                    assert sm.nearest_f32_exact(exact) == out[r * lanes + l], (b, r, l)
                    checked += 1
    dig = (rows * 64 + 2 + 3) // 4
    (d / "beats.mem").write_text("".join(f"{(op << (rows * 64)) | v:0{dig}x}\n" for op, v in beats))
    (d / "y.mem").write_text("".join(f"{w:0{rows * lanes * 8}x}\n" for w in ys))
    (d / "trit_params.vh").write_text(
        f"`define TB_ROWS {rows}\n`define TB_IN_BYTES {in_bytes}\n`define TB_LANES {lanes}\n"
        f"`define TB_CHUNKS {cap}\n`define TB_CHUNK_AW {chunk_aw}\n`define TB_LANE_AW 1\n"
        f"`define TB_GROUP {group}\n`define TB_CFG_CHUNKS {chunks}\n`define TB_CFG_BLOCKS {blocks}\n"
        f"`define TB_N_IN {n_in}\n`define TB_N_ACT {lanes * cap * 16}\n`define TB_N_BEATS {len(beats)}\n"
        f"`define TB_N_Y {len(ys)}\n`define TB_EXP_BAD {bad}\n")
    if scales is not None:
        nsteps = rows * lanes // macs
        (d / "scales.mem").write_text("".join(f"{v:0{rows * 4}x}\n" for v in scw))
        (d / "z.mem").write_text("".join(f"{v:0{macs * 8}x}\n" for v in zs))
        with open(d / "trit_params.vh", "a") as f:
            f.write(f"`define TB_SCALE 1\n`define TB_MACS {macs}\n`define TB_NG_BITS {max(1, (n_groups - 1).bit_length())}\n"
                    f"`define TB_STEP_AW {max(1, (nsteps - 1).bit_length())}\n`define TB_GROUPS {n_groups}\n"
                    f"`define TB_N_SC {len(scw)}\n`define TB_N_Z {len(zs)}\n")
    return {"rows": rows, "in_bytes": in_bytes, "lanes": lanes, "group_chunks": group, "row_blocks": blocks,
            "cols": k, "weights": int(t.size), "zero_fraction": float(np.mean(t == 0)),
            "packed_bytes_used": int(used), "input_beats": int(n_in), "lamina_beats": len(beats),
            "results": len(ys), "bits_per_weight_streamed": 8 * used / t.size,
            "scale_stage": None if scales is None else {"macs": macs, "groups_per_row_block": n_groups,
                                                        "fp32_results": len(zs) * macs,
                                                        "checked_correctly_rounded": checked}}


def cases() -> list[dict]:
    rng = np.random.default_rng(20261215)

    def rand_t(r, k, z=0.4):
        u = rng.random((r, k))
        return np.where(u < z, 0, np.where(u < z + (1 - z) / 2, 1, -1)).astype(np.int8)

    def acts(lanes, k):
        return rng.integers(-128, 128, size=(lanes, k)).astype(np.int8)

    sample = np.load(ROOT / "memory/ternary/sample_trits_bonsai8b.npz")
    real, real_scales = sample["trits"], sample["scales_f16"].astype(np.int64)        # 8 x 2048, 8 x 16

    def scales(r, k, g):                                                           # Bonsai-like FP16 scales
        v = rng.uniform(0.02, 0.045, size=(r, -(-k // (64 * g)))).astype(np.float16)
        return v.view(np.uint16).astype(np.int64)
    rows, k = 8, 192
    seq = tp.unpack_base3(np.arange(243, dtype=np.uint8), 1215)
    seq = np.concatenate([seq, rand_t(1, rows * k - seq.size)[0]])
    all_codes = seq.reshape(k // 64, rows, 64).transpose(1, 0, 2).reshape(rows, k)
    t3 = rand_t(24, 192)
    x3 = acts(2, 192)
    return [
        dict(name="real_bonsai8b_down_proj", t=real, rows=8, in_bytes=64, lanes=2, group=2, x=acts(2, 2048),
             scales=real_scales),
        dict(name="rand_3blocks_odd_chunks", t=t3, rows=8, in_bytes=64, lanes=2, group=2, x=x3, scales=scales(24, 192, 2)),
        dict(name="rows4_in1024bit", t=rand_t(8, 640, 0.35), rows=4, in_bytes=128, lanes=2, group=2, x=acts(2, 640),
             scales=scales(8, 640, 2)),
        dict(name="all_243_codes_no_groups", t=all_codes, rows=8, in_bytes=64, lanes=2, group=0, x=acts(2, k),
             scales=scales(8, k, 3)),
        dict(name="corrupt_tail_byte", t=t3, rows=8, in_bytes=64, lanes=2, group=2, x=x3, corrupt=True),
    ]


MUTATIONS = [
    ("strata_trit_unpack.v", "({8'd0, v} << 3)", "({8'd0, v} << 2)"),                          # digit extraction: v * 167
    ("strata_trit_unpack.v", "(d[2*j +: 2] == 2'd0);   // trit -1", "(d[2*j +: 2] == 2'd2);   // trit -1"),  # sign plane
    ("strata_trit_unpack.v", "if (shift) rk <= rk + CH_SLOTS;", "if (shift) rk <= rk;"),                          # chunk pointer not advanced
    ("strata_trit_unpack.v", "if (chunk_cnt + 16'd1 == cfg_chunks)", "if (chunk_cnt == cfg_chunks)"),      # commit placement
    ("strata_trit_unpack.v", "stat_bad_bytes <= stat_bad_bytes + popcount(bad_bytes(in_data));", "stat_bad_bytes <= stat_bad_bytes;"),
    ("lamina_gemv.sv", "if (a_gend) begin", "if (1'b0) begin"),                                           # group publish
    ("lamina_gemv.sv", "if (grp_n == 8'd0 || dirty) begin", "if (grp_n == 8'd0) begin"),                  # last partial group
]
MUTATION_CASE = "corrupt_tail_byte"
SCALE_MUTATIONS = [                                                                             # on a scaled case
    ("lamina_gemv.sv", "                        y_end   <= 1'b1;\n", ""),                         # end of block not signalled
    ("lamina_scale.v", "p_sc   <= smem[{cap_bank, cap_gi}];", "p_sc   <= smem[{cap_bank, {NG_BITS{1'b0}}}];"),  # wrong group's scales
]
SCALE_MUTATION_CASE = "rand_3blocks_odd_chunks"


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
        info = write_case(d, c["t"], c["rows"], c["in_bytes"], c["lanes"], c["group"], c["x"], c.get("corrupt", False),
                          c.get("scales"))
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
    mut += simlib.mutation_check("tb_trit_chain", [TB], RTL, build / SCALE_MUTATION_CASE, SCALE_MUTATIONS)
    killed = sum(m["killed"] for m in mut)
    ok &= killed == len(mut)
    print(f"mutation check: {killed}/{len(mut)} deliberate bugs detected")
    Path(a.out).write_text(json.dumps({"all_pass": ok, "cases": results, "throughput_run": thr, "mutation_check": mut}, indent=1))
    print("ALL PASS" if ok else "FAILURES PRESENT", "->", a.out)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
