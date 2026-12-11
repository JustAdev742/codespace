"""Backend selector against stand-in ffmpeg / blender programs that answer like the real ones."""

import json
import os
import stat
import sys
from pathlib import Path

import pytest

from apex import backends

FAKE_FFMPEG = r'''
import sys, pathlib
a = sys.argv[1:]
if "-encoders" in a:
    print("Encoders:\n V..... = Video\n ------")
    for e in ["libx264", "libx265", "libsvtav1", "h264_nvenc", "hevc_nvenc", "av1_nvenc", "h264_amf", "av1_amf"]:
        print(f" V....D {e:<20} fake encoder")
    print(" A....D aac                  audio")
    sys.exit(0)
if "-hwaccels" in a:
    print("Hardware acceleration methods:\ncuda\nd3d11va\n"); sys.exit(0)
if "-version" in a:
    print("ffmpeg version 7.1-fake Copyright"); sys.exit(0)
if "lavfi" in a and "testsrc2" in " ".join(a):
    pathlib.Path(a[-1]).write_bytes(b"\0" * 1000); sys.exit(0)
if "-lavfi" in a:
    print("[Parsed_ssim_0 @ 0x1] SSIM Y:0.98 (17.0) U:0.99 (20) V:0.99 (20) All:%s (18.2)"
          % ("0.991" if "x26" in a[a.index("-i") + 1] or "svt" in a[a.index("-i") + 1] else "0.985"), file=sys.stderr)
    sys.exit(0)
if "-c:v" in a:
    enc = a[a.index("-c:v") + 1]
    if enc in ("h264_amf", "av1_amf"):
        print("[%s @ 0x1] DLL amfrt64.dll failed to open" % enc, file=sys.stderr); sys.exit(1)
    rtime = {"h264_nvenc": 0.5, "hevc_nvenc": 0.6, "av1_nvenc": 0.7, "libx264": 2.0, "libx265": 6.0, "libsvtav1": 3.0}[enc]
    pathlib.Path(a[-1]).write_bytes(b"x" * 5_000_000)
    print("frame=  150 fps=100\rframe=  300 fps=%d q=-1.0 Lsize=..." % (300 / rtime), file=sys.stderr)
    print("bench: utime=%.3fs stime=0.100s rtime=%.3fs" % (rtime * (0.2 if "nvenc" in enc else 7), rtime), file=sys.stderr)
    sys.exit(0)
if "null" in a:
    hw = a[a.index("-hwaccel") + 1] if "-hwaccel" in a else None
    if hw == "vulkan":                  # what FFmpeg does when a hwaccel cannot start: warn, decode on the CPU
        print("[h264 @ 0x1] Failed setup for format vulkan: hwaccel initialisation returned error.", file=sys.stderr)
    rtime = {"cuda": 0.4, "d3d11va": 0.6, "vulkan": 1.5, None: 1.5}[hw]
    print("frame=  300 fps=0\nbench: utime=%.3fs stime=0.010s rtime=%.3fs" % (0.1 if hw else 6, rtime), file=sys.stderr)
    sys.exit(0)
sys.exit(2)
'''

FAKE_BLENDER = r'''
import sys
a = sys.argv[1:]
dev = a[a.index("--cycles-device") + 1]
gpu = dev.split("+")[0]
times = {"OPTIX": 10.5, "CUDA": 14.25, "OPTIX+CPU": 11.0, "CUDA+CPU": 13.0, "CPU": 62.0}
if gpu in ("HIP", "ONEAPI"):            # not on this machine: Blender falls back to the CPU silently
    print("APEX_DEVICE NONE CPU CPU:AMD Ryzen 7 250"); print(" Time: 01:02.00 (Saving: 00:00.02)"); sys.exit(0)
used = ["CPU:AMD Ryzen 7 250"] if gpu == "CPU" else [gpu + ":NVIDIA GeForce RTX 5050 Laptop GPU"]
if dev.endswith("+CPU"):
    used.append("CPU:AMD Ryzen 7 250")
print("Fra:1 Mem:120M | Sample 64/128")
print("APEX_DEVICE %s %s %s" % ("NONE" if gpu == "CPU" else gpu, "CPU" if gpu == "CPU" else "GPU", "|".join(used)))
t = times[dev]
print(" Time: %02d:%05.2f (Saving: 00:00.02)" % (t // 60, t % 60))
'''


