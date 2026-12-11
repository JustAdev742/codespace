"""Windows optimisation audit: what in the OS stack costs this laptop performance.

Every check reads; nothing is changed by ``audit``. Each finding says why it matters,
how to measure it (an APEX lab or profile comparison, before and after) and whether
APEX can make the change itself.

APEX only ever writes **per-user registry values that Windows' own Settings app writes**
(no administrator rights, no services, no security settings):

``game-mode``         HKCU\\Software\\Microsoft\\GameBar  AutoGameModeEnabled = 1
``windowed-opt``      HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences  DirectXUserGlobalSettings:
                      SwapEffectUpgradeEnable=1 ("Optimizations for windowed games"), other fields kept
``gpu-pref:<exe>``    HKCU\\Software\\Microsoft\\DirectX\\UserGpuPreferences  <exe> = "GpuPreference=2;"
                      (Settings > Display > Graphics > High performance)

Each write is journalled before it happens (a crash mid-write is undone by ``apex recover``)
and recorded with the previous value; ``apex windows revert`` puts that value back, and
refuses to touch a value that has changed since unless forced.

Things APEX reports but leaves to you, because they need administrator rights, a reboot,
or touch security: hardware-accelerated GPU scheduling, memory compression, the BIOS /
Lenovo GPU mode, drivers. It never suggests disabling Defender, VBS / Memory Integrity,
Secure Boot or any other protection, and never disables services.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import time
from dataclasses import asdict, dataclass
from pathlib import Path

from .winsys import IS_WINDOWS

HKCU, HKLM = "HKCU", "HKLM"
GAMEBAR = r"Software\Microsoft\GameBar"
GPU_PREFS = r"Software\Microsoft\DirectX\UserGpuPreferences"
GFX_DRIVERS = r"SYSTEM\CurrentControlSet\Control\GraphicsDrivers"
DX_GLOBAL = "DirectXUserGlobalSettings"
REG_SZ, REG_DWORD = 1, 4
RESOURCE = "win.registry"
APPLIED = "win_applied.json"
OVERLAYS = {"ded574b5-45a0-4f42-8737-46345c09c238": "Best performance",
            "961cc777-2547-4f9d-8174-7d86181b8a7a": "Best power efficiency",
            "3af9b8d9-7c97-431d-ad78-34a8bfea439f": "Better performance",
            "00000000-0000-0000-0000-000000000000": "Balanced (default)"}
# LENOVO_GAMEZONE_DATA.GetSmartFanMode; only the values documented across Legion/LOQ tools
SMART_FAN = {1: "Quiet", 2: "Balanced", 3: "Performance", 255: "Custom"}
SECURITY_PROCS = {"msmpeng", "mpdefendercoreservice", "securityhealthservice", "nissrv", "smartscreen",
                  "mssense", "senseir"}


# ------------------------------------------------------------------ registry access
class WinReg:
    """winreg wrapper. ``get`` -> (value, type) or None."""

    def __init__(self):
        import winreg
        self.w = winreg
        self.roots = {HKCU: winreg.HKEY_CURRENT_USER, HKLM: winreg.HKEY_LOCAL_MACHINE}

    def get(self, hive, path, name):
        try:
            with self.w.OpenKey(self.roots[hive], path) as k:
                v, t = self.w.QueryValueEx(k, name)
                return v, t
        except OSError:
            return None

    def values(self, hive, path) -> dict:
        out = {}
        try:
            with self.w.OpenKey(self.roots[hive], path) as k:
                i = 0
                while True:
                    try:
                        n, v, _t = self.w.EnumValue(k, i)
                    except OSError:
                        break
                    out[n] = v
                    i += 1
        except OSError:
            pass
        return out

    def set(self, hive, path, name, value, typ):
        if hive != HKCU:
            raise PermissionError("APEX writes per-user (HKCU) values only")
        with self.w.CreateKeyEx(self.roots[hive], path, 0, self.w.KEY_SET_VALUE) as k:
            self.w.SetValueEx(k, name, 0, typ, value)

    def delete(self, hive, path, name):
        if hive != HKCU:
            raise PermissionError("APEX writes per-user (HKCU) values only")
        try:
            with self.w.OpenKey(self.roots[hive], path, 0, self.w.KEY_SET_VALUE) as k:
                self.w.DeleteValue(k, name)
        except FileNotFoundError:
            pass


class FakeReg:
    """In-memory registry for tests and Linux."""

    def __init__(self, data: dict | None = None):
        self.data = data or {}          # (hive, path) -> {name: (value, type)}

    def get(self, hive, path, name):
        return self.data.get((hive, path), {}).get(name)

    def values(self, hive, path):
        return {n: v for n, (v, _t) in self.data.get((hive, path), {}).items()}

    def set(self, hive, path, name, value, typ):
        if hive != HKCU:
            raise PermissionError("APEX writes per-user (HKCU) values only")
        self.data.setdefault((hive, path), {})[name] = (value, typ)

    def delete(self, hive, path, name):
        self.data.get((hive, path), {}).pop(name, None)


def default_reg():
    return WinReg() if IS_WINDOWS else FakeReg()


# ------------------------------------------------------------------ fact gathering (read-only)
def _ps(cmd: str, timeout: float = 30):
    from . import winsys
    try:
        return winsys.powershell_json(cmd, timeout=timeout)
    except Exception:  # noqa: BLE001 - a missing class or cmdlet just means "unknown"
        return None


def _on_ac() -> bool | None:
    if not IS_WINDOWS:
        return None
    import ctypes

    class SPS(ctypes.Structure):
        _fields_ = [("ACLineStatus", ctypes.c_ubyte), ("BatteryFlag", ctypes.c_ubyte),
                    ("BatteryLifePercent", ctypes.c_ubyte), ("SystemStatusFlag", ctypes.c_ubyte),
                    ("BatteryLifeTime", ctypes.c_ulong), ("BatteryFullLifeTime", ctypes.c_ulong)]
    s = SPS()
    if not ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(s)):
        return None
    return {0: False, 1: True}.get(s.ACLineStatus)


def _overlay() -> str | None:
    if not IS_WINDOWS:
        return None
    import ctypes
    import uuid

    class GUID(ctypes.Structure):
        _fields_ = [("b", ctypes.c_ubyte * 16)]
    g = GUID()
    try:
        if ctypes.windll.powrprof.PowerGetEffectiveOverlayScheme(ctypes.byref(g)) != 0:
            return None
    except (AttributeError, OSError):
        return None
    return str(uuid.UUID(bytes_le=bytes(g.b)))


def lenovo_mode() -> int | None:
    """GetSmartFanMode (a getter; the same call the read-only diagnostics make)."""
    if not IS_WINDOWS:
        return None
    r = _ps("Get-CimInstance -Namespace root\\WMI -ClassName LENOVO_GAMEZONE_DATA -ErrorAction Stop | "
            "Invoke-CimMethod -MethodName GetSmartFanMode -ErrorAction Stop | Select-Object -Property Data")
    if isinstance(r, list):
        r = r[0] if r else None
    try:
        return int((r or {}).get("Data"))
    except (TypeError, ValueError):
        return None


def process_cpu(seconds: float = 5.0) -> list[dict]:
    """Per-process CPU use over ``seconds`` (two Get-Process samples), as % of the whole machine."""
    if not IS_WINDOWS:
        return []
    q = "Get-Process | Where-Object CPU | Select-Object Name,Id,CPU,WorkingSet64"
    a = _ps(q) or []
    time.sleep(seconds)
    b = _ps(q) or []
    before = {(x.get("Id"), x.get("Name")): x.get("CPU") or 0 for x in a}
    n = os.cpu_count() or 1
    out = []
    for x in b:
        k = (x.get("Id"), x.get("Name"))
        if k in before:
            pct = ((x.get("CPU") or 0) - before[k]) / seconds / n * 100
            out.append({"name": x.get("Name"), "pid": x.get("Id"), "cpu_pct": round(pct, 1),
                        "rss_mb": round((x.get("WorkingSet64") or 0) / 2**20)})
    return sorted(out, key=lambda r: -r["cpu_pct"])


def app_candidates(extra: list[str] | None = None) -> list[str]:
    """Programs whose GPU preference matters: UE editors found on this machine, Blender, and
    anything passed in (games)."""
    out: list[str] = []
    try:
        from .ue5 import find_engines
        out += [str(e.editor) for e in find_engines() if getattr(e, "editor", None) and Path(e.editor).exists()]
    except Exception:  # noqa: BLE001 - the audit works without UE
        pass
    pf = os.environ.get("ProgramFiles")
    if pf:
        out += [str(p) for p in sorted(Path(pf, "Blender Foundation").glob("Blender*/blender.exe"))]
    out += [str(Path(x)) for x in extra or []]
    return list(dict.fromkeys(out))


def gather(reg=None, backend=None, apps: list[str] | None = None, sample_s: float = 5.0) -> dict:
    reg = reg or default_reg()
    f: dict = {"windows": IS_WINDOWS}
    gm = reg.get(HKCU, GAMEBAR, "AutoGameModeEnabled")
    f["game_mode"] = None if gm is None else gm[0]
    hs = reg.get(HKLM, GFX_DRIVERS, "HwSchMode")
    f["hags"] = None if hs is None else hs[0]
    prefs = reg.values(HKCU, GPU_PREFS)
    f["dx_global"] = prefs.pop(DX_GLOBAL, None)
    f["gpu_prefs"] = prefs
    f["apps"] = app_candidates(apps)
    f["on_ac"] = _on_ac()
    f["overlay"] = _overlay()
    f["lenovo_mode"] = lenovo_mode()
    from . import procs
    try:
        f["memory"] = asdict(procs.memory_status())
    except Exception:  # noqa: BLE001
        f["memory"] = None
    try:
        f["processes"] = [asdict(p) for p in sorted(procs.list_processes(), key=lambda p: -p.rss_mb)[:12]]
    except Exception:  # noqa: BLE001
        f["processes"] = []
    if IS_WINDOWS:
        from .ue5 import read_pagefile, windows_build
        f["pagefile"] = read_pagefile()
        f["windows_build"] = windows_build()
        mm = _ps("Get-MMAgent | Select-Object MemoryCompression")
        f["memory_compression"] = (mm or {}).get("MemoryCompression") if isinstance(mm, dict) else None
        drv = _ps("Get-CimInstance Win32_PnPSignedDriver | Where-Object { $_.Manufacturer -match 'AMD|Advanced Micro' }"
                  " | Select-Object DeviceName,DriverVersion,DriverDate")
        f["amd_drivers"] = drv if isinstance(drv, list) else ([drv] if drv else [])
        f["cpu_hogs"] = process_cpu(sample_s) if sample_s else []
    if backend is not None:
        try:
            ident = backend.identity()
            f["gpu"] = {k: ident.get(k) for k in ("name", "driver_version", "memory_total_mib", "bar1_total_mib",
                                                    "display_active", "display_mode")}
        except Exception:  # noqa: BLE001
            f["gpu"] = None
    return f


# ------------------------------------------------------------------ analysis (pure)
@dataclass
class Finding:
    id: str
    severity: str                 # high | medium | low | info
    title: str
    detail: str
    action: str = ""
    measure: str = ""
    apex_can_apply: str | None = None      # op id for 'apex windows apply'


SEV = {"high": 0, "medium": 1, "low": 2, "info": 3}


def _dx_fields(s: str | None) -> dict[str, str]:
    return dict(kv.split("=", 1) for kv in (s or "").split(";") if "=" in kv)


def _dx_string(d: dict[str, str]) -> str:
    return "".join(f"{k}={v};" for k, v in d.items())


def audit(f: dict) -> list[Finding]:
    out: list[Finding] = []
    lab = "apex lab run (or apex profile compare) before and after"
    if f.get("on_ac") is False:
        out.append(Finding("battery", "high", "Running on battery",
                           "On battery the RTX 5050 and the Ryzen run at a fraction of their plugged-in power; "
                           "no other setting matters as much.", "Plug in the 245 W adapter for any benchmark or "
                           "heavy work.", lab))
    mode = f.get("lenovo_mode")
    if mode is not None:
        name = SMART_FAN.get(mode, f"other ({mode})")
        if mode != 3 and f.get("on_ac") is not False:
            out.append(Finding("lenovo-mode", "medium", f"Lenovo mode is {name}",
                               "Performance mode raises the CPU and GPU power the embedded controller allows and "
                               "the fan curve; Balanced and Quiet cap them.",
                               "Fn+Q or Lenovo Vantage > Thermal Mode > Performance (Lenovo's own switch).",
                               "apex profile compare stock --plan ... in each mode"))
        else:
            out.append(Finding("lenovo-mode", "info", f"Lenovo mode: {name}", ""))
    ov = f.get("overlay")
    if ov and OVERLAYS.get(ov) != "Best performance" and f.get("on_ac") is not False:
        out.append(Finding("power-mode", "low", f"Windows power mode: {OVERLAYS.get(ov, ov)}",
                           "The power-mode slider changes CPU boost behaviour on top of the plan.",
                           "Settings > System > Power & battery > Power mode > Best performance (when plugged in).",
                           "apex cpu bench before and after"))
    if f.get("game_mode") == 0:
        out.append(Finding("game-mode", "medium", "Game Mode is off",
                           "Game Mode deprioritises background work (updates, indexing) while a game runs.",
                           "Turn it on (APEX can, reversibly).", lab, "game-mode"))
    if f.get("hags") == 1:
        out.append(Finding("hags", "medium", "Hardware-accelerated GPU scheduling is off",
                           "DLSS Frame Generation requires it; it can also reduce CPU overhead in GPU-bound games.",
                           "Settings > System > Display > Graphics > Change default graphics settings, then reboot "
                           "(administrator setting; APEX leaves it to you).", "presentmon native and generated FPS"))
    dx = _dx_fields(f.get("dx_global"))
    if f.get("windows") and dx.get("SwapEffectUpgradeEnable") != "1":
        out.append(Finding("windowed-opt", "low", "Optimizations for windowed games are off",
                           "Lets older DirectX 10/11 games in borderless windows use the flip model: lower latency "
                           "and Auto HDR / VRR.", "Turn it on (APEX can, reversibly).",
                           "presentmon in a borderless-window game", "windowed-opt"))
    gpu = f.get("gpu") or {}
    if gpu:
        if gpu.get("display_active") == 0 and gpu.get("display_mode") in (0, None):
            out.append(Finding("hybrid-display", "medium", "The built-in panel is driven by the Radeon iGPU (hybrid mode)",
                               "In hybrid (Optimus) mode every frame the RTX 5050 renders is copied to the iGPU to "
                               "reach the screen. That copy costs frame rate and latency in high-FPS games and "
                               "rules out G-SYNC on the panel.",
                               "For long gaming sessions switch to dGPU mode (Lenovo Vantage > GPU Working Mode, or "
                               "the BIOS), which needs a restart. An external monitor may be wired to the RTX 5050 "
                               "directly: with it connected, rerun this audit and this finding disappears if so.",
                               "presentmon native FPS and latency in both modes"))
        bar1, vram = gpu.get("bar1_total_mib"), gpu.get("memory_total_mib")
        if bar1 and vram:
            if bar1 < 0.9 * vram:
                out.append(Finding("rebar", "medium", f"Resizable BAR looks off (BAR1 {bar1} MiB of {vram} MiB VRAM)",
                                   "With ReBAR the CPU can address all VRAM; NVIDIA enables it per game where it "
                                   "helps.", "Enable it in the BIOS if Lenovo offers the option, and keep the "
                                   "BIOS and NVIDIA driver current.", lab))
            else:
                out.append(Finding("rebar", "info", f"Resizable BAR on (BAR1 {bar1} MiB)", ""))
    for exe in f.get("apps") or []:
        pref = next((v for k, v in (f.get("gpu_prefs") or {}).items() if k.lower() == exe.lower()), None)
        if "GpuPreference=2" not in (pref or ""):
            hybrid = gpu.get("display_active") == 0 if gpu else False
            out.append(Finding(f"gpu-pref:{exe}", "medium" if hybrid else "low",
                               f"{Path(exe).name}: no high-performance GPU preference",
                               "Without it Windows may start the program on the Radeon iGPU (DirectX/OpenGL; CUDA "
                               "and OptiX always use the RTX 5050).", "Set 'High performance' (APEX can, "
                               "reversibly).", "editor or game FPS before and after", f"gpu-pref:{exe}"))
    mem = f.get("memory") or {}
    if mem.get("phys_total_gb"):
        free_pct = 100 * (mem.get("phys_avail_gb") or 0) / mem["phys_total_gb"]
        top = ", ".join(f"{p['name']} {p['rss_mb'] / 1024:.1f} GB" for p in (f.get("processes") or [])[:5])
        if free_pct < 15 or (mem.get("commit_limit_gb") and mem.get("commit_used_gb", 0) > 0.85 * mem["commit_limit_gb"]):
            out.append(Finding("memory-pressure", "high" if free_pct < 8 else "medium",
                               f"Memory pressure now: {mem.get('phys_avail_gb')} of {mem['phys_total_gb']} GB free",
                               f"Largest processes: {top}. With 16 GB the UE editor, shader workers and a browser "
                               "page to disk.", "Close what you are not using during heavy work; the measured fix "
                               "is the second SO-DIMM (32 GB, dual channel).", "apex ue5 tune / apex report"))
    pf = f.get("pagefile")
    if isinstance(pf, dict) and not pf.get("files") and not pf.get("automatic"):
        out.append(Finding("pagefile", "high", "The page file is disabled",
                           "With 16 GB, UE5 and large models need commit space; without a page file they crash "
                           "instead of slowing down.", "Restore 'System managed size' (System > About > Advanced "
                           "system settings > Performance > Advanced > Virtual memory).", ""))
    if f.get("memory_compression") is False:
        out.append(Finding("memory-compression", "low", "Memory compression is off",
                           "On a 16 GB machine compression keeps more in RAM instead of paging to the SSD.",
                           "Enable-MMAgent -MemoryCompression in an administrator PowerShell, then reboot.", lab))
    amd = f.get("amd_drivers")
    if f.get("windows") and amd is not None:
        names = " ".join(str(d.get("DeviceName") or "") for d in amd)
        if "PPM" not in names.upper():
            out.append(Finding("amd-ppm", "medium", "AMD PPM provisioning driver not found",
                               "The AMD chipset package installs the power-management provisioning that tunes "
                               "Ryzen boost and core parking for Windows' scheduler.",
                               "Install the chipset driver from Lenovo's support page for the LOQ 15AHP11 (or AMD's).",
                               "apex cpu bench before and after"))
    hogs = [h for h in f.get("cpu_hogs") or [] if h["cpu_pct"] >= 3 and h["name"].lower() not in ("idle", "system idle process")]
    if hogs:
        sec = [h for h in hogs if h["name"].lower() in SECURITY_PROCS]
        other = [h for h in hogs if h not in sec]
        txt = ", ".join(f"{h['name']} {h['cpu_pct']}%" for h in other[:6])
        if sec:
            txt += ("; " if txt else "") + ", ".join(f"{h['name']} {h['cpu_pct']}% (security: schedule its scans "
                                                      "outside work hours, never disable it)" for h in sec)
        out.append(Finding("background-cpu", "medium" if sum(h["cpu_pct"] for h in other) >= 10 else "low",
                           "Background CPU use while sampling", txt,
                           "Close or uninstall what you do not need; startup apps are in Task Manager > Startup.",
                           "apex cpu bench with and without them"))
    return sorted(out, key=lambda x: SEV[x.severity])


def audit_markdown(fs: list[Finding], facts: dict | None = None) -> str:
    L = ["# APEX Windows audit", ""]
    if facts:
        L.append(f"Plugged in: {facts.get('on_ac')}; Lenovo mode: "
                 f"{SMART_FAN.get(facts.get('lenovo_mode'), facts.get('lenovo_mode'))}; power mode: "
                 f"{OVERLAYS.get(facts.get('overlay'), facts.get('overlay'))}; Game Mode: "
                 f"{'default (on)' if facts.get('game_mode') is None else facts.get('game_mode')}; HAGS: "
                 f"{ {2: 'on', 1: 'off'}.get(facts.get('hags'), facts.get('hags'))}.")
        L.append("")
    L += ["| Severity | Finding | Why | What to do | Measure with | APEX can apply |", "|---|---|---|---|---|---|"]
    for x in fs:
        L.append(f"| {x.severity} | {x.title} | {x.detail} | {x.action} | {x.measure} | "
                 f"{('`apex windows apply ' + x.apex_can_apply + '`') if x.apex_can_apply else '-'} |")
    L += ["", "APEX never disables security features, services or protections, and only writes the per-user values "
          "listed by `apex windows apply --help`; `apex windows revert` undoes them."]
    return "\n".join(L) + "\n"


# ------------------------------------------------------------------ reversible writes
def plan_op(op: str, reg) -> tuple[str, str, str, object, int]:
    """(hive, path, name, new value, type) for an op id."""
    if op == "game-mode":
        return HKCU, GAMEBAR, "AutoGameModeEnabled", 1, REG_DWORD
    if op == "windowed-opt":
        cur = reg.get(HKCU, GPU_PREFS, DX_GLOBAL)
        d = _dx_fields(cur[0] if cur else "")
        d["SwapEffectUpgradeEnable"] = "1"
        return HKCU, GPU_PREFS, DX_GLOBAL, _dx_string(d), REG_SZ
    if op.startswith("gpu-pref:"):
        exe = op.split(":", 1)[1]
        if not re.search(r"\.exe$", exe, re.I):
            raise ValueError(f"{exe} is not a program (.exe)")
        return HKCU, GPU_PREFS, exe, "GpuPreference=2;", REG_SZ
    raise ValueError(f"unknown change '{op}': use game-mode, windowed-opt or gpu-pref:<path to .exe>")


def undo_registry(undo: dict, same_boot: bool = True, reg=None) -> str:
    """Journal handler: put a value back as it was before APEX wrote it."""
    reg = reg or default_reg()
    if undo.get("previous") is None:
        reg.delete(undo["hive"], undo["path"], undo["name"])
        return f"removed {undo['path']}\\{undo['name']} (did not exist before APEX)"
    reg.set(undo["hive"], undo["path"], undo["name"], undo["previous"], undo["type"])
    return f"restored {undo['path']}\\{undo['name']}"


def apply_ops(state_dir: Path, ops: list[str], reg=None, journal=None) -> list[dict]:
    from .recovery import Journal
    if reg is None:
        from .winsys import refuse_store_python
        refuse_store_python()               # its registry writes would land in a private copy Windows never reads
    reg = reg or default_reg()
    journal = journal or Journal(state_dir)
    man_path = Path(state_dir) / APPLIED
    man = json.loads(man_path.read_text()) if man_path.exists() else {"values": {}}
    done = []
    for op in ops:
        hive, path, name, value, typ = plan_op(op, reg)
        cur = reg.get(hive, path, name)
        key = f"{hive}\\{path}\\{name}"
        if cur is not None and cur[0] == value:
            done.append({"op": op, "key": key, "changed": False})
            continue
        rec = man["values"].get(key)
        previous = (rec["previous"], rec["type"]) if rec else ((cur[0], cur[1]) if cur else (None, typ))
        sid = journal.begin("win-registry")
        journal.change(sid, RESOURCE, {"hive": hive, "path": path, "name": name, "previous": previous[0],
                                       "type": previous[1]}, f"{op}: {key}")
        reg.set(hive, path, name, value, typ)
        journal.end(sid)
        man["values"][key] = {"op": op, "hive": hive, "path": path, "name": name, "previous": previous[0],
                              "type": previous[1], "written": value, "written_type": typ,
                              "t": dt.datetime.now().isoformat(timespec="seconds")}
        done.append({"op": op, "key": key, "changed": True, "previous": previous[0], "written": value})
    man_path.write_text(json.dumps(man, indent=2))
    return done


def revert(state_dir: Path, reg=None, force: bool = False, only: list[str] | None = None) -> list[str]:
    reg = reg or default_reg()
    man_path = Path(state_dir) / APPLIED
    if not man_path.exists():
        return ["nothing to revert: APEX has not changed any Windows setting"]
    man = json.loads(man_path.read_text())
    notes, left = [], {}
    for key, rec in man["values"].items():
        if only and rec["op"] not in only:
            left[key] = rec
            continue
        cur = reg.get(rec["hive"], rec["path"], rec["name"])
        if cur is not None and cur[0] != rec["written"] and not force:
            notes.append(f"{key} was changed after APEX wrote it (now {cur[0]!r}); left alone. --force restores "
                         f"{rec['previous']!r}.")
            left[key] = rec
            continue
        notes.append(undo_registry({"hive": rec["hive"], "path": rec["path"], "name": rec["name"],
                                    "previous": rec["previous"], "type": rec["type"]}, reg=reg))
    if left:
        man_path.write_text(json.dumps({"values": left}, indent=2))
    else:
        man_path.unlink()
    return notes


def applied(state_dir: Path) -> dict:
    p = Path(state_dir) / APPLIED
    return json.loads(p.read_text()).get("values", {}) if p.exists() else {}

