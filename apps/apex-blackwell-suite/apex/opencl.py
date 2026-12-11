"""Cross-vendor GPU compute benchmark through OpenCL (ctypes, no dependencies).

Why: the CUDA kernels only run on NVIDIA. To compare the laptop with the
Radeon RX 6700 XT desktop on *the same code*, the same self-verifying FP32 FMA
and memory-bandwidth kernels are provided in OpenCL C, which both NVIDIA and AMD
drivers ship (``OpenCL.dll`` on Windows). The arithmetic is identical to
:mod:`apex.kernels`, so :func:`apex.kernels.fma_expected` checks the results.

Caveat for comparisons: OpenCL is not the API games or Blender use, and driver
compilers differ. Treat these as hardware throughput probes (FP32 rate, DRAM
bandwidth), not as application performance.
"""

from __future__ import annotations

import ctypes
import ctypes.util
import sys
import time
from array import array
from dataclasses import dataclass, field

from . import kernels

CL_SUCCESS = 0
CL_DEVICE_TYPE_GPU = 1 << 2
CL_DEVICE_TYPE_ALL = 0xFFFFFFFF
CL_DEVICE_NAME, CL_DEVICE_VENDOR, CL_DRIVER_VERSION = 0x102B, 0x102C, 0x102D
CL_DEVICE_TYPE = 0x1000
CL_DEVICE_MAX_COMPUTE_UNITS, CL_DEVICE_MAX_CLOCK_FREQUENCY = 0x1002, 0x100C
CL_DEVICE_GLOBAL_MEM_SIZE, CL_DEVICE_MAX_MEM_ALLOC_SIZE = 0x101F, 0x1010
CL_DEVICE_MAX_WORK_GROUP_SIZE = 0x1004
CL_PROGRAM_BUILD_LOG = 0x1183
CL_QUEUE_PROFILING_ENABLE = 1 << 1
CL_MEM_READ_WRITE = 1 << 0
CL_PROFILING_COMMAND_START, CL_PROFILING_COMMAND_END = 0x1282, 0x1283

SOURCE = r"""
#define CHAINS %(chains)d
#define UNROLL %(unroll)d
__kernel void fma_chain(__global float* out, uint iters, float a, float b, __global volatile int* err) {
    size_t gid = get_global_id(0);
    float x0 = (float)(gid & 1023u) * 0.25f;
    float c[CHAINS];
    for (int k = 0; k < CHAINS; ++k) c[k] = x0 + (float)k;
    for (uint i = 0; i < iters; ++i) {
        #pragma unroll
        for (int u = 0; u < UNROLL; ++u) {
            #pragma unroll
            for (int k = 0; k < CHAINS; ++k) c[k] = fma(c[k], a, b);
        }
    }
    float acc = 0.0f;
    for (int k = 0; k < CHAINS; ++k) acc += c[k];
    float n = (float)CHAINS;
    float expect = n * x0 + n * (n - 1.0f) * 0.5f + n * (float)UNROLL * (float)iters * b;
    if (acc != expect) atomic_inc(err);
    out[gid] = acc;
}
__kernel void write_pattern(__global uint4* buf, ulong n4, uint seed) {
    for (ulong i = get_global_id(0); i < n4; i += get_global_size(0)) {
        uint e = (uint)(i * 4);
        buf[i] = (uint4)((e * %(mul)du) ^ seed, ((e + 1) * %(mul)du) ^ seed,
                         ((e + 2) * %(mul)du) ^ seed, ((e + 3) * %(mul)du) ^ seed);
    }
}
__kernel void read_verify(__global const uint4* buf, ulong n4, uint seed, __global volatile int* err) {
    uint bad = 0;
    for (ulong i = get_global_id(0); i < n4; i += get_global_size(0)) {
        uint e = (uint)(i * 4);
        uint4 v = buf[i];
        bad += (v.x != ((e * %(mul)du) ^ seed)) + (v.y != (((e + 1) * %(mul)du) ^ seed))
             + (v.z != (((e + 2) * %(mul)du) ^ seed)) + (v.w != (((e + 3) * %(mul)du) ^ seed));
    }
    if (bad) atomic_add(err, (int)bad);
}
__kernel void copy_v4(__global uint4* dst, __global const uint4* src, ulong n4) {
    for (ulong i = get_global_id(0); i < n4; i += get_global_size(0)) dst[i] = src[i];
}
""" % {"chains": kernels.FMA_CHAINS, "unroll": kernels.FMA_UNROLL, "mul": kernels.HASH_MUL}


