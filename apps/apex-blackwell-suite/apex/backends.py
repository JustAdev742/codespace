"""Backend selector: which compute path is fastest for an application on *this* machine.

The LOQ (NVIDIA) and the desktop (AMD) have different fast paths: OptiX/CUDA vs HIP in
Blender, NVENC vs AMF (VCN) for video. Picking by brand is guesswork; this measures.

* Video (FFmpeg): every H.264 / HEVC / AV1 encoder the FFmpeg build offers - hardware
  (NVENC, AMF, QSV) and software (x264, x265, SVT-AV1) - at the same bitrate on the same
  frames, reporting speed *and* quality (SSIM against the source), then hardware decode.
  A hardware encoder the GPU lacks (AV1 on RDNA2, for one) fails and is recorded as such.
* Blender (Cycles): renders a scene with each device (OPTIX, CUDA, HIP, CPU and the
  GPU+CPU hybrids) and checks inside Blender which device actually rendered, because a
  missing device can otherwise fall back to the CPU silently.

Results are evidence (``backend_evidence.json``) and become launch profiles: the exact
command line to use for each application.
"""

from __future__ import annotations

import datetime as dt
import json
import re
import subprocess
import time
from dataclasses import asdict, dataclass
from pathlib import Path

BACKEND_EVIDENCE = "backend_evidence.json"

ENCODERS = {
    "h264": ["h264_nvenc", "h264_amf", "h264_qsv", "libx264"],
    "hevc": ["hevc_nvenc", "hevc_amf", "hevc_qsv", "libx265"],
    "av1": ["av1_nvenc", "av1_amf", "av1_qsv", "libsvtav1"],
}
VENDOR = {"nvenc": "NVIDIA NVENC", "amf": "AMD AMF (VCN)", "qsv": "Intel Quick Sync"}
# "Balanced" settings for each family, chosen so no encoder is handicapped by a speed preset.
PRESETS = {"nvenc": ["-preset", "p5", "-tune", "hq"], "amf": ["-quality", "balanced"], "qsv": ["-preset", "medium"],
           "libx264": ["-preset", "medium"], "libx265": ["-preset", "medium"], "libsvtav1": ["-preset", "8"]}
HWACCEL_OUT = {"cuda": "cuda", "d3d11va": "d3d11", "qsv": "qsv", "vulkan": "vulkan"}
HW_FALLBACK = re.compile(r"Failed setup for format|hwaccel initiali[sz]ation returned error|"
                         r"Could not create hwaccel|Device creation failed", re.I)
DECODE_ORDER = ["cuda", "d3d11va", "vulkan", "qsv"]           # "auto": first that really decodes
SOFTWARE_ENCODER = {"h264": "libx264", "hevc": "libx265", "av1": "libsvtav1"}


def _cmd(exe) -> list[str]:
    return list(exe) if isinstance(exe, (list, tuple)) else [str(exe)]


def _family(encoder: str) -> str:
    for k in ("nvenc", "amf", "qsv"):
        if encoder.endswith(k):
            return k
    return encoder


def is_hardware(encoder: str) -> bool:
    return _family(encoder) in VENDOR


def _run(cmd: list[str], timeout: float) -> tuple[int, str, float]:
    t0 = time.perf_counter()
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, encoding="utf-8", errors="replace")
        return p.returncode, (p.stdout or "") + (p.stderr or ""), time.perf_counter() - t0
    except subprocess.TimeoutExpired:
        return -9, f"timed out after {timeout:.0f} s", time.perf_counter() - t0
    except OSError as e:
        return -1, str(e), time.perf_counter() - t0


# ============================================================== FFmpeg
def ffmpeg_capabilities(ffmpeg) -> dict:
    code, out, _ = _run(_cmd(ffmpeg) + ["-hide_banner", "-encoders"], 30)
    enc = set(re.findall(r"^\s*V[\w.]{5}\s+(\S+)", out, re.M)) if code == 0 else set()
    code2, out2, _ = _run(_cmd(ffmpeg) + ["-hide_banner", "-hwaccels"], 30)
    hw = [x.strip() for x in out2.split("Hardware acceleration methods:")[-1].split() if x.strip()] if code2 == 0 else []
    ver = re.search(r"ffmpeg version (\S+)", _run(_cmd(ffmpeg) + ["-version"], 30)[1])
    return {"encoders": sorted(enc), "hwaccels": hw, "version": ver.group(1) if ver else None}


