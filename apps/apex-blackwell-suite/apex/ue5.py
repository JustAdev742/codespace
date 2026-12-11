"""APEX Application Optimiser: Unreal Engine 5 development pipeline.

Nothing here edits the project. What it does:

* **discover** - installed engines (Epic launcher manifest, source builds the
  registry knows, or ``--engine``), the ``.uproject`` (C++ or Blueprint-only,
  plugins, World Partition scale, content size) and where it lives (OneDrive,
  free space, file system).
* **config** - resolves the *effective* value of each setting it audits through
  UE's config hierarchy (engine Base -> project Default -> platform -> user
  layers -> editor-saved) and reports which file set it.
* **audit** - findings for *this* machine (thread count, RAM, VRAM), each with
  the benchmark that would prove or disprove it.
* **suite** - timed UE workloads (editor open, cold shader/DDC fill, cook, C++
  rebuild) as an ``apex lab`` / ``apex profile compare`` suite.
* **tune** - interleaved A/B runs of setting variants passed on the *command
  line* (``-ini:Engine:[Section]:Key=Value``), so an experiment never edits a
  file; the observed ShaderCompileWorker count confirms each variant took effect.
* **apply / revert** - writes only a *measured* winner to the per-user layer
  ``%LOCALAPPDATA%\\Unreal Engine\\Engine\\Config\\UserEngine.ini`` (outside the
  project and its source control), journalled, with the original backed up.

Facts this relies on, and how sure they are, are listed in docs/UE5.md.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import math
import os
import re
import shutil
import statistics
import time
import xml.etree.ElementTree as ET
from dataclasses import asdict, dataclass, field
from pathlib import Path

from . import procs
from .workloads import RunContext, TimedCommandWorkload, WorkloadResult

IS_WINDOWS = os.name == "nt"
ZEN_DEFAULT_FROM = (5, 4)        # Epic: UE 5.4+ uses a Zen store as the local DDC by default
SCW = ("ShaderCompileWorker",)
COMPILERS = ("cl", "clang-cl", "link", "lld-link")
UE5_EVIDENCE = "ue5_evidence.json"
UE5_APPLIED = "ue5_applied.json"
FILE_RESOURCE = "ue5_file"


# ============================================================== config files
_KV = re.compile(r"^([+\-.!@*]?)([^=]+?)\s*=\s*(.*)$")


def parse_ini(text: str) -> list[tuple[str, str, str, str]]:
    """UE ini lines as (section, op, key, value). ``op`` is '' (set), '+' (add
    unique), '.' (add), '-' (remove), '!' (clear), '@'/'*' (struct-array keys)."""
    out, section = [], ""
    for raw in text.lstrip("\ufeff").splitlines():
        line = raw.strip()
        if not line or line[0] in ";#":
            continue
        if line.startswith("[") and line.endswith("]"):
            section = line[1:-1].strip()
            continue
        m = _KV.match(line)
        if m and section:
            out.append((section, m.group(1), m.group(2).strip(), m.group(3).strip()))
    return out


def _unquote(v: str) -> str:
    return v[1:-1] if len(v) >= 2 and v[0] == v[-1] == '"' else v


class Config:
    """Effective values after layering. Section and key names are case-insensitive (as in UE)."""

    def __init__(self):
        self._v: dict[tuple[str, str], list[str]] = {}
        self._src: dict[tuple[str, str], str] = {}
        self.sections: set[str] = set()
        self.layers: list[dict] = []

    def apply(self, entries, layer: str) -> None:
        for sec, op, key, val in entries:
            k = (sec.casefold(), key.casefold())
            self.sections.add(sec.casefold())
            cur = self._v.setdefault(k, [])
            if op == "":
                self._v[k] = [val]
            elif op in ("+", "*"):
                if val not in cur:
                    cur.append(val)
            elif op == ".":
                cur.append(val)
            elif op == "-":
                if val in cur:
                    cur.remove(val)
            elif op == "!":
                self._v[k] = []
            else:
                continue
            self._src[k] = layer

    def get(self, section: str, key: str) -> str | None:
        v = self._v.get((section.casefold(), key.casefold()))
        return _unquote(v[-1]) if v else None

    def get_list(self, section: str, key: str) -> list[str]:
        return [_unquote(x) for x in self._v.get((section.casefold(), key.casefold()), [])]

    def source(self, section: str, key: str) -> str | None:
        return self._src.get((section.casefold(), key.casefold()))

    def has_section(self, section: str) -> bool:
        return section.casefold() in self.sections


def documents_dir() -> Path | None:
    if IS_WINDOWS:
        try:
            import ctypes
            buf = ctypes.create_unicode_buffer(260)
            if ctypes.windll.shell32.SHGetFolderPathW(None, 5, None, 0, buf) == 0:   # CSIDL_PERSONAL
                return Path(buf.value)
        except (AttributeError, OSError):
            pass
    home = os.environ.get("USERPROFILE") or os.environ.get("HOME")
    return Path(home) / "Documents" if home else None


def user_config_dir(env: dict | None = None) -> Path | None:
    """The per-user layer UE reads for every project: %LOCALAPPDATA%\\Unreal Engine\\Engine\\Config."""
    la = (env or os.environ).get("LOCALAPPDATA")
    return Path(la) / "Unreal Engine" / "Engine" / "Config" if la else None


def config_layers(engine_root: Path | None, project_dir: Path, category: str, platform: str = "Windows",
                  env: dict | None = None, docs: Path | None = None) -> list[tuple[str, Path]]:
    """Lowest priority first, as UE5's config hierarchy loads them."""
    P = project_dir / "Config"
    layers: list[tuple[str, Path]] = []
    if engine_root:
        E = engine_root / "Engine" / "Config"
        layers += [("engine base", E / f"Base{category}.ini"),
                   ("engine platform base", E / platform / f"Base{platform}{category}.ini")]
    layers += [("project default", P / f"Default{category}.ini"),
               ("project generated", P / f"Generated{category}.ini")]
    if engine_root:
        layers.append(("engine platform", engine_root / "Engine" / "Config" / platform / f"{platform}{category}.ini"))
    layers.append(("project platform", P / platform / f"{platform}{category}.ini"))
    u = user_config_dir(env)
    if u:
        layers.append(("user (LOCALAPPDATA)", u / f"User{category}.ini"))
    d = docs if docs is not None else documents_dir()
    if d:
        layers.append(("user (Documents)", d / "Unreal Engine" / "Engine" / "Config" / f"User{category}.ini"))
    layers.append(("project user", P / f"User{category}.ini"))
    layers.append(("editor saved", project_dir / "Saved" / "Config" / f"{platform}Editor" / f"{category}.ini"))
    return layers


def load_config(layers: list[tuple[str, Path]]) -> Config:
    cfg = Config()
    for label, path in layers:
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        cfg.apply(parse_ini(text), f"{label}: {path}")
        cfg.layers.append({"layer": label, "path": str(path)})
    return cfg


# Renderer project settings < [SystemSettings] < ConsoleVariables.ini (UE's cvar priority order).
CVAR_SECTIONS = ("/Script/Engine.RendererSettings", "SystemSettings", "ConsoleVariables")


def cvar(engine_cfg: Config, startup: Config | None, name: str) -> tuple[str | None, str | None]:
    val = src = None
    for sec in CVAR_SECTIONS:
        v = engine_cfg.get(sec, name)
        if v is not None:
            val, src = v, engine_cfg.source(sec, name)
    if startup is not None:
        v = startup.get("Startup", name)
        if v is not None:
            val, src = v, startup.source("Startup", name)
    return val, src


def _bool(v, default: bool) -> bool:
    if v is None:
        return default
    return str(v).strip().lower() in ("1", "true", "yes", "on")


def _int(v, default: int) -> int:
    try:
        return int(float(str(v).strip()))
    except (TypeError, ValueError):
        return default


def ini_args(overrides: dict[str, str]) -> list[str]:
    """``{"Engine:[DevOptions.Shaders]:Key": "3"}`` -> ``["-ini:Engine:[DevOptions.Shaders]:Key=3"]``.
    UE accepts these in editor/development builds (not Shipping)."""
    by_file: dict[str, list[str]] = {}
    for k, v in overrides.items():
        fname, rest = k.split(":", 1)
        by_file.setdefault(fname, []).append(f"{rest}={v}")
    return [f"-ini:{f}:{','.join(items)}" for f, items in by_file.items()]


def split_override(k: str) -> tuple[str, str, str]:
    """``Engine:[Sec.With:Colons]:Key`` -> (Engine, Sec.With:Colons, Key)."""
    m = re.match(r"^(\w+):\[(.+)\]:(.+)$", k)
    if not m:
        raise ValueError(f"not an ini override (want File:[Section]:Key): {k!r}")
    return m.group(1), m.group(2), m.group(3)


