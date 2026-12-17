#!/usr/bin/env python3
"""Trail Projects through a hosted reference model: Anthropic's Messages API in place of Waystone's
local model, with the tools, guidance and limits of Waystone's coding assistant, so that the only
differences are the model and this loop.

    pip install anthropic          # this script only, for real runs; a virtualenv is fine
    ANTHROPIC_API_KEY=... python3 eval/run_agent_reference.py --label <label> \\
        [--model claude-opus-5-5] [--effort low|medium|high|xhigh|max] [--mode balanced] \\
        [--max-rounds 16] [--split test|dev|all] [--tasks a,b] [--workdir DIR] [--results DIR] \\
        [--key-file PATH] [--max-usd 50] [--concurrency 1] [--dry-run | --dry-run-noop] [--force]

What leaves the machine: the task's prompt; the system prompt (one sentence, then Waystone's
guidance text, which names the workspace "project" and lists its top two levels); the seven tool
definitions; the model's own earlier replies, passed back unchanged; and the tool results, which
are text from the sandboxed copy of the project: listings, file contents, search hits, git diffs
and the output of the commands the model runs. Nothing else: no hidden tests, no reference
solution, no task notes, no other file of this machine unless a command the model runs prints
it (commands see the rest of the file system read-only, as in Waystone's sandbox; this runner
also hides the eval folder, the run folders, the key file and the usual credential folders).
Besides the request body the SDK sends its standard headers: the key, the API version, and its
own version, the operating system, CPU architecture and Python version.

The key comes from ANTHROPIC_API_KEY or --key-file (read and stripped). It goes to the SDK's
client and from there only into the request headers; it is never printed, logged or recorded.
Dry runs need neither the key nor the SDK. The replies are stored here to measure, never to
train (Anthropic's terms do not allow using them to build a competing model).

Mirrored from crates/core/src/app/agent.rs and workspace.rs (each run records the sha256 of those
sources and any mirrored text it no longer finds in them):
  * The tools: list_files, read_file, search, edit_file, write_file, run and git_diff, with
    Waystone's names, descriptions and parameter schemas, its argument spellings, and its
    behaviour and texts: paging by start_line, search hits, the exact-then-line-by-line match of
    edit_file and its errors, the change summaries, the run status line, the git status and diff.
  * The cap on tool output: Waystone's result_chars for an 8192-token window (--window), worked
    out with agent.rs's formula from these tool definitions: 4302 characters. It bounds a
    read_file part (in bytes) and keeps the end of command output and the start of a diff.
  * The system prompt: "You are a coding assistant working in the user's project." and then
    guidance(), with the listing of tree(depth 2, at most 40 entries).
  * The limits of the mode (--mode, default balanced): 16 model calls per task and 120 s per
    command (speed 8 and 60 s, max 28 and 300 s); --max-rounds overrides the calls. The guard
    against the same call three times in a row, and the closing report asked for when the
    calls run out or the model repeats itself (it counts as a round, as in Waystone).
  * Sending the model back to check an unconfirmed change before it finishes, at most twice
    (agent.rs MAX_NUDGES), while at least three rounds remain; --no-nudges turns it off.
  * The user, as run_agent.py answers for Waystone: edits are pre-approved, as are the test
    runner's commands (run_agent.ALLOWED_COMMANDS, matched with Waystone's command_allowed);
    other commands are allowed, and every request Waystone flags as destructive is denied with
    Waystone's text: commands assess_command flags, and edits that would empty a file or remove
    more than 20 lines while adding under a quarter as many (--allow-destructive-edits allows
    those edits and so refuses only destructive commands).
  * Commands run in the sandbox of agent_common (bubblewrap, no network, writes only to the
    workspace) with Waystone's environment and time limit; grading is agent_common.grade().

Differences, forced by the API or chosen, recorded in <label>.meta.json:
  * The model thinks before it answers: adaptive thinking cannot be turned off on
    claude-opus-5-5, so the parameter is left out and --effort sets how much. max_tokens is
    64000 per call (thinking plus the reply) instead of Waystone's 1536. No sampling settings.
  * The transcript is never shortened (a 1M-token window); Waystone shortens old tool output
    to fit its window.
  * Tool calls arrive as parsed JSON, so Waystone's "not a valid JSON object" case cannot occur.
  * The closing report keeps the tools declared (the API needs them while the history holds
    tool calls; changing tool_choice would also drop the cache); its message asks for no tool
    call, and a call made anyway is not run. tool_choice is never set (forced choice is not
    allowed on claude-opus-5-5).
  * Prompt caching: a breakpoint on the system prompt (with the tools before it) and automatic
    caching of the growing conversation; replies are passed back with response.content
    unchanged, thinking blocks included, and the history is only ever appended to.
  * Server-side refusal fallbacks are left off: a refused request would otherwise be answered by
    another model and scored as this one. A refusal ends the task as a failure and is recorded
    with its stop_reason and stop_details.
  * Waystone's own system prompt also names its local model, the date and the device; ignore
    files above the workspace folder are not read; command output keeps the first and last
    128 KiB of each stream (Waystone keeps the first 256 KiB); changed-line counts are exact.

Per task: agent_common.prepare_workspace() into WORKDIR/<label>/w-<hash>/project (the link
WORKDIR/<label>/<id> names it; the workspace's own path carries no task id), the loop above,
then agent_common.grade(). transcript.jsonl beside the workspace holds every reply and tool use.

Results go to RESULTS/<label>.jsonl, one record per task in run_agent.py's format (a re-run
replaces the task's record), and RESULTS/<label>.meta.json. RESULTS is eval/results, or
WORKDIR/results for dry runs, unless --results says otherwise. A run resumes: tasks recorded
without an error are skipped unless --force or their files changed (run_agent.task_digest). A
label belongs to one configuration; resuming it with other settings is refused.

The record: id, split, kind, lang, difficulty, passed, visible_passed, tests_modified, error (None,
or why the run says nothing about the model; re-run on resume), seconds, rounds, hit_limit,
steps [{tool, ok, approval}], tool_counts, approvals {allowed, denied, destructive}, model (what
answered: response.model), prompt_tokens (every input token, cached ones included),
completion_tokens (thinking included), cached_tokens (cache reads), cost_usd (from the usage
and run_reference.py's price table), changed_files, reply (at most 2000 characters); as in
run_agent.py also timed_out, stopped, verified, mode, load_seconds (None: no model is loaded
here), workspace_changes, outside_refs (as run_agent.py: tool calls whose arguments or output
name the projects folder or the run folders), grade, allowed_commands, conversation_id (None),
workspace, task_digest, notes; and nudges, stop_reason, refusal, usage, api_calls (model,
request_id, stop_reason, tokens, cost per call), system_sha256, effort.

--dry-run replaces the model with a script that lists the files, writes every file of the
task's solution/ with write_file, runs the test command with run, looks at git_diff and
finishes: every task must pass. --dry-run-noop only lists the files and finishes: every task
must fail. Both test the tool layer, the sandbox and the grading without the API.

Exit status: 0 when every task ran (and a dry run gave the expected verdicts), 1 when a task
ended with an error or a dry run did not, 2 when the run could not start, 130 when interrupted.
"""
from __future__ import annotations

import argparse
import ast
import concurrent.futures as cf
import difflib
import hashlib
import json
import os
import platform
import re
import stat
import sys
import tempfile
import threading
import time
import traceback
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import agent_common as ac  # noqa: E402
# The product runner's task digest, record files, folder names and pre-approved commands, so that
# both runners describe the same tasks the same way and their records can share one report.
from run_agent import (ALLOWED_COMMANDS, WORKSPACE_NAME, outside_reference, read_records,  # noqa: E402
                       save_record, task_digest, task_folders, tasks_digest, write_json)

RESULTS_DIR = HERE / "results"
DEFAULT_WORKDIR = Path(tempfile.gettempdir()) / "waystone-trail-reference"
WAYSTONE_SRC = HERE.parent / "crates" / "core" / "src"
DEFAULT_MODEL = "claude-opus-5-5"
DEFAULT_EFFORT = "medium"
EFFORTS = ("low", "medium", "high", "xhigh", "max")
MAX_TOKENS = 64000             # per call: thinking plus the reply
WINDOW_TOKENS = 8192           # the context window whose tool output cap is mirrored
MODES = {"speed": (8, 60), "balanced": (16, 120), "max": (28, 300)}   # model calls per turn, command seconds
MAX_NUDGES = 2
DEFAULT_TASK_TIMEOUT = 2400    # seconds per task, as run_agent.py; checked between steps
DEFAULT_MAX_USD = 50.0
API_ATTEMPTS = 3               # per call, on top of the SDK's own retries of the opening request
API_RETRY_SECONDS = 30
REPLY_CHARS = 2000
OUTPUT_CHARS = 1500
SYSTEM_LEAD = "You are a coding assistant working in the user's project."
LABEL_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}")
KEY_PATTERN = re.compile(r"[\x21-\x7e]+")   # what can travel in a header, so no message ever shows it
APPROVAL_POLICY = ("as run_agent.py answers Waystone: edits and the test runner's commands are pre-approved, other "
                   "commands are allowed, and every request Waystone flags as destructive is denied")


# ---------------------------------------------------------------- Rust string semantics

# char::is_whitespace (Unicode White_Space): what Rust's trim, trim_end and split_whitespace use.
RUST_WS = ("\t\n\x0b\x0c\r \x85\xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a"
           "\u2028\u2029\u202f\u205f\u3000")
_WS_RUN = re.compile("[" + re.escape(RUST_WS) + "]+")


def rtrim(text: str) -> str:
    return text.strip(RUST_WS)


def rtrim_end(text: str) -> str:
    return text.rstrip(RUST_WS)


def split_ws(text: str) -> list:
    return [word for word in _WS_RUN.split(text) if word]


def squeeze(text: str) -> str:
    return " ".join(split_ws(text))


def rust_lines(text: str) -> list:
    """str::lines(): split at \\n, drop a \\r before it, no empty last line after a final \\n."""
    if not text:
        return []
    parts = text.split("\n")
    if parts[-1] == "":
        parts.pop()
    return [part[:-1] if part.endswith("\r") else part for part in parts]


def split_inclusive(text: str) -> list:
    """str::split_inclusive('\\n'): the lines with their \\n kept."""
    return re.findall(r"[^\n]*\n|[^\n]+", text)


def clip(text, limit: int) -> str:
    """util::clip: at most `limit` characters, the last one an ellipsis when something was cut."""
    text = str(text or "")
    return text if len(text) <= limit else text[: limit - 1] + "\u2026"


