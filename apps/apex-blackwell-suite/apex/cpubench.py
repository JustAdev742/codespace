"""Built-in CPU benchmark: identical on the laptop and the desktop, no third-party tools.

Kernels are C code in the Python standard library that releases the GIL, so threads
scale across cores like native code:

``zlib``    deflate level 6 on a text-like corpus (compression, asset packing, cooking)
``lzma``    xz preset 3 (heavier, branchy, larger window: 7-Zip-like work)
``blake2``  BLAKE2b hashing (pure 64-bit integer ALU throughput)

Every result is **checked**: the output of each operation is compared (CRC/digest) with
a reference computed at the start, so a CPU that computes wrongly - an unstable
curve-optimiser or overheated chip - fails the run instead of posting a score.

``sustain`` runs zlib on every thread for minutes in fixed windows. Ryzen laptops boost
on a short-term power limit and then settle (PPT, then STAPM skin-temperature limits
after minutes); the burst/sustained ratio and the time to drop show which.

Results depend on the library version as well as the CPU (CPython 3.14 on Windows ships
zlib-ng, not zlib), so the version is recorded and both machines should run the same
Python. Floating-point work is not covered here: use Blender (CPU) or Cinebench in the
lab suite for that.
"""
from __future__ import annotations

import hashlib
import lzma
import os
import platform
import random
import statistics
import threading
import time
import zlib
from dataclasses import asdict, dataclass, field
from functools import lru_cache

KERNELS = ("zlib", "lzma", "blake2")
CHUNK = {"zlib": 1 << 20, "lzma": 1 << 19, "blake2": 1 << 20}
CORPUS_MIB = 4


def impl() -> str:
    """The code that ran: CPython (which also fixes the bundled liblzma) and the zlib in use."""
    return f"{platform.python_implementation()} {platform.python_version()}, zlib {zlib.ZLIB_RUNTIME_VERSION}"


@lru_cache(maxsize=2)
def corpus(mib: int = CORPUS_MIB, seed: int = 20261211) -> bytes:
    """Text-like bytes (Zipf-distributed words, numbers, punctuation): compresses about 3:1,
    like source code, configs and many asset formats. Deterministic, so both machines
    compress exactly the same data."""
    rng = random.Random(seed)
    letters = "etaoinshrdlucmfwypvbgkjqxz"
    words = ["".join(rng.choices(letters, k=rng.randint(2, 11))) for _ in range(6000)]
    words += [str(rng.randint(0, 99999)) for _ in range(800)] + ["{", "}", "();", "=", "\n", "\t", "//", ","]
    weights = [1.0 / (i + 1) ** 1.07 for i in range(len(words))]
    out = bytearray()
    target = mib << 20
    while len(out) < target:
        out += " ".join(rng.choices(words, weights=weights, k=20000)).encode()
    return bytes(out[:target])


def _op(kernel: str, data: bytes) -> int:
    if kernel == "zlib":
        return zlib.crc32(zlib.compress(data, 6))
    if kernel == "lzma":
        return zlib.crc32(lzma.compress(data, preset=3))
    if kernel == "blake2":
        return int.from_bytes(hashlib.blake2b(data, digest_size=8).digest(), "little")
    raise ValueError(f"kernel must be one of {', '.join(KERNELS)}")


@lru_cache(maxsize=8)
def _chunks(kernel: str) -> tuple[tuple[bytes, ...], tuple[int, ...]]:
    data = corpus()
    size = CHUNK[kernel]
    chunks = tuple(data[i:i + size] for i in range(0, len(data), size))
    return chunks, tuple(_op(kernel, c) for c in chunks)


class WrongResult(RuntimeError):
    """The CPU produced a different result for the same input."""


@dataclass
class CpuResult:
    kernel: str
    threads: int
    mb_s: float | None = None
    ops: int = 0
    seconds: float = 0.0
    ok: bool = True
    error: str | None = None
    per_thread_mb_s: float | None = None
    impl: str = field(default_factory=impl)

    def as_dict(self) -> dict:
        return asdict(self)


