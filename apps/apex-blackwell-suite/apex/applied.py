"""Everything APEX has changed on this machine right now, in one list (module I).

Read-only. ``apex applied`` prints it, and the Windows uninstaller refuses to remove
APEX while anything here is still in place, because the undo commands live inside
the install it would delete.

Each item names the command that puts it back. Kinds:

* ``setting``   - a value APEX wrote and has not reverted (GPU clocks, a power scheme,
  a per-user Windows value, a UE config file);
* ``pending``   - an interrupted change the journal still has to undo (``apex recover``);
* ``installed`` - something APEX added that is not a setting (the logon recovery task).
"""
from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from pathlib import Path


@dataclass
class Item:
    area: str
    what: str
    undo: str
    kind: str = "setting"

    def as_dict(self) -> dict:
        return asdict(self)


def _json(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def gpu_items(state_dir: Path, backend=None, stock=None) -> list[Item]:
    """The kept profile and crash marker from the state folder; with a backend, also
    live clock offsets or power limit that differ from the saved stock snapshot."""
    out = []
    kept = _json(Path(state_dir) / "kept_profile.json")
    if kept:
        name = (kept.get("profile") or {}).get("name") or "unnamed"
        out.append(Item("GPU", f"profile '{name}' kept applied", "apex restore"))
    from .controller import Controller
    if (Path(state_dir) / Controller.MARKER_FILE).exists():
        out.append(Item("GPU", "a run ended with GPU changes applied (crash marker)", "apex recover", "pending"))
    if backend is not None:
        try:
            cur = backend.state()
        except Exception:  # noqa: BLE001 - NVML missing or the driver reset: report, do not fail
            return out
        base_core = stock.core_offset_mhz if stock and stock.core_offset_mhz is not None else 0
        base_mem = stock.mem_offset_mhz if stock and stock.mem_offset_mhz is not None else 0
        live = []
        if cur.core_offset_mhz not in (None, base_core):
            live.append(f"core offset {cur.core_offset_mhz:+d} MHz (stock {base_core:+d})")
        if cur.mem_offset_mhz not in (None, base_mem):
            live.append(f"memory offset {cur.mem_offset_mhz:+d} MHz (stock {base_mem:+d})")
        if stock and stock.power_limit_w and cur.power_limit_w \
                and abs(cur.power_limit_w - stock.power_limit_w) > 0.5:
            live.append(f"power limit {cur.power_limit_w:.0f} W (stock {stock.power_limit_w:.0f} W)")
        if live and not kept:
            out.append(Item("GPU", "live settings differ from stock: " + "; ".join(live), "apex restore"))
    return out


def cpu_items(cpu) -> list[Item]:
    """APEX power schemes that still exist (``APEX <name>``), active or not."""
    if cpu is None:
        return []
    from .cpu_policy import PREFIX
    try:
        schemes, active = cpu.schemes(), cpu.active()
    except OSError:
        return []
    return [Item("CPU", f"power scheme '{name}'" + (" (active)" if guid == active else ""), "apex restore")
            for guid, name in schemes.items() if name.startswith(PREFIX)]


def journal_items(journal) -> list[Item]:
    out = []
    for s in journal.open_sessions(include_persistent=False):
        res = sorted({c.get("resource", "?") for c in s["changes"]})
        out.append(Item("Recovery", f"interrupted change ({', '.join(res) or 'no changes recorded'})",
                        "apex recover", "pending"))
    return out


def windows_items(state_dir: Path) -> list[Item]:
    from . import winopt
    return [Item("Windows", f"{rec.get('op', '?')}: {key} = {rec.get('written')!r} "
                            f"(was {rec.get('previous')!r})", "apex windows revert")
            for key, rec in sorted(winopt.applied(state_dir).items())]


def ue5_items(state_dir: Path) -> list[Item]:
    from .ue5 import UE5_APPLIED
    man = _json(Path(state_dir) / UE5_APPLIED) or {}
    return [Item("UE5", f"{p} edited", "apex ue5 revert") for p in sorted(man.get("files", {}))]


def schtasks_status() -> int:
    """Exit code of 'schtasks /Query' for the recovery task: 0 means it exists."""
    from . import recovery, winsys
    return winsys.run_tool(recovery.schtasks_args("status"), timeout=30)[0]


def task_items(query=None, state_dir: Path | None = None, admin: bool | None = None) -> list[Item]:
    """The logon recovery task, if Task Scheduler has it. ``query`` returns the schtasks
    exit code (injected by tests). Without admin rights Task Scheduler can hide a task
    created elevated, so the launcher file 'apex recovery install' writes counts too."""
    from . import recovery, winsys
    if query is None:
        if not winsys.IS_WINDOWS:
            return []
        query = schtasks_status
    try:
        present = query() == 0
    except OSError:
        present = False
    name = f"logon task '{recovery.TASK_NAME}'"
    if present:
        return [Item("Recovery", name, "apex recovery uninstall", "installed")]
    admin = winsys.is_admin() if admin is None else admin
    if state_dir is not None and not admin and (Path(state_dir) / recovery.LAUNCHER).exists():
        return [Item("Recovery", name + " probably installed (its launcher exists; Task Scheduler only shows it "
                     "to an administrator)", "apex recovery uninstall (as administrator)", "installed")]
    return []


def collect(state_dir: Path, *, backend=None, stock=None, cpu=None, journal=None, task_query=None) -> list[Item]:
    from .recovery import Journal
    journal = journal or Journal(Path(state_dir))
    return (gpu_items(state_dir, backend, stock) + cpu_items(cpu) + journal_items(journal)
            + windows_items(state_dir) + ue5_items(state_dir) + task_items(task_query, state_dir))


def markdown(items: list[Item]) -> str:
    if not items:
        return "Nothing applied: every setting APEX can change is at its original value."
    lines = ["| Area | What | Undo with |", "|---|---|---|"]
    lines += [f"| {i.area} | {i.what}{' (pending)' if i.kind == 'pending' else ''} | `{i.undo}` |" for i in items]
    return "\n".join(lines)
