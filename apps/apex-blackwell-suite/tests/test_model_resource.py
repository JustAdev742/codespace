import json

import pytest

from apex import model, resource
from apex.cli import main
from apex.sim import SimGameWorkload, SimGpu
from apex.telemetry import summarize


def probe(gpu, phases, seconds=200):
    out = []
    for act, cl in phases:
        gpu.cpu_load = cl
        out += gpu.run(seconds, act)
    gpu.cpu_load = 0
    return out


PHASES = [(0.05, 0), (1.0, 0), (0.05, 1.0), (1.0, 1.0), (0.6, 0.5), (1.0, 0.3), (0.3, 0.8)]


def test_thermal_fit_recovers_simulator_coupling():
    g = SimGpu()
    r = model.fit_thermal(probe(g, PHASES))
    assert r["gpu"]["c_per_cpu_w"] == pytest.approx(g.si.r_gc, abs=0.03)
    assert r["gpu"]["c_per_gpu_w"] == pytest.approx(g.si.r_th, abs=0.03)
    assert r["cpu"]["c_per_cpu_w"] == pytest.approx(g.si.r_cc, abs=0.05)
    assert r["gpu"]["r2"] > 0.98


def test_thermal_fit_refuses_inseparable_data():
    g = SimGpu()
    r = model.fit_thermal(probe(g, [(1.0, 0.5)] * 3))      # CPU and GPU never vary independently
    assert "error" in r


def test_power_clock_fit_and_refusal():
    g = SimGpu()
    s = []
    for cap in (1500, 1800, 2100, 2400, 2662):
        g.gpu_cap = (210, cap)
        s += g.run(60, 1.0)
    r = model.fit_power_clock(s)
    assert r["k_w_per_ghz3"] > 0 and r["r2"] > 0.9 and 1500 < r["perf_per_watt_optimum_mhz"] < 2662
    g2 = SimGpu()                    # a memory-bound and a compute-bound kernel mixed: no fit
    mixed = g2.run(60, 0.55, util=99) + g2.run(60, 1.0)
    assert "error" in model.fit_power_clock(mixed)


def test_shared_budget_detected_only_when_present():
    for budget, expect in ((165, "shared budget"), (400, "no sign")):
        g = SimGpu()
        g.si.platform_budget_w, g.si.r_th = budget, 0.30
        s = probe(g, [(1.0, 0), (1.0, 0.5), (1.0, 1.0), (1.0, 0.75)], seconds=100)
        assert model.shared_budget(s)["interpretation"].startswith(expect)


def test_pareto_and_efficiency_choice():
    pts = [{"label": "a", "perf": 10, "power": 100}, {"label": "b", "perf": 9.5, "power": 80},
           {"label": "c", "perf": 9.0, "power": 90}, {"label": "d", "perf": 7, "power": 50}]
    assert [p["label"] for p in model.pareto(pts)] == ["d", "b", "a"]
    assert model.efficiency_choice(pts, 0.9)["label"] == "b"


def test_resource_profiles_never_invent_gpu_values(tmp_path):
    prof, notes = resource.build("gaming_cool", tmp_path)
    assert prof.gpu_is_stock() and prof.cpu["boost_mode"] == 0
    assert "no validated tuning" in notes[0]
    resource.save_tuned(tmp_path, {"status": "ok", "recommended": {"core_offset_mhz": 120, "mem_offset_mhz": 1000},
                                   "efficiency": {"choice": {"profile": {"core_offset_mhz": 120,
                                                                         "mem_offset_mhz": 1000,
                                                                         "gpu_clock_max_mhz": 2400}}}})
    assert resource.build("gaming", tmp_path)[0].core_offset_mhz == 120
    ai = resource.build("ai", tmp_path)[0]
    assert ai.core_offset_mhz == 0 and ai.mem_offset_mhz == 1000
    assert resource.build("efficiency", tmp_path)[0].gpu_clock_max_mhz == 2400
    assert resource.build("max", tmp_path, cpu_available=False)[0].cpu is None
    assert resource.save_tuned(tmp_path, {"status": "no profile better"}) is None
    with pytest.raises(KeyError):
        resource.build("turbo9000", tmp_path)


def _advise(cpu_heavy, seconds=120):
    g = SimGpu()
    w = SimGameWorkload(g, seconds, cpu_load=0.7, cpu_heavy=cpu_heavy)
    w.run(None)
    samples = g.log
    return resource.advise(summarize(samples), samples, vram_total_mib=8151)


