#!/usr/bin/env python3
"""Hypothetical game frame rates for the Strata One GPU. SPECULATIVE: no GPU, chip or phone exists.

What this is
  A scaling estimate. The phone's GPU is not designed here: it is a licensed Imagination
  configuration (gpu/strategy.md) that has not been licensed, built or measured. The closest
  real device is the Pixel 10 Pro / Pro XL, whose Tensor G5 has an Imagination DXT-48-1536
  (1,536 FP32 FLOPs per clock, about 1.1 GHz peak, TSMC N3E) - the same width as rev B's GPU.
  Published frame rates of real games on that phone are scaled by the ratio of the two GPUs'
  sustained throughput, which comes from:
    our GPU's power budget inside the 2.9 W sustained SoC cap (thermal/README.md),
    the reference GPU's estimated peak power,
    the node difference (TSMC N4P against N3E), and
    the project's own voltage-frequency model (soc/model/silicon_revb.py).
  Every uncertain input is a range; a seeded Monte Carlo gives the 10th, 50th and 90th
  percentiles. Rev A follows from rev B through the project's own rev A -> rev B ratio.

What this is not
  A benchmark. Nothing here was run on our hardware, because there is none. The weakest input
  is the reference GPU's peak power, which no source measures directly; it is inferred from
  whole-phone and whole-SoC power readings during games. Game frame rates on the reference phone
  differ between outlets and software versions by up to 2x, and are given as ranges.
  Drivers matter as much as silicon: Genshin Impact no longer lists PowerVR GPUs as supported,
  which affects any phone with this GPU family, ours included.

Usage: fps_model.py [--out results.json] [--samples N]
"""
from __future__ import annotations

import argparse
import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "soc" / "model"))
import silicon_revb as sr  # noqa: E402

# ---------------------------------------------------------------- reference GPU (REPORTED unless tagged)
REF = {
    "device": "Google Pixel 10 Pro / Pro XL (Tensor G5)",
    "gpu": "Imagination DXT-48-1536",
    "flops_per_clock": 1536,          # Android Authority, Tensor G5 GPU explained
    "peak_ghz": 1.1,                  # Android Authority; 1.69 TFLOPS FP32
    "wle_peak": 3172,                 # 3DMark Wild Life Extreme, Pixel 10 Pro (UL benchmark database)
    "node": "TSMC N3E",
}
# ESTIMATE (triangular low, mode, high). Inferred, not measured: about 10 W whole-phone in Genshin
# Impact at high settings before throttling (Nasilemak Tech) and 7.2 W average on the SoC and memory
# rails at max settings with a 60 fps cap (Android Authority); taking out the CPU (2-3 W), memory,
# display and the rest leaves roughly 4-6 W for the GPU near its peak clock.
REF_GPU_PEAK_W = (3.5, 5.0, 6.5)
# Fraction of peak the reference GPU holds in a long game run. 3DMark Wild Life Extreme stress test
# stability on the Pixel 10 Pro XL: 60% (Android Authority), 85.6% (HotHardware), 95.1% (Notebookcheck).
REF_SUSTAINED = (0.60, 0.85, 0.95)

# ---------------------------------------------------------------- our GPU (ESTIMATE)
REVB_FLOPS_PER_CLOCK = 1536           # 1.5x the rev A budget (1,024: BXT-32-1024 MC1 class, Imagination)
# N4P against N3E at the same speed: N3E -34% power against N5 (TSMC, as reported by AnandTech;
# TSMC's own page says "over 30%"), N4P -22% against N5 (TSMC press release 2874): 0.78/0.66 = 1.18.
NODE_N4P_OVER_N3E = (1.08, 1.18, 1.30)
# The GPU's share of the 2.9 W sustained SoC cap in a game: CPU 0.6-1.0 W and fabric, display
# controller and the rest 0.2-0.4 W leave 1.5-2.1 W.
GPU_BUDGET_W = (1.4, 1.8, 2.1)
# Rev B over rev A sustained GPU throughput at the same power (verification/results/silicon_revb.json).
REVB_OVER_REVA = (1.42, 1.63)
# Pixels: Pixel 10 Pro XL 1344 x 2992, ours 1260 x 2800 (architecture/system-architecture.md), 0.877x.
# A GPU-bound frame rate rises by between none and most of the inverse pixel ratio.
RES_FACTOR = (1.0, (1344 * 2992 / (1260 * 2800)) ** 0.8)
WLE_SD865 = 1106                      # Galaxy S20 5G (Snapdragon 865), UL benchmark database

