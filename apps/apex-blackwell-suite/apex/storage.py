"""Storage lab: what the drive really delivers, where the work lives, and what to move.

The benchmark is deliberately conservative about data:

* it reads and writes **only its own test file** (``apex-storage-<pid>-<n>.bin``) in the
  folder you choose, refuses to start without the file size plus a margin of free space,
  and deletes the file afterwards whatever happens;
* every block it writes carries its block number and a generation counter, and every
  block it reads back is compared with what was written. A mismatch fails the run
  loudly: a drive that returns the wrong data is not fast, it is broken.

Reads bypass the OS file cache so they measure the drive, not RAM:
``FILE_FLAG_NO_BUFFERING`` on Windows, ``O_DIRECT`` on Linux, or, where the filesystem
refuses ``O_DIRECT``, ``posix_fadvise(DONTNEED)`` after an ``fsync``, which drops the
file's clean pages. The method used is in every result. On a RAM-backed filesystem
(tmpfs) the result is labelled as not a drive measurement.

Tests (each its own lab workload, ``{"type": "storage", "test": ...}``):

``seq_write``    1 MiB writes plus fsync, MB/s (what copying and cooking do)
``seq_read``     1 MiB uncached reads, one at a time, MB/s (asset and level loading)
``rand_read``    4 KiB uncached reads at random offsets; ``threads`` 1 = QD1 latency and IOPS
                 (what editor and Windows responsiveness depend on), 8 = parallel IOPS
``rand_write``   4 KiB durable (write-through / fdatasync) writes, IOPS and latency
                 (databases, the DDC, shader caches)

Data written is random (incompressible within a block) and repeats every 1 MiB, so a
controller that compressed data would gain nothing; one that deduplicated at 1 MiB
could, which consumer NVMe drives do not do.
"""
from __future__ import annotations

import json
import os
import random
import shutil
import struct
import subprocess
import threading
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .winsys import IS_WINDOWS

BLOCK = 4096
CHUNK = 1 << 20
PER_CHUNK = CHUNK // BLOCK
MIB = 1 << 20
GIB = 1 << 30
TESTS = ("seq_write", "seq_read", "rand_read", "rand_write")
_counter = 0
_counter_lock = threading.Lock()


class StorageError(RuntimeError):
    pass


class IntegrityError(StorageError):
    """The drive returned data that differs from what was written."""


# ------------------------------------------------------------------ data pattern
class Pattern:
    """Block b at generation g = 16-byte header (b, g) + 4080 bytes of a 1 MiB random base."""

    def __init__(self, seed: int | None = None):
        self.base = random.Random(seed).randbytes(CHUNK) if seed is not None else os.urandom(CHUNK)

    def block(self, b: int, gen: int = 0) -> bytes:
        off = (b % PER_CHUNK) * BLOCK
        return struct.pack("<QQ", b, gen) + self.base[off + 16:off + BLOCK]

    def chunk(self, c: int, gens: dict[int, int] | None = None) -> bytes:
        first = c * PER_CHUNK
        return b"".join(self.block(b, (gens or {}).get(b, 0)) for b in range(first, first + PER_CHUNK))

    def check(self, b: int, data, gen: int = 0) -> None:
        if bytes(data[:BLOCK]) != self.block(b, gen):
            got = struct.unpack("<QQ", bytes(data[:16])) if len(data) >= 16 else ("?", "?")
            what = "header matches but the payload differs" if got == (b, gen) else \
                f"read back the header of (block {got[0]}, gen {got[1]})"
            raise IntegrityError(f"block {b} gen {gen}: {what}")


# ------------------------------------------------------------------ uncached file access
def _ram_backed(path: Path) -> bool:
    if IS_WINDOWS:
        return False
    try:
        best, fs = "", ""
        p = str(Path(path).resolve())
        for line in Path("/proc/mounts").read_text().splitlines():
            parts = line.split()
            if len(parts) > 2 and (p == parts[1] or p.startswith(parts[1].rstrip("/") + "/")) and \
                    len(parts[1]) > len(best):
                best, fs = parts[1], parts[2]
        return fs in ("tmpfs", "ramfs")
    except OSError:
        return False


