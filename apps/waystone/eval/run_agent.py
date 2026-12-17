#!/usr/bin/env python3
"""Trail Projects through Waystone's own coding assistant, driven over its HTTP API the way a
user drives it from the Code Studio.

    WAYSTONE_TOKEN=... python3 eval/run_agent.py --base http://127.0.0.1:18500 --label <label> \\
        [--model <model id> | default routing] [--mode speed|balanced|max] [--split test|dev|all] \\
        [--tasks a,b] [--workdir DIR] [--task-timeout 2400] [--force]

The token comes from WAYSTONE_TOKEN or --token-file and is never printed or stored. Per task:

1. prepare_workspace() into a fresh folder. The assistant sees the workspace's name ("project")
   and, in tracebacks and `pwd`, its path, so the path carries no task id:
   WORKDIR/<label>/<id> is a link to WORKDIR/<label>/w-<hash>/, which holds project/ (the
   workspace), events.jsonl (the turn's events, token fragments merged) and scratch/ (grading).
2. POST /api/workspaces, then PATCH it: auto_edit on, and the task's test runner pre-approved
   (ALLOWED_COMMANDS; an entry the server refuses with 400 is dropped and recorded).
3. POST /api/conversations (code studio, that workspace), then POST .../turn with the prompt,
   agent true, and --mode/--model when given. The server-sent events are read until done or
   error. Every approval is answered: allow when request.destructive is false, deny when it
   is true. After --task-timeout seconds the turn is stopped (POST .../stop) and graded as it
   stands; a turn that does not end within STOP_GRACE_SECONDS of that is abandoned.
4. DELETE the workspace authorisation (files stay), grade with agent_common.grade(), record.

Results go to results/<label>.jsonl, one record per task (a re-run replaces the task's record),
and results/<label>.meta.json (server version, hardware, settings, installed models, mode,
model, task digests, sessions). A run resumes: tasks recorded without an error are skipped
unless --force, or unless the task's files changed since (its digest differs). A label belongs
to one configuration: resuming with another model, mode, server version or set of installed
models is refused; use a new label.

The record (run_agent_reference.py writes the same fields, so one report compares both):
  id, split, kind, lang, difficulty   from task.json
  passed, visible_passed, tests_modified   from agent_common.grade (visible_passed is None when
                                     nothing was graded)
  error            None, or why the run says nothing about the assistant (server or harness
                   failure, an `error` event, a turn that would not stop); re-run on resume
  seconds          wall time of the turn, from the request to its end
  rounds, hit_limit, steps ([{tool, ok, approval}]), tool_counts, changed_files   from the
                   route card's `agent` (changed_files: what the edit and write tools changed)
  approvals        {allowed, denied, destructive}: decisions sent and accepted; destructive
                   counts the requests flagged so (all denied)
  model            the model that answered (route card answered_by.model_id)
  prompt_tokens    every prompt token the model read over the turn, cached ones included;
  cached_tokens    the part of them served from the cache; completion_tokens   generated
  cost_usd         None: everything runs on this machine
  reply            the assistant's closing message, at most 2000 characters
and, for this runner: timed_out, stopped, verified, mode, load_seconds (model loading inside
seconds, from the card's stages), workspace_changes (git status of the workspace, commands'
changes included), outside_refs (tool calls whose arguments name the benchmark's projects
folder or the work folder outside the task's own workspace, or whose output names the projects
folder: commands run in a sandbox that can read the whole file system, solutions and hidden
tests included; a non-empty list means the result needs a look), grade (exit codes, seconds, output tail), allowed_commands,
conversation_id, workspace, task_digest, notes.

Exit status: 0 when every task ran, 1 when a task ended with an error, 2 when the run could not
start, 130 when interrupted.
"""
from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import os
import platform
import queue
import re
import socket
import stat
import sys
import tempfile
import threading
import time
import urllib.parse
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import agent_common as ac  # noqa: E402

RESULTS_DIR = HERE / "results"
DEFAULT_WORKDIR = Path(tempfile.gettempdir()) / "waystone-trail-agent"
DEFAULT_TASK_TIMEOUT = 2400
HTTP_TIMEOUT = 60              # seconds for one ordinary API request
STREAM_SILENCE_SECONDS = 300   # the turn stream sends a keep-alive every 15 s; this much silence means it is gone
STOP_GRACE_SECONDS = 120       # how long a stopped turn may take to end with done or error
APPROVAL_ATTEMPTS = 20         # a decision sent before the server has registered the request gets 404: retry
APPROVAL_RETRY_SECONDS = 0.25
REPLY_CHARS = 2000
OUTPUT_CHARS = 1500
WORKSPACE_NAME = "project"     # the name the assistant is shown, as neutral as the path
# Command prefixes pre-approved per workspace: the test runner, as a user would allow it.
ALLOWED_COMMANDS = {"python": ["python3 -m unittest", "python3", "python -m unittest", "python"],
                    "javascript": ["node --test", "node", "npm test"]}
APPROVAL_POLICY = "allow when request.destructive is false, deny when it is true"
LABEL_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}")
TOKEN_PATTERN = re.compile(r"[\x21-\x7e]+")  # what can travel in a header, so no error message ever shows it