# ============================================================== engines
@dataclass
class Engine:
    root: Path
    version: str
    source: str                 # launcher | source build | given
    association: str = ""

    @property
    def major_minor(self) -> tuple[int, int]:
        try:
            a, b = self.version.split(".")[:2]
            return int(a), int(b)
        except ValueError:
            return 0, 0

    @property
    def win64(self) -> Path:
        return self.root / "Engine" / "Binaries" / "Win64"

    @property
    def editor(self) -> Path:
        return self.win64 / "UnrealEditor.exe"

    @property
    def editor_cmd(self) -> Path:
        return self.win64 / "UnrealEditor-Cmd.exe"

    @property
    def batch_files(self) -> Path:
        return self.root / "Engine" / "Build" / "BatchFiles"

    @property
    def installed(self) -> bool:
        return (self.root / "Engine" / "Build" / "InstalledBuild.txt").exists()

    @property
    def zen_default(self) -> bool:
        return self.major_minor >= ZEN_DEFAULT_FROM

    def as_dict(self) -> dict:
        return {"root": str(self.root), "version": self.version, "source": self.source,
                "association": self.association, "installed_build": self.installed,
                "editor_found": self.editor.exists() or self.editor_cmd.exists()}


def read_build_version(root: Path) -> str | None:
    try:
        b = json.loads((root / "Engine" / "Build" / "Build.version").read_text(encoding="utf-8-sig"))
        return f"{b['MajorVersion']}.{b['MinorVersion']}.{b.get('PatchVersion', 0)}"
    except (OSError, ValueError, KeyError):
        return None


def _reg_values(hive: str, subkey: str) -> dict[str, str]:
    try:
        import winreg
    except ImportError:
        return {}
    root = {"HKCU": winreg.HKEY_CURRENT_USER, "HKLM": winreg.HKEY_LOCAL_MACHINE}[hive]
    out: dict[str, str] = {}
    try:
        with winreg.OpenKey(root, subkey) as k:
            i = 0
            while True:
                try:
                    name, val, _ = winreg.EnumValue(k, i)
                except OSError:
                    break
                out[name] = str(val)
                i += 1
    except OSError:
        pass
    return out


def _reg_subkeys(hive: str, subkey: str) -> list[str]:
    try:
        import winreg
    except ImportError:
        return []
    root = {"HKCU": winreg.HKEY_CURRENT_USER, "HKLM": winreg.HKEY_LOCAL_MACHINE}[hive]
    out = []
    try:
        with winreg.OpenKey(root, subkey) as k:
            i = 0
            while True:
                try:
                    out.append(winreg.EnumKey(k, i))
                except OSError:
                    break
                i += 1
    except OSError:
        pass
    return out


def find_engines(launcher_dat: Path | None = None, source_builds: dict[str, str] | None = None,
                 extra: list[str] | tuple = ()) -> list[Engine]:
    """Every engine we can find. Arguments override the Windows locations (tests)."""
    found: dict[str, Engine] = {}

    def add(root: Path, source: str, assoc: str = ""):
        root = Path(root)
        v = read_build_version(root)
        if not v:
            return
        key = os.path.normcase(str(root.resolve()))
        if key not in found:
            found[key] = Engine(root, v, source, assoc or ".".join(v.split(".")[:2]))

    for r in extra:
        add(Path(r), "given")
    if launcher_dat is None and os.environ.get("ProgramData"):
        launcher_dat = Path(os.environ["ProgramData"]) / "Epic" / "UnrealEngineLauncher" / "LauncherInstalled.dat"
    if launcher_dat and launcher_dat.exists():
        try:
            for it in json.loads(launcher_dat.read_text(encoding="utf-8-sig")).get("InstallationList", []):
                if str(it.get("AppName", "")).startswith("UE_"):
                    add(Path(it["InstallLocation"]), "launcher", it["AppName"][3:])
        except (OSError, ValueError, KeyError):
            pass
    if source_builds is None:
        source_builds = _reg_values("HKCU", r"Software\Epic Games\Unreal Engine\Builds")
        for ver in _reg_subkeys("HKLM", r"SOFTWARE\EpicGames\Unreal Engine"):
            d = _reg_values("HKLM", rf"SOFTWARE\EpicGames\Unreal Engine\{ver}").get("InstalledDirectory")
            if d:
                add(Path(d), "launcher", ver)
    for assoc, path in source_builds.items():
        add(Path(path), "source build", assoc)
    return sorted(found.values(), key=lambda e: e.major_minor, reverse=True)


def resolve_engine(project: "Project", engines: list[Engine]) -> Engine | None:
    a = project.association.strip()
    if a:
        for e in engines:
            if e.association.strip("{}").lower() == a.strip("{}").lower():
                return e
        for e in engines:
            if ".".join(e.version.split(".")[:2]) == a:
                return e
        return None
    for e in engines:          # empty association: project inside an engine tree (source builds)
        try:
            project.path.resolve().relative_to(e.root.resolve())
            return e
        except ValueError:
            continue
    return None


# ============================================================== project
@dataclass
class Project:
    path: Path
    name: str
    association: str
    modules: list[str]
    plugins_enabled: list[str]
    content_files: int = 0
    content_gb: float = 0.0
    maps: int = 0
    external_actor_files: int = 0      # World Partition / One File Per Actor
    scan_truncated: bool = False

    @property
    def dir(self) -> Path:
        return self.path.parent

    @property
    def cpp(self) -> bool:
        return bool(self.modules)

    @property
    def world_partition(self) -> bool:
        return self.external_actor_files > 0

    def as_dict(self) -> dict:
        d = asdict(self)
        d["path"] = str(self.path)
        d.update(cpp=self.cpp, world_partition=self.world_partition)
        return d


def read_project(uproject: Path, scan_limit: int = 500_000) -> Project:
    uproject = Path(uproject)
    if not uproject.exists():
        raise FileNotFoundError(f"no project at {uproject}")
    if uproject.is_dir():
        cands = sorted(uproject.glob("*.uproject"))
        if not cands:
            raise FileNotFoundError(f"no .uproject in {uproject}")
        uproject = cands[0]
    j = json.loads(uproject.read_text(encoding="utf-8-sig"))
    p = Project(uproject, uproject.stem, str(j.get("EngineAssociation", "")),
                [m.get("Name", "") for m in j.get("Modules", []) or []],
                [x.get("Name", "") for x in j.get("Plugins", []) or [] if x.get("Enabled", False)])
    content = uproject.parent / "Content"
    n = 0
    total = 0
    for root, dirs, files in os.walk(content):
        ext_actors = "__ExternalActors__" in Path(root).parts
        for f in files:
            n += 1
            if f.endswith(".umap"):
                p.maps += 1
            if ext_actors and f.endswith(".uasset"):
                p.external_actor_files += 1
            try:
                total += os.stat(os.path.join(root, f)).st_size
            except OSError:
                pass
        if n >= scan_limit:
            p.scan_truncated = True
            break
    p.content_files, p.content_gb = n, round(total / procs.GIB, 2)
    return p


# ============================================================== locations
def _onedrive_roots(env: dict) -> list[str]:
    return [os.path.normcase(v) for k in ("OneDrive", "OneDriveConsumer", "OneDriveCommercial")
            if (v := env.get(k))]


def location_info(path: Path, env: dict | None = None) -> dict:
    env = env if env is not None else dict(os.environ)
    p = os.path.normcase(str(Path(path).resolve()))
    od = any(p == r or p.startswith(r.rstrip("\\/") + os.sep) for r in _onedrive_roots(env)) or \
        any(part.lower().startswith("onedrive") for part in Path(path).parts)
    info: dict = {"path": str(path), "onedrive": od}
    probe = Path(path)
    while not probe.exists() and probe.parent != probe:
        probe = probe.parent
    try:
        u = shutil.disk_usage(probe)
        info.update(free_gb=round(u.free / procs.GIB, 1), total_gb=round(u.total / procs.GIB, 1))
    except OSError:
        pass
    anchor = Path(probe).resolve().anchor
    info["drive"] = anchor
    if IS_WINDOWS and anchor:
        try:
            import ctypes
            k32 = ctypes.windll.kernel32
            info["drive_type"] = {2: "removable", 3: "fixed", 4: "network", 5: "optical", 6: "ramdisk"}.get(
                k32.GetDriveTypeW(anchor), "unknown")
            fs = ctypes.create_unicode_buffer(64)
            if k32.GetVolumeInformationW(anchor, None, 0, None, None, None, fs, 64):
                info["filesystem"] = fs.value          # ReFS on Windows 11 is normally a Dev Drive
        except (AttributeError, OSError):
            pass
    return info