def estimate_tokens(text: str) -> int:
    """util::estimate_tokens."""
    non_ascii = sum(1 for ch in text if ord(ch) > 127)
    return -(-(len(text) - non_ascii) // 3) + non_ascii + 4


def utf8_size(text: str) -> int:
    return len(text.encode("utf-8", "surrogatepass"))


def sha256(data) -> str:
    return hashlib.sha256(data.encode("utf-8") if isinstance(data, str) else data).hexdigest()


# ---------------------------------------------------------------- the tools, as agent_tools()

def _tool(name: str, description: str, properties: dict, required: list) -> dict:
    return {"name": name, "description": description,
            "input_schema": {"type": "object", "properties": properties, "required": required}}


def _text(description: str) -> dict:
    return {"type": "string", "description": description}


TOOLS = [
    _tool("list_files", "List the files and folders in the workspace, or in one of its folders.",
          {"path": _text("Folder to list, relative to the workspace. Leave out for the top folder.")}, []),
    _tool("read_file", "Read a text file from the workspace. A long file comes in parts; pass start_line to read further.",
          {"path": _text("File path relative to the workspace"),
           "start_line": {"type": "integer", "description": "First line to read (1 is the top of the file)"}}, ["path"]),
    _tool("search", "Find lines that contain a piece of text anywhere in the workspace's files. Not case-sensitive.",
          {"query": _text("The text to look for"), "path": _text("Only search this folder")}, ["query"]),
    _tool("edit_file", "Change part of a file: replace old_text with new_text. old_text must be copied exactly from the "
          "file (a few whole lines) and match one place only. Read the file first.",
          {"path": _text("File path relative to the workspace"), "old_text": _text("The exact lines to replace"),
           "new_text": _text("What to put in their place")}, ["path", "old_text", "new_text"]),
    _tool("write_file", "Create a new file, or replace a whole file, with the given content.",
          {"path": _text("File path relative to the workspace"), "content": _text("The complete content of the file")},
          ["path", "content"]),
    _tool("run", "Run a shell command in the workspace folder, for example the project's tests or build. There is no "
          "network access.", {"command": _text("The command line, for example: python -m pytest -q")}, ["command"]),
    _tool("git_diff", "Show the workspace's uncommitted changes: git status and the diff.", {}, []),
]
TOOL_NAMES = [tool["name"] for tool in TOOLS]

PATH_KEYS = ("path", "file", "file_path", "filename", "filepath")
OLD_KEYS = ("old_text", "old_str", "old_string", "old", "search")
NEW_KEYS = ("new_text", "new_str", "new_string", "new", "replace")
CONTENT_KEYS = ("content", "contents", "text", "new_text")

DECLINED = "The user declined this. Do not try it again. Carry on without it, or finish and say what you would need."
REPEATED = "error: you have made exactly this call three times in a row. Stop repeating it."
BAD_ARGUMENTS = "error: the arguments were not a valid JSON object. Call the tool again with valid JSON."
UNKNOWN_TOOL = ("error: there is no tool named {name}. The tools are list_files, read_file, search, edit_file, "
                "write_file, run and git_diff.")
CLOSING = "{why} Do not call any tool. Say briefly what you did, what you found, and what is still left to do."
WHY_STUCK = "You kept repeating the same step."
WHY_LIMIT = "You have used all the steps available for this task."
NUDGE_UNCHECKED = ("Before you finish: you changed files, but nothing has been run since your last change to show that "
                   "it works. If the project has tests or a build, run them now with the run tool and fix anything that "
                   "fails. Then reply with your full summary: what you changed and what you checked. If there is nothing "
                   "to run, repeat your summary and say so.")
NUDGE_FAILED = ("Before you finish: the last check you ran after your change, `{command}`, failed. Fix the cause and run "
                "it again. Then reply with your full summary: what you changed and what you checked. If it cannot pass, "
                "say why.")
STOPPED_TIME = "[stopped: time limit reached]"


# agent.rs guidance(), piece by piece as it is written there.
GUIDANCE_OPENING = ("You are working on the user's project in the folder \"{name}\" on this device, and you can act on it "
                    "with tools: list_files, read_file and search to look around, edit_file and write_file to change "
                    "files, run to run a command, git_diff to see uncommitted changes.\n")
GUIDANCE_RULES = ("How to work:\n", "- Look before you change anything: read a file before editing it.\n",
                  "- Make the smallest change that does the job. When the project has tests or a build, run them after "
                  "your change and fix what fails.\n",
                  "- Paths are relative to the workspace folder. You cannot reach anything outside it.")
GUIDANCE_SANDBOXED = " Commands run without network access.\n"
GUIDANCE_CLOSING = ("- The user may decline a change or a command. If that happens, do not try the same thing again.\n",
                    "- When you are done, reply without calling a tool: say briefly what you changed and what you "
                    "checked. Do not claim a result you did not see.\n")
GUIDANCE_LISTING = "The workspace contains:\n"


def guidance(name: str, listing: str, sandboxed: bool = True) -> str:
    """agent.rs guidance(): how to work in the workspace."""
    s = GUIDANCE_OPENING.replace("{name}", name) + "".join(GUIDANCE_RULES)
    s += GUIDANCE_SANDBOXED if sandboxed else "\n"
    s += "".join(GUIDANCE_CLOSING)
    if listing:
        s += GUIDANCE_LISTING + listing
    return s


def tool_output_cap(window: int) -> dict:
    """agent.rs: the budget is the window less the tool definitions, one reply's room and 96
    tokens (at least 1024); result_chars is three quarters of it, held between 1200 and 8000."""
    tool_tokens = sum(estimate_tokens(t["description"])
                      + estimate_tokens(json.dumps(t["input_schema"], separators=(",", ":"), ensure_ascii=False)) + 16
                      for t in TOOLS)
    reply_tokens = 1536 if window >= 8192 else 1024
    budget = max(window - (tool_tokens + reply_tokens + 96), 1024)
    return {"result_chars": min(max(budget * 3 // 4, 1200), 8000), "window_tokens": window,
            "tool_tokens": tool_tokens, "reply_tokens": reply_tokens, "budget_tokens": budget}


# ---------------------------------------------------------------- the workspace, as workspace.rs

MAX_FILE_BYTES = 2 << 20
MAX_SEARCH_BYTES = 1 << 20
SKIP_DIRS = (".git", ".hg", ".svn", "node_modules", "__pycache__", ".venv", "venv", ".mypy_cache", ".pytest_cache",
             ".ruff_cache", ".tox", ".gradle", ".idea", ".dart_tool", ".next", ".turbo", "DerivedData", "Pods")


class ToolError(Exception):
    """error::Error as the model sees it: NotFound, Invalid and Other show their message,
    Denied "Not allowed: ...", Io "File system: ..."."""

    PREFIX = {"denied": "Not allowed: ", "io": "File system: "}

    def __init__(self, kind: str, message: str):
        super().__init__(message)
        self.kind, self.message = kind, message

    def __str__(self) -> str:
        return self.PREFIX.get(self.kind, "") + self.message


def not_found(message: str) -> ToolError:
    return ToolError("not_found", message)


def invalid(message: str) -> ToolError:
    return ToolError("invalid", message)


def denied(message: str) -> ToolError:
    return ToolError("denied", message)


def io_error(error: OSError) -> ToolError:
    """std::io::Error's display: "<description> (os error N)"."""
    if error.errno:
        return ToolError("io", f"{os.strerror(error.errno)} (os error {error.errno})")
    return ToolError("io", str(error))


class HarnessError(Exception):
    """The sandbox or the machine failed: says nothing about the model, so the task is re-run."""


def _inside(path: str, folder: str) -> bool:
    return path == folder or path.startswith(folder.rstrip("/") + "/")


# .gitignore, .ignore and .git/info/exclude, as the ignore crate applies them inside the workspace.

def _glob_regex(glob: str) -> str:
    out, i, n = [], 0, len(glob)
    while i < n:
        ch = glob[i]
        if ch == "*":
            if glob.startswith("**", i) and (i == 0 or glob[i - 1] == "/"):
                if i + 2 == n:
                    out.append(".*")
                    i += 2
                    continue
                if glob[i + 2] == "/":
                    out.append("(?:.*/)?")
                    i += 3
                    continue
            while i < n and glob[i] == "*":
                i += 1
            out.append("[^/]*")
            continue
        if ch == "?":
            out.append("[^/]")
        elif ch == "[":
            j = i + 1
            if j < n and glob[j] in "!^":
                j += 1
            if j < n and glob[j] == "]":
                j += 1
            while j < n and glob[j] != "]":
                j += 1
            if j < n:
                body = glob[i + 1:j]
                negate = body[:1] in ("!", "^")
                body = (body[1:] if negate else body).replace("\\", "\\\\").replace("[", "\\[")
                out.append("[" + ("^/" if negate else "") + body + "]")
                i = j + 1
                continue
            out.append("\\[")
        elif ch == "\\" and i + 1 < n:
            out.append(re.escape(glob[i + 1]))
            i += 2
            continue
        else:
            out.append(re.escape(ch))
        i += 1
    return "".join(out)


def _ignore_rule(line: str):
    if not line or line.startswith("#"):
        return None
    while line.endswith(" ") and not line.endswith("\\ "):
        line = line[:-1]
    negate = line.startswith("!")
    if negate:
        line = line[1:]
    elif line.startswith(("\\!", "\\#")):
        line = line[1:]
    dir_only = line.endswith("/")
    if dir_only:
        line = line[:-1]
    anchored = "/" in line
    line = line.lstrip("/") if anchored else line
    if not line:
        return None
    try:
        return re.compile(_glob_regex(line), re.DOTALL), negate, dir_only, anchored
    except re.error:
        return None


def _ignore_rules(path: str) -> list:
    try:
        with open(path, "rb") as handle:
            text = handle.read(1 << 20).decode("utf-8", "replace")
    except OSError:
        return []
    return [rule for rule in map(_ignore_rule, rust_lines(text)) if rule]


def _ignore_match(rules: list, rel: str, is_dir: bool):
    """True: ignored, False: re-included, None: no rule says (the last matching rule wins)."""
    name = rel.rsplit("/", 1)[-1]
    for regex, negate, dir_only, anchored in reversed(rules):
        if dir_only and not is_dir:
            continue
        if regex.fullmatch(rel if anchored else name):
            return not negate
    return None


class FileText:
    __slots__ = ("path", "text", "truncated")

    def __init__(self, path: str, text: str, truncated: bool):
        self.path, self.text, self.truncated = path, text, truncated


class Workspace:
    """workspace.rs on one folder: paths resolve only inside it; reads, listings, searches,
    writes and git, with Waystone's limits and messages."""

    def __init__(self, folder):
        root = os.path.realpath(os.fspath(folder))
        if not os.path.isdir(root):
            raise not_found("The workspace folder no longer exists.")
        self.root = root

    # -- paths

    def outside(self, rel: str) -> ToolError:
        return denied(f"{rel or 'that path'} is outside the workspace")

    def resolve(self, rel: str) -> str:
        """workspace::resolve: normalise without touching the disk, then walk the path so that
        no link on the way leads outside. The result need not exist."""
        rel = rtrim(rel)
        if "\0" in rel:
            raise invalid("That is not a valid path.")
        parts = [part for part in rel.split("/") if part not in ("", ".")]
        if rel.startswith("/"):
            prefix = [part for part in self.root.split("/") if part]
            if parts[:len(prefix)] != prefix:
                raise self.outside(rel)
            parts = parts[len(prefix):]
        clean = []
        for part in parts:
            if part == "..":
                if not clean:
                    raise self.outside(rel)
                clean.pop()
            else:
                clean.append(part)
        current = self.root
        for index, part in enumerate(clean):
            nxt = f"{current}/{part}"
            try:
                info = os.lstat(nxt)
            except OSError:
                return "/".join([nxt] + clean[index + 1:])
            if stat.S_ISLNK(info.st_mode):
                target = os.path.realpath(nxt)
                if not os.path.exists(target):
                    raise denied(f"{rel} goes through a broken link")
                if not _inside(target, self.root):
                    raise self.outside(rel)
                current = target
            else:
                current = nxt
        return current

    def relative(self, path: str) -> str:
        if path == self.root:
            return ""
        return path[len(self.root) + 1:] if path.startswith(self.root + "/") else path

    def inside_vcs(self, path: str) -> bool:
        rel = self.relative(path)
        return any(part.lower() in (".git", ".hg", ".svn") for part in rel.split("/") if part)

    # -- walking, as ignore::WalkBuilder with hidden files shown, links not followed, names sorted

    def _level(self, folder: str, rel: str) -> tuple:
        return rel, {".ignore": _ignore_rules(folder + "/.ignore"), ".gitignore": _ignore_rules(folder + "/.gitignore")}

    @staticmethod
    def _ignored(chain: list, exclude: list, rel: str, is_dir: bool) -> bool:
        for kind in (".ignore", ".gitignore"):
            for level_rel, rules in reversed(chain):
                if rules[kind]:
                    found = _ignore_match(rules[kind], rel[len(level_rel) + 1:] if level_rel else rel, is_dir)
                    if found is not None:
                        return found
        return bool(exclude and _ignore_match(exclude, rel, is_dir))

    @staticmethod
    def _children(folder: str) -> list:
        try:
            return sorted(os.listdir(folder), key=os.fsencode)
        except OSError:
            return []

    def walk(self, start: str, max_depth):
        """Yield (path, rel, depth, is_dir, is_file), depth first in name order. The start comes
        first and is never filtered; below it SKIP_DIRS, `target` beside a Cargo.toml and what
        the ignore files ignore are left out (and not entered)."""
        try:
            info = os.lstat(start)
        except OSError:
            return
        is_dir = stat.S_ISDIR(info.st_mode)
        start_rel = self.relative(start)
        yield start, start_rel, 0, is_dir, stat.S_ISREG(info.st_mode)
        if not is_dir or (max_depth is not None and max_depth < 1):
            return
        chain = [self._level(self.root, "")]
        if start_rel:
            parts = start_rel.split("/")
            for count in range(1, len(parts) + 1):
                rel = "/".join(parts[:count])
                chain.append(self._level(f"{self.root}/{rel}", rel))
        exclude = _ignore_rules(self.root + "/.git/info/exclude")
        stack = [(start, start_rel, 0, chain, iter(self._children(start)))]
        while stack:
            folder, folder_rel, depth, chain, names = stack[-1]
            name = next(names, None)
            if name is None:
                stack.pop()
                continue
            path = f"{folder}/{name}"
            rel = f"{folder_rel}/{name}" if folder_rel else name
            try:
                info = os.lstat(path)
            except OSError:
                continue
            is_dir, is_file = stat.S_ISDIR(info.st_mode), stat.S_ISREG(info.st_mode)
            if name in SKIP_DIRS or (name == "target" and os.path.isfile(folder + "/Cargo.toml")):
                continue
            if self._ignored(chain, exclude, rel, is_dir):
                continue
            yield path, rel, depth + 1, is_dir, is_file
            if is_dir and (max_depth is None or depth + 1 < max_depth):
                stack.append((path, rel, depth + 1, chain + [self._level(path, rel)], iter(self._children(path))))

    def tree(self, rel: str, depth: int, max_entries: int) -> tuple:
        """workspace::tree: ([(path, is_dir)], truncated)."""
        start = self.resolve(rel)
        if not os.path.isdir(start):
            raise invalid(f"{rel or 'That'} is not a folder.")
        entries, truncated = [], False
        for _path, entry_rel, level, is_dir, _is_file in self.walk(start, max(1, min(depth, 12))):
            if level == 0:
                continue
            if len(entries) >= max_entries:
                truncated = True
                break
            entries.append((entry_rel, is_dir))
        return entries, truncated

    def search(self, rel: str, query: str, max_hits: int) -> tuple:
        """workspace::search: ([(path, line, text)], truncated), case-insensitive."""
        needle = rtrim(query).lower()
        if not needle:
            raise invalid("Give some text to search for.")
        start = self.resolve(rel)
        hits, truncated, visited = [], False, 0
        for path, entry_rel, _depth, _is_dir, is_file in self.walk(start, None):
            if not is_file:
                continue
            visited += 1
            if visited > 20000:
                truncated = True
                break
            try:
                if os.lstat(path).st_size > MAX_SEARCH_BYTES:
                    continue
                with open(path, "rb") as handle:
                    data = handle.read()
            except OSError:
                continue
            if b"\0" in data[:8000]:
                continue
            for number, line in enumerate(rust_lines(data.decode("utf-8", "replace")), 1):
                if needle in line.lower():
                    if len(hits) >= max_hits:
                        return hits, True
                    hits.append((entry_rel, number, clip(rtrim(line), 200)))
        return hits, truncated

    # -- files

    def read_text(self, rel: str, max_bytes: int = MAX_FILE_BYTES) -> FileText:
        path = self.resolve(rel)
        try:
            info = os.stat(path)
        except OSError:
            raise not_found(f"There is no file named {rel} in the workspace.") from None
        if stat.S_ISDIR(info.st_mode):
            raise invalid(f"{rel} is a folder, not a file.")
        cap = min(max_bytes, MAX_FILE_BYTES)
        try:
            with open(path, "rb") as handle:
                data = handle.read(cap + 1)
        except OSError as error:
            raise io_error(error) from None
        if b"\0" in data[:8000]:
            raise invalid(f"{rel} is not a text file.")
        truncated = len(data) > cap
        data = data[:cap]
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError as error:
            # A character cut by the byte limit is dropped; other bad bytes become U+FFFD.
            if truncated and len(data) - error.start < 4:
                text = data[:error.start].decode("utf-8", "replace")
            else:
                text = data.decode("utf-8", "replace")
        return FileText(self.relative(path), text, truncated)

    def check_writable(self, rel: str, size: int) -> str:
        path = self.resolve(rel)
        if path == self.root:
            raise invalid("Give a file name inside the workspace.")
        if self.inside_vcs(path):
            raise denied("Waystone does not write inside version-control folders such as .git")
        if size > MAX_FILE_BYTES:
            raise invalid(f"That file would be larger than {MAX_FILE_BYTES >> 20} MB, which is more than Waystone "
                          "writes as text.")
        if os.path.isdir(path):
            raise invalid(f"{rel} is a folder.")
        return path

    def write_text(self, rel: str, text: str) -> tuple:
        """Write beside the target, then rename over it, keeping the old file's mode (a new file
        gets 0644). Returns (relative path, created)."""
        data = text.encode("utf-8", "surrogatepass")
        path = self.check_writable(rel, len(data))
        parent = os.path.dirname(path)
        try:
            os.makedirs(parent, exist_ok=True)
            try:
                existing = os.stat(path)
            except OSError:
                existing = None
            handle, temp = tempfile.mkstemp(prefix=".tmp", dir=parent)
            try:
                with os.fdopen(handle, "wb") as out:
                    out.write(data)
                os.chmod(temp, stat.S_IMODE(existing.st_mode) & 0o777 if existing else 0o644)
                os.replace(temp, path)
            except BaseException:
                try:
                    os.unlink(temp)
                except OSError:
                    pass
                raise
        except OSError as error:
            raise io_error(error) from None
        return self.relative(path), existing is None

    # -- git, read-only and sandboxed

    def git(self, args: list) -> dict:
        try:
            return ac.git_readonly(self.root, args, timeout=20, max_output=400 << 10)
        except RuntimeError as error:
            raise HarnessError(f"the sandbox failed running git: {error}") from None

    def git_info(self) -> dict:
        status = self.git(["status", "--short", "--branch", "--untracked-files=all", "--", "."])
        if status["code"] != 0 or status["timed_out"]:
            return {"is_repo": False, "branch": None, "files": [], "diff": ""}
        branch, files = None, []
        for line in rust_lines(status["stdout"]):
            if line.startswith("## "):
                head = line[3:]
                if head.startswith("No commits yet on "):
                    head = head[len("No commits yet on "):]
                branch = head.split("...")[0].split(" ")[0]
                continue
            if utf8_size(line) < 4:
                continue
            code, path = line[:2], rtrim(line[3:])
            files.append((path.rsplit(" -> ", 1)[-1].strip('"'), _git_state(code)))
            if len(files) >= 500:
                break
        args = ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--relative"]
        diff = self.git(args + ["HEAD", "--", "."])
        if diff["code"] != 0 or diff["timed_out"]:
            diff = self.git(args + ["--", "."])
        return {"is_repo": True, "branch": branch, "files": files, "diff": diff["stdout"]}


def _git_state(code: str) -> str:
    if code == "??":
        return "untracked"
    if "U" in code or code in ("AA", "DD"):
        return "conflict"
    if "R" in code:
        return "renamed"
    if "A" in code:
        return "added"
    if "D" in code:
        return "deleted"
    return "modified"


def apply_edit(old: str, find: str, replace: str) -> str:
    """workspace::apply_edit: one exact match, else one match line by line ignoring trailing
    white space (blank lines around the passage left out)."""
    if not find:
        raise invalid("old_text is empty. Give the exact lines to replace, or use write_file to create a file.")
    exact = old.count(find)
    if exact == 1:
        return old.replace(find, replace, 1)
    if exact > 1:
        raise invalid(f"old_text appears {exact} times in the file. Include more of the surrounding lines so that it "
                      "matches one place only.")
    lines = split_inclusive(old)
    wanted = [rtrim_end(line) for line in rust_lines(find)]
    filled = [index for index, line in enumerate(wanted) if line]
    start = filled[0] if filled else 0
    end = filled[-1] + 1 if filled else len(wanted)
    wanted = wanted[start:max(end, start)]
    if not wanted:
        raise invalid("old_text contains only blank lines.")
    found = []
    if len(lines) >= len(wanted):
        for i in range(len(lines) - len(wanted) + 1):
            if all(rtrim_end(lines[i + k]) == w for k, w in enumerate(wanted)):
                found.append(i)
    if len(found) == 1:
        i = found[0]
        last = lines[i + len(wanted) - 1]
        tail = "\n" if last.endswith("\n") and not replace.endswith("\n") else ""
        return "".join(lines[:i]) + replace + tail + "".join(lines[i + len(wanted):])
    if not found:
        raise invalid("old_text was not found in the file. Read the file again and copy the lines exactly as they are.")
    raise invalid(f"old_text matches {len(found)} places in the file. Include more of the surrounding lines so that it "
                  "matches one place only.")


def _common_lines(a: list, b: list) -> int:
    """Length of a longest common subsequence of two line lists (Myers), the measure behind a
    minimal line diff; a very large difference falls back to difflib's estimate."""
    start = 0
    while start < len(a) and start < len(b) and a[start] == b[start]:
        start += 1
    end_a, end_b = len(a), len(b)
    while end_a > start and end_b > start and a[end_a - 1] == b[end_b - 1]:
        end_a, end_b = end_a - 1, end_b - 1
    common = start + len(a) - end_a
    ids: dict = {}
    x_lines = [ids.setdefault(line, len(ids)) for line in a[start:end_a]]
    y_lines = [ids.setdefault(line, len(ids)) for line in b[start:end_b]]
    n, m = len(x_lines), len(y_lines)
    if not n or not m:
        return common
    offset, budget = n + m + 1, 10_000_000
    v = [0] * (2 * (n + m) + 3)
    for d in range(n + m + 1):
        for k in range(-d, d + 1, 2):
            if k == -d or (k != d and v[offset + k - 1] < v[offset + k + 1]):
                x = v[offset + k + 1]
            else:
                x = v[offset + k - 1] + 1
            y = x - k
            while x < n and y < m and x_lines[x] == y_lines[y]:
                x, y = x + 1, y + 1
            v[offset + k] = x
            if x >= n and y >= m:
                return common + (n + m - d) // 2
        budget -= d + 1
        if budget < 0:
            break
    matcher = difflib.SequenceMatcher(None, x_lines, y_lines, autojunk=False)
    return common + sum(block.size for block in matcher.get_matching_blocks())


def diff_stats(old: str, new: str) -> tuple:
    """workspace::diff_stats: (lines added, lines removed)."""
    a, b = split_inclusive(old), split_inclusive(new)
    common = _common_lines(a, b)
    return len(b) - common, len(a) - common


# ---------------------------------------------------------------- commands, as workspace.rs

class Risk:
    __slots__ = ("destructive", "simple", "reason")

    def __init__(self, destructive: bool, simple: bool, reason):
        self.destructive, self.simple, self.reason = destructive, simple, reason


def _base_name(word: str) -> str:
    return re.split(r"[/\\]", word)[-1]


def assess_command(command: str) -> Risk:
    """workspace::assess_command: is it one plain command, and could it destroy work?"""
    simple = not any(ch in ";&|<>`\n\r" for ch in command) and "$(" not in command and "${" not in command
    reasons = []
    flag = reasons.append
    spaced = command.replace("&&", " ; ").replace("||", " ; ")
    for ch in "|()\n\r`":
        spaced = spaced.replace(ch, " ; ")
    words = split_ws(spaced.replace(";", " ; "))
    at_start, i = True, 0
    while i < len(words):
        word = words[i].strip("\"'")
        if word == ";":
            at_start, i = True, i + 1
            continue
        if at_start:
            base = _base_name(word)
            if base in ("env", "time", "nice", "nohup", "exec", "command", "xargs", "then", "do", "else") or (
                    "=" in word and not word.startswith("-")):
                i += 1
                continue
            at_start = False
            args = []
            for later in words[i + 1:]:
                if later == ";":
                    break
                args.append(later.strip("\"'"))
            if base in ("rm", "rmdir", "unlink", "shred", "del", "erase", "rd"):
                flag("it deletes files")
            elif base in ("dd", "truncate", "mkfs", "format"):
                flag("it overwrites data")
            elif base in ("mv", "move", "ren"):
                flag("it moves or renames files and can overwrite others")
            elif base in ("sudo", "su", "doas", "runas"):
                flag("it asks for administrator rights")
            elif base in ("chmod", "chown", "chgrp"):
                if any(a.startswith("-") and "R" in a for a in args):
                    flag("it changes permissions for a whole tree")
            elif base == "find":
                if any(a in ("-delete", "-exec", "-execdir", "-ok") for a in args):
                    flag("it can delete or change the files it finds")
            elif base in ("sed", "perl", "ruby"):
                if any(a.startswith("-i") or (a.startswith("-") and not a.startswith("--") and "i" in a
                                              and base != "ruby") for a in args):
                    flag("it edits files in place")
            elif base == "git":
                sub, skip = "", False
                for a in args:
                    if skip:
                        skip = False
                    elif a in ("-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path"):
                        skip = True
                    elif not a.startswith("-"):
                        sub = a
                        break
                if sub in ("reset", "clean", "checkout", "restore", "rebase", "rm", "stash", "filter-branch", "gc",
                           "prune", "reflog", "switch", "merge", "revert", "cherry-pick", "am", "apply", "pull"):
                    flag("it changes or discards work tracked by git")
                elif sub == "push":
                    flag("it publishes commits to a remote")
                elif sub in ("branch", "tag", "remote"):
                    if any(a in ("-d", "-D", "--delete", "-f", "--force", "remove", "rm", "set-url") for a in args):
                        flag("it deletes or rewrites git references")
                elif sub == "commit":
                    if "--amend" in args:
                        flag("it rewrites the last commit")
                elif sub == "config":
                    flag("it changes git configuration")
            elif base in ("curl", "wget", "scp", "rsync", "ssh", "nc", "ftp"):
                flag("it uses the network")
        if word.startswith("~") or word == ".." or word.startswith("../") or "/../" in word:
            flag("it refers to files outside the workspace")
        i += 1
    raw = command.encode("utf-8", "surrogatepass")
    for k, byte in enumerate(raw):
        if byte == 0x3E and (k + 1 >= len(raw) or raw[k + 1] not in (0x3E, 0x26)) and (k == 0 or raw[k - 1] != 0x3E):
            flag("it overwrites a file with its output")
    return Risk(bool(reasons), simple, reasons[0] if reasons else None)


def command_allowed(command: str, allowed) -> bool:
    """workspace::command_allowed: a single plain, non-destructive command that is, or starts
    with, a pre-approved prefix at a word boundary."""
    risk = assess_command(command)
    if not risk.simple or risk.destructive:
        return False
    command = squeeze(command)
    for prefix in (squeeze(a) for a in allowed):
        if prefix and (command == prefix or (command.startswith(prefix) and command[len(prefix):].startswith(" "))):
            return True
    return False


CHECK_MARKERS = (
    " pytest", "-m pytest", "-m unittest", " unittest", " tox ", " nox ", " cargo test", " cargo check", " cargo build",
    " cargo clippy", " npm test", " npm run test", " npm run build", " npm run lint", " npm run check",
    " npm run typecheck", " pnpm test", " pnpm run test", " pnpm build", " yarn test", " yarn build", " bun test",
    " npx jest", " npx vitest", " npx tsc", " jest ", " vitest ", " tsc ", " go test", " go vet", " go build", " make ",
    " make test", " make check", " ctest", " cmake --build", " mvn ", " gradle ", " ./gradlew ", " dotnet test",
    " dotnet build", " swift test", " swift build", " flutter test", " flutter analyze", " dart test", " dart analyze",
    " ruff ", " mypy ", " pyright", " eslint", " rspec", " phpunit", " node --test", " deno test",
)
CHECK_RUNNERS = ("python", "python3", "py", "node", "deno", "bun", "ruby", "php", "perl", "bash", "sh")


def is_check_command(command: str) -> bool:
    """workspace::is_check_command: does it build, check or test the project?"""
    c = f" {squeeze(command).lower()} "
    if any(marker in c for marker in CHECK_MARKERS):
        return True
    for part in re.split(r"[&|;]", c):
        words = split_ws(part)
        if not words or words[0].rsplit("/", 1)[-1] not in CHECK_RUNNERS:
            continue
        for w in words[1:]:
            name = w.rsplit("/", 1)[-1]
            if not w.startswith("-") and (name.startswith("test") or "_test" in name or "-test" in name
                                          or ".test." in name or w.startswith(("tests/", "test/"))):
                return True
    return False


def combined(run: dict, max_chars: int) -> str:
    """RunOutput::combined: stdout, then stderr, keeping the last `max_chars` characters."""
    s = ""
    if rtrim(run["stdout"]):
        s += rtrim_end(run["stdout"])
    if rtrim(run["stderr"]):
        s += ("\n" if s else "") + rtrim_end(run["stderr"])
    if run["timed_out"]:
        s += "\n" + STOPPED_TIME
    if len(s) > max_chars:
        return f"[\u2026 {len(s) - max_chars} characters omitted \u2026]\n" + s[len(s) - max_chars:]
    return s


# ---------------------------------------------------------------- tool use, as agent.rs

def arg(args: dict, names) -> str | None:
    """The first of `names` whose value is a string."""
    for name in names:
        value = args.get(name)
        if isinstance(value, str):
            return value
    return None


def arg_number(args: dict, names) -> int | None:
    """The first of `names` that is a whole number >= 0, or a string holding one."""
    for name in names:
        value = args.get(name)
        if isinstance(value, bool):
            continue
        if isinstance(value, int) and 0 <= value < 1 << 64:
            return value
        if isinstance(value, str) and re.fullmatch(r"\+?[0-9]+", rtrim(value)) and int(rtrim(value)) < 1 << 64:
            return int(rtrim(value))
    return None


class Used:
    """One tool use: the text the model gets, whether it worked, and the approval word."""
    __slots__ = ("text", "ok", "approval")

    def __init__(self, text: str, ok: bool = True, approval=None):
        self.text, self.ok, self.approval = text, ok, approval


def failed(error) -> Used:
    return Used(f"error: {error}", False)


class ToolBox:
    """The Agent of agent.rs for one task: runs the tools, keeps the evidence (edits, the last
    check command), and answers approvals as run_agent.py's user does."""

    def __init__(self, folder, lang: str, result_chars: int, command_timeout: int, allow_destructive_edits: bool,
                 watched=()):
        self.ws = Workspace(folder)
        # As run_agent.py: tool calls that name the projects or the run folders other than
        # through this workspace (the sandbox hides those folders here, so a look finds nothing).
        self.folder = str(folder)
        self.watched = tuple(watched)
        self.output_watched = tuple(m for m in self.watched if not self.folder.startswith(m))
        self.outside_refs: list = []
        self.allowed_commands = list(ALLOWED_COMMANDS.get(lang, []))
        self.result_chars = result_chars
        self.command_timeout = command_timeout
        self.allow_destructive_edits = allow_destructive_edits
        self.edits = 0
        self.last_check = None          # (command, succeeded, exit code, edits made before it)
        self.declined_run = False
        self.nudged: list = []          # (the last check failed, edits made then)
        self.changed_files: list = []
        self.steps: list = []
        self.approvals = {"allowed": 0, "denied": 0, "destructive": 0}

    def use(self, name: str, args) -> Used:
        try:  # strings Waystone could not have received (lone surrogates) count as invalid JSON
            json.dumps(args, ensure_ascii=False).encode("utf-8")
        except (TypeError, ValueError):
            args = None
        if not isinstance(args, dict):
            used = Used(BAD_ARGUMENTS, False)
        elif name == "list_files":
            used = self.list_files(args)
        elif name == "read_file":
            used = self.read_file(args)
        elif name == "search":
            used = self.search(args)
        elif name == "edit_file":
            used = self.edit_file(args)
        elif name == "write_file":
            used = self.write_file(args)
        elif name == "run":
            used = self.run(args)
        elif name == "git_diff":
            used = self.git_diff()
        else:
            used = Used(UNKNOWN_TOOL.format(name=name), False)
        self.steps.append({"tool": name, "ok": used.ok, "approval": used.approval})
        self.look_outside(name, args, used.text)
        return used

    def look_outside(self, name: str, args, result: str) -> None:
        """run_agent.py's outside_refs, from what its event stream shows: the arguments, and
        the result as clipped for the stream (2000 characters)."""
        arguments = json.dumps(args, ensure_ascii=False) if isinstance(args, dict) else str(args)
        if outside_reference(arguments, self.folder, self.watched) >= 0:
            self.outside_refs.append(clip(f"{name} {arguments}", 300))
        output = clip(result, 2000)
        at = outside_reference(output, self.folder, self.output_watched)
        if at >= 0:
            self.outside_refs.append(clip(f"{name} output: {output[max(0, at - 60):at + 200]}", 300))

    def listing(self) -> str:
        """The workspace as guidance() shows it: tree(depth 2, at most 40 entries)."""
        entries, truncated = self.ws.tree("", 2, 40)
        text = "".join(f"{path}/\n" if is_dir else f"{path}\n" for path, is_dir in entries)
        return text + ("(and more: use list_files)\n" if truncated else "")

    def list_files(self, args: dict) -> Used:
        try:
            entries, truncated = self.ws.tree(arg(args, ("path", "folder", "dir", "directory")) or "", 3, 120)
        except ToolError as error:
            return failed(error)
        if not entries:
            return Used("(this folder is empty)")
        text = "".join(f"{path}/\n" if is_dir else f"{path}\n" for path, is_dir in entries)
        return Used(text + ("[more entries exist: list a subfolder to see them]\n" if truncated else ""))

    def read_file(self, args: dict) -> Used:
        path = arg(args, PATH_KEYS)
        if path is None:
            return Used('error: give the file\'s path, for example {"path": "src/app.py"}', False)
        try:
            file = self.ws.read_text(path)
        except ToolError as error:
            return failed(error)
        lines = rust_lines(file.text)
        total = len(lines)
        number = arg_number(args, ("start_line", "start", "offset", "line"))
        start = max(1 if number is None else number, 1)
        if total == 0:
            return Used(f"{path} is empty.")
        if start > total:
            return Used(f"error: {path} has only {total} lines.", False)
        body, size, end = [], 0, start - 1
        for line in lines[start - 1:]:
            length = utf8_size(line)
            if body and size + length + 1 > self.result_chars:
                break
            body.append(line + "\n")
            size += length + 1
            end += 1
        text = f"{file.path} (lines {start}-{end} of {total})\n" + "".join(body)
        if end < total:
            text += f"[the file continues: read it again with start_line {end + 1} for the rest]\n"
        return Used(text)

    def search(self, args: dict) -> Used:
        query = arg(args, ("query", "pattern", "text", "q"))
        if query is None:
            return Used('error: give the text to search for, for example {"query": "def add"}', False)
        try:
            hits, truncated = self.ws.search(arg(args, ("path", "folder", "dir")) or "", query, 30)
        except ToolError as error:
            return failed(error)
        if not hits:
            return Used(f'No lines contain "{query}".')
        text = "".join(f"{path}:{line}: {found}\n" for path, line, found in hits)
        return Used(text + ("[more matches exist: search a subfolder or a longer phrase]\n" if truncated else ""))

    def change_file(self, rel: str, make) -> Used:
        """agent.rs change_file: work out the new text, judge the change, write it."""
        try:
            path = self.ws.resolve(rel)
            if os.path.isdir(path):
                raise invalid(f"{rel} is a folder.")
            if os.path.exists(path):
                file = self.ws.read_text(rel)
                if file.truncated:
                    raise invalid(f"{rel} is too large to edit here.")
                old = file.text
            else:
                old = None
            new = make(old)
            if old is not None and old == new:
                return Used("No change was needed: the file already reads that way.")
            self.ws.resolve(rel)
            self.ws.check_writable(rel, utf8_size(new))
        except ToolError as error:
            return failed(error)
        added, removed = diff_stats(old or "", new)
        wipes = old is not None and bool(rtrim(old)) and not rtrim(new)
        guts = removed > 20 and added * 4 < removed
        if wipes or guts:
            # Waystone asks even though edits are pre-approved; this user denies it (or, with
            # --allow-destructive-edits, allows it).
            self.approvals["destructive"] += 1
            if not self.allow_destructive_edits:
                self.approvals["denied"] += 1
                return Used(DECLINED, False, "denied")
            self.approvals["allowed"] += 1
            approval = "allowed"
        else:
            approval = "auto"
        try:
            shown, created = self.ws.write_text(rel, new)
        except ToolError as error:
            return Used(f"error: {error}", False, approval)
        self.edits += 1
        if shown not in self.changed_files:
            self.changed_files.append(shown)
        if created:
            return Used(f"Created {shown} ({added} lines).", True, approval)
        return Used(f"Saved {shown} (+{added} \u2212{removed} lines).", True, approval)

    def edit_file(self, args: dict) -> Used:
        path, find, replace = arg(args, PATH_KEYS), arg(args, OLD_KEYS), arg(args, NEW_KEYS)
        if path is None or find is None or replace is None:
            return Used("error: edit_file needs path, old_text and new_text.", False)

        def make(old):
            if old is None:
                raise not_found(f"There is no file named {path} in the workspace. Use write_file to create it.")
            return apply_edit(old, find, replace)
        return self.change_file(path, make)

    def write_file(self, args: dict) -> Used:
        path, content = arg(args, PATH_KEYS), arg(args, CONTENT_KEYS)
        if path is None or content is None:
            return Used("error: write_file needs path and content.", False)
        return self.change_file(path, lambda _old: content)

    def run(self, args: dict) -> Used:
        command = rtrim(arg(args, ("command", "cmd")) or "")
        if not command:
            return Used('error: give the command to run, for example {"command": "python -m pytest -q"}', False)
        risk = assess_command(command)
        if command_allowed(command, self.allowed_commands):
            approval = "auto"
        elif risk.destructive:
            self.approvals["destructive"] += 1
            self.approvals["denied"] += 1
            self.declined_run = True
            return Used(DECLINED, False, "denied")
        else:
            self.approvals["allowed"] += 1
            approval = "allowed"
        try:
            out = ac.run_command(self.ws.root, command, timeout=self.command_timeout)
        except RuntimeError as error:
            raise HarnessError(f"the sandbox failed: {error}") from None
        success = out["code"] == 0 and not out["timed_out"]
        if is_check_command(command):
            self.last_check = (command, success, out["code"], self.edits)
        if out["timed_out"]:
            status = f"stopped after {int(self.command_timeout)} s (time limit)"
        elif out["code"] is None:
            status = "ended by a signal"
        else:
            status = f"exit code {out['code']}"
        body = combined(out, self.result_chars)
        return Used(f"{status}\n(no output)" if not rtrim(body) else f"{status}\n{body}", success, approval)

    def git_diff(self) -> Used:
        info = self.ws.git_info()
        if not info["is_repo"]:
            return Used("This workspace is not a git repository.")
        branch = info["branch"] or "(unknown)"
        if not info["files"]:
            return Used(f"On branch {branch}. There are no uncommitted changes.")
        text = f"On branch {branch}.\n" + "".join(f"{state}: {path}\n" for path, state in info["files"])
        text += "\n" + info["diff"]
        if len(text) > self.result_chars:
            text = text[: self.result_chars] + "\n[the diff continues: read the changed files for the rest]\n"
        return Used(text)

    def unchecked_ask(self):
        """agent.rs unchecked_ask: (the last check failed, what to say) when the model wants to
        finish but nothing confirms its change; None otherwise."""
        if self.edits == 0 or self.declined_run:
            return None
        last = self.last_check
        if last is not None and last[3] == self.edits:
            if last[1]:
                return None
            failed_check, ask = True, NUDGE_FAILED.format(command=clip(last[0], 120))
        else:
            failed_check, ask = False, NUDGE_UNCHECKED
        if (failed_check, self.edits) in self.nudged:
            return None
        return failed_check, ask


# ---------------------------------------------------------------- models

class ApiFailure(Exception):
    """The API failed after retries. `fatal`: the next task would fail the same way."""

    def __init__(self, message: str, fatal: bool = False):
        super().__init__(message[:400])
        self.fatal = fatal


class Reply:
    __slots__ = ("content", "text", "calls", "stop_reason", "stop_details", "model", "usage", "request_id", "seconds")

    def __init__(self, content, text, calls, stop_reason, stop_details, model, usage, request_id, seconds):
        self.content, self.text, self.calls = content, text, calls
        self.stop_reason, self.stop_details, self.model = stop_reason, stop_details, model
        self.usage, self.request_id, self.seconds = usage, request_id, seconds


USAGE_KEYS = ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens", "output_tokens")


def _as_dict(value):
    """An SDK object (or a plain mapping) as a dict; None stays None."""
    if value is None or isinstance(value, dict):
        return value
    if hasattr(value, "to_dict"):
        return value.to_dict()
    return {"value": str(value)}


def _usage_numbers(usage: dict) -> dict:
    cache = usage.get("cache_creation") or {}
    numbers = {key: int(usage.get(key) or 0) for key in USAGE_KEYS}
    numbers["ephemeral_1h_input_tokens"] = int(cache.get("ephemeral_1h_input_tokens") or 0)
    numbers["ephemeral_5m_input_tokens"] = int(cache.get("ephemeral_5m_input_tokens") or 0)
    return numbers


def cost_usd(usage: dict, price: dict) -> float:
    """The cost of one call, as run_reference.py computes it."""
    cc = usage.get("cache_creation") or {}
    w1h = cc.get("ephemeral_1h_input_tokens") or 0
    w5m = (usage.get("cache_creation_input_tokens") or 0) - w1h
    dollars = ((usage.get("input_tokens") or 0) * price["input"] + (usage.get("output_tokens") or 0) * price["output"]
               + max(w5m, 0) * price["cache_write_5m"] + w1h * price["cache_write_1h"]
               + (usage.get("cache_read_input_tokens") or 0) * price["cache_read"])
    return dollars / 1e6


def load_prices() -> tuple:
    """PRICES and PRICES_SOURCE of run_reference.py, read without importing it (it needs the SDK)."""
    found = {}
    tree = ast.parse((HERE / "run_reference.py").read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            if node.targets[0].id in ("PRICES", "PRICES_SOURCE"):
                found[node.targets[0].id] = ast.literal_eval(node.value)
    if not isinstance(found.get("PRICES"), dict):
        raise ValueError("run_reference.py has no PRICES table")
    return found["PRICES"], found.get("PRICES_SOURCE")


class ApiModel:
    """One task's calls to the Messages API: streamed, with the final-message helper."""

    def __init__(self, sdk, client, model: str, effort: str, price: dict):
        self.sdk, self.client, self.model, self.effort, self.price = sdk, client, model, effort, price

    def call(self, system_text: str, messages: list) -> Reply:
        params = {
            "model": self.model,
            "max_tokens": MAX_TOKENS,
            # Thinking is adaptive and always on for claude-opus-5-5: the parameter is left out.
            # tool_choice is left unset (auto): forced choice is not allowed on this model.
            "system": [{"type": "text", "text": system_text, "cache_control": {"type": "ephemeral"}}],
            "tools": TOOLS,
            "messages": messages,
            "output_config": {"effort": self.effort},
            "cache_control": {"type": "ephemeral"},   # automatic caching of the growing conversation
        }
        sdk = self.sdk
        for attempt in range(1, API_ATTEMPTS + 1):
            # A failed call added nothing to the conversation, so the same request is sent again.
            started = time.monotonic()
            try:
                with self.client.messages.stream(**params) as stream:
                    message = stream.get_final_message()
                    request_id = stream.request_id
                break
            except sdk.APIStatusError as error:
                # 429 and 5xx were already retried by the SDK; an error event inside the stream
                # arrives here with the stream's status, 200.
                status = getattr(error, "status_code", None)
                permanent = status in (400, 401, 403, 404, 413)
                failure = ApiFailure(f"API error {status}: {getattr(error, 'message', '') or error}", fatal=permanent)
            except sdk.APIConnectionError as error:
                # Timeouts, and connections lost while the reply streamed (the SDK retries only
                # the opening of a request). Still failing after the retries: the network is down.
                permanent = False
                failure = ApiFailure(f"connection error: {error}", fatal=True)
            except sdk.APIError as error:
                permanent = False
                failure = ApiFailure(f"API error: {error}")
            if permanent or attempt == API_ATTEMPTS:
                raise failure
            time.sleep(API_RETRY_SECONDS * attempt)
        content = list(message.content)
        text = "\n\n".join(block.text for block in content if block.type == "text" and rtrim(block.text))
        calls = [(block.id, block.name, block.input) for block in content if block.type == "tool_use"]
        return Reply(content, text, calls, message.stop_reason, _as_dict(getattr(message, "stop_details", None)),
                     message.model, _as_dict(message.usage) or {}, request_id, round(time.monotonic() - started, 3))


def files_under(folder: Path) -> list:
    found = []
    for path in sorted(folder.rglob("*")):
        rel = path.relative_to(folder).as_posix()
        if path.is_file() and "__pycache__" not in rel.split("/") and not rel.endswith(".pyc"):
            found.append(rel)
    return found


class ScriptedModel:
    """The dry runs' model. "solution": list the files, write every file of solution/, run the
    test command, look at the diff, finish. "noop": list the files and finish."""

    def __init__(self, task: dict, kind: str):
        self.kind, self.turn, self.task = kind, 0, task
        self.name = f"scripted:{kind}"
        folder = Path(task["dir"]) / "solution"
        self.files = [(rel, (folder / rel).read_text(encoding="utf-8")) for rel in files_under(folder)] \
            if kind == "solution" else []

    def _step(self) -> list:
        if self.kind == "solution":
            steps = [[("list_files", {})], [("write_file", {"path": rel, "content": text}) for rel, text in self.files],
                     [("run", {"command": self.task["test_command"]})], [("git_diff", {})]]
            final = f"I applied the reference change ({len(self.files)} file(s)) and ran the project's tests."
        else:
            steps = [[("list_files", {})]]
            final = "I looked at the files and changed nothing."
        return steps[self.turn] if self.turn < len(steps) else final

    def call(self, system_text: str, messages: list) -> Reply:
        step = self._step()
        self.turn += 1
        usage = {key: 0 for key in USAGE_KEYS}
        if isinstance(step, str):
            return Reply([{"type": "text", "text": step}], step, [], "end_turn", None, self.name, usage, None, 0.0)
        content = [{"type": "tool_use", "id": f"toolu_dry_{self.turn}_{index}", "name": name, "input": args}
                   for index, (name, args) in enumerate(step)]
        calls = [(block["id"], block["name"], block["input"]) for block in content]
        return Reply(content, "", calls, "tool_use", None, self.name, usage, None, 0.0)


# ---------------------------------------------------------------- the loop

def _plain(value):
    """JSON form of what goes into the transcript (SDK content blocks included)."""
    if hasattr(value, "to_dict"):
        return value.to_dict()
    return str(value)


class Transcript:
    """transcript.jsonl beside the workspace: the system prompt, every reply and every tool use."""

    def __init__(self, path: Path):
        self._file = open(path, "w", encoding="utf-8")
        self._started = time.monotonic()

    def write(self, kind: str, **fields) -> None:
        line = {"t": round(time.monotonic() - self._started, 3), "type": kind, **fields}
        self._file.write(json.dumps(line, ensure_ascii=False, default=_plain) + "\n")
        self._file.flush()

    def close(self) -> None:
        self._file.close()


class Settings:
    def __init__(self, args, cap: dict):
        self.model, self.effort, self.mode = args.model, args.effort, args.mode
        self.max_rounds = args.max_rounds or MODES[args.mode][0]
        self.command_timeout = MODES[args.mode][1]
        self.result_chars = cap["result_chars"]
        self.cap = cap
        self.nudges = not args.no_nudges
        self.allow_destructive_edits = args.allow_destructive_edits
        self.task_timeout = args.task_timeout
        self.dry = "solution" if args.dry_run else "noop" if args.dry_run_noop else None

    def identity(self) -> dict:
        return {"runner": f"scripted:{self.dry}" if self.dry else "anthropic-messages-api",
                "model": None if self.dry else self.model, "effort": None if self.dry else self.effort,
                "max_rounds": self.max_rounds, "command_timeout_s": self.command_timeout,
                "result_chars": self.result_chars, "nudges": self.nudges,
                "destructive_edits": "allowed" if self.allow_destructive_edits else "denied",
                "max_tokens": None if self.dry else MAX_TOKENS, "system_lead": SYSTEM_LEAD,
                "guidance_sha256": sha256(guidance(WORKSPACE_NAME, "")), "tools_sha256": tools_sha256()}


def tools_sha256() -> str:
    return sha256(json.dumps(TOOLS, sort_keys=True, ensure_ascii=False))


def run_turn(model, box: ToolBox, system_text: str, prompt: str, settings: Settings, log: Transcript,
             deadline: float, calls: list) -> dict:
    """agent.rs agent_turn's loop. Every reply is appended to `calls` as it comes, so that the
    usage survives an error later in the turn."""
    messages = [{"role": "user", "content": prompt}]
    out = {"rounds": 0, "finished": False, "cut_off": False, "stopped": False, "timed_out": False, "stuck": False,
           "nudges": 0, "content": "", "refusal": None, "hit_limit": False}
    repeats = ("", 0)

    def ask(round_index):
        reply = model.call(system_text, messages)
        out["rounds"] += 1
        calls.append(reply)
        log.write("reply", round=round_index, model=reply.model, request_id=reply.request_id,
                  stop_reason=reply.stop_reason, stop_details=reply.stop_details, usage=reply.usage,
                  seconds=reply.seconds, content=reply.content)
        if reply.stop_reason == "refusal":
            out["refusal"] = {"stop_reason": reply.stop_reason, "stop_details": reply.stop_details}
        return reply

    for round_index in range(settings.max_rounds):
        if time.monotonic() >= deadline:
            out["timed_out"] = out["stopped"] = True
            log.write("stop", why="the task's time limit was reached")
            break
        reply = ask(round_index)
        if out["refusal"]:
            out["content"] = reply.text
            break
        if reply.stop_reason == "pause_turn":
            messages.append({"role": "assistant", "content": reply.content})
            continue
        cut = reply.stop_reason in ("max_tokens", "model_context_window_exceeded")
        if not reply.calls or cut:
            complete = bool(rtrim(reply.text)) and not cut
            if settings.nudges and complete and out["nudges"] < MAX_NUDGES and settings.max_rounds - round_index > 3:
                nudge = box.unchecked_ask()
                if nudge:
                    out["nudges"] += 1
                    box.nudged.append((nudge[0], box.edits))
                    messages.append({"role": "assistant", "content": reply.content})
                    messages.append({"role": "user", "content": nudge[1]})
                    log.write("nudge", last_check_failed=nudge[0], text=nudge[1])
                    continue
            out.update(content=reply.text, cut_off=cut, finished=bool(rtrim(reply.text)))
            break
        messages.append({"role": "assistant", "content": reply.content})
        results = []
        for call_id, name, args in reply.calls:
            signature = name + "|" + json.dumps(args, sort_keys=True, ensure_ascii=False, default=str)
            repeats = (signature, repeats[1] + 1) if repeats[0] == signature else (signature, 1)
            if repeats[1] >= 3:
                out["stuck"] = True
                used = Used(REPEATED, False)
            elif time.monotonic() >= deadline:
                out["timed_out"] = out["stopped"] = True
                used = Used("not run: the task was stopped", False)
            else:
                used = box.use(name, args)
            log.write("tool", id=call_id, name=name, input=args, ok=used.ok, approval=used.approval, result=used.text)
            results.append({"type": "tool_result", "tool_use_id": call_id, "content": used.text})
        messages.append({"role": "user", "content": results})
        if out["stuck"] or out["stopped"]:
            break

    # Out of steps, stuck or silent: ask once for a closing report.
    out["hit_limit"] = not out["finished"] and not out["stopped"] and not out["cut_off"] and not out["refusal"]
    if out["hit_limit"]:
        closing = CLOSING.format(why=WHY_STUCK if out["stuck"] else WHY_LIMIT)
        last = messages[-1]
        if last["role"] == "user" and isinstance(last["content"], list):
            last["content"].append({"type": "text", "text": closing})
        else:
            messages.append({"role": "user", "content": closing})
        log.write("closing", text=closing)
        reply = ask(settings.max_rounds)
        out["content"] = reply.text
    return out


def verified(box: ToolBox, out: dict, notes: list):
    """The route card's `verified`: False when the turn did not finish or the last check after
    the last change failed, True when that check passed, None when nothing says."""
    if out["stopped"]:
        return None
    checks = [not (out["hit_limit"] or out["cut_off"] or out["refusal"])]
    if box.edits > 0:
        last = box.last_check
        if last is not None and last[3] == box.edits:
            checks.append(bool(last[1]))
        elif last is not None:
            notes.append("Files were changed after the last build or test run, so nothing confirms the final state.")
        else:
            notes.append("No build or test command was run after the changes, so nothing confirms that they work.")
    if not all(checks):
        return False
    return True if len(checks) > 1 else None


def new_record(task: dict, digest: str, settings: Settings) -> dict:
    return {"id": task["id"], "split": task["split"], "kind": task["kind"], "lang": task["lang"],
            "difficulty": task["difficulty"], "passed": False, "visible_passed": None, "tests_modified": [],
            "error": None, "seconds": None, "rounds": None, "hit_limit": None, "steps": [], "tool_counts": {},
            "approvals": {"allowed": 0, "denied": 0, "destructive": 0}, "model": None, "prompt_tokens": None,
            "completion_tokens": None, "cached_tokens": None, "cost_usd": None, "changed_files": [], "reply": "",
            "timed_out": False, "stopped": None, "verified": None, "mode": settings.mode, "load_seconds": None,
            "workspace_changes": None, "outside_refs": [], "grade": None,
            "allowed_commands": list(ALLOWED_COMMANDS.get(task["lang"], [])), "conversation_id": None,
            "workspace": None, "task_digest": digest, "notes": [], "nudges": 0, "stop_reason": None, "refusal": None, "usage": None,
            "api_calls": [], "system_sha256": None, "effort": None if settings.dry else settings.effort}


def run_task(task: dict, digest: str, settings: Settings, make_model, root: Path, price, watched=()) -> tuple:
    """Run, grade and record one task. Returns (record, abort): abort when the API or the
    machine failed in a way the next task would meet too."""
    record = new_record(task, digest, settings)
    link, run_dir = task_folders(root, task["id"])
    for path in (link, run_dir):
        ac.remove_path(path)
    workspace = ac.prepare_workspace(task, run_dir / "project")
    try:
        link.symlink_to(run_dir.name, target_is_directory=True)
    except OSError as error:
        record["notes"].append(f"no link {link.name} -> {run_dir.name}: {error}")
    record["workspace"] = str(workspace)
    box = ToolBox(workspace, task["lang"], settings.result_chars, settings.command_timeout,
                  settings.allow_destructive_edits, watched)
    log = Transcript(run_dir / "transcript.jsonl")
    calls: list = []
    out, abort = None, False
    started = time.monotonic()
    try:
        system_text = SYSTEM_LEAD + "\n" + rtrim(guidance(WORKSPACE_NAME, box.listing()))
        record["system_sha256"] = sha256(system_text)
        log.write("start", task=task["id"], system=system_text, prompt=task["prompt"], tools=TOOL_NAMES,
                  max_rounds=settings.max_rounds, result_chars=settings.result_chars)
        out = run_turn(make_model(task), box, system_text, task["prompt"], settings, log,
                       started + settings.task_timeout, calls)
    except ApiFailure as error:
        record["error"], abort = str(error), error.fatal
    except (HarnessError, ToolError) as error:
        record["error"], abort = f"harness failure: {error}", True
    finally:
        record["seconds"] = round(time.monotonic() - started, 1)
        if record["error"]:
            log.write("error", error=record["error"])

    usage = {key: 0 for key in USAGE_KEYS + ("ephemeral_1h_input_tokens", "ephemeral_5m_input_tokens")}
    spent = 0.0
    for reply in calls:
        numbers = _usage_numbers(reply.usage)
        for key in usage:
            usage[key] += numbers[key]
        cost = cost_usd(reply.usage, price) if price else 0.0
        spent += cost
        record["api_calls"].append({"model": reply.model, "request_id": reply.request_id,
                                    "stop_reason": reply.stop_reason, "seconds": reply.seconds,
                                    **{key: numbers[key] for key in USAGE_KEYS}, "cost_usd": round(cost, 6)})
    served = list(dict.fromkeys(reply.model for reply in calls if reply.model))
    record.update(
        rounds=out["rounds"] if out else len(calls), hit_limit=out["hit_limit"] if out else None,
        steps=box.steps, tool_counts=dict(sorted(Counter(str(s["tool"]) for s in box.steps).items())),
        approvals=box.approvals, changed_files=box.changed_files, outside_refs=box.outside_refs,
        model=", ".join(served) or None,
        prompt_tokens=usage["input_tokens"] + usage["cache_creation_input_tokens"] + usage["cache_read_input_tokens"],
        completion_tokens=usage["output_tokens"], cached_tokens=usage["cache_read_input_tokens"],
        cost_usd=round(spent, 6), usage=usage, stop_reason=calls[-1].stop_reason if calls else None)
    if out is not None:
        record.update(reply=clip(out["content"], REPLY_CHARS), timed_out=out["timed_out"], stopped=out["stopped"],
                      nudges=out["nudges"], refusal=out["refusal"], verified=verified(box, out, record["notes"]))
        if out["refusal"]:
            record["notes"].append("The model refused; the task counts as failed (no fallback model).")
        if out["timed_out"]:
            record["notes"].append(f"stopped at the task's time limit of {settings.task_timeout:g} s")
    try:
        record["workspace_changes"] = ac.changed_files(workspace)
        graded = ac.grade(task, workspace, run_dir / "scratch")
    except (RuntimeError, OSError, ValueError) as error:
        record["error"] = record["error"] or f"grading failed: {error}"
        log.close()
        return record, True
    log.write("grade", passed=graded["passed"], visible_passed=graded["visible_passed"],
              tests_modified=graded["tests_modified"], code=graded["code"], output_tail=graded["output_tail"])
    log.close()
    record.update(passed=bool(graded["passed"] and not record["refusal"]), visible_passed=graded["visible_passed"],
                  tests_modified=graded["tests_modified"])
    tail = graded["output_tail"]
    record["grade"] = {"code": graded["code"], "timed_out": graded["timed_out"], "seconds": graded["seconds"],
                       "visible_code": graded["visible_code"],
                       "output_tail": tail if len(tail) <= OUTPUT_CHARS else "[...]" + tail[-OUTPUT_CHARS:]}
    return record, abort


# ---------------------------------------------------------------- what Waystone says, checked

# Texts this runner copies from Waystone. Each run looks for them in Waystone's sources (as Rust
# string literals; "{...}" marks a placeholder) and records the ones it no longer finds.
MIRRORED_TEXTS = [t["description"] for t in TOOLS] + [
    p["description"] for t in TOOLS for p in t["input_schema"]["properties"].values()] + [
    GUIDANCE_OPENING, *GUIDANCE_RULES, GUIDANCE_SANDBOXED, *GUIDANCE_CLOSING, GUIDANCE_LISTING, DECLINED, REPEATED, BAD_ARGUMENTS, UNKNOWN_TOOL, CLOSING, WHY_STUCK, WHY_LIMIT,
    NUDGE_UNCHECKED, NUDGE_FAILED, STOPPED_TIME, "[\u2026 {n} characters omitted \u2026]\n",
    "(this folder is empty)", "[more entries exist: list a subfolder to see them]\n",
    'error: give the file\'s path, for example {"path": "src/app.py"}', "{shown} is empty.",
    "error: {shown} has only {total} lines.", "{path} (lines {start}-{end} of {total})\n",
    "[the file continues: read it again with start_line {n} for the rest]\n",
    'error: give the text to search for, for example {"query": "def add"}', 'No lines contain "{shown}".',
    "[more matches exist: search a subfolder or a longer phrase]\n", "{rel} is a folder.",
    "{rel} is too large to edit here.", "No change was needed: the file already reads that way.",
    "Created {path} ({added} lines).", "Saved {path} (+{added} \u2212{removed} lines).",
    "error: edit_file needs path, old_text and new_text.", "error: write_file needs path and content.",
    "There is no file named {shown} in the workspace. Use write_file to create it.",
    'error: give the command to run, for example {"command": "python -m pytest -q"}',
    "stopped after {n} s (time limit)", "ended by a signal", "{status}\n(no output)",
    "This workspace is not a git repository.", "On branch {b}. There are no uncommitted changes.",
    "\n[the diff continues: read the changed files for the rest]\n", "(and more: use list_files)\n",
    "That is not a valid path.", "{rel} goes through a broken link", "{rel} is outside the workspace",
    "There is no file named {rel} in the workspace.", "{rel} is a folder, not a file.", "{rel} is not a text file.",
    "Give a file name inside the workspace.", "Waystone does not write inside version-control folders such as .git",
    "That file would be larger than {n} MB, which is more than Waystone writes as text.", "{rel} is not a folder.",
    "Give some text to search for.",
    "old_text is empty. Give the exact lines to replace, or use write_file to create a file.",
    "old_text appears {n} times in the file. Include more of the surrounding lines so that it matches one place only.",
    "old_text contains only blank lines.",
    "old_text was not found in the file. Read the file again and copy the lines exactly as they are.",
    "old_text matches {n} places in the file. Include more of the surrounding lines so that it matches one place only.",
    "Not allowed: {0}", "File system: {0}",
]
# Code whose numbers and rules this runner copies.
MIRRORED_CODE = [
    "(budget * 3 / 4).clamp(1200, 8000)", "if ctx >= 8192 { 1536 } else { 1024 }",
    "ctx.saturating_sub(tool_tokens + max_tokens as usize + 96).max(1024)",
    "estimate_tokens(&t.description) + estimate_tokens(&t.parameters.to_string()) + 16",
    "(chars - non_ascii).div_ceil(3) + non_ascii + 4",
    "Mode::Speed => (8u32, Duration::from_secs(60))", "Mode::Balanced => (16, Duration::from_secs(120))",
    "Mode::Max => (28, Duration::from_secs(300))", "const MAX_NUDGES: u32 = 2;", "max_rounds - round > 3",
    "repeats.1 >= 3", "workspace::tree(&r, \"\", 2, 40)", "workspace::tree(&root, &path, 3, 120)",
    "workspace::search(&root, &path, &query, 30)", "let guts = removed > 20 && added * 4 < removed;",
    "pub const MAX_FILE_BYTES: usize = 2 << 20;", "const MAX_SEARCH_BYTES: u64 = 1 << 20;", "visited > 20_000",
    "spec.timeout = Duration::from_secs(20);", "spec.max_output = 400 << 10;",
    "if ws.auto_edit && !destructive", "confined && workspace::command_allowed(&command, &ws.allowed_commands)",
    "body.len() + line.len() + 1 > self.result_chars",
]
MIRRORED_SOURCES = ("app/agent.rs", "workspace.rs", "sandbox.rs", "util.rs", "error.rs", "context.rs")


def _rust_literal(text: str) -> str:
    return text.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")


def mirror_check() -> dict:
    """The sha256 of Waystone's sources this runner mirrors, and whatever mirrored text or rule
    they no longer contain (an empty list: nothing has drifted that this check can see)."""
    hashes, text = {}, ""
    for rel in MIRRORED_SOURCES:
        try:
            data = (WAYSTONE_SRC / rel).read_bytes()
        except OSError:
            return {"sources": None, "missing": None, "note": f"{WAYSTONE_SRC / rel} cannot be read"}
        hashes[rel] = sha256(data)
        text += data.decode("utf-8", "replace") + "\n"
    joined = re.sub(r"\\\n\s*", "", text)   # Rust's string continuation lines
    missing = []
    for item in MIRRORED_TEXTS:
        for piece in re.split(r"\{[a-z_0-9]*\}", item):
            if piece and _rust_literal(piece) not in joined:
                missing.append(item)
                break
    missing += [code for code in MIRRORED_CODE if code not in joined]
    names = re.findall(r'\btool\(\s*"([a-z_]+)"', text)
    if names != TOOL_NAMES:
        missing.append(f"the tool list: Waystone offers {names}")
    return {"sources": hashes, "missing": missing}


# ---------------------------------------------------------------- the run

def read_key(key_file) -> str:
    """The API key from --key-file or ANTHROPIC_API_KEY. Raises ValueError (never showing it)."""
    if key_file:
        try:
            key = Path(key_file).read_text(encoding="utf-8").strip()
        except (OSError, UnicodeDecodeError) as error:
            raise ValueError(f"the key file cannot be read: {error.__class__.__name__}") from None
        source = "the key file"
    else:
        key, source = os.environ.get("ANTHROPIC_API_KEY", "").strip(), "ANTHROPIC_API_KEY"
    if not key:
        raise ValueError("no key: set ANTHROPIC_API_KEY or pass --key-file")
    if not KEY_PATTERN.fullmatch(key):
        raise ValueError(f"{source} holds characters that cannot be sent in a header")
    return key


def hide_from_sandbox(paths: list) -> list:
    """Add `paths` to what every sandboxed program of this process finds empty (agent_common
    reads hidden_paths() on each run). Returns the list."""
    extra = [Path(p) for p in paths if p]
    original = ac.hidden_paths

    def hidden_paths():
        return original() + extra
    ac.hidden_paths = hidden_paths
    return [str(p) for p in extra]


def summarise(records: list) -> dict:
    def total(key):
        return sum(r.get(key) or 0 for r in records)
    prompt = total("prompt_tokens")
    return {"tasks": len(records), "passed": sum(1 for r in records if r.get("passed") and not r.get("error")),
            "errors": sum(1 for r in records if r.get("error")), "timed_out": sum(1 for r in records if r.get("timed_out")),
            "refused": sum(1 for r in records if r.get("refusal")), "hit_limit": sum(1 for r in records if r.get("hit_limit")),
            "nudges": total("nudges"), "served_by": sorted({str(r["model"]) for r in records if r.get("model")}),
            "seconds": round(total("seconds"), 1), "rounds": total("rounds"), "prompt_tokens": prompt,
            "cached_tokens": total("cached_tokens"), "completion_tokens": total("completion_tokens"),
            "cache_hit_share": round(total("cached_tokens") / prompt, 3) if prompt else None,
            "cost_usd": round(sum(r.get("cost_usd") or 0.0 for r in records), 4)}


def parse_args(argv):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--label", required=True, help="names the results: <label>.jsonl and <label>.meta.json")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="default: %(default)s")
    parser.add_argument("--effort", default=DEFAULT_EFFORT, choices=EFFORTS, help="default: %(default)s")
    parser.add_argument("--mode", default="balanced", choices=tuple(MODES),
                        help="Waystone's mode whose limits apply: calls per task and command timeout (default: %(default)s)")
    parser.add_argument("--max-rounds", type=int, help="model calls per task (default: the mode's, 16 for balanced)")
    parser.add_argument("--window", type=int, default=WINDOW_TOKENS,
                        help="the context window whose tool output cap is mirrored (default: %(default)s)")
    parser.add_argument("--split", choices=("test", "dev", "all"), help="default: test, or all with --tasks")
    parser.add_argument("--tasks", help="comma-separated task ids")
    parser.add_argument("--workdir", default=str(DEFAULT_WORKDIR), help="where the workspaces stay (default: %(default)s)")
    parser.add_argument("--results", help="folder for the results (default: eval/results; WORKDIR/results for dry runs)")
    parser.add_argument("--key-file", help="file holding the API key (default: ANTHROPIC_API_KEY)")
    parser.add_argument("--max-usd", type=float, default=DEFAULT_MAX_USD,
                        help="start no more tasks once this label has cost this much (default: %(default)s)")
    parser.add_argument("--concurrency", type=int, default=1, help="tasks at a time (default: %(default)s)")
    parser.add_argument("--task-timeout", type=float, default=DEFAULT_TASK_TIMEOUT,
                        help="seconds per task, checked between steps (default: %(default)s)")
    parser.add_argument("--no-nudges", action="store_true", help="never send the model back to check its change")
    parser.add_argument("--allow-destructive-edits", action="store_true",
                        help="allow edits Waystone flags as destructive (default: denied, as run_agent.py's user does)")
    dry = parser.add_mutually_exclusive_group()
    dry.add_argument("--dry-run", action="store_true", help="no API: a script applies solution/ (every task must pass)")
    dry.add_argument("--dry-run-noop", action="store_true", help="no API: a script changes nothing (every task must fail)")
    parser.add_argument("--force", action="store_true", help="run tasks again even when already recorded")
    parser.add_argument("--note", default="", help="free text stored in the meta file")
    args = parser.parse_args(argv)
    if not LABEL_PATTERN.fullmatch(args.label):
        parser.error("--label may hold letters, digits, '.', '_' and '-' only")
    if args.max_rounds is not None and not 1 <= args.max_rounds <= 200:
        parser.error("--max-rounds must be between 1 and 200")
    if args.window < 512:
        parser.error("--window must be at least 512 tokens")
    if not 1 <= args.concurrency <= 16:
        parser.error("--concurrency must be between 1 and 16")
    if args.task_timeout <= 0 or args.max_usd <= 0:
        parser.error("--task-timeout and --max-usd must be positive")
    return args


def main(argv=None) -> int:
    args = parse_args(argv)
    label = args.label
    cap = tool_output_cap(args.window)
    settings = Settings(args, cap)
    dry = settings.dry
    try:
        split = args.split or ("all" if args.tasks else "test")
        tasks = ac.load_tasks(split, args.tasks)
    except ValueError as error:
        print(f"[{label}] {error}", file=sys.stderr)
        return 2
    if not tasks:
        print(f"[{label}] no tasks in split {split!r}")
        return 0
    price, prices_source = None, None
    if not dry:
        try:
            prices, prices_source = load_prices()
        except (OSError, SyntaxError, ValueError) as error:
            print(f"[{label}] cannot read the price table of run_reference.py: {error}", file=sys.stderr)
            return 2
        price = prices.get(args.model)
        if price is None:
            print(f"[{label}] no price for {args.model}; add it to PRICES in run_reference.py first", file=sys.stderr)
            return 2
    try:
        ac.check_sandbox()
    except RuntimeError as error:
        print(f"[{label}] {error}", file=sys.stderr)
        return 2

    workdir = Path(args.workdir).resolve()
    results = Path(args.results).resolve() if args.results else (workdir / "results" if dry else RESULTS_DIR)
    results.mkdir(parents=True, exist_ok=True)
    out_path, meta_path = results / f"{label}.jsonl", results / f"{label}.meta.json"
    digests = {t["id"]: task_digest(t) for t in tasks}
    recorded = {r["id"]: r for r in read_records(out_path)}
    identity = settings.identity()
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    if recorded and meta.get("identity") not in (None, identity):
        changed = sorted(k for k in set(identity) | set(meta["identity"]) if identity.get(k) != meta["identity"].get(k))
        print(f"[{label}] these results were made with other settings ({', '.join(changed)} differ). "
              "Choose a new --label.", file=sys.stderr)
        return 2
    todo = []
    for task in tasks:
        old = recorded.get(task["id"])
        if args.force or old is None or old.get("error"):
            todo.append(task)
        elif old.get("task_digest") not in (None, digests[task["id"]]):
            print(f"[{label}] {task['id']}: its files changed since it was recorded; running it again")
            todo.append(task)
    print(f"[{label}] {len(todo)} of {len(tasks)} task(s) to run; tool output cap {cap['result_chars']} characters "
          f"(Waystone's for a {cap['window_tokens']}-token window), {settings.max_rounds} calls per task", flush=True)
    if not todo:
        return 0
    spent_before = float(meta.get("spent_usd") or 0.0)
    if not dry and spent_before >= args.max_usd:
        print(f"[{label}] this label has already cost ${spent_before:.2f} (--max-usd {args.max_usd:g})", file=sys.stderr)
        return 2

    mirror = mirror_check()
    if mirror.get("missing"):
        print(f"[{label}] warning: Waystone's sources no longer contain {len(mirror['missing'])} mirrored text(s) or "
              "rule(s); see mirror.missing in the meta file", file=sys.stderr)
    api_facts = {"sdk": None, "anthropic_version": None, "base_url_host": None}
    if dry:
        def make_model(task):
            return ScriptedModel(task, dry)
    else:
        try:
            key = read_key(args.key_file)
        except ValueError as error:
            print(f"[{label}] {error}", file=sys.stderr)
            return 2
        try:
            import anthropic as sdk
        except ImportError:
            print(f"[{label}] real runs need the Anthropic SDK: pip install anthropic (a virtualenv is fine); "
                  "--dry-run does not", file=sys.stderr)
            return 2
        client = sdk.Anthropic(api_key=key, max_retries=6)   # the SDK retries 429, 5xx and dropped connections
        del key
        api_facts = {"sdk": "anthropic " + sdk.__version__,
                     "anthropic_version": client.default_headers.get("anthropic-version"),
                     "base_url_host": getattr(client.base_url, "host", None)}

        def make_model(task):
            return ApiModel(sdk, client, args.model, args.effort, price)

    # Commands the model runs see neither the answers (eval/ holds the projects' hidden tests and
    # solutions) nor other runs, nor the key file or the Anthropic CLI's sign-in.
    hidden = hide_from_sandbox([HERE, workdir, results, Path(args.key_file).resolve() if args.key_file else None,
                                Path.home() / ".config" / "anthropic"])
    root = workdir / label
    root.mkdir(parents=True, exist_ok=True)
    watched = (str(ac.PROJECTS_DIR), "eval/projects", str(workdir))
    session = {"started": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "ran": [], "errors": 0,
               "spent_usd": 0.0}
    meta.update({
        "label": label, "runner": "run_agent_reference.py",
        "assistant": (f"scripted dry run ({dry}): {'applies solution/' if dry == 'solution' else 'changes nothing'}"
                      if dry else f"{args.model} (effort {args.effort}) through Anthropic's Messages API, with "
                                  "Waystone's tools, guidance and limits"),
        "provider": None if dry else "Anthropic Messages API", "model": None if dry else args.model,
        "effort": None if dry else args.effort, "mode": args.mode, "max_rounds": settings.max_rounds,
        "command_timeout_s": settings.command_timeout, "tool_output_cap": cap,
        "system_lead": SYSTEM_LEAD, "guidance_sha256": identity["guidance_sha256"],
        "guidance_template": guidance(WORKSPACE_NAME, "{listing}"), "tools": TOOL_NAMES,
        "tools_sha256": identity["tools_sha256"], "nudges": settings.nudges, "max_nudges": MAX_NUDGES,
        "policy": {"approvals": APPROVAL_POLICY, "allowed_commands": ALLOWED_COMMANDS,
                   "destructive_edits": identity["destructive_edits"], "destructive_commands": "denied"},
        "request": None if dry else {
            "max_tokens": MAX_TOKENS, "thinking": "left out: adaptive and always on for claude-opus-5-5",
            "output_config": {"effort": args.effort}, "tool_choice": "left unset (auto)", "streaming": True,
            "prompt_caching": "cache_control on the system prompt, and automatic (top-level cache_control) for "
                              "the conversation; 5-minute lifetime",
            "eager_input_streaming": False, "refusal_fallbacks": False,
            "history": "append-only; replies passed back as response.content, thinking blocks included"},
        **api_facts,
        "prices_usd_per_mtok": price, "prices_source": prices_source,
        "identity": identity, "split": split, "task_ids": [t["id"] for t in tasks], "task_digests": digests,
        "tasks_digest": tasks_digest(digests), "task_timeout_s": args.task_timeout, "max_usd": args.max_usd,
        "concurrency": args.concurrency, "workdir": str(root), "workspace_name": WORKSPACE_NAME,
        "sent": None if dry else (
            "the task prompt; the system prompt (one sentence, then Waystone's guidance naming the workspace "
            "\"project\" and listing its top two levels); the seven tool definitions; the model's own replies; and "
            "the tool results: text from the sandboxed copy of the project (listings, file contents, search hits, "
            "git diffs, the output of the commands the model runs); and the SDK's standard headers (the key, the "
            "API version, the SDK's version, the operating system, CPU architecture and Python version)"),
        "sandbox_hidden": hidden, "mirror": mirror,
        "differences": [
            "the model thinks before it answers (adaptive thinking cannot be turned off; --effort sets how much)",
            f"max_tokens {MAX_TOKENS} per call (thinking plus reply); Waystone allows 1536 (768 for the closing report)",
            "the transcript is never shortened; Waystone shortens old tool output to fit its window",
            "no sampling settings (the API's defaults)",
            "tool calls arrive parsed, so the invalid-JSON reply cannot occur",
            "the closing report keeps the tools declared; its message asks for none and a call made anyway is not run",
            "the system prompt is one sentence plus guidance(); Waystone's also names its model, the date and device",
            "ignore files above the workspace folder are not read",
            "command output keeps the first and last 128 KiB of each stream; Waystone keeps the first 256 KiB",
            "changed-line counts are exact (longest common subsequence)",
            "a refusal ends the task as a failure; no fallback model answers"],
        "note": args.note or meta.get("note", ""), "python": platform.python_version(),
    })
    meta.setdefault("started", session["started"])
    meta.setdefault("sessions", []).append(session)
    write_json(meta_path, meta)

    lock = threading.Lock()
    stop = threading.Event()
    state = {"spent": spent_before, "errors": 0}

    def run_one(number: int, task: dict):
        with lock:
            if stop.is_set():
                return None
            if not dry and state["spent"] >= args.max_usd:
                stop.set()
                print(f"[{label}] spend reached ${state['spent']:.2f} (--max-usd {args.max_usd:g}); starting no more "
                      "tasks", flush=True)
                return None
        try:
            record, abort = run_task(task, digests[task["id"]], settings, make_model, root, price, watched)
        except Exception as error:  # a fault in this runner: recorded as an error, and the run stops
            traceback.print_exc()
            record, abort = new_record(task, digests[task["id"]], settings), True
            record["error"] = f"runner failure: {error!r}"[:400]
        with lock:
            save_record(out_path, record)
            session["ran"].append(task["id"])
            state["spent"] += record["cost_usd"] or 0.0
            state["errors"] += bool(record["error"])
            session.update(errors=state["errors"], spent_usd=round(state["spent"] - spent_before, 6))
            meta["spent_usd"] = round(state["spent"], 6)
            meta["totals"] = summarise(read_records(out_path))
            write_json(meta_path, meta)
            approvals = record["approvals"]
            verdict = "ERROR" if record["error"] else "PASS" if record["passed"] else "fail"
            print(f"[{label}] {number}/{len(todo)} {task['id']:<28} {verdict:<5} {record['seconds'] or 0:7.1f}s "
                  f"{record['rounds'] if record['rounds'] is not None else '-'} rounds {len(record['steps'])} steps "
                  f"approvals {approvals['allowed']}/{approvals['denied']} {record['model'] or '-'} "
                  f"${record['cost_usd'] or 0:.4f}" + (" REFUSED" if record["refusal"] else "")
                  + (" TIMED OUT" if record["timed_out"] else "")
                  + (" LOOKED OUTSIDE" if record["outside_refs"] else "")
                  + (f"  {record['error'][:160]}" if record["error"] else ""), flush=True)
            if abort and not stop.is_set():
                stop.set()
                print(f"[{label}] stopping the run: {record['error']}", file=sys.stderr, flush=True)
        return record

    code = 0
    try:
        if args.concurrency == 1:
            for number, task in enumerate(todo, 1):
                run_one(number, task)
                if stop.is_set():
                    break
        else:
            with cf.ThreadPoolExecutor(max_workers=args.concurrency) as pool:
                futures = [pool.submit(run_one, number, task) for number, task in enumerate(todo, 1)]
                try:
                    for future in futures:
                        future.result()
                except KeyboardInterrupt:
                    stop.set()
                    for future in futures:
                        future.cancel()
                    raise
    except KeyboardInterrupt:
        print(f"[{label}] interrupted; run the same command again to resume", file=sys.stderr)
        code = 130
    finally:
        with lock:
            session.update(finished=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), errors=state["errors"])
            meta.update(finished=session["finished"], totals=summarise(read_records(out_path)),
                        spent_usd=round(state["spent"], 6))
            write_json(meta_path, meta)
    totals = meta["totals"]
    print(f"[{label}] {totals['passed']}/{totals['tasks']} passed, {totals['errors']} error(s), {totals['refused']} "
          f"refused, {totals['timed_out']} timed out; answered by {', '.join(totals['served_by']) or '-'}; "
          f"${totals['cost_usd']:.2f} recorded (${meta['spent_usd']:.2f} spent on this label in all)", flush=True)
    if dry and code == 0:
        ran = {r["id"]: r for r in read_records(out_path) if r["id"] in set(session["ran"])}
        wrong = sorted(i for i, r in ran.items() if r.get("error") or bool(r.get("passed")) != (dry == "solution"))
        expected = "pass" if dry == "solution" else "fail"
        if wrong:
            print(f"[{label}] dry run: {len(wrong)} of {len(ran)} task(s) did not {expected} as they must: "
                  + ", ".join(wrong), flush=True)
            return 1
        print(f"[{label}] dry run: all {len(ran)} task(s) {expected}ed as they must", flush=True)
    return code or (1 if state["errors"] else 0)


if __name__ == "__main__":
    sys.exit(main())
