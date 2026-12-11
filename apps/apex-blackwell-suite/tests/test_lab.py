import json

from apex import lab
from apex.cli import main
from apex.sim import SimBackend, SimBench, SimGpu


def _bundle(label, values, spec=None, name="opencl_fma", unit="TFLOPS", hib=True):
    spec = spec or {"type": name, "seconds": 10}
    return {"label": label, "created": "now", "repeats": len(values), "settings": {},
            "fingerprint": {"cpu": "x", "ram_total_mib": 1, "gpus_windows": [], "opencl": []},
            "workloads": {"k": {"name": name, "metric": "m", "unit": unit, "higher_is_better": hib,
                                "spec": spec, "spec_hash": lab.spec_hash(spec), "reference": spec.get("reference"),
                                "stats": lab.stats(values)}}}


def test_compare_flags_noise_settings_and_direction():
    a = _bundle("loq", [10.0, 10.1, 9.9])
    b = _bundle("desk", [10.05, 10.0, 10.1])
    c = _bundle("desk2", [12.0, 12.0, 12.1], spec={"type": "opencl_fma", "seconds": 30})
    rows = lab.compare([a, b, c])
    cells = rows[0]["cells"]
    assert cells[1]["note"] == "within noise"
    assert cells[2]["note"].startswith("settings differ")
    t1 = _bundle("loq", [100.0], name="cook", unit="s", hib=False)
    t2 = _bundle("desk", [125.0], name="cook", unit="s", hib=False)
    assert lab.compare([t1, t2])[0]["cells"][1]["vs_first_pct"] == -20.0     # slower = negative


def test_references_only_when_named_or_builtin():
    plain = lab.compare([_bundle("a", [80.0], name="llama_tg", spec={"type": "llama", "model": "x.gguf"})])
    assert plain[0]["references"] == {}
    named = lab.compare([_bundle("a", [80.0], name="llama_tg",
                                 spec={"type": "llama", "reference": "llama_tg128_llama2_7b_q4_0"})])
    assert named[0]["references"]["RX 6700 XT"]["value"] == 88.43
    fma = lab.compare([_bundle("a", [10.0])])
    assert fma[0]["references"]["RTX 5070 Laptop"]["kind"] == "theoretical"
    md = lab.compare_markdown([_bundle("a", [10.0])])
    assert "theoretical" in md


def test_run_suite_round_robin_and_bundle(tmp_path):
    g = SimGpu()
    order = []
    b = lab.run_suite([{"type": "fma", "seconds": 2}, {"type": "ram_bandwidth", "seconds": 0.1, "buffer_mib": 64}],
                      tmp_path, "t", repeats=2, backend=SimBackend(g), bench_factory=lambda: SimBench(g),
                      cooldown_s=0, log=order.append)
    names = [line.split()[2].rstrip(":") for line in order if line.startswith("[lab] ") and "/" in line.split()[1]]
    assert names == ["fma", "ram_bandwidth", "fma", "ram_bandwidth"]
    assert all(w["stats"]["n"] == 2 for w in b["workloads"].values())
    saved = json.loads((tmp_path / "bundle.json").read_text())
    assert saved["fingerprint"]["nvidia"]["simulated"] is True


def test_run_suite_without_nvidia_skips_cuda(tmp_path):
    log = []
    b = lab.run_suite([{"type": "fma"}, {"type": "ram_bandwidth", "seconds": 0.1, "buffer_mib": 64}],
                      tmp_path, "desk", repeats=1, cooldown_s=0, log=log.append)
    assert any("skip fma" in x for x in log)
    assert [w["name"] for w in b["workloads"].values()] == ["ram_bandwidth"]


def test_cli_lab_run_and_compare(tmp_path, capsys):
    a, b = tmp_path / "a", tmp_path / "b"
    suite = tmp_path / "suite.json"
    suite.write_text(json.dumps({"workloads": [{"type": "ram_bandwidth", "seconds": 0.1, "buffer_mib": 64}]}))
    assert main(["--simulate", "lab", "run", "--suite", str(suite), "--repeats", "1", "--out", str(a)]) == 0
    assert main(["lab", "run", "--suite", str(suite), "--repeats", "1", "--cooldown", "0", "--out", str(b),
                 "--no-hwinfo"]) == 0
    assert main(["lab", "compare", str(a), str(b), "--out", str(tmp_path / "c")]) == 0
    assert "ram_bandwidth" in (tmp_path / "c" / "compare.md").read_text()


def test_spec_hash_ignores_folders_not_settings():
    a = {"type": "llama", "exe": r"C:\a\llama-bench.exe", "model": r"C:\models\m.gguf", "mode": "tg"}
    b = {"type": "llama", "exe": "D:/x/llama-bench.exe", "model": "D:/llm/m.gguf", "mode": "tg"}
    assert lab.spec_hash(a) == lab.spec_hash(b)
    assert lab.spec_hash(a) != lab.spec_hash(dict(b, model="D:/llm/other.gguf"))
    assert lab.spec_hash(a) != lab.spec_hash(dict(b, mode="pp"))
    t1 = {"type": "timed", "name": "cook", "command": [r"C:\UE\RunUAT.bat", "BuildCookRun", r"-project=C:\p\NY.uproject"]}
    t2 = {"type": "timed", "name": "cook", "command": ["E:/Epic/RunUAT.bat", "BuildCookRun", "-project=E:/w/NY.uproject"],
          "cwd": "E:/w"}
    assert lab.spec_hash(t1) == lab.spec_hash(t2)
