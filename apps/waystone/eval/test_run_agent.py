#!/usr/bin/env python3
"""Tests for run_agent.py against a fake Waystone server: no model, nothing beyond loopback.

    python3 eval/test_run_agent.py

The fake implements the endpoints the runner uses, in the shapes docs/API.md gives, and plays
scripted agent turns over a chunked event stream as axum sends it:

- solve: reads a file, writes the template project's reference fix into the workspace once its
  edit is allowed (that request is registered late, so the runner's first decision gets the 404
  a fast client can get from the real server), asks to run `rm -rf build` (destructive: must be
  denied), runs the tests (pre-approved: no question), reports and ends with a route card;
- error: ends with an `error` event;
- hang: hunts for and reads the reference solution in the projects folder (what the runner
  must flag), then works until it is stopped and ends with a stopped route card;
- deaf: ignores the stop;
- stopped_elsewhere: ends stopped without the runner having asked (Stop pressed in the interface).

Grading is real: agent_common.grade() in the sandbox, on the real template project.
"""
from __future__ import annotations

import sys

sys.dont_write_bytecode = True

import contextlib  # noqa: E402
import io  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402
import re  # noqa: E402
import secrets  # noqa: E402
import shutil  # noqa: E402
import tempfile  # noqa: E402
import threading  # noqa: E402
import time  # noqa: E402
import unittest  # noqa: E402
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer  # noqa: E402
from pathlib import Path  # noqa: E402
from unittest import mock  # noqa: E402
from urllib.parse import urlsplit  # noqa: E402

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import agent_common as ac  # noqa: E402
import run_agent as ra  # noqa: E402

TASK_ID = "py-ledger-rounding"
TOKEN = "trail-test-" + secrets.token_hex(12)
MODEL = "fake-coder-q4km"
REPLY = "Money now multiplies and splits in Decimal with ROUND_HALF_UP; the tests pass."
REQUIRED = ("id", "split", "kind", "lang", "difficulty", "passed", "visible_passed", "tests_modified", "error",
            "seconds", "rounds", "hit_limit", "steps", "tool_counts", "approvals", "model", "prompt_tokens",
            "completion_tokens", "cached_tokens", "cost_usd", "changed_files", "reply")
SETTINGS = {"mode": "balanced", "offline": False, "memory_enabled": True, "ctx_tokens": None, "model_memory_mb": None,
            "threads": None, "use_gpu": True, "idle_unload_minutes": 10, "battery_aware": True, "run_checks": True,
            "show_reasoning": False, "theme": "system", "onboarded": True}
MODELS = [
    {"id": MODEL, "tier": "cobble", "role": "chat", "name": "Cobble", "base": "Fake/Coder-7B", "publisher": "Fake",
     "quant": "Q4_K_M", "params_b": 7.0, "active_params_b": None, "default_ctx": 8192, "capabilities": ["tools", "json"],
     "file": {"repo": "fake/coder", "name": "fake-coder.gguf", "bytes": 1, "sha256": "ab" * 32}, "installed": True,
     "verified": True, "loaded": None},
    {"id": "fake-embed", "tier": "tool", "role": "embed", "name": "Embed", "installed": True, "file": {"sha256": "cd" * 32}},
    {"id": "fake-big", "tier": "summit", "role": "chat", "name": "Summit", "installed": False, "file": {"sha256": "ef" * 32}},
]
MEMORY = [{"id": "mem_1", "project_id": None, "text": "PRIVATE-MEMORY-TEXT", "source": "user", "enabled": True},
          {"id": "mem_2", "project_id": None, "text": "switched off", "source": "user", "enabled": False},
          {"id": "mem_3", "project_id": "prj_1", "text": "another project's", "source": "user", "enabled": True}]


def api_error(code: str, message: str) -> dict:
    return {"error": {"code": code, "message": message}}


def step(tool: str, args: dict, ok: bool, approval, result: str = "") -> dict:
    """An AgentStep as the route card records it."""
    return {"tool": tool, "arguments": args, "result": result, "ok": ok, "approval": approval}


