import json
import os
import stat

import pytest

from apex import evidence, resource
from apex.cli import main


def row(profile, mean, sd=1.0, workload="presentmon", metric="displayed_fps", power=100.0, stock=False,
        failed=None):
    return {"workload": workload, "metric": metric, "unit": "fps", "higher_is_better": True, "profile": profile,
            "label": profile, "is_stock": stock, "runs": 3, "stable_runs": 3, "failed": failed, "mean": mean,
            "stdev": sd, "power_avg_w": power, "delta_pct": None}


def report(*rows, t="2026-12-11T10:00:00+00:00"):
    return {"table": list(rows), "finished_at": t, "failed_profiles": {}}


def test_goal_defaults_without_evidence(tmp_path):
    r = evidence.resolve("max_gaming", tmp_path)
    assert r.status == "default" and r.candidate == "gaming" and "compare --goal max_gaming" in r.reason
    assert len(evidence.GOALS) == 9
    for g in evidence.GOALS.values():
        assert g.default in resource.TEMPLATES and all(c in resource.TEMPLATES for c in g.candidates)


def test_measured_winner_stock_best_and_noise(tmp_path):
    evidence.ingest_experiment(tmp_path, report(row("stock", 100, stock=True), row("gaming", 101),
                                                row("gaming_cool", 106), row("max", 98)), "exp1")
    r = evidence.resolve("max_gaming", tmp_path)
    assert (r.candidate, r.status) == ("gaming_cool", "measured") and r.scores["gaming_cool"] == 6.0
    # a later experiment supersedes it: now every candidate loses -> stock is the answer
    evidence.ingest_experiment(tmp_path, report(row("stock", 100, stock=True), row("gaming", 97),
                                                row("gaming_cool", 95), t="2026-12-12T10:00:00+00:00"), "exp2")
    r = evidence.resolve("max_gaming", tmp_path)
    assert (r.candidate, r.status) == ("stock", "stock-best")
    # within noise: reported as no measurable difference, never as a win
    d = tmp_path / "n"
    d.mkdir()
    evidence.ingest_experiment(d, report(row("stock", 100, sd=3, stock=True), row("gaming", 102, sd=3)), "exp")
    assert evidence.resolve("max_gaming", d).status == "no-difference"


def test_failed_candidate_is_kept_but_not_chosen(tmp_path):
    evidence.ingest_experiment(tmp_path, report(row("stock", 100, stock=True), row("gaming_cool", 120, failed="driver reset"),
                                                row("gaming", 104)), "e")
    assert evidence.resolve("max_gaming", tmp_path).candidate == "gaming"
    assert any(m["failed"] for m in evidence.measurements(tmp_path))


def test_efficiency_objective_uses_perf_per_watt(tmp_path):
    evidence.ingest_experiment(tmp_path, report(
        row("stock", 100, stock=True, power=110), row("efficiency", 93, power=85),
        row("everyday", 99, power=108), row("gaming_cool", 80, power=60)), "e")
    r = evidence.resolve("max_efficiency", tmp_path)
    assert r.candidate == "efficiency"          # gaming_cool is below the 90% performance floor
    assert "gaming_cool" not in r.scores or r.scores.get("gaming_cool") is None


def test_build_goal_profile_resolves_candidate(tmp_path):
    prof, notes = resource.build("max_gaming", tmp_path)
    assert prof.name == "gaming" and "Maximum Gaming" in notes[0] and "default" in notes[0]
    evidence.ingest_experiment(tmp_path, report(row("stock", 100, stock=True), row("gaming", 90)), "e")
    prof, _ = resource.build("max_gaming", tmp_path)
    assert prof.is_stock()


def test_ledger_survives_torn_line(tmp_path):
    f = tmp_path / "result.json"
    f.write_text("{}")
    e = evidence.ledger_append(tmp_path, "lab", f, {"label": "x"})
    assert len(e["sha256"]) == 64
    with open(tmp_path / evidence.LEDGER, "a") as fh:
        fh.write('{"time": "torn')
    evidence.ledger_append(tmp_path, "experiment", None, {"error": "boom"})
    kinds = [x["kind"] for x in evidence.ledger(tmp_path)]
    assert kinds == ["lab", "experiment"]


def bundle(tmp_path, label="loq-stock", profile=None):
    d = tmp_path / label
    d.mkdir()
    b = {"label": label, "fingerprint": {"cpu": "AMD Ryzen 7 250"}, "settings": {"profile": profile} if profile else {},
         "workloads": {}}
    (d / "bundle.json").write_text(json.dumps(b))
    return d


def test_baseline_is_immutable_and_verified(tmp_path):
    sd = tmp_path / "state"
    sd.mkdir()
    b = evidence.set_baseline(sd, bundle(tmp_path))
    assert b["name"] == "loq-stock" and not os.stat(b["path"]).st_mode & stat.S_IWUSR
    with pytest.raises(evidence.BaselineError):
        evidence.set_baseline(sd, bundle(tmp_path, "other"), name="loq-stock")
    with pytest.raises(evidence.BaselineError):
        evidence.set_baseline(sd, bundle(tmp_path, "tuned", profile="max_gaming"))
    assert evidence.load_baseline(sd, "loq-stock")["label"] == "loq-stock"
    os.chmod(b["path"], 0o644)
    with open(b["path"], "a") as f:
        f.write(" ")
    assert not evidence.baselines(sd)[0]["intact"]
    with pytest.raises(evidence.BaselineError):
        evidence.load_baseline(sd, "loq-stock")


def test_cli_goal_compare_records_evidence(tmp_path, capsys):
    st = str(tmp_path / "state")
    base = ["--simulate", "--state-dir", st, "-y", "--no-watchdog"]
    assert main(base + ["profile", "compare", "--goal", "max_gaming", "--repeats", "1",
                        "--out", str(tmp_path / "cmp")]) == 0
    ms = evidence.measurements(tmp_path / "state")
    assert {m["profile"] for m in ms} >= {"stock", "gaming", "gaming_cool", "max"}
    assert [e["kind"] for e in evidence.ledger(tmp_path / "state")] == ["experiment"]
    capsys.readouterr()
    assert main(base + ["profile", "list"]) == 0
    out = capsys.readouterr().out
    assert "max_gaming" in out and "[default]" not in out.split("max_ue5")[0]
    assert main(base + ["profile", "evidence"]) == 0
    assert main(base + ["ledger"]) == 0
    assert main(base + ["baseline", "list"]) == 0
