#!/usr/bin/env python3
"""Run the lamina_scale testbench (FP16 group scales -> one FP32 rounding) in two simulators.

Clean cases: three engine shapes (1, 2 and 4 steps per group), blocks of 1 to 16 groups, both
ways a row block ends, scales of every FP16 class (normal, subnormal, signed zeros, negative,
the largest finite) and partial sums up to the 32-bit extremes, plus a block of hand-made
rounding edges: ties in both directions, a sticky bit, a carry into the exponent, exact
cancellation that FP32 accumulation would get wrong, and the smallest unit 2^-24.
Error cases inject one protocol fault each and check its sticky error bit; the non-finite
case also checks the NaN rows. A planted-bug check confirms the testbench catches each
deliberate error, and a run without gaps checks that one group per NSTEP cycles is sustained.

Usage: run_scale_tb.py [--out results.json] [--build DIR]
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
sys.path.insert(0, str(ROOT / "npu" / "model"))
sys.path.insert(0, str(ROOT / "verification"))
import scale_model as sm  # noqa: E402
import simlib  # noqa: E402

RTL = [ROOT / "npu/rtl/lamina_scale.v"]
TB = HERE / "tb_lamina_scale.v"
ONE, TINY, MAXF, NMAXF, NZERO = 0x3C00, 0x0001, 0x7BFF, 0xFBFF, 0x8000
INF, NAN16 = 0x7C00, 0x7E00


def rand_scales(rng, n: int) -> np.ndarray:
    """FP16 patterns: mostly Bonsai-like magnitudes, plus every other class."""
    out = np.empty(n, np.int64)
    for i in range(n):
        u = rng.random()
        if u < 0.45:
            e, f, sgn = int(rng.integers(8, 13)), int(rng.integers(0, 1024)), 0       # ~2^-7 .. 2^-3
        elif u < 0.70:
            e, f, sgn = int(rng.integers(1, 31)), int(rng.integers(0, 1024)), int(rng.integers(0, 2))
        elif u < 0.80:
            e, f, sgn = 0, int(rng.integers(1, 1024)), int(rng.integers(0, 2))         # subnormal
        else:
            out[i] = [0x0000, NZERO, ONE, MAXF, NMAXF, TINY, 0x0400, 0x3555][int(rng.integers(0, 8))]
            continue
        out[i] = sgn << 15 | e << 10 | f
    return out


def rand_psums(rng, n: int) -> np.ndarray:
    p = rng.integers(-16256, 16257, size=n).astype(np.int64)          # one ternary group of 128 int8
    wild = rng.random(n)
    p[wild < 0.06] = rng.integers(-(1 << 31), 1 << 31, size=int(np.sum(wild < 0.06)))
    ext = [-(1 << 31), (1 << 31) - 1, 0, 1, -1]
    p[wild > 0.97] = [ext[int(k)] for k in rng.integers(0, len(ext), size=int(np.sum(wild > 0.97)))]
    return p


def edge_block(rng, rows: int, lanes: int) -> tuple[np.ndarray, np.ndarray]:
    """3 groups. Row scale triples and per-lane partial sums chosen to hit each rounding path."""
    e24, e25, m31 = 1 << 24, 1 << 25, 1 << 31
    spec = [((ONE, ONE, ONE), [(e24 + 1, 0, 0), (e24 + 3, 0, 0)]),                 # ties: down, up
            ((ONE, ONE, ONE), [(e25 - 1, 0, 0), (e24 + 1, -e24, 0)]),              # carry; exact 1.0
            ((TINY, TINY, TINY), [(1, 0, 0), (-1, 0, 0)]),                         # +-2^-24
            ((NMAXF, MAXF, NZERO), [(-m31, -m31, 5), (m31 - 1, 0, 7)]),            # cancels to +0; big
            ((ONE, ONE, ONE), [(e25 + 3, 0, 0), (e25 + 2, 0, 0)]),                 # sticky up; tie stays
            ((0x3555, 0x2E66, 0x0400), [(12345, -999, 3), (-16256, 16256, -1)])]
    sc = rand_scales(rng, 3 * rows).reshape(3, rows)
    ps = rand_psums(rng, 3 * rows * lanes).reshape(3, rows * lanes)
    for r, (scales, lane_ps) in enumerate(spec[:rows]):
        sc[:, r] = scales
        for l, trip in enumerate(lane_ps[:lanes]):
            ps[:, r * lanes + l] = trip
    return ps, sc


def write_case(d: Path, *, rows: int, lanes: int, macs: int, ng_bits: int, blocks: list[dict],
               gap: int, end_gap: int, exp_err: int = 0, check_z: bool = True, no_wait: bool = False,
               wr_busy: bool = False, wr_delay: int = 0, force_nogap: bool = False) -> dict:
    n, nstep = rows * lanes, rows * lanes // macs
    blk, scw, evs, zs = [], [], [], []
    for b in blocks:
        ps, sc = b["psums"], b["scales"]                 # groups x items, groups x rows
        g = ps.shape[0]
        blk.append(g - 1)
        for gi in range(g):
            scw.append(sum(int(sc[gi, r]) << (16 * r) for r in range(rows)))
        for gi in range(g):
            word = sum((int(ps[gi, i]) & 0xFFFFFFFF) << (32 * i) for i in range(n))
            ctl = 0
            if gi == g - 1:
                ctl = 1 if b["end"] == "with" else 2
            if b.get("early_end_at") == gi:
                ctl |= 1
            evs.append(ctl << (32 * n) | word)
        out = sm.block_outputs(ps, sc, lanes)
        for s in range(nstep):
            zs.append(sum(out[s * macs + j] << (32 * j) for j in range(macs)))
    d.mkdir(parents=True)
    (d / "blocks.mem").write_text("".join(f"{v:x}\n" for v in blk))
    (d / "scales.mem").write_text("".join(f"{v:0{rows * 4}x}\n" for v in scw))
    (d / "events.mem").write_text("".join(f"{v:0{(32 * n + 2 + 3) // 4}x}\n" for v in evs))
    (d / "z.mem").write_text("".join(f"{v:0{macs * 8}x}\n" for v in (zs or [0])))
    step_aw = max(1, (nstep - 1).bit_length())
    (d / "scale_params.vh").write_text(
        f"`define TB_ROWS {rows}\n`define TB_LANES {lanes}\n`define TB_MACS {macs}\n`define TB_NG_BITS {ng_bits}\n"
        f"`define TB_STEP_AW {step_aw}\n`define TB_N_BLOCKS {len(blk)}\n`define TB_N_SC {len(scw)}\n"
        f"`define TB_N_EV {len(evs)}\n`define TB_N_Z {len(zs)}\n`define TB_N_ZMEM {max(1, len(zs))}\n"
        f"`define TB_GAP {gap}\n`define TB_END_GAP {end_gap}\n`define TB_EXP_ERR {exp_err}\n"
        f"`define TB_CHECK_Z {int(check_z)}\n`define TB_NO_WAIT {int(no_wait)}\n`define TB_WR_BUSY {int(wr_busy)}\n"
        f"`define TB_WR_DELAY {wr_delay}\n`define TB_LIMIT 20000\n")
    if force_nogap:
        text = (d / "scale_params.vh").read_text() + "`define TB_FORCE_NOGAP 1\n"
        (d / "scale_params.vh").write_text(text)
    return {"rows": rows, "lanes": lanes, "macs": macs, "steps_per_group": nstep, "blocks": len(blk),
            "groups": len(evs), "result_beats": len(zs), "min_group_spacing": gap, "expected_err": exp_err}


def make_blocks(rng, rows, lanes, n_blocks, max_groups, edges=True, ends=("with", "after")):
    out = []
    if edges:
        ps, sc = edge_block(rng, rows, lanes)
        out.append({"psums": ps, "scales": sc, "end": "after"})
    while len(out) < n_blocks:
        g = int(rng.integers(1, max_groups + 1))
        out.append({"psums": rand_psums(rng, g * rows * lanes).reshape(g, rows * lanes),
                    "scales": rand_scales(rng, g * rows).reshape(g, rows),
                    "end": ends[int(rng.integers(0, len(ends)))]})
    return out


def cases() -> list[dict]:
    rng = np.random.default_rng(20261215)
    mk = lambda *a, **k: make_blocks(rng, *a, **k)  # noqa: E731
    full16 = lambda r, l: {"psums": rand_psums(rng, 16 * r * l).reshape(16, r * l),  # noqa: E731
                           "scales": rand_scales(rng, 16 * r).reshape(16, r), "end": "after"}
    big = {"psums": np.full((16, 16), -(1 << 31), np.int64), "scales": np.full((16, 8), NMAXF, np.int64), "end": "with"}
    big["psums"][:, 1::2] = (1 << 31) - 1
    nanb = {"psums": rand_psums(rng, 5 * 16).reshape(5, 16), "scales": rand_scales(rng, 5 * 8).reshape(5, 8), "end": "after"}
    nanb["scales"][0, 1], nanb["scales"][2, 5] = INF, NAN16
    commit = {"psums": rand_psums(rng, 4 * 16).reshape(4, 16), "scales": rand_scales(rng, 4 * 8).reshape(4, 8),
              "end": "after", "early_end_at": 1}
    return [
        dict(name="r8_l2_m16_one_step", rows=8, lanes=2, macs=16, ng_bits=4, blocks=mk(8, 2, 10, 16), gap=1, end_gap=1),
        dict(name="r8_l2_m4_four_steps", rows=8, lanes=2, macs=4, ng_bits=4, blocks=mk(8, 2, 10, 16), gap=4, end_gap=1,
             nogap_run=True),
        dict(name="r4_l4_m8_two_steps", rows=4, lanes=4, macs=8, ng_bits=4, blocks=mk(4, 4, 8, 16), gap=2, end_gap=3),
        dict(name="one_group_blocks", rows=8, lanes=2, macs=8, ng_bits=4,
             blocks=mk(8, 2, 12, 1, edges=False, ends=("with",)), gap=2, end_gap=1),
        dict(name="sixteen_groups_extremes", rows=8, lanes=2, macs=16, ng_bits=4,
             blocks=[big, full16(8, 2), big], gap=1, end_gap=2),
        dict(name="nonfinite_scale_nan_rows", rows=8, lanes=2, macs=16, ng_bits=4,
             blocks=mk(8, 2, 1, 6, edges=False) + [nanb] + mk(8, 2, 1, 6, edges=False), gap=1, end_gap=1, exp_err=8),
        dict(name="err_overrun", rows=8, lanes=2, macs=4, ng_bits=4, blocks=mk(8, 2, 4, 16, edges=False), gap=1,
             end_gap=1, exp_err=1, check_z=False, force_nogap=True),
        dict(name="err_no_scale_bank", rows=8, lanes=2, macs=16, ng_bits=4, blocks=mk(8, 2, 3, 8, edges=False), gap=1,
             end_gap=1, exp_err=2, check_z=False, no_wait=True, wr_delay=400),
        dict(name="err_commit_early", rows=8, lanes=2, macs=16, ng_bits=4,
             blocks=mk(8, 2, 1, 4, edges=False) + [commit] + mk(8, 2, 1, 4, edges=False), gap=1, end_gap=1,
             exp_err=4, check_z=False),
        dict(name="err_write_busy_bank", rows=8, lanes=2, macs=16, ng_bits=4,
             blocks=[full16(8, 2), full16(8, 2), full16(8, 2)], gap=3, end_gap=1, exp_err=16, check_z=False,
             wr_busy=True, force_nogap=True),
    ]


FUNC_MUTATIONS = [
    ("lamina_scale.v", "{(e != 5'd0), sc_sel[9:0]}", "{1'b1, sc_sel[9:0]}"),                 # subnormal scales
    ("lamina_scale.v", "5'd0 : e - 5'd1;", "5'd0 : e;"),                                     # exponent offset
    ("lamina_scale.v", "if (g && (st || mr[0])) mr = mr + 1'b1;", "if (g) mr = mr + 1'b1;"),  # ties away, not even
    ("lamina_scale.v", "if (g && (st || mr[0]))", "if (g && mr[0])"),                        # sticky bit ignored
    ("lamina_scale.v", "                ex = ex + 1'b1;\n", ""),                              # carry into exponent
    ("lamina_scale.v", "sg ? -mag : mag", "mag"),                                            # sign of the scale
    ("lamina_scale.v", "a_last ? {AX{1'b0}} : mac_sum", "mac_sum"),                          # block not cleared
    ("lamina_scale.v", "cap_bank <= ~cap_bank;", "cap_bank <= cap_bank;"),                   # banks not alternated
    ("lamina_scale.v", "if (a_step == s) begin", "if (a_step == 0) begin"),                  # accumulators not multiplexed
    ("lamina_scale.v", "if (a_step + 1 == t) begin", "if (a_step == t) begin"),              # look-ahead a step late
    ("lamina_scale.v", "p_sel   <= p_data[j*IN_W +: IN_W];", "p_sel   <= a_data[j*IN_W +: IN_W];"),  # new group's first factor stale
]
ERR_MUTATIONS = {
    "nonfinite_scale_nan_rows": [("lamina_scale.v", "nan_acc <= p_last ? {ROWS{1'b0}} : (nan_acc | p_bad);",
                                  "nan_acc <= nan_acc | p_bad;")],                          # NaN leaks into next block
    "err_overrun": [("lamina_scale.v", "err[0]  <= 1'b1;", "err[0]  <= 1'b0;")],
    "err_no_scale_bank": [("lamina_scale.v", "if (!busy_q[cap_bank])  err[1] <= 1'b1;", "")],
    "err_commit_early": [("lamina_scale.v", "if (y_end && !cap_last) err[2] <= 1'b1;", "")],
    "err_write_busy_bank": [("lamina_scale.v", "if ((sc_we || sc_publish) && busy_q[sc_bank]) err[4] <= 1'b1;", "")],
}
FUNC_CASE = "r8_l2_m4_four_steps"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "verification/results/scale_stage.json"))
    ap.add_argument("--build", default=str(ROOT / "build/scale"))
    a = ap.parse_args()
    build = Path(a.build)
    golden = sm.self_test()
    print("golden model self-test:", golden)
    ok, results, thr = True, [], None
    for c in cases():
        d = build / c["name"]
        if d.exists():
            shutil.rmtree(d)
        info = write_case(d, rows=c["rows"], lanes=c["lanes"], macs=c["macs"], ng_bits=c["ng_bits"], blocks=c["blocks"],
                          gap=c["gap"], end_gap=c["end_gap"], exp_err=c.get("exp_err", 0),
                          check_z=c.get("check_z", True), no_wait=c.get("no_wait", False),
                          wr_busy=c.get("wr_busy", False), wr_delay=c.get("wr_delay", 0),
                          force_nogap=c.get("force_nogap", False))
        sims = simlib.run_two_sims("tb_lamina_scale", [TB, *RTL], d)
        ok &= simlib.both_pass(sims)
        results.append({"case": c["name"], **info, "simulators": sims})
        print(f"{c['name']:26s} steps={info['steps_per_group']} blocks={info['blocks']:2d} groups={info['groups']:3d} "
              + "  ".join(f"{k}={v['result']} ({v['detail'][:58]})" for k, v in sims.items()))
        if c.get("nogap_run"):
            thr = simlib.run_two_sims("tb_lamina_scale", [TB, *RTL], d, ["+nogap"])
            ok &= simlib.both_pass(thr)
            print("  no gaps, one group every 4 cycles: "
                  + "  ".join(f"{k}={v['result']} ({v['detail'][:58]})" for k, v in thr.items()))
    mut = simlib.mutation_check("tb_lamina_scale", [TB], RTL, build / FUNC_CASE, FUNC_MUTATIONS)
    for case, muts in ERR_MUTATIONS.items():
        mut += simlib.mutation_check("tb_lamina_scale", [TB], RTL, build / case, muts)
    killed = sum(m["killed"] for m in mut)
    ok &= killed == len(mut)
    print(f"mutation check: {killed}/{len(mut)} deliberate bugs detected")
    Path(a.out).write_text(json.dumps({"all_pass": ok, "golden_self_test": golden, "cases": results,
                                       "throughput_run": thr, "mutation_check": mut}, indent=1))
    print("ALL PASS" if ok else "FAILURES PRESENT", "->", a.out)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
