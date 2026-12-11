"""Read-only NVAPI queries (Windows) using only *public* functions.

Function IDs and structure layouts come from NVIDIA's open NVAPI SDK
(github.com/NVIDIA/nvapi, ``nvapi_interface.h`` / ``nvapi.h``, R620). No
undocumented (private) NVAPI entry point is called, and nothing is written.

The most useful read here is ``NvAPI_GPU_GetPstates20``: for P0 it returns the
driver's own permitted graphics/memory clock offset ranges and whether each
is editable. That answers "what can be tuned on this GPU" without writing.
"""

from __future__ import annotations

import ctypes
import sys

IDS = {  # nvapi_interface.h, R620 SDK
    "Initialize": 0x0150E828,
    "Unload": 0xD22BDD7E,
    "GetErrorMessage": 0x6C2D048C,
    "SYS_GetDriverAndBranchVersion": 0x2926AAAD,
    "EnumPhysicalGPUs": 0xE5AC921F,
    "GPU_GetFullName": 0xCEEE8E9F,
    "GPU_GetPCIIdentifiers": 0x2DDFB66E,
    "GPU_GetVbiosVersionString": 0xA561FD7D,
    "GPU_GetBusId": 0x1BE0B8E5,
    "GPU_GetRamBusWidth": 0x7975C581,
    "GPU_GetGpuCoreCount": 0xC7026A87,
    "GPU_GetArchInfo": 0xD8265D24,
    "GPU_GetSystemType": 0xBAAABFCC,
    "GPU_GetPerfDecreaseInfo": 0x7F7F4600,
    "GPU_GetPstates20": 0x6FF81213,
    "GPU_GetCurrentPstate": 0x927DA4F6,
    "GPU_GetThermalSettings": 0xE3640A56,
    "GPU_GetDynamicPstatesInfoEx": 0x60DED2ED,
    "GPU_GetCurrentPCIEDownstreamWidth": 0xD048C3B1,
    "GPU_GetGspFeatures": 0x581C4391,
    "GPU_GetShaderSubPipeCount": 0x0BE17923,
}

NVAPI_OK = 0
MAX_PHYSICAL_GPUS = 64
PERF_DECREASE = {
    0x1: "thermal_protection", 0x2: "power_control", 0x4: "ac_battery",
    0x8: "api_triggered", 0x10: "insufficient_power", 0x80000000: "unknown",
}
ARCH = {0x190: "Ada (AD100)", 0x1B0: "Blackwell (GB200 family)", 0x170: "Ampere (GA100)",
        0x160: "Turing (TU100)"}
PUBLIC_CLOCK = {0: "graphics", 4: "memory", 7: "processor", 8: "video"}


def _ver(struct_type, version: int) -> int:
    return ctypes.sizeof(struct_type) | (version << 16)


# ----------------------------------------------------------------- structs
class _Delta(ctypes.Structure):
    _fields_ = [("value", ctypes.c_int32), ("min", ctypes.c_int32), ("max", ctypes.c_int32)]


class _ClockRange(ctypes.Structure):
    _fields_ = [("minFreq_kHz", ctypes.c_uint32), ("maxFreq_kHz", ctypes.c_uint32),
                ("domainId", ctypes.c_uint32), ("minVoltage_uV", ctypes.c_uint32),
                ("maxVoltage_uV", ctypes.c_uint32)]


class _ClockData(ctypes.Union):
    _fields_ = [("single_freq_kHz", ctypes.c_uint32), ("range", _ClockRange)]


class _ClockEntry(ctypes.Structure):
    _fields_ = [("domainId", ctypes.c_uint32), ("typeId", ctypes.c_uint32),
                ("flags", ctypes.c_uint32), ("freqDelta_kHz", _Delta), ("data", _ClockData)]


class _VoltEntry(ctypes.Structure):
    _fields_ = [("domainId", ctypes.c_uint32), ("flags", ctypes.c_uint32),
                ("volt_uV", ctypes.c_uint32), ("voltDelta_uV", _Delta)]


