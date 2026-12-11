import json

from lbes.optimizer import Optimizer, OptimizerConfig

QUICK = OptimizerConfig(fma_seconds=6, bw_seconds=4, step_stress_seconds=15, final_stress_seconds=60,
                        baseline_repeats=2)


def test_finds_stable_profile_and_restores(backend, bench_factory, controller, tmp_path, gpu):
    r = Optimizer(backend, bench_factory, controller, tmp_path / "opt", QUICK, log=lambda *_: None).run()
    assert r["status"] == "ok"
    rec = r["recommended"]
    # simulated silicon fails above +215 core and starts error-retry above +1400 memory
    assert rec["core_offset_mhz"] == 165          # last pass +210, minus 45 margin
    assert rec["mem_offset_mhz"] == 1000          # best +1250, one step back
    assert r["gain_pct"]["fma"] > 0 and r["gain_pct"]["bandwidth"] > 0
    # nothing left applied
    st = backend.state()
    assert (st.core_offset_mhz, st.mem_offset_mhz, st.gpu_clock_lock) == (0, 0, None)
    assert not controller.marker_path.exists()
    data = json.loads((tmp_path / "opt" / "optimizer.json").read_text())
    assert any(t["phase"] == "core" and not t["ok"] for t in data["trials"])
    assert "Recommended profile" in (tmp_path / "opt" / "optimizer.md").read_text()


def test_unstable_stock_stops(backend, bench_factory, controller, tmp_path, gpu):
    gpu.si.core_limit_mhz = -50          # silicon that fails even at stock
    r = Optimizer(backend, bench_factory, controller, tmp_path / "o", QUICK, log=lambda *_: None).run()
    assert r["status"].startswith("stock is not stable")
    assert r["recommended"]["core_offset_mhz"] == 0


def test_caps_skipped_when_not_limited(backend, bench_factory, controller, tmp_path, gpu):
    gpu.si.power_cap_w = 400              # never power limited ...
    gpu.si.r_th = 0.25                    # ... and cool enough to stay below the abort margin
    r = Optimizer(backend, bench_factory, controller, tmp_path / "o", QUICK, log=lambda *_: None).run()
    assert r["status"] == "ok"
    assert r["clock_cap"].startswith("skipped")


def test_hot_gpu_is_not_pushed(backend, bench_factory, controller, tmp_path, gpu):
    gpu.si.power_cap_w = 400              # no power limit and poor cooling: every run gets too hot
    r = Optimizer(backend, bench_factory, controller, tmp_path / "o", QUICK, log=lambda *_: None).run()
    assert r["recommended"]["core_offset_mhz"] == 0 or r["status"] != "ok"
    assert backend.state().core_offset_mhz == 0
