"""Minimal CUDA driver-API binding (ctypes) and the built-in benchmarks.

Uses only ``nvcuda.dll`` (Windows) / ``libcuda.so.1`` (Linux), which the
NVIDIA display driver installs. Kernels come from :mod:`lbes.kernels` as PTX
and are JIT-compiled by the driver.

Each kernel launch is sized to finish in well under a second, because on
Windows a GPU job that runs longer than the TDR timeout (2 s by default) gets
the display driver reset.
"""

from __future__ import annotations

import ctypes
import os
import sys
import time
from array import array
from dataclasses import dataclass, field

from . import kernels

# CUdevice_attribute values (cuda.h)
ATTR_CLOCK_RATE = 13
ATTR_MULTIPROCESSOR_COUNT = 16
ATTR_KERNEL_EXEC_TIMEOUT = 17
ATTR_PCI_BUS_ID = 33
ATTR_PCI_DEVICE_ID = 34
ATTR_MEMORY_CLOCK_RATE = 36
ATTR_GLOBAL_MEMORY_BUS_WIDTH = 37
ATTR_L2_CACHE_SIZE = 38
ATTR_MAX_THREADS_PER_MULTIPROCESSOR = 39
ATTR_COMPUTE_CAPABILITY_MAJOR = 75
ATTR_COMPUTE_CAPABILITY_MINOR = 76

# CUjit_option values
JIT_INFO_LOG_BUFFER = 3
JIT_INFO_LOG_BUFFER_SIZE_BYTES = 4
JIT_ERROR_LOG_BUFFER = 5
JIT_ERROR_LOG_BUFFER_SIZE_BYTES = 6

CUdeviceptr = ctypes.c_uint64


class CudaError(RuntimeError):
    def __init__(self, call: str, code: int, name: str = "", text: str = ""):
        self.call, self.code, self.name, self.text = call, code, name, text
        super().__init__(f"{call} failed: {code} {name} {text}".strip())


def _load_library(path: str | None = None):
    if path:
        return ctypes.CDLL(path)
    if sys.platform == "win32":
        return ctypes.WinDLL("nvcuda.dll")
    for name in ("libcuda.so.1", "libcuda.so"):
        try:
            return ctypes.CDLL(name)
        except OSError:
            continue
    raise OSError("CUDA driver library not found (is an NVIDIA driver installed?)")


class Driver:
    """Thin checked wrapper around the CUDA driver entry points we use."""

    def __init__(self, lib_path: str | None = None):
        self.lib = _load_library(lib_path)

    def _fn(self, name: str):
        return getattr(self.lib, name)

    def call(self, name: str, *args) -> None:
        res = self._fn(name)(*args)
        if res != 0:
            raise CudaError(name, res, *self.describe(res))

    def describe(self, code: int) -> tuple[str, str]:
        name_p, text_p = ctypes.c_char_p(), ctypes.c_char_p()
        try:
            self._fn("cuGetErrorName")(code, ctypes.byref(name_p))
            self._fn("cuGetErrorString")(code, ctypes.byref(text_p))
        except (AttributeError, OSError):
            pass
        dec = lambda p: p.value.decode(errors="replace") if p.value else ""  # noqa: E731
        return dec(name_p), dec(text_p)


@dataclass
class DeviceInfo:
    name: str
    compute_capability: str
    sm_count: int
    max_threads_per_sm: int
    l2_bytes: int
    bus_width_bits: int
    total_mem_bytes: int
    pci_bus: int
    pci_device: int
    watchdog: bool
    driver_cuda_version: str

    def as_dict(self) -> dict:
        return dict(self.__dict__)


@dataclass
class FmaResult:
    tflops: float
    elapsed_s: float
    launches: int
    iters: int
    threads: int
    errors: int
    first_error: str | None = None

    def as_dict(self) -> dict:
        return dict(self.__dict__)


@dataclass
class BandwidthResult:
    write_gbps: float
    read_gbps: float
    copy_gbps: float
    buffer_mib: int
    errors: int
    details: dict = field(default_factory=dict)

    def as_dict(self) -> dict:
        return dict(self.__dict__)