def test_advise_cpu_bound_vs_gpu_bound():
    cpu = _advise(1.4)
    assert cpu["suggested_profile"] == "gaming" and "CPU-bound" in cpu["findings"][0]
    gpu = _advise(0.4)
    assert gpu["suggested_profile"] == "gaming_cool" and gpu["findings"][0].startswith("GPU-bound")


def test_sim_cpu_boost_trades_against_gpu():
    """The simulator encodes the trade-off the resource manager exploits: in a
    GPU-bound, budget-limited game boost-off is faster; in a CPU-bound one it is slower."""
    from apex.cpu_policy import BALANCED, FakePowercfg

    def fps(boost_off, heavy):
        g = SimGpu()
        fake = FakePowercfg()
        if boost_off:
            fake.schemes[BALANCED]["values"].update(PERFBOOSTMODE=0, PROCTHROTTLEMAX=99)
        g.cpu_policy_source = fake.active_values
        return SimGameWorkload(g, 120, cpu_load=1.0, cpu_heavy=heavy).run(None).value
    assert fps(True, 0.4) > fps(False, 0.4)
    assert fps(True, 1.4) < fps(False, 1.4)


# ------------------------------------------------------------------- CLI
def run(tmp_path, *argv):
    return main(["--simulate", "--yes", "--no-watchdog", "--state-dir", str(tmp_path / "s"), *argv])


def test_cli_profile_apply_restore_cycle(tmp_path, capsys):
    from apex.cpu_policy import BALANCED, FakePowercfg
    fake_path = str(tmp_path / "s" / "fake_powercfg.json")
    assert run(tmp_path, "profile", "apply", "gaming_cool", "--keep") == 0
    assert FakePowercfg(fake_path).active_values()["PERFBOOSTMODE"] == 0
    assert run(tmp_path, "recover") == 0                      # same boot: kept profile stays
    assert FakePowercfg(fake_path).active_values()["PERFBOOSTMODE"] == 0
    assert run(tmp_path, "restore") == 0
    f = FakePowercfg(fake_path)
    assert f.active_values()["PERFBOOSTMODE"] == 2
    f._load()
    assert list(f.schemes) == [BALANCED]


def test_cli_recover_after_reboot_removes_half_applied_kept_profile(tmp_path, monkeypatch):
    from apex import recovery
    from apex.cpu_policy import FakePowercfg
    monkeypatch.setattr(recovery, "boot_id", lambda: "boot-A")
    import apex.cli as cli
    monkeypatch.setattr(cli, "boot_id", lambda: "boot-A")
    assert run(tmp_path, "profile", "apply", "gaming_cool", "--keep") == 0
    monkeypatch.setattr(recovery, "boot_id", lambda: "boot-B")
    monkeypatch.setattr(cli, "boot_id", lambda: "boot-B")
    assert run(tmp_path, "recover") == 0
    assert FakePowercfg(str(tmp_path / "s" / "fake_powercfg.json")).active_values()["PERFBOOSTMODE"] == 2
    assert not (tmp_path / "s" / "kept_profile.json").exists()


def test_cli_model_probe_and_fit(tmp_path, capsys):
    out = tmp_path / "m"
    assert run(tmp_path, "model", "probe", "--phase", "150", "--out", str(out)) == 0
    rep = json.loads((out / "model.json").read_text())
    assert rep["thermal"]["gpu"]["c_per_cpu_w"] == pytest.approx(0.20, abs=0.03)
    assert (tmp_path / "s" / "model.json").exists()
    out2 = tmp_path / "m2"
    assert run(tmp_path, "model", "fit", "--csv", str(out / "probe.csv"), "--out", str(out2)) == 0
    rep2 = json.loads((out2 / "model.json").read_text())
    assert rep2["thermal"]["gpu"]["c_per_cpu_w"] == pytest.approx(rep["thermal"]["gpu"]["c_per_cpu_w"], abs=0.01)


def test_cli_advise_and_profile_compare(tmp_path, capsys):
    assert run(tmp_path, "advise", "--duration", "60", "--sim-cpu-heavy", "1.4", "--out", str(tmp_path / "a")) == 0
    assert "CPU-bound" in capsys.readouterr().out
    assert run(tmp_path, "profile", "compare", "stock", "gaming_cool", "--repeats", "1",
               "--out", str(tmp_path / "c")) == 0
    rep = json.loads((tmp_path / "c" / "experiment.json").read_text())
    labels = {r["profile"] for r in rep["table"]}
    assert labels == {"stock", "gaming_cool"}