_FRAME = re.compile(r"frame=\s*(\d+)")
_BENCH = re.compile(r"bench: utime=([\d.]+)s stime=([\d.]+)s rtime=([\d.]+)s")
_SSIM = re.compile(r"SSIM .*All:([\d.]+)")
_RATE = re.compile(r"Stream #0:\d+.*?Video:.*?([\d.]+) fps")


_ERRWORDS = re.compile(r"error|failed|cannot|could not|not (?:supported|found|available)|no (?:capable|device)|"
                       r"invalid|unsupported|must be", re.I)
_PREFIX = re.compile(r"^\[[^\]]*@ 0x[0-9a-f]+\]\s*")


def ffmpeg_error(log: str, code: int) -> str:
    """The lines that say why FFmpeg failed, without the progress noise."""
    lines = [_PREFIX.sub("", ln.strip()) for ln in log.splitlines()]
    hits = [ln for ln in lines if ln and not ln.startswith(("frame=", "bench:")) and _ERRWORDS.search(ln)]
    seen: list[str] = []
    for ln in hits:
        if ln not in seen:
            seen.append(ln)
    return " | ".join(seen[:2])[:300] or f"exit {code}"


def parse_ffmpeg(out: str) -> dict:
    frames = [int(x) for x in _FRAME.findall(out)]
    b = _BENCH.findall(out)
    s = _SSIM.findall(out)
    return {"frames": frames[-1] if frames else None,
            "rtime": float(b[-1][2]) if b else None,
            "cpu_s": round(float(b[-1][0]) + float(b[-1][1]), 2) if b else None,
            "ssim": float(s[-1]) if s else None}


@dataclass
class VideoResult:
    task: str                     # encode | decode
    codec: str
    backend: str                  # encoder name, or hwaccel for decode
    ok: bool
    fps: float | None = None
    ssim: float | None = None
    mbps: float | None = None
    cpu_s: float | None = None    # CPU time FFmpeg used: how much a "hardware" path still costs the CPU
    seconds: float | None = None
    error: str | None = None

    @property
    def hardware(self) -> bool:
        return is_hardware(self.backend) if self.task == "encode" else self.backend != "software"


def make_source(ffmpeg, path: Path, frames: int = 300, size: str = "1920x1080", rate: int = 60) -> Path:
    """Uncompressed synthetic frames (NUT container): reading them costs no decode, so the
    encoder is what is measured. Synthetic content compresses unlike real footage - use
    --input with your own clip for quality numbers that mean something."""
    if path.exists():
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    code, out, _ = _run(_cmd(ffmpeg) + ["-hide_banner", "-y", "-f", "lavfi", "-i",
                                        f"testsrc2=size={size}:rate={rate}", "-frames:v", str(frames),
                                        "-pix_fmt", "yuv420p", "-c:v", "rawvideo", "-f", "nut", str(path)], 600)
    if code != 0:
        raise RuntimeError(f"could not make the test source: {out.strip()[-300:]}")
    return path


def encode(ffmpeg, src: Path, encoder: str, outdir: Path, mbps: float = 8.0, measure_quality: bool = True,
           timeout: float = 1800) -> tuple[VideoResult, Path | None]:
    codec = next(c for c, es in ENCODERS.items() if encoder in es) if any(encoder in es for es in
                                                                          ENCODERS.values()) else "?"
    out = outdir / f"enc-{encoder}.mkv"
    br = f"{mbps:g}M"
    # Same capped-VBR rule for every encoder (SVT-AV1 refuses a cap equal to the target).
    cmd = _cmd(ffmpeg) + ["-hide_banner", "-y", "-benchmark", "-i", str(src), "-an", "-c:v", encoder,
                          *PRESETS.get(_family(encoder), []), "-b:v", br, "-maxrate", f"{1.5 * mbps:g}M",
                          "-bufsize", f"{2 * mbps:g}M", str(out)]
    code, log, wall = _run(cmd, timeout)
    if code != 0 or not out.exists() or out.stat().st_size == 0:
        return VideoResult("encode", codec, encoder, False, seconds=round(wall, 2),
                           error=ffmpeg_error(log, code)), None
    p = parse_ffmpeg(log)
    t = p["rtime"] or wall
    res = VideoResult("encode", codec, encoder, True, fps=round(p["frames"] / t, 1) if p["frames"] else None,
                      cpu_s=p["cpu_s"], seconds=round(t, 2))
    if p["frames"]:
        rate = _RATE.search(log)                      # input stream frame rate; synthetic source is 60
        dur = p["frames"] / (float(rate.group(1)) if rate else 60.0)
        res.mbps = round(out.stat().st_size * 8 / 1e6 / dur, 2)
    if measure_quality:
        code, qlog, _ = _run(_cmd(ffmpeg) + ["-hide_banner", "-i", str(out), "-i", str(src), "-lavfi",
                                             "[0:v][1:v]ssim", "-f", "null", "-"], timeout)
        q = parse_ffmpeg(qlog)["ssim"] if code == 0 else None
        res.ssim = round(q, 4) if q is not None else None
    return res, out


