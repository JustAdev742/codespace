#!/usr/bin/env python3
"""Runs the Trail eval against a hosted reference model through Anthropic's Messages API, so the
local results can be set beside a frontier model's on the same tasks and the same graders.

    pip install anthropic          # this script only; nothing else in Waystone needs it
    ANTHROPIC_API_KEY=... python3 run_reference.py --model claude-opus-5-5 --effort medium \\
        --label ref-opus-5.5-medium

What leaves the machine: the task prompts of the task file (Trail, tasks/trail.json, unless
--tasks names another), and nothing else. No user
data, no files, no memory. The key is read from the environment by the SDK and is never written
anywhere. The replies are graded and stored here; they are used to measure, never to train
(Anthropic's terms do not allow using them to build a competing model).

Differences from run_eval.py, all forced by the API and recorded in <label>.meta.json:
  * The model thinks before answering (adaptive thinking cannot be turned off on Claude Opus 5.5;
    --effort sets how much). The local direct baselines did not think.
  * No sampling settings and no seed: the API no longer accepts them.
  * max_tokens covers thinking plus the answer, so it is 64000 instead of the task's answer cap.
  * Server-side refusal fallbacks are left off on purpose: with them a refused request would be
    answered by another model and scored as this one. A refusal is recorded as such.

Results are appended to results/<label>.jsonl as tasks finish; a run can be resumed, and
records that ended in an API error are run again. Cost is computed from the usage the API
returns and the list prices below, so it can be checked against the Console's own figures.
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import json
import os
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from graders import grade  # noqa: E402

try:
    import anthropic
except ImportError:  # pragma: no cover - only this optional script needs the SDK
    sys.exit("This script needs the Anthropic SDK: pip install anthropic")

# US dollars per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing
# (read 2026-12-16). Extend the table before running another model: unknown models are refused.
PRICES = {
    "claude-opus-5-5": {"input": 4.00, "output": 20.00, "cache_write_5m": 5.00, "cache_write_1h": 8.00, "cache_read": 0.20},
}
PRICES_SOURCE = "https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-16)"
MAX_TOKENS = 64000


def to_anthropic_tools(tools):
    """The tasks carry OpenAI-style function tools; the Messages API takes name/description/input_schema."""
    out = []
    for t in tools or []:
        fn = t["function"]
        out.append({"name": fn["name"], "description": fn.get("description", ""), "input_schema": fn["parameters"]})
    return out


def cost_usd(usage: dict, price: dict) -> float:
    cc = usage.get("cache_creation") or {}
    w1h = cc.get("ephemeral_1h_input_tokens") or 0
    w5m = (usage.get("cache_creation_input_tokens") or 0) - w1h
    dollars = ((usage.get("input_tokens") or 0) * price["input"] + (usage.get("output_tokens") or 0) * price["output"]
               + max(w5m, 0) * price["cache_write_5m"] + w1h * price["cache_write_1h"]
               + (usage.get("cache_read_input_tokens") or 0) * price["cache_read"])
    return dollars / 1e6


def run_task(client, args, task, price):
    params = {
        "model": args.model,
        "max_tokens": MAX_TOKENS,
        "messages": [{"role": m["role"], "content": m["content"]} for m in task["messages"]],
        "thinking": {"type": "adaptive"},
        "output_config": {"effort": args.effort},
    }
    tools = to_anthropic_tools(task.get("tools"))
    if tools:
        # Tool inputs here are a few words, so they are left buffered and validated by the API
        # (no eager input streaming): the grader then sees the call the API would hand an app.
        params["tools"] = tools
    t0 = time.time()
    first_event = first_text = None
    with client.messages.stream(**params) as stream:
        for event in stream:
            now = time.time() - t0
            if first_event is None and event.type == "content_block_start":
                first_event = now
            if first_text is None and event.type == "content_block_delta" and event.delta.type == "text_delta":
                first_text = now
        msg = stream.get_final_message()
        request_id = stream.request_id
    wall = time.time() - t0
    text = "".join(b.text for b in msg.content if b.type == "text")
    calls = [{"name": b.name, "arguments": b.input if isinstance(b.input, dict) else {"_raw": b.input}}
             for b in msg.content if b.type == "tool_use"]
    usage = msg.usage.to_dict()
    if msg.stop_reason == "refusal":
        ok, info = False, "refused: " + json.dumps(msg.stop_details.to_dict() if msg.stop_details else None)
    else:
        ok, info = grade({"content": text, "tool_calls": calls}, task["grader"])
    return {
        "id": task["id"], "cat": task["cat"], "level": task["level"], "pass": bool(ok), "info": str(info)[:300],
        "content": text[:4000], "tool_calls": calls, "finish": msg.stop_reason, "model": msg.model,
        "request_id": request_id, "prompt_tokens": usage.get("input_tokens"),
        "completion_tokens": usage.get("output_tokens"), "usage": usage, "cost_usd": round(cost_usd(usage, price), 6),
        "first_block_s": round(first_event, 3) if first_event is not None else None,
        "first_text_s": round(first_text, 3) if first_text is not None else None, "wall_s": round(wall, 3),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="claude-opus-5-5")
    ap.add_argument("--effort", default="medium", choices=["low", "medium", "high", "xhigh", "max"])
    ap.add_argument("--label", required=True)
    ap.add_argument("--cats", default="")
    ap.add_argument("--tasks", default=os.path.join(HERE, "tasks", "trail.json"), help="task file; default Trail")
    ap.add_argument("--ids", default="", help="comma-separated task ids")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--concurrency", type=int, default=4)
    ap.add_argument("--max-usd", type=float, default=25.0, help="stop starting tasks once this much is spent")
    args = ap.parse_args()
    if args.model not in PRICES:
        sys.exit(f"No price for {args.model}; add it to PRICES from the pricing page first.")
    price = PRICES[args.model]

    tasks = json.load(open(args.tasks))["tasks"]
    if args.cats:
        cats = set(args.cats.split(","))
        tasks = [t for t in tasks if t["cat"] in cats]
    if args.ids:
        ids = set(args.ids.split(","))
        tasks = [t for t in tasks if t["id"] in ids]
    if args.limit:
        tasks = tasks[: args.limit]

    out_path = os.path.join(HERE, "results", args.label + ".jsonl")
    kept, spent_before = [], 0.0
    if os.path.exists(out_path):
        for line in open(out_path):
            try:
                r = json.loads(line)
            except json.JSONDecodeError:
                continue
            spent_before += r.get("cost_usd") or 0.0
            if not r.get("error"):
                kept.append(r)
        with open(out_path, "w") as f:  # drop records that ended in an API error, so they run again
            for r in kept:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
    done = {r["id"] for r in kept}
    todo = [t for t in tasks if t["id"] not in done]
    print(f"[{args.label}] {len(todo)} tasks to run ({len(done)} already done, ${spent_before:.2f} spent before)", flush=True)
    if not todo:
        return

    client = anthropic.Anthropic(max_retries=6)  # reads ANTHROPIC_API_KEY; the SDK retries 429 and 5xx itself
    meta = {
        "label": args.label, "reference": True, "provider": "Anthropic Messages API", "model": args.model,
        "effort": args.effort, "thinking": {"type": "adaptive"}, "max_tokens": MAX_TOKENS, "sampling": "API defaults (not settable)",
        "system_prompt": None, "refusal_fallbacks": False, "anthropic_version": client.default_headers.get("anthropic-version"),
        "sdk": "anthropic " + anthropic.__version__, "concurrency": args.concurrency, "prices_usd_per_mtok": price,
        "prices_source": PRICES_SOURCE, "tasks": os.path.basename(args.tasks), "sent": f"the task prompts in {os.path.basename(args.tasks)} only", "started": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    lock = threading.Lock()
    spent = [spent_before]
    stop = threading.Event()
    served_by = set()

    def one(task):
        if stop.is_set():
            return None
        try:
            r = run_task(client, args, task, price)
        except anthropic.APIStatusError as e:  # recorded, and run again on the next resume
            r = {"id": task["id"], "cat": task["cat"], "level": task["level"], "pass": False, "error": True,
                 "info": f"API error {e.status_code}: {getattr(e, 'message', str(e))}"[:300]}
        except anthropic.APIConnectionError as e:
            r = {"id": task["id"], "cat": task["cat"], "level": task["level"], "pass": False, "error": True,
                 "info": f"connection error: {e}"[:300]}
        with lock:
            spent[0] += r.get("cost_usd") or 0.0
            if r.get("model"):
                served_by.add(r["model"])
            with open(out_path, "a") as out:
                out.write(json.dumps(r, ensure_ascii=False) + "\n")
            if spent[0] >= args.max_usd and not stop.is_set():
                stop.set()
                print(f"[{args.label}] spend reached ${spent[0]:.2f} (limit ${args.max_usd:.2f}); starting no more tasks", flush=True)
            print(f"[{args.label}] {task['id']:<14} {'PASS' if r['pass'] else 'fail'} {r.get('completion_tokens')}tok "
                  f"{r.get('wall_s')}s ${r.get('cost_usd', 0):.4f} (total ${spent[0]:.2f}) {r.get('info', '')[:60]}", flush=True)
        return r

    t0 = time.time()
    with cf.ThreadPoolExecutor(max_workers=max(1, args.concurrency)) as pool:
        list(pool.map(one, todo))
    rows = {}
    for line in open(out_path):
        r = json.loads(line)
        rows[r["id"]] = r
    meta.update({
        "finished": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "run_wall_s": round(time.time() - t0, 1),
        "served_by": sorted(served_by), "tasks": len(rows), "passed": sum(1 for r in rows.values() if r.get("pass")),
        "errors": sum(1 for r in rows.values() if r.get("error")),
        "input_tokens": sum((r.get("usage") or {}).get("input_tokens") or 0 for r in rows.values()),
        "output_tokens": sum((r.get("usage") or {}).get("output_tokens") or 0 for r in rows.values()),
        "cost_usd": round(sum(r.get("cost_usd") or 0.0 for r in rows.values()), 4),
        "cost_usd_including_errors_and_reruns": round(spent[0], 4),
    })
    meta_path = os.path.join(HERE, "results", args.label + ".meta.json")
    if os.path.exists(meta_path):  # a resumed run keeps the first start time
        meta["started"] = json.load(open(meta_path)).get("started", meta["started"])
    with open(meta_path, "w") as f:
        json.dump(meta, f, indent=1)
    print(f"[{args.label}] {meta['passed']}/{meta['tasks']} passed, ${meta['cost_usd']:.2f}, "
          f"{meta['input_tokens']} in / {meta['output_tokens']} out tokens, served by {meta['served_by']}", flush=True)


if __name__ == "__main__":
    main()