def run(kernel: str, threads: int = 1, seconds: float = 5.0) -> CpuResult:
    """Every thread loops over the corpus chunks until the deadline; MB/s of input processed."""
    if kernel not in KERNELS:
        raise ValueError(f"kernel must be one of {', '.join(KERNELS)}")
    threads = threads or os.cpu_count() or 1
    chunks, refs = _chunks(kernel)
    counts = [0] * threads
    nbytes = [0] * threads
    errors: list[str] = []
    start = threading.Event()

    def work(tid: int):
        i = tid
        start.wait()
        end = time.perf_counter() + seconds
        while time.perf_counter() < end and not errors:
            k = i % len(chunks)
            if _op(kernel, chunks[k]) != refs[k]:
                errors.append(f"thread {tid}: chunk {k} gave a different result than the reference - the CPU "
                              "computed wrongly (unstable undervolt/curve settings or overheating)")
                return
            counts[tid] += 1
            nbytes[tid] += len(chunks[k])
            i += 1
    ts = [threading.Thread(target=work, args=(t,), daemon=True) for t in range(threads)]
    for t in ts:
        t.start()
    t0 = time.perf_counter()
    start.set()
    for t in ts:
        t.join()
    dt = time.perf_counter() - t0
    if errors:
        return CpuResult(kernel, threads, None, sum(counts), round(dt, 3), ok=False, error=errors[0])
    mbs = sum(nbytes) / dt / 1e6
    return CpuResult(kernel, threads, round(mbs, 2), sum(counts), round(dt, 3), per_thread_mb_s=round(mbs / threads, 2))


@dataclass
class Window:
    t: float
    mb_s: float
    extra: dict = field(default_factory=dict)


@dataclass
class SustainResult:
    kernel: str
    threads: int
    windows: list[Window]
    burst_mb_s: float | None = None
    sustained_mb_s: float | None = None
    ratio: float | None = None
    drop_after_s: float | None = None
    ok: bool = True
    error: str | None = None
    limiter: str = ""
    impl: str = field(default_factory=impl)

    def as_dict(self) -> dict:
        d = asdict(self)
        d["windows"] = [asdict(w) for w in self.windows]
        return d


def sustain(seconds: float = 180.0, window_s: float = 5.0, threads: int | None = None, kernel: str = "zlib",
            probe=None, log=print) -> SustainResult:
    """All threads for ``seconds`` in ``window_s`` windows. ``probe()`` returns telemetry
    ({cpu_package_w, cpu_tctl_c, cpu_eff_clock_mhz, ...}) sampled at the end of each window."""
    threads = threads or os.cpu_count() or 1
    wins: list[Window] = []
    t0 = time.perf_counter()
    while time.perf_counter() - t0 < seconds:
        r = run(kernel, threads, window_s)
        if not r.ok:
            return SustainResult(kernel, threads, wins, ok=False, error=r.error)
        extra = {}
        if probe:
            try:
                extra = {k: v for k, v in (probe() or {}).items() if isinstance(v, (int, float))}
            except Exception:  # noqa: BLE001 - telemetry is optional
                extra = {}
        wins.append(Window(round(time.perf_counter() - t0, 1), r.mb_s, extra))
        log(f"[cpu] {wins[-1].t:6.1f}s  {r.mb_s:8.1f} MB/s" + "".join(
            f"  {k}={v}" for k, v in extra.items() if k in ("cpu_package_w", "cpu_tctl_c", "cpu_eff_clock_mhz")))
    return analyse(SustainResult(kernel, threads, wins))


