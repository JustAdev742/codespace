#!/usr/bin/env python3
"""Acceptance tests on the real product, with no network at all.

Run it inside a network namespace that has only a loopback interface, so that any attempt to
reach the internet fails at the kernel instead of depending on Waystone's own offline switch:

    unshare -rn sh -c 'python3 -I lo_up.py && python3 eval/acceptance.py \\
        --binary /path/waystone --engine /path/llama-server --data /fresh/folder \\
        --models /models/Qwen3.5-0.8B-Q4_K_M.gguf,/models/Qwen3.5-2B-Q4_K_M.gguf \\
        --out eval/results/acceptance-offline.json'

(`lo_up.py` only switches the namespace's loopback interface on; `unshare -rn` leaves it down.)

What it checks, in order, against a fresh data folder:
  1. The internet is unreachable from here (so the rest proves offline operation).
  2. Model files import without a network and match the catalog by SHA-256.
  3. Waystone starts, the offline switch can be turned on, and a chat turn on the 2B model
     gives an on-topic answer; load time and speed are recorded.
  4. A follow-up uses the conversation's context; switching to the 0.8B model mid-conversation
     keeps it.
  5. Memory can be saved, is used in a new conversation, can be edited (the edit is used) and
     deleted (no longer used).
  6. After deleting the memory and the conversations that quoted it, the deleted text is in
     none of the database files, the write-ahead log included.
  7. With a memory cap below what the 2B model needs, asking for the 2B model fails cleanly and
     an unpinned question is answered by a model that fits; the server keeps running.
  8. The privacy ledger shows no network request that went out.
  9. Erasing all user data leaves no trace of the conversations in the database files.

Every check is recorded with what was seen. The script exits 1 if any check failed.
"""
from __future__ import annotations

import argparse
import json
import os
import platform
import secrets
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

PORT = 18700


