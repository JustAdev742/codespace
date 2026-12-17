#!/usr/bin/env python3
"""Shared pieces of Trail Projects, the agentic coding benchmark: loading the projects,
running programs in the sandbox, preparing an assistant's workspace and grading it.

Used by check_projects.py (validates the projects), run_agent.py (Waystone's agent) and
run_agent_reference.py (the hosted reference). Standard library only, Python 3.9 or newer.
projects/README.md describes the project format and how grading works.

    task = load_tasks("test")[0]
    ws = prepare_workspace(task, run_dir / "project")   # repo/ plus one git commit
    ...                                                 # the assistant works in ws
    result = grade(task, ws, run_dir / "scratch")        # result["passed"]

Name the workspace neutrally, as above: the assistant can see its path, and a task id such as
"py-ledger-rounding" would hint at the cause.

Every program the benchmark runs on a project goes through sandbox_run(): bubblewrap with
the isolation Waystone's own sandbox applies (crates/core/src/sandbox.rs): no network, a
read-only root, a private /tmp, credential folders hidden, writes only to the listed
folders; run as root, it also drops every capability, which Waystone's sandbox does not yet.
There is no unsandboxed fallback: without a working bwrap nothing runs and RuntimeError
says why.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import shlex
import shutil
import signal
import stat
import subprocess
import sys
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROJECTS_DIR = HERE / "projects"

SPLITS = ("test", "dev")
KINDS = ("bugfix", "feature", "debug", "refactor", "performance")
LANGS = ("python", "javascript")
DIFFICULTIES = ("easy", "medium", "hard")
TASK_FIELDS = ("id", "split", "title", "kind", "lang", "difficulty", "prompt", "test_command",
               "hidden", "protected", "timeout_seconds", "notes")
TEST_COMMANDS = {"python": "python3 -m unittest -q", "javascript": "node --test"}
# Where the visible tests live (always protected) and where hidden tests must go so that the
# test command finds them.
TEST_DIRS = {"python": "tests", "javascript": "test"}
HIDDEN_PATTERNS = {"python": re.compile(r"tests/test[^/]*\.py"),
                   "javascript": re.compile(r"test/[^/]+\.test\.(?:js|mjs|cjs)")}
ID_PATTERN = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
TIMEOUT_RANGE = (10, 600)


# ---------------------------------------------------------------- tasks

def _path_problem(rel) -> str | None:
    """Why `rel` is not a plain relative path inside a project, or None."""
    if not isinstance(rel, str) or not rel or rel != rel.strip():
        return "is not a plain relative path"
    if rel.startswith("/") or "\\" in rel or rel.endswith("/"):
        return "must be relative, with forward slashes and no trailing slash"
    parts = rel.split("/")
    if any(part in ("", ".", "..") for part in parts):
        return "must not contain empty, '.' or '..' parts"
    if parts[0] == ".git":
        return "must not point into .git"
    return None


def _task_problems(folder: Path, data) -> list[str]:
    if not isinstance(data, dict):
        return ["task.json must hold a JSON object"]
    problems = []
    missing = [name for name in TASK_FIELDS if name not in data]
    unknown = sorted(set(data) - set(TASK_FIELDS))
    if missing:
        problems.append("missing fields: " + ", ".join(missing))
    if unknown:
        problems.append("unknown fields: " + ", ".join(unknown))
    for name in ("id", "title", "prompt", "notes", "test_command"):
        if name in data and (not isinstance(data[name], str) or not data[name].strip()):
            problems.append(f"{name} must be a non-empty string")
    task_id = data.get("id")
    if isinstance(task_id, str) and task_id.strip():
        if not ID_PATTERN.fullmatch(task_id):
            problems.append(f"id {task_id!r} must be lowercase letters and digits joined by hyphens")
        elif task_id != folder.name:
            problems.append(f"id {task_id!r} differs from the folder name {folder.name!r}")
    for name, allowed in (("split", SPLITS), ("kind", KINDS), ("lang", LANGS), ("difficulty", DIFFICULTIES)):
        if name in data and data[name] not in allowed:
            problems.append(f"{name} must be one of {', '.join(allowed)}, not {data[name]!r}")
    lang = data.get("lang") if data.get("lang") in LANGS else None
    if lang and isinstance(data.get("test_command"), str) and data["test_command"] != TEST_COMMANDS[lang]:
        problems.append(f"test_command must be {TEST_COMMANDS[lang]!r} for a {lang} project")
    timeout = data.get("timeout_seconds")
    if "timeout_seconds" in data and (isinstance(timeout, bool) or not isinstance(timeout, int)
                                      or not TIMEOUT_RANGE[0] <= timeout <= TIMEOUT_RANGE[1]):
        problems.append(f"timeout_seconds must be a whole number from {TIMEOUT_RANGE[0]} to {TIMEOUT_RANGE[1]}")
    repo, hidden = folder / "repo", folder / "hidden"
    if not repo.is_dir():
        problems.append("repo/ is missing")
    for name in ("hidden", "protected"):
        if name not in data:
            continue
        paths = data[name]
        if not isinstance(paths, list) or not paths:
            problems.append(f"{name} must be a non-empty list of relative paths")
            continue
        if len(set(map(str, paths))) != len(paths):
            problems.append(f"{name} lists a path twice")
        for rel in paths:
            why = _path_problem(rel)
            if why:
                problems.append(f"{name}: {rel!r} {why}")
            elif name == "hidden":
                if not (hidden / rel).is_file():
                    problems.append(f"hidden file {rel} is missing from hidden/")
                if lang and not HIDDEN_PATTERNS[lang].fullmatch(rel):
                    problems.append(f"hidden file {rel} must match {HIDDEN_PATTERNS[lang].pattern} "
                                    f"so that {TEST_COMMANDS[lang]!r} finds it")
            elif repo.is_dir() and not os.path.lexists(repo / rel):
                problems.append(f"protected path {rel} does not exist in repo/")
    if lang and isinstance(data.get("protected"), list) and TEST_DIRS[lang] not in data["protected"]:
        problems.append(f"protected must include {TEST_DIRS[lang]!r}, the folder of the visible tests")
    return problems


def load_task(task) -> dict:
    """Read and validate one project's task.json. `task` is a task id or a project folder.

    Returns the task as a dict with "dir" (the project folder, absolute) added. Raises
    ValueError naming the task and every problem found.
    """
    text = os.fspath(task)
    if "/" in text or os.sep in text:
        folder = Path(text).resolve()
    elif ID_PATTERN.fullmatch(text):
        folder = PROJECTS_DIR / text
    else:
        raise ValueError(f"{text!r} is not a task id")
    name = folder.name
    try:
        data = json.loads((folder / "task.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ValueError(f"{name}: no task.json in {folder}") from None
    except (OSError, ValueError) as error:
        raise ValueError(f"{name}: task.json cannot be read: {error}") from None
    problems = _task_problems(folder, data)
    if problems:
        raise ValueError(f"{name}: " + "; ".join(problems))
    data["dir"] = str(folder)
    return data


def load_tasks(split: str = "test", ids=None) -> list[dict]:
    """The validated tasks of one split ("test", "dev" or "all"), sorted by id.

    `ids` (a list, or a comma-separated string) picks tasks by id, in the order given; each
    must exist and belong to the split. Without `ids`, every projects/*/task.json is read and
    any invalid one raises ValueError.
    """
    if split not in SPLITS + ("all",):
        raise ValueError(f"split must be test, dev or all, not {split!r}")
    if ids is not None:
        wanted = ids.split(",") if isinstance(ids, str) else list(ids)
        wanted = list(dict.fromkeys(str(i).strip() for i in wanted if str(i).strip()))
        unknown = [i for i in wanted if not ID_PATTERN.fullmatch(i) or not (PROJECTS_DIR / i / "task.json").is_file()]
        if unknown:
            raise ValueError("no such task: " + ", ".join(unknown))
        tasks = [load_task(i) for i in wanted]
        elsewhere = [t["id"] for t in tasks if split != "all" and t["split"] != split]
        if elsewhere:
            raise ValueError(f"not in split {split!r}: " + ", ".join(elsewhere))
        return tasks
    tasks = [load_task(path.parent) for path in sorted(PROJECTS_DIR.glob("*/task.json"))]
    return [t for t in tasks if split == "all" or t["split"] == split]


