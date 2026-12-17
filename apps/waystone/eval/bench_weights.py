#!/usr/bin/env python3
"""A/B of llama.cpp weight repacking: speed and memory, same prompts, alternating order.

    WAYSTONE_LLAMA_SERVER=/path/llama-server python3 bench_weights.py results/weights-ab.json MODEL.gguf [MODEL.gguf ...]

Produced the table in docs/MEASUREMENTS.md section 2.1 (Linux only: it reads /proc).

For each model: four engine starts in the order repack, no-repack, no-repack, repack
(so drift over time affects both arms alike). Each start: wait for /health, one warm-up
request, then three timed requests (589-token prompt, 128 generated tokens, prompt cache
off). Records prompt and generation speed, load time and the anonymous / file-backed split.
"""
import json, os, subprocess, sys, time, urllib.request, urllib.error

BIN = os.environ.get("WAYSTONE_LLAMA_SERVER", "llama-server")
PORT = 18779
PASSAGE = ("The settlement grew where two old roads crossed a shallow river. Traders stopped to water their animals, "
           "a smith set up beside the ford, and within a generation there was a market every seventh day. ") * 14


def status(pid):
    out = {}
    for line in open(f"/proc/{pid}/status"):
        k, _, v = line.partition(":")
        if k in ("VmRSS", "RssAnon", "RssFile", "RssShmem"):
            out[k] = int(v.split()[0]) // 1024
    return out


def ask(max_tokens, n):
    body = {"messages": [{"role": "user", "content": f"[{n}] " + PASSAGE + "\n\nWrite a short history of this town in about two hundred words."}],
            "max_tokens": max_tokens, "temperature": 0.7, "seed": n, "cache_prompt": False, "ignore_eos": True,
            "chat_template_kwargs": {"enable_thinking": False}}
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}/v1/chat/completions", data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    t = json.load(urllib.request.urlopen(req, timeout=1800))["timings"]
    return {"prompt_n": t["prompt_n"], "prompt_tps": t["prompt_per_second"], "gen_n": t["predicted_n"], "gen_tps": t["predicted_per_second"]}


def one(model, repack):
    args = [BIN, "-m", model, "--host", "127.0.0.1", "--port", str(PORT), "-c", "4096", "-t", "4", "-np", "1", "--no-webui", "--offline", "--cache-ram", "0"]
    if not repack:
        args.append("--no-repack")
    t0 = time.time()
    proc = subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        while True:
            if proc.poll() is not None:
                raise SystemExit("engine exited")
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/health", timeout=2) as r:
                    if r.status == 200:
                        break
            except (urllib.error.URLError, urllib.error.HTTPError, OSError):
                pass
            time.sleep(0.1)
        load_s = time.time() - t0
        ask(16, 0)
        runs = [ask(128, n) for n in (1, 2, 3)]
        mem = status(proc.pid)
        return {"model": os.path.basename(model), "repack": repack, "load_s": round(load_s, 2), "runs": runs, "mem": mem}
    finally:
        proc.terminate()
        proc.wait(timeout=30)


def main():
    out_path, models = sys.argv[1], sys.argv[2:]
    results = []
    for m in models:
        for repack in (True, False, False, True):
            r = one(m, repack)
            g = [x["gen_tps"] for x in r["runs"]]
            p = [x["prompt_tps"] for x in r["runs"]]
            print(f"{r['model']:<28} repack={'on ' if repack else 'off'} load {r['load_s']:5.1f}s  write {min(g):5.2f}-{max(g):5.2f} tok/s  read {min(p):5.0f}-{max(p):5.0f} tok/s  "
                  f"anon {r['mem']['RssAnon']:5d} MiB file {r['mem']['RssFile']:5d} MiB", flush=True)
            results.append(r)
            json.dump(results, open(out_path, "w"), indent=1)


if __name__ == "__main__":
    main()
