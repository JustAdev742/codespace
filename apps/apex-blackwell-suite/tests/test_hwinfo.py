import struct

import pytest

from apex import hwinfo

SENSOR_SIZE, READING_SIZE = 264 + 8, 316


def build(readings, sig=b"HWiS"):
    sensors = ["CPU [#0]: AMD Ryzen 7 250", "GPU [#0]: NVIDIA GeForce RTX 5050 Laptop"]
    s_off = 64
    r_off = s_off + SENSOR_SIZE * len(sensors)
    buf = bytearray(r_off + READING_SIZE * len(readings))
    buf[0:4] = sig
    struct.pack_into("<6I", buf, 20, s_off, SENSOR_SIZE, len(sensors), r_off, READING_SIZE, len(readings))
    for i, name in enumerate(sensors):
        base = s_off + i * SENSOR_SIZE
        buf[base + 136:base + 136 + len(name)] = name.encode()
    for i, (sidx, label, unit, value) in enumerate(readings):
        base = r_off + i * READING_SIZE
        struct.pack_into("<3I", buf, base, 1, sidx, i)
        buf[base + 140:base + 140 + len(label)] = label.encode("latin-1")  # HWiNFO ANSI fields
        buf[base + 268:base + 268 + len(unit)] = unit.encode("latin-1")
        struct.pack_into("<4d", buf, base + 284, value, value - 1, value + 1, value)
    return bytes(buf)


def test_parse_table():
    t = hwinfo.parse_table(build([(0, "CPU Package Power", "W", 45.5), (1, "GPU Hot Spot Temperature", "°C", 88.0)]))
    assert t[0]["label"] == "CPU Package Power" and t[0]["value"] == 45.5 and t[0]["sensor"].startswith("CPU")
    assert t[1]["unit"] == "°C" and t[1]["max"] == 89.0


def test_inactive_and_bad_signature():
    with pytest.raises(hwinfo.HwinfoUnavailable):
        hwinfo.parse_table(build([], sig=b"DEAD"))
    with pytest.raises(hwinfo.HwinfoUnavailable):
        hwinfo.parse_table(build([], sig=b"XXXX"))
    with pytest.raises(hwinfo.HwinfoUnavailable):
        hwinfo.parse_table(b"HWiS")


def test_default_patterns_match_typical_labels():
    import re
    labels = {"cpu_package_w": "CPU Package Power", "gpu_hotspot_c": "GPU Hot Spot Temperature",
              "gpu_mem_junction_c": "GPU Memory Junction Temperature"}
    for key, label in labels.items():
        assert re.search(hwinfo.DEFAULT_READINGS[key], label, re.I), key
