"""Workloads the research runner and optimiser can measure.

Built-in (need only the NVIDIA driver): ``fma``, ``bandwidth``, ``stress``.
External (you install the tool; the suite runs it and parses its output):
``blender`` (Blender Benchmark CLI), ``llama`` (llama.cpp llama-bench),
``presentmon`` (frame times of a game or Unreal Engine scene you start),
``command`` (any benchmark that prints a number, e.g. 3DMark Professional CLI).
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


class PresentMonWorkload(Workload):
    """Frame-time capture of a running game / Unreal Engine scene with PresentMon 2.x.
    Start the game at a repeatable spot first; this records for ``seconds``."""
    name, metric, unit = "presentmon", "avg_fps", "fps"

    def __init__(self, exe: str, process_name: str, seconds: int = 60, timeout: float = 600):
        self.exe, self.process, self.seconds, self.timeout = exe, process_name, seconds, timeout

    def run(self, ctx):
        out = Path(ctx.workdir) / f"presentmon_{int(time.time())}.csv"
        cmd = [self.exe, "--process_name", self.process, "--output_file", str(out),
               "--timed", str(self.seconds), "--terminate_after_timed", "--stop_existing_session"]
        code, _, err = _run(cmd, self.timeout)
        if not out.exists():
            return self._result(None, valid=False, error=f"no capture (exit {code}): {err.strip()[:300]}")
        return self.parse(out)

    def parse(self, path: Path) -> WorkloadResult:
        with Path(path).open(newline="", encoding="utf-8", errors="replace") as fh:
            rows = list(csv.DictReader(fh))
        col = next((c for c in ("MsBetweenPresents", "FrameTime", "msBetweenPresents")
                    if rows and c in rows[0]), None)
        if not col:
            return self._result(None, valid=False, error="no frame-time column in capture")
        ft = sorted(float(r[col]) for r in rows if r.get(col) not in (None, "", "NA"))
        if len(ft) < 30:
            return self._result(None, valid=False, error=f"only {len(ft)} frames captured")
        avg_fps = 1000.0 / statistics.fmean(ft)
        p99 = ft[min(len(ft) - 1, int(0.99 * len(ft)))]
        return self._result(round(avg_fps, 2), details={"frames": len(ft), "one_percent_low_fps":
                                                        round(1000.0 / p99, 2), "capture": str(path)})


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
        return PresentMonWorkload(spec["exe"], spec["process_name"], spec.get("seconds", 60))
    if t == "command":
        return CommandWorkload(spec["name"], spec["command"], spec["regex"], spec.get("unit", ""),
                               spec.get("higher_is_better", True))
    if t == "prompt":
        return PromptWorkload(spec["benchmark"], spec.get("unit", "points"),
                              spec.get("instructions", ""), spec.get("higher_is_better", True))
    raise ValueError(f"unknown workload type: {t!r}")