class RawFile:
    """Positional reads/writes that bypass the OS cache where the platform allows it."""

    def __init__(self, path: Path, write: bool = False, size: int = CHUNK):
        self.path, self.write, self.size = Path(path), write, size
        self.mode = "buffered"
        if IS_WINDOWS:
            self._open_windows()
        else:
            self._open_posix()

    # --- Windows: CreateFile(FILE_FLAG_NO_BUFFERING [| WRITE_THROUGH]) + page-aligned VirtualAlloc buffer
    def _open_windows(self):
        import ctypes
        from ctypes import wintypes as wt
        k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.CreateFileW.restype = wt.HANDLE
        k.CreateFileW.argtypes = [wt.LPCWSTR, wt.DWORD, wt.DWORD, ctypes.c_void_p, wt.DWORD, wt.DWORD, wt.HANDLE]
        k.VirtualAlloc.restype = ctypes.c_void_p
        k.VirtualAlloc.argtypes = [ctypes.c_void_p, ctypes.c_size_t, wt.DWORD, wt.DWORD]
        k.VirtualFree.argtypes = [ctypes.c_void_p, ctypes.c_size_t, wt.DWORD]
        k.ReadFile.argtypes = k.WriteFile.argtypes = [wt.HANDLE, ctypes.c_void_p, wt.DWORD,
                                                      ctypes.POINTER(wt.DWORD), ctypes.c_void_p]
        k.CloseHandle.argtypes = [wt.HANDLE]

        class OVERLAPPED(ctypes.Structure):
            _fields_ = [("Internal", ctypes.c_size_t), ("InternalHigh", ctypes.c_size_t),
                        ("Offset", wt.DWORD), ("OffsetHigh", wt.DWORD), ("hEvent", wt.HANDLE)]
        self._k, self._ct, self._wt, self._OV = k, ctypes, wt, OVERLAPPED
        access = 0x80000000 | (0x40000000 if self.write else 0)            # GENERIC_READ | GENERIC_WRITE
        flags = 0x20000000 | (0x80000000 if self.write else 0)             # NO_BUFFERING | WRITE_THROUGH
        h = k.CreateFileW(str(self.path), access, 0x1 | 0x2, None, 3, flags, None)   # OPEN_EXISTING
        if h is None or h == ctypes.c_void_p(-1).value:
            raise StorageError(f"CreateFile failed ({ctypes.get_last_error()}) for {self.path}")
        self._h = h
        self._addr = k.VirtualAlloc(None, self.size, 0x3000, 0x04)           # MEM_COMMIT|RESERVE, RW
        if not self._addr:
            k.CloseHandle(h)
            raise StorageError("VirtualAlloc failed")
        self._buf = memoryview((ctypes.c_ubyte * self.size).from_address(self._addr)).cast("B")
        self.mode = "uncached (FILE_FLAG_NO_BUFFERING" + (", WRITE_THROUGH)" if self.write else ")")

    def _ov(self, offset: int):
        ov = self._OV()
        ov.Offset, ov.OffsetHigh = offset & 0xFFFFFFFF, offset >> 32
        return ov

    # --- POSIX: O_DIRECT with an mmap (page-aligned) buffer, else fadvise
    def _open_posix(self):
        import mmap
        self._buf = mmap.mmap(-1, self.size)
        flags = (os.O_RDWR if self.write else os.O_RDONLY) | getattr(os, "O_CLOEXEC", 0)
        direct = getattr(os, "O_DIRECT", 0)
        self._fd = None
        if direct and not _ram_backed(self.path):
            try:
                self._fd = os.open(self.path, flags | direct)
                self.mode = "uncached (O_DIRECT)"
            except OSError:
                self._fd = None
        if self._fd is None:
            self._fd = os.open(self.path, flags)
            if _ram_backed(self.path):
                self.mode = "RAM-backed filesystem: not a drive measurement"
            elif hasattr(os, "posix_fadvise"):
                os.posix_fadvise(self._fd, 0, 0, os.POSIX_FADV_DONTNEED)
                self.mode = "cache dropped (fsync + POSIX_FADV_DONTNEED; O_DIRECT refused)"
            else:
                self.mode = "buffered (cached: not a drive measurement)"

    def pread(self, offset: int, n: int) -> memoryview:
        if IS_WINDOWS:
            got = self._wt.DWORD()
            ov = self._ov(offset)
            if not self._k.ReadFile(self._h, self._addr, n, self._ct.byref(got), self._ct.byref(ov)):
                raise StorageError(f"ReadFile failed ({self._ct.get_last_error()}) at {offset}")
            return self._buf[:got.value]
        mv = memoryview(self._buf)[:n]
        try:
            got = os.preadv(self._fd, [mv], offset)
        except OSError as e:
            if e.errno != 22 or not self.mode.startswith("uncached"):      # EINVAL: O_DIRECT refused at read time
                raise
            self._downgrade()
            got = os.preadv(self._fd, [mv], offset)
        if self.mode.startswith("cache dropped"):
            os.posix_fadvise(self._fd, offset, n, os.POSIX_FADV_DONTNEED)
        return mv[:got]

    def _downgrade(self) -> None:
        os.close(self._fd)
        self._fd = os.open(self.path, (os.O_RDWR if self.write else os.O_RDONLY) | getattr(os, "O_CLOEXEC", 0))
        os.posix_fadvise(self._fd, 0, 0, os.POSIX_FADV_DONTNEED)
        self.mode = "cache dropped (fsync + POSIX_FADV_DONTNEED; O_DIRECT refused)"

    def pwrite(self, offset: int, data: bytes) -> None:
        n = len(data)
        if IS_WINDOWS:
            self._ct.memmove(self._addr, data, n)
            done = self._wt.DWORD()
            ov = self._ov(offset)
            if not self._k.WriteFile(self._h, self._addr, n, self._ct.byref(done), self._ct.byref(ov)) \
                    or done.value != n:
                raise StorageError(f"WriteFile failed ({self._ct.get_last_error()}) at {offset}")
            return
        mv = memoryview(self._buf)[:n]
        mv[:] = data
        try:
            done = os.pwritev(self._fd, [mv], offset)
        except OSError as e:
            if e.errno != 22 or not self.mode.startswith("uncached"):
                raise
            self._downgrade()
            done = os.pwritev(self._fd, [mv], offset)
        if done != n:
            raise StorageError(f"short write at {offset}")
        # O_DIRECT skips the cache but not the drive's own write cache: sync every write, like a database.
        (os.fdatasync if hasattr(os, "fdatasync") else os.fsync)(self._fd)

    def close(self) -> None:
        if IS_WINDOWS:
            if getattr(self, "_h", None):
                self._k.CloseHandle(self._h)
                self._h = None
            if getattr(self, "_addr", None):
                self._buf = None
                self._k.VirtualFree(self._addr, 0, 0x8000)                  # MEM_RELEASE
                self._addr = None
            return
        if self._fd is not None:
            os.close(self._fd)
            self._fd = None
        try:
            self._buf.close()
        except BufferError:          # a caller still holds a view of the last read; freed with it
            pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