def decode(ffmpeg, clip: Path, codec: str, hwaccel: str | None, timeout: float = 900) -> VideoResult:
    pre = []
    if hwaccel:
        pre = ["-hwaccel", hwaccel] + (["-hwaccel_output_format", HWACCEL_OUT[hwaccel]] if hwaccel in HWACCEL_OUT else [])
    code, log, wall = _run(_cmd(ffmpeg) + ["-hide_banner", "-benchmark", *pre, "-i", str(clip), "-f", "null", "-"],
                           timeout)
    name = hwaccel or "software"
    if code != 0:
        return VideoResult("decode", codec, name, False, seconds=round(wall, 2), error=ffmpeg_error(log, code))
    if hwaccel and HW_FALLBACK.search(log):
        # FFmpeg prints this and carries on in software: the number would be the CPU's, not the GPU's.
        return VideoResult("decode", codec, name, False, seconds=round(wall, 2),
                           error="hardware decoder did not start; FFmpeg fell back to software decoding")
    p = parse_ffmpeg(log)
    t = p["rtime"] or wall
    return VideoResult("decode", codec, name, True, fps=round(p["frames"] / t, 1) if p["frames"] else None,
                       cpu_s=p["cpu_s"], seconds=round(t, 2))


def video_sweep(ffmpeg, workdir: Path, codecs=("h264", "hevc", "av1"), source: Path | None = None, mbps: float = 8.0,
                frames: int = 300, quality: bool = True, log=print) -> dict:
    caps = ffmpeg_capabilities(ffmpeg)
    workdir.mkdir(parents=True, exist_ok=True)
    synthetic = source is None
    src = make_source(ffmpeg, workdir / "source.nut", frames) if synthetic else Path(source)
    results: list[VideoResult] = []
    clips: dict[str, Path] = {}
    for codec in codecs:
        for enc in ENCODERS[codec]:
            if enc not in caps["encoders"]:
                continue
            r, out = encode(ffmpeg, src, enc, workdir, mbps, quality)
            results.append(r)
            log(f"[video] encode {enc:<11} " + (f"{r.fps} fps, SSIM {r.ssim}, {r.mbps} Mb/s" if r.ok else
                                                 f"FAILED: {r.error}"))
            if r.ok and out and codec not in clips:
                clips[codec] = out
    for codec, clip in clips.items():
        for hw in [None] + [h for h in caps["hwaccels"] if h in ("cuda", "d3d11va", "qsv", "vulkan")]:
            r = decode(ffmpeg, clip, codec, hw)
            results.append(r)
            log(f"[video] decode {codec:<5} {r.backend:<9} " + (f"{r.fps} fps" if r.ok else f"FAILED: {r.error[:80]}"))
    return {"capabilities": caps, "synthetic_source": synthetic, "source": str(src), "mbps": mbps,
            "results": [asdict(r) | {"hardware": r.hardware} for r in results], "best": best_video(results)}


