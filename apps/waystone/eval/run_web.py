#!/usr/bin/env python3
"""Runs the Trail eval through the web app's own turn pipeline, the code a phone runs.

    python3 run_web.py --model ~/models/Qwen3.5-2B-Q4_K_M.gguf --entry qwen3.5-2b-q4km --label web-pebble-balanced

ui/scripts/trail-web.ts is bundled and run with Node: it builds the web app's local API (the
classifier, the strategies, the calculator, the checks and corrections of src/local/answer.ts,
the system prompt and the context size a phone gets) around llama-server, which this script starts
on a loopback port with the model file given. --entry names the model in the web catalog
(ui/dist-web/catalog.json, made by `npm run build:web`); its context size for a phone is computed
by the app and must match --ctx. Answers are graded with graders.py, as every other run is, and
written to results/<label>.jsonl. A run can be resumed. Nothing leaves the machine.

--ui points at another checkout's ui/ folder, to measure an earlier version of the pipeline
with the same harness (its node_modules must exist).
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from graders import grade  # noqa: E402
from run_eval import Server  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True, help="the GGUF file llama-server loads")
    ap.add_argument("--entry", required=True, help="the model's id in the web catalog")
    ap.add_argument("--label", required=True)
    ap.add_argument("--mode", default="balanced", choices=["speed", "balanced", "max"])
    ap.add_argument("--ctx", type=int, default=8192, help="the context the app gives this model on a phone")
    ap.add_argument("--binary", default=os.environ.get("WAYSTONE_LLAMA_SERVER", "llama-server"))
    ap.add_argument("--port", type=int, default=18100)
    ap.add_argument("--threads", type=int, default=os.cpu_count() or 4)
    ap.add_argument("--tasks", default=os.path.join(HERE, "tasks", "trail.json"))
    ap.add_argument("--ui", default=os.path.join(HERE, "..", "ui"), help="the ui/ folder whose pipeline is measured")
    ap.add_argument("--cats", default="")
    args = ap.parse_args()

    ui = os.path.abspath(args.ui)
    work = os.path.join(HERE, "results", f".web-{args.label}")
    os.makedirs(work, exist_ok=True)
    catalog = json.load(open(os.path.join(HERE, "..", "ui", "dist-web", "catalog.json")))
    entry = next((m for m in catalog["models"] if m["id"] == args.entry), None)
    if entry is None:
        sys.exit(f"{args.entry} is not in ui/dist-web/catalog.json; run `npm run build:web` in ui/ first")
    entry_path = os.path.join(work, "entry.json")
    json.dump(entry, open(entry_path, "w"))
    tasks = json.load(open(args.tasks))["tasks"]
    if args.cats:
        cats = set(args.cats.split(","))
        tasks = [t for t in tasks if t["cat"] in cats]
    tasks_path = os.path.join(work, "tasks.json")
    json.dump({"tasks": tasks}, open(tasks_path, "w"))
    by_id = {t["id"]: t for t in tasks}

    # The harness always comes from this checkout; the pipeline it drives from --ui.
    harness = os.path.join(ui, "scripts", "trail-web.ts")
    if not os.path.exists(harness):
        import shutil
        shutil.copy(os.path.join(HERE, "..", "ui", "scripts", "trail-web.ts"), harness)
    bundle = os.path.join(work, "trail-web.mjs")
    subprocess.run(["npx", "rolldown", harness, "--format", "esm", "--platform", "node", "--file", bundle], cwd=ui, check=True, stdout=subprocess.DEVNULL)

    raw = os.path.join(work, "raw.jsonl")
    srv = Server(args.binary, args.model, args.port, args.ctx, args.threads, [])
    meta = {"label": args.label, "pipeline": "web", "ui": ui, "model": os.path.basename(args.model), "entry": args.entry, "mode": args.mode,
            "ctx": args.ctx, "threads": args.threads, "load_s": round(srv.load_s, 2), "tasks": os.path.basename(args.tasks),
            "started": time.strftime("%Y-%m-%dT%H:%M:%S")}
    try:
        subprocess.run(["node", bundle, "--url", srv.url, "--key", srv.key, "--entry", entry_path, "--ctx", str(args.ctx),
                        "--tasks", tasks_path, "--out", raw, "--mode", args.mode], check=True)
        meta["rss_mb_end"] = srv.rss_mb()
    finally:
        srv.stop()

    out_path = os.path.join(HERE, "results", args.label + ".jsonl")
    passed = 0
    with open(out_path, "w") as out:
        for line in open(raw):
            if not line.strip():
                continue
            r = json.loads(line)
            ok, info = grade({"content": r.get("content") or "", "tool_calls": []}, by_id[r["id"]]["grader"])
            r["pass"] = bool(ok) and not r.get("error")
            r["info"] = (r.get("error") or info)[:300]
            r["content"] = (r.get("content") or "")[:4000]
            passed += r["pass"]
            out.write(json.dumps(r, ensure_ascii=False) + "\n")
    meta["passed"] = passed
    with open(os.path.join(HERE, "results", args.label + ".meta.json"), "w") as f:
        json.dump(meta, f, indent=1)
    print(f"[{args.label}] {passed} of {len(by_id)} passed")


if __name__ == "__main__":
    main()
