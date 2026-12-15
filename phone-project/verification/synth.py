#!/usr/bin/env python3
"""Synthesise the project's RTL blocks with Yosys and report size.

Maps each block to the open Nangate 45 nm cell library (research library, not
manufacturable) and reports cell area and NAND2-equivalent gate count. The gate
count is technology-independent enough to budget silicon area at other nodes;
the conversion used in the architecture documents is stated there as an
estimate. Memories are synthesised as flip-flops here, so blocks are configured
with minimal buffer depths and the real SRAM is budgeted separately.

The library is not vendored. Fetch it once:
  curl -o NangateOpenCellLibrary_typical.lib \\
    https://raw.githubusercontent.com/The-OpenROAD-Project/OpenROAD-flow-scripts/master/flow/platforms/nangate45/lib/NangateOpenCellLibrary_typical.lib

Usage: synth.py --liberty NangateOpenCellLibrary_typical.lib [--out results.json]
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NAND2_UM2 = 0.798  # NAND2_X1 area in the Nangate 45 nm library

BLOCKS = [
    dict(name="lamina_dot64", top="lamina_dot64", files=["npu/rtl/lamina_dot64.sv"], params={},
         note="one 64-input signed select-and-add unit (one row x one lane x one bit-plane per clock); single balanced tree"),
    dict(name="lamina_dot64_dual_tree", top="lamina_dot64", files=["npu/rtl/lamina_dot64.sv"], params={"SINGLE_TREE": 0},
         note="the same unit in its original form (separate positive and negative trees), for comparison"),
    dict(name="lamina_gemv_r2_l1", top="lamina_gemv", files=["npu/rtl/lamina_dot64.sv", "npu/rtl/lamina_gemv.sv"], fast=True,
         params={"ROWS": 2, "LANES": 1, "CHUNKS": 2, "CHUNK_AW": 1}, note="2 rows, 1 lane; activation store reduced to 2 chunks (flip-flops)"),
    dict(name="lamina_gemv_r2_l3", top="lamina_gemv", files=["npu/rtl/lamina_dot64.sv", "npu/rtl/lamina_gemv.sv"], fast=True,
         params={"ROWS": 2, "LANES": 3, "CHUNKS": 2, "CHUNK_AW": 1, "LANE_AW": 2}, note="2 rows, 3 lanes sharing one weight stream"),
    dict(name="lamina_dot64_fast_map", top="lamina_dot64", files=["npu/rtl/lamina_dot64.sv"], params={}, fast=True,
         note="same unit with the quick mapping script used for the larger engines (shows how much that script inflates area)"),
    dict(name="spc_compress", top="spc_compress", files=["memory/rtl/spc_compress.v"], params={}, note="page compressor, 1 word per clock"),
    dict(name="spc_decompress", top="spc_decompress", files=["memory/rtl/spc_decompress.v"], params={}, note="page decompressor"),
    dict(name="strata_carousel_t4", top="strata_carousel", files=["memory/rtl/strata_fifo.v", "memory/rtl/strata_carousel.v"],
         params={"TRACKS": 4, "ROWS": 8, "PAGE_BEATS": 2, "FIFO_AW": 1}, note="4-track streamer control; FIFOs reduced to 2 entries"),
    dict(name="strata_trit_unpack_r8", top="strata_trit_unpack", files=["memory/rtl/strata_trit_unpack.v"],
         params={"ROWS": 8, "IN_BYTES": 64}, fast=True,
         note="rev B.1: 64 base-3 bytes (320 trits) in per clock, one 8-row Lamina beat out per clock; byte decode by 256 x 10 table, slot buffer as 8 banks of 4 (ROMs and banks become gates here: the chip would use compiled ROM and register-file macros)"),
    dict(name="lamina_scale_r8_l2_m8", top="lamina_scale", files=["npu/rtl/lamina_scale.v"], fast=True,
         params={"ROWS": 8, "LANES": 2, "MACS": 8, "NG_BITS": 1, "STEP_AW": 1},
         note="rev B FP16 scale stage as in the chain test: 16 outputs, 8 multiply-accumulate units, 32-bit partial sums; "
              "scale banks cut to 2 groups (flip-flops), the real scale SRAM is budgeted separately"),
    dict(name="lamina_scale_r8_l2_m2", top="lamina_scale", files=["npu/rtl/lamina_scale.v"], fast=True,
         params={"ROWS": 8, "LANES": 2, "MACS": 2, "NG_BITS": 1, "STEP_AW": 3},
         note="the same with 2 units (8 steps per group): the difference gives the cost of one unit"),
    dict(name="lamina_scale_r8_l8_m16_in16", top="lamina_scale", files=["npu/rtl/lamina_scale.v"], fast=True,
         params={"ROWS": 8, "LANES": 8, "IN_W": 16, "MACS": 16, "NG_BITS": 1, "STEP_AW": 2},
         note="a quarter of the product stage (8 rows x 32 lanes, 64 units, 4 steps per group) with 16-bit partial sums, "
              "enough for one 128-input group of int8 activations (|P| <= 16256)"),
]


def synth(block: dict, liberty: Path, work: Path) -> dict:
    work.mkdir(parents=True, exist_ok=True)
    chparam = "".join(f"chparam -set {k} {v} {block['top']}\n" for k, v in block["params"].items())
    script = (f"read_verilog -sv {' '.join(str(ROOT / f) for f in block['files'])}\n{chparam}"
              f"hierarchy -top {block['top']}\nsynth -top {block['top']} -flatten\n"
              f"dfflibmap -liberty {liberty}\nabc {'-fast ' if block.get('fast') else ''}-liberty {liberty}\nopt_clean\nstat -liberty {liberty}\n")
    ys = work / f"{block['name']}.ys"
    ys.write_text(script)
    t0 = time.time()
    p = subprocess.run(["yosys", "-q", "-l", str(work / f"{block['name']}.log"), str(ys)], capture_output=True, text=True)
    log = (work / f"{block['name']}.log").read_text() if (work / f"{block['name']}.log").exists() else p.stderr
    if p.returncode != 0:
        return {"block": block["name"], "error": (p.stderr or log)[-400:]}
    area = float(re.findall(r"Chip area for module.*?:\s*([0-9.]+)", log)[-1])
    cells = int(re.findall(r"Number of cells:\s*(\d+)", log)[-1])
    flops = sum(int(n) for n in re.findall(r"^\s+DFF\w*\s+(\d+)\s*$", log.split("Number of cells:")[-1], re.M))
    return {"block": block["name"], "note": block["note"], "params": block["params"],
            "mapping": "abc -fast (area upper bound)" if block.get("fast") else "abc default", "cells": cells, "flip_flops": flops,
            "area_um2_nangate45": round(area, 1), "nand2_equivalents": round(area / NAND2_UM2),
            "seconds": round(time.time() - t0, 1)}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--liberty", required=True)
    ap.add_argument("--out", default=str(ROOT / "verification/results/synthesis.json"))
    ap.add_argument("--build", default=str(ROOT / "build/synth"))
    ap.add_argument("--only", help="comma-separated block names; the others keep their recorded results")
    args = ap.parse_args()
    results = []
    only = set(args.only.split(",")) if args.only else None
    old = {}
    if only and Path(args.out).exists():
        old = {r["block"]: r for r in json.loads(Path(args.out).read_text())["blocks"]}
    for b in BLOCKS:
        if only and b["name"] not in only:
            if b["name"] in old:
                results.append(old[b["name"]])
            continue
        r = synth(b, Path(args.liberty).resolve(), Path(args.build))
        results.append(r)
        if "error" in r:
            print(f"{r['block']:22s} ERROR {r['error']}")
        else:
            print(f"{r['block']:22s} {r['cells']:7d} cells {r['flip_flops']:6d} flops {r['area_um2_nangate45']:10.1f} um2 "
                  f"= {r['nand2_equivalents']:7d} NAND2-eq   ({r['seconds']} s)")
    by = {r["block"]: r for r in results if "error" not in r}
    derived = {}
    if "lamina_gemv_r2_l1" in by and "lamina_gemv_r2_l3" in by:
        # adding 2 lanes to a 2-row engine adds 4 row-lane units, including their share of activation flops
        per_unit = (by["lamina_gemv_r2_l3"]["nand2_equivalents"] - by["lamina_gemv_r2_l1"]["nand2_equivalents"]) / 4
        derived = {"nand2_eq_per_row_lane_unit_incl_2_chunk_activation_regs": round(per_unit),
                   "weight_bits_per_clock_per_row_lane": 64}
        print("derived:", derived)
    Path(args.out).write_text(json.dumps({"library": "Nangate Open Cell Library 45 nm (typical), research library",
                                          "tool": subprocess.run(["yosys", "-V"], capture_output=True, text=True).stdout.strip(),
                                          "blocks": results, "derived": derived}, indent=2))
    print("wrote", args.out)


if __name__ == "__main__":
    main()