def best_video(results: list[VideoResult]) -> dict:
    """Per codec: the fastest encoder, the fastest hardware encoder, and the fastest decoder."""
    best: dict = {}
    for codec in {r.codec for r in results}:
        enc = [r for r in results if r.task == "encode" and r.codec == codec and r.ok and r.fps]
        dec = [r for r in results if r.task == "decode" and r.codec == codec and r.ok and r.fps]
        d: dict = {}
        if enc:
            f = max(enc, key=lambda r: r.fps)
            d["fastest_encoder"] = {"encoder": f.backend, "fps": f.fps, "ssim": f.ssim}
            hw = [r for r in enc if r.hardware]
            if hw:
                h = max(hw, key=lambda r: r.fps)
                d["fastest_hardware_encoder"] = {"encoder": h.backend, "fps": h.fps, "ssim": h.ssim}
            q = [r for r in enc if r.ssim is not None]
            if q:
                b = max(q, key=lambda r: r.ssim)
                d["best_quality_encoder"] = {"encoder": b.backend, "fps": b.fps, "ssim": b.ssim}
        if dec:
            f = max(dec, key=lambda r: r.fps)
            d["fastest_decoder"] = {"hwaccel": f.backend, "fps": f.fps, "cpu_s": f.cpu_s}
        best[codec] = d
    return best


def video_markdown(sweep: dict, machine: str) -> str:
    lines = [f"# Video backends on {machine}", "",
             f"FFmpeg {sweep['capabilities'].get('version')}; {sweep['mbps']:g} Mb/s target for every encoder; "
             + ("synthetic 1080p60 frames (speed is meaningful; SSIM is only comparable within this run)"
                if sweep["synthetic_source"] else f"source: {sweep['source']}") + ".", "",
             "| Task | Codec | Backend | fps | SSIM | Mb/s | CPU s | Result |", "|---|---|---|---|---|---|---|---|"]
    for r in sweep["results"]:
        lines.append(f"| {r['task']} | {r['codec']} | {r['backend']}{' (hw)' if r['hardware'] else ''} | "
                     f"{r['fps'] or '-'} | {r['ssim'] or '-'} | {r['mbps'] or '-'} | {r['cpu_s'] or '-'} | "
                     f"{'ok' if r['ok'] else 'FAILED: ' + (r['error'] or '').replace('|', '/')[:90]} |")
    lines += ["", "Higher SSIM = closer to the source at the same bitrate (1.0 = identical). A hardware path that "
                  "fails here is missing on this GPU or driver, not slow."]
    return "\n".join(lines)


# ============================================================== Blender
BLENDER_DEVICES = ("OPTIX", "CUDA", "HIP", "ONEAPI", "OPTIX+CPU", "CUDA+CPU", "HIP+CPU", "CPU")
_PROBE = ("import bpy\n"
          "def _apex_dev(*a):\n"
          "    s = bpy.context.scene; p = bpy.context.preferences.addons['cycles'].preferences\n"
          "    print('APEX_DEVICE', p.compute_device_type, s.cycles.device, "
          "'|'.join(d.type + ':' + d.name for d in p.devices if d.use), flush=True)\n"
          "bpy.app.handlers.render_complete.append(_apex_dev)\n")
_BTIME = re.compile(r"^\s*Time: (?:(\d+):)?(\d+):([\d.]+)", re.M)
_BDEV = re.compile(r"APEX_DEVICE (\S+) (\S+) (.*)")


def parse_blender(out: str) -> dict:
    t = _BTIME.findall(out)
    secs = None
    if t:
        h, m, s = t[-1]
        secs = int(h or 0) * 3600 + int(m) * 60 + float(s)
    d = _BDEV.findall(out)
    dev = {"compute_device_type": d[-1][0], "scene_device": d[-1][1],
           "devices_used": [x for x in d[-1][2].strip().split("|") if x]} if d else None
    return {"render_seconds": secs, "device": dev}


def device_check(requested: str, seen: dict | None) -> str | None:
    """None if Blender rendered on what was asked, else why the run does not count."""
    if seen is None:
        return "Blender did not report its device (probe did not run)"
    gpu = requested.split("+")[0]
    used_types = {u.split(":", 1)[0] for u in seen["devices_used"]}
    if gpu == "CPU":
        return None if seen["scene_device"] == "CPU" or not used_types - {"CPU"} else "GPU devices were used"
    if seen["scene_device"] != "GPU" or seen["compute_device_type"] != gpu or gpu not in used_types:
        return f"asked for {requested}, Blender used {seen['compute_device_type']}/{seen['scene_device']} " \
               f"({', '.join(seen['devices_used']) or 'no devices'}): not available, fell back"
    if requested.endswith("+CPU") and "CPU" not in used_types:
        return "the CPU was not added to the GPU render"
    return None


