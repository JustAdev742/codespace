"""Workloads the research runner and optimiser can measure.

Built-in (need only the NVIDIA driver): ``fma``, ``bandwidth``, ``stress``.
Vendor-neutral built-ins (run on the RX 6700 XT desktop too): ``opencl_fma``,
``opencl_bandwidth``, ``ram_bandwidth``.
External (you install the tool; the suite runs it and parses its output):
``blender`` (Blender Benchmark CLI), ``llama`` (llama.cpp llama-bench),
``presentmon`` (frame times of a game or Unreal Engine scene; optionally launched
by the suite), ``sevenzip`` (7-Zip's built-in benchmark), ``timed`` (wall time
of any command, e.g. a UE5 cook or shader compile - lower is better), ``unreal``
(a timed UE5 command that also records shader workers, peak memory and the log; see ue5.py),
``video_encode`` / ``video_decode`` / ``blender_render`` (best hardware backend on each machine; see backends.py),
``command`` (any benchmark that prints a number, e.g. 3DMark Professional CLI),
``prompt`` (a benchmark you run by hand; the suite records telemetry and asks
for the score).
"""

from __future__ import annotations

import csv
import json
import re
import statistics
import subprocess
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path


@dataclass
class WorkloadResult:
    workload: str
    metric: str
    unit: str
    value: float | None
    higher_is_better: bool = True
    valid: bool = True
    errors: int = 0
    error: str | None = None
    details: dict = field(default_factory=dict)

    def as_dict(self) -> dict:
        return asdict(self)


@dataclass
class RunContext:
    bench: object | None          # CudaBench or SimBench
    workdir: Path


class Workload:
    name = "workload"
    metric = "value"
    unit = ""
    higher_is_better = True

    def run(self, ctx: RunContext) -> WorkloadResult:  # pragma: no cover - interface
        raise NotImplementedError

    def _result(self, value, **kw) -> WorkloadResult:
        return WorkloadResult(self.name, self.metric, self.unit, value, self.higher_is_better, **kw)

    def describe(self) -> dict:
        return {"name": self.name, "metric": self.metric, "unit": self.unit}


# --------------------------------------------------------------- built-in
class FmaWorkload(Workload):
    name, metric, unit = "fma", "fp32_tflops", "TFLOPS"

    def __init__(self, seconds: float = 20.0):
        self.seconds = seconds

    def run(self, ctx):
        r = ctx.bench.fma(seconds=self.seconds)
        return self._result(round(r.tflops, 4), valid=r.errors == 0, errors=r.errors,
                            error=r.first_error, details=r.as_dict())


class BandwidthWorkload(Workload):
    name, metric, unit = "bandwidth", "read_gbps", "GB/s"

    def __init__(self, seconds: float = 12.0, buffer_mib: int = 512):
        self.seconds, self.buffer_mib = seconds, buffer_mib

    def run(self, ctx):
        r = ctx.bench.bandwidth(buffer_mib=self.buffer_mib, seconds=self.seconds)
        return self._result(round(r.read_gbps, 2), valid=r.errors == 0, errors=r.errors,
                            error=f"{r.errors} corrupted words" if r.errors else None,
                            details=r.as_dict())


class StressWorkload(Workload):
    name, metric, unit = "stress", "verified_loops_per_min", "loops/min"

    def __init__(self, seconds: float = 120.0):
        self.seconds = seconds

    def run(self, ctx):
        r = ctx.bench.stress(self.seconds)
        errs = r["fma_errors"] + r["mem_errors"]
        rate = r["loops"] / max(r["elapsed_s"], 1e-9) * 60
        return self._result(round(rate, 2), valid=errs == 0, errors=errs,
                            error=(f"fma errors {r['fma_errors']}, memory errors {r['mem_errors']}"
                                   if errs else None), details=r)


class OpenClFmaWorkload(Workload):
    """FP32 FMA through OpenCL: the same self-verifying kernel on NVIDIA and AMD."""
    name, metric, unit = "opencl_fma", "fp32_tflops", "TFLOPS"

    def __init__(self, seconds: float = 10.0, device: str | None = None):
        self.seconds, self.device = seconds, device

    def run(self, ctx):
        from .opencl import ClBench
        with ClBench(prefer=self.device) as b:
            r = b.fma(seconds=self.seconds)
        return self._result(round(r.tflops, 4), valid=r.errors == 0, errors=r.errors,
                            error=f"{r.errors} wrong results" if r.errors else None,
                            details={"device": r.device, "threads": r.threads, "launches": r.launches})


