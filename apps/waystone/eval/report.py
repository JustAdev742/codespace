#!/usr/bin/env python3
"""Turns the result files in results/ into the tables published in docs/MEASUREMENTS.md.

    python3 report.py                      # every run found in results/
    python3 report.py q35-4b-q4km-direct waystone-balanced-3m     # these runs, in this order
    python3 report.py --compare q35-4b-q4km-direct waystone-max-3m

Reads only what run_eval.py, run_product.py and run_reference.py wrote. Nothing is recomputed,
and a verdict is the run's own unless regrade.py re-applied a grader after a bug fix: such
records keep the run's verdict in `pass_at_run`, and the report lists every one of them. Intervals are Wilson 95% intervals;
--compare gives the exact McNemar test on the tasks where the two runs disagree.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import statistics
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
RESULTS = os.path.join(HERE, "results")
CATS = ["reason", "math", "code", "debug", "instruct", "extract", "longdoc", "context", "tools", "uncertain"]


def load(label):
    path = os.path.join(RESULTS, label + ".jsonl")
    rows = {}
    for line in open(path):
        line = line.strip()
        if not line:
            continue
        try:
            r = json.loads(line)
        except json.JSONDecodeError:
            continue
        rows[r["id"]] = r  # a resumed run may repeat a task: the last record wins
    meta = {}
    meta_path = os.path.join(RESULTS, label + ".meta.json")
    if os.path.exists(meta_path):
        meta = json.load(open(meta_path))
    return rows, meta


def wilson(k, n, z=1.96):
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    d = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / d
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (max(0.0, centre - half), min(1.0, centre + half))


def mcnemar_exact(b, c):
    """Two-sided exact test on the discordant pairs: b = only the first run passed, c = only the second."""
    n = b + c
    if n == 0:
        return 1.0
    k = min(b, c)
    tail = sum(math.comb(n, i) for i in range(k + 1)) / 2**n
    return min(1.0, 2 * tail)


def seconds(r):
    return float(r.get("wall_s") or 0.0)


def fmt_time(s):
    if s >= 5400:
        return f"{s / 3600:.1f} h"
    if s >= 90:
        return f"{s / 60:.0f} min"
    return f"{s:.0f} s"


def describe(label, meta):
    if meta.get("reference"):
        served = ", ".join(meta.get("served_by") or [meta.get("model", "?")])
        return (f"reference model on {meta.get('provider')}: `{served}`, effort `{meta.get('effort')}`, adaptive thinking "
                f"(cannot be turned off), API version {meta.get('anthropic_version')}, {meta.get('concurrency')} requests at a time; "
                f"{meta.get('input_tokens')} input and {meta.get('output_tokens')} output tokens, ${meta.get('cost_usd', 0):.2f} at list prices; "
                f"times include the network round trip")
    if "route" in meta:
        st = meta.get("settings", {})
        models = ", ".join(meta.get("installed", []))
        return f"through Waystone, route `{meta['route']}`, mode setting `{st.get('mode')}`, installed: {models}"
    if "model" in meta:
        think = f"thinking up to {meta.get('budget')} tokens" if meta.get("think") else "no thinking"
        return f"one model answering directly on this machine: {meta['model']}, {think}, context {meta.get('ctx')}, {meta.get('threads')} threads"
    return "no description recorded"


def summary_table(runs):
    out = ["| Run | Passed | 95% interval | Time for all tasks | Median per task |", "|---|---|---|---|---|"]
    for label, (rows, _) in runs.items():
        n = len(rows)
        k = sum(1 for r in rows.values() if r.get("pass"))
        lo, hi = wilson(k, n)
        times = [seconds(r) for r in rows.values()]
        out.append(f"| `{label}` | {k} of {n} | {lo * 100:.0f}–{hi * 100:.0f}% | {fmt_time(sum(times))} | {statistics.median(times):.0f} s |")
    return "\n".join(out)


def category_table(runs):
    labels = list(runs)
    cats = [c for c in CATS if any(r.get("cat") == c for rows, _ in runs.values() for r in rows.values())]
    extra = sorted({r.get("cat") for rows, _ in runs.values() for r in rows.values()} - set(cats) - {None})
    out = ["| Category | Tasks | " + " | ".join(f"`{l}`" for l in labels) + " |", "|---|---|" + "---|" * len(labels)]
    for c in cats + extra:
        sizes = {sum(1 for r in rows.values() if r.get("cat") == c) for rows, _ in runs.values()}
        cells = []
        for rows, _ in runs.values():
            got = [r for r in rows.values() if r.get("cat") == c]
            cells.append(f"{sum(1 for r in got if r.get('pass'))}" if got else "–")
        out.append(f"| {c} | {'/'.join(str(s) for s in sorted(sizes))} | " + " | ".join(cells) + " |")
    totals = [f"**{sum(1 for r in rows.values() if r.get('pass'))}**" for rows, _ in runs.values()]
    out.append(f"| **all** | | " + " | ".join(totals) + " |")
    return "\n".join(out)


def routing_report(label, rows):
    """What Waystone did in a product run: who answered, how, and how good its own labels were."""
    rs = [r for r in rows.values() if r.get("stages")]
    if not rs:
        return ""
    out = [f"#### `{label}`", ""]
    # who answered
    by_model = {}
    for r in rs:
        m = r.get("answered_by") or "nobody"
        e = by_model.setdefault(m, [0, 0, 0.0])
        e[0] += 1
        e[1] += 1 if r.get("pass") else 0
        e[2] += seconds(r)
    out += ["| Answered by | Tasks | Right | Time |", "|---|---|---|---|"]
    for m, (n, k, t) in sorted(by_model.items(), key=lambda kv: -kv[1][0]):
        out.append(f"| `{m}` | {n} | {k} | {fmt_time(t)} |")
    out.append("")
    # strategy of the final stage
    by_strategy = {}
    for r in rs:
        s = r["stages"][-1]["strategy"]
        e = by_strategy.setdefault(s, [0, 0])
        e[0] += 1
        e[1] += 1 if r.get("pass") else 0
    out += ["| Strategy of the answer | Tasks | Right |", "|---|---|---|"]
    for s, (n, k) in sorted(by_strategy.items(), key=lambda kv: -kv[1][0]):
        out.append(f"| {s} | {n} | {k} |")
    out.append("")
    # the product's own labels against the graders
    vr = sum(1 for r in rs if r.get("verified") and r.get("pass"))
    vw = sum(1 for r in rs if r.get("verified") and not r.get("pass"))
    ur = sum(1 for r in rs if not r.get("verified") and r.get("pass"))
    uw = sum(1 for r in rs if not r.get("verified") and not r.get("pass"))
    out += ["| Waystone's label | Right | Wrong |", "|---|---|---|", f"| Marked as checked | {vr} | {vw} |", f"| Not marked as checked | {ur} | {uw} |", ""]
    esc = sum(1 for r in rs if (r.get("escalations") or 0) > 0)
    rep = sum(1 for r in rs if (r.get("repairs") or 0) > 0)
    esc_right = sum(1 for r in rs if (r.get("escalations") or 0) > 0 and r.get("pass"))
    rep_right = sum(1 for r in rs if (r.get("repairs") or 0) > 0 and r.get("pass"))
    out.append(f"Handed to a larger model on {esc} tasks ({esc_right} of them right in the end); repaired by the same model on {rep} tasks ({rep_right} right in the end).")
    # the planner's forecast against what happened
    fc = [(r["expected_p"], 1.0 if r.get("pass") else 0.0, r.get("expected_seconds") or 0.0, seconds(r)) for r in rs if isinstance(r.get("expected_p"), (int, float))]
    if fc:
        out.append("")
        out.append(f"Forecast against outcome: Wayfinder expected {sum(f[0] for f in fc):.1f} right answers on these {len(fc)} tasks and {fmt_time(sum(f[2] for f in fc))} of work; "
                   f"the graders counted {sum(f[1] for f in fc):.0f} and the tasks took {fmt_time(sum(f[3] for f in fc))}.")
    errors = sum(1 for r in rows.values() if r.get("error"))
    if errors:
        out.append("")
        out.append(f"{errors} tasks ended in a server error and are counted as failed.")
    return "\n".join(out)


def compare(a_label, b_label, a, b):
    ids = sorted(set(a) & set(b))
    both = sum(1 for i in ids if a[i].get("pass") and b[i].get("pass"))
    only_a = [i for i in ids if a[i].get("pass") and not b[i].get("pass")]
    only_b = [i for i in ids if b[i].get("pass") and not a[i].get("pass")]
    neither = len(ids) - both - len(only_a) - len(only_b)
    p = mcnemar_exact(len(only_a), len(only_b))
    ta = sum(seconds(a[i]) for i in ids)
    tb = sum(seconds(b[i]) for i in ids)
    out = [f"#### `{a_label}` against `{b_label}` ({len(ids)} tasks both ran)", ""]
    out += ["| | Tasks |", "|---|---|", f"| Both right | {both} |", f"| Only `{a_label}` right | {len(only_a)} |", f"| Only `{b_label}` right | {len(only_b)} |", f"| Neither | {neither} |", ""]
    p_text = "p < 0.001" if p < 0.001 else f"p = {p:.3f}"
    out.append(f"Exact McNemar test on the {len(only_a) + len(only_b)} tasks where they differ: {p_text}. "
               f"Time: {fmt_time(ta)} against {fmt_time(tb)} ({tb / ta:.2f} times the first).")
    if only_a:
        out.append(f"Only `{a_label}`: {', '.join(only_a)}.")
    if only_b:
        out.append(f"Only `{b_label}`: {', '.join(only_b)}.")
    return "\n".join(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("labels", nargs="*")
    ap.add_argument("--compare", nargs=2, action="append", default=[], metavar=("A", "B"))
    args = ap.parse_args()
    labels = args.labels or sorted(f[:-6] for f in os.listdir(RESULTS) if f.endswith(".jsonl") and not f.startswith("."))
    runs = {}
    for label in labels:
        try:
            runs[label] = load(label)
        except FileNotFoundError:
            print(f"no results for {label}", file=sys.stderr)
            return 1
    if runs:
        print("### Runs\n")
        for label, (rows, meta) in runs.items():
            print(f"- `{label}`: {describe(label, meta)}" + (f". {meta['note']}" if meta.get("note") else ""))
            for r in rows.values():
                if r.get("regraded"):
                    print(f"  - `{r['id']}` regraded from {'pass' if r.get('pass_at_run') else 'fail'} to "
                          f"{'pass' if r.get('pass') else 'fail'}: {r['regraded']}")
        print("\n### Results\n")
        print(summary_table(runs))
        print("\n### By category\n")
        print(category_table(runs))
        ids = set.intersection(*(set(rows) for rows, _ in runs.values()))
        if len(runs) > 1 and ids:
            any_right = sum(1 for i in ids if any(rows[i].get("pass") for rows, _ in runs.values()))
            all_right = sum(1 for i in ids if all(rows[i].get("pass") for rows, _ in runs.values()))
            print(f"\nOn the {len(ids)} tasks every listed run attempted: {any_right} were solved by at least one run and {all_right} by all of them.")
        product = [routing_report(label, rows) for label, (rows, _) in runs.items()]
        product = [p for p in product if p]
        if product:
            print("\n### What Waystone did\n")
            print("\n\n".join(product))
    if args.compare:
        print("\n### Paired comparisons\n")
        for a, b in args.compare:
            print(compare(a, b, load(a)[0], load(b)[0]))
            print()
    return 0


if __name__ == "__main__":
    sys.exit(main())