def dir_bytes(path: Path, max_files: int = 300_000, max_seconds: float = 15.0) -> tuple[int, bool]:
    """(bytes, complete?) - stops early on huge trees."""
    total, n, t0 = 0, 0, time.monotonic()
    for root, _dirs, files in os.walk(path):
        for f in files:
            n += 1
            try:
                total += os.stat(os.path.join(root, f)).st_size
            except OSError:
                pass
        if n >= max_files or time.monotonic() - t0 > max_seconds:
            return total, False
    return total, True


def dir_size_gb(path: Path, max_files: int = 300_000, max_seconds: float = 15.0) -> tuple[float, bool]:
    b, complete = dir_bytes(path, max_files, max_seconds)
    return round(b / procs.GIB, 2), complete


def _hkcu_env(name: str) -> str | None:
    return _reg_values("HKCU", "Environment").get(name)


def local_ddc(engine: Engine | None, project_cfg: Config | None, env: dict | None = None,
              reg_env=None, reg_editor=None) -> dict:
    """Where the local Derived Data Cache lives, and how we know."""
    env = env if env is not None else dict(os.environ)
    reg_env = reg_env if reg_env is not None else _hkcu_env
    zen = bool(engine and engine.zen_default)
    out = {"zen": zen, "custom_graph": False}
    if project_cfg is not None:
        for layer in ("project default", "project platform", "project user"):
            for sec in ("DerivedDataBackendGraph", "InstalledDerivedDataBackendGraph"):
                src = [s for s in (project_cfg.source(sec, "Local"),) if s and s.startswith(layer)]
                if src:
                    out["custom_graph"] = src[0]
    for var in (["UE-ZenDataPath"] if zen else []) + ["UE-LocalDataCachePath"]:
        v = env.get(var) or reg_env(var)
        if v and v.lower() != "none":
            out.update(path=v, how=f"environment variable {var}")
            return out
    editor_pref = reg_editor() if reg_editor else \
        _reg_values("HKCU", r"Software\Epic Games\GlobalDataCachePath").get("UE-LocalDataCachePath")
    if editor_pref:
        out.update(path=editor_pref, how="editor preference 'Global Local DDC Path' (registry)")
        return out
    la = env.get("LOCALAPPDATA")
    if la:
        common = Path(la) / "UnrealEngine" / "Common"
        out.update(path=str(common / ("Zen/Data" if zen else "DerivedDataCache")),
                   how="engine default for " + ("UE 5.4+ (Zen local store, per Epic's DDC docs)" if zen else
                                                "UE 5.0-5.3 (assumed; confirm in Editor Preferences > Derived Data)"))
    return out


# ============================================================== UBT
UBT_FILE = "BuildConfiguration.xml"


def ubt_config_files(engine: Engine | None, project: Project | None, env: dict | None = None,
                     docs: Path | None = None) -> list[tuple[str, Path]]:
    env = env if env is not None else dict(os.environ)
    out = []
    if engine:
        out.append(("engine", engine.root / "Engine" / "Saved" / "UnrealBuildTool" / UBT_FILE))
    if env.get("APPDATA"):
        out.append(("user (APPDATA)", Path(env["APPDATA"]) / "Unreal Engine" / "UnrealBuildTool" / UBT_FILE))
    d = docs if docs is not None else documents_dir()
    if d:
        out.append(("user (Documents)", d / "Unreal Engine" / "UnrealBuildTool" / UBT_FILE))
    if project:
        out.append(("project", project.dir / "Saved" / "UnrealBuildTool" / UBT_FILE))
    return out


def read_ubt(files: list[tuple[str, Path]]) -> dict:
    """Settings from every BuildConfiguration.xml that exists: {"Section.Key": {"value", "file"}}."""
    settings: dict[str, dict] = {}
    seen = []
    for label, path in files:
        if not path.exists():
            continue
        try:
            root = ET.parse(path).getroot()
        except (ET.ParseError, OSError) as e:
            seen.append({"file": str(path), "layer": label, "error": str(e)})
            continue
        seen.append({"file": str(path), "layer": label})
        for sec in root:
            for item in sec:
                key = f"{sec.tag.split('}')[-1]}.{item.tag.split('}')[-1]}"
                settings[key] = {"value": (item.text or "").strip(), "file": str(path)}
    return {"files": seen, "settings": settings}


_UBT_PATTERNS = {
    "cores": re.compile(r"\((\d+) physical cores, (\d+) logical cores\)"),
    "executing_up_to": re.compile(r"Executing up to (\d+) processes"),
    "memory_limited_to": re.compile(r"limiting max parallel actions to (\d+)", re.I),
    "actions": re.compile(r"Building (\d+) action", re.I),
    "ubt_seconds": re.compile(r"Total execution time: ([\d.]+) seconds"),
    "commandlet_seconds": re.compile(r"Execution of commandlet took:\s+([\d.]+) seconds"),
    "summary": re.compile(r"(Success|Failure) - (\d+) error\(s\), (\d+) warning\(s\)"),
}


def parse_tool_output(text: str) -> dict:
    """What UBT and UE commandlets report about their own run (parallelism, time, errors)."""
    out: dict = {}
    for k, rx in _UBT_PATTERNS.items():
        m = None
        for m in rx.finditer(text):
            pass
        if m:
            g = m.groups()
            out[k] = [float(x) if re.fullmatch(r"[\d.]+", x) else x for x in g] if len(g) > 1 else \
                (float(g[0]) if re.fullmatch(r"[\d.]+", g[0]) else g[0])
    return out


# ============================================================== logs
LOG_PATTERNS = {
    # Heuristics: UE's wording differs between versions. Counts point at a problem; they do not prove one.
    "gpu_crash": r"GPU crashed or D3D Device Removed|DXGI_ERROR_DEVICE_(?:REMOVED|HUNG|RESET)",
    "vram_exhausted": r"out of video memory|video memory has been exhausted|OUT_OF_MEMORY",
    "ram_exhausted": r"ran out of memory|out of memory allocating",
    "streaming_over_budget": r"streaming pool.{0,40}over|over.{0,20}streaming pool",
    "vsm_overflow": r"virtual shadow map.{0,60}(?:overflow|out of)",
    "shader_errors": r"LogShaderCompilers: Error",
    "shader_warnings": r"LogShaderCompilers: Warning",
    "d3d12_errors": r"LogD3D12RHI: Error",
    "ensures": r"Ensure condition failed|Assertion failed",
}
_SHADERS_LEFT = re.compile(r"Shaders left to compile (\d+)")


def scan_log(path: Path) -> dict:
    counts = {k: 0 for k in LOG_PATTERNS}
    rx = {k: re.compile(v, re.I) for k, v in LOG_PATTERNS.items()}
    max_left = 0
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            for line in fh:
                for k, r in rx.items():
                    if r.search(line):
                        counts[k] += 1
                m = _SHADERS_LEFT.search(line)
                if m:
                    max_left = max(max_left, int(m.group(1)))
    except OSError as e:
        return {"file": str(path), "error": str(e)}
    return {"file": str(path), "counts": counts, "max_shaders_queued": max_left}


def project_logs(project_dir: Path, last: int = 5, since: float | None = None) -> list[Path]:
    d = Path(project_dir) / "Saved" / "Logs"
    if not d.is_dir():
        return []
    files = sorted(d.glob("*.log"), key=lambda p: p.stat().st_mtime, reverse=True)
    if since is not None:
        files = [f for f in files if f.stat().st_mtime >= since - 1]
    return files[:last]


# ============================================================== machine + audit
@dataclass
class Machine:
    name: str
    threads: int
    ram_gb: float | None
    vram_gb: float | None
    ram_channels: int | None = None


LAPTOP = Machine("Lenovo LOQ 15AHP11 (Ryzen 7 250, 16 GB DDR5, RTX 5050 8 GB)", 16, 16.0, 8.0, 1)
DESKTOP = Machine("Desktop (Ryzen 5 5600, 32 GB DDR4, RX 6700 XT 12 GB)", 12, 32.0, 12.0, 2)


def detect_machine(backend=None, ram_channels: int | None = None) -> Machine:
    m = procs.memory_status()
    vram = None
    if backend is not None:
        try:
            vram = round(backend.identity().memory_total_mib / 1024, 1)
        except Exception:  # noqa: BLE001
            vram = None
    import platform
    return Machine(platform.node() or "this machine", os.cpu_count() or 1,
                   round(m.phys_total_gb, 1) if m.phys_total_gb else None, vram, ram_channels)


