#!/usr/bin/env python3
"""Writes a model card for every model in models/catalog.json, to docs/models/<id>.md, plus an
index at docs/models/README.md.

A card says what the Waystone model is, which open-weight model it is based on and who made
that model, what Waystone did and did not do to it, its licence, its file and checksum, what
it needs to run, and what was measured on Waystone's test machine. The measurements come
from eval/results only: a model with no run there has a card that says so, never a number.

    python3 eval/model_cards.py           # write the cards
    python3 eval/model_cards.py --check   # exit 1 if a card is missing or out of date (for CI)
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import statistics
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CATALOG = os.path.join(ROOT, "models", "catalog.json")
RESULTS = os.path.join(HERE, "results")
OUT = os.path.join(ROOT, "docs", "models")

TIERS = {
    "pebble": "Pebble: phones and small tablets",
    "cobble": "Cobble: laptops and large phones",
    "boulder": "Boulder: desktops and gaming PCs",
    "summit": "Summit: workstations with a lot of memory",
    "tool": "Tool: not a chat model",
}
TASK_SETS = {
    "trail.json": "Trail (Waystone's own 101-task suite)",
    "dev.json": "the development set (not a benchmark: Waystone's checks were tuned on it)",
    "humanevalplus.json": "HumanEval+ (EvalPlus, 163 Python tasks)",
}
CAT_ORDER = ["reason", "math", "code", "debug", "instruct", "extract", "tools", "longdoc", "context", "uncertain", "grounded", "factual"]


def need_mb(bytes_: int, ctx: int, kv_bytes_per_token: int) -> int:
    """The same estimate the app uses (crates/core/src/catalog.rs, need_mb)."""
    per_token = kv_bytes_per_token if kv_bytes_per_token > 0 else 48 << 10
    return (bytes_ >> 20) + ((ctx * per_token) >> 20) + 250


def gb(n: float) -> str:
    return f"{n / 1e9:.2f} GB"


def setting(meta: dict) -> str:
    kw = meta.get("kwargs") or {}
    if "reasoning_effort" in kw and not kw.get("enable_thinking"):
        return f"reasoning effort {kw['reasoning_effort']}"
    if meta.get("think") or kw.get("enable_thinking"):
        return "thinking on" + (f", effort {kw['reasoning_effort']}" if "reasoning_effort" in kw else "")
    return "direct (no thinking)"


def load_runs() -> dict[str, list[dict]]:
    """Direct runs of one model file, keyed by the file name they ran."""
    runs: dict[str, list[dict]] = {}
    for meta_path in sorted(glob.glob(os.path.join(RESULTS, "*.meta.json"))):
        meta = json.load(open(meta_path))
        model_file = meta.get("model")
        rows_path = meta_path[: -len(".meta.json")] + ".jsonl"
        if not model_file or not os.path.exists(rows_path) or "route" in meta:
            continue  # product runs and reference runs belong to MEASUREMENTS.md, not a model card
        rows = []
        for line in open(rows_path):
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError:
                pass
        if not rows:
            continue
        by_cat: dict[str, list[bool]] = {}
        for r in rows:
            by_cat.setdefault(r.get("cat", "?"), []).append(bool(r.get("pass")))
        walls = [r["wall_s"] for r in rows if r.get("wall_s")]
        tps = [r["gen_tps"] for r in rows if r.get("gen_tps")]
        runs.setdefault(os.path.basename(model_file), []).append({
            "label": meta["label"],
            "started": (meta.get("started") or "")[:10],
            "tasks": meta.get("tasks") or "trail.json",
            "setting": setting(meta),
            "passed": sum(r.get("pass", False) for r in rows),
            "total": len(rows),
            "by_cat": by_cat,
            "median_s": statistics.median(walls) if walls else None,
            "gen_tps": statistics.median(tps) if tps else None,
        })
    return runs


def load_calibration(model_id: str) -> dict | None:
    path = os.path.join(RESULTS, f"calibration-{model_id}.json")
    if not os.path.exists(path):
        return None
    d = json.load(open(path))
    return d[0] if isinstance(d, list) and d else None


def run_rows(runs: list[dict]) -> list[str]:
    out = ["| Date | Tasks | Setting | Solved | By category | Median time per task | Writing speed |",
           "|---|---|---|---|---|---|---|"]
    for r in sorted(runs, key=lambda r: (r["started"], r["label"])):
        cats = sorted(r["by_cat"], key=lambda c: CAT_ORDER.index(c) if c in CAT_ORDER else 99)
        by_cat = ", ".join(f"{c} {sum(v)}/{len(v)}" for c, v in ((c, r["by_cat"][c]) for c in cats)) if len(cats) > 1 else "-"
        median = f"{r['median_s']:.0f} s" if r["median_s"] is not None else "-"
        speed = f"{r['gen_tps']:.1f} tokens/s" if r["gen_tps"] else "-"
        tasks = TASK_SETS.get(r["tasks"], r["tasks"]).split(" (")[0]
        out.append(f"| {r['started']} | {tasks} | {r['setting']} | {r['passed']}/{r['total']} | {by_cat} | {median} | {speed} |")
    return out


def card(m: dict, runs: list[dict], cal: dict | None) -> str:
    f = m["file"]
    mib = need_mb(f["bytes"], m.get("default_ctx", 8192), m.get("kv_bytes_per_token", 0))
    params = f"{m['params_b']:g}B"
    if m.get("active_params_b"):
        params += f" in total, about {m['active_params_b']:g}B active for each token (mixture of experts)"
    base_url = f"https://huggingface.co/{m['base']}" if "/" in m.get("base", "") else None
    file_url = f"https://huggingface.co/{f['repo']}/blob/{f['revision']}/{f['name']}"
    lines = [
        f"# {m['name']}",
        "",
        "<!-- Written by eval/model_cards.py from models/catalog.json and eval/results. Edit those, not this file. -->",
        "",
        m.get("summary", "").strip(),
        "",
        "| | |",
        "|---|---|",
        f"| Waystone name | {m['name']} |",
        f"| Tier | {TIERS.get(m.get('tier', ''), m.get('tier', ''))} |",
        f"| Based on | {'[' + m['base'] + '](' + base_url + ')' if base_url else m.get('base', '')}, made by {m['publisher']} |",
        f"| File | [`{f['name']}`]({file_url}), packaged by {m['packager']}, revision `{f['revision'][:12]}` |",
        f"| Quantisation | {m.get('quant', '-')} |",
        f"| Licence | {m['license']} (the licence of the weights, set by their publisher) |",
        f"| Parameters | {params} |",
        f"| Architecture | {m.get('architecture', '-')} |",
        f"| Context window | up to {m['context_max']:,} tokens; Waystone starts it at {m.get('default_ctx', 8192):,} |",
        f"| Download | {gb(f['bytes'])}, SHA-256 `{f['sha256']}` |",
        f"| Memory needed | about {mib / 1024:.1f} GB at the starting context (weights, context and working space; the app's own estimate) |",
        f"| Can do | {', '.join(m.get('capabilities', [])) or 'text'} |",
        "",
        "Downloads are in GB of 10^9 bytes, as the hosting site lists them; memory is in GB of 2^30 bytes, as operating systems report it.",
        "",
        "## What Waystone did, and did not do",
        "",
        f"Waystone did not train, fine-tune, merge or otherwise change this model. {m['name']} is Waystone's name for "
        f"the file above, used as {m['packager']} published it. The app downloads that exact revision, refuses the file "
        "unless its SHA-256 matches the one on this card, and runs it with llama.cpp on the device.",
        "",
        "What Waystone adds is the work around the model: choosing which installed model answers each request, "
        "checking answers it can check (running code against tests, redoing arithmetic, checking formats and quoted "
        "sources), sending failed answers back for repair or on to a larger model, and retrieval from the user's own "
        "files. None of that changes the weights, and none of it sends anything off the device.",
        "",
        "## Measured on Waystone's test machine",
        "",
        "Four CPU cores of a cloud Xeon, 16 GB of memory, no graphics card. These are the model's own answers "
        "(\"direct\": no Waystone checks), graded by the evaluation suite in `eval/`; `docs/MEASUREMENTS.md` has the "
        "method and the comparisons.",
        "",
    ]
    if runs:
        lines += run_rows(runs)
        lines.append("")
        lines.append("Raw results: " + ", ".join(f"`eval/results/{r['label']}.jsonl`" for r in sorted(runs, key=lambda r: r["label"])) + ".")
    else:
        lines.append("Nothing yet. Until it has been measured here, the app treats this model's accuracy as unknown "
                     "and estimates its speed from its size.")
    if cal:
        kinds = ", ".join(f"{k['kind']} {k['right']}/{k['n']}" for k in cal.get("by_kind", []))
        lines += ["", f"On-device calibration, which the router learns from: {cal['right']} of {cal['total']} right ({kinds}). "
                  f"Calibration runs the model through Waystone's checks, so it measures something different from the table above."]
    if m.get("role") == "embed":
        limits = [
            "- It does not write answers. It turns passages and questions into vectors so that Waystone's search can "
            "find the passages that match a question; a chat model then answers from them.",
            "- Search can miss a passage that is worded very differently from the question.",
        ]
    else:
        limits = [
            "- Small open models make mistakes that frontier models do not, and they state wrong things as confidently "
            "as right ones. Check anything that matters.",
            "- It knows only what was in its training data, up to its publisher's cut-off. It cannot browse.",
        ]
    limits.append("- Every number on this card comes from one machine; a phone or a laptop with a graphics card will be "
                  "slower or faster.")
    lines += ["", "## Limits", ""] + limits + [
        "",
        "## Attribution",
        "",
        f"{m['name']} is based on {m.get('base', 'an open-weight model')} by {m['publisher']}, used under the "
        f"{m['license']} licence; the file was prepared by {m['packager']}. Waystone is not affiliated with or endorsed "
        f"by them, and the model's name belongs to its owner. Read the publisher's own model card for the training data, "
        "intended uses and any usage policy that comes with the weights.",
        "",
    ]
    return "\n".join(lines)


def index(models: list[dict], runs: dict[str, list[dict]]) -> str:
    lines = [
        "# Waystone's models",
        "",
        "<!-- Written by eval/model_cards.py. Edit models/catalog.json, not this file. -->",
        "",
        "Waystone gives each open-weight model it offers a name from its own family, so the app can talk about "
        "Pebble or Boulder instead of file names. The names say what the model is for; each card says what it is "
        "based on, who made it, and what was measured. Waystone has not trained any of these models.",
        "",
        "Downloads are in GB of 10^9 bytes; memory is in GB of 2^30 bytes, as operating systems report it.",
        "",
        "| Model | Tier | Based on | Download | Memory needed | Measured here |",
        "|---|---|---|---|---|---|",
    ]
    for m in models:
        f = m["file"]
        mib = need_mb(f["bytes"], m.get("default_ctx", 8192), m.get("kv_bytes_per_token", 0))
        n = len(runs.get(f["name"], []))
        parts = [f"{n} evaluation run{'s' if n != 1 else ''}"] if n else []
        if load_calibration(m["id"]):
            parts.append("calibration")
        if m.get("measured_here"):
            parts.append("speed")
        measured = ", ".join(parts) or "not yet"
        lines.append(f"| [{m['name']}]({m['id']}.md) | {m.get('tier', '').capitalize()} | {m.get('base', '')} ({m['publisher']}) "
                     f"| {gb(f['bytes'])} | {mib / 1024:.1f} GB | {measured} |")
    lines.append("")
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="fail if a card is missing or differs from what would be written")
    args = ap.parse_args()
    models = json.load(open(CATALOG))["models"]
    runs = load_runs()
    want = {os.path.join(OUT, "README.md"): index(models, runs)}
    for m in models:
        want[os.path.join(OUT, m["id"] + ".md")] = card(m, runs.get(m["file"]["name"], []), load_calibration(m["id"]))
    if args.check:
        stale = [p for p, text in want.items() if not os.path.exists(p) or open(p).read() != text]
        extra = [p for p in glob.glob(os.path.join(OUT, "*.md")) if p not in want]
        for p in stale:
            print("out of date:", os.path.relpath(p, ROOT))
        for p in extra:
            print("no catalog entry:", os.path.relpath(p, ROOT))
        if stale or extra:
            print("Run python3 eval/model_cards.py to rewrite the cards.")
            return 1
        print(f"{len(want)} model cards are up to date.")
        return 0
    os.makedirs(OUT, exist_ok=True)
    for p, text in want.items():
        with open(p, "w") as fh:
            fh.write(text)
    print(f"Wrote {len(want)} files to {os.path.relpath(OUT, ROOT)}/")
    return 0


if __name__ == "__main__":
    sys.exit(main())