class _Pstate(ctypes.Structure):
    _fields_ = [("pstateId", ctypes.c_uint32), ("flags", ctypes.c_uint32),
                ("clocks", _ClockEntry * 8), ("baseVoltages", _VoltEntry * 4)]


class _OverVolt(ctypes.Structure):
    _fields_ = [("numVoltages", ctypes.c_uint32), ("voltages", _VoltEntry * 4)]


class PSTATES20_V2(ctypes.Structure):
    _fields_ = [("version", ctypes.c_uint32), ("flags", ctypes.c_uint32),
                ("numPstates", ctypes.c_uint32), ("numClocks", ctypes.c_uint32),
                ("numBaseVoltages", ctypes.c_uint32), ("pstates", _Pstate * 16),
                ("ov", _OverVolt)]


class _ThermalSensor(ctypes.Structure):
    _fields_ = [("controller", ctypes.c_int32), ("defaultMinTemp", ctypes.c_int32),
                ("defaultMaxTemp", ctypes.c_int32), ("currentTemp", ctypes.c_int32),
                ("target", ctypes.c_int32)]


class THERMAL_V2(ctypes.Structure):
    _fields_ = [("version", ctypes.c_uint32), ("count", ctypes.c_uint32),
                ("sensor", _ThermalSensor * 3)]


class ARCH_INFO_V2(ctypes.Structure):
    _fields_ = [("version", ctypes.c_uint32), ("architecture", ctypes.c_uint32),
                ("implementation", ctypes.c_uint32), ("revision", ctypes.c_uint32)]


class _Util(ctypes.Structure):
    _fields_ = [("flags", ctypes.c_uint32), ("percentage", ctypes.c_uint32)]


class DYN_PSTATES_EX(ctypes.Structure):
    _fields_ = [("version", ctypes.c_uint32), ("flags", ctypes.c_uint32), ("utilization", _Util * 8)]


class GSP_INFO_V1(ctypes.Structure):
    _fields_ = [("version", ctypes.c_uint32), ("firmwareVersion", ctypes.c_uint8 * 64),
                ("reserved", ctypes.c_uint32)]


assert ctypes.sizeof(PSTATES20_V2) == 7416, ctypes.sizeof(PSTATES20_V2)  # matches the SDK


class NvApiError(RuntimeError):
    pass


