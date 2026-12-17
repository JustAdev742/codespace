#!/usr/bin/env python3
"""Rev B silicon: process node and how wide to build the GPU under the phone's sustained power cap.

Two questions, both answered relative to rev A (N6, the GPU as budgeted):

1. Node. A phone's sustained performance is set by energy per operation: the SoC may dissipate
   2.9 W indefinitely at 25 degC (thermal/README.md). So the node is chosen on energy per
   operation and cost, not on peak clock. Area is rescaled block by block (logic, SRAM, analogue
   scale differently); energy per operation uses TSMC's published node-to-node claims, derated.

2. Width. Under a fixed power cap, a wider engine clocked lower does more work: dynamic power
   goes as C V^2 f and V falls with f, so two units at 0.6 f cost less than one at f. The gain
   stops at the minimum voltage (SRAM and timing margins), after which a wider engine only adds
   leakage and area. This is textbook (near-threshold computing, Dreslinski et al., Proc. IEEE
   2010); the model sizes it for this phone. The voltage-frequency curve is the alpha-power law
   (Sakurai and Newton, IEEE JSSC 1990) with generic parameters: ESTIMATE, to be replaced by the
   foundry's characterised curve. Sensitivity to every parameter is reported.

Nothing here is a measurement of silicon. Writes verification/results/silicon_revb.json.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# ---------------------------------------------------------------- inputs (tagged)
# Rev A area budget (architecture/soc-architecture.md), split by how each block scales.
BLOCKS = [  # name, N6 mm2, logic share, SRAM share, analogue/IO share
    ("CPU: 2 big + 6 little cores with L2", 12.6, 0.60, 0.40, 0.0),
    ("Commons SRAM pool, 12 MB", 5.0, 0.10, 0.90, 0.0),
    ("GPU (licensed)", 9.0, 0.80, 0.20, 0.0),
    ("Lamina NPU", 1.5, 0.70, 0.30, 0.0),
    ("Tier-W controller, LDPC, 8 NAND PHYs", 2.5, 0.40, 0.10, 0.50),
    ("Tier-C page compressor", 0.01, 1.0, 0.0, 0.0),
    ("LPDDR5X controller + PHY", 5.0, 0.30, 0.10, 0.60),
    ("ISP", 3.0, 0.60, 0.40, 0.0),
    ("Video codec", 3.5, 0.60, 0.40, 0.0),
    ("Display controller", 1.0, 0.70, 0.30, 0.0),
    ("USB 3.2 + DP PHY", 1.8, 0.30, 0.0, 0.70),
    ("MIPI CSI-2 / DSI PHYs", 2.2, 0.20, 0.0, 0.80),
    ("PCIe Gen 3", 1.2, 0.30, 0.0, 0.70),
    ("Audio DSP + always-on island", 1.0, 0.60, 0.40, 0.0),
    ("Security island + boot ROM", 0.8, 0.60, 0.40, 0.0),
    ("DMA, interconnect, debug, low-speed I/O", 2.0, 0.80, 0.20, 0.0),
    ("PLLs, PVT sensors, analogue, eFuse", 1.5, 0.10, 0.0, 0.90),
    ("Pad ring, ESD, integration overhead", 9.0, 0.30, 0.0, 0.70),
]
SCALE_N6_TO_N4P = {
    # ESTIMATE from foundry claims: N5 logic 1.84x N7 (TSMC), N6 1.18x N7 (TSMC), N4P +6% over N5
    # (TSMC press release 2874) -> logic area x 1.18/(1.84*1.06) = 0.61; SRAM bit cell
    # 0.027 um2 (N7) -> 0.021 um2 (N5), x 0.78; analogue and I/O do not scale.
    "logic": 1.18 / (1.84 * 1.06), "sram": 0.021 / 0.027, "analog": 1.0,
}
ENERGY_PER_OP_N4P_VS_N6 = {
    # N7 -> N5: about -30% power at the same speed (TSMC; research/04). N5 -> N4P: 22% better power
    # efficiency (TSMC press release 2874). N6 taken equal to N7 in power (TSMC gives no figure).
    "claimed": 0.70 * 0.78,
    "derated": 0.75,     # ESTIMATE: what a whole SoC typically keeps of foundry ring-oscillator claims
}
COST = {"N6": {"wafer": 9500}, "N4P": {"wafer": 17000}}   # REPORTED wafers (research/04)
# The rows above sum to 62.6 mm2; the cost model has carried 72 mm2 for rev A, i.e. 15% contingency
# for blocks not yet floorplanned. The same contingency is applied to N4P so the two compare like for like.
DIE_N6_COSTED = 72.0

# Alpha-power law and power split, normalised to the block at f = 1 and V = V_NOM.
VF = {"v_nom": 0.80, "v_th": 0.30, "alpha": 1.3, "v_min": 0.50,      # ESTIMATE, generic 5 nm-class
      "leak_share_at_nom": 0.15, "leak_v_exp": 3.0,                   # leakage ~ V^3 (ESTIMATE)
      "sustained_cap": 0.45}                                          # sustained / peak power (ESTIMATE)
SENS = {"v_th": (0.25, 0.35), "alpha": (1.1, 1.6), "v_min": (0.45, 0.60),
        "leak_share_at_nom": (0.08, 0.30), "sustained_cap": (0.30, 0.60)}
WIDTHS = [1.0, 1.25, 1.5, 2.0, 2.5, 3.0]


def gross_dies(area: float, wafer_mm: float = 300, edge: float = 3) -> int:
    d = wafer_mm - 2 * edge
    return int(math.pi * (d / 2) ** 2 / area - math.pi * d / math.sqrt(2 * area))


def die_cost(area: float, wafer: float, d0: float = 0.09) -> float:
    a = area / 100
    y = ((1 - math.exp(-a * d0)) / (a * d0)) ** 2
    return wafer / (gross_dies(area) * y)


def node() -> dict:
    s = SCALE_N6_TO_N4P
    rows, n4 = [], 0.0
    for name, a, lg, sr, an in BLOCKS:
        b = a * (lg * s["logic"] + sr * s["sram"] + an * s["analog"])
        n4 += b
        rows.append({"block": name, "n6_mm2": a, "n4p_mm2": round(b, 2)})
    n6 = sum(a for _, a, *_ in BLOCKS)
    cont = DIE_N6_COSTED / n6
    d6, d4 = DIE_N6_COSTED, n4 * cont
    return {"blocks": rows, "n6_rows_mm2": round(n6, 1), "n4p_rows_mm2": round(n4, 1), "contingency": round(cont, 3),
            "n6_die_mm2": d6, "n4p_die_mm2": round(d4, 1), "area_ratio": round(n4 / n6, 3),
            "die_cost_n6_usd": round(die_cost(d6, COST["N6"]["wafer"]), 2),
            "die_cost_n4p_usd": round(die_cost(d4, COST["N4P"]["wafer"]), 2),
            "energy_per_op_n4p_vs_n6": {k: round(v, 3) for k, v in ENERGY_PER_OP_N4P_VS_N6.items()},
            "usd_per_mm2_n4p": round(die_cost(d4, COST["N4P"]["wafer"]) / d4, 3)}


# ---------------------------------------------------------------- width under a power cap
def freq(v: float, p: dict) -> float:
    g = lambda x: (x - p["v_th"]) ** p["alpha"] / x
    return g(v) / g(p["v_nom"])


def power(w: float, v: float, p: dict) -> float:
    dyn = (1 - p["leak_share_at_nom"]) * (v / p["v_nom"]) ** 2 * freq(v, p)
    leak = p["leak_share_at_nom"] * (v / p["v_nom"]) ** p["leak_v_exp"]
    return w * (dyn + leak)


def best_at_cap(w: float, p: dict) -> dict:
    """Highest throughput w*f with power <= cap; below V_MIN the block duty-cycles."""
    cap = p["sustained_cap"]
    lo, hi = p["v_min"], p["v_nom"]
    if power(w, lo, p) > cap:                       # even at V_MIN too much: run part of the time
        duty = cap / power(w, lo, p)
        return {"v": lo, "f": freq(lo, p), "duty": duty, "throughput": w * freq(lo, p) * duty}
    if power(w, hi, p) <= cap:
        return {"v": hi, "f": 1.0, "duty": 1.0, "throughput": w}
    for _ in range(60):                              # bisect on voltage
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if power(w, mid, p) <= cap else (lo, mid)
    return {"v": lo, "f": freq(lo, p), "duty": 1.0, "throughput": w * freq(lo, p)}


def width_sweep(p: dict) -> list[dict]:
    base = best_at_cap(1.0, p)["throughput"]
    out = []
    for w in WIDTHS:
        r = best_at_cap(w, p)
        out.append({"width": w, "voltage": round(r["v"], 3), "clock": round(r["f"], 3), "duty": round(r["duty"], 3),
                    "sustained_throughput": round(r["throughput"] / base, 3),
                    "energy_per_op": round(p["sustained_cap"] / r["throughput"] / (p["sustained_cap"] / base), 3)})
    return out


def main() -> None:
    nd = node()
    gpu_n4p = next(b for b in nd["blocks"] if b["block"].startswith("GPU"))["n4p_mm2"]
    sweep = width_sweep(VF)
    sens = {}
    for k, (a, b) in SENS.items():
        sens[k] = {}
        for lab, val in (("low", a), ("high", b)):
            p = dict(VF, **{k: val})
            sens[k][lab] = {str(r["width"]): r["sustained_throughput"] for r in width_sweep(p)}
    for r in sweep:
        r["extra_gpu_mm2_n4p"] = round(gpu_n4p * (r["width"] - 1), 2)
        r["extra_usd_per_die"] = round(gpu_n4p * (r["width"] - 1) * nd["usd_per_mm2_n4p"] / 0.96, 2)
    # Serial work (one CPU core): same sustained power, lower energy per operation -> higher clock.
    clock_gain = {}
    for lab, e in ENERGY_PER_OP_N4P_VS_N6.items():
        p = dict(VF)
        base = best_at_cap(1.0, p)
        p2 = dict(VF, sustained_cap=VF["sustained_cap"] / e)       # same watts buy 1/e as much switching
        clock_gain[lab] = round(best_at_cap(1.0, p2)["throughput"] / base["throughput"], 3)
    out = {"note": "Analytical model, relative figures only; inputs tagged in soc/model/silicon_revb.py",
           "single_core_clock_gain_at_same_sustained_power": clock_gain,
           "node": nd, "vf_model": VF, "gpu_width_sweep": sweep, "sensitivity_throughput_by_width": sens}
    path = ROOT / "verification/results/silicon_revb.json"
    path.write_text(json.dumps(out, indent=1))
    print(f"rows N6 {nd['n6_rows_mm2']} -> N4P {nd['n4p_rows_mm2']} mm2 (x{nd['area_ratio']}); die with contingency {nd['n6_die_mm2']} -> {nd['n4p_die_mm2']} mm2; die ${nd['die_cost_n6_usd']} -> "
          f"${nd['die_cost_n4p_usd']}; energy/op N4P/N6 claimed {nd['energy_per_op_n4p_vs_n6']['claimed']}, "
          f"derated {nd['energy_per_op_n4p_vs_n6']['derated']}; ${nd['usd_per_mm2_n4p']}/mm2")
    print("single-core sustained clock on N4P vs N6 at the same power:", clock_gain)
    print("GPU width under the sustained cap (relative to width 1 at the same cap):")
    for r in sweep:
        print(f"  width {r['width']:4.2f}: V {r['voltage']:.3f}  clock {r['clock']:.3f}  duty {r['duty']:.2f}  "
              f"throughput x{r['sustained_throughput']:.3f}  energy/op x{r['energy_per_op']:.3f}  "
              f"+{r['extra_gpu_mm2_n4p']} mm2  +${r['extra_usd_per_die']}")
    for k, v in sens.items():
        print(f"  {k:18s} low {v['low']['1.5']:.3f}/{v['low']['2.0']:.3f}   high {v['high']['1.5']:.3f}/{v['high']['2.0']:.3f}  (x at width 1.5 / 2.0)")
    print("wrote", path)


if __name__ == "__main__":
    main()