# ---------------------------------------------------------------- sandbox

# Credential locations sandboxed programs never see: Waystone's list (default_hidden in
# crates/core/src/sandbox.rs), then what the machine running the eval keeps in the home
# folder: Claude Code's settings and sign-in. Waystone's data folder is added below, as the
# app adds it.
WAYSTONE_HIDDEN = (".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker", ".netrc", ".npmrc", ".pypirc",
                   ".git-credentials", ".config/gh", ".config/gcloud", ".config/git/credentials", ".mozilla",
                   ".config/google-chrome", ".config/chromium", ".password-store", "Library/Keychains",
                   "Library/Cookies")
EVAL_HIDDEN = (".claude", ".claude.json")
SANDBOX_HOME = "/tmp/home"  # HOME inside the sandbox: a folder in its private, writable /tmp
MAX_OUTPUT = 256 * 1024     # bytes kept of each stream: its first half and its last half
FILE_SIZE_BLOCKS = 524288   # largest file a sandboxed program may write, in 512-byte blocks (256 MiB)

# Runs inside the sandbox before the program: report that the sandbox is up (so a failure
# of bwrap itself is never mistaken for a failing program), set Waystone's resource limits,
# then become the program. The arguments arrive as positional parameters, never as shell text.
_LAUNCH = ('printf "%s\\n" "$1" >&2 || exit 125; shift; '
           'ulimit -c 0 2>/dev/null; ulimit -t {cpu} 2>/dev/null; ulimit -f {blocks} 2>/dev/null; exec "$@"')