# ---------------------------------------------------------------- reference game measurements (REPORTED)
# fps on the Pixel 10 Pro XL; capped=True means the game's frame cap was reached, so the reference
# GPU had headroom and only a lower bound follows for ours.
GAMES = [
    dict(game="Wuthering Waves", setting="highest", ref_fps=(44, 44), cap=60, capped=False,
         source="Notebookcheck, Pixel 10 Pro XL gaming test (31 Aug 2025)"),
    dict(game="Genshin Impact", setting="highest / max", ref_fps=(29, 40), cap=60, capped=False,
         source="Notebookcheck 29 fps at Highest (31 Aug 2025); Android Authority about 40 fps at max (later test)"),
    dict(game="PUBG Mobile", setting="Smooth graphics, Extreme frame rate", ref_fps=(60, 60), cap=60, capped=True,
         source="Notebookcheck, Pixel 10 Pro XL gaming test (31 Aug 2025)"),
    dict(game="Valorant Mobile", setting="High", ref_fps=(60, 60), cap=60, capped=True,
         source="Notebookcheck, Pixel 10 Pro XL gaming test (31 Aug 2025)"),
]
# Lighter settings: GPU work per frame at medium relative to highest. ASSUMPTION, not measured here
# (no same-device, per-preset measurement was found); shown as a scenario only.
MEDIUM_WORK = (0.5, 0.7)


def tri(rng: random.Random, t: tuple) -> float:
    return rng.triangular(t[0], t[2], t[1])


def rev_b_clock(budget_w: float, ref_peak_w: float, node: float, vf: dict) -> float:
    """Sustained clock of rev B's GPU relative to the reference's 1.1 GHz, from the VF model:
    the same width at the same voltage-frequency point costs ref_peak_w * node."""
    target = budget_w / (ref_peak_w * node)              # power relative to the reference at nominal
    p = dict(vf, sustained_cap=target)
    return sr.best_at_cap(1.0, p)["throughput"]          # w = 1: same width; includes duty-cycling


def pct(xs: list[float], q: float) -> float:
    s = sorted(xs)
    return s[min(len(s) - 1, int(q * len(s)))]


