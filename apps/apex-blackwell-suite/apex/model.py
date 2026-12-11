"""Stage 4: performance and thermal modelling from measured telemetry.

Three questions, answered from data rather than assumed:

1. **How coupled are CPU and GPU temperatures?** Fit
   ``T_gpu = a + r_gg * P_gpu + r_gc * P_cpu`` (and the same for the CPU) on
   quasi-steady windows. ``r_gc`` is degC of GPU temperature per CPU watt: the
   shared heat-pipe effect. If the GPU is thermally limited and ``r_gc`` is
   material, cutting CPU boost in a GPU-bound game buys GPU clocks.
2. **What does a MHz cost in watts?** Fit ``P = p0 + k * f^3`` under load
   (dynamic power ~ f * V^2 with V rising roughly with f). The model gives a
   perf-per-watt optimum ``f* = (p0 / 2k)^(1/3)`` (perf ~ f): a starting point
   for the efficiency profile, which ``apex optimize --objective efficiency``
   then *measures*.
3. **Is there a shared platform budget?** When both are loaded, does
   ``P_cpu + P_gpu`` sit at a ceiling (Dynamic Boost / adapter limit)?

Pure Python (no numpy) so it runs anywhere the suite runs.
"""

from __future__ import annotations

import math
import statistics

CPU_POWER_KEYS = ("cpu_package_w", "cpu_ppt_w")
CPU_TEMP_KEYS = ("cpu_temp_c", "cpu_tctl_c")
THERMAL_BITS = 0x8 | 0x20 | 0x40   # NVML hw_slowdown, sw_thermal, hw_thermal


def solve(a: list[list[float]], b: list[float]) -> list[float]:
    """Gaussian elimination with partial pivoting."""
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for c in range(n):
        piv = max(range(c, n), key=lambda r: abs(m[r][c]))
        if abs(m[piv][c]) < 1e-12:
            raise ValueError("singular system (inputs do not vary enough to separate effects)")
        m[c], m[piv] = m[piv], m[c]
        for r in range(n):
            if r != c:
                f = m[r][c] / m[c][c]
                m[r] = [x - f * y for x, y in zip(m[r], m[c])]
    return [m[i][n] / m[i][i] for i in range(n)]


def lstsq(x: list[list[float]], y: list[float]) -> tuple[list[float], float]:
    """Least squares with intercept. Returns (coefficients incl. intercept first, R^2)."""
    rows = [[1.0] + r for r in x]
    k = len(rows[0])
    ata = [[sum(r[i] * r[j] for r in rows) for j in range(k)] for i in range(k)]
    aty = [sum(r[i] * yy for r, yy in zip(rows, y)) for i in range(k)]
    beta = solve(ata, aty)
    pred = [sum(b * v for b, v in zip(beta, r)) for r in rows]
    ybar = statistics.fmean(y)
    ss_tot = sum((yy - ybar) ** 2 for yy in y)
    ss_res = sum((yy - p) ** 2 for yy, p in zip(y, pred))
    return beta, (1 - ss_res / ss_tot) if ss_tot > 0 else 0.0


def _get(s, key):
    if isinstance(s, dict):
        return s.get(key, (s.get("extra") or {}).get(key))
    v = getattr(s, key, None)
    return v if v is not None else (s.extra or {}).get(key)


def _first(s, keys):
    for k in keys:
        v = _get(s, k)
        if isinstance(v, (int, float)):
            return float(v)
    return None


def windows(samples, seconds: float = 10.0, max_slope_c_per_s: float = 0.08) -> list[dict]:
    """Average samples into windows and keep the quasi-steady ones (temperature
    changing slowly), because a lagging temperature would bias a steady-state fit."""
    out, cur = [], []
    t0 = None
    for s in samples:
        t = _get(s, "t")
        if t0 is None:
            t0 = t
        cur.append(s)
        if t - t0 >= seconds:
            out.append(cur)
            cur, t0 = [], None
    rows = []
    for w in out:
        def avg(fn):
            xs = [v for v in (fn(s) for s in w) if v is not None]
            return statistics.fmean(xs) if xs else None
        tg = [(_get(s, "t"), _get(s, "temp_c")) for s in w if _get(s, "temp_c") is not None]
        slope = abs(tg[-1][1] - tg[0][1]) / max(1e-6, tg[-1][0] - tg[0][0]) if len(tg) > 1 else 0.0
        rows.append({"gpu_w": avg(lambda s: _get(s, "power_w")), "gpu_temp": avg(lambda s: _get(s, "temp_c")),
                     "cpu_w": avg(lambda s: _first(s, CPU_POWER_KEYS)),
                     "cpu_temp": avg(lambda s: _first(s, CPU_TEMP_KEYS)),
                     "clock": avg(lambda s: _get(s, "gpu_clock_mhz")),
                     "util": avg(lambda s: _get(s, "util_gpu_pct")), "slope": slope})
    return [r for r in rows if r["slope"] <= max_slope_c_per_s]