class CudaBench:
    """Owns one CUDA context and the loaded benchmark module."""

    def __init__(self, device_index: int = 0, lib_path: str | None = None):
        self.drv = Driver(lib_path)
        d = self.drv
        d.call("cuInit", 0)
        self.dev = ctypes.c_int()
        d.call("cuDeviceGet", ctypes.byref(self.dev), device_index)
        # The primary context is the one the CUDA runtime itself uses; its entry
        # points have been stable since CUDA 7 (cuCtxCreate changed in CUDA 13).
        self.ctx = ctypes.c_void_p()
        d.call("cuDevicePrimaryCtxRetain", ctypes.byref(self.ctx), self.dev)
        d.call("cuCtxSetCurrent", self.ctx)
        self.module = ctypes.c_void_p()
        self._load_module(kernels.build_ptx())
        self.fn = {}
        for name in ("fma_chain", "write_pattern", "read_verify", "copy_v4"):
            f = ctypes.c_void_p()
            d.call("cuModuleGetFunction", ctypes.byref(f), self.module, name.encode())
            self.fn[name] = f
        self.info = self._device_info()
        self._golden: dict[int, array] = {}

    # ----------------------------------------------------------------- setup
    def _load_module(self, ptx: str) -> None:
        err = ctypes.create_string_buffer(8192)
        info = ctypes.create_string_buffer(8192)
        opts = (ctypes.c_int * 4)(JIT_ERROR_LOG_BUFFER, JIT_ERROR_LOG_BUFFER_SIZE_BYTES,
                                  JIT_INFO_LOG_BUFFER, JIT_INFO_LOG_BUFFER_SIZE_BYTES)
        vals = (ctypes.c_void_p * 4)(ctypes.cast(err, ctypes.c_void_p).value, 8192,
                                     ctypes.cast(info, ctypes.c_void_p).value, 8192)
        try:
            self.drv.call("cuModuleLoadDataEx", ctypes.byref(self.module),
                          ctypes.c_char_p(ptx.encode()), 4, opts, vals)
        except CudaError as e:
            raise CudaError(e.call, e.code, e.name,
                            e.text + " | JIT log: " + err.value.decode(errors="replace")) from None

    def _attr(self, attr: int) -> int:
        v = ctypes.c_int()
        self.drv.call("cuDeviceGetAttribute", ctypes.byref(v), attr, self.dev)
        return v.value

    def _device_info(self) -> DeviceInfo:
        name = ctypes.create_string_buffer(256)
        self.drv.call("cuDeviceGetName", name, 256, self.dev)
        total = ctypes.c_size_t()
        self.drv.call("cuDeviceTotalMem_v2", ctypes.byref(total), self.dev)
        ver = ctypes.c_int()
        self.drv.call("cuDriverGetVersion", ctypes.byref(ver))
        return DeviceInfo(
            name=name.value.decode(errors="replace"),
            compute_capability=f"{self._attr(ATTR_COMPUTE_CAPABILITY_MAJOR)}.{self._attr(ATTR_COMPUTE_CAPABILITY_MINOR)}",
            sm_count=self._attr(ATTR_MULTIPROCESSOR_COUNT),
            max_threads_per_sm=self._attr(ATTR_MAX_THREADS_PER_MULTIPROCESSOR),
            l2_bytes=self._attr(ATTR_L2_CACHE_SIZE),
            bus_width_bits=self._attr(ATTR_GLOBAL_MEMORY_BUS_WIDTH),
            total_mem_bytes=total.value,
            pci_bus=self._attr(ATTR_PCI_BUS_ID),
            pci_device=self._attr(ATTR_PCI_DEVICE_ID),
            watchdog=bool(self._attr(ATTR_KERNEL_EXEC_TIMEOUT)),
            driver_cuda_version=f"{ver.value // 1000}.{(ver.value % 1000) // 10}",
        )

    def close(self) -> None:
        if getattr(self, "ctx", None) and self.ctx.value:
            try:
                if self.module.value:
                    self.drv.call("cuModuleUnload", self.module)
                    self.module = ctypes.c_void_p()
                self.drv.call("cuDevicePrimaryCtxRelease_v2", self.dev)
            finally:
                self.ctx = ctypes.c_void_p()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    # --------------------------------------------------------------- helpers
    def _alloc(self, nbytes: int) -> CUdeviceptr:
        p = CUdeviceptr()
        self.drv.call("cuMemAlloc_v2", ctypes.byref(p), ctypes.c_size_t(nbytes))
        return p

    def _free(self, p: CUdeviceptr) -> None:
        self.drv.call("cuMemFree_v2", p)

    def _launch(self, fn: str, grid: int, block: int, args: list) -> None:
        # Every argument must be a ctypes scalar; the driver reads each through
        # the pointer array and copies the values at launch time.
        params = (ctypes.c_void_p * len(args))(
            *[ctypes.cast(ctypes.pointer(a), ctypes.c_void_p) for a in args])
        self.drv.call("cuLaunchKernel", self.fn[fn], ctypes.c_uint(grid), ctypes.c_uint(1),
                      ctypes.c_uint(1), ctypes.c_uint(block), ctypes.c_uint(1), ctypes.c_uint(1),
                      ctypes.c_uint(0), None, params, None)

    def _dtoh(self, host_addr: int, dev: CUdeviceptr, nbytes: int) -> None:
        # Host addresses must go through c_void_p: a bare Python int is passed
        # as a 32-bit C int and a 64-bit pointer would be truncated.
        self.drv.call("cuMemcpyDtoH_v2", ctypes.c_void_p(host_addr), dev, ctypes.c_size_t(nbytes))

    def _read_u32(self, dev: CUdeviceptr) -> int:
        v = ctypes.c_uint32()
        self._dtoh(ctypes.addressof(v), dev, 4)
        return int(v.value)

    def _zero_u32(self, dev: CUdeviceptr) -> None:
        self.drv.call("cuMemsetD32_v2", dev, ctypes.c_uint(0), ctypes.c_size_t(1))

    def _sync(self) -> None:
        self.drv.call("cuCtxSynchronize")

    def _timed(self, launch, reps: int) -> float:
        """Run ``launch`` ``reps`` times; return elapsed seconds (GPU events)."""
        start, stop = ctypes.c_void_p(), ctypes.c_void_p()
        self.drv.call("cuEventCreate", ctypes.byref(start), 0)
        self.drv.call("cuEventCreate", ctypes.byref(stop), 0)
        try:
            self.drv.call("cuEventRecord", start, None)
            for _ in range(reps):
                launch()
            self.drv.call("cuEventRecord", stop, None)
            self.drv.call("cuEventSynchronize", stop)
            ms = ctypes.c_float()
            self.drv.call("cuEventElapsedTime", ctypes.byref(ms), start, stop)
            return ms.value / 1000.0
        finally:
            self.drv.call("cuEventDestroy_v2", start)
            self.drv.call("cuEventDestroy_v2", stop)

    # ------------------------------------------------------------ workloads
    def _fma_geometry(self) -> tuple[int, int]:
        block = 256
        blocks_per_sm = max(1, self.info.max_threads_per_sm // block)
        grid = self.info.sm_count * blocks_per_sm * 4   # four full waves
        return grid, block

    def _fma_expected_table(self, iters: int) -> array:
        if iters not in self._golden:
            self._golden[iters] = array("f", [kernels.fma_expected(t, iters) for t in range(1024)])
        return self._golden[iters]

    def fma(self, seconds: float = 5.0, target_launch_s: float = 0.15,
            verify: bool = True) -> FmaResult:
        """FP32 FMA throughput (compute-bound: scales with SM count x clock).

        Launches run back to back so the GPU stays loaded the whole time (the
        power and clock telemetry then reflects a sustained load). Each thread
        checks its own result on the GPU; the error counter is read once per
        ~1 s batch, and the final output is re-checked on the CPU.
        """
        grid, block = self._fma_geometry()
        threads = grid * block
        out, err = self._alloc(threads * 4), self._alloc(4)
        try:
            a, b = ctypes.c_float(1.0), ctypes.c_float(0.5)
            self._zero_u32(err)
            # Calibrate loop trips so one launch takes ~target_launch_s.
            iters = 256
            while True:
                it = ctypes.c_uint32(iters)
                t = self._timed(lambda: self._launch("fma_chain", grid, block, [out, it, a, b, err]), 1)
                if t >= target_launch_s * 0.5 or iters >= kernels.FMA_MAX_ITERS:
                    break
                iters = min(kernels.FMA_MAX_ITERS, int(iters * max(2.0, target_launch_s / max(t, 1e-6))))
            if t > 0:
                iters = max(64, min(kernels.FMA_MAX_ITERS, int(iters * target_launch_s / t)))
            it = ctypes.c_uint32(iters)
            per_batch = max(1, int(round(1.0 / target_launch_s)))
            launches, busy = 0, 0.0
            self._zero_u32(err)
            deadline = time.monotonic() + seconds
            errors = 0
            while time.monotonic() < deadline:
                busy += self._timed(
                    lambda: self._launch("fma_chain", grid, block, [out, it, a, b, err]), per_batch)
                launches += per_batch
                errors = self._read_u32(err) if verify else 0
                if errors:
                    break
            first_error = None
            if verify:
                host = array("f", bytes(threads * 4))
                self._dtoh(host.buffer_info()[0], out, threads * 4)
                table = self._fma_expected_table(iters)
                for i in range(threads):
                    if host[i] != table[i & 1023]:
                        first_error = f"thread {i}: got {host[i]!r} expected {table[i & 1023]!r}"
                        errors = max(errors, 1)
                        break
            flops = kernels.fma_flops(threads, iters) * launches
            return FmaResult(tflops=flops / busy / 1e12 if busy else 0.0, elapsed_s=busy,
                             launches=launches, iters=iters, threads=threads,
                             errors=errors, first_error=first_error)
        finally:
            self._free(out)
            self._free(err)

    def bandwidth(self, buffer_mib: int = 512, seconds: float = 4.0,
                  seed: int = 0x5EED1234) -> BandwidthResult:
        """VRAM write / read+verify / copy bandwidth in GB/s (10^9 bytes/s)."""
        nbytes = buffer_mib * 1024 * 1024
        n4 = ctypes.c_uint64(nbytes // 16)
        grid, block = self.info.sm_count * 8, 256
        src, dst = self._alloc(nbytes), self._alloc(nbytes)
        err = self._alloc(4)
        try:
            s = ctypes.c_uint32(seed & 0xFFFFFFFF)
            self._zero_u32(err)
            write = lambda: self._launch("write_pattern", grid, block, [src, n4, s])  # noqa: E731
            read = lambda: self._launch("read_verify", grid, block, [src, n4, s, err])  # noqa: E731
            copy = lambda: self._launch("copy_v4", grid, block, [dst, src, n4])  # noqa: E731
            write()
            self._sync()
            # Calibrate repetitions from one timed read.
            one = max(self._timed(read, 1), 1e-5)
            reps = max(3, int((seconds / 3) / one))
            t_w = self._timed(write, reps)
            t_r = self._timed(read, reps)
            t_c = self._timed(copy, reps)
            # Verify the copy destination too (same seed, same positions).
            dread = lambda: self._launch("read_verify", grid, block, [dst, n4, s, err])  # noqa: E731
            dread()
            self._sync()
            errors = self._read_u32(err)
            gb = nbytes / 1e9
            return BandwidthResult(
                write_gbps=gb * reps / t_w, read_gbps=gb * reps / t_r,
                copy_gbps=2 * gb * reps / t_c, buffer_mib=buffer_mib,
                errors=errors, details={"reps": reps})
        finally:
            for p in (src, dst, err):
                self._free(p)

    def stress(self, seconds: float, on_tick=None) -> dict:
        """Alternate verified FMA and memory passes; stop at the first error."""
        t0 = time.monotonic()
        loops, fma_err, mem_err, seed = 0, 0, 0, 1
        last_fma = last_bw = None
        while time.monotonic() - t0 < seconds:
            r = self.fma(seconds=min(3.0, max(0.5, seconds / 10)))
            last_fma = r.tflops
            fma_err += r.errors
            b = self.bandwidth(buffer_mib=256, seconds=1.0, seed=(0x9E3779B9 * seed) & 0xFFFFFFFF)
            last_bw = b.read_gbps
            mem_err += b.errors
            loops, seed = loops + 1, seed + 1
            if on_tick:
                on_tick(loops, r, b)
            if fma_err or mem_err:
                break
        return {"loops": loops, "fma_errors": fma_err, "mem_errors": mem_err,
                "last_tflops": last_fma, "last_read_gbps": last_bw,
                "elapsed_s": time.monotonic() - t0}


def available() -> tuple[bool, str]:
    """Return (ok, reason) without creating a context."""
    try:
        drv = Driver()
        res = drv._fn("cuInit")(0)
        if res != 0:
            return False, "cuInit returned %d %s" % (res, " ".join(drv.describe(res)))
        n = ctypes.c_int()
        drv.call("cuDeviceGetCount", ctypes.byref(n))
        return (n.value > 0, f"{n.value} CUDA device(s)")
    except (OSError, CudaError, AttributeError) as e:
        return False, str(e)


if __name__ == "__main__":  # pragma: no cover - manual smoke test
    ok, why = available()
    print("CUDA:", ok, why)
    if ok:
        with CudaBench(int(os.environ.get("LBES_DEVICE", "0"))) as cb:
            print(cb.info.as_dict())
            print(cb.fma(seconds=2).as_dict())
            print(cb.bandwidth(seconds=2).as_dict())