def run(samples: int, seed: int = 20261215) -> dict:
    rng = random.Random(seed)
    draws = []
    for _ in range(samples):
        vf = dict(sr.VF)
        vf["v_th"] = rng.uniform(*sr.SENS["v_th"])
        vf["alpha"] = rng.uniform(*sr.SENS["alpha"])
        vf["v_min"] = rng.uniform(*sr.SENS["v_min"])
        vf["leak_share_at_nom"] = rng.uniform(*sr.SENS["leak_share_at_nom"])
        f_b = rev_b_clock(tri(rng, GPU_BUDGET_W), tri(rng, REF_GPU_PEAK_W), tri(rng, NODE_N4P_OVER_N3E), vf)
        ratio_ab = rng.uniform(*REVB_OVER_REVA)
        sustained_ref = tri(rng, REF_SUSTAINED)
        res = rng.uniform(*RES_FACTOR)
        d = {"clock_rel_b": f_b, "ghz_b": f_b * REF["peak_ghz"], "tflops_b": f_b * REF["peak_ghz"] * REVB_FLOPS_PER_CLOCK / 1000,
             "wle_b": REF["wle_peak"] * f_b, "wle_a": REF["wle_peak"] * f_b / ratio_ab,
             "t_b": f_b / sustained_ref * res, "t_a": f_b / ratio_ab / sustained_ref * res,
             "ref_fps_u": rng.random(), "medium": rng.uniform(*MEDIUM_WORK)}
        draws.append(d)

    def stat(key):
        xs = [d[key] for d in draws]
        return {"p10": round(pct(xs, 0.1), 3), "p50": round(pct(xs, 0.5), 3), "p90": round(pct(xs, 0.9), 3)}

    gpu = {k: stat(k) for k in ("ghz_b", "tflops_b", "wle_b", "wle_a", "t_b", "t_a")}
    gpu["wle_b_over_sd865"] = {k: round(v / WLE_SD865, 2) for k, v in gpu["wle_b"].items()}
    gpu["wle_a_over_sd865"] = {k: round(v / WLE_SD865, 2) for k, v in gpu["wle_a"].items()}
    games = []
    for g in GAMES:
        row = {k: g[k] for k in ("game", "setting", "ref_fps", "cap", "capped", "source")}
        for rev in ("a", "b"):
            hi_xs, med_xs = [], []
            for d in draws:
                ref = g["ref_fps"][0] + d["ref_fps_u"] * (g["ref_fps"][1] - g["ref_fps"][0])
                fps = ref * d["t_" + rev]
                hi_xs.append(min(g["cap"], fps))
                med_xs.append(min(g["cap"], fps / d["medium"]))
            label = "lower_bound" if g["capped"] else "estimate"
            row[f"rev_{rev}"] = {label: {q: round(pct(hi_xs, p), 1) for q, p in (("p10", .1), ("p50", .5), ("p90", .9))}}
            if not g["capped"]:
                row[f"rev_{rev}"]["medium_scenario"] = {q: round(pct(med_xs, p), 1) for q, p in (("p10", .1), ("p50", .5), ("p90", .9))}
        games.append(row)
    return {"status": "SPECULATIVE - scaling estimate, not a measurement; no GPU, chip or phone exists",
            "samples": samples, "seed": seed, "reference": REF,
            "inputs": {"ref_gpu_peak_w": REF_GPU_PEAK_W, "ref_sustained_fraction": REF_SUSTAINED,
                       "node_n4p_over_n3e": NODE_N4P_OVER_N3E, "gpu_budget_w": GPU_BUDGET_W,
                       "revb_over_reva": REVB_OVER_REVA, "res_factor": RES_FACTOR, "medium_work": MEDIUM_WORK,
                       "vf_model": "soc/model/silicon_revb.py VF with its SENS ranges"},
            "gpu": gpu, "games": games,
            "notes": ["Frame caps: the estimate never exceeds the game's 60 fps cap at these settings.",
                      "CPU not modelled: the big core is Snapdragon 865 class single-thread (research/01); "
                      "the heaviest titles may be CPU-limited below the GPU figure at 60 fps.",
                      "Capped references give only a lower bound: the reference phone had headroom we cannot see.",
                      "Medium-settings rows assume medium costs 0.5-0.7x the GPU work of highest: an assumption."]}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "verification/results/fps_model.json"))
    ap.add_argument("--samples", type=int, default=20000)
    a = ap.parse_args()
    r = run(a.samples)
    g = r["gpu"]
    print(r["status"])
    print(f"rev B GPU sustained: {g['ghz_b']['p50']} GHz ({g['ghz_b']['p10']}-{g['ghz_b']['p90']}), "
          f"{g['tflops_b']['p50']} TFLOPS FP32 ({g['tflops_b']['p10']}-{g['tflops_b']['p90']})")
    for rev in ("a", "b"):
        w = g[f"wle_{rev}"]
        print(f"rev {rev.upper()} Wild Life Extreme, sustained: {w['p50']:.0f} ({w['p10']:.0f}-{w['p90']:.0f}); "
              f"x{g[f'wle_{rev}_over_sd865']['p50']} a Snapdragon 865's peak; "
              f"x{g[f't_{rev}']['p50']} the Pixel 10 Pro XL in its game tests ({g[f't_{rev}']['p10']}-{g[f't_{rev}']['p90']})")
    print(f"{'game':16s} {'setting':36s} {'Pixel 10':>9s}   {'rev A p10-p50-p90':>20s}   {'rev B p10-p50-p90':>20s}")
    for row in r["games"]:
        def fmt(d):
            k = "lower_bound" if "lower_bound" in d else "estimate"
            v = d[k]
            return ("at least " if k == "lower_bound" else "") + f"{v['p10']:.0f}-{v['p50']:.0f}-{v['p90']:.0f}"
        ref = f"{row['ref_fps'][0]}" + (f"-{row['ref_fps'][1]}" if row['ref_fps'][1] != row['ref_fps'][0] else "")
        print(f"{row['game']:16s} {row['setting']:36s} {ref:>9s}   {fmt(row['rev_a']):>20s}   {fmt(row['rev_b']):>20s}")
        if "medium_scenario" in row["rev_b"]:
            ma, mb = row["rev_a"]["medium_scenario"], row["rev_b"]["medium_scenario"]
            print(f"{'':16s} {'  medium (assumed 0.5-0.7x the work)':36s} {'':>9s}   "
                  f"{ma['p10']:.0f}-{ma['p50']:.0f}-{ma['p90']:.0f}".rjust(20) + "   " + f"{mb['p10']:.0f}-{mb['p50']:.0f}-{mb['p90']:.0f}".rjust(20))
    Path(a.out).write_text(json.dumps(r, indent=1))
    print("->", a.out)


if __name__ == "__main__":
    main()