# ---------------------------------------------------------------- HTTP

class ApiError(Exception):
    """The server answered with an error status (`status`, and the API's `code` and `message`)."""

    def __init__(self, status: int, code: str, message: str):
        super().__init__(f"{status} {code}: {message}")
        self.status, self.code, self.message = status, code, message


class Unreachable(Exception):
    """The server could not be reached, or the connection broke."""


def _decode(status: int, raw: bytes):
    try:
        value = json.loads(raw.decode("utf-8")) if raw.strip() else None
    except ValueError:
        value = ...
    if status >= 400:
        error = value.get("error") if isinstance(value, dict) else None
        if isinstance(error, dict):
            raise ApiError(status, str(error.get("code") or "error"), str(error.get("message") or ""))
        raise ApiError(status, "http", raw.decode("utf-8", "replace").strip()[:300] or f"HTTP {status}")
    if value is ...:
        raise ApiError(status, "invalid", "the answer is not JSON: " + raw.decode("utf-8", "replace")[:200])
    return value


class Api:
    """The requests the runner makes. The token travels in the Authorization header and nowhere
    else; the Host header is the server's loopback name and port, as its guard requires."""

    def __init__(self, base: str, token: str):
        parts = urllib.parse.urlsplit(base)
        if parts.scheme != "http" or not parts.hostname:
            raise ValueError(f"--base must be an http:// address such as http://127.0.0.1:18500, not {base!r}")
        self.host, self.port, self.prefix = parts.hostname, parts.port or 80, parts.path.rstrip("/")
        name = f"[{self.host}]" if ":" in self.host else self.host
        self._headers = {"Host": f"{name}:{self.port}", "Authorization": "Bearer " + token, "Accept": "application/json"}

    def __repr__(self) -> str:
        return f"Api(http://{self.host}:{self.port}{self.prefix})"

    def _send(self, method: str, path: str, body, timeout: float) -> http.client.HTTPConnection:
        conn = http.client.HTTPConnection(self.host, self.port, timeout=timeout)
        data = None if body is None else json.dumps(body).encode("utf-8")
        headers = dict(self._headers)
        if data is not None:
            headers["Content-Type"] = "application/json"
        try:
            conn.request(method, self.prefix + path, body=data, headers=headers)
        except (OSError, http.client.HTTPException) as error:
            conn.close()
            raise Unreachable(f"{method} {path}: {error}") from None
        return conn

    def call(self, method: str, path: str, body=None, timeout: float = HTTP_TIMEOUT):
        """One JSON request; returns the decoded answer or raises ApiError / Unreachable."""
        conn = self._send(method, path, body, timeout)
        try:
            response = conn.getresponse()
            status, raw = response.status, response.read()
        except (OSError, http.client.HTTPException) as error:
            raise Unreachable(f"{method} {path}: {error}") from None
        finally:
            conn.close()
        return _decode(status, raw)

    def stream(self, path: str, body) -> "EventStream":
        """POST a request answered with server-sent events and start reading them."""
        conn = self._send("POST", path, body, HTTP_TIMEOUT)
        sock = conn.sock
        try:
            response = conn.getresponse()
        except (OSError, http.client.HTTPException) as error:
            conn.close()
            raise Unreachable(f"POST {path}: {error}") from None
        if response.status == 200 and "text/event-stream" in (response.getheader("Content-Type") or ""):
            sock.settimeout(STREAM_SILENCE_SECONDS)
            return EventStream(conn, sock, response)
        try:
            raw = response.read()
        except (OSError, http.client.HTTPException) as error:
            raise Unreachable(f"POST {path}: {error}") from None
        finally:
            conn.close()
        if response.status >= 400:
            _decode(response.status, raw)
        raise ApiError(response.status, "invalid", "the turn was not answered with an event stream")


class SseParser:
    """Server-sent events, one line at a time: `data:` lines are collected until a blank line
    ends the event, whose JSON is returned; comments (keep-alives) and other fields are skipped."""

    def __init__(self):
        self._data: list[str] = []

    def feed(self, line: str):
        line = line.rstrip("\r\n")
        if not line:
            if not self._data:
                return None
            text, self._data = "\n".join(self._data), []
            try:
                value = json.loads(text)
            except ValueError:
                value = None
            return value if isinstance(value, dict) else {"type": "_unreadable", "raw": text[:500]}
        if not line.startswith(":"):
            field, _, value = line.partition(":")
            if field == "data":
                self._data.append(value[1:] if value.startswith(" ") else value)
        return None


