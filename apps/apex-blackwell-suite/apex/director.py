"""APEX Workload Optimiser: notice which application is running and hold its goal profile.

Unreal Editor open -> ``max_ue5``; Blender -> ``max_render``; llama-server -> ``max_ai``;
a game you added -> ``max_gaming``. Each goal resolves through the evidence engine to the
profile that *measured* best for that kind of work. A goal with no measurement yet maps to
stock unless you pass ``--allow-unmeasured``: the optimiser does not apply guesses.

Behaviour that keeps it safe and quiet:

* hysteresis - an application must be seen on ``enter_polls`` consecutive polls before
  its profile is applied, and gone for ``exit_polls`` before it is released, so a build
  that starts and stops processes does not make the profile flap;
* priority - with several matches the highest-priority rule wins (games first: they are
  interactive);
* it steps aside - while another APEX process is measuring or holding a profile, it
  restores stock and waits, so it never contaminates an experiment;
* temperature - at the controller's abort temperature it restores stock and pauses;
* it only uses the profile machinery that already restores on exit, crash (watchdog)
  and reboot (journal), so the optimiser itself adds no new way to leave settings behind.
"""

from __future__ import annotations

import json
import os
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path

RULES_FILE = "auto_rules.json"
STATE_FILE = "auto_state.json"
APPLY_STATUSES = ("measured",)


@dataclass
class Rule:
    process: str
    goal: str
    priority: int = 10

    @property
    def key(self) -> str:
        n = self.process.lower()
        return n[:-4] if n.endswith(".exe") else n


DEFAULT_RULES = [
    Rule("UnrealEditor", "max_ue5", 30), Rule("UnrealEditor-Cmd", "max_ue5", 30),
    Rule("ShaderCompileWorker", "max_ue5", 30), Rule("UnrealBuildTool", "max_ue5", 30),
    Rule("blender", "max_render", 20),
    Rule("llama-server", "max_ai", 10), Rule("llama-cli", "max_ai", 10), Rule("ollama_llama_server", "max_ai", 10),
]
# llama-bench is deliberately absent: it is a measurement, and APEX steps aside for measurements.


def load_rules(state_dir: Path) -> list[Rule]:
    p = Path(state_dir) / RULES_FILE
    if not p.exists():
        return list(DEFAULT_RULES)
    return [Rule(**r) for r in json.loads(p.read_text())]


def save_rules(state_dir: Path, rules: list[Rule]) -> None:
    (Path(state_dir) / RULES_FILE).write_text(json.dumps([asdict(r) for r in rules], indent=2))


def _base(name: str) -> str:
    n = name.lower()
    return n[:-4] if n.endswith(".exe") else n


@dataclass
class Event:
    t: float
    kind: str              # apply | release | hold | pause | resume | skip
    detail: str
    goal: str | None = None
    profile: str | None = None