# ------------------------------------------------------------------ the test file
@dataclass
class StorageResult:
    test: str
    value: float | None = None
    unit: str = ""
    ok: bool = True
    error: str | None = None
    threads: int = 1
    ops: int = 0
    seconds: float = 0.0
    lat_us_p50: float | None = None
    lat_us_p99: float | None = None
    mode: str = ""
    verified_blocks: int = 0
    path: str = ""
    size_mib: int = 0

    def as_dict(self) -> dict:
        return asdict(self)


@dataclass
class TestFile:
    """A test file of ``size_mib`` written with the pattern; deleted on close."""
    folder: Path
    size_mib: int = 1024
    seed: int | None = None
    path: Path = field(init=False)
    pattern: Pattern = field(init=False)
    gens: dict = field(default_factory=dict)
    write_seconds: float = 0.0

    def __post_init__(self):
        global _counter
        self.folder = Path(self.folder)
        self.folder.mkdir(parents=True, exist_ok=True)
        need = self.size_mib * MIB
        free = shutil.disk_usage(self.folder).free
        margin = max(2 * GIB, need // 10)
        if free < need + margin:
            raise StorageError(f"not enough free space in {self.folder}: {free / GIB:.1f} GiB free, the test needs "
                               f"{(need + margin) / GIB:.1f} GiB (file plus margin). Use --size-mib or another folder.")
        with _counter_lock:
            _counter += 1
            n = _counter
        self.path = self.folder / f"apex-storage-{os.getpid()}-{n}.bin"
        if self.path.exists():
            raise StorageError(f"{self.path} already exists; refusing to touch it")
        self.pattern = Pattern(self.seed)
        self._fill()

    @property
    def blocks(self) -> int:
        return self.size_mib * PER_CHUNK

    def _fill(self) -> None:
        t0 = time.perf_counter()
        with open(self.path, "xb", buffering=0) as f:
            for c in range(self.size_mib):
                f.write(self.pattern.chunk(c))
            f.flush()
            os.fsync(f.fileno())
        self.write_seconds = time.perf_counter() - t0

    def close(self) -> None:
        try:
            self.path.unlink(missing_ok=True)
        except OSError:
            pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


def _pct(xs: list[float], p: float) -> float | None:
    if not xs:
        return None
    xs = sorted(xs)
    return round(xs[min(len(xs) - 1, int(p / 100 * (len(xs) - 1)))], 1)


def seq_write(tf: TestFile) -> StorageResult:
    """The fill that made the file, timed through fsync."""
    mode = "RAM-backed filesystem: not a drive measurement" if _ram_backed(tf.path) else "buffered writes + fsync"
    return StorageResult("seq_write", round(tf.size_mib * MIB / tf.write_seconds / 1e6, 1), "MB/s",
                         ops=tf.size_mib, seconds=round(tf.write_seconds, 3), mode=mode,
                         path=str(tf.path.parent), size_mib=tf.size_mib)


def seq_read(tf: TestFile) -> StorageResult:
    with RawFile(tf.path, size=CHUNK) as rf:
        t0, verified = time.perf_counter(), 0
        for c in range(tf.size_mib):
            data = rf.pread(c * CHUNK, CHUNK)
            if len(data) != CHUNK:
                raise StorageError(f"short read at chunk {c}")
            expect = tf.pattern.chunk(c, tf.gens)
            if data != expect:                          # memcmp; find the block only when it differs
                for i in range(PER_CHUNK):
                    b = c * PER_CHUNK + i
                    tf.pattern.check(b, data[i * BLOCK:(i + 1) * BLOCK], tf.gens.get(b, 0))
            verified += PER_CHUNK
        dt = time.perf_counter() - t0
        return StorageResult("seq_read", round(tf.size_mib * MIB / dt / 1e6, 1), "MB/s", ops=tf.size_mib,
                             seconds=round(dt, 3), mode=rf.mode, verified_blocks=verified,
                             path=str(tf.path.parent), size_mib=tf.size_mib)


def _rand_worker(tf: TestFile, seconds: float, seed: int, lats: list, counts: list, notes: list,
                 verified: list, write: bool, gen_lock: threading.Lock, start: threading.Event):
    rng = random.Random(seed)
    n = v = 0
    try:
        with RawFile(tf.path, write=write, size=BLOCK) as rf:
            mode = rf.mode
            start.wait()
            end = time.perf_counter() + seconds
            while True:
                b = rng.randrange(tf.blocks)
                t = time.perf_counter_ns()
                if write:
                    with gen_lock:
                        g = tf.gens.get(b, 0) + 1
                        tf.gens[b] = g
                        rf.pwrite(b * BLOCK, tf.pattern.block(b, g))
                else:
                    data = rf.pread(b * BLOCK, BLOCK)
                lats.append((time.perf_counter_ns() - t) / 1000.0)
                if not write:
                    tf.pattern.check(b, data, tf.gens.get(b, 0))
                    v += 1
                n += 1
                if time.perf_counter() >= end:
                    break
            counts.append(n)
            verified.append(v)
            notes.append(("mode", mode))
    except Exception as e:  # noqa: BLE001 - reported per thread
        notes.append(("error", e))


def rand_io(tf: TestFile, write: bool = False, threads: int = 1, seconds: float = 5.0) -> StorageResult:
    """4 KiB random reads (verified) or durable writes over the whole file, ``threads`` at once.
    Writes take a lock per write so generation numbers stay exact; for writes use threads=1."""
    lats: list[float] = []
    counts: list[int] = []
    verified: list[int] = []
    errors: list = []
    lock, start = threading.Lock(), threading.Event()
    ts = [threading.Thread(target=_rand_worker, args=(tf, seconds, 1000 + i, lats, counts, errors, verified,
                                                      write, lock, start), daemon=True) for i in range(threads)]
    for t in ts:
        t.start()
    t0 = time.perf_counter()
    start.set()
    for t in ts:
        t.join(seconds + 120)
    dt = time.perf_counter() - t0
    name = "rand_write" if write else "rand_read"
    errs = [e for k, e in errors if k == "error"]
    modes = sorted({m for k, m in errors if k == "mode"})
    if errs:
        if any(isinstance(e, IntegrityError) for e in errs):
            raise next(e for e in errs if isinstance(e, IntegrityError))
        return StorageResult(name, None, "IOPS", ok=False, error=str(errs[0]), threads=threads)
    total = sum(counts)
    res = StorageResult(name, round(total / dt), "IOPS", threads=threads, ops=total, seconds=round(dt, 3),
                        lat_us_p50=_pct(lats, 50), lat_us_p99=_pct(lats, 99), mode=", ".join(modes),
                        verified_blocks=sum(verified), path=str(tf.path.parent), size_mib=tf.size_mib)
    if write:                                               # read every rewritten block back
        with RawFile(tf.path, size=BLOCK) as rf:
            for b, g in tf.gens.items():
                tf.pattern.check(b, rf.pread(b * BLOCK, BLOCK), g)
            res.verified_blocks = len(tf.gens)
    return res


def run_test(test: str, folder: Path, size_mib: int = 1024, threads: int = 1, seconds: float = 5.0,
             seed: int | None = None) -> StorageResult:
    """One test on a fresh file (made, measured, verified, deleted)."""
    if test not in TESTS:
        raise ValueError(f"test must be one of {', '.join(TESTS)}")
    try:
        with TestFile(folder, size_mib, seed) as tf:
            if test == "seq_write":
                return seq_write(tf)
            if test == "seq_read":
                return seq_read(tf)
            return rand_io(tf, write=test == "rand_write", threads=1 if test == "rand_write" else threads,
                           seconds=seconds)
    except IntegrityError as e:
        return StorageResult(test, None, ok=False, error=f"DATA INTEGRITY FAILURE: {e}", path=str(folder))
    except (StorageError, OSError) as e:
        return StorageResult(test, None, ok=False, error=str(e), path=str(folder))


def bench(folder: Path, size_mib: int = 1024, seconds: float = 5.0, qd: int = 8, log=print) -> list[StorageResult]:
    """The full set on one file: seq write, seq read, random read QD1 and QD``qd``, random write."""
    out: list[StorageResult] = []
    try:
        with TestFile(folder, size_mib) as tf:
            out.append(seq_write(tf))
            log(f"[storage] seq write {out[-1].value} MB/s")
            out.append(seq_read(tf))
            log(f"[storage] seq read  {out[-1].value} MB/s ({out[-1].mode})")
            for th in (1, qd):
                out.append(rand_io(tf, threads=th, seconds=seconds))
                r = out[-1]
                log(f"[storage] 4K random read x{th}: {r.value} IOPS, p50 {r.lat_us_p50} us, p99 {r.lat_us_p99} us")
            out.append(rand_io(tf, write=True, seconds=seconds))
            r = out[-1]
            log(f"[storage] 4K random durable write: {r.value} IOPS, p50 {r.lat_us_p50} us; "
                f"{r.verified_blocks} rewritten blocks verified")
            out.append(seq_read(tf))                        # re-read everything, rewritten blocks included
            out[-1].test = "verify_all"
            log(f"[storage] full re-read verified {out[-1].verified_blocks} blocks")
    except IntegrityError as e:
        out.append(StorageResult("verify", None, ok=False, error=f"DATA INTEGRITY FAILURE: {e}", path=str(folder)))
        log(f"[storage] {out[-1].error}")
    except (StorageError, OSError) as e:
        out.append(StorageResult("setup", None, ok=False, error=str(e), path=str(folder)))
        log(f"[storage] {e}")
    return out


def bench_markdown(results: list[StorageResult], loc: dict | None = None) -> str:
    L = ["# APEX storage lab", ""]
    if loc:
        L.append(f"Folder `{loc.get('path')}` on {loc.get('drive')} ({loc.get('filesystem') or 'filesystem ?'}, "
                 f"{loc.get('drive_type') or 'type ?'}), {loc.get('free_gb')} GiB free" +
                 (", **inside OneDrive**" if loc.get("onedrive") else "") + ".")
        L.append("")
    L += ["| Test | Result | Threads | p50 latency | p99 latency | Verified blocks | Cache bypass |",
          "|---|---|---|---|---|---|---|"]
    for r in results:
        if not r.ok:
            L.append(f"| {r.test} | FAILED: {r.error} | | | | | |")
            continue
        val = "-" if r.value is None else f"{r.value:,} {r.unit}"
        L.append(f"| {r.test} | {val} | {r.threads} | {'-' if r.lat_us_p50 is None else f'{r.lat_us_p50} us'} | "
                 f"{'-' if r.lat_us_p99 is None else f'{r.lat_us_p99} us'} | {r.verified_blocks:,} | {r.mode} |")
    return "\n".join(L) + "\n"


# ------------------------------------------------------------------ drives and placement
def drives() -> dict:
    """Physical disks and volumes (Windows, via the Storage cmdlets; read-only)."""
    if not IS_WINDOWS:
        return {"note": "drive inventory needs Windows (Get-PhysicalDisk)"}
    ps = ("$d = Get-PhysicalDisk | Select-Object DeviceId,FriendlyName,MediaType,BusType,Size,FirmwareVersion,"
          "HealthStatus,SpindleSpeed; $p = Get-Partition | Where-Object DriveLetter | "
          "Select-Object DriveLetter,DiskNumber; $v = Get-Volume | Where-Object DriveLetter | "
          "Select-Object DriveLetter,FileSystem,FileSystemLabel,Size,SizeRemaining,DriveType; "
          "@{disks=@($d); partitions=@($p); volumes=@($v)} | ConvertTo-Json -Depth 4 -Compress")
    try:
        p = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True,
                           text=True, timeout=60)
        data = json.loads(p.stdout or "{}")
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError) as e:
        return {"error": str(e)}
    disks = {str(d.get("DeviceId")): d for d in data.get("disks") or []}
    vols = []
    for v in data.get("volumes") or []:
        letter = str(v.get("DriveLetter"))
        part = next((x for x in data.get("partitions") or [] if str(x.get("DriveLetter")) == letter), {})
        disk = disks.get(str(part.get("DiskNumber")), {})
        vols.append({"letter": letter, "filesystem": v.get("FileSystem"), "label": v.get("FileSystemLabel"),
                     "size_gb": round((v.get("Size") or 0) / GIB, 1),
                     "free_gb": round((v.get("SizeRemaining") or 0) / GIB, 1), "disk": disk.get("FriendlyName"),
                     "bus": disk.get("BusType"), "media": disk.get("MediaType"), "health": disk.get("HealthStatus"),
                     "dev_drive": (v.get("FileSystem") or "").upper() == "REFS"})
    return {"disks": list(disks.values()), "volumes": vols}


