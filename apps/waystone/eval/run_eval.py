#!/usr/bin/env python3
"""Runs the Trail eval against one local model served by llama-server.

    python3 run_eval.py --model /path/model.gguf --label qwen35-2b-q4km
    python3 run_eval.py --model /path/model.gguf --label qwen35-2b-q4km-think --think --budget 768 --cats reason,math,code,debug

The script starts its own llama-server on a loopback port, so nothing here
leaves the machine. Results are appended to results/<label>.jsonl and a run
can be resumed: finished task ids are skipped.
"""
from __future__ import annotations

import argparse
import json
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from graders import grade  # noqa: E402

DIRECT = {"temperature": 0.3, "top_p": 0.9, "top_k": 20, "presence_penalty": 0.0}
THINK = {"temperature": 0.6, "top_p": 0.95, "top_k": 20, "presence_penalty": 0.0}


def http(method, url, body=None, key=None, timeout=1800):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = "Bearer " + key
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


class Server:
    def __init__(self, binary, model, port, ctx, threads, extra):
        self.url = f"http://127.0.0.1:{port}"
        self.key = "trail-" + os.urandom(6).hex()
        self.log = open(os.path.join(HERE, "results", f".server-{port}.log"), "w")
        cmd = [binary, "-m", model, "--host", "127.0.0.1", "--port", str(port), "-c", str(ctx), "-t", str(threads),
               "-np", "1", "--no-webui", "--api-key", self.key] + extra
        t0 = time.time()
        self.proc = subprocess.Popen(cmd, stdout=self.log, stderr=subprocess.STDOUT)
        while True:
            if self.proc.poll() is not None:
                raise RuntimeError("llama-server exited during start-up; see " + self.log.name)
            try:
                with urllib.request.urlopen(self.url + "/health", timeout=2) as r:
                    if r.status == 200:
                        break
            except (urllib.error.URLError, ConnectionError, TimeoutError):
                pass
            time.sleep(0.25)
        self.load_s = time.time() - t0

    def rss_mb(self):
        try:
            with open(f"/proc/{self.proc.pid}/status") as f:
                for line in f:
                    if line.startswith("VmRSS:"):
                        return int(line.split()[1]) / 1024
        except OSError:
            return None

    def stop(self):
        self.proc.send_signal(signal.SIGTERM)
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        self.log.close()


def with_system(messages, system):
    """Put `system` first: before the task's own system message, or as a new one."""
    if not system:
        return messages
    if messages and messages[0]["role"] == "system":
        return [{"role": "system", "content": system + "\n" + messages[0]["content"]}] + messages[1:]
    return [{"role": "system", "content": system}] + messages