def predict_shader_workers(cfg: Config, threads: int) -> dict:
    """ShaderCompileWorker count UE should start, from [DevOptions.Shaders].

    Rule as reported from the UE5 source on Epic's forums: above
    ShaderCompilerCoreCountThreshold logical cores, PercentageUnusedShaderCompilingThreads
    of them are kept free; at or below it, NumUnusedShaderCompilingThreads are.
    A prediction: `apex ue5 tune` counts the real processes."""
    s = "DevOptions.Shaders"
    allow = _bool(cfg.get(s, "bAllowCompilingThroughWorkers"), True)
    unused_n = _int(cfg.get(s, "NumUnusedShaderCompilingThreads"), 3)
    thresh = _int(cfg.get(s, "ShaderCompilerCoreCountThreshold"), 12)
    pct = _int(cfg.get(s, "PercentageUnusedShaderCompilingThreads"), 50)
    if not allow:
        return {"workers": 0, "rule": "bAllowCompilingThroughWorkers=False: shaders compile inside the editor",
                "inputs": {}}
    if threads > thresh:
        unused, rule = int(threads * pct / 100), f"{threads} threads > threshold {thresh}: keep {pct}% free"
    else:
        unused, rule = unused_n, f"{threads} threads <= threshold {thresh}: keep {unused_n} free"
    return {"workers": max(1, threads - unused), "rule": rule,
            "inputs": {"NumUnusedShaderCompilingThreads": unused_n, "ShaderCompilerCoreCountThreshold": thresh,
                       "PercentageUnusedShaderCompilingThreads": pct},
            "sources": {k: cfg.source(s, k) for k in ("NumUnusedShaderCompilingThreads",
                                                       "ShaderCompilerCoreCountThreshold",
                                                       "PercentageUnusedShaderCompilingThreads")}}


def workers_overrides(n: int, threads: int) -> dict[str, str]:
    """Overrides that give exactly ``n`` workers: raise the threshold above the thread count so
    the fixed 'keep N free' rule applies, then keep threads-n free (no rounding involved)."""
    n = max(1, min(n, threads))
    return {"Engine:[DevOptions.Shaders]:ShaderCompilerCoreCountThreshold": str(max(threads, 12) * 4),
            "Engine:[DevOptions.Shaders]:NumUnusedShaderCompilingThreads": str(threads - n)}


@dataclass
class Finding:
    id: str
    severity: str                 # high | medium | low | info | good
    area: str
    title: str
    detail: str
    action: str = ""
    measure: str = ""             # the benchmark that proves or disproves it
    evidence: dict = field(default_factory=dict)


SEVERITY_ORDER = {"high": 0, "medium": 1, "low": 2, "info": 3, "good": 4}


@dataclass
class Context:
    project: Project
    engine: Engine | None
    machine: Machine
    engine_cfg: Config
    editor_user_cfg: Config
    startup_cvars: Config | None
    ddc: dict
    locations: dict
    ubt: dict
    pagefile: dict | None = None
    windows_build: int | None = None


def read_pagefile() -> dict | None:
    if not IS_WINDOWS:
        return None
    from . import winsys
    try:
        return winsys.powershell_json(
            "$cs = Get-CimInstance Win32_ComputerSystem; "
            "$u = @(Get-CimInstance Win32_PageFileUsage | Select-Object Name,AllocatedBaseSize,CurrentUsage,PeakUsage); "
            "[pscustomobject]@{automatic=$cs.AutomaticManagedPagefile; files=$u}", timeout=40)
    except Exception:  # noqa: BLE001
        return None


def windows_build() -> int | None:
    if not IS_WINDOWS:
        return None
    import sys
    return sys.getwindowsversion().build


def gather(project_path: Path, engine_root: str | None = None, machine: Machine | None = None, backend=None,
           env: dict | None = None, engines: list[Engine] | None = None, measure_ddc: bool = True) -> Context:
    project = read_project(project_path)
    if engines is None:
        engines = find_engines(extra=[engine_root] if engine_root else ())
    engine = None
    if engine_root:
        engine = next((e for e in engines if Path(e.root).resolve() == Path(engine_root).resolve()), None)
    engine = engine or resolve_engine(project, engines)
    machine = machine or detect_machine(backend)
    root = engine.root if engine else None
    engine_cfg = load_config(config_layers(root, project.dir, "Engine", env=env))
    editor_cfg = load_config(config_layers(root, project.dir, "EditorPerProjectUserSettings", env=env))
    startup = load_config([("engine ConsoleVariables.ini", root / "Engine" / "Config" / "ConsoleVariables.ini")]) \
        if root else None
    ddc = local_ddc(engine, engine_cfg, env)
    locs = {"project": location_info(project.dir, env)}
    if ddc.get("path"):
        locs["ddc"] = location_info(Path(ddc["path"]), env)
        if measure_ddc and Path(ddc["path"]).is_dir():
            ddc["size_gb"], ddc["size_complete"] = dir_size_gb(Path(ddc["path"]))
    ubt = read_ubt(ubt_config_files(engine, project, env)) if project.cpp else {"files": [], "settings": {}}
    return Context(project, engine, machine, engine_cfg, editor_cfg, startup, ddc, locs, ubt,
                   read_pagefile(), windows_build())


DEBUG_CVARS = {
    "r.ShaderDevelopmentMode": (lambda v: v not in ("0", ""), "extra shader debugging and retry prompts"),
    "r.DumpShaderDebugInfo": (lambda v: v not in ("0", ""),
                              "writes the source and debug files of every compiled shader to Saved/ShaderDebugInfo "
                              "(slow, can reach many GB)"),
    "r.Shaders.Symbols": (lambda v: v not in ("0", ""), "generates and writes symbols for every shader"),
    "r.Shaders.KeepDebugInfo": (lambda v: v not in ("0", ""), "keeps debug info in every shader"),
    "r.Shaders.Optimize": (lambda v: v == "0",
                           "turns shader optimisation off: compiles a little faster, but every shader runs slower, "
                           "so editor and PIE frame rates understate the GPU"),
}


