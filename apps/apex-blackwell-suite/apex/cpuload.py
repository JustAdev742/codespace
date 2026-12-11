"""CPU load generator for the modelling probe (``apex model probe``).

Separate processes (not threads) so the GIL does not cap the load. Each worker
alternates busy and idle slices to hit a duty cycle, which lets the probe vary
CPU package power independently of the GPU.
"""

from __future__ import annotations

import multiprocessing as mp
import os
import time


def _worker(duty: float, stop) -> None:          # pragma: no cover - runs in a child process
    period = 0.05
    x = 1.0001
    while not stop.is_set():
        t0 = time.perf_counter()
        busy = period * duty
        while time.perf_counter() - t0 < busy:
            for _ in range(2000):
                x = x * 1.0000001 + 1e-9
        idle = period - (time.perf_counter() - t0)
        if idle > 0:
            stop.wait(idle)


class CpuBurner:
    def __init__(self, threads: int | None = None, duty: float = 1.0):
        self.threads = threads or os.cpu_count() or 4
        self.duty = max(0.0, min(1.0, duty))
        self._ctx = mp.get_context("spawn")
        self._stop = None
        self._procs: list = []

    def start(self) -> "CpuBurner":
        if self.duty <= 0:
            return self
        self._stop = self._ctx.Event()
        self._procs = [self._ctx.Process(target=_worker, args=(self.duty, self._stop), daemon=True)
                       for _ in range(self.threads)]
        for p in self._procs:
            p.start()
        return self

    def stop(self) -> None:
        if self._stop is not None:
            self._stop.set()
        for p in self._procs:
            p.join(timeout=3)
            if p.is_alive():
                p.terminate()
        self._procs = []

    def __enter__(self):
        return self.start()

    def __exit__(self, *exc):
        self.stop()
