import json

from apex.controller import Profile
from apex.research import Experiment, headline_rows
from apex.workloads import BandwidthWorkload, FmaWorkload


def run(backend, bench_factory, controller, tmp_path, gpu, profiles, repeats=2):
    exp = Experiment(backend, bench_factory, controller, [FmaWorkload(10), BandwidthWorkload(6)],
                     profiles, tmp_path / "res", repeats=repeats, warmup_s=5, cooldown_s=10,
                     log=lambda *_: None, sleep=lambda s: gpu.run(s, 0.02))
    return exp.run()


def test_report_and_stability_filter(backend, bench_factory, controller, tmp_path, gpu):
    profiles = [Profile("mem+1000", mem_offset_mhz=1000), Profile("core+240", core_offset_mhz=240),
                Profile("core+120", core_offset_mhz=120)]
    rep = run(backend, bench_factory, controller, tmp_path, gpu, profiles)
    assert "core+240" in rep["failed_profiles"]                      # computation errors -> dropped
    rows = {(r["workload"], r["profile"]): r for r in rep["table"]}
    assert rows[("bandwidth", "mem+1000")]["delta_pct"] > 5
    assert rows[("fma", "core+120")]["delta_pct"] > 0
    head = {r["workload"]: r for r in headline_rows(rep)}
    assert head["bandwidth"]["best"]["profile"] == "mem+1000"
    md = (tmp_path / "res" / "report.md").read_text()
    assert "RTX 5060 Laptop" in md and "core+240" in md
    assert list((tmp_path / "res" / "telemetry").glob("*.csv"))
    assert json.loads((tmp_path / "res" / "experiment.json").read_text())["records"]
    assert backend.state().core_offset_mhz == 0 and not controller.marker_path.exists()


def test_stock_added_automatically(backend, bench_factory, controller, tmp_path, gpu):
    rep = run(backend, bench_factory, controller, tmp_path, gpu, [Profile("m", mem_offset_mhz=250)], repeats=1)
    assert {r["profile"] for r in rep["table"]} == {"stock", "m"}


def test_overtemp_aborts(backend, bench_factory, controller, tmp_path, gpu):
    gpu.si.ambient_c = 70                # hot room: crosses 90 C under load
    controller.limits.temp_abort_c = 85
    rep = run(backend, bench_factory, controller, tmp_path, gpu, [Profile("c", core_offset_mhz=60)], repeats=1)
    assert any("over temperature" in " ".join(r["notes"]) for r in rep["records"])
    assert backend.state().core_offset_mhz == 0