@dataclass
class BlenderResult:
    device: str
    ok: bool
    render_seconds: float | None = None
    wall_seconds: float | None = None
    seen: dict | None = None
    error: str | None = None


def blender_render(blender, scene: Path, device: str, outdir: Path, frame: int = 1, samples: int | None = None,
                   timeout: float = 3600) -> BlenderResult:
    expr = _PROBE + (f"bpy.context.scene.cycles.samples = {int(samples)}\n" if samples else "")
    cmd = _cmd(blender) + ["-b", str(scene), "-E", "CYCLES", "--python-expr", expr,
                           "-o", str(outdir / f"apex-{device.replace('+', '-')}-####"), "-F", "PNG",
                           "-f", str(frame), "--", "--cycles-device", device]
    code, out, wall = _run(cmd, timeout)
    p = parse_blender(out)
    if code != 0 or p["render_seconds"] is None:
        return BlenderResult(device, False, wall_seconds=round(wall, 2), seen=p["device"],
                             error=(out.strip().splitlines() or [f"exit {code}"])[-1][-300:])
    why = device_check(device, p["device"])
    return BlenderResult(device, why is None, p["render_seconds"], round(wall, 2), p["device"], why)


def blender_sweep(blender, scene: Path, workdir: Path, devices=BLENDER_DEVICES, reps: int = 2, frame: int = 1,
                  samples: int | None = None, log=print) -> dict:
    workdir.mkdir(parents=True, exist_ok=True)
    runs: list[BlenderResult] = []
    dead: set[str] = set()
    for rep in range(reps):
        for dev in devices:
            if dev in dead:
                continue
            r = blender_render(blender, scene, dev, workdir, frame, samples)
            runs.append(r)
            if not r.ok and rep == 0:
                dead.add(dev)               # unavailable device: do not retry it
            log(f"[blender] {dev:<10} rep {rep + 1}: " + (f"{r.render_seconds:.2f} s" if r.ok else
                                                           f"not counted: {r.error}"))
    per: dict = {}
    for dev in devices:
        ok = [r.render_seconds for r in runs if r.device == dev and r.ok]
        if ok:
            per[dev] = {"mean_s": round(sum(ok) / len(ok), 2), "n": len(ok), "min_s": min(ok), "max_s": max(ok)}
    best = min(per, key=lambda d: per[d]["mean_s"]) if per else None
    return {"scene": str(scene), "frame": frame, "samples": samples, "reps": reps,
            "runs": [asdict(r) for r in runs], "per_device": per, "best": best}


def blender_markdown(sw: dict, machine: str) -> str:
    lines = [f"# Blender devices on {machine}", "", f"Scene {Path(sw['scene']).name}, frame {sw['frame']}"
             + (f", {sw['samples']} samples" if sw["samples"] else "") + f", {sw['reps']} runs each.", "",
             "| Device | Mean render s | Runs | vs best |", "|---|---|---|---|"]
    per, best = sw["per_device"], sw["best"]
    for dev, v in sorted(per.items(), key=lambda kv: kv[1]["mean_s"]):
        rel = "best" if dev == best else f"{v['mean_s'] / per[best]['mean_s']:.2f}x slower"
        lines.append(f"| {dev} | {v['mean_s']} | {v['n']} | {rel} |")
    failed = sorted({r["device"] for r in sw["runs"] if not r["ok"]} - set(per))
    if failed:
        lines += ["", "Not available or not counted: " + "; ".join(
            f"{d} ({next(r['error'] for r in sw['runs'] if r['device'] == d)})" for d in failed)]
    return "\n".join(lines)


# ============================================================== evidence + launch profiles
def record(state_dir: Path, app: str, key: str, data: dict, machine: str) -> None:
    p = Path(state_dir) / BACKEND_EVIDENCE
    ev = json.loads(p.read_text()) if p.exists() else {}
    ev.setdefault(app, {})[key] = {**data, "machine": machine, "t": dt.datetime.now().isoformat(timespec="seconds")}
    p.write_text(json.dumps(ev, indent=2))