def run_task(srv, task, think, budget, kwargs=None, extra_tokens=0, sampling=None, system=""):
    body = {"messages": with_system(task["messages"], system), "max_tokens": task["max_tokens"], "seed": 7, "logprobs": True, "top_logprobs": 1,
            "cache_prompt": True}
    body.update(THINK if think else DIRECT)
    if sampling:
        body.update(sampling)
    body["chat_template_kwargs"] = {"enable_thinking": bool(think), **(kwargs or {})}
    if think:
        body["reasoning_budget_tokens"] = budget
        body["max_tokens"] = task["max_tokens"] + budget + 64
    # Models that always reason before answering (gpt-oss) spend part of max_tokens on it.
    body["max_tokens"] += extra_tokens
    if task.get("tools"):
        body["tools"] = task["tools"]
    t0 = time.time()
    d = http("POST", srv.url + "/v1/chat/completions", body, key=srv.key)
    wall = time.time() - t0
    choice = d["choices"][0]
    msg = choice["message"]
    calls = []
    for c in msg.get("tool_calls") or []:
        fn = c.get("function", {})
        try:
            args = json.loads(fn.get("arguments") or "{}")
        except json.JSONDecodeError:
            args = {"_raw": fn.get("arguments")}
        calls.append({"name": fn.get("name"), "arguments": args})
    content = msg.get("content") or ""
    lps = [t["logprob"] for t in ((choice.get("logprobs") or {}).get("content") or []) if t.get("logprob") is not None]
    ok, info = grade({"content": content, "tool_calls": calls}, task["grader"])
    tm = d.get("timings", {})
    return {
        "id": task["id"], "cat": task["cat"], "level": task["level"], "pass": bool(ok), "info": info[:300],
        "content": content[:4000], "tool_calls": calls, "reasoning_chars": len(msg.get("reasoning_content") or ""),
        "finish": choice.get("finish_reason"), "prompt_tokens": d.get("usage", {}).get("prompt_tokens"),
        "completion_tokens": d.get("usage", {}).get("completion_tokens"), "cached_tokens": tm.get("cache_n"),
        "prompt_ms": tm.get("prompt_ms"), "gen_ms": tm.get("predicted_ms"), "gen_tps": tm.get("predicted_per_second"),
        "prompt_tps": tm.get("prompt_per_second"), "wall_s": round(wall, 3),
        "lp_mean": round(sum(lps) / len(lps), 4) if lps else None, "lp_min": round(min(lps), 4) if lps else None, "lp_n": len(lps),
        "lp_tail": round(sum(lps[-16:]) / len(lps[-16:]), 4) if lps else None,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--label", required=True)
    ap.add_argument("--binary", default=os.environ.get("WAYSTONE_LLAMA_SERVER", "llama-server"))
    ap.add_argument("--port", type=int, default=18100)
    ap.add_argument("--ctx", type=int, default=8192)
    ap.add_argument("--threads", type=int, default=os.cpu_count() or 4)
    ap.add_argument("--think", action="store_true")
    ap.add_argument("--budget", type=int, default=768)
    ap.add_argument("--cats", default="")
    ap.add_argument("--only-canary", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--tasks", default=os.path.join(HERE, "tasks", "trail.json"), help="task file; default Trail. tasks/dev.json is the development set")
    ap.add_argument("--server-arg", action="append", default=[])
    ap.add_argument("--kwargs", default="", help='JSON merged into chat_template_kwargs, e.g. {"reasoning_effort": "low"}')
    ap.add_argument("--extra-tokens", type=int, default=0, help="added to every task's max_tokens")
    ap.add_argument("--sampling", default="", help='JSON overriding the sampling settings, e.g. {"temperature": 1.0, "top_p": 1.0}')
    ap.add_argument("--system", default="", help="a system message put before every task's messages (for prompt A/B tests)")
    args = ap.parse_args()

    tasks = json.load(open(args.tasks))["tasks"]
    if args.cats:
        cats = set(args.cats.split(","))
        tasks = [t for t in tasks if t["cat"] in cats]
    if args.only_canary:
        tasks = [t for t in tasks if t.get("canary")]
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

    kwargs = json.loads(args.kwargs) if args.kwargs else {}
    sampling = json.loads(args.sampling) if args.sampling else {}
    extra = []
    for a in args.server_arg:
        extra += a.split()
    srv = Server(args.binary, args.model, args.port, args.ctx, args.threads, extra)
    meta = {"label": args.label, "model": os.path.basename(args.model), "model_bytes": os.path.getsize(args.model),
            "think": args.think, "budget": args.budget if args.think else 0, "ctx": args.ctx, "threads": args.threads,
            "load_s": round(srv.load_s, 2), "sampling": {**(THINK if args.think else DIRECT), **sampling}, "tasks": os.path.basename(args.tasks),
            "kwargs": kwargs, "extra_tokens": args.extra_tokens, "server_args": extra, "system": args.system, "started": time.strftime("%Y-%m-%dT%H:%M:%S")}
    try:
        with open(out_path, "a") as out:
            for i, task in enumerate(todo, 1):
                try:
                    r = run_task(srv, task, args.think, args.budget, kwargs, args.extra_tokens, sampling, args.system)
                except Exception as e:  # keep the run alive and record the failure honestly
                    r = {"id": task["id"], "cat": task["cat"], "level": task["level"], "pass": False, "info": f"error: {e}"[:300], "error": True}
                r["rss_mb"] = srv.rss_mb()
                out.write(json.dumps(r, ensure_ascii=False) + "\n")
                out.flush()
                print(f"[{args.label}] {i}/{len(todo)} {task['id']:<14} {'PASS' if r['pass'] else 'fail'} "
                      f"{r.get('completion_tokens')}tok {r.get('wall_s')}s {r.get('info', '')[:70]}", flush=True)
        meta["rss_mb_end"] = srv.rss_mb()
    finally:
        srv.stop()
    with open(os.path.join(HERE, "results", args.label + ".meta.json"), "w") as f:
        json.dump(meta, f, indent=1)


if __name__ == "__main__":
    main()