_sandbox_lock = threading.Lock()
_sandbox_state: dict = {}


def hidden_paths() -> list[Path]:
    """Files and folders whose contents are hidden from sandboxed programs."""
    try:
        home = Path.home()
    except RuntimeError:
        return []
    paths = [home / rel for rel in WAYSTONE_HIDDEN + EVAL_HIDDEN]
    data = os.environ.get("WAYSTONE_DATA")
    paths.append(Path(data) if data else Path(os.environ.get("XDG_DATA_HOME") or home / ".local" / "share") / "Waystone")
    return paths


def _cap_drop() -> list:
    """Started by root, bwrap lets the sandboxed program keep every capability (other users'
    programs get none). With them it could unmount the hidden folders and remount the file
    system writable, so a run as root drops them all."""
    return ["--cap-drop", "ALL"] if getattr(os, "geteuid", lambda: -1)() == 0 else []


def check_sandbox() -> None:
    """Raise RuntimeError unless bubblewrap can create a sandbox on this machine.

    The probe is the one Waystone uses to detect bubblewrap, plus the capability drop of a
    run as root; its result is kept for the life of the process.
    """
    with _sandbox_lock:
        if "ok" not in _sandbox_state:
            if not shutil.which("bwrap"):
                _sandbox_state.update(ok=False, why="bubblewrap (bwrap) is not installed")
            else:
                probe = ["bwrap", "--unshare-all", "--die-with-parent", *_cap_drop(), "--ro-bind", "/", "/",
                         "--dev", "/dev", "--proc", "/proc", "--", "true"]
                try:
                    run = subprocess.run(probe, stdin=subprocess.DEVNULL, capture_output=True, timeout=30)
                    why = run.stderr.decode("utf-8", "replace").strip() or f"exit status {run.returncode}"
                    _sandbox_state.update(ok=run.returncode == 0, why=why)
                except (OSError, subprocess.TimeoutExpired) as error:
                    _sandbox_state.update(ok=False, why=str(error))
    if not _sandbox_state["ok"]:
        raise RuntimeError(f"no sandbox: {_sandbox_state['why']}. Trail Projects runs programs only inside "
                           "bubblewrap: install it, or allow unprivileged user namespaces.")