class EventStream:
    """Reads a turn's events on a thread into a queue, so that the caller can keep a deadline.
    Items are ("event", dict), ("failure", why) and finally ("end", None)."""

    def __init__(self, conn, sock, response):
        self._conn, self._sock, self._response = conn, sock, response
        self._closing = False
        self.items: queue.Queue = queue.Queue()
        self._thread = threading.Thread(target=self._read, name="turn-events", daemon=True)
        self._thread.start()

    def _read(self) -> None:
        parser = SseParser()
        try:
            while True:
                line = self._response.readline()
                if not line:
                    break
                event = parser.feed(line.decode("utf-8", "replace"))
                if event is not None:
                    self.items.put(("event", event))
        except socket.timeout:
            self.items.put(("failure", f"no event or keep-alive for {STREAM_SILENCE_SECONDS} s"))
        except (OSError, ValueError, http.client.HTTPException) as error:
            if not self._closing:
                self.items.put(("failure", f"the event stream broke: {error}"))
        finally:
            self.items.put(("end", None))

    def next(self, timeout: float):
        try:
            return self.items.get(timeout=timeout)
        except queue.Empty:
            return None

    def close(self) -> None:
        self._closing = True
        try:
            self._sock.shutdown(socket.SHUT_RDWR)  # wakes the reading thread
        except OSError:
            pass
        self._thread.join(5)
        try:
            self._response.close()
        except Exception:  # noqa: BLE001 - closing must never raise
            pass
        self._conn.close()


# ---------------------------------------------------------------- one turn

class EventLog:
    """The turn's events as JSON lines, each with `t` (seconds since the turn began). Token
    fragments (text, reasoning) are merged into one line per run; the runner's own actions are
    logged as type "runner"."""

    def __init__(self, path: Path):
        self._file = open(path, "w", encoding="utf-8")
        self._started = time.monotonic()
        self._kind, self._parts, self._at = None, [], 0.0

    def _now(self) -> float:
        return round(time.monotonic() - self._started, 3)

    def _flush(self) -> None:
        if self._kind:
            self._line({"t": self._at, "type": self._kind, "text": "".join(self._parts)})
        self._kind, self._parts = None, []

    def _line(self, value: dict) -> None:
        self._file.write(json.dumps(value, ensure_ascii=False) + "\n")

    def event(self, event: dict) -> None:
        kind = event.get("type")
        if kind in ("text", "reasoning") and set(event) <= {"type", "text"}:
            if kind != self._kind:
                self._flush()
                self._kind, self._at = kind, self._now()
            self._parts.append(str(event.get("text") or ""))
            return
        self._flush()
        self._line({"t": self._now(), **event})

    def runner(self, **fields) -> None:
        self._flush()
        self._line({"t": self._now(), "type": "runner", **fields})

    def close(self) -> None:
        self._flush()
        self._file.close()


def outside_reference(text: str, workspace: str, watched) -> int:
    """Where a tool call's arguments or output name a watched folder (the benchmark's projects,
    the other workspaces) other than through the task's own workspace: the index of the first
    mention, or -1. Commands run in a sandbox that shows the whole file system read-only, so
    `cat /…/eval/projects/<id>/solution/…` works; this only flags such a look for a person to
    judge, and a program that builds the path from pieces gets past it."""
    if workspace:
        text = text.replace(workspace, "\0" * len(workspace))
    found = [text.find(marker) for marker in watched if marker and marker in text]
    return min(found) if found else -1