class NvApi:
    def __init__(self):
        if sys.platform != "win32":
            raise NvApiError("NVAPI is only available on Windows")
        try:
            self.dll = ctypes.WinDLL("nvapi64.dll")
        except OSError as e:
            raise NvApiError(f"nvapi64.dll not found: {e}") from e
        qi = self.dll.nvapi_QueryInterface
        qi.restype = ctypes.c_void_p
        qi.argtypes = [ctypes.c_uint32]
        self._qi = qi
        self._cache: dict[str, object] = {}
        self._call("Initialize", [])

    def _fn(self, name: str, argtypes: list):
        key = name
        if key not in self._cache:
            ptr = self._qi(IDS[name])
            if not ptr:
                raise NvApiError(f"NvAPI_{name} not exported by this driver")
            proto = ctypes.CFUNCTYPE(ctypes.c_int, *argtypes)
            self._cache[key] = proto(ptr)
        return self._cache[key]

    def _call(self, name: str, argtypes: list, *args) -> int:
        status = self._fn(name, argtypes)(*args)
        if status != NVAPI_OK:
            raise NvApiError(f"NvAPI_{name}: {self.error_text(status)} ({status})")
        return status

    def error_text(self, status: int) -> str:
        try:
            buf = ctypes.create_string_buffer(64)
            self._fn("GetErrorMessage", [ctypes.c_int, ctypes.c_char_p])(status, buf)
            return buf.value.decode(errors="replace")
        except Exception:  # noqa: BLE001
            return "error"

    # -------------------------------------------------------------- queries
    def gpus(self) -> list:
        handles = (ctypes.c_void_p * MAX_PHYSICAL_GPUS)()
        count = ctypes.c_uint32()
        self._call("EnumPhysicalGPUs", [ctypes.POINTER(ctypes.c_void_p), ctypes.POINTER(ctypes.c_uint32)],
                   handles, ctypes.byref(count))
        return [handles[i] for i in range(count.value)]

    def driver(self) -> dict:
        ver, branch = ctypes.c_uint32(), ctypes.create_string_buffer(64)
        self._call("SYS_GetDriverAndBranchVersion", [ctypes.POINTER(ctypes.c_uint32), ctypes.c_char_p],
                   ctypes.byref(ver), branch)
        return {"driver_version": f"{ver.value // 100}.{ver.value % 100:02d}",
                "branch": branch.value.decode(errors="replace")}

    def _str(self, name: str, h) -> str:
        buf = ctypes.create_string_buffer(64)
        self._call(name, [ctypes.c_void_p, ctypes.c_char_p], h, buf)
        return buf.value.decode(errors="replace")

    def _u32(self, name: str, h) -> int:
        v = ctypes.c_uint32()
        self._call(name, [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint32)], h, ctypes.byref(v))
        return v.value

    def gpu_info(self, h) -> dict:
        out: dict = {}

        def put(key, fn):
            try:
                out[key] = fn()
            except NvApiError as e:
                out.setdefault("errors", {})[key] = str(e)

        put("full_name", lambda: self._str("GPU_GetFullName", h))
        put("vbios_version", lambda: self._str("GPU_GetVbiosVersionString", h))
        put("pci", lambda: self._pci(h))
        put("bus_id", lambda: self._u32("GPU_GetBusId", h))
        put("ram_bus_width_bits", lambda: self._u32("GPU_GetRamBusWidth", h))
        put("gpu_core_count", lambda: self._u32("GPU_GetGpuCoreCount", h))
        put("shader_sub_pipe_count", lambda: self._u32("GPU_GetShaderSubPipeCount", h))
        put("system_type", lambda: {0: "unknown", 1: "laptop", 2: "desktop"}.get(
            self._u32("GPU_GetSystemType", h), "?"))
        put("pcie_downstream_width", lambda: self._u32("GPU_GetCurrentPCIEDownstreamWidth", h))
        put("arch", lambda: self._arch(h))
        put("gsp_firmware_version", lambda: self._gsp(h))
        put("current_pstate", lambda: f"P{self._u32('GPU_GetCurrentPstate', h)}")
        put("perf_decrease", lambda: self._perf_decrease(h))
        put("thermal", lambda: self._thermal(h))
        put("utilization", lambda: self._util(h))
        put("pstates20", lambda: self.pstates20(h))
        return out

    def _pci(self, h) -> dict:
        d, s, r, e = (ctypes.c_uint32() for _ in range(4))
        self._call("GPU_GetPCIIdentifiers", [ctypes.c_void_p] + [ctypes.POINTER(ctypes.c_uint32)] * 4,
                   h, ctypes.byref(d), ctypes.byref(s), ctypes.byref(r), ctypes.byref(e))
        return {"device_id": f"0x{(d.value >> 16) & 0xFFFF:04X}", "vendor_id": f"0x{d.value & 0xFFFF:04X}",
                "subsystem_id": f"0x{s.value:08X}", "revision_id": f"0x{r.value:02X}",
                "ext_device_id": f"0x{e.value:04X}"}

    def _arch(self, h) -> dict:
        a = ARCH_INFO_V2(version=_ver(ARCH_INFO_V2, 2))
        self._call("GPU_GetArchInfo", [ctypes.c_void_p, ctypes.POINTER(ARCH_INFO_V2)], h, ctypes.byref(a))
        return {"architecture": f"0x{a.architecture:X}", "architecture_name": ARCH.get(a.architecture, "?"),
                "implementation": f"0x{a.implementation:X}", "revision": f"0x{a.revision:X}"}

    def _gsp(self, h) -> str:
        g = GSP_INFO_V1(version=_ver(GSP_INFO_V1, 1))
        self._call("GPU_GetGspFeatures", [ctypes.c_void_p, ctypes.POINTER(GSP_INFO_V1)], h, ctypes.byref(g))
        return bytes(g.firmwareVersion).split(b"\0", 1)[0].decode(errors="replace")

    def _perf_decrease(self, h) -> list[str]:
        v = self._u32("GPU_GetPerfDecreaseInfo", h)
        return [n for bit, n in PERF_DECREASE.items() if v & bit] or ["none"]

    def _thermal(self, h) -> list[dict]:
        t = THERMAL_V2(version=_ver(THERMAL_V2, 2))
        self._call("GPU_GetThermalSettings", [ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(THERMAL_V2)],
                   h, 15, ctypes.byref(t))  # 15 = NVAPI_THERMAL_TARGET_ALL
        names = {1: "gpu", 2: "memory", 4: "power_supply", 8: "board"}
        return [{"target": names.get(t.sensor[i].target, t.sensor[i].target),
                 "current_c": t.sensor[i].currentTemp,
                 "default_max_c": t.sensor[i].defaultMaxTemp} for i in range(min(t.count, 3))]

    def _util(self, h) -> dict:
        u = DYN_PSTATES_EX(version=_ver(DYN_PSTATES_EX, 1))
        self._call("GPU_GetDynamicPstatesInfoEx", [ctypes.c_void_p, ctypes.POINTER(DYN_PSTATES_EX)],
                   h, ctypes.byref(u))
        names = ["graphics", "framebuffer", "video", "bus"]
        return {names[i]: u.utilization[i].percentage for i in range(4) if u.utilization[i].flags & 1}

    def pstates20(self, h) -> dict:
        p = PSTATES20_V2(version=_ver(PSTATES20_V2, 2))
        self._call("GPU_GetPstates20", [ctypes.c_void_p, ctypes.POINTER(PSTATES20_V2)], h, ctypes.byref(p))
        return parse_pstates20(p)