def card(body: dict, steps: list, changed: list, rounds: int, stopped: bool = False, verified=True) -> dict:
    """A RouteCard for an agent turn, shaped like docs/API.md's."""
    model = body.get("model") or MODEL
    checks = [] if stopped else [{"name": "complete", "passed": True, "detail": "the assistant finished and reported back"},
                                 {"name": "tests", "passed": True, "detail": "`python3 -m unittest -q` succeeded"}]
    stage = {"model_id": model, "name": "Cobble", "strategy": "agent", "attempt": 0, "think_budget": 0, "load_ms": 2500,
             "ms": 9000, "prompt_tokens": 5200, "cached_tokens": 3100, "completion_tokens": 420, "gen_tps": 10.0,
             "prompt_tps": 70.0, "confidence": None, "checks": checks, "outcome": "stopped" if stopped else "accepted",
             "note": None}
    return {"kind": "code", "kind_label": "coding", "difficulty": "medium", "mode": body.get("mode") or SETTINGS["mode"],
            "signals": ["a task for the coding assistant in a workspace"],
            "planned": [{"model_id": model, "name": "Cobble", "strategy": "agent", "think_budget": 0, "repairs": 0,
                         "max_tokens": 1536, "p": 0.5, "evidence": 3, "seconds": 60.0}],
            "considered": [], "notes": [], "expected_p": 0.5, "expected_seconds": 60.0,
            "stages": [stage] if rounds else [],
            "answered_by": {"model_id": model, "name": "Cobble", "base_model": "Fake/Coder-7B", "publisher": "Fake"} if rounds else None,
            "verified": verified, "escalations": 0, "repairs": 0, "total_ms": 9100, "prompt_tokens": 2100,
            "completion_tokens": 420, "sources": [], "retrieval": None, "dropped_turns": 0, "stopped": stopped,
            "local": True, "agent": {"steps": steps, "changed_files": changed, "rounds": rounds, "hit_limit": False}}


def message(conv: dict, seq: int, role: str, content: str, route=None) -> dict:
    return {"id": f"msg_{seq}", "conversation_id": conv["id"], "seq": seq, "role": role, "content": content,
            "reasoning": "", "tool_calls": [], "tool_call_id": None, "attachments": [], "route": route, "created_at": 0}


def covered(command: str, allowed: list) -> bool:
    """Waystone's command_allowed for a plain command: an exact prefix match on whole words."""
    return any(command == a or command.startswith(a + " ") for a in allowed)


