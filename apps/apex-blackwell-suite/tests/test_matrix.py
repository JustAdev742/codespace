"""Desktop-replacement matrix (apex report)."""
import json

import pytest

from apex import evidence, matrix
from apex.cli import main
from apex.lab import spec_hash


def wl(name, metric, unit, values, hib=True, spec=None, invalid=0, tel=None, details=None):
    spec = spec or {"type": name}
    runs = [{"rep": i, "value": v, "valid": True, "error": None, "seconds": 1.0, "details": details or {},
             "telemetry": tel or {}} for i, v in enumerate(values)]
    runs += [{"rep": len(values) + i, "value": None, "valid": False, "error": "boom", "seconds": 1.0,
              "details": {}, "telemetry": {}} for i in range(invalid)]
    import statistics
    m = statistics.fmean(values) if values else None
    sd = statistics.stdev(values) if len(values) > 1 else 0.0
    return {"name": name, "metric": metric, "unit": unit, "higher_is_better": hib, "spec": spec,
            "spec_hash": spec_hash(spec), "reference": None,
            "stats": {"n": len(values), "mean": m, "sd": sd, "cv_pct": 100 * sd / m if m else None},
            "invalid_runs": invalid, "runs": runs}


def bundle(label, workloads, profile=None, cpu="AMD Ryzen 7 250", vram=8151):
    fp = {"cpu": cpu, "ram_total_mib": 15600, "nvidia": {"name": "RTX 5050 Laptop", "memory_total_mib": vram}}
    return {"label": label, "created": "2026-12-11", "repeats": 3, "fingerprint": fp,
            "settings": {"profile": profile} if profile else {},
            "workloads": {f"{w['name']}#{w['spec_hash']}": w for w in workloads}}


GPU_TEL = {"util_gpu_avg_pct": 98, "power_limited_frac": 0.8, "thermal_limited_frac": 0.0, "power_avg_w": 112.0,
           "temp_max_c": 81, "cpu_package_w_avg": 30.0, "limiter": "power", "samples": 10}


def test_areas_and_like_for_like():
    blender_l = {"type": "blender", "scenes": ["monster"], "device_type": "OPTIX"}
    blender_d = {"type": "blender", "scenes": ["monster"], "device_type": "HIP"}
    desktop = bundle("desktop", [
        wl("blender", "samples_per_minute", "samples/min", [200, 202, 198], spec=blender_d),
        wl("sevenzip", "total_rating_mips", "MIPS", [60000, 60500, 59800]),
        wl("llama_tg", "llama_tg_tokens_per_s", "tokens/s", [40, 40.5, 39.5], spec={"type": "llama", "model": "a"}),
    ], cpu="AMD Ryzen 5 5600")
    stock = bundle("loq-stock", [
        wl("blender", "samples_per_minute", "samples/min", [300, 303, 297], spec=blender_l, tel=GPU_TEL),
        wl("sevenzip", "total_rating_mips", "MIPS", [55000, 55200, 54800]),
        wl("llama_tg", "llama_tg_tokens_per_s", "tokens/s", [45, 45.2, 44.8], spec={"type": "llama", "model": "b"}),
    ])
    rep = matrix.build(desktop, stock)
    rows = {r["workload"]: r for r in rep["rows"]}
    b = rows["blender"]
    assert b["areas"] == ["blender", "rendering"]
    assert b["stock_vs_desktop"]["kind"] == "best backend each"
    assert b["stock_vs_desktop"]["outcome"] == "better" and b["stock_vs_desktop"]["pct"] == 50.0
    assert b["bottleneck"]["component"] == "GPU power limit" and b["bottleneck"]["source"] == "measured"
    sz = rows["sevenzip"]
    assert set(sz["areas"]) == {"cpu", "compression"}
    assert sz["stock_vs_desktop"]["outcome"] == "worse" and sz["gap_pct"] == pytest.approx(9.3, abs=0.1)
    # a different model is not comparable: excluded, not silently compared
    assert rows["llama_tg"]["stock_vs_desktop"] is None
    assert any(e["workload"] == "llama_tg" for e in rep["excluded"])
    areas = {a["area"]: a for a in rep["areas"]}
    assert areas["blender"]["verdict"] == "laptop wins"
    assert areas["cpu"]["verdict"] == "desktop wins"
    assert areas["ai"]["verdict"] == "laptop only"
    assert areas["storage"]["verdict"] == "not measured"
    assert rep["tally"]["laptop wins"] == 2      # blender + rendering
    md = matrix.markdown(rep)
    assert "Laptop wins 2 of 16 areas" in md and "†" in md and "Excluded" in md


