"""CPU, RAM and vendor-neutral GPU telemetry from documented OS interfaces.

Windows: Performance Data Helper (pdh.dll) counters, added by their English
names so a localized Windows works too, and GlobalMemoryStatusEx.

* ``\\Processor Information(_Total)\\% Processor Utility`` and per-core values
  (the busiest core shows a main-thread bottleneck in games and editors).
* ``% Processor Performance`` x ``Processor Frequency`` = effective CPU clock.
* ``\\GPU Engine(*)\\Utilization Percentage`` and ``\\GPU Adapter Memory(*)\\
  Dedicated Usage``: the same data Task Manager shows, for any GPU vendor. This
  is what the AMD desktop uses, since it has no NVML.
* ``\\Energy Meter(*)\\Power`` / ``\\Power Meter(*)\\Power`` when the platform
  exposes them (CPU package power without HWiNFO, on some machines).

Linux (development only): /proc/stat, /proc/cpuinfo, /proc/meminfo.
"""

from __future__ import annotations

import ctypes
import re
import sys
import time

IS_WINDOWS = sys.platform == "win32"
PDH_FMT_DOUBLE = 0x00000200
PDH_MORE_DATA = 0x800007D2


def aggregate_gpu_engines(values: dict[str, float]) -> dict[str, float]:
    """Task Manager's method: sum instances per (adapter LUID, engine type), then the
    adapter's utilisation is the busiest engine type. Returns {luid: percent}."""
    per: dict[tuple[str, str], float] = {}
    for inst, v in values.items():
        m = re.search(r"luid_(0x[0-9a-fA-F]+_0x[0-9a-fA-F]+).*engtype_(\w+)", inst)
        if not m:
            continue
        key = (m.group(1).lower(), m.group(2))
        per[key] = per.get(key, 0.0) + (v or 0.0)
    out: dict[str, float] = {}
    for (luid, _eng), v in per.items():
        out[luid] = max(out.get(luid, 0.0), min(100.0, v))
    return out


def aggregate_adapter_memory(values: dict[str, float]) -> dict[str, float]:
    out: dict[str, float] = {}
    for inst, v in values.items():
        m = re.search(r"luid_(0x[0-9a-fA-F]+_0x[0-9a-fA-F]+)", inst)
        if m:
            k = m.group(1).lower()
            out[k] = out.get(k, 0.0) + (v or 0.0)
    return out


class _Pdh:
    """Thin PDH wrapper: add English counter paths, collect, read single/array values."""

    class _Item(ctypes.Structure):
        class _Val(ctypes.Structure):
            _fields_ = [("CStatus", ctypes.c_uint32), ("doubleValue", ctypes.c_double)]
        _fields_ = [("szName", ctypes.c_wchar_p), ("FmtValue", _Val)]

    def __init__(self):
        self.pdh = ctypes.WinDLL("pdh.dll")
        for fn in ("PdhOpenQueryW", "PdhAddEnglishCounterW", "PdhAddCounterW", "PdhCollectQueryData",
                   "PdhGetFormattedCounterValue", "PdhGetFormattedCounterArrayW"):
            if hasattr(self.pdh, fn):
                getattr(self.pdh, fn).restype = ctypes.c_uint32   # PDH_STATUS is unsigned
        self.q = ctypes.c_void_p()
        if self.pdh.PdhOpenQueryW(None, None, ctypes.byref(self.q)) != 0:
            raise OSError("PdhOpenQueryW failed")
        self.counters: dict[str, ctypes.c_void_p] = {}

    def add(self, key: str, path: str) -> bool:
        h = ctypes.c_void_p()
        fn = getattr(self.pdh, "PdhAddEnglishCounterW", None) or self.pdh.PdhAddCounterW
        if fn(self.q, ctypes.c_wchar_p(path), None, ctypes.byref(h)) == 0:
            self.counters[key] = h
            return True
        return False

    def collect(self) -> None:
        self.pdh.PdhCollectQueryData(self.q)

    def value(self, key: str) -> float | None:
        h = self.counters.get(key)
        if h is None:
            return None
        val = self._Item._Val()
        if self.pdh.PdhGetFormattedCounterValue(h, PDH_FMT_DOUBLE, None, ctypes.byref(val)) != 0:
            return None
        return val.doubleValue if val.CStatus in (0, 1) else None

    def array(self, key: str) -> dict[str, float]:
        h = self.counters.get(key)
        if h is None:
            return {}
        size, count = ctypes.c_uint32(0), ctypes.c_uint32(0)
        rc = self.pdh.PdhGetFormattedCounterArrayW(h, PDH_FMT_DOUBLE, ctypes.byref(size), ctypes.byref(count), None)
        if rc != PDH_MORE_DATA or size.value == 0:
            return {}
        buf = ctypes.create_string_buffer(size.value)
        rc = self.pdh.PdhGetFormattedCounterArrayW(h, PDH_FMT_DOUBLE, ctypes.byref(size), ctypes.byref(count), buf)
        if rc != 0:
            return {}
        items = ctypes.cast(buf, ctypes.POINTER(self._Item))
        return {items[i].szName: items[i].FmtValue.doubleValue for i in range(count.value)
                if items[i].FmtValue.CStatus in (0, 1)}