def script(tmp_path: Path, name: str, body: str) -> list[str]:
    p = tmp_path / f"{name}.py"
    p.write_text(body)
    return [sys.executable, str(p)]


@pytest.fixture
def ffmpeg(tmp_path):
    return script(tmp_path, "ffmpeg", FAKE_FFMPEG)


@pytest.fixture
def blender(tmp_path):
    return script(tmp_path, "blender", FAKE_BLENDER)


def test_capabilities_and_parsers(ffmpeg):
    caps = backends.ffmpeg_capabilities(ffmpeg)
    assert "h264_nvenc" in caps["encoders"] and "aac" not in caps["encoders"]
    assert caps["hwaccels"] == ["cuda", "d3d11va"] and caps["version"] == "7.1-fake"
    p = backends.parse_ffmpeg("frame=  10 fps=1\rframe=  300 fps=2\nbench: utime=1.5s stime=0.5s rtime=3.0s\n"
                              "[x] SSIM Y:0.9 All:0.95 (13)")
    assert p == {"frames": 300, "rtime": 3.0, "cpu_s": 2.0, "ssim": 0.95}
    log = ("Svt[error]: Instance 1: Max Bitrate must be greater than Target Bitrate\n[libsvtav1 @ 0x55] Error setting "
           "encoder parameters\nframe=    0 fps=0.0 q=0.0\nConversion failed!")
    assert backends.ffmpeg_error(log, 1) == ("Svt[error]: Instance 1: Max Bitrate must be greater than Target Bitrate | "
                                             "Error setting encoder parameters")
    assert backends.parse_blender(" Time: 1:02:03.50 (Saving: 00:00.01)")["render_seconds"] == 3723.5


def test_video_sweep(ffmpeg, tmp_path):
    sw = backends.video_sweep(ffmpeg, tmp_path / "v", ("h264", "av1"), log=lambda *_: None)
    res = {(r["task"], r["codec"], r["backend"]): r for r in sw["results"]}
    assert res[("encode", "h264", "h264_nvenc")]["fps"] == 600.0 and res[("encode", "h264", "h264_nvenc")]["hardware"]
    assert not res[("encode", "av1", "av1_amf")]["ok"] and "amfrt64" in res[("encode", "av1", "av1_amf")]["error"]
    assert res[("encode", "av1", "av1_amf")]["error"].startswith("DLL")         # "[enc @ 0x..]" prefix removed
    assert res[("encode", "h264", "libx264")]["ssim"] == 0.991
    assert res[("encode", "h264", "h264_nvenc")]["mbps"] == 8.0           # 5 MB over 300 frames at 60 fps
    assert res[("decode", "h264", "cuda")]["fps"] == 750.0
    b = sw["best"]
    assert b["h264"]["fastest_hardware_encoder"]["encoder"] == "h264_nvenc"
    assert b["h264"]["best_quality_encoder"]["encoder"] == "libx264"
    assert b["av1"]["fastest_decoder"]["hwaccel"] == "cuda"
    assert sw["synthetic_source"] and "FAILED" in backends.video_markdown(sw, "loq")


def test_blender_sweep_rejects_silent_fallback(blender, tmp_path):
    sw = backends.blender_sweep(blender, tmp_path / "scene.blend", tmp_path / "b",
                                ("OPTIX", "CUDA", "HIP", "OPTIX+CPU", "CPU"), reps=2, log=lambda *_: None)
    assert sw["best"] == "OPTIX" and sw["per_device"]["CUDA"]["mean_s"] == 14.25
    assert "HIP" not in sw["per_device"]
    hip = [r for r in sw["runs"] if r["device"] == "HIP"]
    assert len(hip) == 1 and "fell back" in hip[0]["error"]          # tried once, never counted
    md = backends.blender_markdown(sw, "loq")
    assert "| OPTIX | 10.5 | 2 | best |" in md and "1.36x slower" in md and "HIP" in md


def test_device_check_cases():
    seen = {"compute_device_type": "OPTIX", "scene_device": "GPU", "devices_used": ["OPTIX:RTX"]}
    assert backends.device_check("OPTIX", seen) is None
    assert "not added" in backends.device_check("OPTIX+CPU", seen)
    assert backends.device_check("CUDA", seen).startswith("asked for CUDA")
    assert "did not report" in backends.device_check("CPU", None)


