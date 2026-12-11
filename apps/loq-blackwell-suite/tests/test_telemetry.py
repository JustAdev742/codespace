from lbes.backend import Sample
from lbes.telemetry import Telemetry, classify_limiter, summarize, write_csv


def mk(n, reasons, util=99, clock=2500, power=110.0, temp=75.0):
    return [Sample(t=i * 0.25, gpu_clock_mhz=clock, mem_clock_mhz=12001, power_w=power,
                   energy_j=power * i * 0.25, temp_c=temp, util_gpu_pct=util, reasons=reasons,
                   power_limit_w=115.0) for i in range(n)]


def test_power_limited():
    s = summarize(mk(40, 0x4))
    assert s["limiter"] == "power"
    assert s["power_limited_frac"] == 1.0
    assert abs(s["power_avg_w"] - 110.0) < 0.5


def test_thermal_limited():
    assert summarize(mk(40, 0x20))["limiter"] == "thermal"


def test_not_gpu_bound():
    assert summarize(mk(40, 0, util=50), util_threshold=0)["limiter"].startswith("not GPU-bound")


def test_vf_curve():
    assert summarize(mk(40, 0))["limiter"].startswith("voltage/frequency curve")


def test_hw_slowdown():
    assert classify_limiter({"samples": 10, "power_limited_frac": 0, "thermal_limited_frac": 0,
                             "hw_slowdown_frac": 0.5, "util_gpu_avg_pct": 99}).startswith("hardware")


def test_idle_samples_excluded_from_clock_average():
    samples = mk(20, 0x4, clock=2500) + mk(20, 0x1, util=0, clock=300)
    assert summarize(samples)["gpu_clock_avg_mhz"] == 2500


def test_empty():
    assert summarize([]) == {"samples": 0}


def test_extra_sources_and_csv(backend, gpu, tmp_path):
    gpu.run(2.0, 1.0)
    tele = Telemetry(backend).start()
    gpu.run(3.0, 1.0)
    samples = tele.stop()
    assert len(samples) == 12
    write_csv(samples, tmp_path / "t.csv")
    head = (tmp_path / "t.csv").read_text().splitlines()[0]
    assert "gpu_clock_mhz" in head and "reasons_decoded" in head