def test_optimised_picks_best_comparable_and_reports_improvement():
    spec = {"type": "presentmon", "name": "cp_native", "frame_generation": "off"}
    desktop = bundle("desktop", [wl("cp_native", "native_fps", "fps", [70, 71, 69], spec=spec)])
    stock = bundle("loq-stock", [wl("cp_native", "native_fps", "fps", [62, 62.5, 61.5], spec=spec, tel=GPU_TEL)])
    o1 = bundle("loq-gaming", [wl("cp_native", "native_fps", "fps", [66, 66.4, 65.6], spec=spec)], profile="gaming")
    o2 = bundle("loq-max", [wl("cp_native", "native_fps", "fps", [73, 73.3, 72.7], spec=spec)], profile="max")
    fg = dict(spec, frame_generation="2x")
    o3 = bundle("loq-fg", [wl("cp_native", "native_fps", "fps", [120, 121, 119], spec=fg)], profile="gaming")
    rep = matrix.build(desktop, stock, [o1, o2, o3])
    r = rep["rows"][0]
    assert r["optimised"]["label"] == "loq-max"                  # frame-generation run never wins
    assert r["optimised_vs_stock"]["pct"] == pytest.approx(17.7, abs=0.1)
    assert r["stock_vs_desktop"]["outcome"] == "worse"
    assert r["optimised_vs_desktop"]["outcome"] == "better"
    assert r["gap_pct"] == 0.0
    assert any(e["between"] == "loq-stock / loq-fg" for e in rep["excluded"])
    g = next(a for a in rep["areas"] if a["area"] == "gaming")
    assert g["verdict"] == "laptop wins" and g["configuration"] == ["loq-max (max)"]


def test_lower_is_better_and_noise():
    spec = {"type": "unreal", "name": "ue5_cook"}
    desktop = bundle("desktop", [wl("ue5_cook", "ue5_cook_seconds", "s", [600, 640, 560], hib=False, spec=spec)])
    stock = bundle("loq-stock", [wl("ue5_cook", "ue5_cook_seconds", "s", [570, 610, 590], hib=False, spec=spec)])
    rep = matrix.build(desktop, stock)
    v = rep["rows"][0]["stock_vs_desktop"]
    assert v["ratio"] > 1 and v["outcome"] == "tie"              # 2% faster but well inside the noise
    assert {a["area"]: a["verdict"] for a in rep["areas"]}["assets"] == "tie"


def test_single_runs_are_indicative():
    desktop = bundle("desktop", [wl("cpu_x", "score", "pts", [100])])
    stock = bundle("loq-stock", [wl("cpu_x", "score", "pts", [120])])
    v = matrix.build(desktop, stock)["rows"][0]["stock_vs_desktop"]
    assert v["indicative"] and v["outcome"] == "better"


def test_bottleneck_rules():
    c = {"mean": 1, "telemetry": {"overcommitted_samples": 4}}
    assert matrix.bottleneck("ue5_cook", c, "assets")["component"] == "System RAM capacity"
    c = {"mean": 1, "telemetry": {"vram_max_mib": 8000}}
    assert matrix.bottleneck("llama_tg", c, "ai", bundle("x", []))["component"] == "VRAM capacity"
    c = {"mean": 1, "telemetry": {"gpu_util_pct": 55, "cpu_max_core_pct": 98, "cpu_util_pct": 40}}
    assert matrix.bottleneck("cp", c, "gaming")["component"] == "CPU (single thread)"
    c = {"mean": 1, "telemetry": {"gpu_util_pct": 97, "power_limited_frac": 0.0, "thermal_limited_frac": 0.4}}
    assert matrix.bottleneck("cp", c, "gaming")["component"] == "GPU temperature"
    c = {"mean": 1, "telemetry": {"gpu_util_pct": 97}}
    assert matrix.bottleneck("cp", c, "gaming")["component"] == "GPU clock ceiling"
    c = {"mean": 1, "telemetry": {"hardware_path": True, "backend_used": "h264_nvenc"}}
    assert matrix.bottleneck("video_encode_h264", c, "video_encode")["component"] == "Fixed-function video engine"
    b = matrix.bottleneck("storage_seq", {"mean": 1, "telemetry": {}}, "storage")
    assert b["component"] == "Storage" and b["source"] == "measured"
    b = matrix.bottleneck("sevenzip", {"mean": 1, "telemetry": {}}, "compression")
    assert b["source"] == "prior (not measured)"