class OpenClError(RuntimeError):
    pass


def _load():
    names = ["OpenCL.dll"] if sys.platform == "win32" else \
        [ctypes.util.find_library("OpenCL") or "libOpenCL.so.1", "libOpenCL.so"]
    last = None
    for n in names:
        try:
            return ctypes.CDLL(n) if sys.platform != "win32" else ctypes.WinDLL(n)
        except OSError as e:
            last = e
    raise OpenClError(f"OpenCL runtime not found: {last}")


@dataclass
class ClDevice:
    platform: str
    name: str
    vendor: str
    driver: str
    compute_units: int
    max_clock_mhz: int
    global_mem_bytes: int
    max_alloc_bytes: int
    is_gpu: bool
    handle: int = field(default=0, repr=False)
    platform_handle: int = field(default=0, repr=False)

    def as_dict(self) -> dict:
        return {k: v for k, v in self.__dict__.items() if k not in ("handle", "platform_handle")}


class OpenCl:
    def __init__(self):
        self.lib = _load()
        L = self.lib
        vp, u32, sz = ctypes.c_void_p, ctypes.c_uint32, ctypes.c_size_t
        pint = ctypes.POINTER(ctypes.c_int32)
        sig = {
            "clGetPlatformIDs": (ctypes.c_int32, [u32, ctypes.POINTER(vp), ctypes.POINTER(u32)]),
            "clGetPlatformInfo": (ctypes.c_int32, [vp, u32, sz, vp, ctypes.POINTER(sz)]),
            "clGetDeviceIDs": (ctypes.c_int32, [vp, ctypes.c_uint64, u32, ctypes.POINTER(vp), ctypes.POINTER(u32)]),
            "clGetDeviceInfo": (ctypes.c_int32, [vp, u32, sz, vp, ctypes.POINTER(sz)]),
            "clCreateContext": (vp, [vp, u32, ctypes.POINTER(vp), vp, vp, pint]),
            "clCreateCommandQueue": (vp, [vp, vp, ctypes.c_uint64, pint]),
            "clCreateProgramWithSource": (vp, [vp, u32, ctypes.POINTER(ctypes.c_char_p), ctypes.POINTER(sz), pint]),
            "clBuildProgram": (ctypes.c_int32, [vp, u32, ctypes.POINTER(vp), ctypes.c_char_p, vp, vp]),
            "clGetProgramBuildInfo": (ctypes.c_int32, [vp, vp, u32, sz, vp, ctypes.POINTER(sz)]),
            "clCreateKernel": (vp, [vp, ctypes.c_char_p, pint]),
            "clSetKernelArg": (ctypes.c_int32, [vp, u32, sz, vp]),
            "clCreateBuffer": (vp, [vp, ctypes.c_uint64, sz, vp, pint]),
            "clEnqueueNDRangeKernel": (ctypes.c_int32, [vp, vp, u32, ctypes.POINTER(sz), ctypes.POINTER(sz),
                                                        ctypes.POINTER(sz), u32, vp, ctypes.POINTER(vp)]),
            "clEnqueueReadBuffer": (ctypes.c_int32, [vp, vp, u32, sz, sz, vp, u32, vp, vp]),
            "clEnqueueWriteBuffer": (ctypes.c_int32, [vp, vp, u32, sz, sz, vp, u32, vp, vp]),
            "clGetEventProfilingInfo": (ctypes.c_int32, [vp, u32, sz, vp, ctypes.POINTER(sz)]),
            "clFinish": (ctypes.c_int32, [vp]),
            "clReleaseEvent": (ctypes.c_int32, [vp]),
            "clReleaseMemObject": (ctypes.c_int32, [vp]),
            "clReleaseKernel": (ctypes.c_int32, [vp]),
            "clReleaseProgram": (ctypes.c_int32, [vp]),
            "clReleaseCommandQueue": (ctypes.c_int32, [vp]),
            "clReleaseContext": (ctypes.c_int32, [vp]),
        }
        for name, (res, args) in sig.items():
            f = getattr(L, name)
            f.restype, f.argtypes = res, args

    @staticmethod
    def check(code: int, what: str) -> None:
        if code != CL_SUCCESS:
            raise OpenClError(f"{what} failed with OpenCL error {code}")

    def _info_str(self, fn, h, param) -> str:
        n = ctypes.c_size_t()
        self.check(fn(h, param, 0, None, ctypes.byref(n)), "info size")
        buf = ctypes.create_string_buffer(n.value)
        self.check(fn(h, param, n.value, buf, None), "info")
        return buf.value.decode(errors="replace").strip()

    def _info_num(self, h, param, ctype):
        v = ctype()
        self.check(self.lib.clGetDeviceInfo(h, param, ctypes.sizeof(v), ctypes.byref(v), None), "device info")
        return v.value

    def devices(self, gpu_only: bool = False) -> list[ClDevice]:
        L = self.lib
        n = ctypes.c_uint32()
        if L.clGetPlatformIDs(0, None, ctypes.byref(n)) != CL_SUCCESS or n.value == 0:
            return []
        plats = (ctypes.c_void_p * n.value)()
        self.check(L.clGetPlatformIDs(n.value, plats, None), "clGetPlatformIDs")
        out = []
        for p in plats:
            pname = self._info_str(L.clGetPlatformInfo, p, 0x0902)   # CL_PLATFORM_NAME
            nd = ctypes.c_uint32()
            dtype = CL_DEVICE_TYPE_GPU if gpu_only else CL_DEVICE_TYPE_ALL
            if L.clGetDeviceIDs(p, dtype, 0, None, ctypes.byref(nd)) != CL_SUCCESS or nd.value == 0:
                continue
            devs = (ctypes.c_void_p * nd.value)()
            self.check(L.clGetDeviceIDs(p, dtype, nd.value, devs, None), "clGetDeviceIDs")
            for d in devs:
                out.append(ClDevice(
                    platform=pname, name=self._info_str(L.clGetDeviceInfo, d, CL_DEVICE_NAME),
                    vendor=self._info_str(L.clGetDeviceInfo, d, CL_DEVICE_VENDOR),
                    driver=self._info_str(L.clGetDeviceInfo, d, CL_DRIVER_VERSION),
                    compute_units=self._info_num(d, CL_DEVICE_MAX_COMPUTE_UNITS, ctypes.c_uint32),
                    max_clock_mhz=self._info_num(d, CL_DEVICE_MAX_CLOCK_FREQUENCY, ctypes.c_uint32),
                    global_mem_bytes=self._info_num(d, CL_DEVICE_GLOBAL_MEM_SIZE, ctypes.c_uint64),
                    max_alloc_bytes=self._info_num(d, CL_DEVICE_MAX_MEM_ALLOC_SIZE, ctypes.c_uint64),
                    is_gpu=bool(self._info_num(d, CL_DEVICE_TYPE, ctypes.c_uint64) & CL_DEVICE_TYPE_GPU),
                    handle=d, platform_handle=p))
        return out