def parse_pstates20(p: PSTATES20_V2) -> dict:
    """Turn the raw struct into offset ranges in MHz (kHz / 1000)."""
    out = {"editable": bool(p.flags & 1), "pstates": []}
    for i in range(min(p.numPstates, 16)):
        ps = p.pstates[i]
        entry = {"pstate": f"P{ps.pstateId}", "editable": bool(ps.flags & 1), "clocks": [],
                 "base_voltages": []}
        for c in range(min(p.numClocks, 8)):
            ce = ps.clocks[c]
            item = {"domain": PUBLIC_CLOCK.get(ce.domainId, ce.domainId),
                    "editable": bool(ce.flags & 1),
                    "offset_mhz": ce.freqDelta_kHz.value / 1000,
                    "offset_min_mhz": ce.freqDelta_kHz.min / 1000,
                    "offset_max_mhz": ce.freqDelta_kHz.max / 1000}
            if ce.typeId == 1:
                item["range_mhz"] = [ce.data.range.minFreq_kHz / 1000, ce.data.range.maxFreq_kHz / 1000]
                item["range_mv"] = [ce.data.range.minVoltage_uV / 1000, ce.data.range.maxVoltage_uV / 1000]
            else:
                item["freq_mhz"] = ce.data.single_freq_kHz / 1000
            entry["clocks"].append(item)
        for v in range(min(p.numBaseVoltages, 4)):
            ve = ps.baseVoltages[v]
            entry["base_voltages"].append({"domain": ve.domainId, "editable": bool(ve.flags & 1),
                                           "mv": ve.volt_uV / 1000,
                                           "delta_min_mv": ve.voltDelta_uV.min / 1000,
                                           "delta_max_mv": ve.voltDelta_uV.max / 1000})
        out["pstates"].append(entry)
    out["overvoltage_entries"] = min(p.ov.numVoltages, 4)
    return out


def query_all() -> dict:
    """Everything NVAPI will tell us, as plain data. Never raises."""
    try:
        api = NvApi()
    except NvApiError as e:
        return {"available": False, "error": str(e)}
    out: dict = {"available": True}
    try:
        out["driver"] = api.driver()
    except NvApiError as e:
        out["driver_error"] = str(e)
    try:
        out["gpus"] = [api.gpu_info(h) for h in api.gpus()]
    except NvApiError as e:
        out["gpus_error"] = str(e)
    return out
