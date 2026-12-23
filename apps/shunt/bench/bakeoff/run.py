#!/usr/bin/env python3
"""Solver bake-off: for each part and solver, find the cheapest setting that is within the
same tolerance (static deflection, first frequency, numerical damping), then time it alone.

usage: python3 bench/bakeoff/run.py [--tol 0.03] [--json out.json]
Sweeping runs in parallel; the reported times come from a second, strictly serial pass.
"""
import argparse, json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BIN = os.path.join(ROOT, "build/native/shunt_bakeoff")

def run(job, T=1.0):
    part, solver, el, *args = job
    try: out = subprocess.run([BIN, part, solver, *map(str, args)], capture_output=True, text=True, timeout=20, env={**os.environ, "EL": str(el), "T": str(T)}).stdout
    except subprocess.TimeoutExpired: return None
    if "nan" in out or "inf" in out: return None      # a solver that lost its state has failed
    r = json.loads(out) if out.strip() else None
    return None if not r or "error" in r else r

def grid(part):
    els = {"tube": [4, 6, 8, 12], "rail": [4, 6, 8, 12], "ladder": [1, 2, 3]}[part]
    for el in els:
        for hz in (100, 200, 400, 800): yield (part, "implicit", el, hz)
        for var in ("euler", "midpoint"):
            for hz in (2000, 4000, 8000, 16000, 32000, 64000): yield (part, "xpbd", el, hz, 1, var)
            for hz, it in ((400, 20), (400, 100)): yield (part, "xpbd", el, hz, it, var)
            for rho in (0, 0.9, 0.95):
                for hz, it in ((400, 10), (400, 25), (400, 50), (400, 100), (800, 10), (800, 25), (800, 50), (1600, 5), (1600, 10), (1600, 25)): yield (part, "vbd", el, hz, it, var, rho)
    for bays in ((1, 2, 3, 4) if part == "ladder" else (3, 4, 6, 8, 12, 16)):
        for radius in (0.03, 0.05, 0.08, 0.12, 0.18, 0.25):
            for hz in (2000, 4000, 8000, 16000, 32000): yield (part, "nodebeam", 1, hz, bays, radius)

ap = argparse.ArgumentParser(); ap.add_argument("--tol", type=float, default=0.03); ap.add_argument("--json"); a = ap.parse_args()
jobs = [j for p in ("tube", "rail", "ladder") for j in grid(p)]
with ThreadPoolExecutor(os.cpu_count()) as ex: res = list(ex.map(run, jobs))
def ok(r): return r and r["stable"] and abs(r["static_err"]) < a.tol and abs(r["freq_err"]) < a.tol and abs(r["damping_pct"]) < 0.1
table = []
for part in ("tube", "rail", "ladder"):
    for solver in ("implicit", "xpbd", "vbd", "nodebeam"):
        good = sorted([(r["cpu_ms_per_s"], j) for j, r in zip(jobs, res) if j[0] == part and j[1] == solver and ok(r)])
        if not good:
            near = sorted([(max(abs(r["static_err"]), abs(r["freq_err"]), r["damping_pct"] * 0.3), j) for j, r in zip(jobs, res) if r and r["stable"] and j[0] == part and j[1] == solver])
            table.append({"part": part, "solver": solver, "met": False, "closest": near[0][1] if near else None, "result": run(near[0][1]) if near else None}); continue
        # re-time the five cheapest, alone, best of 5
        best = None
        for _, j in good:                                # some settings diverge later: the long run must pass too
            r = run(j, 4.0)
            if not ok(r): continue
            r = min([r] + [run(j, 4.0) for _ in range(4)], key=lambda r: r["cpu_ms_per_s"]); tried = tried + 1 if best else 1
            if not best or r["cpu_ms_per_s"] < best["cpu_ms_per_s"]: best = r
            if tried >= 4: break
        table.append({"part": part, "solver": solver, "met": best is not None, "result": best})
if a.json: json.dump(table, open(a.json, "w"), indent=1)
print(f"tolerance {a.tol:.0%} on static deflection and first frequency, damping below 0.1 % of critical; CPU ms per simulated second")
for t in table:
    r = t["result"]
    if not r: print(f"{t['part']:7} {t['solver']:9} no stable setting"); continue
    base = next((x["result"]["cpu_ms_per_s"] for x in table if x["part"] == t["part"] and x["solver"] == "nodebeam" and x["met"]), None)
    print(f"{t['part']:7} {t['solver']:9} {'ok  ' if t['met'] else 'MISS'} {r['hz']:6g} Hz  el {r['el']:2} it {r['iters']:3} {str(r['variant']):8} static {r['static_err']:+.3%} freq {r['freq_err']:+.3%} damping {r['damping_pct']:.4f}%  {r['cpu_ms_per_s']:8.3f} ms" + (f"  {base / r['cpu_ms_per_s']:5.1f}x" if base else ""))