class OpenClBandwidthWorkload(Workload):
    name, metric, unit = "opencl_bandwidth", "read_gbps", "GB/s"

    def __init__(self, seconds: float = 6.0, buffer_mib: int = 512, device: str | None = None):
        self.seconds, self.buffer_mib, self.device = seconds, buffer_mib, device

    def run(self, ctx):
        from .opencl import ClBench
        with ClBench(prefer=self.device) as b:
            r = b.bandwidth(buffer_mib=self.buffer_mib, seconds=self.seconds)
        return self._result(round(r.read_gbps, 2), valid=r.errors == 0, errors=r.errors,
                            error=f"{r.errors} corrupted words" if r.errors else None,
                            details={"device": r.device, "write_gbps": round(r.write_gbps, 2),
                                     "copy_gbps": round(r.copy_gbps, 2), "buffer_mib": r.buffer_mib})


class RamBandwidthWorkload(Workload):
    """System RAM copy bandwidth (multithreaded memmove). Detects single-channel RAM."""
    name, metric, unit = "ram_bandwidth", "copy_gbps", "GB/s"

    def __init__(self, seconds: float = 2.0, buffer_mib: int = 1024):
        self.seconds, self.buffer_mib = seconds, buffer_mib

    def run(self, ctx):
        from . import membench
        r = membench.run(buffer_mib=self.buffer_mib, seconds=self.seconds)
        return self._result(round(r.copy_gbps, 2), details={"threads": r.threads, "per_threads": r.per_threads})


# --------------------------------------------------------------- external
def _run(cmd: list[str], timeout: float, cwd: Path | None = None) -> tuple[int, str, str]:
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, cwd=cwd,
                       encoding="utf-8", errors="replace")
    return p.returncode, p.stdout, p.stderr


class BlenderWorkload(Workload):
    """Blender Benchmark (Open Data) launcher CLI. Score = sum of samples/minute,
    the same figure opendata.blender.org reports."""
    name, metric, unit = "blender", "samples_per_minute", "samples/min"

    def __init__(self, cli: str, blender_version: str, device_type: str = "OPTIX",
                 scenes: tuple[str, ...] = ("monster", "junkshop", "classroom"),
                 timeout: float = 3600):
        self.cli, self.version, self.device_type = cli, blender_version, device_type
        self.scenes, self.timeout = list(scenes), timeout

    def command(self) -> list[str]:
        return [self.cli, "benchmark", "--blender-version", self.version,
                "--device-type", self.device_type, "--json", *self.scenes]

    def run(self, ctx):
        code, out, err = _run(self.command(), self.timeout)
        if code != 0:
            return self._result(None, valid=False, error=f"exit {code}: {err.strip()[:400]}")
        return self.parse(out)

    def parse(self, out: str) -> WorkloadResult:
        start = out.find("[")
        data = json.loads(out[start:]) if start >= 0 else []
        per = {}
        for entry in data:
            label = (entry.get("scene") or {}).get("label", "?")
            spm = (entry.get("stats") or {}).get("samples_per_minute")
            if spm is not None:
                per[label] = float(spm)
        if not per:
            return self._result(None, valid=False, error="no samples_per_minute in output")
        return self._result(round(sum(per.values()), 2), details={"per_scene": per})


