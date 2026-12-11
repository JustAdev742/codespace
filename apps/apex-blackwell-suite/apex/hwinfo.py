"""Optional telemetry from HWiNFO's shared memory (read-only).

NVML cannot report CPU package power, and NVIDIA no longer exposes the GPU
hotspot sensor through public APIs on RTX 50 GPUs. HWiNFO (a widely used,
signed monitoring tool) can, through its own driver. If you choose to run it
with "Shared Memory Support" enabled, this module reads its sensor table.
This suite never loads a driver of its own.

Layout from the HWiNFO shared-memory SDK (``HWiNFO_SENSORS_SHARED_MEM2``,
packed). Element strides are taken from the header, so newer HWiNFO versions
that append fields still parse.
"""

from __future__ import annotations

import ctypes
import re
import struct
import sys

MAP_NAME = "Global\\HWiNFO_SENS_SM2"
FILE_MAP_READ = 0x0004

# Readings worth logging next to NVML data: key -> label regex (case-insensitive).
DEFAULT_READINGS = {
    "cpu_package_w": r"^CPU Package Power$",
    "cpu_ppt_w": r"^CPU PPT$",
    "cpu_tctl_c": r"^CPU \(Tctl/Tdie\)$",
    "gpu_hotspot_c": r"^GPU Hot ?Spot Temperature$",
    "gpu_mem_junction_c": r"^GPU Memory Junction Temperature$",
    "gpu_core_v": r"^GPU Core Voltage$",
    "gpu_power_w": r"^GPU Power$",
    "gpu_fan_rpm": r"^GPU Fan",
    "cpu_fan_rpm": r"^CPU Fan",
}


class HwinfoUnavailable(RuntimeError):
    pass


def parse_table(buf: bytes) -> list[dict]:
    """Parse a raw shared-memory image into a list of readings."""
    if len(buf) < 44:
        raise HwinfoUnavailable("shared memory too small")
    sig = buf[:4]
    if sig == b"DEAD":
        raise HwinfoUnavailable("HWiNFO shared memory is inactive")
    if sig not in (b"HWiS", b"SiWH"):
        raise HwinfoUnavailable(f"unexpected signature {sig!r}")
    (s_off, s_size, s_num, r_off, r_size, r_num) = struct.unpack_from("<6I", buf, 20)
    sensors = []
    for i in range(s_num):
        base = s_off + i * s_size
        if base + 264 > len(buf):
            break
        name_user = buf[base + 136:base + 264].split(b"\0", 1)[0].decode("latin-1", "replace")
        sensors.append(name_user)
    out = []
    for i in range(r_num):
        base = r_off + i * r_size
        if base + 316 > len(buf):
            break
        rtype, sidx, rid = struct.unpack_from("<3I", buf, base)
        label = buf[base + 140:base + 268].split(b"\0", 1)[0].decode("latin-1", "replace")
        unit = buf[base + 268:base + 284].split(b"\0", 1)[0].decode("latin-1", "replace")
        value, vmin, vmax, vavg = struct.unpack_from("<4d", buf, base + 284)
        out.append({"type": rtype, "sensor": sensors[sidx] if sidx < len(sensors) else str(sidx),
                    "label": label, "unit": unit, "value": value, "min": vmin, "max": vmax,
                    "avg": vavg})
    return out


def _read_shared_memory() -> bytes:
    if sys.platform != "win32":
        raise HwinfoUnavailable("HWiNFO shared memory is Windows-only")
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    k32.OpenFileMappingW.restype = ctypes.c_void_p
    k32.OpenFileMappingW.argtypes = [ctypes.c_uint32, ctypes.c_bool, ctypes.c_wchar_p]
    k32.MapViewOfFile.restype = ctypes.c_void_p
    k32.MapViewOfFile.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32,
                                  ctypes.c_uint32, ctypes.c_size_t]
    k32.UnmapViewOfFile.argtypes = [ctypes.c_void_p]
    k32.CloseHandle.argtypes = [ctypes.c_void_p]
    h = k32.OpenFileMappingW(FILE_MAP_READ, False, MAP_NAME)
    if not h:
        raise HwinfoUnavailable("HWiNFO is not running with Shared Memory Support enabled")
    try:
        view = k32.MapViewOfFile(h, FILE_MAP_READ, 0, 0, 0)
        if not view:
            raise HwinfoUnavailable(f"MapViewOfFile failed ({ctypes.get_last_error()})")
        try:
            head = ctypes.string_at(view, 44)
            s_off, s_size, s_num, r_off, r_size, r_num = struct.unpack_from("<6I", head, 20)
            total = max(s_off + s_size * s_num, r_off + r_size * r_num)
            return ctypes.string_at(view, total)
        finally:
            k32.UnmapViewOfFile(view)
    finally:
        k32.CloseHandle(h)


class HwinfoSource:
    """Callable telemetry source: returns {key: value} for the chosen readings."""

    def __init__(self, readings: dict[str, str] | None = None):
        self.patterns = {k: re.compile(v, re.I) for k, v in (readings or DEFAULT_READINGS).items()}
        _ = parse_table(_read_shared_memory())   # fail early if unavailable

    def __call__(self) -> dict:
        table = parse_table(_read_shared_memory())
        out = {}
        for key, pat in self.patterns.items():
            for r in table:
                if pat.search(r["label"]):
                    out[key] = round(r["value"], 3)
                    break
        return out


def try_source() -> tuple[HwinfoSource | None, str]:
    try:
        return HwinfoSource(), "HWiNFO shared memory found"
    except HwinfoUnavailable as e:
        return None, str(e)
    except OSError as e:
        return None, f"HWiNFO shared memory unreadable: {e}"