def analyse(res: SustainResult) -> SustainResult:
    w = res.windows
    if len(w) < 3:
        res.burst_mb_s = w[0].mb_s if w else None
        return res
    res.burst_mb_s = max(x.mb_s for x in w[:2])
    tail = w[-max(1, len(w) // 3):]
    res.sustained_mb_s = round(statistics.median(x.mb_s for x in tail), 2)
    res.ratio = round(res.sustained_mb_s / res.burst_mb_s, 3)
    res.drop_after_s = next((x.t for x in w if x.mb_s < 0.95 * res.burst_mb_s), None)
    temps = [x.extra.get("cpu_tctl_c") for x in tail if x.extra.get("cpu_tctl_c") is not None]
    watts = [x.extra.get("cpu_package_w") or x.extra.get("cpu_ppt_w") for x in w]
    watts = [x for x in watts if x is not None]
    if res.ratio >= 0.95:
        res.limiter = "none: sustained matches burst"
    elif temps and max(temps) >= 95:
        res.limiter = f"temperature: Tctl reached {max(temps):.0f} °C, the chip's limit region"
    elif len(watts) >= 3 and watts[-1] < 0.9 * max(watts[:3]):
        res.limiter = (f"power limit: package power fell from {max(watts[:3]):.0f} W to {watts[-1]:.0f} W "
                       "(PPT/STAPM settling, not temperature)")
    else:
        res.limiter = "unknown: run with HWiNFO for CPU power and temperature"
    return res


def scaling(single: CpuResult, multi: CpuResult) -> float | None:
    """Multi-thread speed-up over one thread."""
    if not single.mb_s or not multi.mb_s:
        return None
    return round(multi.mb_s / single.mb_s, 2)


def bench(seconds: float = 5.0, kernels=KERNELS, log=print) -> list[CpuResult]:
    out = []
    n = os.cpu_count() or 1
    for k in kernels:
        for th in (1, n):
            r = run(k, th, seconds)
            out.append(r)
            log(f"[cpu] {k:6s} x{th:<2d} " + (f"{r.mb_s:9.1f} MB/s" if r.ok else f"FAILED: {r.error}"))
    return out


def bench_markdown(results: list[CpuResult], sus: SustainResult | None = None) -> str:
    n = os.cpu_count() or 1
    L = ["# APEX CPU benchmark", "", f"{results[0].impl if results else impl()}; {n} logical CPUs.", "",
         "| Kernel | 1 thread | All threads | Speed-up | Per thread (all) |", "|---|---|---|---|---|"]
    for k in KERNELS:
        rs = {r.threads: r for r in results if r.kernel == k}
        if not rs:
            continue
        one, alln = rs.get(1), rs.get(n)

        def f(r):
            return "-" if not r else (f"{r.mb_s:,.1f} MB/s" if r.ok else f"FAILED: {r.error}")
        sp = scaling(one, alln) if one and alln and one.ok and alln.ok else None
        L.append(f"| {k} | {f(one)} | {f(alln)} | {'-' if sp is None else f'{sp}x'} | "
                 f"{'-' if not alln or not alln.ok else f'{alln.per_thread_mb_s:,.1f} MB/s'} |")
    if sus:
        L += ["", f"**Sustained ({sus.kernel}, {sus.threads} threads, {sus.windows[-1].t if sus.windows else 0:.0f} s):** "
              + (f"burst {sus.burst_mb_s} MB/s, sustained {sus.sustained_mb_s} MB/s "
                 f"({sus.ratio:.0%} of burst" + (f", dropped after {sus.drop_after_s:.0f} s" if sus.drop_after_s else "")
                 + f"). Limiter: {sus.limiter}." if sus.ok and sus.ratio is not None else
                 (f"FAILED: {sus.error}" if not sus.ok else "too short to analyse"))]
    return "\n".join(L) + "\n"


# ------------------------------------------------------------------ lab workloads
from .workloads import Workload  # noqa: E402  (workloads imports nothing from here)


class CpuWorkload(Workload):
    """``{"type": "cpu", "kernel": "zlib", "threads": 0, "seconds": 10}`` - MB/s; threads 0 = all.
    ``{"type": "cpu", "kernel": "zlib", "sustain_s": 180}`` - sustained MB/s (median of the last third)."""
    unit, higher_is_better = "MB/s", True

    def __init__(self, kernel: str = "zlib", threads: int = 0, seconds: float = 10.0, sustain_s: float = 0.0,
                 window_s: float = 5.0):
        if kernel not in KERNELS:
            raise ValueError(f"cpu kernel must be one of {', '.join(KERNELS)}")
        self.kernel, self.threads, self.seconds, self.sustain_s, self.window_s = kernel, threads, seconds, \
            sustain_s, window_s
        tag = "sustained" if sustain_s else ("1t" if threads == 1 else ("mt" if not threads else f"{threads}t"))
        self.name = f"cpu_{kernel}_{tag}"
        self.metric = f"{self.name}_mb_s"

    def run(self, ctx):
        if self.sustain_s:
            s = sustain(self.sustain_s, self.window_s, self.threads or None, self.kernel, log=lambda *_: None)
            d = s.as_dict()
            d["impl"] = s.impl
            if not s.ok:
                return self._result(None, valid=False, error=s.error, details=d)
            return self._result(s.sustained_mb_s or s.burst_mb_s, details=d)
        r = run(self.kernel, self.threads, self.seconds)
        if not r.ok:
            return self._result(None, valid=False, error=r.error, details=r.as_dict())
        return self._result(r.mb_s, details=r.as_dict())
