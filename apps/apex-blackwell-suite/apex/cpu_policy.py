"""CPU power policy through Windows power schemes (``powercfg``): documented, reversible.

The Ryzen 7 250 is driven by Windows through ACPI CPPC: the scheme's *maximum
processor state*, *processor performance boost mode* and *energy performance
preference* (EPP) decide how hard Precision Boost may push. Lowering CPU boost
in a GPU-bound game frees shared heat-pipe capacity and platform power for the
GPU; raising it helps CPU-bound games and UE5 shader compiles. Which wins is
measured, not assumed (``apex research`` with CPU policies in the plan).

APEX never edits your existing schemes. It duplicates the active one, names the
copy ``APEX <profile>``, changes only the values below, and activates it. Undo
= re-activate the previous scheme and delete the copy. Every step goes through
the recovery journal first, because a power scheme survives a reboot.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import asdict, dataclass

from . import winsys
from .recovery import Journal

GUID_RE = re.compile(r"([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})")
BALANCED = "381b4222-f694-41f0-9685-ff5bb260df2e"
PREFIX = "APEX "
RESOURCE = "win.power_scheme"

# alias -> (field, min, max). Aliases are powercfg's own (``powercfg /aliases``).
SETTINGS = {
    "PROCTHROTTLEMAX": ("max_state_pct", 5, 100),
    "PROCTHROTTLEMIN": ("min_state_pct", 0, 100),
    "PERFBOOSTMODE": ("boost_mode", 0, 6),
    "PERFEPP": ("epp", 0, 100),
}
BOOST_MODES = {0: "disabled", 1: "enabled", 2: "aggressive", 3: "efficient enabled",
               4: "efficient aggressive", 5: "aggressive at guaranteed", 6: "efficient aggressive at guaranteed"}


@dataclass
class CpuPolicy:
    max_state_pct: int | None = None    # 99 disables boost on most systems; 100 = full boost
    min_state_pct: int | None = None
    boost_mode: int | None = None       # see BOOST_MODES
    epp: int | None = None              # 0 = performance ... 100 = efficiency

    def as_dict(self) -> dict:
        return {k: v for k, v in asdict(self).items() if v is not None}

    @classmethod
    def from_dict(cls, d: dict | None) -> "CpuPolicy":
        d = d or {}
        return cls(**{k: d[k] for k in cls.__dataclass_fields__ if k in d})

    def problems(self) -> list[str]:
        out = []
        for alias, (field, lo, hi) in SETTINGS.items():
            v = getattr(self, field)
            if v is not None and not lo <= v <= hi:
                out.append(f"{field}={v} outside {lo}..{hi}")
        if self.min_state_pct is not None and self.max_state_pct is not None \
                and self.min_state_pct > self.max_state_pct:
            out.append("min_state_pct above max_state_pct")
        return out

    def label(self) -> str:
        d = self.as_dict()
        if "boost_mode" in d:
            d["boost_mode"] = BOOST_MODES.get(d["boost_mode"], d["boost_mode"])
        return ", ".join(f"{k}={v}" for k, v in d.items()) or "unchanged"


def _powercfg_runner(args: list[str]) -> tuple[int, str]:
    exe = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "powercfg.exe")
    return winsys.run_tool([exe, *args], timeout=30)


class CpuPolicyManager:
    def __init__(self, journal: Journal, runner=None, log=print):
        if runner is None and not winsys.IS_WINDOWS:
            raise OSError("CPU power policy needs Windows (powercfg)")
        self.run = runner or _powercfg_runner
        self.journal = journal
        self.log = log

    def _ok(self, args: list[str]) -> str:
        code, out = self.run(args)
        if code != 0:
            raise OSError(f"powercfg {' '.join(args)} failed ({code}): {out.strip()[:300]}")
        return out

    # -------------------------------------------------------------- reading
    def active(self) -> str:
        m = GUID_RE.search(self._ok(["/getactivescheme"]))
        if not m:
            raise OSError("could not parse the active power scheme")
        return m.group(1).lower()

    def schemes(self) -> dict[str, str]:
        out = {}
        for line in self._ok(["/list"]).splitlines():
            m = GUID_RE.search(line)
            if m:
                name = re.search(r"\((.*)\)", line)
                out[m.group(1).lower()] = name.group(1) if name else ""
        return out

    def read(self, guid: str | None = None) -> dict:
        guid = guid or self.active()
        out = {}
        for alias, (field, _, _) in SETTINGS.items():
            code, text = self.run(["/q", guid, "SUB_PROCESSOR", alias])
            # Language-independent: the last two 8-digit hex values printed are the
            # current AC and DC indexes (range limits, if any, come before them).
            vals = re.findall(r"0x([0-9a-fA-F]{8})\s*$", text, re.M) if code == 0 else []
            if len(vals) >= 2:
                out[field] = int(vals[-2], 16)
        return out

    # ------------------------------------------------------------- changing
    def apply(self, policy: CpuPolicy, name: str, persistent: bool = False) -> str:
        """Create and activate ``APEX <name>``. Returns the journal session id."""
        probs = policy.problems()
        if probs:
            raise ValueError("; ".join(probs))
        prev = self.active()
        if self.schemes().get(prev, "").startswith(PREFIX):
            raise OSError("an APEX scheme is already active; run 'apex profile restore' first")
        sid = self.journal.begin(f"cpu:{name}", persistent=persistent)
        out = self._ok(["/duplicatescheme", prev])
        m = GUID_RE.search(out)
        if not m:
            self.journal.end(sid, "failed")
            raise OSError("powercfg did not report the duplicated scheme")
        new = m.group(1).lower()
        self.journal.change(sid, RESOURCE, {"previous": prev, "created": new}, detail=policy.label())
        try:
            self._ok(["/changename", new, f"{PREFIX}{name}", "Created by APEX Blackwell; delete freely"])
            for alias, (field, _, _) in SETTINGS.items():
                v = getattr(policy, field)
                if v is not None:
                    self._ok(["/setacvalueindex", new, "SUB_PROCESSOR", alias, str(int(v))])
            self._ok(["/setactive", new])
        except Exception:
            self.undo({"previous": prev, "created": new}, True)
            self.journal.end(sid, "failed")
            raise
        self.log(f"[cpu] active scheme '{PREFIX}{name}': {policy.label()}")
        return sid

    def undo(self, undo: dict, same_boot: bool = True) -> str:
        schemes = self.schemes()
        prev, created = undo.get("previous"), undo.get("created")
        target = prev if prev in schemes else BALANCED
        if self.active() == created or self.active() not in schemes or self.active() != target:
            self._ok(["/setactive", target])
        if created in schemes:
            self._ok(["/delete", created])
        return f"power scheme {target} active, {created} removed"

    def restore(self, include_persistent: bool = True) -> list[str]:
        notes = []
        for s in self.journal.open_sessions(include_persistent=include_persistent):
            chs = [c for c in s["changes"] if c["resource"] == RESOURCE]
            if not chs:
                continue
            for c in reversed(chs):
                notes.append(self.undo(c["undo"]))
            if len(chs) == len(s["changes"]):
                self.journal.end(s["session"], "restored")
        notes += self.cleanup_orphans()
        for n in notes:
            self.log(f"[cpu] {n}")
        return notes

    def cleanup_orphans(self) -> list[str]:
        """Remove ``APEX *`` schemes the journal no longer knows about (e.g. state folder deleted)."""
        notes = []
        schemes = self.schemes()
        active = self.active()
        known = {c["undo"]["created"] for s in self.journal.open_sessions(include_persistent=True)
                 for c in s["changes"] if c["resource"] == RESOURCE}
        for guid, name in schemes.items():
            if name.startswith(PREFIX) and guid not in known:
                if guid == active:
                    self._ok(["/setactive", BALANCED])
                    active = BALANCED
                    notes.append("orphan APEX scheme was active; switched to Balanced")
                self._ok(["/delete", guid])
                notes.append(f"removed orphan scheme {name} ({guid})")
        return notes


class FakePowercfg:
    """Stand-in for powercfg.exe, used by tests and --simulate. With a ``path`` its
    state lives in a JSON file, so separate processes (CLI runs, the watchdog) share
    it the way they share the real Windows power configuration."""

    def __init__(self, path=None):
        self.path = path
        self.schemes = {BALANCED: {"name": "Balanced", "values": {"PROCTHROTTLEMAX": 100, "PROCTHROTTLEMIN": 5,
                                                                  "PERFBOOSTMODE": 2, "PERFEPP": 33}}}
        self.active_guid = BALANCED
        self.calls: list[list[str]] = []
        self._n = 0

    def _load(self) -> None:
        if self.path and os.path.exists(self.path):
            with open(self.path, encoding="utf-8") as fh:
                d = json.load(fh)
            self.schemes, self.active_guid, self._n = d["schemes"], d["active"], d["n"]

    def _save(self) -> None:
        if self.path:
            os.makedirs(os.path.dirname(os.path.abspath(self.path)), exist_ok=True)
            tmp = f"{self.path}.tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump({"schemes": self.schemes, "active": self.active_guid, "n": self._n}, fh)
            os.replace(tmp, self.path)

    def __call__(self, args: list[str]) -> tuple[int, str]:
        self._load()
        code, out = self._do(args)
        if code == 0 and args[0].lower() in ("/duplicatescheme", "/changename", "/setacvalueindex",
                                             "/setactive", "/delete"):
            self._save()
        return code, out

    def _do(self, args: list[str]) -> tuple[int, str]:
        self.calls.append(args)
        cmd = args[0].lower()

        def line(g):
            return f"Power Scheme GUID: {g}  ({self.schemes[g]['name']})" + (" *" if g == self.active_guid else "")
        if cmd == "/getactivescheme":
            return 0, line(self.active_guid)
        if cmd == "/list":
            return 0, "Existing Power Schemes (* Active)\n-----\n" + "\n".join(line(g) for g in self.schemes)
        g = args[1].lower() if len(args) > 1 else ""
        if g and g not in self.schemes:
            return 1, "Invalid Parameters -- try \"/?\" for help"
        if cmd == "/duplicatescheme":
            self._n += 1
            new = f"00000000-0000-0000-0000-{self._n:012d}"
            self.schemes[new] = {"name": self.schemes[g]["name"], "values": dict(self.schemes[g]["values"])}
            return 0, line(new)
        if cmd == "/changename":
            self.schemes[g]["name"] = args[2]
            return 0, ""
        if cmd == "/setacvalueindex":
            self.schemes[g]["values"][args[3]] = int(args[4])
            return 0, ""
        if cmd == "/setactive":
            self.active_guid = g
            return 0, ""
        if cmd == "/delete":
            if g == self.active_guid:
                return 1, "Unable to delete the active scheme"
            del self.schemes[g]
            return 0, ""
        if cmd == "/q":
            v = self.schemes[g]["values"].get(args[3], 0)
            return 0, (f"Power Setting GUID: x  ({args[3]})\n    Current AC Power Setting Index: 0x{v:08x}\n"
                       f"    Current DC Power Setting Index: 0x{v:08x}\n")
        return 1, "unknown command"

    def active_values(self) -> dict:
        self._load()
        return self.schemes[self.active_guid]["values"]