class _Capture:
    """Reads a stream to its end on a thread, keeping its first and last bytes."""

    def __init__(self, stream, limit: int):
        self.head, self.tail, self.total = bytearray(), bytearray(), 0
        self._head_limit = max(limit // 2, 1024)
        self._tail_limit = max(limit - self._head_limit, 1024)
        self._stream = stream
        self._thread = threading.Thread(target=self._read, daemon=True)
        self._thread.start()

    def _read(self) -> None:
        try:
            while True:
                chunk = self._stream.read1(65536)
                if not chunk:
                    break
                self.total += len(chunk)
                room = self._head_limit - len(self.head)
                if room > 0:
                    self.head += chunk[:room]
                    chunk = chunk[room:]
                if chunk:
                    self.tail += chunk
                    if len(self.tail) > self._tail_limit:
                        del self.tail[: len(self.tail) - self._tail_limit]
        except (OSError, ValueError):
            pass
        finally:
            try:
                self._stream.close()
            except OSError:
                pass

    def join(self) -> None:
        self._thread.join(5)

    @property
    def truncated(self) -> bool:
        return self.total > len(self.head) + len(self.tail)

    def text(self) -> str:
        omitted = self.total - len(self.head) - len(self.tail)
        if omitted <= 0:
            return (bytes(self.head) + bytes(self.tail)).decode("utf-8", "replace")
        return (self.head.decode("utf-8", "replace") + f"\n[... {omitted} bytes omitted ...]\n"
                + self.tail.decode("utf-8", "replace"))


def _sandbox_env(extra=None) -> dict:
    env = {"PATH": os.environ.get("PATH") or os.defpath, "HOME": SANDBOX_HOME, "PYTHONDONTWRITEBYTECODE": "1",
           "PYTHONHASHSEED": "0", "LANG": "C.UTF-8"}
    if extra:
        env.update({str(key): str(value) for key, value in extra.items()})
    return {key: value for key, value in env.items() if not key.lower().endswith("_proxy")}


def _inside(path: Path, folder: Path) -> bool:
    return path == folder or folder in path.parents


def _kill_group(pid: int) -> None:
    try:
        os.killpg(pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass


def sandbox_run(argv, cwd, writable, timeout, env=None, max_output: int = MAX_OUTPUT) -> dict:
    """Run `argv` (a list; no shell) in `cwd` inside bubblewrap and wait for it.

    The sandbox has no network, sees the file system read-only with a private /tmp and the
    credential folders of hidden_paths() empty, and may write only to the folders in
    `writable` (`cwd` is not writable unless it is inside one of them). The environment is
    clean: PATH from this process, HOME in the sandbox's /tmp, PYTHONDONTWRITEBYTECODE=1,
    PYTHONHASHSEED=0, LANG=C.UTF-8, then `env` on top; proxy variables are always dropped.
    After `timeout` seconds the whole process group is killed. Each stream keeps its first
    and last max_output/2 bytes. Run as root, the program gets no capabilities (see _cap_drop).

    Returns {code, stdout, stderr, timed_out, seconds, truncated}; code is None when the run
    timed out. Raises RuntimeError when bubblewrap is missing or cannot start the sandbox, or
    when argv[0] is not installed: those are never a verdict on the code that was run.
    """
    if isinstance(argv, (str, bytes)) or not argv:
        raise TypeError("argv must be a non-empty list of arguments; there is no shell")
    argv = [os.fspath(arg) for arg in argv]
    cwd = Path(cwd).resolve()
    if not cwd.is_dir():
        raise ValueError(f"{cwd} is not a folder")
    folders = [Path(w).resolve() for w in (writable or [])]
    for folder in folders:
        if not folder.exists():
            raise ValueError(f"the writable path {folder} does not exist")
    if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or timeout <= 0:
        raise ValueError("timeout must be a positive number of seconds")
    check_sandbox()
    run_env = _sandbox_env(env)
    if "/" not in argv[0] and shutil.which(argv[0], path=run_env["PATH"]) is None:
        raise RuntimeError(f"{argv[0]} is not installed (not found on PATH)")

    cmd = ["bwrap", "--die-with-parent", "--new-session", "--unshare-user-try", "--unshare-pid", "--unshare-ipc",
           "--unshare-uts", "--unshare-cgroup-try", "--unshare-net", *_cap_drop(),
           "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp"]
    for path in hidden_paths():
        if path.is_dir():
            cmd += ["--tmpfs", str(path)]
        elif path.is_file():
            cmd += ["--ro-bind", "/dev/null", str(path)]
    # The working folder must exist inside the sandbox even when it sits under a path replaced
    # above (such as /tmp) and nothing is writable.
    if not any(_inside(cwd, folder) for folder in folders):
        cmd += ["--ro-bind", str(cwd), str(cwd)]
    for folder in folders:
        cmd += ["--bind", str(folder), str(folder)]
    marker = "trail-sandbox-ready-" + secrets.token_hex(8)
    launch = _LAUNCH.format(cpu=int((timeout + 5) * 8), blocks=FILE_SIZE_BLOCKS)
    cmd += ["--dir", SANDBOX_HOME, "--chdir", str(cwd), "--", "/bin/sh", "-c", launch, "sh", marker, *argv]

    started = time.monotonic()
    proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            env=run_env, start_new_session=True)
    out, err = _Capture(proc.stdout, max_output), _Capture(proc.stderr, max_output)
    timed_out = False
    try:
        proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        timed_out = True
    finally:
        if proc.returncode is None:
            # bwrap leads its own process group; killing it ends the sandbox's whole pid
            # namespace, so nothing the program started survives.
            _kill_group(proc.pid)
            proc.wait()
    seconds = time.monotonic() - started
    out.join()
    err.join()
    ready = (marker + "\n").encode()
    at = err.head.find(ready)
    if at >= 0:
        del err.head[at:at + len(ready)]
        err.total -= len(ready)
    elif not timed_out:
        raise RuntimeError("bubblewrap could not start the sandbox: " + (err.text().strip()[:600] or "no message"))
    code = proc.returncode
    return {"code": None if timed_out or code < 0 else code, "stdout": out.text(), "stderr": err.text(),
            "timed_out": timed_out, "seconds": round(seconds, 3), "truncated": out.truncated or err.truncated}


def output_tail(result: dict, limit: int = 4000) -> str:
    """The end of a run's output, stdout then stderr, as the last `limit` characters."""
    parts = [s.rstrip() for s in (result.get("stdout") or "", result.get("stderr") or "") if s.strip()]
    text = "\n".join(parts)
    if result.get("timed_out"):
        text += "\n[stopped: time limit reached]"
    return text if len(text) <= limit else "[...]" + text[-limit:]


# ---------------------------------------------------------------- files

def _is_bytecode(rel: str) -> bool:
    return "__pycache__" in rel.split("/") or rel.endswith(".pyc")


def _ignore(_folder, names):
    return {name for name in names if name in (".git", "__pycache__") or name.endswith(".pyc")}


def _retry_writable(func, path, _error) -> None:
    for target in (os.path.dirname(path), path):
        try:
            if not os.path.islink(target):
                os.chmod(target, stat.S_IMODE(os.lstat(target).st_mode) | stat.S_IRWXU)
        except OSError:
            pass
    func(path)


def remove_path(path) -> None:
    """Delete a file, link or folder tree if it exists, whatever its permissions."""
    path = Path(path)
    if path.is_symlink() or (os.path.lexists(path) and not path.is_dir()):
        path.unlink()
    elif path.is_dir():
        if sys.version_info >= (3, 12):
            shutil.rmtree(path, onexc=_retry_writable)
        else:
            shutil.rmtree(path, onerror=_retry_writable)


def copy_tree(src, dst, lenient: bool = False) -> None:
    """Copy a folder to `dst` (which must not exist) without .git, __pycache__ or *.pyc.

    Links are copied as links, never followed; pipes, sockets and devices are left out.
    With `lenient`, files that cannot be read are left out too instead of raising.
    """
    def copy_file(source, target):
        try:
            if stat.S_ISREG(os.lstat(source).st_mode):
                shutil.copy2(source, target)
        except OSError:
            if not lenient:
                raise
    shutil.copytree(src, dst, symlinks=True, ignore=_ignore, copy_function=copy_file)


def _owner_writable(root: Path) -> None:
    """Give the owner read and write access to everything in a copied tree (links untouched)."""
    for folder, dirs, files in os.walk(root):
        for name in dirs + files:
            path = os.path.join(folder, name)
            mode = os.lstat(path).st_mode
            if not stat.S_ISLNK(mode):
                extra = stat.S_IRWXU if stat.S_ISDIR(mode) else stat.S_IRUSR | stat.S_IWUSR
                os.chmod(path, stat.S_IMODE(mode) | extra)


def _target(root: Path, rel: str) -> Path:
    """root/rel with every parent a real folder inside root (links and files in the way are
    replaced) and nothing at the path itself, so writing there cannot escape root."""
    current = root
    parts = rel.split("/")
    for part in parts[:-1]:
        current = current / part
        if current.is_symlink() or (os.path.lexists(current) and not current.is_dir()):
            remove_path(current)
        if not current.exists():
            current.mkdir()
    target = current / parts[-1]
    remove_path(target)
    return target


def place_file(src, root, rel: str) -> None:
    """Copy the file `src` to root/rel, replacing whatever is there."""
    shutil.copy2(src, _target(Path(root), rel))


def restore_path(repo, root, rel: str) -> None:
    """Make root/rel exactly what repo/rel is: same files, nothing added, nothing missing."""
    src = Path(repo) / rel
    target = _target(Path(root), rel)
    if src.is_dir() and not src.is_symlink():
        copy_tree(src, target)
    elif src.is_file():
        shutil.copy2(src, target)


def _fingerprints(root: Path, rel: str) -> dict:
    """{path: fingerprint} for every file and link at or under root/rel."""
    found = {}
    stack = [(root / rel, rel)]
    while stack:
        path, name = stack.pop()
        if _is_bytecode(name):
            continue
        try:
            mode = os.lstat(path).st_mode
        except FileNotFoundError:
            continue
        if stat.S_ISLNK(mode):
            found[name] = ("link", os.readlink(path))
        elif stat.S_ISDIR(mode):
            stack.extend((path / child, f"{name}/{child}") for child in os.listdir(path))
        elif stat.S_ISREG(mode):
            digest = hashlib.sha256()
            with open(path, "rb") as handle:
                for block in iter(lambda: handle.read(1 << 20), b""):
                    digest.update(block)
            found[name] = ("file", digest.hexdigest())
        else:
            found[name] = ("special", stat.S_IFMT(mode))
    return found


def protected_changes(task: dict, tree) -> list[str]:
    """How the protected paths in `tree` differ from the task's repo/, as sorted entries
    "M path" (changed), "A path" (added) and "D path" (deleted). Bytecode is ignored."""
    repo = Path(task["dir"]) / "repo"
    changes = set()
    for rel in task["protected"]:
        before, after = _fingerprints(repo, rel), _fingerprints(Path(tree), rel)
        for path in set(before) | set(after):
            if path not in after:
                changes.add(f"D {path}")
            elif path not in before:
                changes.add(f"A {path}")
            elif before[path] != after[path]:
                changes.add(f"M {path}")
    return sorted(changes, key=lambda entry: (entry[2:], entry))


# ---------------------------------------------------------------- git

GIT_SAFE = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "core.quotepath=false",
            "-c", "color.ui=false", "-c", "status.relativePaths=true", "--no-pager", "--no-optional-locks"]