def audit(c: Context) -> list[Finding]:
    f: list[Finding] = []
    m, p = c.machine, c.project

    # ---- engine found?
    if c.engine is None:
        f.append(Finding("engine-not-found", "medium", "setup", "Engine for this project not found",
                         f"EngineAssociation is '{p.association}'. Without the engine, engine defaults (BaseEngine.ini) "
                         "cannot be read, so only project and user settings are audited.",
                         "Pass --engine with the engine folder (the one that contains Engine\\).", ""))

    # ---- shader compile workers
    pred = predict_shader_workers(c.engine_cfg, m.threads)
    if pred["workers"]:
        desk = predict_shader_workers(c.engine_cfg, DESKTOP.threads)
        unused = m.threads - pred["workers"]
        detail = (f"Predicted {pred['workers']} ShaderCompileWorkers on {m.threads} threads ({pred['rule']}). "
                  f"With the same settings the {DESKTOP.threads}-thread desktop would run {desk['workers']}. ")
        if unused > 3:
            mem = ""
            if m.ram_gb and m.ram_gb <= 16:
                mem = (f" On {m.ram_gb:g} GB of RAM, more workers can push memory use past RAM; the tune measures "
                       "peak commit and the page-file effect, so a variant that pages loses on time.")
            f.append(Finding(
                "shader-workers", "medium", "shader compile",
                f"Shader compilation leaves {unused} of {m.threads} threads idle",
                detail + "Shader compiles are CPU-bound and run for hours on a large project, so idle threads are "
                "lost time." + mem,
                f"Measure, then keep the winner: apex ue5 tune --project ... --workers "
                f"{pred['workers']},{m.threads - 3},{m.threads - 2} --cold-ddc D:\\APEX-DDC-test",
                "ue5_ddc_fill_cold (seconds; lower is better), plus observed worker count and peak commit",
                {"prediction": pred, "desktop_prediction": desk["workers"]}))
        else:
            f.append(Finding("shader-workers", "good", "shader compile",
                             f"Shader compilation uses {pred['workers']} of {m.threads} threads", detail,
                             evidence={"prediction": pred}))

    # ---- debug shader settings left on
    for name, (bad, why) in DEBUG_CVARS.items():
        v, src = cvar(c.engine_cfg, c.startup_cvars, name)
        if v is not None and bad(v.strip()):
            f.append(Finding(f"cvar-{name}", "medium", "shader compile", f"{name}={v} is set",
                             f"{why[0].upper()}{why[1:]}. Set in {src}.",
                             "Remove the line (or set it back) unless you are debugging shaders right now.",
                             "ue5_ddc_fill_cold and editor frame time", {"value": v, "source": src}))

    # ---- shader formats (cook work) and RHI
    sec = "/Script/WindowsTargetPlatform.WindowsTargetSettings"
    fmts = [x for k in ("D3D12TargetedShaderFormats", "D3D11TargetedShaderFormats", "VulkanTargetedShaderFormats")
            for x in c.engine_cfg.get_list(sec, k)]
    if len(fmts) > 1:
        f.append(Finding("shader-formats", "medium", "cook",
                         f"Cooking compiles every shader for {len(fmts)} formats: {', '.join(fmts)}",
                         "Each targeted shader format is a separate full set of shaders in every cook. Nanite, "
                         "Lumen and Virtual Shadow Maps need DX12 SM6 on Windows anyway. Removing formats you do "
                         "not ship cuts cook shader work roughly in proportion; it also drops those GPUs/APIs from "
                         "the packaged game, so it is a product decision.",
                         "Project Settings > Platforms > Windows > Targeted RHIs (this is a project file: APEX "
                         "never changes it).", "ue5_cook (seconds) before and after", {"formats": fmts}))
    rhi = c.engine_cfg.get(sec, "DefaultGraphicsRHI")
    if rhi and "DX12" not in rhi.upper() and "DEFAULT" not in rhi.upper():
        f.append(Finding("rhi", "info", "rendering", f"Default RHI is {rhi}",
                         "Nanite, Virtual Shadow Maps and hardware ray tracing need DirectX 12 (SM6) on Windows; "
                         "other RHIs fall back.", "Use DX12 unless you have a reason not to.", "",
                         {"DefaultGraphicsRHI": rhi}))

    # ---- rendering features that cost compile time and VRAM
    rt, rt_src = cvar(c.engine_cfg, c.startup_cvars, "r.RayTracing")
    hwl, _ = cvar(c.engine_cfg, c.startup_cvars, "r.Lumen.HardwareRayTracing")
    if _bool(rt, False):
        f.append(Finding("ray-tracing", "info", "rendering", "Hardware ray tracing support is on (r.RayTracing)",
                         "Adds ray-tracing shader permutations (more compile work and DDC) and acceleration "
                         f"structures in VRAM ({m.vram_gb or '?'} GB here). Hardware Lumen "
                         f"{'is' if _bool(hwl, False) else 'is not'} enabled. If you use only Software Lumen, "
                         "measure with it off.", "Project Settings > Rendering > Hardware Ray Tracing.",
                         "ue5_ddc_fill_cold seconds and VRAM in the dashboard", {"source": rt_src}))
    sl, sl_src = cvar(c.engine_cfg, c.startup_cvars, "r.AllowStaticLighting")
    if _bool(sl, True) and c.engine_cfg.get("/Script/Engine.RendererSettings", "r.DynamicGlobalIlluminationMethod") \
            in ("1", "Lumen"):
        f.append(Finding("static-lighting", "info", "shader compile",
                         "Static lighting is allowed in a Lumen project",
                         "With Lumen as the global illumination method and no baked lighting, 'Allow Static "
                         "Lighting' only adds shader permutations.",
                         "If no level uses baked lighting: Project Settings > Rendering > Allow Static Lighting off.",
                         "ue5_ddc_fill_cold seconds", {"source": sl_src}))

    # ---- GPU memory budget (8 GB vs the desktop's 12 GB)
    pool, pool_src = cvar(c.engine_cfg, c.startup_cvars, "r.Streaming.PoolSize")
    if m.vram_gb and m.vram_gb < 12:
        txt = (f"{m.vram_gb:g} GB of VRAM (the desktop has 12). A large open world is where this shows: texture "
               "streaming, Nanite streaming, Virtual Shadow Map pages, Lumen and the editor itself share it. ")
        if pool:
            share = _int(pool, 0) / 1024 / m.vram_gb
            txt += f"r.Streaming.PoolSize={pool} MB is set ({share:.0%} of VRAM) in {pool_src}. "
            sev = "medium" if share > 0.5 else "info"
        else:
            txt += "The texture pool is the engine/scalability default. "
            sev = "info"
        f.append(Finding("vram-budget", sev, "gpu memory", f"VRAM budget: {m.vram_gb:g} GB", txt +
                         "Over-budget streaming shows as blurry textures, not as an error.",
                         "Watch 'stat streaming' in PIE on your heaviest area. 'apex ue5 logs' counts the "
                         "over-budget and out-of-memory lines UE wrote.",
                         "ue5 logs counts; VRAM peak in the dashboard", {"r.Streaming.PoolSize": pool}))

    # ---- RAM capacity and page file
    if m.ram_gb and m.ram_gb < 30:
        f.append(Finding("ram-capacity", "high" if m.ram_gb <= 16 else "medium", "memory",
                         f"{m.ram_gb:g} GB RAM for UE5 development (Epic recommends 32 GB)",
                         "The editor with a large World Partition map, plus one ShaderCompileWorker per thread, "
                         "plus cooking, regularly needs more than 16 GB; the rest goes to the page file. "
                         + ("This machine's RAM is also single-channel: half the bandwidth of two modules. "
                            if m.ram_channels == 1 else "")
                         + "For UE work this is likely to matter more than any GPU tuning.",
                         "2x16 GB (matched pair, DDR5-5600 SODIMM) gives 32 GB and dual-channel. Check the "
                         "measured peak commit in tune/bench results first.",
                         "peak_commit_gb and overcommitted samples in every ue5 run",
                         {"ram_gb": m.ram_gb, "channels": m.ram_channels}))
    if c.pagefile is not None:
        files = c.pagefile.get("files") or []
        files = files if isinstance(files, list) else [files]
        if not files and not c.pagefile.get("automatic"):
            f.append(Finding("pagefile-off", "high", "memory", "No page file",
                             "When commit reaches RAM, Windows ends processes or allocation fails: shader compiles "
                             "and cooks then crash instead of slowing down.",
                             "System Properties > Advanced > Performance > Virtual memory: System managed size.",
                             "", c.pagefile))
        elif files and m.ram_gb:
            peak = sum(float(x.get("PeakUsage") or 0) for x in files) / 1024
            if peak > 0.25 * m.ram_gb:
                f.append(Finding("pagefile-peak", "medium", "memory",
                                 f"The page file has held {peak:.1f} GB since boot",
                                 "Measured evidence of RAM pressure: that much did not fit in RAM.", "",
                                 "", c.pagefile))

    # ---- where things live
    for what, info in c.locations.items():
        label = {"project": "Project", "ddc": "Local DDC"}.get(what, what)
        if info.get("onedrive"):
            f.append(Finding(f"{what}-onedrive", "high", "storage", f"{label} is inside OneDrive",
                             "OneDrive uploads every write to Intermediate, Saved and the DDC, and Files On-Demand "
                             "placeholders stall the editor while files download. Documents is often redirected "
                             "to OneDrive on Windows 11 without anyone choosing it.",
                             f"Move it to a plain folder such as C:\\UE\\ (path: {info['path']}).",
                             "ue5_editor_open and ue5_cook seconds", info))
        if info.get("drive_type") in ("network", "removable"):
            f.append(Finding(f"{what}-drive", "high", "storage", f"{label} is on a {info['drive_type']} drive",
                             "Every asset load and DDC hit goes over that link.", "Move it to the internal NVMe SSD.",
                             "ue5_editor_open seconds", info))
        free = info.get("free_gb")
        if free is not None and free < 50:
            f.append(Finding(f"{what}-space", "high" if free < 20 else "medium", "storage",
                             f"{label} drive has {free:g} GB free",
                             "Shader caches, cooked output and Intermediate grow by tens of GB on a large project; "
                             "SSDs also slow down when nearly full.", "Free space or move the DDC to another drive.",
                             "", info))
    pinfo = c.locations.get("project", {})
    if pinfo.get("filesystem") == "ReFS":
        f.append(Finding("dev-drive", "good", "storage", "Project is on ReFS (normally a Windows Dev Drive)",
                         "Dev Drive keeps Defender on in performance mode.", evidence=pinfo))
    elif IS_WINDOWS and (c.windows_build or 0) >= 22621 and pinfo.get("drive_type") == "fixed":
        f.append(Finding("dev-drive", "info", "storage", "A Windows Dev Drive is an option for the project and DDC",
                         "Dev Drive is Microsoft's ReFS volume for build- and file-heavy folders. Defender stays on "
                         "(performance mode, asynchronous scanning); no exclusions, no security switched off. It can "
                         "be a VHDX file, so it is reversible.",
                         "Settings > System > Storage > Disks & volumes > Create Dev Drive (50 GB minimum), move the "
                         "project there, keep it only if the benchmarks improve.",
                         "ue5_editor_open, ue5_cook, ue5_cpp_rebuild seconds before and after", pinfo))
    if c.ddc.get("custom_graph"):
        f.append(Finding("ddc-custom", "info", "storage", "Project defines its own DDC graph",
                         f"{c.ddc['custom_graph']}. The local DDC path shown may not be the one in use.", "", "", c.ddc))

    # ---- UBT (C++ projects)
    if p.cpp:
        s = c.ubt["settings"]
        unity = s.get("BuildConfiguration.bUseUnityBuild", {}).get("value")
        if unity is not None and not _bool(unity, True):
            f.append(Finding("ubt-unity", "medium", "c++ build", "Unity builds are off",
                             f"bUseUnityBuild=false in {s['BuildConfiguration.bUseUnityBuild']['file']}: full "
                             "rebuilds compile every file separately, which is much slower.",
                             "Remove it unless you are checking include hygiene.", "ue5_cpp_rebuild seconds", s))
        for key in ("BuildConfiguration.MaxParallelActions", "ParallelExecutor.MaxProcessorCount"):
            v = s.get(key, {}).get("value")
            if v and 0 < _int(v, 0) < m.threads // 2:
                f.append(Finding("ubt-cap", "low", "c++ build", f"{key.split('.')[1]}={v} caps C++ compiles",
                                 f"Set in {s[key]['file']}; this machine has {m.threads} threads.",
                                 "Remove the cap, or measure a higher value.", "ue5_cpp_rebuild seconds", s))
        mult = s.get("ParallelExecutor.ProcessorCountMultiplier", {}).get("value")
        if mult and float(mult or 1) > 1 and m.ram_gb and m.ram_gb <= 16:
            f.append(Finding("ubt-multiplier", "low", "c++ build", f"ProcessorCountMultiplier={mult} on 16 GB",
                             "More compiler processes than threads uses more RAM per build; on 16 GB this can page.",
                             "Measure with 1.", "ue5_cpp_rebuild seconds and peak commit", s))
        if not c.ubt["files"]:
            f.append(Finding("ubt-default", "info", "c++ build", "UnrealBuildTool runs with its defaults",
                             "No BuildConfiguration.xml found. UBT picks the number of compile processes from "
                             "cores and free memory; ue5_cpp_rebuild records what it chose from its own output.",
                             "", "ue5_cpp_rebuild details.tool"))

    # ---- editor throttling (shared CPU/GPU cooling)
    thr = c.editor_user_cfg.get("/Script/UnrealEd.EditorPerformanceSettings", "bThrottleCPUWhenNotForeground")
    if thr is not None and not _bool(thr, True):
        f.append(Finding("editor-throttle", "low", "editor", "'Use Less CPU when in Background' is off",
                         "The editor keeps rendering at full rate while you compile, cook or play something else. "
                         "On this laptop the CPU and GPU share one cooling system and power budget.",
                         "Editor Preferences > Performance > Use Less CPU when in Background.", "",
                         {"source": c.editor_user_cfg.source("/Script/UnrealEd.EditorPerformanceSettings",
                                                             "bThrottleCPUWhenNotForeground")}))

    # ---- project scale (context for everything above)
    f.append(Finding("project-scale", "info", "project", f"{p.name}: {p.content_files:,} content files, "
                     f"{p.content_gb:g} GB, {p.maps} maps",
                     ("World Partition (One File Per Actor) in use: "
                      f"{p.external_actor_files:,} external actor files. " if p.world_partition else "") +
                     ("C++ project" if p.cpp else "Blueprint-only project") +
                     (f"; engine {c.engine.version} ({c.engine.source})" if c.engine else "") +
                     (" (content scan stopped early)" if p.scan_truncated else "") + ".", evidence=p.as_dict()))
    f.sort(key=lambda x: SEVERITY_ORDER.get(x.severity, 9))
    return f