def pick_device(devs: list[ClDevice], prefer: str | None = None) -> ClDevice | None:
    """Prefer a name match, then a discrete GPU (NVIDIA/AMD) over an iGPU, then anything."""
    if prefer:
        for d in devs:
            if prefer.lower() in d.name.lower() or prefer.lower() in d.vendor.lower():
                return d
    gpus = [d for d in devs if d.is_gpu]
    for key in ("nvidia", "geforce", "radeon rx", "advanced micro"):
        for d in gpus:
            if key in (d.name + d.vendor).lower() and "graphics" != d.name.lower().strip():
                return d
    return (gpus or devs or [None])[0]


@dataclass
class ClFmaResult:
    tflops: float
    iters: int
    threads: int
    launches: int
    errors: int
    device: str


@dataclass
class ClBandwidthResult:
    write_gbps: float
    read_gbps: float
    copy_gbps: float
    buffer_mib: int
    errors: int
    device: str


class ClBench:
    """Owns a context, queue and the compiled program on one device."""

    def __init__(self, device: ClDevice | None = None, prefer: str | None = None):
        self.cl = OpenCl()
        devs = self.cl.devices()
        self.dev = device or pick_device(devs, prefer)
        if self.dev is None:
            raise OpenClError("no OpenCL device")
        L, err = self.cl.lib, ctypes.c_int32()
        d = ctypes.c_void_p(self.dev.handle)
        self.ctx = L.clCreateContext(None, 1, ctypes.byref(d), None, None, ctypes.byref(err))
        self.cl.check(err.value, "clCreateContext")
        self.q = L.clCreateCommandQueue(self.ctx, d, CL_QUEUE_PROFILING_ENABLE, ctypes.byref(err))
        self.cl.check(err.value, "clCreateCommandQueue")
        src = ctypes.c_char_p(SOURCE.encode())
        self.prog = L.clCreateProgramWithSource(self.ctx, 1, ctypes.byref(src), None, ctypes.byref(err))
        self.cl.check(err.value, "clCreateProgramWithSource")
        # No -cl-fast-relaxed-math / -cl-mad-enable: results must stay exact.
        rc = L.clBuildProgram(self.prog, 1, ctypes.byref(d), b"", None, None)
        if rc != CL_SUCCESS:
            log = self.cl._info_str(lambda h, p, s, v, r: L.clGetProgramBuildInfo(h, d, p, s, v, r),
                                    self.prog, CL_PROGRAM_BUILD_LOG)
            raise OpenClError(f"clBuildProgram failed ({rc}): {log[:2000]}")
        self.k = {}
        for name in ("fma_chain", "write_pattern", "read_verify", "copy_v4"):
            self.k[name] = L.clCreateKernel(self.prog, name.encode(), ctypes.byref(err))
            self.cl.check(err.value, f"clCreateKernel {name}")
        self._golden: dict[int, array] = {}

    def close(self) -> None:
        L = self.cl.lib
        for k in getattr(self, "k", {}).values():
            L.clReleaseKernel(k)
        for attr, fn in (("prog", L.clReleaseProgram), ("q", L.clReleaseCommandQueue),
                         ("ctx", L.clReleaseContext)):
            if getattr(self, attr, None):
                fn(getattr(self, attr))
                setattr(self, attr, None)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    # ------------------------------------------------------------ helpers
    def _buf(self, nbytes: int):
        err = ctypes.c_int32()
        b = self.cl.lib.clCreateBuffer(self.ctx, CL_MEM_READ_WRITE, nbytes, None, ctypes.byref(err))
        self.cl.check(err.value, "clCreateBuffer")
        return b

    def _args(self, kernel: str, args: list) -> None:
        k = self.k[kernel]
        for i, a in enumerate(args):
            if isinstance(a, ctypes._SimpleCData):
                self.cl.check(self.cl.lib.clSetKernelArg(k, i, ctypes.sizeof(a), ctypes.byref(a)), "arg")
            else:                                   # cl_mem handle (int)
                h = ctypes.c_void_p(a)
                self.cl.check(self.cl.lib.clSetKernelArg(k, i, ctypes.sizeof(h), ctypes.byref(h)), "arg")

    def _run(self, kernel: str, global_size: int, local: int | None, reps: int = 1) -> float:
        """Enqueue ``reps`` launches; return device time in seconds (profiling events)."""
        L = self.cl.lib
        g = (ctypes.c_size_t * 1)(global_size)
        loc = (ctypes.c_size_t * 1)(local) if local else None
        first, last = ctypes.c_void_p(), ctypes.c_void_p()
        for r in range(reps):
            ev = ctypes.c_void_p()
            self.cl.check(L.clEnqueueNDRangeKernel(self.q, self.k[kernel], 1, None, g, loc, 0, None,
                                                   ctypes.byref(ev)), f"enqueue {kernel}")
            if r == 0:
                first = ev
            if r == reps - 1:
                last = ev
            elif r != 0:
                L.clReleaseEvent(ev)
        self.cl.check(L.clFinish(self.q), "clFinish")
        t0, t1 = ctypes.c_uint64(), ctypes.c_uint64()
        self.cl.check(L.clGetEventProfilingInfo(first, CL_PROFILING_COMMAND_START, 8, ctypes.byref(t0), None), "prof")
        self.cl.check(L.clGetEventProfilingInfo(last, CL_PROFILING_COMMAND_END, 8, ctypes.byref(t1), None), "prof")
        L.clReleaseEvent(first)
        if reps > 1:
            L.clReleaseEvent(last)
        return max(1e-9, (t1.value - t0.value) / 1e9)

    def _read(self, buf, nbytes: int, host_addr: int) -> None:
        self.cl.check(self.cl.lib.clEnqueueReadBuffer(self.q, buf, 1, 0, nbytes, ctypes.c_void_p(host_addr),
                                                      0, None, None), "read")

    def _zero(self, buf) -> None:
        z = ctypes.c_int32(0)
        self.cl.check(self.cl.lib.clEnqueueWriteBuffer(self.q, buf, 1, 0, 4, ctypes.byref(z), 0, None, None),
                      "write")

    def _err(self, buf) -> int:
        v = ctypes.c_int32()
        self._read(buf, 4, ctypes.addressof(v))
        return v.value

    # ---------------------------------------------------------- workloads
    def fma(self, seconds: float = 5.0, target_launch_s: float = 0.1, threads: int | None = None,
            verify: bool = True) -> ClFmaResult:
        threads = threads or max(1024, self.dev.compute_units * 2048)
        threads = (threads + 255) // 256 * 256
        out, err = self._buf(threads * 4), self._buf(4)
        L = self.cl.lib
        try:
            self._zero(err)
            a, b = ctypes.c_float(1.0), ctypes.c_float(0.5)
            iters, t = 64, 0.0
            while True:
                self._args("fma_chain", [out, ctypes.c_uint32(iters), a, b, err])
                t = self._run("fma_chain", threads, None)
                if t >= target_launch_s * 0.5 or iters >= kernels.FMA_MAX_ITERS:
                    break
                iters = min(kernels.FMA_MAX_ITERS, int(iters * max(2.0, target_launch_s / t)))
            iters = max(16, min(kernels.FMA_MAX_ITERS, int(iters * target_launch_s / t)))
            self._args("fma_chain", [out, ctypes.c_uint32(iters), a, b, err])
            self._zero(err)
            busy, launches, errors = 0.0, 0, 0
            per_batch = max(1, int(round(0.5 / target_launch_s)))
            deadline = time.monotonic() + seconds
            while time.monotonic() < deadline:
                busy += self._run("fma_chain", threads, None, per_batch)
                launches += per_batch
                if verify:
                    errors = self._err(err)
                    if errors:
                        break
            if verify and not errors:
                host = array("f", bytes(threads * 4))
                self._read(out, threads * 4, host.buffer_info()[0])
                table = [kernels.fma_expected(i, iters) for i in range(1024)]
                errors = sum(1 for i in range(threads) if host[i] != table[i & 1023])
            flops = kernels.fma_flops(threads, iters) * launches
            return ClFmaResult(flops / busy / 1e12, iters, threads, launches, errors, self.dev.name)
        finally:
            L.clReleaseMemObject(out)
            L.clReleaseMemObject(err)

    def bandwidth(self, buffer_mib: int = 256, seconds: float = 3.0, seed: int = 0x5EED1234,
                  verify_seed: int | None = None) -> ClBandwidthResult:
        """Write/read/copy bandwidth. The copy is verified against the pattern for
        ``verify_seed`` (default: ``seed``); a different value proves the check can fail."""
        buffer_mib = min(buffer_mib, max(16, self.dev.max_alloc_bytes // (1024 * 1024) // 2))
        nbytes = buffer_mib * 1024 * 1024
        n4 = ctypes.c_uint64(nbytes // 16)
        gsize = max(256, self.dev.compute_units * 1024)
        L = self.cl.lib
        src, dst, err = self._buf(nbytes), self._buf(nbytes), self._buf(4)
        try:
            s = ctypes.c_uint32(seed & 0xFFFFFFFF)
            self._zero(err)
            self._args("write_pattern", [src, n4, s])
            self._args("read_verify", [src, n4, s, err])
            self._args("copy_v4", [dst, src, n4])
            self._run("write_pattern", gsize, None)
            one = self._run("read_verify", gsize, None)
            reps = max(2, min(500, int((seconds / 3) / one)))
            t_w = self._run("write_pattern", gsize, None, reps)
            t_r = self._run("read_verify", gsize, None, reps)
            t_c = self._run("copy_v4", gsize, None, reps)
            self._zero(err)
            vs = ctypes.c_uint32((seed if verify_seed is None else verify_seed) & 0xFFFFFFFF)
            self._args("read_verify", [dst, n4, vs, err])
            self._run("read_verify", gsize, None)
            errors = self._err(err)
            gb = nbytes / 1e9
            return ClBandwidthResult(gb * reps / t_w, gb * reps / t_r, 2 * gb * reps / t_c,
                                     buffer_mib, errors, self.dev.name)
        finally:
            for b in (src, dst, err):
                L.clReleaseMemObject(b)


def available() -> tuple[bool, str]:
    try:
        devs = OpenCl().devices()
    except (OpenClError, OSError, AttributeError) as e:
        return False, str(e)
    return bool(devs), f"{len(devs)} OpenCL device(s): " + "; ".join(f"{d.name} [{d.platform}]" for d in devs)
