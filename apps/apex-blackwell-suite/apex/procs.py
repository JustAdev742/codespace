"""Memory pressure and process sampling (no third-party packages).

Used wherever a measurement needs to know *why* it was slow: how many
ShaderCompileWorker / cl.exe processes really ran, how close the machine came to
running out of RAM (commit charge vs physical memory), and how much the page
file was used. Windows: GlobalMemoryStatusEx + one ``tasklist`` call per sample.
Linux: /proc (so the tests and the simulator run here).
"""

from __future__ import annotations

import csv
import io
import os
import re
import subprocess
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

GIB = 1024 ** 3


@dataclass
class MemoryStatus:
    phys_total_gb: float | None = None
    phys_avail_gb: float | None = None
    commit_used_gb: float | None = None     # what programs have asked for (RAM + page file)
    commit_limit_gb: float | None = None    # RAM + current page file size

    @property
    def phys_used_gb(self) -> float | None:
        if self.phys_total_gb is None or self.phys_avail_gb is None:
            return None
        return self.phys_total_gb - self.phys_avail_gb

    @property
    def overcommitted(self) -> bool:
        """Programs asked for more memory than there is RAM: the excess lives in the page file."""
        return bool(self.commit_used_gb and self.phys_total_gb and self.commit_used_gb > self.phys_total_gb)


def memory_status() -> MemoryStatus:
    try:
        if os.name == "nt":
            import ctypes

            class MS(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_uint32), ("dwMemoryLoad", ctypes.c_uint32),
                            ("ullTotalPhys", ctypes.c_uint64), ("ullAvailPhys", ctypes.c_uint64),
                            ("ullTotalPageFile", ctypes.c_uint64), ("ullAvailPageFile", ctypes.c_uint64),
                            ("ullTotalVirtual", ctypes.c_uint64), ("ullAvailVirtual", ctypes.c_uint64),
                            ("ullAvailExtendedVirtual", ctypes.c_uint64)]
            ms = MS()
            ms.dwLength = ctypes.sizeof(MS)
            if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(ms)):
                return MemoryStatus()
            # "PageFile" in this struct is the commit limit (RAM + page files), not the page file alone.
            return MemoryStatus(ms.ullTotalPhys / GIB, ms.ullAvailPhys / GIB,
                                (ms.ullTotalPageFile - ms.ullAvailPageFile) / GIB, ms.ullTotalPageFile / GIB)
        info = {}
        for line in Path("/proc/meminfo").read_text().splitlines():
            k, v = line.split(":", 1)
            info[k] = float(v.split()[0]) * 1024 / GIB
        return MemoryStatus(info.get("MemTotal"), info.get("MemAvailable"), info.get("Committed_AS"),
                            (info.get("MemTotal") or 0) + (info.get("SwapTotal") or 0))
    except Exception:  # noqa: BLE001 - telemetry must never break a benchmark
        return MemoryStatus()


@dataclass
class Proc:
    name: str
    pid: int
    rss_mb: float


_DIGITS = re.compile(r"[^\d]")


def list_processes() -> list[Proc]:
    """Every process with its working set. One tasklist call on Windows (~50 ms)."""
    out: list[Proc] = []
    if os.name == "nt":
        try:
            text = subprocess.run(["tasklist", "/fo", "csv", "/nh"], capture_output=True, text=True,
                                  timeout=15, encoding="utf-8", errors="replace").stdout
        except (OSError, subprocess.SubprocessError):
            return out
        for row in csv.reader(io.StringIO(text)):
            if len(row) < 5:
                continue
            kb = _DIGITS.sub("", row[4])           # "512,340 K", "512.340 K" or "512 340 K"
            try:
                out.append(Proc(row[0], int(row[1]), int(kb) / 1024 if kb else 0.0))
            except ValueError:
                continue
        return out
    page = os.sysconf("SC_PAGE_SIZE") if hasattr(os, "sysconf") else 4096
    for d in Path("/proc").iterdir():
        if not d.name.isdigit():
            continue
        try:
            name = (d / "comm").read_text().strip()
            rss = int((d / "statm").read_text().split()[1]) * page / 2 ** 20
            out.append(Proc(name, int(d.name), rss))
        except (OSError, ValueError, IndexError):
            continue
    return out


def _base(name: str) -> str:
    n = name.lower()
    return n[:-4] if n.endswith(".exe") else n


def count(names: tuple[str, ...] | list[str], procs: list[Proc] | None = None) -> tuple[int, float]:
    """(number of processes whose image name is one of ``names``, their total working set MB)."""
    want = {_base(n) for n in names}
    hit = [p for p in (procs if procs is not None else list_processes()) if _base(p.name) in want]
    return len(hit), sum(p.rss_mb for p in hit)


@dataclass
class SamplerResult:
    samples: int = 0
    seconds: float = 0.0
    groups: dict = field(default_factory=dict)     # group -> {max, mean, max_rss_mb}
    peak_commit_gb: float | None = None
    min_phys_avail_gb: float | None = None
    phys_total_gb: float | None = None
    overcommitted_samples: int = 0

    def as_dict(self) -> dict:
        return {"samples": self.samples, "seconds": round(self.seconds, 1), "groups": self.groups,
                "peak_commit_gb": _r(self.peak_commit_gb), "min_phys_avail_gb": _r(self.min_phys_avail_gb),
                "phys_total_gb": _r(self.phys_total_gb), "overcommitted_samples": self.overcommitted_samples}


def _r(v):
    return None if v is None else round(v, 2)


class Sampler:
    """Background sampler: ``with Sampler({"scw": ["ShaderCompileWorker"]}) as s: ...; s.result``.

    ``probe`` and ``mem`` are injectable so tests (and the simulator) can feed it.
    """

    def __init__(self, groups: dict[str, list[str]], interval: float = 2.0, probe=list_processes, mem=memory_status):
        self.groups, self.interval, self.probe, self.mem = groups, interval, probe, mem
        self.result = SamplerResult(groups={g: {"max": 0, "mean": 0.0, "max_rss_mb": 0.0} for g in groups})
        self._sums = {g: 0 for g in groups}
        self._stop = threading.Event()
        self._t: threading.Thread | None = None
        self._t0 = 0.0

    def sample_once(self) -> None:
        procs = self.probe()
        r = self.result
        r.samples += 1
        for g, names in self.groups.items():
            n, rss = count(names, procs)
            st = r.groups[g]
            st["max"] = max(st["max"], n)
            st["max_rss_mb"] = round(max(st["max_rss_mb"], rss), 1)
            self._sums[g] += n
            st["mean"] = round(self._sums[g] / r.samples, 2)
        m = self.mem()
        if m.commit_used_gb is not None:
            r.peak_commit_gb = max(r.peak_commit_gb or 0.0, m.commit_used_gb)
        if m.phys_avail_gb is not None:
            r.min_phys_avail_gb = m.phys_avail_gb if r.min_phys_avail_gb is None else min(r.min_phys_avail_gb,
                                                                                           m.phys_avail_gb)
        r.phys_total_gb = m.phys_total_gb or r.phys_total_gb
        if m.overcommitted:
            r.overcommitted_samples += 1

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                self.sample_once()
            except Exception:  # noqa: BLE001
                pass
            self._stop.wait(self.interval)

    def __enter__(self):
        self._t0 = time.perf_counter()
        self._t = threading.Thread(target=self._loop, daemon=True, name="apex-sampler")
        self._t.start()
        return self

    def __exit__(self, *exc):
        self._stop.set()
        if self._t:
            self._t.join(timeout=self.interval + 20)
        self.result.seconds = time.perf_counter() - self._t0
        return False