def audit_markdown(c: Context, findings: list[Finding]) -> str:
    icon = {"high": "HIGH", "medium": "MED", "low": "LOW", "info": "info", "good": "ok"}
    lines = [f"# UE5 pipeline audit: {c.project.name}", "",
             f"Machine: {c.machine.name} - {c.machine.threads} threads, {c.machine.ram_gb or '?'} GB RAM, "
             f"{c.machine.vram_gb or '?'} GB VRAM", "Engine: " +
             (f"{c.engine.version} at {c.engine.root}" if c.engine else "not found"),
             f"Local DDC: {c.ddc.get('path', '?')} ({c.ddc.get('how', '?')})"
             + (f", {c.ddc['size_gb']} GB{'' if c.ddc.get('size_complete') else '+'}" if 'size_gb' in c.ddc else ""),
             "", "Nothing was changed. Each finding names the measurement that would prove it.", ""]
    for x in findings:
        lines += [f"## [{icon.get(x.severity, x.severity)}] {x.title}", "", x.detail]
        if x.action:
            lines += ["", f"**Action:** {x.action}"]
        if x.measure:
            lines += [f"**Measure:** {x.measure}"]
        lines.append("")
    return "\n".join(lines)


# ============================================================== workload
class UnrealWorkload(TimedCommandWorkload):
    """A timed UE command with the context needed to explain the time: how many shader
    workers / compiler processes really ran, peak memory commit, what UBT or the commandlet
    reported, and what the project log says. Lower is better.

    ``ini`` adds ``-ini:`` overrides (experiments never edit files). ``cold_ddc`` points the
    local DDC at a fresh folder for this run, and the run is marked invalid if that folder
    stays empty (the engine ignored the override, so the run was not cold).
    """

    def __init__(self, name, command, timeout=14400, cwd=None, env=None, ini=None, cold_ddc=None, project=None,
                 interval=2.0, keep_cold=False, probe=None, mem=None):
        super().__init__(name, command, timeout, cwd)
        self.env, self.ini, self.cold_ddc, self.project = dict(env or {}), dict(ini or {}), cold_ddc, project
        self.interval, self.keep_cold = interval, keep_cold
        self.probe, self.mem = probe or procs.list_processes, mem or procs.memory_status

    def full_command(self, cold_dir: Path | None = None) -> list[str]:
        cmd = list(self.command) + ini_args(self.ini)
        if cold_dir is not None:
            cmd.append(f"-LocalDataCachePath={cold_dir}")
        return cmd

    def run(self, ctx: RunContext) -> WorkloadResult:
        import subprocess
        before = self.probe()
        busy = {"UnrealEditor": procs.count(["UnrealEditor"], before)[0],
                "zenserver": procs.count(["zenserver"], before)[0]}
        env = dict(os.environ)
        env.update(self.env)
        cold_dir = None
        if self.cold_ddc:
            if busy["UnrealEditor"] or busy["zenserver"]:
                return self._result(None, valid=False, error="a cold-DDC run needs every Unreal Editor and "
                                    "zenserver closed first (they hold the DDC open)", details={"busy": busy})
            cold_dir = Path(self.cold_ddc) / f"{self.name}-{dt.datetime.now():%Y%m%d-%H%M%S}"
            cold_dir.mkdir(parents=True, exist_ok=True)
            env["UE-LocalDataCachePath"] = str(cold_dir)
        cmd = self.full_command(cold_dir)
        t_start = time.time()
        t0 = time.perf_counter()
        with procs.Sampler({"shader_workers": list(SCW), "compilers": list(COMPILERS),
                            "unreal": ["UnrealEditor", "UnrealEditor-Cmd"]},
                           interval=self.interval, probe=self.probe, mem=self.mem) as s:
            try:
                p = subprocess.run(cmd, capture_output=True, text=True, timeout=self.timeout, env=env,
                                   cwd=self.cwd or str(ctx.workdir), encoding="utf-8", errors="replace")
                code, out, err = p.returncode, p.stdout or "", p.stderr or ""
            except subprocess.TimeoutExpired:
                code, out, err = -9, "", f"timed out after {self.timeout} s"
            except OSError as e:
                code, out, err = -1, "", str(e)
        el = time.perf_counter() - t0
        details = {"exit_code": code, "command": cmd, "ini": self.ini, "sampler": s.result.as_dict(),
                   "tool": parse_tool_output(out + "\n" + err),
                   "other_editor_running": bool(busy["UnrealEditor"])}
        if self.project:
            details["logs"] = [scan_log(x) for x in project_logs(Path(self.project).parent
                                                                 if str(self.project).endswith(".uproject")
                                                                 else Path(self.project), last=2, since=t_start)]
        if cold_dir is not None:
            filled, _ = dir_bytes(cold_dir, max_seconds=30)
            details["cold_ddc_mb"] = round(filled / 2 ** 20, 1)
            if not self.keep_cold and cold_dir.resolve().parent == Path(self.cold_ddc).resolve():
                shutil.rmtree(cold_dir, ignore_errors=True)
            if filled < 2 ** 20 and code == 0:
                return self._result(None, valid=False, details=details,
                                    error="the cold DDC folder stayed empty: this engine ignored the override, so "
                                          "the run used your normal (warm) DDC and is not a cold measurement")
        if code != 0:
            return self._result(None, valid=False, details=details,
                                error=f"exit {code}: {(err or out).strip()[-300:]}")
        return self._result(round(el, 2), details=details)


