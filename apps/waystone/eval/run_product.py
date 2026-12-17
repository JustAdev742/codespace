#!/usr/bin/env python3
"""Runs the Trail eval through a running Waystone server, so that what is measured is the
product (routing, checks, repairs, tools), not one bare model.

    waystone serve --port 18500            # in another terminal; WAYSTONE_TOKEN sets the token
    python3 run_product.py --base http://127.0.0.1:18500 --token "$WAYSTONE_TOKEN" \\
        --route waystone --label waystone-balanced

--route is the model name sent to /v1/chat/completions: waystone (the mode in settings),
waystone-speed, waystone-balanced, waystone-max, or an installed model id (no routing).
--mode sets the mode separately, so `--route qwen3.5-4b-q4km --mode max` measures Waystone's
checks, repairs and voting on one fixed model, against that model's direct run.
Tasks, graders and the seed are the ones run_eval.py uses for the direct baselines. The
answer-length cap is left to Waystone. Results are appended to results/<label>.jsonl and a
run can be resumed. Nothing here leaves the machine: the server is on the loopback interface.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from graders import grade  # noqa: E402


def http(method, url, body=None, token=None, timeout=3600):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def run_task(base, token, route, task, mode=""):
    body = {"model": route, "messages": task["messages"], "seed": 7}
    if mode:
        body["waystone"] = {"mode": mode}
    if task.get("tools"):
        body["tools"] = task["tools"]
    t0 = time.time()
    d = http("POST", base + "/v1/chat/completions", body, token=token)
    wall = time.time() - t0
    msg = d["choices"][0]["message"]
    calls = []
    for c in msg.get("tool_calls") or []:
        fn = c.get("function", {})
        try:
            args = json.loads(fn.get("arguments") or "{}")
        except json.JSONDecodeError:
            args = {"_raw": fn.get("arguments")}
        calls.append({"name": fn.get("name"), "arguments": args})
    content = msg.get("content") or ""
    ok, info = grade({"content": content, "tool_calls": calls}, task["grader"])
    card = (d.get("waystone") or {}).get("route") or {}
    stages = [{"model": s["model_id"], "strategy": s["strategy"], "attempt": s["attempt"], "outcome": s["outcome"],
               "ms": s["ms"], "load_ms": s["load_ms"], "prompt_tokens": s["prompt_tokens"], "completion_tokens": s["completion_tokens"],
               "checks": [[c["name"], c["passed"]] for c in s["checks"]]} for s in card.get("stages", [])]
    return {
        "id": task["id"], "cat": task["cat"], "level": task["level"], "pass": bool(ok), "info": info[:300],
        "content": content[:4000], "tool_calls": calls, "wall_s": round(wall, 3),
        "kind": card.get("kind"), "mode": card.get("mode"), "planned": [[r["model_id"], r["strategy"], r["think_budget"]] for r in card.get("planned", [])],
        "expected_p": card.get("expected_p"), "expected_seconds": card.get("expected_seconds"),
        "stages": stages, "answered_by": (card.get("answered_by") or {}).get("model_id"), "verified": card.get("verified"),
        "escalations": card.get("escalations"), "repairs": card.get("repairs"),
        "prompt_tokens": card.get("prompt_tokens"), "completion_tokens": card.get("completion_tokens"), "total_ms": card.get("total_ms"),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True)
    ap.add_argument("--token", default=os.environ.get("WAYSTONE_TOKEN", ""))
    ap.add_argument("--route", default="waystone")
    ap.add_argument("--label", required=True)
    ap.add_argument("--cats", default="")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--tasks", default=os.path.join(HERE, "tasks", "trail.json"), help="task file; default Trail. tasks/dev.json is the development set")
    ap.add_argument("--note", default="", help="free text stored with the run, e.g. which models were installed")
    ap.add_argument("--mode", default="", choices=["", "speed", "balanced", "max"], help="the mode for every task (with a model id as --route: no routing, but the mode's checks)")
    args = ap.parse_args()

    tasks = json.load(open(args.tasks))["tasks"]
    if args.cats:
        cats = set(args.cats.split(","))
        tasks = [t for t in tasks if t["cat"] in cats]
    if args.limit:
        tasks = tasks[: args.limit]

    out_path = os.path.join(HERE, "results", args.label + ".jsonl")
    done = set()
    if os.path.exists(out_path):
        for line in open(out_path):
            try:
                done.add(json.loads(line)["id"])
            except (json.JSONDecodeError, KeyError):
                pass
    todo = [t for t in tasks if t["id"] not in done]
    print(f"[{args.label}] {len(todo)} tasks to run ({len(done)} already done)", flush=True)
    if not todo:
        return

    status = http("GET", args.base + "/api/status", token=args.token)
    models = http("GET", args.base + "/api/models", token=args.token)
    installed = [m["id"] for m in models if m.get("installed")]
    settings = http("GET", args.base + "/api/settings", token=args.token)
    meta = {"label": args.label, "route": args.route, "mode": args.mode or None, "installed": installed, "version": status.get("version"),
            "settings": {k: settings.get(k) for k in ("mode", "ctx_tokens", "model_memory_mb", "threads", "run_checks")},
            "note": args.note, "tasks": os.path.basename(args.tasks), "started": time.strftime("%Y-%m-%dT%H:%M:%S")}
    t_start = time.time()
    with open(out_path, "a") as out:
        for i, task in enumerate(todo, 1):
            try:
                r = run_task(args.base, args.token, args.route, task, args.mode)
            except urllib.error.HTTPError as e:  # keep the run alive and record the failure honestly
                r = {"id": task["id"], "cat": task["cat"], "level": task["level"], "pass": False, "info": f"error: {e.code} {e.read()[:200]!r}", "error": True}
            except Exception as e:
                r = {"id": task["id"], "cat": task["cat"], "level": task["level"], "pass": False, "info": f"error: {e}"[:300], "error": True}
            out.write(json.dumps(r, ensure_ascii=False) + "\n")
            out.flush()
            route = " > ".join(f"{s['model'].split('-')[1]}:{s['outcome']}" for s in r.get("stages", []))
            print(f"[{args.label}] {i}/{len(todo)} {task['id']:<14} {'PASS' if r['pass'] else 'fail'} {r.get('wall_s')}s [{route}] {r.get('info', '')[:60]}", flush=True)
    meta["wall_s"] = round(time.time() - t_start, 1)
    with open(os.path.join(HERE, "results", args.label + ".meta.json"), "w") as f:
        json.dump(meta, f, indent=1)


if __name__ == "__main__":
    main()
