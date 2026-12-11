import json

import pytest

from lbes import workloads as W


def test_blender_parse():
    out = "Downloading...\n" + json.dumps([
        {"scene": {"label": "monster"}, "stats": {"samples_per_minute": 1500.5}},
        {"scene": {"label": "junkshop"}, "stats": {"samples_per_minute": 800.0}},
        {"scene": {"label": "classroom"}, "stats": {"samples_per_minute": 700.25}},
    ])
    r = W.BlenderWorkload("cli", "4.5.0").parse(out)
    assert r.valid and r.value == 3000.75 and r.details["per_scene"]["monster"] == 1500.5


def test_blender_parse_empty():
    assert not W.BlenderWorkload("cli", "4.5.0").parse("[]").valid


def test_llama_parse():
    rows = [{"model_type": "llama 8B Q4_K_M", "n_prompt": 512, "n_gen": 0, "avg_ts": 2100.4, "stddev_ts": 5},
            {"model_type": "llama 8B Q4_K_M", "n_prompt": 0, "n_gen": 128, "avg_ts": 61.37, "stddev_ts": 0.2}]
    tg = W.LlamaBenchWorkload("llama-bench", "m.gguf", "tg").parse(json.dumps(rows))
    pp = W.LlamaBenchWorkload("llama-bench", "m.gguf", "pp").parse(json.dumps(rows))
    assert tg.value == 61.37 and pp.value == 2100.4
    assert tg.details["pp_tokens_per_s"] == 2100.4
    with pytest.raises(ValueError):
        W.LlamaBenchWorkload("x", "m", "bogus")


def test_presentmon_parse(tmp_path):
    p = tmp_path / "cap.csv"
    lines = ["Application,MsBetweenPresents"] + [f"game.exe,{10.0 if i % 100 else 25.0}" for i in range(300)]
    p.write_text("\n".join(lines))
    r = W.PresentMonWorkload("pm", "game.exe").parse(p)
    assert r.valid and 90 < r.value < 100
    assert r.details["one_percent_low_fps"] == 40.0
    assert r.details["frames"] == 300


def test_presentmon_too_few_frames(tmp_path):
    p = tmp_path / "cap.csv"
    p.write_text("MsBetweenPresents\n16.6\n16.7\n")
    assert not W.PresentMonWorkload("pm", "g.exe").parse(p).valid


def test_command_workload(tmp_path):
    import sys
    w = W.CommandWorkload("echo", [sys.executable, "-c", "print('score: 1234.5')"], r"score:\s*([\d.]+)")
    r = w.run(W.RunContext(bench=None, workdir=tmp_path))
    assert r.valid and r.value == 1234.5


def test_from_spec():
    assert isinstance(W.from_spec("fma"), W.FmaWorkload)
    assert isinstance(W.from_spec({"type": "llama", "exe": "x", "model": "m"}), W.LlamaBenchWorkload)
    assert isinstance(W.from_spec({"type": "prompt", "benchmark": "3dmark_timespy_graphics"}),
                      W.PromptWorkload)
    with pytest.raises(ValueError):
        W.from_spec({"type": "nope"})


def test_builtin_workloads_on_sim(bench_factory, tmp_path):
    ctx = W.RunContext(bench=bench_factory(), workdir=tmp_path)
    f = W.FmaWorkload(5).run(ctx)
    b = W.BandwidthWorkload(3).run(ctx)
    s = W.StressWorkload(20).run(ctx)
    assert f.valid and 10 < f.value < 15
    assert b.valid and 300 < b.value < 384
    assert s.valid