@dataclass
class Director:
    rules: list[Rule]
    resolve: object                        # goal -> (profile name, status, reason)
    apply: object                          # profile name -> None (raises on failure)
    restore: object                        # () -> None
    idle_goal: str | None = None
    enter_polls: int = 2
    exit_polls: int = 4
    allow_unmeasured: bool = False
    cooldown_s: float = 120.0
    current_goal: str | None = None
    current_profile: str | None = None     # None = stock
    events: list[Event] = field(default_factory=list)
    _cand: str | None = None
    _cand_n: int = 0
    _gone_n: int = 0
    _paused_until: float = 0.0
    _busy: bool = False

    def wanted(self, running: set[str]) -> tuple[str | None, str | None]:
        """(goal, process) of the highest-priority rule whose process is running."""
        names = {_base(n) for n in running}
        hits = sorted((r for r in self.rules if r.key in names), key=lambda r: -r.priority)
        return (hits[0].goal, hits[0].process) if hits else (self.idle_goal, None)

    def _log(self, now, kind, detail, goal=None, profile=None) -> Event:
        e = Event(now, kind, detail, goal, profile)
        self.events.append(e)
        return e

    def _profile_for(self, goal: str | None, now: float) -> str | None:
        if goal is None:
            return None
        name, status, reason = self.resolve(goal)
        if status in APPLY_STATUSES or (status == "default" and self.allow_unmeasured):
            return None if name == "stock" else name
        self._log(now, "skip", f"{goal}: {status} - {reason}; staying at stock", goal)
        return None

    def _switch(self, goal: str | None, profile: str | None, now: float, why: str) -> None:
        if profile == self.current_profile:
            self.current_goal = goal
            return
        if self.current_profile is not None:
            self.restore()
            self._log(now, "release", f"{self.current_profile} released ({why})", self.current_goal,
                      self.current_profile)
        self.current_goal, self.current_profile = goal, None
        if profile is not None:
            try:
                self.apply(profile)
            except Exception as e:  # noqa: BLE001 - a rejected profile leaves stock in place
                self.restore()
                self._log(now, "skip", f"{profile} could not be applied: {e}; stock", goal, profile)
                return
            self.current_profile = profile
            self._log(now, "apply", f"{profile} for {goal} ({why})", goal, profile)

    def step(self, running: set[str], now: float, busy: bool = False, hot: bool = False) -> None:
        if hot:
            if self.current_profile is not None:
                self._switch(None, None, now, "temperature limit")
            self._paused_until = now + self.cooldown_s
            self._log(now, "pause", f"temperature limit: stock for {self.cooldown_s:.0f} s")
            return
        if busy:
            if not self._busy:
                self._switch(None, None, now, "another APEX process is measuring or holding a profile")
                self._log(now, "pause", "stepping aside for another APEX process")
            self._busy = True
            return
        if self._busy:
            self._busy = False
            self._log(now, "resume", "other APEX process finished")
        if now < self._paused_until:
            return
        goal, proc = self.wanted(running)
        if goal == self.current_goal:
            self._cand, self._cand_n, self._gone_n = None, 0, 0
            return
        if proc is None and self.current_goal not in (None, self.idle_goal):
            self._gone_n += 1                       # the application closed: wait before releasing
            if self._gone_n < self.exit_polls:
                return
        if goal != self._cand:
            self._cand, self._cand_n = goal, 0
        self._cand_n += 1
        if proc is not None and self._cand_n < self.enter_polls:
            return
        self._cand, self._cand_n, self._gone_n = None, 0, 0
        self._switch(goal, self._profile_for(goal, now), now, f"{proc} running" if proc else "idle")


def other_apex_active(state_dir: Path, my_pid: int | None = None) -> bool:
    """Another live APEX process holds a non-persistent profile or experiment session."""
    from .recovery import Journal, boot_id, pid_alive
    my_pid = my_pid or os.getpid()
    now_boot = boot_id()
    for s in Journal(state_dir).open_sessions():
        pid = s.get("pid")
        if pid and int(pid) != my_pid and s.get("boot") == now_boot and pid_alive(int(pid)):
            return True
    from .controller import Controller
    marker = Path(state_dir) / Controller.MARKER_FILE
    if marker.exists():
        try:
            m = json.loads(marker.read_text())
            pid = m.get("pid")
            if pid and int(pid) != my_pid and m.get("boot") == now_boot and pid_alive(int(pid)):
                return True
        except (OSError, ValueError):
            pass
    return False


def write_state(state_dir: Path, d: Director, running_match: str | None, active: bool = True) -> None:
    st = {"t": time.time(), "pid": os.getpid() if active else None, "goal": d.current_goal,
          "profile": d.current_profile or "stock",
          "app": running_match, "last_event": asdict(d.events[-1]) if d.events else None}
    tmp = Path(state_dir) / (STATE_FILE + ".tmp")
    tmp.write_text(json.dumps(st))
    os.replace(tmp, Path(state_dir) / STATE_FILE)


def read_state(state_dir: Path) -> dict | None:
    p = Path(state_dir) / STATE_FILE
    try:
        st = json.loads(p.read_text())
    except (OSError, ValueError):
        return None
    from .recovery import pid_alive
    st["running"] = bool(st.get("pid")) and pid_alive(int(st["pid"]))
    return st


def run_loop(d: Director, state_dir: Path, probe, interval: float = 3.0, duration: float | None = None,
             hot=lambda: False, sleep=time.sleep, clock=time.monotonic, log=print, busy=None) -> None:
    busy = busy or (lambda: other_apex_active(state_dir))
    t0 = clock()
    seen = 0
    try:
        while duration is None or clock() - t0 < duration:
            running = {p.name for p in probe()}
            d.step(running, clock(), busy=busy(), hot=hot())
            for e in d.events[seen:]:
                log(f"[auto] {time.strftime('%H:%M:%S')} {e.kind}: {e.detail}")
            seen = len(d.events)
            write_state(state_dir, d, d.wanted(running)[1])
            sleep(interval)
    finally:
        if d.current_profile is not None:
            d.restore()
            log(f"[auto] {d.current_profile} released (optimiser stopped)")
            d.current_profile, d.current_goal = None, None
        write_state(state_dir, d, None, active=False)