def default_locations(env: dict | None = None) -> dict[str, Path]:
    """Caches and scratch folders whose drive matters (Windows paths; missing ones are skipped)."""
    env = env if env is not None else dict(os.environ)
    la, tmp = env.get("LOCALAPPDATA"), env.get("TEMP") or env.get("TMP")
    out: dict[str, Path] = {}
    if la:
        out["UE Zen DDC"] = Path(la) / "UnrealEngine" / "Common" / "Zen"
        out["NVIDIA shader cache (DX)"] = Path(la) / "NVIDIA" / "DXCache"
        out["NVIDIA shader cache (GL/Vulkan)"] = Path(la) / "NVIDIA" / "GLCache"
        out["D3D shader cache"] = Path(la) / "D3DSCache"
    if tmp:
        out["Temp"] = Path(tmp)
    return out


def placement(paths: dict[str, Path], measure: bool = True, env: dict | None = None,
              windows_build: int | None = None) -> list[dict]:
    """Where each folder lives and whether that costs time. Never moves anything."""
    from .ue5 import dir_size_gb, location_info
    rows = []
    for name, p in paths.items():
        p = Path(p)
        if not p.exists():
            rows.append({"name": name, "path": str(p), "exists": False, "advice": []})
            continue
        info = location_info(p, env)
        row = {"name": name, "path": str(p), "exists": True, **info, "advice": []}
        if measure and p.is_dir():
            row["size_gb"], row["size_complete"] = dir_size_gb(p, max_seconds=10)
        adv = row["advice"]
        if info.get("onedrive"):
            adv.append("inside OneDrive: sync and on-demand placeholders slow every write and first read; move it out")
        if info.get("drive_type") in ("removable", "network"):
            adv.append(f"on a {info['drive_type']} drive: move it to the internal NVMe")
        free, total = info.get("free_gb"), info.get("total_gb")
        if free is not None and total and (free < 20 or free / total < 0.1):
            adv.append(f"only {free} GiB free on {info.get('drive')}: caches get evicted and SSD writes slow down "
                       "when nearly full")
        if name.startswith(("UE ", "Unreal")) and info.get("filesystem") and info["filesystem"].upper() != "REFS" \
                and (windows_build or 0) >= 22621:
            adv.append("a Dev Drive (ReFS; Microsoft's supported developer volume) is designed for this; measure "
                       "a cook and a cold DDC fill before and after with apex lab")
        rows.append(row)
    return rows