def load(state_dir: Path) -> dict:
    p = Path(state_dir) / BACKEND_EVIDENCE
    return json.loads(p.read_text()) if p.exists() else {}


def launch_profiles(state_dir: Path) -> list[dict]:
    """Copyable command lines built from measured winners (nothing measured -> nothing listed)."""
    ev, out = load(state_dir), []
    for scene, b in ev.get("blender", {}).items():
        if b.get("best"):
            out.append({"app": "Blender", "for": Path(scene).name, "measured": b["per_device"][b["best"]],
                        "command": f'blender -b "{scene}" -E CYCLES -f 1 -- --cycles-device {b["best"]}'})
    for codec, b in ev.get("video", {}).items():
        pick = b.get("fastest_hardware_encoder") or b.get("fastest_encoder")
        if pick:
            fam = _family(pick["encoder"])
            out.append({"app": "FFmpeg", "for": f"{codec} encode", "measured": pick,
                        "command": f"ffmpeg -i IN -c:v {pick['encoder']} {' '.join(PRESETS.get(fam, []))} "
                                   "-b:v 8M OUT.mkv"})
        if b.get("fastest_decoder"):
            out.append({"app": "FFmpeg", "for": f"{codec} decode", "measured": b["fastest_decoder"],
                        "command": f"ffmpeg -hwaccel {b['fastest_decoder']['hwaccel']} -i IN ..."
                        if b["fastest_decoder"]["hwaccel"] != "software" else "ffmpeg -i IN ... (software was fastest)"})
    ai = Path(state_dir) / "ai_evidence.json"
    if ai.exists():
        for model, e in json.loads(ai.read_text()).items():
            c = e.get("config") if isinstance(e, dict) else None
            if not c:
                continue
            cmd = (f'llama-server -m "{e.get("model_path") or model}" -ngl {c["ngl"]} -c {e.get("ctx") or 8192} '
                   f'-fa {"on" if c.get("flash_attn") else "off"}')
            if c.get("cache_k", "f16") != "f16":
                cmd += f' -ctk {c["cache_k"]}'
            if c.get("cache_v", "f16") != "f16":
                cmd += f' -ctv {c["cache_v"]}'
            if c.get("n_cpu_moe"):
                cmd += f' --n-cpu-moe {c["n_cpu_moe"]}'
            out.append({"app": "llama.cpp", "for": model, "measured": {"tg": e.get("tg"), "pp": e.get("pp")},
                        "command": cmd})
    return out



# ============================================================== lab workloads
from .workloads import Workload  # noqa: E402  (workloads imports nothing from here)


class VideoEncodeWorkload(Workload):
    """``{"type": "video_encode", "ffmpeg": ..., "codec": "h264", "encoder": "auto"}`` - fps (higher is better).

    ``encoder: "auto"`` means the first *working* hardware encoder (NVENC, then AMF, then
    QSV) or the CPU encoder if none works, so the same suite line compares each machine's
    best hardware path; the encoder that ran is in the details."""
    unit, higher_is_better = "fps", True

    def __init__(self, ffmpeg, codec="h264", encoder="auto", mbps=8.0, frames=300, source=None, quality=True):
        self.ffmpeg, self.codec, self.encoder, self.mbps = ffmpeg, codec, encoder, mbps
        self.frames, self.source, self.quality = frames, source, quality
        # "auto" keeps the plain name so each machine's best encoder lines up; a fixed encoder is its own test.
        self.name = f"video_encode_{codec}" + ("" if encoder == "auto" else f"_{encoder}")
        self.metric = "fps"

    def run(self, ctx):
        wd = Path(ctx.workdir) / "video"
        try:
            src = Path(self.source) if self.source else make_source(self.ffmpeg, wd / f"source-{self.frames}.nut",
                                                                     self.frames)
        except RuntimeError as e:
            return self._result(None, valid=False, error=str(e))
        if self.encoder != "auto":
            order = [self.encoder]
        else:
            avail = ffmpeg_capabilities(self.ffmpeg)["encoders"]
            order = [e for e in ENCODERS[self.codec] if e in avail]
        tried = []
        for enc in order:
            r, out = encode(self.ffmpeg, src, enc, wd, self.mbps, self.quality)
            if out:
                out.unlink(missing_ok=True)
            tried.append({"encoder": enc, "ok": r.ok, "error": r.error})
            if r.ok:
                return self._result(r.fps, details={"encoder": enc, "hardware": is_hardware(enc), "ssim": r.ssim,
                                                    "mbps": r.mbps, "cpu_s": r.cpu_s, "tried": tried})
        return self._result(None, valid=False, error=f"no {self.codec} encoder worked", details={"tried": tried})


