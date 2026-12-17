#!/usr/bin/env python3
"""Run the integrated Tier-W testbench: flash model -> strata_carousel -> lamina_gemv.

Each case lays a weight matrix out as one flash extent per bit-plane ("track"),
streams it for several sweeps at a chosen precision and checks results, page
read counts and read-disturb accounting, then aborts sweeps at random moments
and checks the flash side, the counters and the sweep that follows.
Verilator + Icarus + mutation check.

Usage: run_carousel_tb.py [--out results.json] [--build DIR] [--only NAME]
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
import lamina_model as lm  # noqa: E402
import simlib  # noqa: E402

RTL = [ROOT / "memory/rtl/strata_fifo.v", ROOT / "memory/rtl/strata_carousel.v",
       ROOT / "npu/rtl/lamina_dot64.sv", ROOT / "npu/rtl/lamina_gemv.sv"]
TB = [HERE / "tb_carousel.v", HERE / "nand_track_model.v"]
PAGE_BEATS, FIFO_AW, BASE0, SWEEPS, ABORTS = 8, 4, 3, 5, 12

MUTATIONS = [
    ("strata_carousel.v", "wire             active = (t == 0) || (t <= cfg_planes);", "wire             active = 1'b1;"),
    ("strata_carousel.v", "else if (req_q && rd_ack[t])   reads <= reads + 32'd1;", "else if (req_q && rd_ack[t])   reads <= reads + 32'd2;"),
    ("strata_carousel.v", ".pop(fire && !commit && (pl == t)),", ".pop(fire && (pl == t)),"),
    ("strata_carousel.v", "if (chunk == cfg_chunks - 16'd1) commit <= 1'b1;", "if (chunk == cfg_chunks) commit <= 1'b1;"),
    ("strata_carousel.v", "page_ptr <= page_ptr + 1'b1;", "page_ptr <= page_ptr;"),
    # abort: drain not waited for; start accepted during the drain; a page requested after the abort;
    # a page read during the drain not counted; the fetchers stopped dead; done raised by an abort
    ("strata_carousel.v", "if (aborting && !(|in_flight)) aborting <= 1'b0;", "if (aborting) aborting <= 1'b0;"),
    ("strata_carousel.v", "wire                  go      = start && !busy && !aborting;", "wire                  go      = start && !busy;"),
    ("strata_carousel.v", "if (busy && !abort && !waiting && !req_q", "if (busy && !waiting && !req_q"),
    ("strata_carousel.v", "else if (req_q && rd_ack[t])   reads <= reads + 32'd1;", "else if (req_q && rd_ack[t] && busy) reads <= reads + 32'd1;"),
    ("strata_carousel.v", "end else if (busy || aborting) begin", "end else if (busy) begin"),
    ("strata_carousel.v", "busy <= 1'b0; commit <= 1'b0; aborting <= 1'b1;", "busy <= 1'b0; commit <= 1'b0; aborting <= 1'b1; done <= 1'b1;"),
]
MUTATION_CASE = "rand_4bit_top2"


def track_images(q: np.ndarray, rows: int, nmag: int) -> list[list[int]]:
    """Per-track beat lists: track 0 = sign plane, track i = magnitude plane nmag-i, in sweep order."""
    full = lm.stream_entries(q, rows, nmag, nmag)
    tracks: list[list[int]] = [[] for _ in range(nmag + 1)]
    t = 0
    for op, data in full:
        if op == lm.OP_COMMIT:
            continue
        t = 0 if op == lm.OP_SIGN else t + 1
        tracks[t].append(data)
    return tracks


def cases() -> list[dict]:
    rng = np.random.default_rng(7)

    def rnd(rows, cols, nmag):
        qmax = (1 << nmag) - 1
        return rng.integers(-qmax, qmax + 1, size=(rows, cols), dtype=np.int16).astype(np.int8)

    def act(lanes, cols):
        return rng.integers(-128, 128, size=(lanes, cols), dtype=np.int16).astype(np.int8)

    real = np.load(ROOT / "npu/tb/vectors/real_w_codes.npy")
    return [
        dict(name="rand_4bit_full", q=rnd(32, 320, 3), x=act(1, 320), rows=8, nmag=3, k=3),
        dict(name="rand_4bit_top2", q=rnd(32, 320, 3), x=act(2, 320), rows=8, nmag=3, k=2),
        dict(name="rand_4bit_top1", q=rnd(16, 192, 3), x=act(1, 192), rows=8, nmag=3, k=1),
        dict(name="rand_8bit_top4", q=rnd(16, 192, 7), x=act(2, 192), rows=4, nmag=7, k=4),
        dict(name="real_smollm2_ffn_up", q=real, x=act(2, real.shape[1]), rows=8, nmag=3, k=3),
    ]


def simulate(case: dict, build: Path) -> dict:
    d = build / case["name"]
    if d.exists():
        shutil.rmtree(d)
    q, rows, nmag, k = case["q"], case["rows"], case["nmag"], case["k"]
    info = lm.write_vectors(d, q, case["x"], rows, nmag, k)
    tracks = track_images(q, rows, nmag)
    beats = len(tracks[0])
    pages = -(-beats // PAGE_BEATS)
    npages = BASE0 + len(tracks) + pages + 2
    rng = np.random.default_rng(99)
    digits = rows * 16
    with open(d / "nand.mem", "w") as f:
        for t, tr in enumerate(tracks):
            img = [int.from_bytes(rng.bytes(rows * 8), "little") for _ in range(npages * PAGE_BEATS)]  # junk elsewhere
            start = (BASE0 + t) * PAGE_BEATS
            img[start:start + beats] = tr
            f.writelines(f"{w:0{digits}x}\n" for w in img)
    budget = 2 * pages + 1          # scrub request appears after the third sweep
    (d / "carousel.vh").write_text(
        f"`define TB_TRACKS {nmag + 1}\n`define TB_PAGE_BEATS {PAGE_BEATS}\n`define TB_FIFO_AW {FIFO_AW}\n"
        f"`define TB_NPAGES {npages}\n`define TB_K {k}\n`define TB_N_CHUNKS {q.shape[1] // 64}\n"
        f"`define TB_PAGES {pages}\n`define TB_BUDGET {budget}\n`define TB_BASE0 {BASE0}\n`define TB_SWEEPS {SWEEPS}\n`define TB_ABORTS {ABORTS}\n")
    return {"case": case["name"], **info, "tracks": nmag + 1, "pages_per_track": pages, "sweeps": SWEEPS,
            "flash_pages_read_per_sweep": (k + 1) * pages, "flash_pages_if_full_precision": (nmag + 1) * pages,
            "simulators": simlib.run_two_sims("tb_carousel", [*TB, *RTL], d)}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "verification/results/carousel.json"))
    ap.add_argument("--build", default=str(ROOT / "build/carousel"))
    ap.add_argument("--only")
    args = ap.parse_args()
    build = Path(args.build)
    ok, results = True, []
    for c in cases():
        if args.only and c["name"] != args.only:
            continue
        r = simulate(c, build)
        results.append(r)
        ok &= simlib.both_pass(r["simulators"])
        v, i = r["simulators"]["verilator"], r["simulators"]["icarus"]
        print(f"{c['name']:22s} k={r['k']}/{r['nmag']} pages/sweep={r['flash_pages_read_per_sweep']:2d} of {r['flash_pages_if_full_precision']:2d}"
              f"  verilator={v['result']} ({v['detail'][:70]})  icarus={i['result']}")
    mutants = []
    if not args.only:
        mutants = simlib.mutation_check("tb_carousel", TB, RTL, build / MUTATION_CASE, MUTATIONS)
        killed = sum(m["killed"] for m in mutants)
        print(f"mutation check: {killed}/{len(mutants)} deliberate bugs detected")
        ok &= killed == len(mutants)
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(json.dumps({"all_pass": ok, "cases": results, "mutation_check": mutants}, indent=2))
    print("ALL PASS" if ok else "FAILURES PRESENT", "->", args.out)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
