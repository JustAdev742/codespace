"""Component 7: automatic recovery that survives more than a clean process exit.

What persists where (this decides what recovery must do):

| Setting | Survives app crash / kill | Survives driver reset | Survives reboot |
|---|---|---|---|
| NVML clock offsets, clock locks | yes, until something resets them | normally cleared (driver re-initialises the GPU) | no |
| Windows power scheme (APEX CPU policy) | yes | yes | **yes** |

Mechanisms, layered:

1. In-process: ``Controller.session()`` restores on exit, Ctrl+C, console close.
2. **Journal** (``journal.jsonl`` in the state folder): every change is written
   *before* it is made, with what is needed to undo it, and the boot it was made
   in. Any later ``apex`` command replays open sessions in reverse.
3. **Watchdog process**: a small detached process watches the experiment's PID.
   If the experiment is killed (Task Manager, crash, debugger) it runs recovery
   immediately instead of waiting for the next command.
4. **Logon task** (optional, ``apex recovery install``): a Windows Scheduled
   Task runs ``apex recover`` at logon, which covers Windows crashes and power
   loss: the power scheme is put back even if you never run ``apex`` again.

Boot awareness: GPU entries from an earlier boot are known to be void (NVML
settings do not survive a reboot), so they are verified rather than "undone".
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import uuid
from pathlib import Path

TASK_NAME = "APEX Blackwell Recovery"
PACKAGE_PARENT = str(Path(__file__).resolve().parent.parent)   # folder that contains apex/
JOURNAL = "journal.jsonl"


def boot_id() -> str:
    """Identifier that changes on every boot."""
    if sys.platform.startswith("linux"):
        try:
            return Path("/proc/sys/kernel/random/boot_id").read_text().strip()
        except OSError:
            pass
    if sys.platform == "win32":
        import ctypes
        up = ctypes.windll.kernel32.GetTickCount64
        up.restype = ctypes.c_uint64
        boot = time.time() - up() / 1000.0
        return f"boot-{int(boot // 30) * 30}"       # 30 s granularity absorbs clock jitter
    try:
        import subprocess as sp
        out = sp.run(["sysctl", "-n", "kern.boottime"], capture_output=True, text=True).stdout
        return "boot-" + out.split("sec =")[1].split(",")[0].strip()
    except Exception:  # noqa: BLE001
        return "unknown"


class Journal:
    """Append-only write-ahead log of changes, grouped in sessions."""

    def __init__(self, state_dir: Path):
        self.path = Path(state_dir) / JOURNAL
        self.path.parent.mkdir(parents=True, exist_ok=True)

    def _append(self, rec: dict) -> None:
        rec.setdefault("t", time.time())
        from .evidence import _sep
        sep = _sep(self.path)
        with self.path.open("a", encoding="utf-8") as fh:
            fh.write(sep + json.dumps(rec) + "\n")
            fh.flush()
            os.fsync(fh.fileno())

    def entries(self) -> list[dict]:
        if not self.path.exists():
            return []
        out = []
        for line in self.path.read_text(encoding="utf-8").splitlines():
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                continue          # torn last line after power loss
        return out

    def begin(self, kind: str, persistent: bool = False) -> str:
        sid = uuid.uuid4().hex[:12]
        self._append({"op": "begin", "session": sid, "kind": kind, "pid": os.getpid(),
                      "boot": boot_id(), "persistent": persistent})
        return sid

    def change(self, sid: str, resource: str, undo: dict, detail: str = "") -> None:
        self._append({"op": "change", "session": sid, "resource": resource, "undo": undo,
                      "detail": detail, "boot": boot_id()})

    def end(self, sid: str, how: str = "clean") -> None:
        self._append({"op": "end", "session": sid, "how": how})

    def open_sessions(self, include_persistent: bool = False) -> list[dict]:
        """Sessions with a begin and no end, newest first, with their changes."""
        sessions: dict[str, dict] = {}
        order: list[str] = []
        for e in self.entries():
            sid = e.get("session")
            if e["op"] == "begin":
                sessions[sid] = {**e, "changes": []}
                order.append(sid)
            elif e["op"] == "change" and sid in sessions:
                sessions[sid]["changes"].append(e)
            elif e["op"] == "end":
                sessions.pop(sid, None)
        out = [sessions[s] for s in reversed(order) if s in sessions]
        if not include_persistent:
            out = [s for s in out if not s.get("persistent")]
        return out

    def compact(self, keep_last: int = 200) -> None:
        """Drop closed sessions beyond the last ``keep_last`` records."""
        es = self.entries()
        open_ids = {s["session"] for s in self.open_sessions(include_persistent=True)}
        keep = [e for e in es if e.get("session") in open_ids] + \
               [e for e in es[-keep_last:] if e.get("session") not in open_ids]
        keep.sort(key=lambda e: e.get("t", 0))
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text("".join(json.dumps(e) + "\n" for e in keep), encoding="utf-8")
        os.replace(tmp, self.path)


def replay(journal: Journal, handlers: dict, log=print, include_persistent: bool | str = False) -> list[str]:
    """Undo open sessions. ``handlers[resource](undo, same_boot) -> str`` performs one undo.

    ``include_persistent``: False = leave kept profiles alone; True = undo them too;
    ``"other_boot"`` = undo kept profiles started before the last reboot (their GPU
    half was cleared by the reboot, so only a half-applied profile would remain).
    A handler that raises leaves its session open, so the next run retries.
    """
    notes: list[str] = []
    current = boot_id()
    sessions = journal.open_sessions(include_persistent=bool(include_persistent))
    if include_persistent == "other_boot":
        sessions = [s for s in sessions if not s.get("persistent") or s.get("boot") != current]
    for s in sessions:
        pid = s.get("pid")
        if s.get("boot") == current and pid and pid != os.getpid() and pid_alive(int(pid)) \
                and not s.get("persistent"):
            notes.append(f"session {s['session']} belongs to running APEX process {pid}; left alone")
            continue
        ok = True
        for ch in reversed(s["changes"]):
            fn = handlers.get(ch["resource"])
            if fn is None:
                notes.append(f"session {s['session']}: no handler for {ch['resource']}")
                ok = False
                continue
            try:
                notes.append(f"session {s['session']}: {fn(ch['undo'], ch.get('boot') == current)}")
            except Exception as e:  # noqa: BLE001
                ok = False
                notes.append(f"session {s['session']}: FAILED {ch['resource']}: {e}")
        if ok:
            journal.end(s["session"], how="recovered")
    for n in notes:
        log(f"[recover] {n}")
    return notes


# ------------------------------------------------------------------ watchdog
def pid_alive(pid: int) -> bool:
    if sys.platform == "win32":
        import ctypes
        k = ctypes.windll.kernel32
        h = k.OpenProcess(0x00100000 | 0x1000, False, pid)   # SYNCHRONIZE | QUERY_LIMITED_INFORMATION
        if not h:
            return False
        try:
            return k.WaitForSingleObject(h, 0) == 0x102         # WAIT_TIMEOUT -> still running
        finally:
            k.CloseHandle(h)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    try:                                                         # reap if it is our zombie child
        done, _ = os.waitpid(pid, os.WNOHANG)
        return done == 0
    except ChildProcessError:
        return True


def watch(pid: int, on_exit, poll: float = 0.5, stop_file: Path | None = None) -> str:
    """Block until ``pid`` exits, then call ``on_exit()``. A ``stop_file`` appearing
    means the parent finished cleanly and asked the watchdog to leave."""
    while True:
        if stop_file is not None and stop_file.exists():
            try:
                stop_file.unlink()
            except OSError:
                pass
            return "released"
        if not pid_alive(pid):
            on_exit()
            return "recovered"
        time.sleep(poll)


def spawn_watchdog(state_dir: Path, extra_args: list[str] | None = None) -> tuple[subprocess.Popen | None, Path]:
    """Start ``python -m apex _watchdog`` detached from this console."""
    stop = Path(state_dir) / f"watchdog-{os.getpid()}.release"
    stop.unlink(missing_ok=True)
    args = [sys.executable, "-m", "apex", "--state-dir", str(state_dir), *(extra_args or []),
            "_watchdog", "--parent", str(os.getpid()), "--release-file", str(stop)]
    env = dict(os.environ)
    env["PYTHONPATH"] = PACKAGE_PARENT + (os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else "")
    kw: dict = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL,
                "env": env}
    if sys.platform == "win32":
        kw["creationflags"] = 0x00000008 | 0x00000200 | 0x08000000   # DETACHED | NEW_GROUP | NO_WINDOW
    else:
        kw["start_new_session"] = True
    try:
        return subprocess.Popen(args, **kw), stop
    except OSError:
        return None, stop


# --------------------------------------------------------------- logon task
LAUNCHER = "apex-recover.py"


def write_task_launcher(state_dir: Path) -> Path:
    """A two-line script the logon task runs, so it works without ``pip install``
    and stays under schtasks' 261-character command limit."""
    p = Path(state_dir) / LAUNCHER
    p.write_text("import sys\n"
                 f"sys.path.insert(0, {PACKAGE_PARENT!r})\n"
                 "from apex.cli import main\n"
                 f"sys.exit(main(['--state-dir', {str(state_dir)!r}, 'recover', '--quiet']))\n",
                 encoding="utf-8")
    return p


def task_command(launcher: Path, python_exe: str | None = None) -> str:
    exe = python_exe or sys.executable
    if exe.lower().endswith("python.exe"):
        w = exe[:-10] + "pythonw.exe"            # no console window at logon
        if os.path.exists(w):
            exe = w
    return f'"{exe}" "{launcher}"'


def schtasks_args(action: str, launcher: Path | None = None, python_exe: str | None = None) -> list[str]:
    exe = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "schtasks.exe")
    if action == "install":
        return [exe, "/Create", "/TN", TASK_NAME, "/SC", "ONLOGON", "/RL", "HIGHEST", "/F",
                "/TR", task_command(launcher, python_exe)]
    if action == "uninstall":
        return [exe, "/Delete", "/TN", TASK_NAME, "/F"]
    if action == "status":
        return [exe, "/Query", "/TN", TASK_NAME, "/V", "/FO", "LIST"]
    raise ValueError(action)