class LlamaBenchWorkload(Workload):
    """llama.cpp ``llama-bench``. ``tg`` = token generation (memory-bound),
    ``pp`` = prompt processing (compute-bound)."""
    unit = "tokens/s"

    def __init__(self, exe: str, model: str, mode: str = "tg", n_prompt: int = 512,
                 n_gen: int = 128, gpu_layers: int = 99, reps: int = 3, timeout: float = 1800):
        if mode not in ("tg", "pp"):
            raise ValueError("mode must be 'tg' or 'pp'")
        self.exe, self.model, self.mode = exe, model, mode
        self.n_prompt, self.n_gen, self.ngl, self.reps, self.timeout = n_prompt, n_gen, gpu_layers, reps, timeout
        self.name = f"llama_{mode}"
        self.metric = f"llama_{mode}_tokens_per_s"

    def command(self) -> list[str]:
        return [self.exe, "-m", self.model, "-ngl", str(self.ngl), "-p", str(self.n_prompt),
                "-n", str(self.n_gen), "-r", str(self.reps), "-o", "json"]

    def run(self, ctx):
        code, out, err = _run(self.command(), self.timeout)
        if code != 0:
            return self._result(None, valid=False, error=f"exit {code}: {err.strip()[:400]}")
        return self.parse(out)

    def parse(self, out: str) -> WorkloadResult:
        start = out.find("[")
        rows = json.loads(out[start:]) if start >= 0 else []
        pp = [r for r in rows if r.get("n_prompt", 0) > 0 and r.get("n_gen", 0) == 0]
        tg = [r for r in rows if r.get("n_gen", 0) > 0 and r.get("n_prompt", 0) == 0]
        pick = tg if self.mode == "tg" else pp
        if not pick:
            return self._result(None, valid=False, error=f"no {self.mode} rows in llama-bench output")
        details = {"pp_tokens_per_s": pp[0].get("avg_ts") if pp else None,
                   "tg_tokens_per_s": tg[0].get("avg_ts") if tg else None,
                   "model": pick[0].get("model_type"), "stddev": pick[0].get("stddev_ts")}
        return self._result(round(float(pick[0]["avg_ts"]), 2), details=details)


FG_FACTORS = {"off": 1, "2x": 2, "3x": 3, "4x": 4}


def _num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f == f and f >= 0 else None          # drop NaN / negatives