def workload_from_spec(spec: dict) -> UnrealWorkload:
    return UnrealWorkload(spec["name"], spec["command"], spec.get("timeout", 14400), spec.get("cwd"),
                          spec.get("env"), spec.get("ini"), spec.get("cold_ddc"), spec.get("project"),
                          spec.get("interval", 2.0), spec.get("keep_cold", False))


# ============================================================== bench suite
WORKLOADS = ("editor_open", "ddc_fill_cold", "cook", "cpp_rebuild")


def bench_specs(engine: Engine, project: Project, map_path: str | None = None, cold_ddc: str | None = None,
                cook_maps: list[str] | None = None, include=WORKLOADS) -> list[dict]:
    up = str(project.path)
    common = ["-unattended", "-nop4", "-nosplash"]
    out = []
    if "editor_open" in include:
        out.append({"type": "unreal", "name": "ue5_editor_open", "project": up, "timeout": 7200,
                    "command": [str(engine.editor), up] + ([map_path] if map_path else []) +
                               ["-ExecCmds=QUIT_EDITOR", "-nosplash"],
                    "_what": "launch to the editor accepting commands with the map loaded, then quit "
                             "(asynchronous shader compiles may still be queued)"})
    if "ddc_fill_cold" in include and cold_ddc:
        out.append({"type": "unreal", "name": "ue5_ddc_fill_cold", "project": up, "timeout": 6 * 3600,
                    "cold_ddc": cold_ddc,
                    "command": [str(engine.editor_cmd), up, "-run=DerivedDataCache", "-fill"] + common,
                    "_what": "every shader and derived asset built from nothing: the shader-worker benchmark"})
    if "cook" in include:
        maps = [f"-map={'+'.join(cook_maps)}"] if cook_maps else []
        out.append({"type": "unreal", "name": "ue5_cook", "project": up, "timeout": 6 * 3600,
                    "command": [str(engine.editor_cmd), up, "-run=cook", "-targetplatform=Windows"] + maps + common,
                    "_what": "full cook for Windows with the normal (warm) DDC"})
    if "cpp_rebuild" in include and project.cpp:
        out.append({"type": "unreal", "name": "ue5_cpp_rebuild", "project": up, "timeout": 4 * 3600,
                    "command": [str(engine.batch_files / "Rebuild.bat"), f"{project.name}Editor", "Win64",
                                "Development", f"-Project={up}", "-WaitMutex"],
                    "_what": "clean rebuild of the project's C++ modules (the engine itself is prebuilt)"})
    return out


def bench_suite(engine: Engine, project: Project, **kw) -> dict:
    return {"_comment": f"APEX UE5 suite for {project.name} (engine {engine.version}). Run: python -m apex lab run "
                        "--suite <this file> --label loq-stock. Use it as --plan for 'apex profile compare --goal "
                        "max_ue5' to find the best CPU/GPU profile for UE work. The same file runs on the desktop "
                        "(folders are ignored when comparing machines).",
            "workloads": bench_specs(engine, project, **kw)}


# ============================================================== tune
def run_tune(spec: dict, variants: dict[str, dict], reps: int, outdir: Path, make=None, log=print) -> dict:
    """Interleaved runs (A B C, B C A, C A B, ...) so heat soak and background load hit every
    variant equally. ``variants[name] = {"overrides": {...}, "expect_workers": n | None}``;
    'stock' must be one of them (no overrides)."""
    outdir.mkdir(parents=True, exist_ok=True)
    make = make or workload_from_spec
    names = list(variants)
    runs = []
    for r in range(reps):
        k = r % len(names)
        for name in names[k:] + names[:k]:
            s = {**spec, "ini": {**spec.get("ini", {}), **variants[name]["overrides"]}}
            res = make(s).run(RunContext(None, outdir))
            d = res.as_dict()
            runs.append({"variant": name, "rep": r, "result": d})
            obs = (d.get("details", {}).get("sampler", {}).get("groups", {}).get("shader_workers", {}) or {}).get("max")
            log(f"[tune] {name:<12} rep {r + 1}/{reps}: "
                + (f"{d['value']:.1f} s" if d["value"] is not None else f"FAILED ({d.get('error')})")
                + (f", {obs} shader workers seen" if obs is not None else ""))
            (outdir / "runs.json").write_text(json.dumps(runs, indent=2, default=str))   # never lose a run
    return {"spec": spec, "variants": variants, "reps": reps, "runs": runs,
            "summary": summarise_tune(runs, variants)}


def summarise_tune(runs: list[dict], variants: dict[str, dict]) -> dict:
    per: dict[str, dict] = {}
    for name in variants:
        rs = [x["result"] for x in runs if x["variant"] == name]
        vals = [x["value"] for x in rs if x["valid"] and x["value"] is not None]
        seen = [x["details"]["sampler"]["groups"]["shader_workers"]["max"] for x in rs
                if x.get("details", {}).get("sampler")]
        commit = [x["details"]["sampler"].get("peak_commit_gb") for x in rs if x.get("details", {}).get("sampler")]
        commit = [c for c in commit if c is not None]
        over = sum(1 for x in rs if (x.get("details", {}).get("sampler") or {}).get("overcommitted_samples"))
        per[name] = {"n": len(vals), "failed": len(rs) - len(vals),
                     "mean": round(statistics.fmean(vals), 2) if vals else None,
                     "sd": round(statistics.stdev(vals), 2) if len(vals) > 1 else 0.0,
                     "workers_expected": variants[name].get("expect_workers"),
                     "workers_seen": int(statistics.median(seen)) if seen else None,
                     "peak_commit_gb": max(commit) if commit else None, "runs_over_ram": over,
                     "overrides": variants[name]["overrides"]}
    st = per.get("stock", {})
    for name, v in per.items():
        if name == "stock" or v["mean"] is None or not st.get("mean"):
            continue
        v["delta_pct"] = round((v["mean"] - st["mean"]) / st["mean"] * 100, 2)
        v["significant"] = abs(v["mean"] - st["mean"]) > 2 * math.hypot(v["sd"] or 0, st.get("sd") or 0)
        took = True
        if v["workers_expected"] is not None and v["workers_seen"] is not None and st.get("workers_seen") is not None:
            took = not (v["workers_seen"] == st["workers_seen"] and v["workers_expected"] != st.get("workers_expected"))
        v["took_effect"] = took
    cands = [(n, v) for n, v in per.items() if n != "stock" and v.get("took_effect") and v.get("significant")
             and (v.get("delta_pct") or 0) < 0 and v["failed"] == 0 and v["n"] >= 2]
    winner = min(cands, key=lambda kv: kv[1]["mean"])[0] if cands else None
    not_applied = [n for n, v in per.items() if v.get("took_effect") is False]
    if winner:
        verdict = f"{winner} is {abs(per[winner]['delta_pct']):.1f}% faster than stock, beyond run-to-run noise."
    elif not st.get("mean"):
        verdict = "Stock produced no valid run, so nothing can be compared."
    else:
        slower = [n for n, v in per.items() if n != "stock" and v.get("took_effect") is not False
                  and v.get("significant") and (v.get("delta_pct") or 0) > 0]
        if slower:
            verdict = f"No variant was faster than stock; {', '.join(slower)} measured slower. Keep stock."
            paged = [n for n in slower if per[n]["runs_over_ram"]]
            if paged and not st.get("runs_over_ram"):
                verdict += (f" Memory commit went past physical RAM in the {', '.join(paged)} runs (page file in use) "
                            "but not in stock: RAM, not threads, is the limit here, so these variants may win "
                            "after a RAM upgrade.")
        else:
            verdict = "No variant beat stock by more than the run-to-run noise: keep stock."
    if not_applied:
        verdict += (f" {', '.join(not_applied)}: the worker count did not change, so the override did not take "
                    "effect on this engine (result not counted).")
    return {"variants": per, "winner": winner, "verdict": verdict}


def tune_markdown(t: dict, simulated: bool) -> str:
    s = t["summary"]
    lines = [f"# UE5 tune: {t['spec']['name']}" + (" (SIMULATED - not a measurement)" if simulated else ""), "",
             f"{t['reps']} interleaved repetitions per variant. Lower is better.", "",
             "| Variant | Mean s | SD | vs stock | Workers expected / seen | Peak commit GB | Runs over RAM | Failed |",
             "|---|---|---|---|---|---|---|---|"]
    for n, v in s["variants"].items():
        d = v.get("delta_pct")
        dtxt = "-" if d is None else f"{d:+.1f}%{'' if v.get('significant') else ' (noise)'}"
        if v.get("took_effect") is False:
            dtxt += " NOT APPLIED"
        lines.append(f"| {n} | {v['mean'] if v['mean'] is not None else '-'} | {v['sd']} | {dtxt} | "
                     f"{v['workers_expected'] if v['workers_expected'] is not None else '-'} / "
                     f"{v['workers_seen'] if v['workers_seen'] is not None else '-'} | "
                     f"{v['peak_commit_gb'] if v['peak_commit_gb'] is not None else '-'} | {v['runs_over_ram']} | "
                     f"{v['failed']} |")
    lines += ["", s["verdict"]]
    if s["winner"] and not simulated:
        lines += ["", "Keep it with `apex ue5 apply` (writes only the per-user UserEngine.ini; `apex ue5 revert` "
                      "undoes it)."]
    return "\n".join(lines)