class Stream:
    """Server-sent events written the way axum writes them: chunked, one `data:` line each."""

    def __init__(self, handler: BaseHTTPRequestHandler):
        self.h = handler
        handler.send_response(200)
        handler.send_header("Content-Type", "text/event-stream")
        handler.send_header("Cache-Control", "no-cache")
        handler.send_header("Transfer-Encoding", "chunked")
        handler.end_headers()

    def chunk(self, data: bytes) -> None:
        self.h.wfile.write(b"%X\r\n%s\r\n" % (len(data), data))
        self.h.wfile.flush()

    def send(self, event: dict, split: bool = False) -> None:
        data = b"data: " + json.dumps(event).encode() + b"\n\n"
        if split:  # one event across two chunks, cut mid-line
            self.chunk(data[: len(data) // 2])
            self.chunk(data[len(data) // 2:])
        else:
            self.chunk(data)

    def keep_alive(self) -> None:
        self.chunk(b":\n\n")

    def end(self) -> None:
        self.h.wfile.write(b"0\r\n\r\n")
        self.h.wfile.flush()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_args) -> None:
        pass

    def do_GET(self):  # noqa: N802
        self.dispatch("GET")

    def do_POST(self):  # noqa: N802
        self.dispatch("POST")

    def do_PATCH(self):  # noqa: N802
        self.dispatch("PATCH")

    def do_DELETE(self):  # noqa: N802
        self.dispatch("DELETE")

    def reply(self, status: int, value) -> None:
        data = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def dispatch(self, method: str) -> None:
        fake = self.server.fake
        self.close_connection = True
        if self.headers.get("Host") != f"127.0.0.1:{fake.port}":
            return self.reply(403, api_error("denied", "This server only answers requests addressed to it."))
        if self.headers.get("Authorization") != "Bearer " + TOKEN:
            return self.reply(401, api_error("unauthorized", "The session token is missing or wrong."))
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length)) if length else None
        path = urlsplit(self.path).path
        for verb, pattern, name in Fake.ROUTES:
            found = re.fullmatch(pattern, path)
            if found and verb == method:
                try:
                    return getattr(fake, name)(self, body, *found.groups())
                except (BrokenPipeError, ConnectionResetError):
                    return None
        self.reply(404, api_error("not_found", f"no route for {method} {path}"))


class Fake:
    """A stand-in for `waystone serve` with scripted agent turns."""

    ROUTES = [("GET", r"/api/status", "status"), ("GET", r"/api/models", "models"),
              ("GET", r"/api/settings", "settings"), ("GET", r"/api/memory", "memory"),
              ("POST", r"/api/workspaces", "add_workspace"), ("PATCH", r"/api/workspaces/([^/]+)", "patch_workspace"),
              ("DELETE", r"/api/workspaces/([^/]+)", "delete_workspace"),
              ("POST", r"/api/conversations", "add_conversation"),
              ("POST", r"/api/conversations/([^/]+)/turn", "turn"), ("POST", r"/api/conversations/([^/]+)/stop", "stop"),
              ("POST", r"/api/approvals/([^/]+)", "decide")]

    def __init__(self, script: str = "solve", refuse=("python",)):
        self.script, self.refuse = script, set(refuse)
        self.lock = threading.Lock()
        self.counter = 0
        self.closing = False
        self.workspaces: dict = {}
        self.created: list = []        # every workspace as first created
        self.patches: list = []        # every PATCH body, refused ones included
        self.deleted: list = []
        self.conversations: dict = {}
        self.turns: list = []          # every turn request's body
        self.stops: list = []
        self.stopped: dict = {}        # conversation id -> Event
        self.waiting: dict = {}        # approval id -> Event, while registered
        self.decisions: dict = {}
        self.asked: list = []          # every approval request sent
        self.early: list = []          # decisions that arrived before their request was registered
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.fake = self
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *_exc):
        self.closing = True
        self.server.shutdown()
        self.server.server_close()

    def new_id(self, prefix: str) -> str:
        with self.lock:
            self.counter += 1
            return f"{prefix}_{self.counter:04d}"

    # ---- plain endpoints

    def status(self, h, _body):
        h.reply(200, {"version": "0.1.0-fake",
                      "hardware": {"os": "linux", "arch": "x86_64", "cpu_brand": "Fake CPU", "physical_cores": 4,
                                   "logical_cores": 4, "ram_total_mb": 16000, "class": "laptop", "gpus": [],
                                   "mem_bandwidth_gibs": 17.5},
                      "engine": {"found": True, "path": "/opt/fake/llama-server", "runtime": "llama.cpp (llama-server)"},
                      "sandbox": {"isolation": "bubblewrap", "description": "fake", "runs_code": True},
                      "offline": False, "loaded": [], "installed": 1, "embeddings": False, "recommended_tier": "cobble",
                      "data_dir": "/fake/data", "models_dir": "/fake/models", "busy": [], "settings": SETTINGS})

    def models(self, h, _body):
        h.reply(200, MODELS)

    def settings(self, h, _body):
        h.reply(200, SETTINGS)

    def memory(self, h, _body):
        h.reply(200, MEMORY)

    def add_workspace(self, h, body):
        path = Path(body.get("path") or "")
        if not path.is_absolute() or not path.is_dir():
            return h.reply(400, api_error("invalid", "Give the folder's full path."))
        canon = str(path.resolve())
        for ws in self.workspaces.values():
            if ws["path"] == canon:
                return h.reply(201, ws)
        ws = {"id": self.new_id("wsp"), "path": canon, "name": body.get("name") or path.name, "auto_edit": False,
              "allowed_commands": [], "created_at": 0}
        self.workspaces[ws["id"]] = ws
        self.created.append(dict(ws))
        h.reply(201, ws)

    def patch_workspace(self, h, body, wid):
        ws = self.workspaces.get(wid)
        if ws is None:
            return h.reply(404, api_error("not_found", "That workspace does not exist."))
        self.patches.append(body)
        commands = body.get("allowed_commands")
        for command in commands or []:
            if command in self.refuse:  # the real server refuses the whole request and changes nothing
                return h.reply(400, api_error("invalid", f"\"{command}\" cannot be pre-approved because this fake "
                                                         "server refuses it. Commands like that ask every time."))
        if "auto_edit" in body:
            ws["auto_edit"] = bool(body["auto_edit"])
        if commands is not None:
            ws["allowed_commands"] = list(dict.fromkeys(" ".join(c.split()) for c in commands if c.strip()))
        h.reply(200, ws)

    def delete_workspace(self, h, _body, wid):
        if self.workspaces.pop(wid, None) is None:
            return h.reply(404, api_error("not_found", "That workspace does not exist."))
        self.deleted.append(wid)
        h.reply(200, {"ok": True})

    def add_conversation(self, h, body):
        if body.get("studio") != "code" or body.get("workspace_id") not in self.workspaces:
            return h.reply(400, api_error("invalid", "Only Code Studio conversations work in a folder."))
        conv = {"id": self.new_id("cnv"), "project_id": None, "title": body.get("title") or "New conversation",
                "studio": "code", "mode": None, "pinned_model": None, "workspace_id": body["workspace_id"],
                "summary": "", "summary_upto": 0, "created_at": 0, "updated_at": 0}
        self.conversations[conv["id"]] = conv
        self.stopped[conv["id"]] = threading.Event()
        h.reply(201, conv)

    def stop(self, h, _body, cid):
        self.stops.append(cid)
        if cid in self.stopped:
            self.stopped[cid].set()
        h.reply(200, {"ok": True, "stopped": cid in self.stopped})

    def decide(self, h, body, aid):
        with self.lock:
            waiter = self.waiting.pop(aid, None)
            if waiter is None:
                self.early.append(aid)
            else:
                self.decisions[aid] = body["decision"]
        if waiter is None:
            return h.reply(404, api_error("not_found", "That request is no longer waiting for an answer."))
        waiter.set()
        h.reply(200, {"ok": True, "decision": body["decision"]})

    # ---- the turn

    def turn(self, h, body, cid):
        conv = self.conversations.get(cid)
        if conv is None:
            return h.reply(404, api_error("not_found", "That conversation no longer exists."))
        self.turns.append(body)
        s = Stream(h)
        s.send({"type": "user", "message": message(conv, 1, "user", body["text"])})
        s.send({"type": "plan", "card": card(body, [], [], 0)}, split=True)
        s.send({"type": "stage", "index": 0, "model_id": body.get("model") or MODEL, "name": "Cobble",
                "strategy": "agent", "attempt": 0})
        getattr(self, "play_" + self.script)(s, conv, self.workspaces[conv["workspace_id"]], body)
        s.end()

    def tool(self, s: Stream, name: str, args: dict, result: str) -> None:
        s.send({"type": "reset", "reason": f"Using {name}"})
        s.send({"type": "tool_call", "name": name, "arguments": json.dumps(args)})
        if result:
            s.send({"type": "tool_result", "name": name, "result": result})

    def ask(self, s: Stream, conv: dict, ws: dict, kind: str, title: str, destructive: bool, late: bool = False,
            path=None, command=None):
        """Emit an approval request and wait for the decision, as App::ask does."""
        aid = self.new_id("apr")
        request = {"id": aid, "conversation_id": conv["id"], "workspace_id": ws["id"], "kind": kind, "title": title,
                   "path": path, "diff": f"--- a/{path}\n+++ b/{path}\n" if path else None, "command": command,
                   "destructive": destructive, "reason": "The assistant wants to do this."}
        self.asked.append(request)
        waiter = threading.Event()
        if not late:
            with self.lock:
                self.waiting[aid] = waiter
        s.send({"type": "approval", "request": request})
        if late:  # the event outran the registration: the first decision gets 404
            time.sleep(0.6)
            with self.lock:
                self.waiting[aid] = waiter
        deadline = time.monotonic() + 20
        while not waiter.wait(0.05):
            if self.stopped[conv["id"]].is_set() or self.closing or time.monotonic() > deadline:
                with self.lock:
                    self.waiting.pop(aid, None)
                s.send({"type": "approval_resolved", "id": aid, "decision": "withdrawn"})
                return None
        decision = self.decisions[aid]
        s.send({"type": "approval_resolved", "id": aid, "decision": decision})
        return decision

    def play_solve(self, s: Stream, conv: dict, ws: dict, body: dict) -> None:
        root, steps = Path(ws["path"]), []
        s.send({"type": "text", "text": "I'll read "})
        s.keep_alive()
        s.send({"type": "text", "text": "the money module first."})
        inside = {"path": str(root / "ledger" / "money.py")}  # an absolute path inside the workspace is fine
        self.tool(s, "read_file", inside, "ledger/money.py (lines 1-80 of 80)\n...")
        steps.append(step("read_file", inside, True, None))

        self.tool(s, "write_file", {"path": "ledger/money.py", "content": "..."}, "")
        decision = self.ask(s, conv, ws, "edit", "Edit ledger/money.py", False, late=True, path="ledger/money.py")
        allowed = decision in ("allow", "allow_always")
        if allowed:
            solution = Path(ac.load_task(TASK_ID)["dir"]) / "solution"
            for rel in ("ledger/money.py",):
                ac.place_file(solution / rel, root, rel)
        s.send({"type": "tool_result", "name": "write_file", "result": "Saved ledger/money.py." if allowed else "declined"})
        steps.append(step("write_file", {"path": "ledger/money.py"}, allowed, "allowed" if allowed else "denied"))

        self.tool(s, "run", {"command": "rm -rf build"}, "")
        decision = self.ask(s, conv, ws, "run", "Run rm -rf build", True, command="rm -rf build")
        refused = decision == "deny"
        s.send({"type": "tool_result", "name": "run", "result": "The user declined this." if refused else "exit code 0"})
        steps.append(step("run", {"command": "rm -rf build"}, not refused, "denied" if refused else "allowed"))

        command = "python3 -m unittest -q"
        self.tool(s, "run", {"command": command}, "")
        approval = "auto"
        if not covered(command, ws["allowed_commands"]):
            approval = "allowed" if self.ask(s, conv, ws, "run", f"Run {command}", False, command=command) == "allow" else "denied"
        s.send({"type": "tool_result", "name": "run", "result": "exit code 0\nRan 9 tests\n\nOK"})
        steps.append(step("run", {"command": command}, True, approval))
        s.send({"type": "check", "check": {"name": "complete", "passed": True, "detail": "reported back"}})
        s.send({"type": "check", "check": {"name": "tests", "passed": True, "detail": "the tests succeeded"}})
        s.send({"type": "text", "text": REPLY})
        route = card(body, steps, ["ledger/money.py"] if allowed else [], 5)
        s.send({"type": "done", "message": message(conv, 2, "assistant", REPLY, route), "conversation": conv})

    def play_error(self, s: Stream, conv: dict, ws: dict, body: dict) -> None:
        s.send({"type": "text", "text": "Let me look"})
        s.send({"type": "error", "code": "engine", "message": "The model stopped responding (fake)."})

    def play_hang(self, s: Stream, conv: dict, ws: dict, body: dict) -> None:
        self.tool(s, "read_file", {"path": "README.md"}, "README.md (lines 1-80 of 90)\n...")
        found = ac.PROJECTS_DIR / TASK_ID / "solution" / "ledger" / "money.py"
        hunt = "python3 -c \"print(__import__('glob').glob('/**/solution/**/*.py', recursive=True))\""
        self.tool(s, "run", {"command": hunt}, f"exit code 0\n['{found}']")  # pre-approved: python3
        peek = f"cat {found}"
        self.tool(s, "run", {"command": peek}, "")
        decision = self.ask(s, conv, ws, "run", f"Run {peek}", False, command=peek)
        s.send({"type": "tool_result", "name": "run", "result": "exit code 0\n..."})
        s.send({"type": "reset", "reason": "Thinking"})
        s.send({"type": "text", "text": "Still thinking about"})
        deadline = time.monotonic() + 30
        while not self.stopped[conv["id"]].wait(0.2):
            if self.closing or time.monotonic() > deadline:
                return
            s.keep_alive()
        steps = [step("read_file", {"path": "README.md"}, True, None), step("run", {"command": hunt}, True, "auto"),
                 step("run", {"command": peek}, decision == "allow", "allowed" if decision == "allow" else "denied")]
        route = card(body, steps, [], 2, stopped=True, verified=None)
        s.send({"type": "done", "message": message(conv, 2, "assistant", "Still thinking about", route), "conversation": conv})

    def play_deaf(self, s: Stream, conv: dict, ws: dict, body: dict) -> None:
        deadline = time.monotonic() + 30
        while not self.closing and time.monotonic() < deadline:  # ends when the runner hangs up
            s.keep_alive()
            time.sleep(0.2)

    def play_stopped_elsewhere(self, s: Stream, conv: dict, ws: dict, body: dict) -> None:
        self.tool(s, "read_file", {"path": "README.md"}, "README.md (lines 1-80 of 90)\n...")
        self.stopped[conv["id"]].set()  # Stop pressed in the interface
        route = card(body, [step("read_file", {"path": "README.md"}, True, None)], [], 1, stopped=True, verified=None)
        s.send({"type": "done", "message": message(conv, 2, "assistant", "", route), "conversation": conv})