class Turn:
    """Drives one agent turn: reads its events, answers its approvals, enforces the deadline."""

    def __init__(self, api: Api, conversation_id: str, log: EventLog, workspace: str = "", watched=()):
        self.api, self.conversation_id, self.log = api, conversation_id, log
        self.workspace, self.watched = workspace, tuple(watched)
        # In output, a folder that holds the workspace would also match a path the event clipped.
        self.output_watched = tuple(m for m in self.watched if not (workspace and workspace.startswith(m)))
        self.outside_refs: list[str] = []
        self.finished = False
        self.message = None          # the stored answer from `done` (None when nothing was written)
        self.error = None
        self.timed_out = False
        self.stop_sent = False
        self.text = ""               # what the assistant wrote since the last reset
        self.stage_model = None
        self.stream_steps: list[dict] = []   # tool uses seen on the stream, for when no route card comes
        self.approvals = {"allowed": 0, "denied": 0, "destructive": 0}
        self.notes: list[str] = []

    def stop(self, reason: str) -> None:
        if self.stop_sent:
            return
        self.stop_sent = True
        self.log.runner(action="stop", reason=reason)
        try:
            self.api.call("POST", f"/api/conversations/{_quote(self.conversation_id)}/stop")
        except (ApiError, Unreachable) as error:
            self.notes.append(f"stopping the turn failed: {error}")

    def answer(self, request: dict) -> None:
        """Allow a request unless it is flagged destructive (or does not say)."""
        approval_id = str(request.get("id") or "")
        destructive = request.get("destructive") is not False
        decision = "deny" if destructive else "allow"
        self.approvals["destructive"] += destructive
        if not approval_id:
            self.notes.append("an approval request without an id could not be answered")
            return
        for attempt in range(1, APPROVAL_ATTEMPTS + 1):
            try:
                self.api.call("POST", f"/api/approvals/{_quote(approval_id)}", {"decision": decision})
            except ApiError as error:
                # 404: not registered yet (the event can outrun the server), or withdrawn.
                if error.status == 404 and not self.stop_sent and attempt < APPROVAL_ATTEMPTS:
                    time.sleep(APPROVAL_RETRY_SECONDS)
                    continue
                self.log.runner(action="decision", id=approval_id, decision=decision, accepted=False, attempts=attempt)
                self.notes.append(f"the decision {decision} on {approval_id} was not accepted: {error}")
                return
            self.approvals["allowed" if decision == "allow" else "denied"] += 1
            self.log.runner(action="decision", id=approval_id, decision=decision, accepted=True, attempts=attempt)
            return

    def handle(self, event: dict) -> None:
        kind = event.get("type")
        if kind == "text":
            self.text += str(event.get("text") or "")
        elif kind == "reset":
            self.text = ""
        elif kind == "stage":
            self.stage_model = event.get("model_id") or self.stage_model
        elif kind == "tool_call":
            self.stream_steps.append({"tool": event.get("name"), "ok": None, "approval": None})
            arguments = str(event.get("arguments") or "")
            if outside_reference(arguments, self.workspace, self.watched) >= 0:
                self.outside_refs.append(clip(f"{event.get('name')} {arguments}", 300))
        elif kind == "tool_result":
            output = str(event.get("result") or "")
            at = outside_reference(output, self.workspace, self.output_watched)
            if at >= 0:
                self.outside_refs.append(clip(f"{event.get('name')} output: {output[max(0, at - 60):at + 200]}", 300))
        elif kind == "approval":
            self.answer(event.get("request") if isinstance(event.get("request"), dict) else {})
        elif kind == "approval_resolved":
            word = {"allow": "allowed", "allow_always": "allowed", "deny": "denied"}.get(event.get("decision"))
            if word and self.stream_steps:
                self.stream_steps[-1]["approval"] = word
        elif kind == "done":
            self.finished = True
            self.message = event.get("message") if isinstance(event.get("message"), dict) else None
        elif kind == "error":
            self.finished = True
            self.error = f"{event.get('code') or 'error'}: {event.get('message') or 'the turn failed'}"

    def drive(self, stream: EventStream, timeout: float) -> None:
        """Process events until done or error. At the deadline the turn is stopped; when it has
        not ended STOP_GRACE_SECONDS later it is abandoned with an error."""
        deadline = time.monotonic() + timeout
        stopped_at = None
        try:
            while not self.finished:
                now = time.monotonic()
                if stopped_at is None and now >= deadline:
                    self.timed_out = True
                    self.stop(f"the task's time limit of {timeout:g} s was reached")
                    stopped_at = now
                if stopped_at is not None and now >= stopped_at + STOP_GRACE_SECONDS:
                    self.error = f"the turn did not end within {STOP_GRACE_SECONDS:g} s of being stopped"
                    break
                until = deadline if stopped_at is None else stopped_at + STOP_GRACE_SECONDS
                item = stream.next(min(1.0, max(0.05, until - now)))
                if item is None:
                    continue
                what, payload = item
                if what == "event":
                    self.log.event(payload)
                    self.handle(payload)
                    continue
                self.error = payload if what == "failure" else "the event stream ended before a done or error event"
                self.log.runner(action="stream_ended", why=self.error)
                self.stop("the event stream ended")
                break
        except BaseException:
            self.stop("the runner was interrupted")
            raise
        finally:
            stream.close()


# ---------------------------------------------------------------- helpers

def _quote(value: str) -> str:
    return urllib.parse.quote(str(value), safe="")


def clip(text, limit: int) -> str:
    text = str(text or "")
    return text if len(text) <= limit else text[: limit - 1] + "\u2026"


def task_digest(task: dict) -> str:
    """sha256 over the files that define a task: task.json, repo/, hidden/ and solution/
    (each file's path, kind, length and bytes, in path order; bytecode left out)."""
    folder = Path(task["dir"])
    files, stack = [], ["task.json", "repo", "hidden", "solution"]
    while stack:
        rel = stack.pop()
        path = folder / rel
        try:
            mode = os.lstat(path).st_mode
        except FileNotFoundError:
            continue
        name = rel.rsplit("/", 1)[-1]
        if stat.S_ISDIR(mode):
            if name not in (".git", "__pycache__"):
                stack.extend(f"{rel}/{child}" for child in os.listdir(path))
        elif not name.endswith(".pyc"):
            files.append((rel, mode, path))
    digest = hashlib.sha256()
    for rel, mode, path in sorted(files):
        if stat.S_ISLNK(mode):
            kind, payload = "link", os.readlink(path).encode("utf-8", "surrogateescape")
        elif stat.S_ISREG(mode):
            kind, payload = "file", path.read_bytes()
        else:
            kind, payload = "special", b""
        digest.update(f"{kind} {rel} {len(payload)}\n".encode("utf-8", "surrogateescape"))
        digest.update(payload)
    return digest.hexdigest()


def tasks_digest(digests: dict) -> str:
    """One sha256 for a set of tasks: over "id digest" lines in id order."""
    return hashlib.sha256("".join(f"{i} {digests[i]}\n" for i in sorted(digests)).encode()).hexdigest()


def read_records(path: Path) -> list[dict]:
    if not path.exists():
        return []
    records = []
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        try:
            record = json.loads(line)
        except ValueError:
            print(f"warning: {path.name}:{number} is not JSON and will be dropped", file=sys.stderr)
            continue
        if isinstance(record, dict) and record.get("id"):
            records.append(record)
    return records