class Api:
    def __init__(self, base: str, token: str):
        self.base, self.token = base, token

    def call(self, method: str, path: str, body=None, timeout=120):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method, headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read()
                return r.status, (json.loads(raw) if raw else None)
        except urllib.error.HTTPError as e:
            raw = e.read()
            try:
                return e.code, json.loads(raw)
            except ValueError:
                return e.code, raw.decode("utf-8", "replace")

    def turn(self, cid: str, body: dict, timeout=900) -> dict:
        """One turn over the event stream: the final message (or the error) and the events."""
        req = urllib.request.Request(f"{self.base}/api/conversations/{cid}/turn", data=json.dumps(body).encode(), method="POST", headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"})
        out = {"message": None, "error": None, "events": []}
        started = time.time()
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                for raw in r:
                    line = raw.decode("utf-8", "replace").strip()
                    if not line.startswith("data:"):
                        continue
                    ev = json.loads(line[5:].strip())
                    out["events"].append(ev.get("type"))
                    if ev.get("type") == "done":
                        out["message"] = ev.get("message")
                        break
                    if ev.get("type") == "error":
                        out["error"] = {"code": ev.get("code"), "message": ev.get("message")}
                        break
        except urllib.error.HTTPError as e:
            out["error"] = {"code": e.code, "message": e.read().decode("utf-8", "replace")[:500]}
        out["seconds"] = round(time.time() - started, 1)
        return out


def database_bytes(data_dir: str) -> bytes:
    chunks = []
    for name in sorted(os.listdir(data_dir)):
        if name.startswith("waystone.db"):
            with open(os.path.join(data_dir, name), "rb") as f:
                chunks.append(f.read())
    return b"".join(chunks)


def rss_mb_of_engine(model_path: str):
    for pid in os.listdir("/proc"):
        if not pid.isdigit():
            continue
        try:
            with open(f"/proc/{pid}/cmdline", "rb") as f:
                cmd = f.read().split(b"\0")
            if not any(b"llama-server" in c for c in cmd[:1]) or model_path.encode() not in cmd:
                continue
            with open(f"/proc/{pid}/status") as f:
                for line in f:
                    if line.startswith("VmRSS:"):
                        return round(int(line.split()[1]) / 1024)
        except OSError:
            continue
    return None


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--binary", required=True)
    ap.add_argument("--engine", required=True)
    ap.add_argument("--data", required=True, help="a fresh folder; it must not exist yet")
    ap.add_argument("--models", required=True, help="comma-separated GGUF paths: the 0.8B first, then the 2B")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    small_path, main_path = args.models.split(",")
    if os.path.exists(args.data):
        sys.exit(f"{args.data} exists; the acceptance run needs a fresh data folder")

    checks = []
    facts = {"started": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "host": platform.platform(), "cpus": os.cpu_count()}

    def check(name: str, passed: bool, detail):
        checks.append({"name": name, "passed": bool(passed), "detail": detail})
        print(("PASS " if passed else "FAIL ") + name + ": " + (json.dumps(detail) if not isinstance(detail, str) else detail)[:400], flush=True)

    # 1. No internet from here.
    try:
        socket.create_connection(("1.1.1.1", 443), timeout=3).close()
        reachable = "connected"
    except OSError as e:
        reachable = str(e)
    check("internet is unreachable from this namespace", reachable != "connected", reachable)
    try:
        socket.getaddrinfo("huggingface.co", 443)
        dns = "resolved"
    except OSError as e:
        dns = str(e)
    check("name lookups fail from this namespace", dns != "resolved", dns)

    # 2. Import the model files.
    base_cmd = [args.binary, "--data", args.data, "--engine", args.engine]
    for path in (small_path, main_path):
        t0 = time.time()
        r = subprocess.run(base_cmd + ["models", "import", path], capture_output=True, text=True, timeout=900)
        check(f"import {os.path.basename(path)} without a network", r.returncode == 0, {"seconds": round(time.time() - t0, 1), "output": (r.stdout + r.stderr).strip()[-300:]})

    # 3. Start the server.
    token = secrets.token_hex(16)
    env = dict(os.environ, WAYSTONE_TOKEN=token)
    log = open(os.path.join(os.path.dirname(os.path.abspath(args.out)), ".acceptance-server.log"), "w")
    server = subprocess.Popen(base_cmd + ["serve", "--port", str(PORT)], env=env, stdout=log, stderr=subprocess.STDOUT)
    api = Api(f"http://127.0.0.1:{PORT}", token)
    up = False
    for _ in range(90):
        try:
            if api.call("GET", "/api/status", timeout=3)[0] == 200:
                up = True
                break
        except OSError:
            pass
        time.sleep(1)
    check("the server starts with no network", up, f"pid {server.pid}")
    if not up:
        server.terminate()
        return finish(args, facts, checks)
    try:
        run_checks(api, args, check, facts, small_path, main_path)
    except Exception as e:  # a crash in the middle is a failure, recorded with what was seen so far
        check("the acceptance run finished without an unexpected error", False, repr(e))
    finally:
        alive = server.poll() is None
        check("the server is still running at the end", alive, f"exit code {server.poll()}")
        server.terminate()
        try:
            server.wait(timeout=30)
        except subprocess.TimeoutExpired:
            server.kill()
    return finish(args, facts, checks)


def run_checks(api: Api, args, check, facts, small_path, main_path):
    status, models = api.call("GET", "/api/models")
    installed = {m["id"]: m for m in models if m.get("installed")}
    small = next((m for m in installed.values() if m.get("path") == small_path or m["file"]["name"] == os.path.basename(small_path)), None)
    main = next((m for m in installed.values() if m.get("path") == main_path or m["file"]["name"] == os.path.basename(main_path)), None)
    check("both models are installed and verified against the catalog", bool(small and main and small.get("verified") and main.get("verified")), {k: {"verified": v.get("verified"), "need_mb": v["assessment"]["need_mb"]} for k, v in installed.items()})
    if not (small and main):
        return
    facts["models"] = {small["id"]: small["name"], main["id"]: main["name"]}

    status, settings = api.call("PATCH", "/api/settings", {"offline": True})
    check("the offline switch turns on", status == 200 and settings.get("offline") is True, settings if status != 200 else "offline: true")

    # 3. A first answer, on the 2B.
    _, conv = api.call("POST", "/api/conversations", {"studio": "chat", "title": "Sky"})
    cid = conv["id"]
    t = api.turn(cid, {"text": "(Reference kx52.) In two sentences, explain why the sky is blue.", "model": main["id"]})
    msg = t["message"] or {}
    content = msg.get("content", "")
    route = msg.get("route") or {}
    stage = (route.get("stages") or [{}])[-1]
    rss = rss_mb_of_engine(main_path)
    facts["first_answer"] = {"model": main["id"], "seconds": t["seconds"], "load_ms": stage.get("load_ms"), "gen_tps": stage.get("gen_tps"), "prompt_tps": stage.get("prompt_tps"), "completion_tokens": stage.get("completion_tokens"), "engine_rss_mb": rss}
    on_topic = any(w in content.lower() for w in ("scatter", "wavelength", "rayleigh"))
    check("a chat answer on the 2B model, offline, on topic", bool(content) and on_topic and not t["error"], {"answer": content[:300], **facts["first_answer"], "error": t["error"]})

    # 4. Context, then a switch of model inside the conversation.
    t = api.turn(cid, {"text": "Now say it in one short sentence for a five-year-old.", "model": main["id"]})
    content = (t["message"] or {}).get("content", "")
    check("a follow-up uses the conversation so far", bool(content) and any(w in content.lower() for w in ("sky", "blue", "sun", "light")), {"answer": content[:300], "seconds": t["seconds"], "error": t["error"]})
    t = api.turn(cid, {"text": "What was the topic of my first question? Answer in a few words.", "model": small["id"]})
    msg = t["message"] or {}
    content = msg.get("content", "")
    answered = ((msg.get("route") or {}).get("answered_by") or {})
    facts["switch_answer"] = {"model": small["id"], "seconds": t["seconds"], "engine_rss_mb": rss_mb_of_engine(small_path)}
    check("switching to the 0.8B model mid-conversation keeps the context", bool(content) and "sky" in content.lower() and answered.get("model_id", small["id"]) == small["id"], {"answer": content[:300], "answered_by": answered, "error": t["error"]})

    # 5. Memory: saved, used, edited, deleted.
    status, mem = api.call("POST", "/api/memory", {"text": "The user's cat is called Tolstoy (tag zq81)."})
    check("a memory can be saved", status == 201 and mem.get("id"), mem)
    _, listed = api.call("GET", "/api/memory")
    check("saved memories can be inspected", any(m.get("id") == mem.get("id") for m in listed), [m.get("text") for m in listed])
    convs = []

    def ask_cat() -> str:
        _, c = api.call("POST", "/api/conversations", {"studio": "chat", "title": "Cat"})
        convs.append(c["id"])
        r = api.turn(c["id"], {"text": "What is my cat called? Answer with the name only.", "model": main["id"]})
        return ((r["message"] or {}).get("content") or "") + (f" [error {r['error']}]" if r["error"] else "")

    a1 = ask_cat()
    check("a new conversation uses the saved memory", "tolstoy" in a1.lower(), a1[:200])
    status, edited = api.call("PATCH", f"/api/memory/{mem['id']}", {"text": "The user's cat is called Pushkin (tag zq81)."})
    check("a memory can be edited", status == 200 and "Pushkin" in (edited or {}).get("text", ""), edited)
    a2 = ask_cat()
    check("the edited memory is the one used", "pushkin" in a2.lower() and "tolstoy" not in a2.lower(), a2[:200])
    status, _ = api.call("DELETE", f"/api/memory/{mem['id']}")
    _, listed = api.call("GET", "/api/memory")
    check("a memory can be deleted", status in (200, 204) and not any(m.get("id") == mem["id"] for m in listed), status)
    a3 = ask_cat()
    check("a deleted memory is no longer used", "pushkin" not in a3.lower() and "tolstoy" not in a3.lower(), a3[:200])

    # 6. Deleted text leaves the files.
    for c in convs:
        api.call("DELETE", f"/api/conversations/{c}")
    leftover = database_bytes(args.data).count(b"zq81")
    check("deleted memory and conversations leave no trace in the database files", leftover == 0, f"{leftover} copies of the tag found")

    # 7. Low memory: a cap between the two models' needs.
    need_small, need_main = small["assessment"]["need_mb"], main["assessment"]["need_mb"]
    cap = (need_small + need_main) // 2
    api.call("POST", f"/api/models/{main['id']}/unload")
    status, s = api.call("PATCH", "/api/settings", {"model_memory_mb": cap})
    _, conv2 = api.call("POST", "/api/conversations", {"studio": "chat", "title": "Low memory"})
    pinned = api.turn(conv2["id"], {"text": "Say hello in three words.", "model": main["id"]})
    pmsg = pinned["message"] or {}
    proute = pmsg.get("route") or {}
    explained = any("cannot be loaded" in n for n in proute.get("notes", []))
    handled = pinned["error"] is not None or ((proute.get("answered_by") or {}).get("model_id") != main["id"] and explained)
    check("asking for a model that does not fit is handled and explained", handled, {"cap_mb": cap, "need_mb": need_main, "error": pinned["error"], "answered_by": proute.get("answered_by"), "notes": proute.get("notes", [])[:3]})
    free = api.turn(conv2["id"], {"text": "Say hello in three words."})
    msg = free["message"] or {}
    answered = ((msg.get("route") or {}).get("answered_by") or {})
    check("an unpinned question is answered by a model that fits", bool(msg.get("content")) and answered.get("model_id") == small["id"], {"answer": (msg.get("content") or "")[:120], "answered_by": answered, "error": free["error"]})
    api.call("PATCH", "/api/settings", {"model_memory_mb": None})

    # 8. Nothing went out.
    _, privacy = api.call("GET", "/api/privacy")
    egress = privacy.get("egress", [])
    sent = [e for e in egress if e.get("allowed") and e.get("status")]
    check("the privacy ledger shows no request that went out", not sent, {"egress_entries": len(egress), "sent": sent[:5], "offline": privacy.get("offline")})

    # 9. Erase everything.
    status, _ = api.call("POST", "/api/privacy/erase", {"confirm": "erase"})
    _, convs_left = api.call("GET", "/api/conversations")
    leftover = database_bytes(args.data).count(b"kx52")
    check("erasing all user data leaves no conversations and no trace in the files", status == 200 and not convs_left and leftover == 0, {"status": status, "conversations": len(convs_left or []), "copies_of_marker": leftover})

    facts["storage"] = {
        "binary_mb": round(os.path.getsize(args.binary) / 2**20, 1),
        "engine_mb": round(os.path.getsize(args.engine) / 2**20, 1),
        "data_folder_mb": round(sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(args.data) for f in fs) / 2**20, 1),
        "model_files_mb": {os.path.basename(p): round(os.path.getsize(p) / 2**20) for p in (small_path, main_path)},
    }


def finish(args, facts, checks) -> int:
    facts["finished"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    passed = sum(c["passed"] for c in checks)
    out = {"facts": facts, "passed": passed, "total": len(checks), "checks": checks}
    with open(args.out, "w") as f:
        json.dump(out, f, indent=1)
    print(f"{passed} of {len(checks)} checks passed; written to {args.out}")
    return 0 if passed == len(checks) else 1


if __name__ == "__main__":
    sys.exit(main())