def frame_stats(ms: list[float]) -> dict:
    """Frame-time statistics. Two '1% low' definitions are reported because tools
    differ: ``p99_fps`` = 1000 / 99th-percentile frame time (PresentMon/FrameView
    style); ``low1_avg_fps`` = average FPS over the slowest 1% of frames (CapFrameX)."""
    ft = sorted(ms)
    n = len(ft)
    mean = statistics.fmean(ft)
    worst = ft[-max(1, n // 100):]
    med = ft[n // 2]
    return {"frames": n, "avg_fps": round(1000.0 / mean, 2),
            "p99_fps": round(1000.0 / ft[min(n - 1, int(0.99 * n))], 2),
            "low1_avg_fps": round(1000.0 / statistics.fmean(worst), 2),
            "p999_fps": round(1000.0 / ft[min(n - 1, int(0.999 * n))], 2),
            "frametime_median_ms": round(med, 3), "frametime_sd_ms": round(statistics.pstdev(ft), 3),
            "stutters": sum(1 for x in ft if x > 2 * med)}


class PresentMonWorkload(Workload):
    """Frame-time capture of a game / Unreal Engine scene with PresentMon 2.x.

    Separates what the brief asks to keep apart:

    * **presented** - every frame the app (or a frame-generation layer) handed to
      Windows (``MsBetweenPresents``);
    * **displayed** - frames that reached the screen (``MsBetweenDisplayChange``);
      dropped frames do not count;
    * **app-rendered vs generated** - from ``FrameType`` when the capture has it
      (PresentMon ``--track_frame_type``). PresentMon's FrameType enum has values for
      Intel XeSS-FG and AMD FSR-FG/AFMF but **none for DLSS Frame Generation**, so
      for DLSS the native rate is derived from the declared ``frame_generation``
      factor and labelled as derived. The definitive native number is a run with
      frame generation off;
    * **latency** - ``MsPCLatency`` (Reflex markers) or ``MsAllInputToPhotonLatency``
      when present.

    With ``launch`` the suite starts the program itself (e.g. a UE5 packaged build
    with a fly-through, or a game's benchmark mode), waits ``warmup_s``, captures,
    and closes it if ``terminate`` is set.
    """
    name, metric, unit = "presentmon", "displayed_fps", "fps"

    def __init__(self, exe: str, process_name: str, seconds: int = 60, timeout: float = 600,
                 launch: list[str] | None = None, warmup_s: float = 0.0, terminate: bool = True,
                 frame_generation: str = "off", name: str | None = None, metric: str | None = None):
        if frame_generation not in FG_FACTORS:
            raise ValueError(f"frame_generation must be one of {', '.join(FG_FACTORS)}")
        self.exe, self.process, self.seconds, self.timeout = exe, process_name, seconds, timeout
        self.launch, self.warmup_s, self.terminate, self.fg = launch, warmup_s, terminate, frame_generation
        if name:
            self.name = name
        if metric:
            self.metric = metric

    def run(self, ctx):
        proc = None
        if self.launch:
            proc = subprocess.Popen(self.launch, cwd=str(ctx.workdir))
            time.sleep(self.warmup_s)
            if proc.poll() is not None:
                return self._result(None, valid=False, error=f"launched program exited early ({proc.returncode})")
        out = Path(ctx.workdir) / f"presentmon_{int(time.time())}.csv"
        cmd = [self.exe, "--process_name", self.process, "--output_file", str(out),
               "--timed", str(self.seconds), "--terminate_after_timed", "--stop_existing_session",
               "--track_frame_type"]
        try:
            code, _, err = _run(cmd, self.timeout)
            if code != 0 and not out.exists() and "track_frame_type" in err:
                code, _, err = _run(cmd[:-1], self.timeout)          # older PresentMon
        finally:
            if proc is not None and self.terminate and proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    proc.kill()
        if not out.exists():
            return self._result(None, valid=False, error=f"no capture (exit {code}): {err.strip()[:300]}")
        return self.parse(out)

    def parse(self, path: Path) -> WorkloadResult:
        with Path(path).open(newline="", encoding="utf-8", errors="replace") as fh:
            rows = list(csv.DictReader(fh))
        if not rows:
            return self._result(None, valid=False, error="empty capture")
        cols = rows[0].keys()
        pres_col = next((c for c in ("MsBetweenPresents", "FrameTime", "msBetweenPresents") if c in cols), None)
        if not pres_col:
            return self._result(None, valid=False, error="no frame-time column in capture")
        presented = [v for v in (_num(r.get(pres_col)) for r in rows) if v]
        if len(presented) < 30:
            return self._result(None, valid=False, error=f"only {len(presented)} frames captured")
        d: dict = {"presented": frame_stats(presented), "capture": str(path),
                   "frame_generation_declared": self.fg}
        disp = [v for v in (_num(r.get("MsBetweenDisplayChange")) for r in rows) if v]
        if len(disp) >= 30:
            d["displayed"] = frame_stats(disp)
        if "Dropped" in cols:
            d["dropped_frames"] = sum(1 for r in rows if str(r.get("Dropped")).strip() in ("1", "True", "true"))
        if "FrameType" in cols:
            types: dict[str, int] = {}
            for r in rows:
                types[r.get("FrameType") or "?"] = types.get(r.get("FrameType") or "?", 0) + 1
            d["frame_types"] = types
            app = [v for r in rows if (r.get("FrameType") or "Application") == "Application"
                   for v in [_num(r.get(pres_col))] if v]
            gen = sum(n for k, n in types.items() if k not in ("Application", "?", "NotSet", ""))
            if gen and len(app) >= 30:
                # app frames are spaced by the generated ones between them: native rate = app frames / time
                total_s = sum(presented) / 1000.0
                d["native_fps"] = round(len(app) / total_s, 2)
                d["native_source"] = "FrameType (app-rendered frames)"
        if "native_fps" not in d:
            base = d.get("displayed", d["presented"])["avg_fps"]
            factor = FG_FACTORS[self.fg]
            d["native_fps"] = round(base / factor, 2)
            d["native_source"] = ("no frame generation declared: native = displayed" if factor == 1 else
                                  f"derived: displayed / {factor} (DLSS FG frames are not marked by PresentMon)")
        for col in ("MsPCLatency", "MsAllInputToPhotonLatency", "MsClickToPhotonLatency", "MsUntilDisplayed"):
            if col in cols:
                lat = [v for v in (_num(r.get(col)) for r in rows) if v]
                if lat:
                    lat.sort()
                    d.setdefault("latency_ms", {})[col] = {"avg": round(statistics.fmean(lat), 2),
                                                           "p99": round(lat[int(0.99 * (len(lat) - 1))], 2)}
        main = d.get("displayed", d["presented"])
        d["one_percent_low_fps"] = main["p99_fps"]           # kept for older reports
        value = {"displayed_fps": main["avg_fps"], "avg_fps": d["presented"]["avg_fps"],
                 "native_fps": d["native_fps"], "low1_fps": main["low1_avg_fps"]}.get(self.metric, main["avg_fps"])
        return self._result(value, details=d)


class SevenZipWorkload(Workload):
    """7-Zip's built-in benchmark (``7z b``): total rating in MIPS (CPU + memory)."""
    name, metric, unit = "sevenzip", "total_rating_mips", "MIPS"

    def __init__(self, exe: str = "7z", threads: int | None = None, timeout: float = 900):
        self.exe, self.threads, self.timeout = exe, threads, timeout

    def run(self, ctx):
        cmd = [self.exe, "b"] + ([f"-mmt{self.threads}"] if self.threads else [])
        code, out, err = _run(cmd, self.timeout)
        return self.parse(out) if code == 0 else self._result(None, valid=False, error=f"exit {code}: {err[:300]}")

    def parse(self, out: str) -> WorkloadResult:
        m = re.search(r"^Tot:\s+\d+\s+\d+\s+(\d+)", out, re.M)
        if not m:
            return self._result(None, valid=False, error="no 'Tot:' line in 7-Zip output")
        return self._result(float(m.group(1)))


class TimedCommandWorkload(Workload):
    """Wall-clock time of a command (lower is better): a UE5 cook, a shader-compile
    pass, a Blender CPU render, a code build. Fails if the exit code is not 0."""
    unit = "s"
    higher_is_better = False

    def __init__(self, name: str, command: list[str], timeout: float = 7200, cwd: str | None = None):
        self.name, self.metric = name, f"{name}_seconds"
        self.command, self.timeout, self.cwd = command, timeout, cwd

    def run(self, ctx):
        t0 = time.perf_counter()
        code, out, err = _run(self.command, self.timeout, cwd=Path(self.cwd) if self.cwd else Path(ctx.workdir))
        el = time.perf_counter() - t0
        if code != 0:
            return self._result(None, valid=False, error=f"exit {code}: {(err or out).strip()[-300:]}")
        return self._result(round(el, 2), details={"exit_code": code})


class CommandWorkload(Workload):
    """Any command whose output contains the score, captured by ``regex`` group 1."""

    def __init__(self, name: str, command: list[str], regex: str, unit: str = "",
                 higher_is_better: bool = True, timeout: float = 3600):
        self.name, self.metric, self.unit = name, name, unit
        self.command, self.regex, self.higher_is_better, self.timeout = command, re.compile(regex), \
            higher_is_better, timeout

    def run(self, ctx):
        code, out, err = _run(self.command, self.timeout, cwd=Path(ctx.workdir))
        m = self.regex.search(out + "\n" + err)
        if not m:
            return self._result(None, valid=False, error=f"pattern not found (exit {code})")
        return self._result(float(m.group(1)), details={"exit_code": code})


class PromptWorkload(Workload):
    """A benchmark you run by hand (e.g. 3DMark from Steam, which has no CLI).
    The runner applies the profile and records telemetry while you run it,
    then asks for the score."""

    def __init__(self, benchmark: str, unit: str = "points", instructions: str = "",
                 higher_is_better: bool = True, ask=input):
        self.name = self.metric = benchmark
        self.unit, self.instructions, self.higher_is_better, self.ask = unit, instructions, \
            higher_is_better, ask

    def run(self, ctx):
        msg = self.instructions or f"Run {self.name} now."
        raw = self.ask(f"\n>>> {msg}\n>>> When it finishes, type the score ({self.unit}), "
                       "or 'x' if it crashed/artifacted: ").strip()
        if raw.lower() in ("x", "fail", "crash", ""):
            return self._result(None, valid=False, error="reported failed by user")
        try:
            return self._result(float(raw.replace(",", "")))
        except ValueError:
            return self._result(None, valid=False, error=f"not a number: {raw!r}")


def from_spec(spec) -> Workload:
    """Build a workload from a name or a dict (as used in research JSON files)."""
    if isinstance(spec, str):
        spec = {"type": spec}
    t = spec.get("type")
    if t == "fma":
        return FmaWorkload(spec.get("seconds", 20))
    if t == "bandwidth":
        return BandwidthWorkload(spec.get("seconds", 12), spec.get("buffer_mib", 512))
    if t == "stress":
        return StressWorkload(spec.get("seconds", 120))
    if t == "blender":
        return BlenderWorkload(spec["cli"], spec["blender_version"], spec.get("device_type", "OPTIX"),
                               tuple(spec.get("scenes", ("monster", "junkshop", "classroom"))))
    if t == "llama":
        return LlamaBenchWorkload(spec["exe"], spec["model"], spec.get("mode", "tg"),
                                  spec.get("n_prompt", 512), spec.get("n_gen", 128),
                                  spec.get("gpu_layers", 99), spec.get("reps", 3))
    if t == "presentmon":
        return PresentMonWorkload(spec["exe"], spec["process_name"], spec.get("seconds", 60),
                                  launch=spec.get("launch"), warmup_s=spec.get("warmup_s", 0.0),
                                  terminate=spec.get("terminate", True),
                                  frame_generation=spec.get("frame_generation", "off"),
                                  name=spec.get("name"), metric=spec.get("metric"))
    if t == "opencl_fma":
        return OpenClFmaWorkload(spec.get("seconds", 10), spec.get("device"))
    if t == "opencl_bandwidth":
        return OpenClBandwidthWorkload(spec.get("seconds", 6), spec.get("buffer_mib", 512), spec.get("device"))
    if t == "ram_bandwidth":
        return RamBandwidthWorkload(spec.get("seconds", 2), spec.get("buffer_mib", 1024))
    if t == "sevenzip":
        return SevenZipWorkload(spec.get("exe", "7z"), spec.get("threads"))
    if t == "timed":
        return TimedCommandWorkload(spec["name"], spec["command"], spec.get("timeout", 7200), spec.get("cwd"))
    if t == "video_encode":
        from .backends import VideoEncodeWorkload
        return VideoEncodeWorkload(spec.get("ffmpeg", "ffmpeg"), spec.get("codec", "h264"), spec.get("encoder", "auto"),
                                   spec.get("mbps", 8.0), spec.get("frames", 300), spec.get("source"),
                                   spec.get("quality", True))
    if t == "video_decode":
        from .backends import VideoDecodeWorkload
        return VideoDecodeWorkload(spec.get("ffmpeg", "ffmpeg"), spec.get("codec", "h264"), spec.get("hwaccel", "auto"),
                                   spec.get("clip"), spec.get("frames", 600), spec.get("mbps", 20.0))
    if t == "cpu":
        from .cpubench import CpuWorkload
        return CpuWorkload(spec.get("kernel", "zlib"), spec.get("threads", 0), spec.get("seconds", 10.0),
                           spec.get("sustain_s", 0.0), spec.get("window_s", 5.0))
    if t == "storage":
        from .storage import StorageWorkload
        return StorageWorkload(spec.get("test", "rand_read"), spec.get("path"), spec.get("size_mib", 1024),
                               spec.get("threads", 1), spec.get("seconds", 5.0))
    if t == "blender_render":
        from .backends import BlenderRenderWorkload
        return BlenderRenderWorkload(spec.get("blender", "blender"), spec["scene"], spec.get("device", "auto"),
                                     spec.get("frame", 1), spec.get("samples"), spec.get("name"))
    if t == "unreal":
        from .ue5 import workload_from_spec
        return workload_from_spec(spec)
    if t == "command":
        return CommandWorkload(spec["name"], spec["command"], spec["regex"], spec.get("unit", ""),
                               spec.get("higher_is_better", True))
    if t == "prompt":
        return PromptWorkload(spec["benchmark"], spec.get("unit", "points"),
                              spec.get("instructions", ""), spec.get("higher_is_better", True))
    raise ValueError(f"unknown workload type: {t!r}")
