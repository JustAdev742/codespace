"""GPU backends: what we can read, and the few documented settings we can change.

Only documented NVIDIA Management Library (NVML) calls are used for control:

* ``nvmlDeviceSetClockOffsets`` (fallback ``nvmlDeviceSet{Gpc,Mem}ClkVfOffset``):
  shifts the voltage/frequency curve along the frequency axis. It does not
  raise the voltage ceiling; the GPU's own voltage limits stay in force.
* ``nvmlDeviceSetGpuLockedClocks`` / ``nvmlDeviceSetMemoryLockedClocks``:
  pin or cap clocks. Capping the core clock lowers the voltage the GPU uses.
* ``nvmlDeviceSetPowerManagementLimit``: only inside the range NVML itself
  reports (on laptop GPUs this is normally locked to a single value).

Every setting made through these calls is cleared by a driver reset or a
reboot. There is no voltage control in this module by design.
"""

from __future__ import annotations

import ctypes
import time
from dataclasses import asdict, dataclass, field
from typing import Protocol

# NVML clock-event ("throttle") reason bits, from nvml.h.
REASONS = {
    0x1: "gpu_idle",
    0x2: "applications_clocks",
    0x4: "sw_power_cap",
    0x8: "hw_slowdown",
    0x10: "sync_boost",
    0x20: "sw_thermal",
    0x40: "hw_thermal",
    0x80: "hw_power_brake",
    0x100: "display_clock",
}


def decode_reasons(mask: int | None) -> list[str]:
    if mask is None:
        return []
    names = [name for bit, name in REASONS.items() if mask & bit]
    unknown = mask & ~sum(REASONS)
    if unknown:
        names.append(f"unknown_0x{unknown:x}")
    return names


@dataclass
class Sample:
    t: float
    gpu_clock_mhz: int | None = None
    sm_clock_mhz: int | None = None
    mem_clock_mhz: int | None = None
    power_w: float | None = None
    energy_j: float | None = None
    temp_c: float | None = None
    util_gpu_pct: int | None = None
    util_mem_pct: int | None = None
    pstate: int | None = None
    reasons: int | None = None
    power_limit_w: float | None = None
    fan_pct: int | None = None
    mem_used_mib: int | None = None
    pcie_gen: int | None = None
    pcie_width: int | None = None
    extra: dict = field(default_factory=dict)


@dataclass
class OffsetRange:
    current: int
    min: int
    max: int


@dataclass
class Capabilities:
    core_offset: OffsetRange | None = None
    core_offset_error: str | None = None
    mem_offset: OffsetRange | None = None
    mem_offset_error: str | None = None
    power_limit: dict | None = None          # watts: min, max, default, current
    power_limit_error: str | None = None
    power_limit_adjustable: bool = False
    max_clocks: dict = field(default_factory=dict)
    supported_mem_clocks: list[int] = field(default_factory=list)
    supported_gpu_clocks_top: list[int] = field(default_factory=list)
    supported_reasons: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return asdict(self)


@dataclass
class GpuState:
    core_offset_mhz: int | None = None
    mem_offset_mhz: int | None = None
    power_limit_w: float | None = None
    gpu_clock_lock: tuple[int, int] | None = None
    mem_clock_lock: tuple[int, int] | None = None

    def as_dict(self) -> dict:
        return asdict(self)

    @classmethod
    def from_dict(cls, d: dict) -> "GpuState":
        g = d.get("gpu_clock_lock")
        m = d.get("mem_clock_lock")
        return cls(d.get("core_offset_mhz"), d.get("mem_offset_mhz"), d.get("power_limit_w"),
                   tuple(g) if g else None, tuple(m) if m else None)