def test_opportunities_rank_losing_measured_areas_first():
    desktop = bundle("desktop", [wl("ue5_cook", "s", "s", [500, 505, 495], hib=False),
                                 wl("blender", "spm", "spm", [200, 201, 199])])
    stock = bundle("loq-stock", [
        wl("ue5_cook", "s", "s", [700, 705, 695], hib=False,
           details={"sampler": {"overcommitted_samples": 12}}),
        wl("blender", "spm", "spm", [300, 301, 299], tel=GPU_TEL)])
    rep = matrix.build(desktop, stock)
    top = rep["opportunities"][0]
    assert top["component"] == "System RAM capacity" and top["measured"] and "SO-DIMM" in top["action"]


def test_needs_two_states():
    with pytest.raises(ValueError):
        matrix.build(None, bundle("s", []))


def test_cli_report_with_baseline(tmp_path, capsys):
    sd = tmp_path / "state"
    spec = {"type": "fma"}
    stock = bundle("loq-stock", [wl("fma", "fp32_tflops", "TFLOPS", [10, 10.1, 9.9], spec=spec)])
    desk = bundle("desktop", [wl("fma", "fp32_tflops", "TFLOPS", [12, 12.1, 11.9], spec=spec)], cpu="R5 5600")
    opt = bundle("loq-opt", [wl("fma", "fp32_tflops", "TFLOPS", [11, 11.1, 10.9], spec=spec)], profile="gpu_max")
    paths = {}
    for b in (stock, desk, opt):
        d = tmp_path / b["label"]
        d.mkdir()
        (d / "bundle.json").write_text(json.dumps(b))
        paths[b["label"]] = d
    sd.mkdir()
    evidence.set_baseline(sd, paths["loq-stock"], "loq-stock")
    out = tmp_path / "rep"
    rc = main(["--state-dir", str(sd), "report", "--desktop", str(paths["desktop"]), "--stock", "baseline:loq-stock",
               "--optimised", str(paths["loq-opt"]), "--out", str(out)])
    assert rc == 0
    rep = json.loads((out / "report.json").read_text())
    assert rep["tally"]["desktop wins"] == 1
    assert "GPU computation" in (out / "report.md").read_text()
    assert any(e["kind"] == "report" for e in evidence.ledger(sd))
    assert main(["--state-dir", str(sd), "report", "--stock", "baseline:nope", "--desktop",
                 str(paths["desktop"])]) == 2
    assert "no baseline named" in capsys.readouterr().out


def test_area_by_type_name_and_explicit():
    assert matrix.areas_for("cyberpunk_native", {"type": "presentmon"}) == ["gaming"]
    assert matrix.areas_for("ue5_ddc_fill_cold", {"type": "unreal"}) == ["ue5", "shaders"]
    assert matrix.areas_for("my_tool", {"type": "timed", "area": ["assets", "cpu"]}) == ["assets", "cpu"]
    assert matrix.areas_for("my_tool", {"type": "timed"}) == []
    assert spec_hash({"type": "timed", "area": "assets"}) == spec_hash({"type": "timed"})


def test_failed_and_software_paths():
    assert matrix.bottleneck("x", {"mean": None, "telemetry": {}}, "gpu")["source"] == "no valid result"
    c = {"mean": 50, "telemetry": {"hardware_path": False, "backend_used": "libx264"}}
    b = matrix.bottleneck("video_encode_h264", c, "video_encode")
    assert b["component"] == "CPU (all cores)" and "libx264" in b["evidence"]


def test_auto_backend_is_labelled_best_backend_each():
    spec = {"type": "video_encode", "codec": "av1", "encoder": "auto"}
    d = bundle("desktop", [wl("video_encode_av1", "fps", "fps", [300, 301, 299], spec=spec,
                              details={"encoder": "av1_amf", "hardware": True})])
    s = bundle("loq", [wl("video_encode_av1", "fps", "fps", [400, 401, 399], spec=spec,
                          details={"encoder": "av1_nvenc", "hardware": True})])
    v = matrix.build(d, s)["rows"][0]["stock_vs_desktop"]
    assert v["kind"] == "best backend each" and v["outcome"] == "better"


def test_lab_compare_keeps_repeated_workloads():
    from apex.lab import compare
    a = {"type": "video_decode", "codec": "h264", "hwaccel": "auto"}
    b = {"type": "video_decode", "codec": "h264", "hwaccel": "cuda", "area": "video_decode"}
    b["hwaccel"] = "d3d11va"
    x = bundle("x", [wl("video_decode_h264", "fps", "fps", [300, 301, 299], spec=a),
                     wl("video_decode_h264", "fps", "fps", [500, 501, 499], spec=b)])
    rows = compare([x, x])
    assert len(rows) == 2 and {r["cells"][0]["mean"] for r in rows} == {300, 500}