def save_record(path: Path, record: dict) -> None:
    """Write `record` as its task's only record, replacing an earlier one, atomically."""
    kept, placed = [], False
    for old in read_records(path):
        if old["id"] != record["id"]:
            kept.append(old)
        elif not placed:
            kept.append(record)
            placed = True
    if not placed:
        kept.append(record)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in kept), encoding="utf-8")
    os.replace(tmp, path)


def write_json(path: Path, value) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(value, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def read_token(token_file) -> str:
    """The session token from --token-file or WAYSTONE_TOKEN. Raises ValueError (never showing it)."""
    if token_file:
        try:
            token = Path(token_file).read_text(encoding="utf-8").strip()
        except OSError as error:
            raise ValueError(f"the token file {token_file} cannot be read: {error.strerror or error}") from None
        except UnicodeDecodeError:
            raise ValueError(f"the token file {token_file} is not UTF-8 text") from None
        source = "the token file"
    else:
        token, source = os.environ.get("WAYSTONE_TOKEN", "").strip(), "WAYSTONE_TOKEN"
    if not token:
        raise ValueError("no token: set WAYSTONE_TOKEN or pass --token-file")
    if not TOKEN_PATTERN.fullmatch(token):
        raise ValueError(f"{source} holds characters that cannot be sent in a header")
    return token


def from_card(card: dict) -> dict:
    """The record's fields that come from an agent turn's route card."""
    agent = card.get("agent") if isinstance(card.get("agent"), dict) else {}
    steps = [{"tool": s.get("tool"), "ok": s.get("ok"), "approval": s.get("approval")}
             for s in agent.get("steps") or [] if isinstance(s, dict)]
    stages = [s for s in card.get("stages") or [] if isinstance(s, dict)]
    answered = card.get("answered_by") if isinstance(card.get("answered_by"), dict) else {}

    def total(name):
        return sum(int(s.get(name) or 0) for s in stages)

    return {"rounds": agent.get("rounds"), "hit_limit": agent.get("hit_limit"), "steps": steps,
            "changed_files": [str(f) for f in agent.get("changed_files") or []],
            "model": answered.get("model_id") or (stages[0].get("model_id") if stages else None),
            "prompt_tokens": total("prompt_tokens") if stages else card.get("prompt_tokens"),
            "completion_tokens": total("completion_tokens") if stages else card.get("completion_tokens"),
            "cached_tokens": total("cached_tokens") if stages else None,
            "load_seconds": round(total("load_ms") / 1000, 1) if stages else None,
            "stopped": card.get("stopped"), "verified": card.get("verified"), "mode": card.get("mode")}


def configure_workspace(api: Api, workspace_id: str, wanted: list[str]) -> tuple[list[str], list[dict]]:
    """Turn auto_edit on and pre-approve `wanted`. The server refuses the whole PATCH (400) when
    one entry cannot be pre-approved; that entry is dropped and the rest sent again. Returns
    (the commands the server accepted, [{command, reason}] refused)."""
    path = f"/api/workspaces/{_quote(workspace_id)}"
    remaining, refused = list(wanted), []
    for _ in range(len(wanted) + 2):
        try:
            workspace = api.call("PATCH", path, {"auto_edit": True, "allowed_commands": remaining})
        except ApiError as error:
            if error.status != 400 or not remaining:
                raise
            named = [c for c in remaining if f'"{c}"' in error.message]
            if named:
                remaining.remove(named[0])
                refused.append({"command": named[0], "reason": error.message})
                continue
            # The message does not name the entry: try them one at a time.
            single = []
            for command in remaining:
                try:
                    api.call("PATCH", path, {"allowed_commands": [command]})
                    single.append(command)
                except ApiError as one:
                    if one.status != 400:
                        raise
                    refused.append({"command": command, "reason": one.message})
            if single == remaining:
                raise
            remaining = single
            continue
        if not isinstance(workspace, dict) or workspace.get("auto_edit") is not True:
            raise ApiError(200, "invalid", "the server did not turn auto_edit on")
        return [str(c) for c in workspace.get("allowed_commands") or []], refused
    raise ApiError(400, "invalid", "the server kept refusing the pre-approved commands")


# ---------------------------------------------------------------- one task

def task_folders(root: Path, task_id: str) -> tuple[Path, Path]:
    """(root/<id>, the real run folder it links to). The real folder's name hides the id."""
    hidden = "w-" + hashlib.sha256(f"trail:{task_id}".encode()).hexdigest()[:12]
    return root / task_id, root / hidden


def new_record(task: dict, digest: str) -> dict:
    return {"id": task["id"], "split": task["split"], "kind": task["kind"], "lang": task["lang"],
            "difficulty": task["difficulty"], "passed": False, "visible_passed": None, "tests_modified": [],
            "error": None, "seconds": None, "rounds": None, "hit_limit": None, "steps": [], "tool_counts": {},
            "approvals": {"allowed": 0, "denied": 0, "destructive": 0}, "model": None, "prompt_tokens": None,
            "completion_tokens": None, "cached_tokens": None, "cost_usd": None, "changed_files": [], "reply": "",
            "timed_out": False, "stopped": None, "verified": None, "mode": None, "load_seconds": None,
            "workspace_changes": None, "outside_refs": [], "grade": None, "allowed_commands": [],
            "conversation_id": None, "workspace": None, "task_digest": digest, "notes": []}


def run_task(api: Api, task: dict, digest: str, args, root: Path, watched=()) -> tuple[dict, bool]:
    """Run, grade and record one task. Returns (record, abort): abort when the server is gone
    or grading cannot run, so that the remaining tasks are not attempted. `watched`: folders a
    tool call should not name (see outside_reference)."""
    record = new_record(task, digest)
    link, run_dir = task_folders(root, task["id"])
    try:
        for path in (link, run_dir):
            ac.remove_path(path)
        workspace = ac.prepare_workspace(task, run_dir / "project")
    except (RuntimeError, OSError) as error:  # git or the disk: the next task would fail too
        record["error"] = f"the workspace could not be prepared: {error}"
        return record, True
    try:
        link.symlink_to(run_dir.name, target_is_directory=True)
    except OSError as error:
        record["notes"].append(f"no link {link.name} -> {run_dir.name}: {error}")
    record["workspace"] = str(workspace)
    workspace_id = turn = None
    abort = False
    try:
        created = api.call("POST", "/api/workspaces", {"path": str(workspace), "name": WORKSPACE_NAME})
        workspace_id = created["id"]
        record["allowed_commands"], refused = configure_workspace(api, workspace_id, ALLOWED_COMMANDS[task["lang"]])
        record["notes"] += [f"not pre-approved: {r['command']} ({r['reason']})" for r in refused]
        conversation = api.call("POST", "/api/conversations", {
            "studio": "code", "workspace_id": workspace_id, "title": f"Trail Projects: {args.label} / {run_dir.name}"})
        record["conversation_id"] = conversation["id"]
        body = {"text": task["prompt"], "agent": True}
        if args.mode:
            body["mode"] = args.mode
        if args.model:
            body["model"] = args.model
        log = EventLog(run_dir / "events.jsonl")
        try:
            started = time.monotonic()
            try:
                stream = api.stream(f"/api/conversations/{_quote(conversation['id'])}/turn", body)
                turn = Turn(api, conversation["id"], log, str(workspace), watched)
                turn.drive(stream, args.task_timeout)
            finally:
                record["seconds"] = round(time.monotonic() - started, 1)
        finally:
            log.close()
    except Unreachable as error:
        record["error"] = f"the server could not be reached: {error}"
        abort = True
    except ApiError as error:
        record["error"] = f"API error: {error}"
    except (KeyError, TypeError) as error:
        record["error"] = f"unexpected answer from the server: {error!r}"
    finally:
        if workspace_id and not abort:
            try:
                api.call("DELETE", f"/api/workspaces/{_quote(workspace_id)}")
            except (ApiError, Unreachable) as error:
                record["notes"].append(f"withdrawing the workspace failed: {error}")

    if turn is not None:
        record.update(timed_out=turn.timed_out, approvals=turn.approvals, outside_refs=turn.outside_refs,
                      error=record["error"] or turn.error)
        record["notes"] += turn.notes
        message = turn.message or {}
        card = message.get("route") if isinstance(message.get("route"), dict) else None
        if card:
            record.update(from_card(card))
            if card.get("stopped") and not turn.stop_sent:
                record["error"] = record["error"] or "the turn was stopped, but not by this runner"
        else:
            record.update(steps=turn.stream_steps, model=turn.stage_model)
            if not turn.error:
                record["notes"].append("no route card: the turn ended before anything was written")
        record["reply"] = clip(message.get("content") if message else turn.text, REPLY_CHARS)
        record["tool_counts"] = dict(sorted(Counter(str(s["tool"]) for s in record["steps"]).items()))
        try:
            record["workspace_changes"] = ac.changed_files(workspace)
            if not card:
                record["changed_files"] = record["workspace_changes"]
            graded = ac.grade(task, workspace, run_dir / "scratch")
        except ValueError as error:  # this workspace cannot be graded (it is gone, say)
            record["error"] = record["error"] or f"grading failed: {error}"
            return record, abort
        except (RuntimeError, OSError) as error:  # the sandbox or the disk: the next task would fail too
            record["error"] = record["error"] or f"grading failed: {error}"
            return record, True
        record.update(passed=graded["passed"], visible_passed=graded["visible_passed"],
                      tests_modified=graded["tests_modified"])
        tail = graded["output_tail"]
        record["grade"] = {"code": graded["code"], "timed_out": graded["timed_out"], "seconds": graded["seconds"],
                           "visible_code": graded["visible_code"],
                           "output_tail": tail if len(tail) <= OUTPUT_CHARS else "[...]" + tail[-OUTPUT_CHARS:]}
    return record, abort


# ---------------------------------------------------------------- the run

def server_facts(api: Api) -> dict:
    """What the server says about itself: version, device, engine, sandbox, settings, models."""
    status = api.call("GET", "/api/status")
    models = api.call("GET", "/api/models")
    settings = status.get("settings") if isinstance(status.get("settings"), dict) else api.call("GET", "/api/settings")
    hardware = status.get("hardware") or {}
    memory_items = None
    if settings.get("memory_enabled"):
        try:  # only how many: saved memories are the user's own text. A conversation outside any
            # project gets the enabled items that belong to no project.
            memory_items = sum(1 for m in api.call("GET", "/api/memory") or []
                               if m.get("enabled", True) and m.get("project_id") is None)
        except (ApiError, TypeError, AttributeError):
            pass
    installed = []
    for m in models if isinstance(models, list) else []:
        if m.get("installed") and m.get("role", "chat") == "chat":
            file = m.get("file") or {}
            installed.append({key: m.get(key) for key in ("id", "name", "tier", "base", "quant", "params_b",
                                                          "active_params_b", "default_ctx", "capabilities", "verified")}
                             | {"sha256": file.get("sha256"), "file": file.get("name")})
    return {
        "version": status.get("version"),
        "hardware": {key: hardware.get(key) for key in ("os", "arch", "cpu_brand", "physical_cores", "logical_cores",
                                                        "ram_total_mb", "class", "mem_bandwidth_gibs")}
                    | {"gpus": [g.get("name") for g in hardware.get("gpus") or [] if isinstance(g, dict)]},
        "engine": {key: (status.get("engine") or {}).get(key) for key in ("found", "runtime")},
        "sandbox": {key: (status.get("sandbox") or {}).get(key) for key in ("isolation", "runs_code")},
        "offline": status.get("offline"),
        "loaded": [m.get("model_id") for m in status.get("loaded") or [] if isinstance(m, dict)],
        "busy": len(status.get("busy") or []),
        "settings": {key: settings.get(key) for key in ("mode", "ctx_tokens", "model_memory_mb", "threads", "use_gpu",
                                                        "battery_aware", "memory_enabled", "run_checks", "offline")},
        "memory_items": memory_items,
        "models": sorted(installed, key=lambda m: str(m["id"])),
    }


def parse_args(argv):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--base", required=True, help="the server, e.g. http://127.0.0.1:18500")
    parser.add_argument("--label", required=True, help="names the results: results/<label>.jsonl and .meta.json")
    parser.add_argument("--token-file", help="file holding the session token (default: WAYSTONE_TOKEN)")
    parser.add_argument("--model", help="an installed model id for every turn (default: Waystone's routing)")
    parser.add_argument("--mode", choices=("speed", "balanced", "max"), help="default: the server's setting")
    parser.add_argument("--split", choices=("test", "dev", "all"), help="default: test, or all with --tasks")
    parser.add_argument("--tasks", help="comma-separated task ids")
    parser.add_argument("--workdir", default=str(DEFAULT_WORKDIR), help="where the workspaces stay (default: %(default)s)")
    parser.add_argument("--results", default=str(RESULTS_DIR), help="folder for the results (default: eval/results)")
    parser.add_argument("--task-timeout", type=float, default=DEFAULT_TASK_TIMEOUT, help="seconds per turn (default: %(default)s)")
    parser.add_argument("--force", action="store_true", help="run tasks again even when already recorded")
    parser.add_argument("--note", default="", help="free text stored in the meta file")
    args = parser.parse_args(argv)
    if not LABEL_PATTERN.fullmatch(args.label):
        parser.error("--label may hold letters, digits, '.', '_' and '-' only")
    if args.task_timeout <= 0:
        parser.error("--task-timeout must be positive")
    return args


def summarise(records: list[dict]) -> dict:
    def total(key):
        return sum(r.get(key) or 0 for r in records)
    return {"tasks": len(records), "passed": sum(1 for r in records if r.get("passed") and not r.get("error")),
            "errors": sum(1 for r in records if r.get("error")), "timed_out": sum(1 for r in records if r.get("timed_out")),
            "served_by": sorted({str(r["model"]) for r in records if r.get("model")}),
            "seconds": round(total("seconds"), 1), "prompt_tokens": total("prompt_tokens"),
            "cached_tokens": total("cached_tokens"), "completion_tokens": total("completion_tokens")}


def main(argv=None) -> int:
    args = parse_args(argv)
    label = args.label
    try:
        api = Api(args.base, read_token(args.token_file))
        split = args.split or ("all" if args.tasks else "test")
        tasks = ac.load_tasks(split, args.tasks)
    except ValueError as error:
        print(f"[{label}] {error}", file=sys.stderr)
        return 2
    if not tasks:
        print(f"[{label}] no tasks in split {split!r}")
        return 0
    try:
        ac.check_sandbox()
    except RuntimeError as error:
        print(f"[{label}] {error}", file=sys.stderr)
        return 2
    digests = {t["id"]: task_digest(t) for t in tasks}
    results = Path(args.results)
    results.mkdir(parents=True, exist_ok=True)
    out_path, meta_path = results / f"{label}.jsonl", results / f"{label}.meta.json"
    recorded = {r["id"]: r for r in read_records(out_path)}
    todo = []
    for task in tasks:
        old = recorded.get(task["id"])
        if args.force or old is None or old.get("error"):
            todo.append(task)
        elif old.get("task_digest") not in (None, digests[task["id"]]):
            print(f"[{label}] {task['id']}: its files changed since it was recorded; running it again")
            todo.append(task)
    print(f"[{label}] {len(todo)} of {len(tasks)} task(s) to run", flush=True)
    if not todo:
        return 0

    try:
        facts = server_facts(api)
    except (ApiError, Unreachable, AttributeError, TypeError) as error:
        print(f"[{label}] cannot read the server's status: {error}", file=sys.stderr)
        return 2
    if args.model:
        found = next((m for m in facts["models"] if m["id"] == args.model), None)
        if found is None:
            print(f"[{label}] {args.model} is not installed on the server; installed: "
                  + ", ".join(m["id"] for m in facts["models"]), file=sys.stderr)
            return 2
        if "tools" not in (found.get("capabilities") or []):
            print(f"[{label}] warning: {args.model} does not list the tools capability; Waystone may hand the "
                  "turns to another model (the records say which model answered)", file=sys.stderr)
    identity = {"runner": "waystone-api", "model": args.model, "mode": args.mode or facts["settings"]["mode"],
                "version": facts["version"],
                "models": {m["id"]: m["sha256"] for m in facts["models"] if not args.model or m["id"] == args.model}}
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    if recorded and meta.get("identity") not in (None, identity):
        changed = sorted(k for k in set(identity) | set(meta["identity"]) if identity.get(k) != meta["identity"].get(k))
        print(f"[{label}] these results were made with another configuration ({', '.join(changed)} differ: "
              f"{ {k: meta['identity'].get(k) for k in changed} } now { {k: identity.get(k) for k in changed} }). "
              "Choose a new --label.", file=sys.stderr)
        return 2
    if facts["busy"]:
        print(f"[{label}] warning: the server is answering {facts['busy']} other conversation(s)", file=sys.stderr)
    isolation = facts["sandbox"].get("isolation")
    if isolation not in ("bubblewrap", "seatbelt"):
        print(f"[{label}] warning: the server's sandbox ({isolation or 'unknown'}) does not confine files, so every "
              "command the assistant asks to run is marked destructive and denied by this runner", file=sys.stderr)
    if facts["memory_items"]:
        print(f"[{label}] warning: memory is on: {facts['memory_items']} saved item(s) are added to every turn's "
              "prompt", file=sys.stderr)

    workdir = Path(args.workdir).resolve()
    root = workdir / label
    root.mkdir(parents=True, exist_ok=True)
    watched = (str(ac.PROJECTS_DIR), "eval/projects", str(workdir))
    session = {"started": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "ran": [], "errors": 0,
               "version": facts["version"], "loaded": facts["loaded"]}
    meta.update({
        "label": label, "runner": "run_agent.py", "assistant": "Waystone's coding assistant (agent turns over the HTTP API)",
        "base": args.base, "model": args.model, "mode": args.mode, "effective_mode": identity["mode"],
        "identity": identity, "server": facts, "split": split, "task_ids": [t["id"] for t in tasks],
        "task_digests": digests, "tasks_digest": tasks_digest(digests), "task_timeout_s": args.task_timeout,
        "stop_grace_s": STOP_GRACE_SECONDS, "workdir": str(root), "workspace_name": WORKSPACE_NAME,
        "policy": {"auto_edit": True, "allowed_commands": ALLOWED_COMMANDS, "approvals": APPROVAL_POLICY},
        "note": args.note or meta.get("note", ""), "python": platform.python_version(),
    })
    meta.setdefault("started", session["started"])
    meta.setdefault("sessions", []).append(session)
    write_json(meta_path, meta)

    errors, code = 0, 0
    try:
        for number, task in enumerate(todo, 1):
            record, abort = run_task(api, task, digests[task["id"]], args, root, watched)
            save_record(out_path, record)
            session["ran"].append(task["id"])
            errors += bool(record["error"])
            approvals = record["approvals"]
            verdict = "ERROR" if record["error"] else "PASS" if record["passed"] else "fail"
            print(f"[{label}] {number}/{len(todo)} {task['id']:<28} {verdict:<5} {record['seconds'] or 0:7.1f}s "
                  f"{record['rounds'] if record['rounds'] is not None else '-'} rounds {len(record['steps'])} steps "
                  f"(allowed {approvals['allowed']}, denied {approvals['denied']}) {record['model'] or '-'}"
                  + (" TIMED OUT" if record["timed_out"] else "")
                  + (" LOOKED OUTSIDE" if record["outside_refs"] else "")
                  + (f"  {record['error'][:120]}" if record["error"] else ""), flush=True)
            if abort:
                print(f"[{label}] stopping the run: {record['error']}", file=sys.stderr)
                break
    except KeyboardInterrupt:
        print(f"[{label}] interrupted; run the same command again to resume", file=sys.stderr)
        code = 130
    finally:
        session.update(finished=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), errors=errors)
        meta.update(finished=session["finished"], totals=summarise(read_records(out_path)))
        write_json(meta_path, meta)
    totals = meta["totals"]
    print(f"[{label}] {totals['passed']}/{totals['tasks']} passed, {totals['errors']} error(s), "
          f"{totals['timed_out']} timed out; answered by {', '.join(totals['served_by']) or '-'}", flush=True)
    return code or (1 if errors else 0)


if __name__ == "__main__":
    sys.exit(main())