class _MemStatus(ctypes.Structure):
    _fields_ = [("dwLength", ctypes.c_uint32), ("dwMemoryLoad", ctypes.c_uint32),
                ("ullTotalPhys", ctypes.c_uint64), ("ullAvailPhys", ctypes.c_uint64),
                ("ullTotalPageFile", ctypes.c_uint64), ("ullAvailPageFile", ctypes.c_uint64),
                ("ullTotalVirtual", ctypes.c_uint64), ("ullAvailVirtual", ctypes.c_uint64),
                ("ullAvailExtendedVirtual", ctypes.c_uint64)]


class SystemSource:
    """Telemetry extra source: call it to get a dict of CPU/RAM/GPU-engine values."""

    COUNTERS = {
        "util": r"\Processor Information(_Total)\% Processor Utility",
        "perf": r"\Processor Information(_Total)\% Processor Performance",
        "freq": r"\Processor Information(_Total)\Processor Frequency",
        "cores": r"\Processor Information(*)\% Processor Utility",
        "gpu_engine": r"\GPU Engine(*)\Utilization Percentage",
        "gpu_dedicated": r"\GPU Adapter Memory(*)\Dedicated Usage",
        "energy": r"\Energy Meter(*)\Power",
        "power_meter": r"\Power Meter(*)\Power",
    }

    def __init__(self):
        self.available: list[str] = []
        self._prev_stat = None
        if IS_WINDOWS:
            self.pdh = _Pdh()
            for k, p in self.COUNTERS.items():
                if self.pdh.add(k, p):
                    self.available.append(k)
            self.pdh.collect()
            time.sleep(0.1)
        else:
            self.pdh = None
            self._prev_stat = self._proc_stat()

    # ------------------------------------------------------------- Linux
    @staticmethod
    def _proc_stat() -> list[tuple[int, int]]:
        out = []
        with open("/proc/stat") as fh:
            for line in fh:
                if line.startswith("cpu"):
                    v = [int(x) for x in line.split()[1:]]
                    idle = v[3] + (v[4] if len(v) > 4 else 0)
                    out.append((sum(v), idle))
        return out

    def _linux(self) -> dict:
        cur = self._proc_stat()
        utils = []
        for (t1, i1), (t0, i0) in zip(cur, self._prev_stat or cur):
            dt = t1 - t0
            utils.append(100.0 * (1 - (i1 - i0) / dt) if dt > 0 else 0.0)
        self._prev_stat = cur
        d = {"cpu_util_pct": round(utils[0], 1) if utils else None,
             "cpu_max_core_util_pct": round(max(utils[1:]), 1) if len(utils) > 1 else None}
        try:
            mhz = [float(m) for m in re.findall(r"cpu MHz\s*:\s*([\d.]+)", open("/proc/cpuinfo").read())]
            d["cpu_eff_clock_mhz"] = round(sum(mhz) / len(mhz)) if mhz else None
            mem = dict(re.findall(r"(\w+):\s+(\d+) kB", open("/proc/meminfo").read()))
            total, avail = int(mem["MemTotal"]) / 1024, int(mem["MemAvailable"]) / 1024
            d["ram_used_mib"], d["ram_total_mib"] = round(total - avail), round(total)
        except (OSError, KeyError, ValueError):
            pass
        return d

    # ----------------------------------------------------------- Windows
    def __call__(self) -> dict:
        if not IS_WINDOWS:
            return self._linux()
        p = self.pdh
        p.collect()
        d: dict = {}
        util, perf, freq = p.value("util"), p.value("perf"), p.value("freq")
        d["cpu_util_pct"] = round(min(100.0, util), 1) if util is not None else None
        if perf is not None and freq:
            d["cpu_eff_clock_mhz"] = round(freq * perf / 100.0)
        cores = {k: v for k, v in p.array("cores").items() if "_Total" not in k}
        if cores:
            d["cpu_max_core_util_pct"] = round(min(100.0, max(cores.values())), 1)
        eng = aggregate_gpu_engines(p.array("gpu_engine"))
        if eng:
            d["gpu_engine_util_pct"] = {k: round(v, 1) for k, v in eng.items()}
            d["gpu_engine_util_max_pct"] = round(max(eng.values()), 1)
        mem = aggregate_adapter_memory(p.array("gpu_dedicated"))
        if mem:
            d["vram_dedicated_mib"] = {k: round(v / 2**20) for k, v in mem.items()}
            d["vram_dedicated_max_mib"] = round(max(mem.values()) / 2**20)
        for key in ("energy", "power_meter"):
            vals = p.array(key)
            for inst, v in vals.items():
                name = re.sub(r"[^A-Za-z0-9]+", "_", inst).strip("_").lower()
                d[f"{key}_{name}_w"] = round(v / 1000.0, 2)     # counters report milliwatts
        ms = _MemStatus(dwLength=ctypes.sizeof(_MemStatus))
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(ms)):
            d["ram_total_mib"] = round(ms.ullTotalPhys / 2**20)
            d["ram_used_mib"] = round((ms.ullTotalPhys - ms.ullAvailPhys) / 2**20)
        return d

    def flat(self) -> dict:
        """Only scalar values (for Telemetry/CSV)."""
        return {k: v for k, v in self().items() if isinstance(v, (int, float)) or v is None}


def try_source() -> tuple[SystemSource | None, str]:
    try:
        s = SystemSource()
        return s, "system counters: " + (", ".join(s.available) if IS_WINDOWS else "/proc")
    except OSError as e:
        return None, f"system counters unavailable: {e}"