class Backend(Protocol):
    name: str

    def identity(self) -> dict: ...
    def sample(self) -> Sample: ...
    def capabilities(self) -> Capabilities: ...
    def state(self) -> GpuState: ...
    def set_core_offset(self, mhz: int) -> None: ...
    def set_mem_offset(self, mhz: int) -> None: ...
    def set_gpu_locked_clocks(self, lo: int, hi: int) -> None: ...
    def reset_gpu_locked_clocks(self) -> None: ...
    def set_mem_locked_clocks(self, lo: int, hi: int) -> None: ...
    def reset_mem_locked_clocks(self) -> None: ...
    def set_power_limit_w(self, watts: float) -> None: ...
    def close(self) -> None: ...


class BackendError(RuntimeError):
    pass


# --------------------------------------------------------------------------- #
# NVML implementation
# --------------------------------------------------------------------------- #

class NvmlBackend:
    """Real GPU through NVIDIA's official ``pynvml`` (nvidia-ml-py) binding."""

    name = "nvml"

    def __init__(self, index: int | None = None):
        try:
            import pynvml  # nvidia-ml-py
        except ImportError as e:  # pragma: no cover - environment specific
            raise BackendError("nvidia-ml-py is not installed: pip install nvidia-ml-py") from e
        self.nv = pynvml
        try:
            pynvml.nvmlInit()
        except pynvml.NVMLError as e:
            raise BackendError(f"NVML init failed: {e}") from e
        self.handle = self._pick_device(index)
        self._unsupported: set[str] = set()
        self._locks = {"gpu": None, "mem": None}

    def _pick_device(self, index: int | None):
        nv = self.nv
        count = nv.nvmlDeviceGetCount()
        if count == 0:
            raise BackendError("NVML sees no NVIDIA GPU")
        if index is not None:
            return nv.nvmlDeviceGetHandleByIndex(index)
        # Prefer the first GeForce/RTX device (laptops expose exactly one).
        return nv.nvmlDeviceGetHandleByIndex(0)

    # ----------------------------------------------------------- utilities
    @staticmethod
    def _s(v):
        return v.decode(errors="replace") if isinstance(v, bytes) else v

    def _try(self, key: str, fn, *args, default=None):
        if key in self._unsupported:
            return default
        try:
            return fn(*args)
        except self.nv.NVMLError as e:
            if getattr(e, "value", None) in (self.nv.NVML_ERROR_NOT_SUPPORTED,
                                             getattr(self.nv, "NVML_ERROR_FUNCTION_NOT_FOUND", -1)):
                self._unsupported.add(key)
            return default
        except AttributeError:
            self._unsupported.add(key)
            return default

    def _err(self, fn, *args):
        """Call and return (value, None) or (None, 'error text')."""
        try:
            return fn(*args), None
        except self.nv.NVMLError as e:
            return None, str(e)
        except AttributeError as e:
            return None, f"not available in this NVML: {e}"

    def _raw(self, name: str, *args) -> None:
        """Call an NVML C entry point directly and raise on a non-zero return."""
        fn = self.nv._nvmlGetFunctionPointer(name)
        ret = fn(*args)
        if ret != self.nv.NVML_SUCCESS:
            raise self.nv.NVMLError(ret)

    # ------------------------------------------------------------- reading
    def identity(self) -> dict:
        nv, h = self.nv, self.handle
        out: dict = {}
        out["name"] = self._s(self._try("name", nv.nvmlDeviceGetName, h))
        out["driver_version"] = self._s(self._try("drv", nv.nvmlSystemGetDriverVersion))
        out["nvml_version"] = self._s(self._try("nvmlver", nv.nvmlSystemGetNVMLVersion))
        cuda = self._try("cudaver", nv.nvmlSystemGetCudaDriverVersion)
        out["cuda_driver_version"] = f"{cuda // 1000}.{(cuda % 1000) // 10}" if cuda else None
        out["vbios_version"] = self._s(self._try("vbios", nv.nvmlDeviceGetVbiosVersion, h))
        out["uuid"] = self._s(self._try("uuid", nv.nvmlDeviceGetUUID, h))
        out["board_part_number"] = self._s(self._try("pn", nv.nvmlDeviceGetBoardPartNumber, h))
        pci = self._try("pci", nv.nvmlDeviceGetPciInfo, h)
        if pci is not None:
            out["pci_bus_id"] = self._s(pci.busId)
            out["pci_device_id"] = f"0x{(pci.pciDeviceId >> 16) & 0xFFFF:04X}"
            out["pci_vendor_id"] = f"0x{pci.pciDeviceId & 0xFFFF:04X}"
            out["pci_subsystem_id"] = f"0x{pci.pciSubSystemId:08X}"
        out["architecture"] = self._try("arch", nv.nvmlDeviceGetArchitecture, h)
        out["cuda_cores"] = self._try("cores", nv.nvmlDeviceGetNumGpuCores, h)
        out["memory_bus_width_bits"] = self._try("busw", nv.nvmlDeviceGetMemoryBusWidth, h)
        mem = self._try("meminfo", nv.nvmlDeviceGetMemoryInfo, h)
        out["memory_total_mib"] = mem.total // (1024 * 1024) if mem else None
        cc = self._try("cc", nv.nvmlDeviceGetCudaComputeCapability, h)
        out["compute_capability"] = f"{cc[0]}.{cc[1]}" if cc else None
        out["gsp_firmware_version"] = self._s(self._try("gsp", nv.nvmlDeviceGetGspFirmwareVersion, h))
        out["pcie_max_gen"] = self._try("pmg", nv.nvmlDeviceGetMaxPcieLinkGeneration, h)
        out["pcie_max_width"] = self._try("pmw", nv.nvmlDeviceGetMaxPcieLinkWidth, h)
        out["power_source"] = self._try("psrc", nv.nvmlDeviceGetPowerSource, h)
        bar1 = self._try("bar1", nv.nvmlDeviceGetBAR1MemoryInfo, h)
        out["bar1_total_mib"] = bar1.bar1Total // (1024 * 1024) if bar1 else None    # = VRAM size: ReBAR on
        out["display_active"] = self._try("dispact", nv.nvmlDeviceGetDisplayActive, h)   # 1: a display is driven
        out["display_mode"] = self._try("dispmode", nv.nvmlDeviceGetDisplayMode, h)     # 1: a display is attached
        thresholds = {}
        for key, const in (("shutdown", "NVML_TEMPERATURE_THRESHOLD_SHUTDOWN"),
                           ("slowdown", "NVML_TEMPERATURE_THRESHOLD_SLOWDOWN"),
                           ("gpu_max", "NVML_TEMPERATURE_THRESHOLD_GPU_MAX"),
                           ("acoustic_curr", "NVML_TEMPERATURE_THRESHOLD_ACOUSTIC_CURR")):
            if hasattr(nv, const):
                thresholds[key] = self._try("thr_" + key, nv.nvmlDeviceGetTemperatureThreshold,
                                            h, getattr(nv, const))
        out["temperature_thresholds_c"] = thresholds
        return out

    def sample(self) -> Sample:
        nv, h = self.nv, self.handle
        s = Sample(t=time.monotonic())
        s.gpu_clock_mhz = self._try("clk_g", nv.nvmlDeviceGetClockInfo, h, nv.NVML_CLOCK_GRAPHICS)
        s.sm_clock_mhz = self._try("clk_sm", nv.nvmlDeviceGetClockInfo, h, nv.NVML_CLOCK_SM)
        s.mem_clock_mhz = self._try("clk_m", nv.nvmlDeviceGetClockInfo, h, nv.NVML_CLOCK_MEM)
        p = self._try("power", nv.nvmlDeviceGetPowerUsage, h)
        s.power_w = p / 1000.0 if p is not None else None
        e = self._try("energy", nv.nvmlDeviceGetTotalEnergyConsumption, h)
        s.energy_j = e / 1000.0 if e is not None else None
        s.temp_c = self._try("temp", nv.nvmlDeviceGetTemperature, h, nv.NVML_TEMPERATURE_GPU)
        u = self._try("util", nv.nvmlDeviceGetUtilizationRates, h)
        if u is not None:
            s.util_gpu_pct, s.util_mem_pct = u.gpu, u.memory
        s.pstate = self._try("pstate", nv.nvmlDeviceGetPerformanceState, h)
        reasons = self._try("reasons", nv.nvmlDeviceGetCurrentClocksEventReasons, h)
        if reasons is None:
            reasons = self._try("reasons_old", nv.nvmlDeviceGetCurrentClocksThrottleReasons, h)
        s.reasons = reasons
        lim = self._try("enf", nv.nvmlDeviceGetEnforcedPowerLimit, h)
        s.power_limit_w = lim / 1000.0 if lim is not None else None
        s.fan_pct = self._try("fan", nv.nvmlDeviceGetFanSpeed, h)
        m = self._try("meminfo", nv.nvmlDeviceGetMemoryInfo, h)
        s.mem_used_mib = m.used // (1024 * 1024) if m else None
        s.pcie_gen = self._try("pgen", nv.nvmlDeviceGetCurrPcieLinkGeneration, h)
        s.pcie_width = self._try("pw", nv.nvmlDeviceGetCurrPcieLinkWidth, h)
        return s

    def _offsets_struct(self, clock_type: int):
        nv = self.nv
        info = nv.c_nvmlClockOffset_t()
        info.version = nv.nvmlClockOffset_v1
        info.type = clock_type
        info.pstate = nv.NVML_PSTATE_0
        self._raw("nvmlDeviceGetClockOffsets", self.handle, ctypes.byref(info))
        return info

    def _offset_range(self, which: str) -> tuple[OffsetRange | None, str | None]:
        nv, h = self.nv, self.handle
        ctype = nv.NVML_CLOCK_GRAPHICS if which == "core" else nv.NVML_CLOCK_MEM
        try:
            info = self._offsets_struct(ctype)
            return OffsetRange(info.clockOffsetMHz, info.minClockOffsetMHz, info.maxClockOffsetMHz), None
        except (nv.NVMLError, AttributeError) as first:
            # Older drivers: the deprecated per-domain calls.
            get = nv.nvmlDeviceGetGpcClkVfOffset if which == "core" else nv.nvmlDeviceGetMemClkVfOffset
            rng = (nv.nvmlDeviceGetGpcClkMinMaxVfOffset if which == "core"
                   else nv.nvmlDeviceGetMemClkMinMaxVfOffset)
            cur, e1 = self._err(get, h)
            mm, e2 = self._err(rng, h)
            if cur is not None and mm is not None:
                return OffsetRange(cur, mm[0], mm[1]), None
            return None, f"nvmlDeviceGetClockOffsets: {first}; legacy: {e1 or e2}"

    def capabilities(self) -> Capabilities:
        nv, h = self.nv, self.handle
        c = Capabilities()
        c.core_offset, c.core_offset_error = self._offset_range("core")
        c.mem_offset, c.mem_offset_error = self._offset_range("mem")
        cons, err = self._err(nv.nvmlDeviceGetPowerManagementLimitConstraints, h)
        dflt, err2 = self._err(nv.nvmlDeviceGetPowerManagementDefaultLimit, h)
        cur, err3 = self._err(nv.nvmlDeviceGetPowerManagementLimit, h)
        if cons is not None:
            c.power_limit = {"min": cons[0] / 1000, "max": cons[1] / 1000,
                             "default": dflt / 1000 if dflt else None,
                             "current": cur / 1000 if cur else None}
            c.power_limit_adjustable = cons[1] > cons[0]
        c.power_limit_error = err or err2 or err3
        for key, const in (("graphics", nv.NVML_CLOCK_GRAPHICS), ("sm", nv.NVML_CLOCK_SM),
                           ("mem", nv.NVML_CLOCK_MEM)):
            c.max_clocks[key] = self._try("max_" + key, nv.nvmlDeviceGetMaxClockInfo, h, const)
        mems = self._try("supmem", nv.nvmlDeviceGetSupportedMemoryClocks, h, default=[]) or []
        c.supported_mem_clocks = sorted(set(mems), reverse=True)
        if mems:
            gfx = self._try("supgfx", nv.nvmlDeviceGetSupportedGraphicsClocks, h, max(mems), default=[]) or []
            c.supported_gpu_clocks_top = sorted(set(gfx), reverse=True)[:12]
        sup = self._try("supreasons", nv.nvmlDeviceGetSupportedClocksEventReasons, h)
        if sup is None:
            sup = self._try("supreasons_old", nv.nvmlDeviceGetSupportedClocksThrottleReasons, h)
        c.supported_reasons = decode_reasons(sup)
        return c

    def state(self) -> GpuState:
        caps_core, _ = self._offset_range("core")
        caps_mem, _ = self._offset_range("mem")
        cur = self._try("plim", self.nv.nvmlDeviceGetPowerManagementLimit, self.handle)
        return GpuState(core_offset_mhz=caps_core.current if caps_core else None,
                        mem_offset_mhz=caps_mem.current if caps_mem else None,
                        power_limit_w=cur / 1000 if cur else None,
                        gpu_clock_lock=self._locks["gpu"], mem_clock_lock=self._locks["mem"])

    # ------------------------------------------------------------- writing
    def _set_offset(self, which: str, mhz: int) -> None:
        nv, h = self.nv, self.handle
        ctype = nv.NVML_CLOCK_GRAPHICS if which == "core" else nv.NVML_CLOCK_MEM
        try:
            info = nv.c_nvmlClockOffset_t()
            info.version = nv.nvmlClockOffset_v1
            info.type = ctype
            info.pstate = nv.NVML_PSTATE_0
            info.clockOffsetMHz = int(mhz)
            self._raw("nvmlDeviceSetClockOffsets", h, ctypes.byref(info))
        except (nv.NVMLError, AttributeError) as first:
            legacy = nv.nvmlDeviceSetGpcClkVfOffset if which == "core" else nv.nvmlDeviceSetMemClkVfOffset
            try:
                legacy(h, int(mhz))
            except (nv.NVMLError, AttributeError) as second:
                raise BackendError(f"set {which} offset {mhz}: {first}; legacy: {second}") from None

    def set_core_offset(self, mhz: int) -> None:
        self._set_offset("core", mhz)

    def set_mem_offset(self, mhz: int) -> None:
        self._set_offset("mem", mhz)

    def set_gpu_locked_clocks(self, lo: int, hi: int) -> None:
        try:
            self.nv.nvmlDeviceSetGpuLockedClocks(self.handle, int(lo), int(hi))
        except self.nv.NVMLError as e:
            raise BackendError(f"lock gpu clocks {lo}-{hi}: {e}") from None
        self._locks["gpu"] = (int(lo), int(hi))

    def reset_gpu_locked_clocks(self) -> None:
        try:
            self.nv.nvmlDeviceResetGpuLockedClocks(self.handle)
        except self.nv.NVMLError as e:
            raise BackendError(f"reset gpu locked clocks: {e}") from None
        self._locks["gpu"] = None

    def set_mem_locked_clocks(self, lo: int, hi: int) -> None:
        try:
            self.nv.nvmlDeviceSetMemoryLockedClocks(self.handle, int(lo), int(hi))
        except self.nv.NVMLError as e:
            raise BackendError(f"lock memory clocks {lo}-{hi}: {e}") from None
        self._locks["mem"] = (int(lo), int(hi))

    def reset_mem_locked_clocks(self) -> None:
        try:
            self.nv.nvmlDeviceResetMemoryLockedClocks(self.handle)
        except self.nv.NVMLError as e:
            raise BackendError(f"reset memory locked clocks: {e}") from None
        self._locks["mem"] = None

    def set_power_limit_w(self, watts: float) -> None:
        try:
            self.nv.nvmlDeviceSetPowerManagementLimit(self.handle, int(round(watts * 1000)))
        except self.nv.NVMLError as e:
            raise BackendError(f"set power limit {watts} W: {e}") from None

    def close(self) -> None:
        try:
            self.nv.nvmlShutdown()
        except Exception:  # noqa: BLE001 - shutdown is best effort
            pass