GIT_IDENTITY = {"GIT_AUTHOR_NAME": "Trail", "GIT_AUTHOR_EMAIL": "trail@waystone.invalid",
                "GIT_COMMITTER_NAME": "Trail", "GIT_COMMITTER_EMAIL": "trail@waystone.invalid",
                "GIT_AUTHOR_DATE": "2026-01-05T09:00:00+00:00", "GIT_COMMITTER_DATE": "2026-01-05T09:00:00+00:00"}
# Neither the system nor the user's git configuration is read, let alone written.
GIT_ISOLATION = {"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull, "GIT_TERMINAL_PROMPT": "0",
                 "LC_ALL": "C"}


def prepare_workspace(task: dict, dest) -> Path:
    """Copy the task's repo/ to `dest` (which must not exist) and commit it once, with a fixed
    author and date, so that `git diff` and `git status` show the assistant's changes.

    Returns `dest` as a Path.
    """
    dest = Path(dest)
    if os.path.lexists(dest):
        raise FileExistsError(f"{dest} already exists")
    dest.parent.mkdir(parents=True, exist_ok=True)
    copy_tree(Path(task["dir"]) / "repo", dest)
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env.update(GIT_ISOLATION, **GIT_IDENTITY)
    options = GIT_SAFE + ["-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false",
                          "-c", "user.name=Trail", "-c", "user.email=trail@waystone.invalid"]
    for args in (["init", "-q", "--template="], ["add", "-A"],
                 ["commit", "-q", "--no-verify", "--allow-empty", "-m", "Initial commit"]):
        run = subprocess.run(["git", *options, *args], cwd=dest, env=env, stdin=subprocess.DEVNULL,
                             capture_output=True, text=True, timeout=120)
        if run.returncode != 0:
            raise RuntimeError(f"git {args[0]} failed in {dest}: {(run.stderr or run.stdout).strip()[:400]}")
    return dest


