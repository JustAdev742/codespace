"""Built-in CPU benchmark: verified kernels, thread scaling, sustained analysis."""
import json

from apex import cpubench, matrix
from apex.cli import main
from apex.workloads import RunContext, from_spec


def test_corpus_is_deterministic_and_text_like():
    import zlib
    a = cpubench.corpus()
    assert a == cpubench.corpus() and len(a) == cpubench.CORPUS_MIB << 20
    assert 2.0 < len(a) / len(zlib.compress(a, 6)) < 6.0


def test_kernels_run_and_verify():
    for k in cpubench.KERNELS:
        r = cpubench.run(k, threads=2, seconds=0.3)
        assert r.ok and r.mb_s > 0 and r.ops >= 1 and r.threads == 2 and "zlib" in r.impl


def test_wrong_result_fails_the_run(monkeypatch):
    real = cpubench._op
    calls = {"n": 0}

    def flaky(kernel, data):
        calls["n"] += 1
        v = real(kernel, data)
        return v ^ 1 if calls["n"] == 3 else v          # one miscomputed operation
    cpubench._chunks("blake2")                          # references from the good path
    monkeypatch.setattr(cpubench, "_op", flaky)
    r = cpubench.run("blake2", threads=1, seconds=1.0)
    assert not r.ok and "computed wrongly" in r.error and r.mb_s is None


def W(t, v, **extra):
    return cpubench.Window(t, v, extra)


def test_sustain_analysis_names_the_limiter():
    s = cpubench.analyse(cpubench.SustainResult("zlib", 16, [W(5, 400, cpu_package_w=54), W(10, 398, cpu_package_w=54),
                                                             W(15, 330, cpu_package_w=45), W(20, 320, cpu_package_w=42),
                                                             W(25, 318, cpu_package_w=42), W(30, 319, cpu_package_w=42)]))
    assert s.burst_mb_s == 400 and s.sustained_mb_s == 318.5 and s.ratio == 0.796 and s.drop_after_s == 15
    assert s.limiter.startswith("power limit")
    hot = cpubench.analyse(cpubench.SustainResult("zlib", 16, [W(5, 400, cpu_tctl_c=88), W(10, 390, cpu_tctl_c=96),
                                                               W(15, 340, cpu_tctl_c=97), W(20, 335, cpu_tctl_c=97)]))
    assert hot.limiter.startswith("temperature")
    flat = cpubench.analyse(cpubench.SustainResult("zlib", 16, [W(5, 400), W(10, 399), W(15, 398)]))
    assert flat.limiter.startswith("none")


def test_lab_workloads_and_areas(tmp_path):
    w = from_spec({"type": "cpu", "kernel": "zlib", "threads": 1, "seconds": 0.3})
    assert w.name == "cpu_zlib_1t"
    r = w.run(RunContext(None, tmp_path))
    assert r.valid and r.value > 0 and r.details["impl"]
    w = from_spec({"type": "cpu", "kernel": "lzma", "seconds": 0.3})
    assert w.name == "cpu_lzma_mt"
    w = from_spec({"type": "cpu", "kernel": "blake2", "sustain_s": 0.9, "window_s": 0.3})
    assert w.name == "cpu_blake2_sustained"
    r = w.run(RunContext(None, tmp_path))
    assert r.valid and len(r.details["windows"]) >= 3
    assert matrix.areas_for("cpu_zlib_mt", {"type": "cpu"}) == ["cpu", "compression"]
    assert matrix.areas_for("cpu_blake2_mt", {"type": "cpu"}) == ["cpu"]


def test_different_software_is_not_compared():
    from tests.test_matrix import bundle, wl
    spec = {"type": "cpu", "kernel": "zlib", "threads": 0}
    d = bundle("desktop", [wl("cpu_zlib_mt", "mb", "MB/s", [300, 301, 299], spec=spec,
                              details={"impl": "CPython 3.13.1, zlib 1.3.1"})])
    s = bundle("loq", [wl("cpu_zlib_mt", "mb", "MB/s", [500, 501, 499], spec=spec,
                          details={"impl": "CPython 3.14.0, zlib 1.3.1.zlib-ng"})])
    rep = matrix.build(d, s)
    assert rep["rows"][0]["stock_vs_desktop"] is None
    assert "different software" in rep["excluded"][0]["why"]


def test_cli_bench_and_sustain(tmp_path):
    out = tmp_path / "b"
    assert main(["--state-dir", str(tmp_path / "st"), "cpu", "bench", "--seconds", "0.2", "--out", str(out)]) == 0
    data = json.loads((out / "cpu.json").read_text())
    assert {r["kernel"] for r in data["results"]} == set(cpubench.KERNELS)
    out = tmp_path / "s"
    assert main(["--state-dir", str(tmp_path / "st"), "cpu", "sustain", "--seconds", "0.8", "--window", "0.25",
                 "--kernel", "blake2", "--out", str(out)]) == 0
    sus = json.loads((out / "cpu.json").read_text())["sustain"]
    assert sus["ok"] and len(sus["windows"]) >= 3 and sus["burst_mb_s"]


def test_evidence_classes_for_new_workloads():
    from apex.evidence import classify
    assert classify("cpu_zlib_mt", "cpu_zlib_mt_mb_s") == "cpu"
    assert classify("video_encode_h264", "fps") == "other"
    assert classify("video_decode_av1", "fps") == "other"
    assert classify("storage_rand_read_qd1", "storage_rand_read_qd1") == "other"
    assert classify("cyberpunk_native", "native_fps") == "gaming"
