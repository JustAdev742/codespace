"""System RAM bandwidth probe (no dependencies, no driver).

Copies large buffers with C ``memmove`` from several threads at once. ctypes
releases the GIL during the call, so the threads really run in parallel and
the result is limited by the memory subsystem, not Python. The figure counts
bytes read + bytes written per second (the usual "copy bandwidth" convention).

Used to answer "is my RAM single- or dual-channel?" empirically, alongside the
SODIMM count from Windows, and to measure the effect of a RAM upgrade.
"""

from __future__ import annotations

import ctypes
import os
import threading
import time
from dataclasses import dataclass

# DDR5: 8 bytes per channel per transfer (two 32-bit subchannels per DIMM).
def ddr_peak_gbps(mts: int, channels: int) -> float:
    return mts * 8 * channels / 1000.0


@dataclass
class MemBenchResult:
    copy_gbps: float            # (read + write) bytes per second, best thread count
    threads: int
    per_threads: dict
    buffer_mib: int
    seconds: float


def _worker(dst: int, src: int, nbytes: int, stop: threading.Event, counter: list, idx: int):
    moved = 0
    while not stop.is_set():
        ctypes.memmove(dst, src, nbytes)
        moved += nbytes
    counter[idx] = moved


def copy_bandwidth(threads: int, buffer_mib: int = 256, seconds: float = 2.0) -> float:
    # >= 32 MiB per thread so the copy runs from DRAM, not from the CPU caches.
    per = max(32 * 1024 * 1024, buffer_mib * 1024 * 1024 // threads)
    srcs = [ctypes.create_string_buffer(per) for _ in range(threads)]
    dsts = [ctypes.create_string_buffer(per) for _ in range(threads)]
    for s in srcs:                       # touch pages so allocation isn't measured
        ctypes.memset(s, 1, per)
    for d in dsts:
        ctypes.memset(d, 0, per)
    stop = threading.Event()
    counter = [0] * threads
    ts = [threading.Thread(target=_worker, args=(ctypes.addressof(dsts[i]), ctypes.addressof(srcs[i]),
                                                 per, stop, counter, i), daemon=True)
          for i in range(threads)]
    t0 = time.perf_counter()
    for t in ts:
        t.start()
    time.sleep(seconds)
    stop.set()
    for t in ts:
        t.join()
    elapsed = time.perf_counter() - t0
    return 2 * sum(counter) / elapsed / 1e9


def run(buffer_mib: int = 1024, seconds: float = 2.0, thread_counts=None) -> MemBenchResult:
    n = os.cpu_count() or 4
    thread_counts = thread_counts or sorted({1, 2, 4, max(1, n // 2), n})
    res = {t: round(copy_bandwidth(t, buffer_mib, seconds), 2) for t in thread_counts}
    best = max(res, key=res.get)
    return MemBenchResult(res[best], best, res, buffer_mib, seconds)


def interpret(copy_gbps: float, mts: int | None, modules: int | None) -> dict:
    """Compare a measurement with single/dual-channel peaks. Evidence, not proof:
    copy loops reach roughly 50-75% of theoretical peak on typical laptops."""
    out = {"measured_copy_gbps": round(copy_gbps, 1)}
    if not mts:
        return out
    single, dual = ddr_peak_gbps(mts, 1), ddr_peak_gbps(mts, 2)
    out.update(single_channel_peak_gbps=single, dual_channel_peak_gbps=dual,
               fraction_of_single=round(copy_gbps / single, 2))
    if modules == 1:
        out["verdict"] = "single-channel: one module installed"
        if copy_gbps > single * 1.05:
            out["verdict"] += (" (the measurement exceeds the single-channel peak, so caches inflated it - "
                               "rerun with a larger --buffer)")
    elif copy_gbps > single * 1.05:
        out["verdict"] = "dual-channel (measured copy bandwidth exceeds the single-channel peak)"
    elif False:
        out["verdict"] = "single-channel (one module installed; measurement is consistent)"
    elif copy_gbps < single * 0.8 and modules and modules >= 2:
        out["verdict"] = ("two modules but bandwidth looks single-channel: check that both are detected and "
                          "run again with nothing else running")
    else:
        out["verdict"] = "inconclusive from bandwidth alone; use the module count"
    return out