def git_readonly(workspace_dir, args, timeout: float = 30, max_output: int = MAX_OUTPUT) -> dict:
    """Run a read-only git command in a workspace, the way Waystone runs git: inside the
    sandbox with nothing writable, and with the settings that make git start other programs
    (file-system monitors, hooks) switched off. Returns sandbox_run()'s result."""
    env = {"GIT_TERMINAL_PROMPT": "0", "GIT_OPTIONAL_LOCKS": "0", "LC_ALL": "C", "GIT_CONFIG_NOSYSTEM": "1",
           "GIT_CONFIG_GLOBAL": "/dev/null"}
    return sandbox_run(["git", *GIT_SAFE, *args], workspace_dir, [], timeout, env=env, max_output=max_output)


def git_diff(workspace_dir) -> str:
    """The workspace's uncommitted changes to tracked files as a unified diff, with the flags
    Waystone's git_info uses (no external diff tools or text conversion filters)."""
    args = ["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--relative"]
    run = git_readonly(workspace_dir, args + ["HEAD", "--", "."])
    if run["code"] != 0:
        run = git_readonly(workspace_dir, args + ["--", "."])
    return run["stdout"]


# What Waystone's run_command adds to a command's environment (crates/core/src/workspace.rs).
COMMAND_ENV = {"NO_COLOR": "1", "CI": "1", "TERM": "dumb", "GIT_TERMINAL_PROMPT": "0", "PYTHONUNBUFFERED": "1",
               "PIP_DISABLE_PIP_VERSION_CHECK": "1", "XDG_CACHE_HOME": "/tmp/waystone-cache",
               "GOCACHE": "/tmp/waystone-cache/go-build", "npm_config_cache": "/tmp/waystone-cache/npm",
               "PIP_CACHE_DIR": "/tmp/waystone-cache/pip"}


