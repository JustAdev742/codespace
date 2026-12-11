"""Apply and restore GPU profiles safely.

Rules enforced here, whatever the caller asks for:

* Only settings the backend reports as available are touched, and only inside
  both the driver's reported range and this module's own, tighter caps.
* There is no voltage setting. Offsets move the V/F curve along the frequency
  axis; the GPU's voltage ceiling is unchanged.
* The stock state is saved before the first change, and a crash marker is
  written before every change. If the process dies mid-experiment, the next
  run of any ``apex`` command restores stock first.
* After every change the values are read back. A mismatch restores stock.
* Ctrl+C, Ctrl+Break, closing the console window and normal exit all restore
  stock (when a session is active).

NVML offsets and clock locks also vanish on a driver reset or reboot, which is
the last line of rollback if everything else fails.
"""

from __future__ import annotations

import atexit
import json
import os
import signal
import sys
import threading
import time
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .backend import BackendError, Capabilities, GpuState


@dataclass
class Profile:
    name: str = "stock"
    core_offset_mhz: int = 0
    mem_offset_mhz: int = 0
    gpu_clock_max_mhz: int | None = None   # cap via locked-clock range [min, max]
    gpu_clock_min_mhz: int | None = None
    power_limit_w: float | None = None
    notes: str = ""
    cpu: dict | None = None        # CPU power policy (apex.cpu_policy.CpuPolicy fields)

    def is_stock(self) -> bool:
        return (self.core_offset_mhz == 0 and self.mem_offset_mhz == 0
                and self.gpu_clock_max_mhz is None and self.power_limit_w is None and not self.cpu)

    def gpu_is_stock(self) -> bool:
        return Profile(**{**asdict(self), "cpu": None}).is_stock()

    def as_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, d: dict) -> "Profile":
        known = {k: d[k] for k in cls.__dataclass_fields__ if k in d}
        return cls(**known)

    def label(self) -> str:
        if self.is_stock():
            return f"{self.name} (stock)"
        parts = []
        if self.core_offset_mhz:
            parts.append(f"core {self.core_offset_mhz:+d}")
        if self.mem_offset_mhz:
            parts.append(f"mem {self.mem_offset_mhz:+d}")
        if self.gpu_clock_max_mhz:
            parts.append(f"cap {self.gpu_clock_max_mhz}")
        if self.power_limit_w:
            parts.append(f"PL {self.power_limit_w:g}W")
        if self.cpu:
            from .cpu_policy import CpuPolicy
            parts.append(f"cpu[{CpuPolicy.from_dict(self.cpu).label()}]")
        return f"{self.name} ({', '.join(parts)})"


@dataclass
class SafetyLimits:
    """Conservative caps. ``expert`` widens offsets to the driver range only."""
    core_offset_min: int = -500
    core_offset_max: int = 250
    mem_offset_min: int = -1000
    mem_offset_max: int = 1500
    gpu_clock_cap_min: int = 900
    temp_abort_c: float = 90.0
    expert: bool = False

    def as_dict(self) -> dict:
        return asdict(self)


class ProfileRejected(ValueError):
    pass


@dataclass
class ApplyReport:
    profile: dict
    readback: dict
    actions: list[str] = field(default_factory=list)