def fit_thermal(samples, window_s: float = 10.0) -> dict:
    rows = [r for r in windows(samples, window_s) if None not in (r["gpu_w"], r["gpu_temp"], r["cpu_w"])]
    out: dict = {"windows": len(rows)}
    if len(rows) < 4:
        out["error"] = "need at least 4 quasi-steady windows with GPU power, GPU temp and CPU power"
        return out
    x = [[r["gpu_w"], r["cpu_w"]] for r in rows]
    try:
        (a, rgg, rgc), r2 = lstsq(x, [r["gpu_temp"] for r in rows])
        out["gpu"] = {"intercept_c": round(a, 2), "c_per_gpu_w": round(rgg, 4), "c_per_cpu_w": round(rgc, 4),
                      "r2": round(r2, 3)}
        ct = [r for r in rows if r["cpu_temp"] is not None]
        if len(ct) >= 4:
            (a2, rcg, rcc), r22 = lstsq([[r["gpu_w"], r["cpu_w"]] for r in ct], [r["cpu_temp"] for r in ct])
            out["cpu"] = {"intercept_c": round(a2, 2), "c_per_gpu_w": round(rcg, 4), "c_per_cpu_w": round(rcc, 4),
                          "r2": round(r22, 3)}
    except ValueError as e:
        out["error"] = str(e) + " - run 'apex model probe' to vary CPU and GPU load independently"
    return out


def fit_power_clock(samples, min_util: float = 90.0) -> dict:
    pts = [(_get(s, "gpu_clock_mhz") / 1000.0, _get(s, "power_w")) for s in samples
           if (_get(s, "util_gpu_pct") or 0) >= min_util and _get(s, "gpu_clock_mhz") and _get(s, "power_w")]
    out: dict = {"points": len(pts)}
    clocks = {round(f, 2) for f, _ in pts}
    if len(pts) < 6 or len(clocks) < 3:
        out["error"] = "need loaded samples at 3+ distinct clocks (run clock caps, e.g. 'apex optimize --objective efficiency')"
        return out
    (p0, k), r2 = lstsq([[f ** 3] for f, _ in pts], [p for _, p in pts])
    out.update(p0_w=round(p0, 2), k_w_per_ghz3=round(k, 3), r2=round(r2, 3))
    if k <= 0 or r2 < 0.6:
        out["error"] = ("power does not follow clock in this data (mixed workloads or limits); fit it on one "
                        "workload swept across clock caps")
        return out
    if p0 > 0:
        fstar = (p0 / (2 * k)) ** (1 / 3)
        out["perf_per_watt_optimum_mhz"] = round(fstar * 1000)
        out["note"] = ("model optimum for perf ~ clock; real V/F steps and memory-bound work shift it - "
                       "treat as the centre of a measured sweep")
    return out


def shared_budget(samples, min_gpu_util: float = 90.0, min_cpu_w: float = 25.0) -> dict:
    """Is the GPU held below its *own* power limit while the CPU is busy?

    The signature of a platform budget (Dynamic Boost / adapter / EC) is a GPU
    that reports a power-cap throttle reason while drawing clearly less than the
    limit it reports, and whose shortfall grows with CPU power. A GPU alone at its
    limit, or two processors that both just get busier, do not show that.
    """
    rows = []
    for s in samples:
        g, c, lim = _get(s, "power_w"), _first(s, CPU_POWER_KEYS), _get(s, "power_limit_w")
        if (_get(s, "util_gpu_pct") or 0) >= min_gpu_util and None not in (g, c, lim):
            rb = int(_get(s, "reasons") or 0)
            if rb & THERMAL_BITS:      # thermal shortfall is a different story (see fit_thermal)
                continue
            rows.append((g, c, lim, bool(rb & 0x4)))
    if len(rows) < 10:
        return {"points": len(rows), "error": "need samples with the GPU busy and CPU package power available"}
    held = [r for r in rows if r[3] and r[0] < 0.93 * r[2] and r[1] >= min_cpu_w]
    tot = [g + c for g, c, _, _ in held] or [g + c for g, c, _, _ in rows]
    out = {"points": len(rows), "held_below_own_limit": len(held),
           "combined_max_w": round(max(tot), 1),
           "combined_p95_w": round(sorted(tot)[int(0.95 * (len(tot) - 1))], 1)}
    if len(held) >= 10:
        short = [lim - g for g, _, lim, _ in held]
        cpu = [c for _, c, _, _ in held]
        corr = _corr(cpu, short) if len(set(cpu)) > 1 else 0.0
        spread = statistics.pstdev(tot)
        out.update(shortfall_vs_cpu_correlation=round(corr, 3), combined_spread_w=round(spread, 2))
        if spread < 4.0 or corr > 0.5:
            out["interpretation"] = (f"shared budget: with the CPU busy the GPU stays below its own limit and "
                                     f"CPU+GPU sits near {statistics.fmean(tot):.0f} W - every CPU watt saved "
                                     f"can go to the GPU")
        else:
            out["interpretation"] = "GPU held below its limit, but not in step with CPU power (thermal or EC policy?)"
    else:
        out["interpretation"] = "no sign of a shared budget: the GPU reaches its own limit with the CPU busy"
    return out