class SimUnreal:
    """Fake UE run for --simulate and tests: compile work spread over workers, SMT worth
    ~30% of a core, and a page-file penalty once workers x memory exceed RAM. Not a model
    of any real project - it exists so the pipeline can be exercised end to end."""

    def __init__(self, threads=16, cores=8, ram_gb=16.0, work_s=3600.0, per_worker_gb=1.1, base_gb=7.0, seed=1):
        import random
        self.threads, self.cores, self.ram_gb = threads, cores, ram_gb
        self.work_s, self.per_worker_gb, self.base_gb = work_s, per_worker_gb, base_gb
        self.rng = random.Random(seed)

    def __call__(self, spec: dict):
        sim = self

        class _W:
            def run(self, ctx):
                ini = spec.get("ini", {})
                thresh = _int(ini.get("Engine:[DevOptions.Shaders]:ShaderCompilerCoreCountThreshold"), 12)
                unused = _int(ini.get("Engine:[DevOptions.Shaders]:NumUnusedShaderCompilingThreads"), 3)
                workers = sim.threads - (unused if sim.threads <= thresh else sim.threads // 2)
                eff = min(workers, sim.cores) + 0.3 * max(0, min(workers, sim.threads) - sim.cores)
                commit = sim.base_gb + workers * sim.per_worker_gb
                page = max(0.0, commit - sim.ram_gb) / sim.ram_gb
                t = sim.work_s / eff * (1 + 1.5 * page) * sim.rng.uniform(0.985, 1.015)
                det = {"simulated": True, "sampler": {"groups": {"shader_workers": {"max": workers}},
                                                      "peak_commit_gb": round(commit, 2),
                                                      "overcommitted_samples": int(commit > sim.ram_gb)}}
                return WorkloadResult(spec["name"], f"{spec['name']}_seconds", "s", round(t, 2), False, details=det)
        return _W()


# ============================================================== evidence, apply, revert
def record_evidence(state_dir: Path, tune: dict, project: Project, machine: str) -> dict | None:
    s = tune["summary"]
    if not s["winner"]:
        return None
    w = s["variants"][s["winner"]]
    entry = {"t": dt.datetime.now().isoformat(timespec="seconds"), "project": str(project.path),
             "machine": machine, "workload": tune["spec"]["name"], "variant": s["winner"],
             "overrides": w["overrides"], "delta_pct": w["delta_pct"], "mean_s": w["mean"],
             "stock_mean_s": s["variants"]["stock"]["mean"], "reps": tune["reps"]}
    p = Path(state_dir) / UE5_EVIDENCE
    data = json.loads(p.read_text()) if p.exists() else []
    data.append(entry)
    p.write_text(json.dumps(data, indent=2))
    return entry


def latest_evidence(state_dir: Path, project: Path | None = None) -> dict | None:
    p = Path(state_dir) / UE5_EVIDENCE
    if not p.exists():
        return None
    data = json.loads(p.read_text())
    if project is not None:
        data = [d for d in data if Path(d["project"]).resolve() == Path(project).resolve()]
    return data[-1] if data else None


def set_ini_values(text: str, sets: list[tuple[str, str, str]], comment: str) -> str:
    """Set ``key=value`` inside ``[section]`` (replacing a plain ``key=`` line there, otherwise
    adding one), keeping everything else in the file as it was."""
    lines = text.splitlines()
    for section, key, value in sets:
        start = end = None
        for i, raw in enumerate(lines):
            s = raw.strip()
            if s.startswith("[") and s.endswith("]"):
                if start is not None and end is None:
                    end = i
                if s[1:-1].strip().casefold() == section.casefold():
                    start, end = i, None
        if start is None:
            if lines and lines[-1].strip():
                lines.append("")
            lines += [f"[{section}]", f"; {comment}", f"{key}={value}"]
            continue
        end = len(lines) if end is None else end
        hit = None
        for i in range(start + 1, end):
            m = _KV.match(lines[i].strip())
            if m and m.group(1) == "" and m.group(2).strip().casefold() == key.casefold():
                hit = i
        if hit is not None:
            lines[hit] = f"{key}={value}"
        else:
            j = end
            while j > start + 1 and not lines[j - 1].strip():
                j -= 1
            lines[j:j] = [f"; {comment}", f"{key}={value}"]
    return "\n".join(lines) + "\n"


def _sha(path: Path) -> str | None:
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest()
    except OSError:
        return None


def undo_file(undo: dict, same_boot: bool = True) -> str:
    """Journal handler: put a file back as it was before an interrupted APEX write."""
    path = Path(undo["path"])
    if undo.get("snapshot"):
        shutil.copyfile(undo["snapshot"], path)
        return f"restored {path}"
    if path.exists():
        path.unlink()
    return f"removed {path} (it did not exist before)"


def apply_overrides(state_dir: Path, overrides: dict[str, str], note: str, journal=None,
                    target_dir: Path | None = None) -> dict:
    """Write measured overrides to the per-user User<File>.ini layer. Returns the manifest."""
    state_dir = Path(state_dir)
    if target_dir is None:
        from .winsys import refuse_store_python
        refuse_store_python()               # its writes to LOCALAPPDATA would land in a private copy UE never reads
    target_dir = target_dir or user_config_dir()
    if target_dir is None:
        raise RuntimeError("LOCALAPPDATA is not set: cannot find the per-user UE config folder")
    by_file: dict[str, list[tuple[str, str, str]]] = {}
    for k, v in overrides.items():
        fname, sec, key = split_override(k)
        by_file.setdefault(fname, []).append((sec, key, v))
    man_path = state_dir / UE5_APPLIED
    manifest = json.loads(man_path.read_text()) if man_path.exists() else {"files": {}}
    backups = state_dir / "ue5-backups"
    backups.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    from .recovery import Journal
    journal = journal or Journal(state_dir)
    for fname, sets in by_file.items():
        path = Path(target_dir) / f"User{fname}.ini"
        path.parent.mkdir(parents=True, exist_ok=True)
        existed = path.exists()
        rec = manifest["files"].get(str(path))
        if rec is None:                                     # first APEX write: keep the user's original
            original = backups / f"{stamp}-original-User{fname}.ini"
            if existed:
                shutil.copyfile(path, original)
            rec = {"original": str(original) if existed else None, "existed": existed}
        snapshot = None
        if existed:
            snapshot = backups / f"{stamp}-before-User{fname}.ini"
            shutil.copyfile(path, snapshot)
        text = path.read_text(encoding="utf-8", errors="replace") if existed else ""
        new = set_ini_values(text, sets, f"APEX {stamp}: {note}")
        sid = journal.begin("ue5-config")
        journal.change(sid, FILE_RESOURCE, {"path": str(path), "snapshot": str(snapshot) if snapshot else None},
                       f"write {len(sets)} setting(s)")
        tmp = path.with_suffix(".apex-tmp")
        tmp.write_text(new, encoding="utf-8")
        os.replace(tmp, path)
        journal.end(sid)
        rec.update(written_sha256=_sha(path), overrides={**rec.get("overrides", {}),
                                                          **{k: v for k, v in overrides.items()
                                                             if k.startswith(fname + ":")}}, note=note, t=stamp)
        manifest["files"][str(path)] = rec
    man_path.write_text(json.dumps(manifest, indent=2))
    return manifest


def revert(state_dir: Path, force: bool = False) -> list[str]:
    man_path = Path(state_dir) / UE5_APPLIED
    if not man_path.exists():
        return ["nothing to revert: APEX has not written any UE config"]
    manifest = json.loads(man_path.read_text())
    notes, left = [], {}
    for path_s, rec in manifest["files"].items():
        path = Path(path_s)
        if path.exists() and _sha(path) != rec.get("written_sha256") and not force:
            notes.append(f"{path} changed since APEX wrote it (by you or the editor); not touched. Compare it with "
                         f"{rec.get('original') or 'nothing (it did not exist)'} or rerun with --force.")
            left[path_s] = rec
            continue
        if rec.get("original"):
            shutil.copyfile(rec["original"], path)
            notes.append(f"restored {path} from {rec['original']}")
        elif path.exists():
            path.unlink()
            notes.append(f"removed {path} (it did not exist before APEX)")
    if left:
        man_path.write_text(json.dumps({"files": left}, indent=2))
    else:
        man_path.unlink()
    return notes