class Controller:
    STOCK_FILE = "stock_state.json"
    MARKER_FILE = "applied_marker.json"

    def __init__(self, backend, state_dir: Path, limits: SafetyLimits | None = None,
                 log=print):
        self.backend = backend
        self.state_dir = Path(state_dir)
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self.limits = limits or SafetyLimits()
        self.log = log
        self._lock = threading.RLock()
        self._handlers_installed = False
        self._session_active = False
        self.current: Profile | None = None

    # -------------------------------------------------------------- files
    @property
    def stock_path(self) -> Path:
        return self.state_dir / self.STOCK_FILE

    @property
    def marker_path(self) -> Path:
        return self.state_dir / self.MARKER_FILE

    def stock_state(self) -> GpuState | None:
        if self.stock_path.exists():
            return GpuState.from_dict(json.loads(self.stock_path.read_text())["state"])
        return None

    def _save_stock_if_needed(self) -> None:
        if self.stock_path.exists():
            return
        if self.marker_path.exists():
            # A previous run died with changes applied: what we read now is not stock.
            raise BackendError("crash marker present but no stock snapshot; run 'apex restore --zero'")
        st = self.backend.state()
        self.stock_path.write_text(json.dumps({"saved_at": time.time(), "state": st.as_dict()}, indent=2))
        self.log(f"[controller] saved stock state: {st.as_dict()}")

    # ---------------------------------------------------------- validation
    def validate(self, p: Profile, caps: Capabilities) -> list[str]:
        problems: list[str] = []
        L = self.limits

        def check_offset(kind: str, value: int, rng, err, lo_cap: int, hi_cap: int):
            if value == 0:
                return
            if rng is None:
                problems.append(f"{kind} offset not available on this GPU/driver: {err}")
                return
            lo, hi = (rng.min, rng.max) if L.expert else (max(rng.min, lo_cap), min(rng.max, hi_cap))
            if not lo <= value <= hi:
                problems.append(f"{kind} offset {value:+d} outside allowed {lo:+d}..{hi:+d} MHz"
                                + ("" if L.expert else " (safety cap; --expert widens to driver range)"))

        check_offset("core", p.core_offset_mhz, caps.core_offset, caps.core_offset_error,
                     L.core_offset_min, L.core_offset_max)
        check_offset("memory", p.mem_offset_mhz, caps.mem_offset, caps.mem_offset_error,
                     L.mem_offset_min, L.mem_offset_max)
        if p.gpu_clock_max_mhz is not None:
            top = caps.max_clocks.get("graphics") or 0
            if p.gpu_clock_max_mhz < L.gpu_clock_cap_min:
                problems.append(f"clock cap {p.gpu_clock_max_mhz} below minimum {L.gpu_clock_cap_min} MHz")
            if top and p.gpu_clock_max_mhz > top:
                problems.append(f"clock cap {p.gpu_clock_max_mhz} above GPU max {top} MHz")
            lo = p.gpu_clock_min_mhz if p.gpu_clock_min_mhz is not None else 0
            if lo > p.gpu_clock_max_mhz:
                problems.append("clock cap min above max")
        if p.cpu:
            from .cpu_policy import CpuPolicy
            problems += [f"cpu policy: {x}" for x in CpuPolicy.from_dict(p.cpu).problems()]
        if p.power_limit_w is not None:
            pl = caps.power_limit
            if not pl:
                problems.append(f"power limit not readable: {caps.power_limit_error}")
            elif not caps.power_limit_adjustable:
                problems.append(f"power limit is fixed by firmware at {pl.get('max')} W on this GPU")
            elif not pl["min"] <= p.power_limit_w <= pl["max"]:
                problems.append(f"power limit {p.power_limit_w} W outside driver range "
                                f"{pl['min']}..{pl['max']} W (this tool never exceeds it)")
        return problems

    # -------------------------------------------------------------- apply
    def apply(self, p: Profile, caps: Capabilities | None = None) -> ApplyReport:
        with self._lock:
            caps = caps or self.backend.capabilities()
            problems = self.validate(p, caps)
            if problems:
                raise ProfileRejected("; ".join(problems))
            self._save_stock_if_needed()
            from .recovery import boot_id
            self.marker_path.write_text(json.dumps({"profile": p.as_dict(), "at": time.time(),
                                                    "boot": boot_id(), "pid": os.getpid()}))
            actions: list[str] = []
            try:
                stock = self.stock_state() or GpuState(0, 0)
                # Lower things first, raise last, so no intermediate state is
                # higher than either the old or the new profile.
                if p.gpu_clock_max_mhz is not None:
                    lo = p.gpu_clock_min_mhz if p.gpu_clock_min_mhz is not None else 0
                    self.backend.set_gpu_locked_clocks(lo, p.gpu_clock_max_mhz)
                    actions.append(f"lock gpu clocks {lo}-{p.gpu_clock_max_mhz}")
                elif self.backend.state().gpu_clock_lock is not None:
                    self.backend.reset_gpu_locked_clocks()
                    actions.append("reset gpu clock lock")
                target_core = (stock.core_offset_mhz or 0) + p.core_offset_mhz
                target_mem = (stock.mem_offset_mhz or 0) + p.mem_offset_mhz
                cur = self.backend.state()
                if caps.core_offset is not None and cur.core_offset_mhz != target_core:
                    self.backend.set_core_offset(target_core)
                    actions.append(f"core offset -> {target_core:+d}")
                if caps.mem_offset is not None and cur.mem_offset_mhz != target_mem:
                    self.backend.set_mem_offset(target_mem)
                    actions.append(f"mem offset -> {target_mem:+d}")
                if p.power_limit_w is not None:
                    self.backend.set_power_limit_w(p.power_limit_w)
                    actions.append(f"power limit -> {p.power_limit_w} W")
                rb = self.backend.state()
                bad = []
                if caps.core_offset is not None and rb.core_offset_mhz != target_core:
                    bad.append(f"core offset reads {rb.core_offset_mhz}, wanted {target_core}")
                if caps.mem_offset is not None and rb.mem_offset_mhz != target_mem:
                    bad.append(f"mem offset reads {rb.mem_offset_mhz}, wanted {target_mem}")
                if p.power_limit_w is not None and rb.power_limit_w is not None \
                        and abs(rb.power_limit_w - p.power_limit_w) > 1.0:
                    bad.append(f"power limit reads {rb.power_limit_w}, wanted {p.power_limit_w}")
                if bad:
                    raise BackendError("readback mismatch: " + "; ".join(bad))
                self.current = p
                return ApplyReport(profile=p.as_dict(), readback=rb.as_dict(), actions=actions)
            except Exception:
                self.log("[controller] apply failed - restoring stock")
                self.restore()
                raise

    # ------------------------------------------------------------ restore
    def restore(self, zero: bool = False) -> list[str]:
        """Return to the saved stock state (or all-zero offsets with ``zero``)."""
        with self._lock:
            notes: list[str] = []
            stock = None if zero else self.stock_state()
            target = stock or GpuState(core_offset_mhz=0, mem_offset_mhz=0)
            steps = [
                ("reset gpu clock lock", self.backend.reset_gpu_locked_clocks),
                ("reset memory clock lock", self.backend.reset_mem_locked_clocks),
            ]
            caps = None
            try:
                caps = self.backend.capabilities()
            except Exception as e:  # noqa: BLE001
                notes.append(f"capabilities unreadable: {e}")
            if caps is None or caps.core_offset is not None:
                steps.append((f"core offset -> {target.core_offset_mhz or 0:+d}",
                              lambda: self.backend.set_core_offset(target.core_offset_mhz or 0)))
            if caps is None or caps.mem_offset is not None:
                steps.append((f"mem offset -> {target.mem_offset_mhz or 0:+d}",
                              lambda: self.backend.set_mem_offset(target.mem_offset_mhz or 0)))
            if caps is not None and caps.power_limit_adjustable and caps.power_limit:
                watts = target.power_limit_w or caps.power_limit.get("default")
                if watts:
                    steps.append((f"power limit -> {watts} W",
                                  lambda: self.backend.set_power_limit_w(watts)))
            ok = True
            for label, fn in steps:
                try:
                    fn()
                    notes.append(f"ok: {label}")
                except Exception as e:  # noqa: BLE001 - keep restoring the rest
                    msg = str(e)
                    benign = "Not Supported" in msg or "not supported" in msg.lower()
                    if not benign:
                        ok = False
                    notes.append(f"{'skip' if benign else 'FAILED'}: {label}: {msg}")
            if ok and self.marker_path.exists():
                self.marker_path.unlink()
            self.current = None
            if ok and all(n.startswith("ok:") for n in notes):
                self.log(f"[restore] stock restored ({len(notes)} steps ok)")
            else:
                for n in notes:
                    self.log(f"[restore] {n}")
            if not ok:
                self.log("[restore] Some steps failed. A reboot clears all NVML clock settings.")
            return notes

    def recover_if_needed(self) -> bool:
        """If a previous run crashed with changes applied, restore now."""
        if self.marker_path.exists():
            from .recovery import boot_id
            try:
                m = json.loads(self.marker_path.read_text())
            except (OSError, ValueError):
                m = {}
            from .recovery import pid_alive
            if (m.get("boot") == boot_id() and m.get("pid") and m.get("pid") != os.getpid()
                    and pid_alive(int(m["pid"]))):
                self.log(f"[controller] APEX process {m['pid']} is holding a profile; leaving it alone")
                return False
            if m.get("boot") and m.get("boot") != boot_id():
                self.log("[controller] crash marker is from an earlier boot: the reboot already cleared "
                         "the GPU settings; verifying stock")
            else:
                self.log("[controller] found a crash marker from an earlier run - restoring stock first")
            self.restore()
            return True
        return False

    # ------------------------------------------------------------ session
    @contextmanager
    def session(self):
        """Restore stock however the block exits (including Ctrl+C / window close)."""
        self._install_handlers()
        self._session_active = True
        try:
            yield self
        finally:
            self._session_active = False
            self.restore()

    def _emergency_restore(self, *_):
        if self._session_active:
            self._session_active = False
            try:
                self.restore()
            except Exception as e:  # noqa: BLE001
                self.log(f"[controller] emergency restore failed: {e}")

    def _install_handlers(self) -> None:
        if self._handlers_installed:
            return
        self._handlers_installed = True
        atexit.register(self._emergency_restore)

        def on_signal(signum, frame):
            self._emergency_restore()
            raise KeyboardInterrupt

        for name in ("SIGINT", "SIGTERM", "SIGBREAK"):
            if hasattr(signal, name) and threading.current_thread() is threading.main_thread():
                try:
                    signal.signal(getattr(signal, name), on_signal)
                except (ValueError, OSError):
                    pass
        if sys.platform == "win32":
            from . import winsys
            winsys.install_console_close_handler(self._emergency_restore)