def _corr(a, b):
    ma, mb = statistics.fmean(a), statistics.fmean(b)
    num = sum((x - ma) * (y - mb) for x, y in zip(a, b))
    den = math.sqrt(sum((x - ma) ** 2 for x in a) * sum((y - mb) ** 2 for y in b))
    return num / den if den else 0.0


def pareto(points: list[dict], perf_key: str = "perf", power_key: str = "power") -> list[dict]:
    """Non-dominated configurations: no other point has more perf for less or equal power."""
    pts = sorted([p for p in points if p.get(perf_key) is not None and p.get(power_key)],
                 key=lambda p: (p[power_key], -p[perf_key]))
    front, best = [], -math.inf
    for p in pts:
        if p[perf_key] > best:
            front.append(p)
            best = p[perf_key]
    return front


def efficiency_choice(points: list[dict], floor: float = 0.9, perf_key="perf", power_key="power") -> dict | None:
    """Best perf/W among configurations keeping at least ``floor`` of the best performance."""
    ok = [p for p in points if p.get(perf_key) is not None and p.get(power_key)]
    if not ok:
        return None
    top = max(p[perf_key] for p in ok)
    keep = [p for p in ok if p[perf_key] >= floor * top]
    return max(keep, key=lambda p: p[perf_key] / p[power_key])


def report(samples) -> dict:
    return {"thermal": fit_thermal(samples), "power_clock": fit_power_clock(samples),
            "shared_budget": shared_budget(samples)}


def render_markdown(r: dict) -> str:
    L = ["# APEX performance model", ""]
    th = r.get("thermal", {})
    if "gpu" in th:
        g = th["gpu"]
        L += ["## Thermal coupling", "",
              f"GPU temperature = {g['intercept_c']} + {g['c_per_gpu_w']} x GPU W + {g['c_per_cpu_w']} x CPU W "
              f"(R^2 {g['r2']}, {th['windows']} steady windows)", "",
              f"- Every 10 W the CPU stops drawing lowers the GPU by about {10 * g['c_per_cpu_w']:.1f} C."]
        if "cpu" in th:
            c = th["cpu"]
            L.append(f"- CPU temperature = {c['intercept_c']} + {c['c_per_gpu_w']} x GPU W + {c['c_per_cpu_w']} x CPU W "
                     f"(R^2 {c['r2']}).")
    else:
        L += ["## Thermal coupling", "", f"Not fitted: {th.get('error')}"]
    pc = r.get("power_clock", {})
    L += ["", "## Power vs clock", ""]
    L.append(f"P = {pc['p0_w']} W + {pc['k_w_per_ghz3']} x GHz^3 (R^2 {pc['r2']}); model perf/W optimum "
             f"~{pc.get('perf_per_watt_optimum_mhz')} MHz. {pc.get('note', '')}" if "p0_w" in pc
             else f"Not fitted: {pc.get('error')}")
    sb = r.get("shared_budget", {})
    L += ["", "## Shared CPU+GPU budget", ""]
    L.append(f"{sb['interpretation']} ({sb['held_below_own_limit']} of {sb['points']} loaded samples held below "
             f"the GPU's own limit; combined max {sb['combined_max_w']} W)." if "interpretation" in sb
             else f"Not determined: {sb.get('error')}")
    return "\n".join(L) + "\n"
