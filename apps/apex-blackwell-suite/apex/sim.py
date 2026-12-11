"""A simulated RTX 5050 Laptop GPU, for tests and for ``--simulate`` dry runs.

This is NOT a measurement of your GPU. It exists so the controller, research
runner and optimiser can be exercised end to end without hardware, and so their
safety logic (restore on failure, stop on errors, temperature abort) is tested.

The model is deliberately simple but has the features the real algorithms must
cope with:

* a voltage/frequency curve that a core offset shifts upward,
* a board power cap (115 W) that the operating point must respect,
* thermal lag and a thermal slowdown temperature,
* a silicon limit above which core offsets produce computation errors,
* a memory offset band where GDDR7 error-retry costs bandwidth before data
  is actually corrupted,
* a CPU sharing the heat pipes and the platform power budget: CPU watts raise
  GPU temperature and, above a combined budget, take power from the GPU. CPU
  power follows the active (fake) Windows power scheme, so CPU policies have a
  measurable effect in simulation as they would on the laptop.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from .backend import Capabilities, GpuState, OffsetRange, Sample
from .cuda import BandwidthResult, DeviceInfo, FmaResult


@dataclass
class SimSilicon:
    cores: int = 2560
    sm_count: int = 20
    stock_max_mhz: int = 2662
    min_mhz: int = 1200
    v_min: float = 0.70
    v_max: float = 1.00          # voltage ceiling: offsets never raise it
    power_cap_w: float = 115.0
    static_w: float = 12.0
    k_dyn: float = 38.7          # W per (GHz * V^2) at full activity
    mem_stock_mhz: int = 12001   # NVML memory clock for 24 Gbps GDDR7
    mem_power_w: float = 8.0
    bw_peak_gbps: float = 384.0
    bw_efficiency: float = 0.90
    core_limit_mhz: int = 215    # largest stable core offset
    mem_retry_start: int = 1400  # offsets above this start costing bandwidth
    mem_limit_mhz: int = 1800    # above this, data errors appear
    ambient_c: float = 38.0
    r_th: float = 0.42           # degC per W at steady state
    tau_s: float = 25.0
    slowdown_c: float = 87.0
    core_offset_range: tuple[int, int] = (-1000, 1000)
    mem_offset_range: tuple[int, int] = (-1000, 3000)
    # CPU and shared platform (all invented for simulation)
    cpu_idle_w: float = 6.0
    cpu_boost_w: float = 54.0     # extra package watts at full load with boost
    cpu_noboost_w: float = 24.0   # extra package watts at full load without boost
    cpu_boost_mhz: int = 5100
    cpu_base_mhz: int = 3300
    r_gc: float = 0.20            # GPU degC per CPU watt above idle (shared heat pipes)
    r_cc: float = 0.95            # CPU degC per CPU watt
    r_cg: float = 0.22            # CPU degC per GPU watt
    platform_budget_w: float = 165.0


@dataclass
class SimGpu:
    si: SimSilicon = field(default_factory=SimSilicon)
    core_offset: int = 0
    mem_offset: int = 0
    gpu_cap: tuple[int, int] | None = None
    mem_lock: tuple[int, int] | None = None
    power_limit_w: float | None = None
    temp_c: float = 45.0
    vtime: float = 0.0
    energy_j: float = 0.0
    log: list[Sample] = field(default_factory=list)
    fail_writes: bool = False     # simulate NVML refusing writes (no admin)
    cpu_load: float = 0.0         # 0..1, set by tests/workloads
    cpu_policy_source: object = None   # callable -> active powercfg values (FakePowercfg)
    cpu_temp_c: float = 45.0
    main_thread_pct: float | None = None   # busiest-core utilisation, set by SimGameWorkload

    # ---------------------------------------------------------------- CPU
    def cpu_boost(self) -> bool:
        v = self.cpu_policy_source() if callable(self.cpu_policy_source) else {}
        return v.get("PERFBOOSTMODE", 2) != 0 and v.get("PROCTHROTTLEMAX", 100) >= 100

    def cpu_power(self) -> float:
        si = self.si
        extra = si.cpu_boost_w if self.cpu_boost() else si.cpu_noboost_w
        return si.cpu_idle_w + extra * self.cpu_load

    def cpu_clock(self) -> int:
        return self.si.cpu_boost_mhz if self.cpu_boost() else self.si.cpu_base_mhz

    # -------------------------------------------------------------- physics
    def _freq(self, v: float) -> float:
        si = self.si
        f = si.min_mhz + (v - si.v_min) / (si.v_max - si.v_min) * (si.stock_max_mhz - si.min_mhz)
        f += self.core_offset
        if self.gpu_cap:
            f = min(f, self.gpu_cap[1])
        return max(210.0, f)

    def _mem_mhz(self) -> float:
        if self.mem_lock:
            return float(self.mem_lock[1])
        return float(self.si.mem_stock_mhz + self.mem_offset)

    def _power(self, f: float, v: float, activity: float) -> float:
        si = self.si
        mem = si.mem_power_w * (self._mem_mhz() / si.mem_stock_mhz) * (0.4 + 0.6 * activity)
        return si.static_w + si.k_dyn * (f / 1000) * v * v * activity + mem

    def operating_point(self, activity: float) -> tuple[float, float, float, int]:
        """Return (freq MHz, volts, power W, reason bits) for a load level."""
        si = self.si
        cap = min(self.power_limit_w or si.power_cap_w, si.platform_budget_w - self.cpu_power())
        # GPU Boost: the highest clock that fits the power budget, reached at the
        # *lowest* voltage that gives it (so a clock cap also lowers voltage).
        best = None
        steps = 60
        for i in range(steps + 1):
            v = si.v_min + (si.v_max - si.v_min) * i / steps
            f = self._freq(v)
            p = self._power(f, v, activity)
            if p > cap:
                break
            if best is None or f > best[0] + 1e-9:
                best = (f, v, p)
        reasons = 0
        if best is None:
            v = si.v_min
            best = (self._freq(v), v, self._power(self._freq(v), v, activity))
        capped = self.gpu_cap is not None and best[0] >= self.gpu_cap[1] - 1e-9
        if best[1] < si.v_max - 1e-9 and activity > 0.2 and not capped:
            reasons |= 0x4  # sw_power_cap
        f, v, p = best
        if self.temp_c >= si.slowdown_c:
            f *= 0.85
            p = self._power(f, v, activity)
            reasons |= 0x20
        if activity < 0.1:
            reasons |= 0x1
        return f, v, p, reasons

    def run(self, seconds: float, activity: float, dt: float = 0.25, util: int | None = None) -> list[Sample]:
        """Advance virtual time. ``activity`` scales switching power; ``util`` is what
        NVML would report (kernel-busy time), which a memory-bound kernel keeps at 99."""
        out = []
        t = 0.0
        while t < seconds - 1e-9:
            step = min(dt, seconds - t)
            f, v, p, reasons = self.operating_point(activity)
            si = self.si
            pc = self.cpu_power()
            target = si.ambient_c + si.r_th * p + si.r_gc * (pc - si.cpu_idle_w)
            k = 1 - math.exp(-step / si.tau_s)
            self.temp_c += (target - self.temp_c) * k
            self.cpu_temp_c += (si.ambient_c + si.r_cc * pc + si.r_cg * p - self.cpu_temp_c) * k
            self.energy_j += p * step
            self.vtime += step
            t += step
            s = Sample(t=self.vtime, gpu_clock_mhz=int(f), sm_clock_mhz=int(f),
                       mem_clock_mhz=int(self._mem_mhz()), power_w=round(p, 2),
                       energy_j=round(self.energy_j, 3), temp_c=round(self.temp_c, 1),
                       util_gpu_pct=util if util is not None else (99 if activity >= 0.97 else int(100 * activity)),
                       util_mem_pct=int(60 * activity),
                       pstate=0 if activity > 0.1 else 8, reasons=reasons,
                       power_limit_w=self.power_limit_w or self.si.power_cap_w,
                       mem_used_mib=900, pcie_gen=4, pcie_width=8,
                       extra={"sim_voltage_v": round(v, 3), "cpu_package_w": round(pc, 2),
                              "cpu_temp_c": round(self.cpu_temp_c, 1), "cpu_eff_clock_mhz": self.cpu_clock(),
                              "cpu_util_pct": round(100 * self.cpu_load, 1),
                              **({"cpu_max_core_util_pct": round(self.main_thread_pct, 1)}
                                 if self.main_thread_pct is not None else {})})
            out.append(s)
        self.log.extend(out)
        return out

    # --------------------------------------------------------------- errors
    def core_errors(self, seconds: float) -> int:
        excess = self.core_offset - self.si.core_limit_mhz
        if excess <= 0:
            return 0
        return max(1, int(excess * seconds))

    def mem_errors(self) -> int:
        excess = self.mem_offset - self.si.mem_limit_mhz
        return 0 if excess <= 0 else int(excess * 37)

    def mem_retry_factor(self) -> float:
        si = self.si
        if self.mem_offset <= si.mem_retry_start:
            return 1.0
        span = max(1, si.mem_limit_mhz - si.mem_retry_start)
        frac = min(1.5, (self.mem_offset - si.mem_retry_start) / span)
        return 1.0 - 0.12 * frac


class SimBackend:
    name = "simulated"

    def __init__(self, gpu: SimGpu | None = None):
        self.gpu = gpu or SimGpu()

    def identity(self) -> dict:
        return {"name": "NVIDIA GeForce RTX 5050 Laptop GPU (SIMULATED)",
                "pci_device_id": "0x2D98", "pci_vendor_id": "0x10DE",
                "pci_subsystem_id": "0x00000000", "vbios_version": "SIMULATED",
                "driver_version": "SIMULATED", "cuda_cores": self.gpu.si.cores,
                "memory_bus_width_bits": 128, "memory_total_mib": 8151,
                "bar1_total_mib": 8192, "display_active": 0, "display_mode": 0,
                "simulated": True}

    def sample(self) -> Sample:
        if self.gpu.log:
            return self.gpu.log[-1]
        return self.gpu.run(0.25, 0.02)[-1]

    def drain_virtual(self) -> list[Sample]:
        out, self.gpu.log = self.gpu.log, []
        return out

    def capabilities(self) -> Capabilities:
        g, si = self.gpu, self.gpu.si
        return Capabilities(
            core_offset=OffsetRange(g.core_offset, *si.core_offset_range),
            mem_offset=OffsetRange(g.mem_offset, *si.mem_offset_range),
            power_limit={"min": si.power_cap_w, "max": si.power_cap_w,
                         "default": si.power_cap_w, "current": si.power_cap_w},
            power_limit_adjustable=False,
            max_clocks={"graphics": 3090, "sm": 3090, "mem": si.mem_stock_mhz},
            supported_mem_clocks=[si.mem_stock_mhz, 810, 405],
            supported_reasons=["gpu_idle", "sw_power_cap", "hw_slowdown", "sw_thermal",
                               "hw_thermal", "hw_power_brake"])

    def state(self) -> GpuState:
        g = self.gpu
        return GpuState(g.core_offset, g.mem_offset, g.power_limit_w or g.si.power_cap_w,
                        g.gpu_cap, g.mem_lock)

    def _guard(self):
        if self.gpu.fail_writes:
            from .backend import BackendError
            raise BackendError("Insufficient Permissions (simulated)")

    def set_core_offset(self, mhz: int) -> None:
        self._guard()
        lo, hi = self.gpu.si.core_offset_range
        if not lo <= mhz <= hi:
            from .backend import BackendError
            raise BackendError("Invalid Argument (simulated)")
        self.gpu.core_offset = int(mhz)

    def set_mem_offset(self, mhz: int) -> None:
        self._guard()
        lo, hi = self.gpu.si.mem_offset_range
        if not lo <= mhz <= hi:
            from .backend import BackendError
            raise BackendError("Invalid Argument (simulated)")
        self.gpu.mem_offset = int(mhz)

    def set_gpu_locked_clocks(self, lo: int, hi: int) -> None:
        self._guard()
        self.gpu.gpu_cap = (int(lo), int(hi))

    def reset_gpu_locked_clocks(self) -> None:
        self._guard()
        self.gpu.gpu_cap = None

    def set_mem_locked_clocks(self, lo: int, hi: int) -> None:
        self._guard()
        self.gpu.mem_lock = (int(lo), int(hi))

    def reset_mem_locked_clocks(self) -> None:
        self._guard()
        self.gpu.mem_lock = None

    def set_power_limit_w(self, watts: float) -> None:
        self._guard()
        from .backend import BackendError
        if abs(watts - self.gpu.si.power_cap_w) > 0.5:
            raise BackendError("Not Supported (simulated laptop power limit is fixed)")

    def close(self) -> None:
        pass


class SimBench:
    """Same interface as :class:`apex.cuda.CudaBench`, driven by :class:`SimGpu`."""

    def __init__(self, gpu: SimGpu):
        self.gpu = gpu
        si = gpu.si
        self.info = DeviceInfo(name="SIMULATED RTX 5050 Laptop GPU", compute_capability="12.0",
                               sm_count=si.sm_count, max_threads_per_sm=1536,
                               l2_bytes=32 * 1024 * 1024, bus_width_bits=128,
                               total_mem_bytes=8 * 1024**3, pci_bus=1, pci_device=0,
                               watchdog=True, driver_cuda_version="SIM")

    def fma(self, seconds: float = 5.0, **_) -> FmaResult:
        samples = self.gpu.run(seconds, activity=1.0)
        f = sum(s.gpu_clock_mhz for s in samples) / len(samples)
        tflops = self.gpu.si.cores * 2 * f / 1e6 * 0.96
        errors = self.gpu.core_errors(seconds)
        return FmaResult(tflops=tflops, elapsed_s=seconds, launches=int(seconds / 0.15),
                         iters=4096, threads=122880, errors=errors,
                         first_error="simulated mismatch" if errors else None)

    def bandwidth(self, buffer_mib: int = 512, seconds: float = 4.0, **_) -> BandwidthResult:
        self.gpu.run(seconds, activity=0.55, util=99)
        si = self.gpu.si
        scale = self.gpu._mem_mhz() / si.mem_stock_mhz
        bw = si.bw_peak_gbps * scale * si.bw_efficiency * self.gpu.mem_retry_factor()
        return BandwidthResult(write_gbps=bw * 0.97, read_gbps=bw, copy_gbps=bw * 0.93,
                               buffer_mib=buffer_mib, errors=self.gpu.mem_errors())

    def stress(self, seconds: float, on_tick=None) -> dict:
        r = self.fma(seconds * 0.7)
        b = self.bandwidth(seconds=seconds * 0.3)
        return {"loops": max(1, int(seconds / 4)), "fma_errors": r.errors, "mem_errors": b.errors,
                "last_tflops": r.tflops, "last_read_gbps": b.read_gbps, "elapsed_s": seconds}

    def close(self) -> None:
        pass


class SimGameWorkload:
    """A simulated game: fps = min(GPU-limited fps, CPU-limited fps).

    ``cpu_heavy`` sets how much CPU the game needs. Lets the resource manager's
    CPU-vs-GPU trade-offs be exercised in tests: boost helps CPU-bound games,
    cooler CPU helps a GPU-bound game that is near its thermal limit.
    """
    unit = "fps"
    higher_is_better = True

    def __init__(self, gpu: SimGpu, seconds: float = 30.0, cpu_load: float = 0.5, cpu_heavy: float = 0.5):
        self.gpu, self.seconds, self.load, self.heavy = gpu, seconds, cpu_load, cpu_heavy
        self.name = self.metric = f"simgame_cpu{int(cpu_heavy * 100)}"

    def run(self, ctx):
        from .workloads import WorkloadResult
        g = self.gpu
        g.cpu_load = self.load
        cpu_fps = g.cpu_clock() / 5100 * 120.0 / max(0.05, self.heavy)
        f0 = g.operating_point(1.0)[0]
        gpu_fps0 = f0 * g.si.cores / 2560 / 2662 * 120.0
        activity = min(1.0, cpu_fps / gpu_fps0)          # a CPU-bound game leaves the GPU waiting
        g.main_thread_pct = min(100.0, 100.0 * gpu_fps0 / cpu_fps)
        samples = g.run(self.seconds, activity=activity)
        g.cpu_load, g.main_thread_pct = 0.0, None
        clk = sum(s.gpu_clock_mhz for s in samples) / len(samples)
        gpu_fps = clk * g.si.cores / 2560 / 2662 * 120.0
        fps = min(gpu_fps, cpu_fps)
        return WorkloadResult(self.name, self.metric, self.unit, round(fps, 2), True,
                              details={"gpu_fps": round(gpu_fps, 1), "cpu_fps": round(cpu_fps, 1)})

    def describe(self) -> dict:
        return {"name": self.name, "metric": self.metric, "unit": self.unit}