def placement_markdown(rows: list[dict], inv: dict | None = None) -> str:
    L = ["# Where the work lives", ""]
    if inv and inv.get("volumes"):
        L += ["| Volume | Filesystem | Size | Free | Disk | Bus | Media | Health |", "|---|---|---|---|---|---|---|---|"]
        for v in inv["volumes"]:
            L.append(f"| {v['letter']}: {v.get('label') or ''} | {v['filesystem']}{' (Dev Drive?)' if v['dev_drive'] else ''}"
                     f" | {v['size_gb']} GiB | {v['free_gb']} GiB | {v.get('disk')} | {v.get('bus')} | {v.get('media')} | "
                     f"{v.get('health')} |")
        L.append("")
    L += ["| Folder | Path | Drive | Filesystem | Size | Advice |", "|---|---|---|---|---|---|"]
    for r in rows:
        if not r["exists"]:
            L.append(f"| {r['name']} | `{r['path']}` | - | - | - | not present |")
            continue
        size = "-" if r.get("size_gb") is None else f"{r['size_gb']} GiB" + ("" if r.get("size_complete", True) else "+")
        L.append(f"| {r['name']} | `{r['path']}` | {r.get('drive')} | {r.get('filesystem') or '-'} | {size} | "
                 f"{'; '.join(r['advice']) or 'fine'} |")
    return "\n".join(L) + "\n"