class BlenderRenderWorkload(Workload):
    """``{"type": "blender_render", "blender": ..., "scene": ..., "device": "auto"}`` - render seconds (lower is
    better). ``device: "auto"`` = the first GPU device Blender really renders on (OPTIX, HIP, CUDA, ONEAPI)."""
    unit, higher_is_better = "s", False

    def __init__(self, blender, scene, device="auto", frame=1, samples=None, name=None):
        self.blender, self.scene, self.device, self.frame, self.samples = blender, scene, device, frame, samples
        self.name = name or f"blender_render_{Path(scene).stem}" + ("" if device == "auto" else f"_{device.lower()}")
        self.metric = "render_seconds"

    def run(self, ctx):
        wd = Path(ctx.workdir) / "blender"
        wd.mkdir(parents=True, exist_ok=True)
        order = ["OPTIX", "HIP", "CUDA", "ONEAPI"] if self.device == "auto" else [self.device]
        tried = []
        for dev in order:
            r = blender_render(self.blender, Path(self.scene), dev, wd, self.frame, self.samples)
            tried.append({"device": dev, "ok": r.ok, "error": r.error})
            if r.ok:
                return self._result(r.render_seconds, details={"device": dev, "seen": r.seen,
                                                               "wall_seconds": r.wall_seconds, "tried": tried})
        return self._result(None, valid=False, error="no requested device rendered", details={"tried": tried})


class VideoDecodeWorkload(Workload):
    """``{"type": "video_decode", "ffmpeg": ..., "codec": "hevc", "hwaccel": "auto"}`` - decoded fps (higher is
    better). Decodes ``clip`` or, without one, a clip of that codec made once from the synthetic source with
    the CPU encoder (so both machines decode the same bitstream). ``hwaccel: "auto"`` = the first hardware
    decoder that really decodes (CUDA/NVDEC, D3D11VA, Vulkan, QSV), else software; a hardware decoder that
    silently falls back to the CPU counts as failed."""
    unit, higher_is_better = "fps", True

    def __init__(self, ffmpeg, codec="h264", hwaccel="auto", clip=None, frames=600, mbps=20.0):
        self.ffmpeg, self.codec, self.hwaccel, self.clip, self.frames, self.mbps = ffmpeg, codec, hwaccel, clip, \
            frames, mbps
        self.name = f"video_decode_{codec}" + ("" if hwaccel == "auto" else f"_{hwaccel or 'software'}")
        self.metric = "fps"

    def _clip(self, wd: Path) -> Path:
        if self.clip:
            return Path(self.clip)
        out = wd / f"decode-{self.codec}-{self.frames}.mkv"
        if out.exists() and out.stat().st_size:
            return out
        src = make_source(self.ffmpeg, wd / f"source-{self.frames}.nut", self.frames)
        r, made = encode(self.ffmpeg, src, SOFTWARE_ENCODER[self.codec], wd, self.mbps, measure_quality=False)
        if not made:
            raise RuntimeError(f"could not make the {self.codec} test clip: {r.error}")
        made.replace(out)
        return out

    def run(self, ctx):
        wd = Path(ctx.workdir) / "video"
        try:
            clip = self._clip(wd)
        except RuntimeError as e:
            return self._result(None, valid=False, error=str(e))
        order = (DECODE_ORDER + [None]) if self.hwaccel == "auto" else \
            [None if self.hwaccel in (None, "", "software") else self.hwaccel]
        tried = []
        for hw in order:
            r = decode(self.ffmpeg, clip, self.codec, hw)
            tried.append({"hwaccel": r.backend, "ok": r.ok, "error": r.error})
            if r.ok and r.fps:
                return self._result(r.fps, details={"hwaccel": r.backend, "hardware": hw is not None,
                                                    "cpu_s": r.cpu_s, "tried": tried})
        return self._result(None, valid=False, error=f"no {self.codec} decoder worked", details={"tried": tried})