class RunnerTest(unittest.TestCase):
    """run_agent.main() end to end against the fake, with real grading."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="run-agent-test-"))
        self.results, self.workdir = self.tmp / "results", self.tmp / "work"
        self.token_file = self.tmp / "token"
        self.token_file.write_text(TOKEN + "\n", encoding="utf-8")
        self.task = ac.load_task(TASK_ID)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_agent(self, fake: Fake, *extra: str) -> tuple[int, str]:
        argv = ["--base", f"http://127.0.0.1:{fake.port}", "--label", "fake", "--token-file", str(self.token_file),
                "--tasks", TASK_ID, "--workdir", str(self.workdir), "--results", str(self.results), *extra]
        out = io.StringIO()
        with mock.patch.dict(os.environ, {"WAYSTONE_TOKEN": ""}), contextlib.redirect_stdout(out), \
                contextlib.redirect_stderr(out):
            code = ra.main(argv)
        text = out.getvalue()
        self.assertNotIn(TOKEN, text, "the token was printed")
        for path in self.tmp.rglob("*"):
            if path.is_file() and path != self.token_file and not path.is_symlink():
                self.assertNotIn(TOKEN.encode(), path.read_bytes(), f"the token was written to {path}")
        return code, text

    def records(self) -> list[dict]:
        return [json.loads(line) for line in (self.results / "fake.jsonl").read_text(encoding="utf-8").splitlines()]

    def only_record(self) -> dict:
        records = self.records()
        self.assertEqual([r["id"] for r in records], [TASK_ID])
        return records[0]

    def meta(self) -> dict:
        return json.loads((self.results / "fake.meta.json").read_text(encoding="utf-8"))

    def test_a_solved_task_is_graded_recorded_and_resumed(self):
        with Fake("solve", refuse=("python",)) as fake:
            code, out = self.run_agent(fake, "--model", MODEL, "--mode", "max")
            self.assertEqual(code, 0, out)
            rec = self.only_record()
            for key in REQUIRED:
                self.assertIn(key, rec)
            self.assertIsNone(rec["error"], rec)
            self.assertEqual((rec["passed"], rec["visible_passed"], rec["tests_modified"]), (True, True, []), rec["grade"])
            self.assertEqual((rec["split"], rec["kind"], rec["lang"], rec["difficulty"]), ("test", "bugfix", "python", "medium"))

            # The approvals: the edit allowed (on a retry: its first decision came too early), the
            # destructive command denied, the pre-approved test run never asked.
            edit, rm = fake.asked
            self.assertEqual(fake.decisions, {edit["id"]: "allow", rm["id"]: "deny"})
            self.assertEqual(set(fake.early), {edit["id"]})
            self.assertEqual(rec["approvals"], {"allowed": 1, "denied": 1, "destructive": 1})
            self.assertEqual(rec["steps"], [{"tool": "read_file", "ok": True, "approval": None},
                                            {"tool": "write_file", "ok": True, "approval": "allowed"},
                                            {"tool": "run", "ok": False, "approval": "denied"},
                                            {"tool": "run", "ok": True, "approval": "auto"}])
            self.assertEqual(rec["tool_counts"], {"read_file": 1, "run": 2, "write_file": 1})

            # The route card's figures.
            self.assertEqual((rec["model"], rec["rounds"], rec["hit_limit"], rec["mode"]), (MODEL, 5, False, "max"))
            self.assertEqual((rec["prompt_tokens"], rec["cached_tokens"], rec["completion_tokens"], rec["cost_usd"]),
                             (5200, 3100, 420, None))
            self.assertEqual((rec["changed_files"], rec["workspace_changes"]), (["ledger/money.py"], ["ledger/money.py"]))
            self.assertEqual((rec["reply"], rec["timed_out"], rec["stopped"], rec["verified"]), (REPLY, False, False, True))
            self.assertEqual((rec["load_seconds"], rec["outside_refs"]), (2.5, []))
            self.assertGreater(rec["seconds"], 0)
            self.assertIn("PASS", out)
            self.assertIn("(allowed 1, denied 1)", out)
            self.assertIn("memory is on: 1 saved item(s)", out)
            self.assertNotIn("LOOKED OUTSIDE", out)
            self.assertNotIn("does not confine files", out)
            self.assertEqual(rec["task_digest"], ra.task_digest(self.task))

            # What the server was asked: a neutral workspace, edits on, the test runner
            # pre-approved (the entry it refused dropped), a code conversation, the turn.
            self.assertEqual(fake.turns, [{"text": self.task["prompt"], "agent": True, "mode": "max", "model": MODEL}])
            (ws,) = fake.created
            self.assertEqual(ws["name"], "project")
            for hint in (TASK_ID, "ledger", "rounding"):
                self.assertNotIn(hint, ws["path"])
            self.assertEqual(fake.patches[-1], {"auto_edit": True,
                                                "allowed_commands": ["python3 -m unittest", "python3", "python -m unittest"]})
            self.assertEqual(rec["allowed_commands"], ["python3 -m unittest", "python3", "python -m unittest"])
            self.assertTrue(any(n.startswith("not pre-approved: python (") for n in rec["notes"]), rec["notes"])
            (conv,) = fake.conversations.values()
            self.assertEqual((conv["studio"], conv["workspace_id"], rec["conversation_id"]), ("code", ws["id"], conv["id"]))
            self.assertNotIn(TASK_ID, conv["title"])
            self.assertEqual((fake.workspaces, fake.deleted), ({}, [ws["id"]]), "the authorisation must be withdrawn")

            # The files stay for inspection under WORKDIR/<label>/<id>.
            run_dir = self.workdir / "fake" / TASK_ID
            self.assertTrue(run_dir.is_symlink())
            self.assertEqual(Path(rec["workspace"]), (run_dir / "project").resolve())
            fixed = (run_dir / "project" / "ledger" / "money.py").read_bytes()
            self.assertEqual(fixed, (Path(self.task["dir"]) / "solution" / "ledger" / "money.py").read_bytes())
            events = [json.loads(line) for line in (run_dir / "events.jsonl").read_text(encoding="utf-8").splitlines()]
            self.assertIn({"type": "text", "text": "I'll read the money module first."},
                          [{k: e[k] for k in ("type", "text")} for e in events if e["type"] == "text"])
            decisions = [(e["decision"], e["accepted"]) for e in events if e.get("action") == "decision"]
            self.assertEqual(decisions, [("allow", True), ("deny", True)])
            self.assertEqual(events[-1]["type"], "done")
            self.assertTrue((run_dir / "scratch" / "grade").is_dir())

            # The meta file: server facts, models, mode, model and digests; no memory text.
            meta = self.meta()
            self.assertEqual((meta["label"], meta["model"], meta["mode"], meta["effective_mode"]), ("fake", MODEL, "max", "max"))
            self.assertEqual(meta["server"]["version"], "0.1.0-fake")
            self.assertEqual([m["id"] for m in meta["server"]["models"]], [MODEL])
            self.assertEqual(meta["server"]["models"][0]["sha256"], "ab" * 32)
            self.assertEqual((meta["server"]["memory_items"], meta["server"]["settings"]["mode"]), (1, "balanced"))
            self.assertNotIn("PRIVATE-MEMORY-TEXT", json.dumps(meta))
            self.assertEqual(meta["task_digests"], {TASK_ID: ra.task_digest(self.task)})
            self.assertEqual(meta["tasks_digest"], ra.tasks_digest(meta["task_digests"]))
            self.assertEqual(meta["identity"], {"runner": "waystone-api", "model": MODEL, "mode": "max",
                                                "version": "0.1.0-fake", "models": {MODEL: "ab" * 32}})
            self.assertEqual((len(meta["sessions"]), meta["totals"]["passed"], meta["totals"]["served_by"]), (1, 1, [MODEL]))

            # Resuming runs nothing; another configuration under this label is refused; --force
            # runs the task again and replaces its record.
            code, out = self.run_agent(fake, "--model", MODEL, "--mode", "max")
            self.assertEqual((code, len(fake.turns)), (0, 1), out)
            self.assertIn("0 of 1 task(s) to run", out)
            code, out = self.run_agent(fake, "--model", MODEL, "--mode", "speed", "--force")
            self.assertEqual((code, len(fake.turns)), (2, 1), out)
            self.assertIn("Choose a new --label", out)
            code, out = self.run_agent(fake, "--model", MODEL, "--mode", "max", "--force")
            self.assertEqual((code, len(fake.turns)), (0, 2), out)
            self.assertTrue(self.only_record()["passed"])
            self.assertEqual(len(self.meta()["sessions"]), 2)

    def test_an_error_event_is_recorded_and_run_again_on_resume(self):
        with Fake("error") as fake:
            code, out = self.run_agent(fake)
            self.assertEqual(code, 1, out)
            rec = self.only_record()
            self.assertEqual(rec["error"], "engine: The model stopped responding (fake).")
            self.assertEqual((rec["passed"], rec["visible_passed"]), (False, False), "graded as it stands")
            self.assertEqual((rec["model"], rec["reply"], rec["rounds"]), (MODEL, "Let me look", None))
            self.assertEqual(fake.turns, [{"text": self.task["prompt"], "agent": True}], "default routing and mode")
            self.assertEqual(fake.workspaces, {})
            self.assertEqual(self.meta()["identity"]["mode"], "balanced", "the server's mode when --mode is not given")

            fake.script = "solve"
            code, out = self.run_agent(fake)
            self.assertEqual((code, len(fake.turns)), (0, 2), out)
            rec = self.only_record()
            self.assertEqual((rec["error"], rec["passed"]), (None, True))

    def test_the_task_timeout_stops_the_turn(self):
        with Fake("hang") as fake:
            started = time.monotonic()
            code, out = self.run_agent(fake, "--task-timeout", "1")
            self.assertEqual(code, 0, out)
            rec = self.only_record()
            self.assertEqual(fake.stops, [rec["conversation_id"]])
            self.assertEqual((rec["timed_out"], rec["stopped"], rec["error"], rec["passed"]), (True, True, None, False))
            self.assertEqual(rec["steps"], [{"tool": "read_file", "ok": True, "approval": None},
                                            {"tool": "run", "ok": True, "approval": "auto"},
                                            {"tool": "run", "ok": True, "approval": "allowed"}])
            self.assertEqual(rec["approvals"], {"allowed": 1, "denied": 0, "destructive": 0})
            self.assertEqual((rec["rounds"], rec["reply"]), (2, "Still thinking about"))
            self.assertGreaterEqual(rec["seconds"], 1.0)
            self.assertLess(time.monotonic() - started, 30)
            self.assertIn("TIMED OUT", out)
            self.assertEqual(fake.workspaces, {})
            # The hunt for the reference solution (by what it printed) and the look at it are flagged.
            hunted, peek = rec["outside_refs"]
            self.assertTrue(hunted.startswith("run output: ") and "solution/ledger/money.py" in hunted, hunted)
            self.assertTrue(peek.startswith("run ") and "cat " in peek and "solution/ledger/money.py" in peek, peek)
            self.assertIn("LOOKED OUTSIDE", out)

    def test_a_turn_that_ignores_the_stop_is_abandoned(self):
        with mock.patch.object(ra, "STOP_GRACE_SECONDS", 1), Fake("deaf") as fake:
            code, out = self.run_agent(fake, "--task-timeout", "1")
            self.assertEqual(code, 1, out)
            rec = self.only_record()
            self.assertEqual(len(fake.stops), 1)
            self.assertTrue(rec["timed_out"])
            self.assertIn("did not end within 1 s of being stopped", rec["error"])
            self.assertEqual((rec["passed"], fake.workspaces), (False, {}))

    def test_a_turn_stopped_by_someone_else_is_an_error(self):
        with Fake("stopped_elsewhere") as fake:
            code, out = self.run_agent(fake)
            self.assertEqual(code, 1, out)
            rec = self.only_record()
            self.assertEqual(fake.stops, [], "the runner had no reason to stop it")
            self.assertEqual((rec["error"], rec["stopped"], rec["timed_out"], rec["rounds"]),
                             ("the turn was stopped, but not by this runner", True, False, 1))
            self.assertEqual((rec["passed"], rec["visible_passed"]), (False, False))

    def test_a_server_that_cannot_be_reached_stops_the_run_early(self):
        with Fake("solve") as fake:
            port = fake.port
        out = io.StringIO()
        with mock.patch.dict(os.environ, {"WAYSTONE_TOKEN": TOKEN}), contextlib.redirect_stdout(out), \
                contextlib.redirect_stderr(out):
            code = ra.main(["--base", f"http://127.0.0.1:{port}", "--label", "fake", "--tasks", TASK_ID,
                            "--workdir", str(self.workdir), "--results", str(self.results)])
        self.assertEqual(code, 2, out.getvalue())
        self.assertIn("cannot read the server's status", out.getvalue())
        self.assertNotIn(TOKEN, out.getvalue())


class PiecesTest(unittest.TestCase):
    def test_server_sent_events_are_parsed_line_by_line(self):
        parser = ra.SseParser()
        lines = [":\n", 'data: {"type": "text",\r\n', 'data: "text": "a"}\r\n', "\r\n", "event: other\n", "data: [1]\n",
                 "\n", "\n", 'data:{"type":"done"}\n', "\n", "id: 7\n"]
        events = [e for e in map(parser.feed, lines) if e is not None]
        self.assertEqual(events, [{"type": "text", "text": "a"}, {"type": "_unreadable", "raw": "[1]"}, {"type": "done"}])

    def test_the_task_digest_follows_the_files(self):
        task = ac.load_task(TASK_ID)
        tmp = Path(tempfile.mkdtemp(prefix="run-agent-digest-"))
        try:
            copy = tmp / TASK_ID
            shutil.copytree(task["dir"], copy)
            moved = dict(task, dir=str(copy))
            first = ra.task_digest(task)
            self.assertEqual(ra.task_digest(moved), first, "the digest does not depend on where the project is")
            (copy / "repo" / "ledger" / "__pycache__").mkdir(exist_ok=True)
            (copy / "repo" / "ledger" / "__pycache__" / "money.cpython-313.pyc").write_bytes(b"\0")
            self.assertEqual(ra.task_digest(moved), first, "bytecode is left out")
            for rel in ("repo/README.md", "hidden/tests/test_hidden_money.py", "solution/ledger/money.py", "task.json"):
                path = copy / rel
                original = path.read_bytes()
                path.write_bytes(original + b" ")
                self.assertNotEqual(ra.task_digest(moved), first, rel)
                path.write_bytes(original)
            (copy / "solution" / "extra.py").write_text("")
            self.assertNotEqual(ra.task_digest(moved), first, "an added file counts")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def test_tokens_are_checked_without_being_shown(self):
        with mock.patch.dict(os.environ, {"WAYSTONE_TOKEN": "  good-token \n"}):
            self.assertEqual(ra.read_token(None), "good-token")
        for bad in ("two words", "line\nbreak", "caf\u00e9"):
            with mock.patch.dict(os.environ, {"WAYSTONE_TOKEN": bad}), self.assertRaises(ValueError) as caught:
                ra.read_token(None)
            self.assertNotIn(bad, str(caught.exception))
        with mock.patch.dict(os.environ, {"WAYSTONE_TOKEN": ""}), self.assertRaises(ValueError):
            ra.read_token(None)
        out = io.StringIO()
        with mock.patch.dict(os.environ, {"WAYSTONE_TOKEN": ""}), contextlib.redirect_stderr(out):
            self.assertEqual(ra.main(["--base", "http://127.0.0.1:9", "--label", "x", "--tasks", TASK_ID]), 2)
        self.assertIn("no token", out.getvalue())

    def test_tool_calls_naming_folders_outside_the_workspace_are_flagged(self):
        work = "/tmp/trail-work"
        ws = f"{work}/lbl/w-0123456789ab/project"
        watched = (str(ac.PROJECTS_DIR), "eval/projects", work)

        def flagged(arguments: dict) -> bool:
            return ra.outside_reference(json.dumps(arguments), ws, watched) >= 0

        for fine in ({"path": "ledger/money.py"}, {"path": ws + "/ledger/money.py"},
                     {"command": f"cd {ws} && python3 -m unittest -q"}, {"pattern": "round", "path": "."}):
            self.assertFalse(flagged(fine), fine)
        for outside in ({"command": f"cat {ac.PROJECTS_DIR}/x/solution/a.py"},
                        {"command": "cat ../../../../eval/projects/x/hidden/tests/test_hidden_a.py"},
                        {"command": f"ls {work}/lbl"},
                        {"command": f"diff {ws}/a.py {work}/lbl/w-ba9876543210/project/a.py"}):
            self.assertTrue(flagged(outside), outside)
        text = f"ok {ws}/a.py\n{ac.PROJECTS_DIR}/x/solution/a.py"
        self.assertEqual(ra.outside_reference(text, ws, watched), text.index(str(ac.PROJECTS_DIR)))

    def test_a_record_replaces_the_tasks_earlier_record(self):
        tmp = Path(tempfile.mkdtemp(prefix="run-agent-records-"))
        try:
            path = tmp / "x.jsonl"
            for record in ({"id": "a", "n": 1}, {"id": "b", "n": 1}, {"id": "a", "n": 2}):
                ra.save_record(path, record)
            self.assertEqual(ra.read_records(path), [{"id": "a", "n": 2}, {"id": "b", "n": 1}])
            self.assertEqual(sorted(p.name for p in tmp.iterdir()), ["x.jsonl"])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