def test_lab_workloads(ffmpeg, blender, tmp_path):
    from apex.workloads import RunContext, from_spec
    w = from_spec({"type": "video_encode", "ffmpeg": ffmpeg, "codec": "h264"})
    r = w.run(RunContext(None, tmp_path))
    assert r.valid and r.details["encoder"] == "h264_nvenc" and r.value == 600.0 and w.name == "video_encode_h264"
    w = from_spec({"type": "video_encode", "ffmpeg": ffmpeg, "codec": "av1", "encoder": "av1_amf"})
    r = w.run(RunContext(None, tmp_path))
    assert not r.valid and r.details["tried"][0]["encoder"] == "av1_amf"
    w = from_spec({"type": "blender_render", "blender": blender, "scene": str(tmp_path / "classroom.blend")})
    r = w.run(RunContext(None, tmp_path))
    assert r.valid and r.details["device"] == "OPTIX" and r.value == 10.5 and not r.higher_is_better
    from apex.evidence import classify
    assert classify(w.name, w.metric) == "render"


def test_decode_workload_and_software_fallback(ffmpeg, tmp_path):
    from apex.workloads import RunContext, from_spec
    w = from_spec({"type": "video_decode", "ffmpeg": ffmpeg, "codec": "h264"})
    r = w.run(RunContext(None, tmp_path))
    assert r.valid and r.value == 750.0 and r.details["hwaccel"] == "cuda" and r.details["hardware"]
    assert w.name == "video_decode_h264" and (tmp_path / "video" / "decode-h264-600.mkv").exists()
    w = from_spec({"type": "video_decode", "ffmpeg": ffmpeg, "codec": "h264", "hwaccel": "vulkan"})
    r = w.run(RunContext(None, tmp_path))
    assert not r.valid and "fell back to software" in r.details["tried"][0]["error"]
    assert w.name == "video_decode_h264_vulkan"
    w = from_spec({"type": "video_decode", "ffmpeg": ffmpeg, "codec": "h264", "hwaccel": "software"})
    r = w.run(RunContext(None, tmp_path))
    assert r.valid and r.value == 200.0 and not r.details["hardware"]
    w = from_spec({"type": "video_encode", "ffmpeg": ffmpeg, "codec": "h264", "encoder": "libx264"})
    assert w.name == "video_encode_h264_libx264"


def test_cli_backend_and_profiles(ffmpeg, blender, tmp_path, capsys):
    from apex.cli import main
    from apex import ai, evidence
    st = tmp_path / "st"
    base = ["--simulate", "--state-dir", str(st)]
    assert main(base + ["backend", "profiles"]) == 1
    # Fake executables need a single path: wrap them in a launcher script.
    def launcher(cmd, name):
        p = tmp_path / name
        p.write_text(f"#!/bin/sh\nexec {cmd[0]} {cmd[1]} \"$@\"\n")
        p.chmod(p.stat().st_mode | stat.S_IEXEC)
        return str(p)
    if os.name == "nt":
        pytest.skip("launcher scripts are POSIX shell")
    assert main(base + ["backend", "video", "--ffmpeg", launcher(ffmpeg, "ffmpeg"), "--codecs", "h264",
                        "--out", str(tmp_path / "vid")]) == 0
    assert not list((tmp_path / "vid").glob("enc-*.mkv"))                # cleaned unless --keep
    assert main(base + ["backend", "blender", "--blender", launcher(blender, "blender"), "--scene",
                        str(tmp_path / "s.blend"), "--devices", "optix,cuda,hip", "--reps", "1",
                        "--out", str(tmp_path / "bl")]) == 0
    (st / ai.AI_EVIDENCE).write_text(json.dumps({"q.gguf": {"config": {"ngl": 33, "cache_k": "q8_0", "cache_v": "q8_0",
                                                                       "flash_attn": True, "n_cpu_moe": 0},
                                                            "tg": 41.2, "pp": 900, "model_path": "C:/m/q.gguf",
                                                            "ctx": 16384}}))
    capsys.readouterr()
    assert main(base + ["backend", "profiles", "--json", str(tmp_path / "p.json")]) == 0
    out = capsys.readouterr().out
    assert "--cycles-device OPTIX" in out and "-c:v h264_nvenc -preset p5" in out
    assert 'llama-server -m "C:/m/q.gguf" -ngl 33 -c 16384 -fa on -ctk q8_0 -ctv q8_0' in out
    assert [e["kind"] for e in evidence.ledger(st)] == ["backend-video", "backend-blender"]