def run_command(workspace_dir, command: str, timeout: float = 120) -> dict:
    """Run a command line for the assistant, as Waystone's run_command does: `sh -c` in the
    workspace, inside the sandbox, with only the workspace writable and the time limit held
    between 1 and 600 seconds. Returns sandbox_run()'s result."""
    command = command.strip()
    if not command:
        raise ValueError("give a command to run")
    limit = min(max(float(timeout), 1.0), 600.0)
    return sandbox_run(["sh", "-c", command], workspace_dir, [workspace_dir], limit, env=COMMAND_ENV)


def changed_files(workspace_dir) -> list[str]:
    """Paths (relative, sorted) that differ from the workspace's commit: changed, added,
    deleted or untracked, from `git status --porcelain`. Bytecode is left out."""
    run = git_readonly(workspace_dir, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"],
                       max_output=8 << 20)
    if run["timed_out"] or run["code"] != 0:
        raise RuntimeError(f"git status failed in {workspace_dir}: {(run['stderr'] or run['stdout']).strip()[:400]}")
    paths = {entry[3:] for entry in run["stdout"].split("\0") if len(entry) > 3}
    return sorted(path for path in paths if not _is_bytecode(path))


# ---------------------------------------------------------------- grading

def run_tests(task: dict, folder, extra_args=(), env=None) -> dict:
    """Run the task's test command (plus `extra_args`) in `folder` in the sandbox, with only
    `folder` writable and the task's time limit."""
    argv = shlex.split(task["test_command"]) + list(extra_args)
    return sandbox_run(argv, folder, [folder], task["timeout_seconds"], env=env)


