"""Evidence: every result kept, baselines that cannot change, profiles chosen by measurement.

Three stores in the state directory:

* ``ledger.jsonl`` - append-only index of every result APEX produced (lab bundles,
  profile comparisons, optimiser runs, AI sweeps), with the SHA-256 of the result
  file. Failed and unstable results are recorded like any other. Nothing is ever
  removed from it.
* ``baselines/`` - immutable copies of lab bundles marked as the stock baseline.
  A baseline is written once, made read-only and verified by hash on every read.
  A new baseline gets a new name; the old one stays.
* ``profile_evidence.json`` - every profile-vs-stock measurement from
  ``apex profile compare`` / ``apex research``, classified by workload.

The nine **goal profiles** (Maximum Gaming ... Maximum Combined) are not fixed
settings. Each names a workload class and a set of candidate configurations; it
resolves to the candidate that *measured* best on that class, compared against stock
in the same interleaved experiment. With no measurement it falls back to a default
candidate and says so. If stock measured best, it resolves to stock.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import math
import os
import stat
from dataclasses import asdict, dataclass, field
from pathlib import Path

LEDGER = "ledger.jsonl"
EVIDENCE = "profile_evidence.json"
BASELINES = "baselines"

CLASSES = ("gaming", "ue5", "render", "ai", "cpu", "gpu")


@dataclass(frozen=True)
class Goal:
    name: str
    title: str
    classes: tuple[str, ...]          # workload classes whose measurements decide
    candidates: tuple[str, ...]       # resource templates to choose from
    default: str
    objective: str = "performance"    # performance | efficiency


GOALS: dict[str, Goal] = {g.name: g for g in [
    Goal("max_gaming", "Maximum Gaming", ("gaming",), ("gaming", "gaming_cool", "max"), "gaming"),
    Goal("max_ue5", "Maximum Unreal Engine Development", ("ue5",), ("ue5_dev", "max", "cpu_max"), "ue5_dev"),
    Goal("max_render", "Maximum Blender Rendering", ("render",), ("render", "gpu_max", "max"), "render"),
    Goal("max_ai", "Maximum Local AI", ("ai",), ("ai", "gpu_max", "max"), "ai"),
    Goal("max_cpu", "Maximum CPU Performance", ("cpu",), ("cpu_max", "max", "ue5_dev"), "cpu_max"),
    Goal("max_gpu", "Maximum GPU Performance", ("gpu", "render"), ("gpu_max", "gaming_cool", "max"), "gpu_max"),
    Goal("max_efficiency", "Maximum Efficiency", CLASSES, ("efficiency", "everyday", "gaming_cool"),
         "efficiency", "efficiency"),
    Goal("balanced", "Balanced Performance", CLASSES, ("everyday", "stock"), "everyday"),
    Goal("max_combined", "Maximum Combined Performance", CLASSES, ("max", "gaming", "cpu_max"), "max"),
]}


def classify(workload: str, metric: str = "") -> str:
    n = f"{workload} {metric}".lower()
    if n.startswith(("video_encode", "video_decode", "storage_")):
        return "other"                    # fps here is encoder speed, not frame rate; no goal uses these
    if "llama" in n or "ollama" in n or "tokens" in n:
        return "ai"
    if "blender" in n or "render" in n or "samples_per_minute" in n:
        return "render"
    if "ue5" in n or "unreal" in n or "cook" in n or "shader" in n:
        return "ue5"
    if "presentmon" in n or "fps" in n or "game" in n or "timespy" in n or "steel_nomad" in n:
        return "gaming"
    if "sevenzip" in n or "cinebench" in n or "cpu" in n or "compile" in n or "ram_bandwidth" in n:
        return "cpu"
    if "fma" in n or "bandwidth" in n or "stress" in n or "opencl" in n or "cuda" in n:
        return "gpu"
    return "other"


def _now() -> str:
    return dt.datetime.now().astimezone().isoformat(timespec="seconds")


def _sha256(path: Path) -> str | None:
    try:
        h = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        return h.hexdigest()
    except OSError:
        return None


# ------------------------------------------------------------------ ledger
def ledger_append(state_dir: Path, kind: str, path: Path | str | None, summary: dict | None = None) -> dict:
    entry = {"time": _now(), "kind": kind, "path": str(path) if path else None,
             "sha256": _sha256(Path(path)) if path and Path(path).is_file() else None, "summary": summary or {}}
    path = Path(state_dir) / LEDGER
    with open(path, "a", encoding="utf-8") as f:
        f.write(_sep(path) + json.dumps(entry, default=str) + "\n")
        f.flush()
        os.fsync(f.fileno())
    return entry


def _sep(path: Path) -> str:
    """A newline first if the file ends mid-line (torn write after power loss), so the
    new record does not get glued onto the broken one and lost with it."""
    try:
        with open(path, "rb") as f:
            f.seek(-1, os.SEEK_END)
            return "" if f.read(1) == b"\n" else "\n"
    except OSError:
        return ""


def ledger(state_dir: Path) -> list[dict]:
    out = []
    try:
        for line in (Path(state_dir) / LEDGER).read_text(encoding="utf-8").splitlines():
            try:
                out.append(json.loads(line))
            except ValueError:
                continue          # a torn last line after power loss: skip, keep the rest
    except OSError:
        pass
    return out


# ------------------------------------------------------------------ baselines
class BaselineError(RuntimeError):
    pass


def set_baseline(state_dir: Path, bundle_path: Path, name: str | None = None) -> dict:
    bundle_path = Path(bundle_path)
    if bundle_path.is_dir():
        bundle_path = bundle_path / "bundle.json"
    data = json.loads(bundle_path.read_text())
    if "workloads" not in data or "fingerprint" not in data:
        raise BaselineError(f"{bundle_path} is not an APEX lab bundle")
    if data.get("settings", {}).get("profile") not in (None, "stock"):
        raise BaselineError("a baseline must be measured at stock settings")
    name = _safe_name(name or data.get("label") or bundle_path.parent.name)
    d = Path(state_dir) / BASELINES
    d.mkdir(parents=True, exist_ok=True)
    target = d / f"{name}.json"
    if target.exists():
        raise BaselineError(f"baseline '{name}' already exists and is immutable; choose another name")
    raw = bundle_path.read_bytes()
    target.write_bytes(raw)
    os.chmod(target, stat.S_IREAD | stat.S_IRGRP | stat.S_IROTH)
    digest = hashlib.sha256(raw).hexdigest()
    index = _baseline_index(state_dir)
    index[name] = {"sha256": digest, "source": str(bundle_path), "created": _now(), "label": data.get("label"),
                   "machine": (data.get("fingerprint") or {}).get("cpu")}
    (d / "index.json").write_text(json.dumps(index, indent=2))
    ledger_append(state_dir, "baseline", target, {"name": name, "sha256": digest})
    return index[name] | {"name": name, "path": str(target)}


def _baseline_index(state_dir: Path) -> dict:
    try:
        return json.loads((Path(state_dir) / BASELINES / "index.json").read_text())
    except (OSError, ValueError):
        return {}


def baselines(state_dir: Path) -> list[dict]:
    out = []
    for name, meta in sorted(_baseline_index(state_dir).items()):
        p = Path(state_dir) / BASELINES / f"{name}.json"
        out.append(meta | {"name": name, "path": str(p), "intact": _sha256(p) == meta["sha256"]})
    return out


def load_baseline(state_dir: Path, name: str) -> dict:
    meta = _baseline_index(state_dir).get(name)
    if not meta:
        raise BaselineError(f"no baseline named '{name}'")
    p = Path(state_dir) / BASELINES / f"{name}.json"
    if _sha256(p) != meta["sha256"]:
        raise BaselineError(f"baseline '{name}' does not match its recorded hash: it was modified")
    return json.loads(p.read_text())


def _safe_name(s: str) -> str:
    keep = "".join(c if c.isalnum() or c in "-_." else "_" for c in s).strip("._")
    return keep or "baseline"


# ------------------------------------------------------------------ profile evidence
def _load(state_dir: Path) -> dict:
    try:
        return json.loads((Path(state_dir) / EVIDENCE).read_text())
    except (OSError, ValueError):
        return {"measurements": []}


def ingest_experiment(state_dir: Path, report: dict, source: str, machine: str = "") -> int:
    """Add every row of an experiment report (profile x workload) to the evidence store."""
    table = report.get("table") or []
    stock = {r["workload"] + "|" + r["metric"]: r for r in table if r.get("is_stock")}
    data = _load(state_dir)
    added = 0
    for r in table:
        key = r["workload"] + "|" + r["metric"]
        s = stock.get(key)
        sig = None
        if s and not r.get("is_stock") and r.get("mean") is not None and s.get("mean") is not None:
            noise = 2 * math.hypot(r.get("stdev") or 0, s.get("stdev") or 0)
            sig = abs(r["mean"] - s["mean"]) > noise
        data["measurements"].append({
            "time": report.get("finished_at") or _now(), "source": source, "machine": machine,
            "class": classify(r["workload"], r["metric"]), "workload": r["workload"], "metric": r["metric"],
            "unit": r.get("unit"), "higher_is_better": r.get("higher_is_better", True),
            "profile": r["profile"], "label": r.get("label"), "is_stock": bool(r.get("is_stock")),
            "mean": r.get("mean"), "stdev": r.get("stdev"), "runs": r.get("runs"),
            "stable_runs": r.get("stable_runs"), "failed": r.get("failed"),
            "delta_pct": r.get("delta_pct"), "significant": sig,
            "power_w": r.get("power_avg_w"), "cpu_w": r.get("cpu_package_w_avg"),
            "temp_max_c": r.get("temp_max_c"), "limiter": r.get("limiter")})
        added += 1
    (Path(state_dir) / EVIDENCE).write_text(json.dumps(data, indent=2, default=str))
    return added


def measurements(state_dir: Path) -> list[dict]:
    return _load(state_dir)["measurements"]


@dataclass
class Resolution:
    goal: str
    title: str
    candidate: str
    status: str                       # measured | default | stock-best | no-difference
    reason: str
    scores: dict = field(default_factory=dict)
    sources: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return asdict(self)


def _latest_per_workload(ms: list[dict], classes, candidates) -> dict[str, list[dict]]:
    """For each workload in the classes, the rows of the most recent experiment that
    measured it against stock and at least one candidate."""
    by_src: dict[tuple[str, str], list[dict]] = {}
    for m in ms:
        if m["class"] in classes:
            by_src.setdefault((m["workload"] + "|" + m["metric"], m["source"]), []).append(m)
    out: dict[str, list[dict]] = {}
    for (wk, src), rows in sorted(by_src.items(), key=lambda kv: max(r["time"] for r in kv[1])):
        names = {r["profile"] for r in rows}
        if "stock" in names and names & set(candidates):
            out[wk] = rows                # later experiments overwrite earlier ones
    return out


def resolve(goal_name: str, state_dir: Path) -> Resolution:
    g = GOALS[goal_name]
    per = _latest_per_workload(measurements(state_dir), g.classes, g.candidates)
    if not per:
        return Resolution(g.name, g.title, g.default, "default",
                          f"no measurement yet for {'/'.join(g.classes)}; '{g.default}' is the starting hypothesis. "
                          f"Run 'apex profile compare --goal {g.name} --plan <your workload>' to decide it.")
    ratios: dict[str, list[float]] = {c: [] for c in (*g.candidates, "stock")}
    sig: dict[str, bool] = {c: False for c in ratios}
    worse: dict[str, bool] = {c: False for c in ratios}
    sources = set()
    for wk, rows in per.items():
        stock = next((r for r in rows if r["profile"] == "stock" and r["mean"]), None)
        if not stock:
            continue
        ratios["stock"].append(1.0)
        for r in rows:
            c = r["profile"]
            if c not in ratios or c == "stock" or r["mean"] is None or r.get("failed"):
                continue
            sources.add(r["source"])
            hib = r.get("higher_is_better", True)
            perf = r["mean"] / stock["mean"] if hib else stock["mean"] / r["mean"]
            if g.objective == "efficiency":
                if r.get("power_w") and stock.get("power_w") and perf >= 0.90:
                    ratios[c].append(perf * stock["power_w"] / r["power_w"])
                continue
            ratios[c].append(perf)
            if r.get("significant"):
                if perf > 1:
                    sig[c] = True
                else:
                    worse[c] = True
    gm = {c: math.exp(sum(map(math.log, v)) / len(v)) for c, v in ratios.items() if v}
    scores = {c: round((x - 1) * 100, 2) for c, x in gm.items()}
    cands = {c: x for c, x in gm.items() if c != "stock"}
    if not cands:
        return Resolution(g.name, g.title, g.default, "default",
                          "measurements exist but none of this goal's candidates ran stably; keeping the default",
                          scores, sorted(sources))
    best = max(cands, key=cands.get)
    label = "perf/W" if g.objective == "efficiency" else "performance"
    if cands[best] <= 1.0:
        return Resolution(g.name, g.title, "stock", "stock-best",
                          f"every candidate measured at or below stock {label}; stock is the best configuration",
                          scores, sorted(sources))
    if g.objective == "performance" and not sig[best]:
        return Resolution(g.name, g.title, best, "no-difference",
                          f"'{best}' leads by {scores[best]:+.1f}% but within run-to-run noise on every workload",
                          scores, sorted(sources))
    note = " (worse than stock on at least one workload)" if worse[best] else ""
    return Resolution(g.name, g.title, best, "measured",
                      f"'{best}' measured {scores[best]:+.1f}% {label} vs stock (geometric mean over "
                      f"{len(per)} workload(s)){note}", scores, sorted(sources))


def resolve_all(state_dir: Path) -> list[Resolution]:
    return [resolve(n, state_dir) for n in GOALS]


def evidence_markdown(state_dir: Path) -> str:
    lines = ["# Profile evidence", "", "| Goal | Uses | Status | Why |", "|---|---|---|---|"]
    for r in resolve_all(state_dir):
        lines.append(f"| {r.title} (`{r.goal}`) | `{r.candidate}` | {r.status} | {r.reason} |")
    ms = measurements(state_dir)
    if ms:
        lines += ["", "## Measurements", "", "| When | Class | Workload | Profile | Mean | vs stock | Significant | "
                  "GPU W | CPU W | Limiter |", "|---|---|---|---|---|---|---|---|---|---|"]
        for m in ms[-60:]:
            lines.append(f"| {m['time'][:16]} | {m['class']} | {m['workload']} | {m['profile']} | "
                         f"{_fmt(m['mean'])} {m.get('unit') or ''} | {_fmt(m.get('delta_pct'), '%')} | "
                         f"{'' if m['significant'] is None else ('yes' if m['significant'] else 'no')} | "
                         f"{_fmt(m.get('power_w'))} | {_fmt(m.get('cpu_w'))} | {m.get('limiter') or ''} |")
    return "\n".join(lines)


def _fmt(v, suffix=""):
    if v is None:
        return "-"
    return f"{v:+.1f}{suffix}" if suffix == "%" else f"{v:.4g}{suffix}"
