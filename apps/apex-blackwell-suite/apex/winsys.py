"""Windows helpers: PowerShell/CIM queries, admin check, driver-crash events.

Everything here only reads, except :func:`install_console_close_handler`, which
registers a callback in this process.
"""

from __future__ import annotations

import ctypes
import datetime as _dt
import json
import os
import subprocess
import sys

IS_WINDOWS = sys.platform == "win32"
_CREATE_NO_WINDOW = 0x08000000


class StorePythonError(OSError):
    pass


STORE_PYTHON_WHY = ("this is the Microsoft Store build of Python, which writes AppData files and registry values "
                    "to a private per-app copy: UE and Windows would never see the change. Install Python from "
                    "python.org (or 'winget install -e --id Python.Python.3.13 --scope user') and reinstall APEX "
                    "with install\\Install-APEX.cmd.")


def store_python(prefix: str | None = None) -> bool:
    """True under the Microsoft Store build of Python, also in a venv made from it
    (its base prefix is the package folder under Program Files\\WindowsApps)."""
    p = (sys.base_prefix if prefix is None else prefix).replace("/", "\\").lower()
    return "\\windowsapps\\" in p and "pythonsoftwarefoundation" in p


def refuse_store_python() -> None:
    if store_python():
        raise StorePythonError(STORE_PYTHON_WHY)


def is_admin() -> bool:
    if not IS_WINDOWS:
        return hasattr(os, "geteuid") and os.geteuid() == 0
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except (AttributeError, OSError):
        return False


def powershell_exe() -> str:
    """Absolute path to Windows PowerShell 5.1. Never resolved through PATH, so a
    powershell.exe planted in the working directory or an earlier PATH entry is
    not what runs."""
    return os.path.join(os.environ.get("SystemRoot", r"C:\Windows"),
                        r"System32\WindowsPowerShell\v1.0\powershell.exe")


def powershell(script: str, timeout: float = 120.0) -> str:
    """Run a PowerShell script (Windows PowerShell 5.1) and return stdout."""
    if not IS_WINDOWS:
        raise OSError("PowerShell queries need Windows")
    exe = powershell_exe()
    proc = subprocess.run(
        [exe, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
        capture_output=True, text=True, timeout=timeout, creationflags=_CREATE_NO_WINDOW,
        encoding="utf-8", errors="replace")
    if proc.returncode != 0 and not proc.stdout.strip():
        raise OSError(f"PowerShell failed ({proc.returncode}): {proc.stderr.strip()[:500]}")
    return proc.stdout


def powershell_json(script: str, timeout: float = 120.0):
    out = powershell(f"$ErrorActionPreference='SilentlyContinue'; {script} | ConvertTo-Json -Depth 6 -Compress",
                     timeout=timeout).strip()
    return json.loads(out) if out else None


def run_tool(args: list[str], timeout: float = 60.0) -> tuple[int, str]:
    """Run a command-line tool, returning (exit code, combined output)."""
    try:
        proc = subprocess.run(args, capture_output=True, text=True, timeout=timeout,
                              encoding="utf-8", errors="replace",
                              creationflags=_CREATE_NO_WINDOW if IS_WINDOWS else 0)
        return proc.returncode, (proc.stdout or "") + (proc.stderr or "")
    except (OSError, subprocess.TimeoutExpired) as e:
        return -1, str(e)


def driver_events_since(since: _dt.datetime) -> list[dict]:
    """Display-driver resets (Event 4101) and nvlddmkm errors (Xid) since a time.

    These are how Windows records a GPU hang or crash that it recovered from,
    the usual symptom of an unstable overclock.
    """
    if not IS_WINDOWS:
        return []
    start = since.astimezone().strftime("%Y-%m-%dT%H:%M:%S")
    script = (
        "$s=[datetime]::Parse('%s'); "
        "$e=@(Get-WinEvent -FilterHashtable @{LogName='System'; StartTime=$s; "
        "ProviderName='nvlddmkm','Display'} -ErrorAction SilentlyContinue | "
        "Select-Object @{n='time';e={$_.TimeCreated.ToString('o')}},ProviderName,Id,LevelDisplayName,"
        "@{n='message';e={($_.Message -replace '\\s+',' ').Substring(0,[Math]::Min(300,($_.Message -replace '\\s+',' ').Length))}}); "
        "$e" % start)
    try:
        data = powershell_json(script, timeout=60)
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return []
    if data is None:
        return []
    return data if isinstance(data, list) else [data]


_console_handler_ref = None


def install_console_close_handler(callback) -> bool:
    """Call ``callback`` when the console window is closed or the user logs off.

    Python's atexit does not run on CTRL_CLOSE_EVENT; Windows gives the process
    about five seconds, which is plenty to restore NVML settings.
    """
    global _console_handler_ref
    if not IS_WINDOWS:
        return False
    HANDLER = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_uint)

    def handler(ctrl_type: int) -> bool:
        if ctrl_type in (2, 5, 6):  # CLOSE, LOGOFF, SHUTDOWN
            try:
                callback()
            except Exception:  # noqa: BLE001
                pass
        return False  # let the default handler run as well

    _console_handler_ref = HANDLER(handler)
    return bool(ctypes.windll.kernel32.SetConsoleCtrlHandler(_console_handler_ref, True))


def find_nvidia_smi() -> str | None:
    candidates = []
    if IS_WINDOWS:
        root = os.environ.get("SystemRoot", r"C:\Windows")
        candidates += [os.path.join(root, "System32", "nvidia-smi.exe"),
                       os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"),
                                    "NVIDIA Corporation", "NVSMI", "nvidia-smi.exe")]
    else:
        candidates += ["/usr/bin/nvidia-smi", "/usr/local/bin/nvidia-smi"]
    for c in candidates:
        if os.path.exists(c):
            return c
    return None