# ------------------------------------------------------------------ lab workload
from .workloads import Workload  # noqa: E402  (workloads imports nothing from here)


class StorageWorkload(Workload):
    """``{"type": "storage", "test": "rand_read", "path": "D:\\\\apex-bench", "threads": 1, "size_mib": 1024}``.

    Names: storage_seq_write / storage_seq_read (MB/s), storage_rand_read_qd<threads> /
    storage_rand_write (IOPS). Only its own file is touched; data is verified."""
    higher_is_better = True

    def __init__(self, test: str, path: str | None = None, size_mib: int = 1024, threads: int = 1,
                 seconds: float = 5.0):
        if test not in TESTS:
            raise ValueError(f"storage test must be one of {', '.join(TESTS)}")
        self.test, self.path, self.size_mib, self.threads, self.seconds = test, path, size_mib, threads, seconds
        self.name = f"storage_{test}" + (f"_qd{threads}" if test == "rand_read" else "")
        self.metric = self.name
        self.unit = "MB/s" if test.startswith("seq") else "IOPS"

    def run(self, ctx):
        folder = Path(self.path) if self.path else Path(ctx.workdir) / "storage"
        r = run_test(self.test, folder, self.size_mib, self.threads, self.seconds)
        d = r.as_dict()
        if not r.ok:
            return self._result(None, valid=False, error=r.error, details=d)
        if not r.mode.startswith(("uncached", "cache dropped", "buffered writes")):
            return self._result(r.value, valid=False, error=f"not a drive measurement: {r.mode}", details=d)
        return self._result(r.value, details=d)