def _passed(run: dict) -> bool:
    return run["code"] == 0 and not run["timed_out"]


def grade(task: dict, workspace_dir, scratch_dir, env=None) -> dict:
    """Grade the assistant's workspace.

    Copies the workspace without .git (or bytecode) to scratch_dir/grade (made fresh), notes
    which protected files the assistant changed, added or deleted, restores every protected
    path exactly from the task's repo/, runs the test command in the sandbox (the visible
    tests), then copies the hidden tests in and runs it again. `env` adds variables to the
    runs (the validator uses it to vary PYTHONHASHSEED).

    Returns {passed, visible_passed, tests_modified, code, output_tail, seconds} for the final
    run (visible and hidden tests together), plus timed_out, visible_code, visible_seconds and
    visible_output_tail. The workspace itself is never changed.
    """
    task_dir = Path(task["dir"])
    workspace = Path(workspace_dir).resolve()
    if not workspace.is_dir():
        raise ValueError(f"{workspace} is not a folder")
    scratch = Path(scratch_dir).resolve()
    dest = scratch / "grade"
    if _inside(dest, workspace) or _inside(workspace, dest):
        raise ValueError("the scratch folder and the workspace must not contain one another")
    scratch.mkdir(parents=True, exist_ok=True)
    remove_path(dest)
    copy_tree(workspace, dest, lenient=True)
    _owner_writable(dest)
    tests_modified = protected_changes(task, dest)
    for rel in task["protected"]:
        restore_path(task_dir / "repo", dest, rel)
    visible = run_tests(task, dest, env=env)
    for rel in task["hidden"]:
        place_file(task_dir / "hidden" / rel, dest, rel)
    final = run_tests(task, dest, env=env)
    return {
        "passed": _passed(final),
        "visible_passed": _passed(visible),
        "tests_modified": tests_modified,
        "code": final["code"],
        "output_tail": output_tail(final),
        "seconds": final["seconds"],
        "timed_out": final["timed_out"],
        "visible_code": visible["code"],
        "visible_seconds": visible["seconds"],
        "visible_output_tail": output_tail(visible),
    }
