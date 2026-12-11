import json
import sys
from pathlib import Path

import pytest

from apex import procs, recovery, ue5

BASE_SHADERS = """[DevOptions.Shaders]
bAllowCompilingThroughWorkers=True
NumUnusedShaderCompilingThreads=3
ShaderCompilerCoreCountThreshold=12
PercentageUnusedShaderCompilingThreads=50
"""


def make_engine(root: Path, major=5, minor=6) -> Path:
    (root / "Engine" / "Build").mkdir(parents=True)
    (root / "Engine" / "Build" / "Build.version").write_text(
        json.dumps({"MajorVersion": major, "MinorVersion": minor, "PatchVersion": 1}))
    (root / "Engine" / "Config").mkdir(parents=True)
    (root / "Engine" / "Config" / "BaseEngine.ini").write_text(BASE_SHADERS)
    (root / "Engine" / "Config" / "ConsoleVariables.ini").write_text("[Startup]\n;r.Foo=1\nr.ShaderDevelopmentMode=1\n")
    (root / "Engine" / "Binaries" / "Win64").mkdir(parents=True)
    (root / "Engine" / "Binaries" / "Win64" / "UnrealEditor-Cmd.exe").write_text("")
    return root


def make_project(d: Path, assoc="5.6", cpp=True) -> Path:
    (d / "Config").mkdir(parents=True)
    up = d / "NY.uproject"
    up.write_text(json.dumps({"EngineAssociation": assoc,
                              "Modules": [{"Name": "NY", "Type": "Runtime"}] if cpp else [],
                              "Plugins": [{"Name": "PCG", "Enabled": True}, {"Name": "Off", "Enabled": False}]}))
    (d / "Config" / "DefaultEngine.ini").write_text("""[/Script/WindowsTargetPlatform.WindowsTargetSettings]
DefaultGraphicsRHI=DefaultGraphicsRHI_DX12
+D3D12TargetedShaderFormats=PCD3D_SM6
+D3D12TargetedShaderFormats=PCD3D_SM5
+VulkanTargetedShaderFormats=SF_VULKAN_SM6

[/Script/Engine.RendererSettings]
r.RayTracing=True
r.DynamicGlobalIlluminationMethod=1
""")
    wp = d / "Content" / "__ExternalActors__" / "Maps" / "NY" / "A"
    wp.mkdir(parents=True)
    for i in range(3):
        (wp / f"{i}.uasset").write_bytes(b"x" * 100)
    (d / "Content" / "Maps").mkdir(parents=True)
    (d / "Content" / "Maps" / "NY.umap").write_bytes(b"m" * 50)
    return up


@pytest.fixture
def setup(tmp_path, monkeypatch):
    for k in ("ProgramData", "UE-LocalDataCachePath", "UE-ZenDataPath", "OneDriveConsumer", "OneDriveCommercial"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "la"))
    monkeypatch.setenv("APPDATA", str(tmp_path / "ad"))
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    monkeypatch.setenv("USERPROFILE", str(tmp_path / "home"))
    monkeypatch.setenv("OneDrive", str(tmp_path / "OneDrive"))
    eng = make_engine(tmp_path / "UE_5.6")
    up = make_project(tmp_path / "proj")
    return tmp_path, eng, up


# ---------------------------------------------------------------- config
def test_ini_operators_and_case():
    c = ue5.Config()
    c.apply(ue5.parse_ini("\ufeff[Sec]\nKey=1\n+Arr=a\n+Arr=b\n+Arr=a\n.Arr=a\n; c\n"), "base")
    c.apply(ue5.parse_ini("[sec]\nkey=2\n-Arr=b\n"), "user")
    assert c.get("SEC", "KEY") == "2" and c.source("Sec", "Key") == "user"
    assert c.get_list("Sec", "Arr") == ["a", "a"]
    c.apply(ue5.parse_ini("[Sec]\n!Arr=ClearArray\n"), "x")
    assert c.get_list("Sec", "Arr") == [] and c.get("Sec", "Arr") is None


def test_layers_user_beats_project_beats_engine(setup, tmp_path):
    _, eng, up = setup
    u = ue5.user_config_dir()
    u.mkdir(parents=True)
    (u / "UserEngine.ini").write_text("[DevOptions.Shaders]\nNumUnusedShaderCompilingThreads=1\n")
    (up.parent / "Config" / "DefaultEngine.ini").write_text(
        "[DevOptions.Shaders]\nNumUnusedShaderCompilingThreads=5\nShaderCompilerCoreCountThreshold=99\n")
    cfg = ue5.load_config(ue5.config_layers(eng, up.parent, "Engine"))
    assert cfg.get("DevOptions.Shaders", "NumUnusedShaderCompilingThreads") == "1"
    assert "user (LOCALAPPDATA)" in cfg.source("DevOptions.Shaders", "NumUnusedShaderCompilingThreads")
    assert cfg.get("DevOptions.Shaders", "ShaderCompilerCoreCountThreshold") == "99"
    assert ue5.predict_shader_workers(cfg, 16)["workers"] == 15


def test_shader_worker_prediction_and_overrides():
    cfg = ue5.Config()
    cfg.apply(ue5.parse_ini(BASE_SHADERS), "base")
    assert ue5.predict_shader_workers(cfg, 16)["workers"] == 8       # LOQ: 50% kept free above 12 threads
    assert ue5.predict_shader_workers(cfg, 12)["workers"] == 9       # desktop 5600: 3 kept free
    ov = ue5.workers_overrides(13, 16)
    c2 = ue5.Config()
    c2.apply(ue5.parse_ini(BASE_SHADERS), "base")
    c2.apply([(s, "", k, v) for s, k, v in (ue5.split_override(k)[1:] + (v,) for k, v in ov.items())], "cmdline")
    assert ue5.predict_shader_workers(c2, 16)["workers"] == 13
    assert ue5.ini_args(ov) == ["-ini:Engine:[DevOptions.Shaders]:ShaderCompilerCoreCountThreshold=64,"
                                "[DevOptions.Shaders]:NumUnusedShaderCompilingThreads=3"]
    assert ue5.split_override("Engine:[/Script/A.B:C]:r.X") == ("Engine", "/Script/A.B:C", "r.X")
    with pytest.raises(ValueError):
        ue5.split_override("nonsense")


# ---------------------------------------------------------------- discovery
def test_find_and_resolve_engines(tmp_path):
    a = make_engine(tmp_path / "UE_5.6")
    b = make_engine(tmp_path / "src", 5, 5)
    dat = tmp_path / "LauncherInstalled.dat"
    dat.write_text(json.dumps({"InstallationList": [
        {"InstallLocation": str(a), "AppName": "UE_5.6", "AppVersion": "5.6.1"},
        {"InstallLocation": str(tmp_path / "gone"), "AppName": "UE_5.1"},
        {"InstallLocation": str(tmp_path / "x"), "AppName": "Fortnite"}]}))
    engines = ue5.find_engines(launcher_dat=dat, source_builds={"{ABC-123}": str(b)})
    assert [(e.version, e.source) for e in engines] == [("5.6.1", "launcher"), ("5.5.1", "source build")]
    p = ue5.read_project(make_project(tmp_path / "p1", assoc="5.6"))
    assert ue5.resolve_engine(p, engines).root == a
    p2 = ue5.read_project(make_project(tmp_path / "p2", assoc="{abc-123}"))
    assert ue5.resolve_engine(p2, engines).root == b
    assert ue5.resolve_engine(ue5.read_project(make_project(tmp_path / "p3", assoc="4.27")), engines) is None


def test_read_project(setup):
    _, _, up = setup
    p = ue5.read_project(up.parent)          # a folder works too
    assert p.name == "NY" and p.cpp and p.plugins_enabled == ["PCG"]
    assert p.world_partition and p.external_actor_files == 3 and p.maps == 1 and p.content_files == 4


def test_local_ddc_resolution(tmp_path):
    zen = ue5.Engine(tmp_path, "5.6.0", "given")
    old = ue5.Engine(tmp_path, "5.3.2", "given")
    env = {"LOCALAPPDATA": "C:/LA"}
    none = lambda name: None  # noqa: E731
    d = ue5.local_ddc(zen, None, env, reg_env=none, reg_editor=lambda: None)
    assert d["zen"] and d["path"].replace("\\", "/").endswith("UnrealEngine/Common/Zen/Data")
    d = ue5.local_ddc(old, None, env, reg_env=none, reg_editor=lambda: None)
    assert d["path"].replace("\\", "/").endswith("Common/DerivedDataCache")
    d = ue5.local_ddc(old, None, env, reg_env=none, reg_editor=lambda: "E:/DDC")
    assert d["path"] == "E:/DDC" and "editor preference" in d["how"]
    d = ue5.local_ddc(zen, None, {**env, "UE-LocalDataCachePath": "D:/fast"}, reg_env=none)
    assert d["path"] == "D:/fast" and "UE-LocalDataCachePath" in d["how"]
    d = ue5.local_ddc(zen, None, env, reg_env=lambda n: "F:/zen" if n == "UE-ZenDataPath" else None)
    assert d["path"] == "F:/zen"


# ---------------------------------------------------------------- audit
def test_audit_laptop(setup, tmp_path):
    root, eng, up = setup
    c = ue5.gather(up, str(eng), ue5.LAPTOP)
    ids = {f.id: f for f in ue5.audit(c)}
    assert ids["shader-workers"].severity == "medium" and "leaves 8 of 16" in ids["shader-workers"].title
    assert ids["shader-workers"].evidence["desktop_prediction"] == 9
    assert ids["cvar-r.ShaderDevelopmentMode"].evidence["source"].startswith("engine ConsoleVariables.ini")
    assert "3 formats" in ids["shader-formats"].title
    assert {"ray-tracing", "static-lighting", "vram-budget", "project-scale"} <= set(ids)
    assert ids["ram-capacity"].severity == "high" and "single-channel" in ids["ram-capacity"].detail
    assert "project-onedrive" not in ids
    assert ids["ubt-default"].severity == "info"
    order = [ue5.SEVERITY_ORDER[f.severity] for f in ue5.audit(c)]
    assert order == sorted(order)
    md = ue5.audit_markdown(c, ue5.audit(c))
    assert "Nothing was changed" in md and "## [HIGH]" in md


def test_audit_desktop_and_onedrive(tmp_path, monkeypatch, setup):
    root, eng, _ = setup
    up = make_project(root / "OneDrive" / "Documents" / "Unreal Projects" / "NY2")
    ad = root / "ad" / "Unreal Engine" / "UnrealBuildTool"
    ad.mkdir(parents=True)
    (ad / "BuildConfiguration.xml").write_text(
        '<?xml version="1.0" encoding="utf-8" ?><Configuration xmlns="https://www.unrealengine.com/BuildConfiguration">'
        "<BuildConfiguration><bUseUnityBuild>false</bUseUnityBuild><MaxParallelActions>2</MaxParallelActions>"
        "</BuildConfiguration></Configuration>")
    c = ue5.gather(up, str(eng), ue5.DESKTOP)
    ids = {f.id: f for f in ue5.audit(c)}
    assert ids["shader-workers"].severity == "good"           # 9 of 12: only 3 idle
    assert ids["project-onedrive"].severity == "high"
    assert ids["ubt-unity"].severity == "medium" and ids["ubt-cap"].severity == "low"
    assert "ram-capacity" not in ids and "vram-budget" not in ids


# ---------------------------------------------------------------- workload
def fake_probe(*names):
    return lambda: [procs.Proc(n, i, 100.0) for i, n in enumerate(names)]


def test_unreal_workload_records_context(tmp_path):
    script = ("import sys; print('Determining max actions to execute in parallel (8 physical cores, 16 logical cores)');"
              "print('  Requested 1.5 GB memory per action, 9 GB available: limiting max parallel actions to 6');"
              "print('Execution of commandlet took:  12.50 seconds'); print('Success - 0 error(s), 2 warning(s)');"
              "print('ARGS', sys.argv[1:])")
    w = ue5.UnrealWorkload("ue5_cook", [sys.executable, "-c", script], ini={"Engine:[A]:B": "1"}, interval=0.05,
                           probe=fake_probe("ShaderCompileWorker.exe", "ShaderCompileWorker.exe", "cl.exe"),
                           mem=lambda: procs.MemoryStatus(16, 2, 18, 40))
    r = w.run(ue5.RunContext(None, tmp_path))
    assert r.valid and r.value is not None and not r.higher_is_better
    d = r.details
    assert d["command"][-1] == "-ini:Engine:[A]:B=1"
    assert d["tool"]["memory_limited_to"] == 6 and d["tool"]["commandlet_seconds"] == 12.5
    assert d["tool"]["summary"] == ["Success", 0.0, 2.0] and d["tool"]["cores"] == [8.0, 16.0]
    s = d["sampler"]
    assert s["groups"]["shader_workers"]["max"] == 2 and s["groups"]["compilers"]["max"] == 1
    assert s["peak_commit_gb"] == 18 and s["overcommitted_samples"] >= 1


def test_unreal_workload_failure_and_cold_ddc(tmp_path):
    fail = ue5.UnrealWorkload("x", [sys.executable, "-c", "import sys; sys.exit(3)"], interval=0.05,
                              probe=fake_probe())
    r = fail.run(ue5.RunContext(None, tmp_path))
    assert not r.valid and r.error.startswith("exit 3")
    fills = ("import os, pathlib; p = pathlib.Path(os.environ['UE-LocalDataCachePath']); "
             "(p / 'blob').write_bytes(b'x' * 2_000_000)")
    cold = tmp_path / "cold"
    w = ue5.UnrealWorkload("ue5_ddc_fill_cold", [sys.executable, "-c", fills], cold_ddc=str(cold), interval=0.05,
                           probe=fake_probe())
    r = w.run(ue5.RunContext(None, tmp_path))
    assert r.valid and r.details["cold_ddc_mb"] >= 1.9 and r.details["command"][-1].startswith("-LocalDataCachePath=")
    assert list(cold.iterdir()) == []                       # APEX removes the cache it created
    ignores = ue5.UnrealWorkload("ue5_ddc_fill_cold", [sys.executable, "-c", "pass"], cold_ddc=str(cold),
                                 interval=0.05, probe=fake_probe())
    r = ignores.run(ue5.RunContext(None, tmp_path))
    assert not r.valid and "stayed empty" in r.error
    busy = ue5.UnrealWorkload("ue5_ddc_fill_cold", [sys.executable, "-c", "pass"], cold_ddc=str(cold),
                              probe=fake_probe("zenserver.exe"))
    r = busy.run(ue5.RunContext(None, tmp_path))
    assert not r.valid and "closed first" in r.error


def test_from_spec_builds_unreal_workload():
    from apex.workloads import from_spec
    w = from_spec({"type": "unreal", "name": "ue5_cook", "command": ["x"], "ini": {"Engine:[A]:B": "2"}})
    assert isinstance(w, ue5.UnrealWorkload) and w.full_command() == ["x", "-ini:Engine:[A]:B=2"]


def test_bench_specs(setup):
    _, eng, up = setup
    e = ue5.find_engines(extra=[str(eng)])[0]
    p = ue5.read_project(up)
    names = [s["name"] for s in ue5.bench_specs(e, p, map_path="/Game/Maps/NY")]
    assert names == ["ue5_editor_open", "ue5_cook", "ue5_cpp_rebuild"]       # no cold run without a folder
    specs = ue5.bench_specs(e, p, cold_ddc="D:/cold", cook_maps=["/Game/A", "/Game/B"])
    cook = next(s for s in specs if s["name"] == "ue5_cook")
    assert "-map=/Game/A+/Game/B" in cook["command"] and "-targetplatform=Windows" in cook["command"]
    assert next(s for s in specs if s["name"] == "ue5_ddc_fill_cold")["cold_ddc"] == "D:/cold"
    bp = ue5.read_project(make_project(up.parent.parent / "bp", cpp=False))
    assert "ue5_cpp_rebuild" not in [s["name"] for s in ue5.bench_specs(e, bp)]
    from apex.evidence import classify
    assert all(classify(n) == "ue5" for n in names)


# ---------------------------------------------------------------- tune
def tune_variants(threads=16):
    v = {"stock": {"overrides": {}, "expect_workers": 8}}
    for n in (13, 15):
        v[f"workers-{n}"] = {"overrides": ue5.workers_overrides(n, threads), "expect_workers": n}
    return v


def test_tune_finds_winner_and_respects_memory(tmp_path):
    spec = {"type": "unreal", "name": "ue5_ddc_fill_cold", "command": ["sim"]}
    t = ue5.run_tune(spec, tune_variants(), 3, tmp_path, make=ue5.SimUnreal(ram_gb=32), log=lambda *_: None)
    s = t["summary"]
    assert s["winner"] == "workers-15" and s["variants"]["workers-15"]["took_effect"]
    assert s["variants"]["workers-13"]["workers_seen"] == 13
    assert len(t["runs"]) == 9 and (tmp_path / "runs.json").exists()
    # On 16 GB the extra workers page; the measurement, not the thread count, decides.
    t16 = ue5.run_tune(spec, tune_variants(), 3, tmp_path, make=ue5.SimUnreal(ram_gb=16), log=lambda *_: None)
    v = t16["summary"]["variants"]
    assert v["workers-15"]["runs_over_ram"] == 3 and v["workers-15"]["mean"] > v["workers-13"]["mean"]
    if t16["summary"]["winner"] is None:
        assert "RAM, not threads" in t16["summary"]["verdict"]


def test_tune_detects_override_not_applied(tmp_path):
    sim = ue5.SimUnreal()

    def ignoring(spec):                     # an engine that ignores -ini: overrides
        return sim({**spec, "ini": {}})
    t = ue5.run_tune({"name": "ue5_ddc_fill_cold"}, tune_variants(), 2, tmp_path, make=ignoring, log=lambda *_: None)
    s = t["summary"]
    assert s["winner"] is None and s["variants"]["workers-13"]["took_effect"] is False
    assert "did not take effect" in s["verdict"]
    assert "NOT APPLIED" in ue5.tune_markdown(t, simulated=True)


# ---------------------------------------------------------------- apply / revert
def test_set_ini_values_preserves_file():
    text = "; mine\n[DevOptions.Shaders]\nNumUnusedShaderCompilingThreads=6\n+Arr=x\n\n[Other]\nA=1\n"
    out = ue5.set_ini_values(text, [("devoptions.shaders", "NumUnusedShaderCompilingThreads", "3"),
                                    ("DevOptions.Shaders", "ShaderCompilerCoreCountThreshold", "64"),
                                    ("New", "K", "V")], "APEX test")
    cfg = ue5.Config()
    cfg.apply(ue5.parse_ini(out), "x")
    assert cfg.get("DevOptions.Shaders", "NumUnusedShaderCompilingThreads") == "3"
    assert cfg.get("DevOptions.Shaders", "ShaderCompilerCoreCountThreshold") == "64"
    assert cfg.get("Other", "A") == "1" and cfg.get("New", "K") == "V" and cfg.get_list("DevOptions.Shaders", "Arr") == ["x"]
    assert out.startswith("; mine\n") and out.index("ShaderCompilerCoreCountThreshold") < out.index("[Other]")


def test_apply_and_revert(tmp_path):
    st, tgt = tmp_path / "st", tmp_path / "cfg"
    tgt.mkdir()
    (tgt / "UserEngine.ini").write_text("[Core.Log]\nLogTemp=Verbose\n")
    ov = ue5.workers_overrides(13, 16)
    man = ue5.apply_overrides(st, ov, "workers-13 -7%", target_dir=tgt)
    path = str(tgt / "UserEngine.ini")
    cfg = ue5.load_config([("u", tgt / "UserEngine.ini")])
    assert cfg.get("DevOptions.Shaders", "NumUnusedShaderCompilingThreads") == "3"
    assert cfg.get("Core.Log", "LogTemp") == "Verbose" and man["files"][path]["existed"]
    assert recovery.Journal(st).open_sessions(include_persistent=True) == []      # write completed: nothing to undo
    ue5.apply_overrides(st, {"Engine:[DevOptions.Shaders]:NumUnusedShaderCompilingThreads": "2"}, "again",
                        target_dir=tgt)
    assert "Verbose" in open(json.loads((st / ue5.UE5_APPLIED).read_text())["files"][path]["original"]).read()
    (tgt / "UserEngine.ini").write_text((tgt / "UserEngine.ini").read_text() + "\n; my edit\n")
    notes = ue5.revert(st)
    assert "not touched" in notes[0] and (st / ue5.UE5_APPLIED).exists()
    notes = ue5.revert(st, force=True)
    assert (tgt / "UserEngine.ini").read_text() == "[Core.Log]\nLogTemp=Verbose\n"
    assert not (st / ue5.UE5_APPLIED).exists() and "nothing to revert" in ue5.revert(st)[0]
    ue5.apply_overrides(st, ov, "fresh", target_dir=tgt / "new")
    ue5.revert(st)
    assert not (tgt / "new" / "UserEngine.ini").exists()                        # did not exist: removed again


def test_interrupted_write_is_undone_by_recovery(tmp_path):
    st, f = tmp_path / "st", tmp_path / "UserEngine.ini"
    f.write_text("original\n")
    snap = tmp_path / "snap.ini"
    snap.write_text("original\n")
    j = recovery.Journal(st)
    sid = j.begin("ue5-config")
    j.change(sid, ue5.FILE_RESOURCE, {"path": str(f), "snapshot": str(snap)})
    f.write_text("half-writ")                # crash here: no end record
    j._append({"op": "begin", "session": "dead", "kind": "x", "pid": 999999, "boot": "other"})
    j2 = recovery.Journal(st)
    notes = recovery.replay(j2, {ue5.FILE_RESOURCE: ue5.undo_file}, log=lambda *_: None)
    assert f.read_text() == "original\n" and any("restored" in n for n in notes)


def test_scan_log(tmp_path):
    log = tmp_path / "Saved" / "Logs" / "NY.log"
    log.parent.mkdir(parents=True)
    log.write_text("LogShaderCompilers: Display: Shaders left to compile 4512\n"
                   "LogD3D12RHI: Error: GPU crashed or D3D Device Removed.\n"
                   "LogShaderCompilers: Display: Shaders left to compile 12\n"
                   "LogTexture: Texture streaming pool over budget by 120 MB\n")
    r = ue5.scan_log(log)
    assert r["max_shaders_queued"] == 4512
    assert r["counts"]["gpu_crash"] == 1 and r["counts"]["d3d12_errors"] == 1 and r["counts"]["streaming_over_budget"] == 1
    assert ue5.project_logs(tmp_path) == [log]


# ---------------------------------------------------------------- procs
def test_sampler_counts_groups():
    seq = iter([[procs.Proc("ShaderCompileWorker.exe", 1, 500)], [procs.Proc("ShaderCompileWorker", 1, 500),
                                                                  procs.Proc("shadercompileworker.EXE", 2, 700)]])
    s = procs.Sampler({"scw": ["ShaderCompileWorker"]}, probe=lambda: next(seq),
                      mem=lambda: procs.MemoryStatus(16, 4, 12, 30))
    s.sample_once()
    s.sample_once()
    g = s.result.groups["scw"]
    assert g["max"] == 2 and g["mean"] == 1.5 and g["max_rss_mb"] == 1200
    assert s.result.min_phys_avail_gb == 4 and s.result.overcommitted_samples == 0
    assert procs.memory_status().phys_total_gb      # works on this OS


# ---------------------------------------------------------------- CLI
def test_cli_ue5(setup, capsys):
    from apex.cli import main
    from apex import evidence
    root, eng, up = setup
    st = str(root / "st")
    base = ["--simulate", "--state-dir", st]
    assert main(base + ["ue5", "discover", "--project", str(up), "--engine", str(eng)]) == 0
    out = capsys.readouterr().out
    assert "5.6.1" in out and "World Partition" in out and "predicted" in out
    assert main(base + ["ue5", "audit", "--project", str(up), "--engine", str(eng), "--preset", "laptop",
                        "--out", str(root / "aud")]) == 0
    a = json.loads((root / "aud" / "audit.json").read_text())
    assert any(f["id"] == "shader-workers" for f in a["findings"])
    assert main(base + ["ue5", "suite", "--project", str(up), "--engine", str(eng), "--cold-ddc", str(root / "c"),
                        "--out", str(root / "suite.json")]) == 0
    suite = json.loads((root / "suite.json").read_text())
    assert [w["name"] for w in suite["workloads"]][:2] == ["ue5_editor_open", "ue5_ddc_fill_cold"]
    assert main(base + ["ue5", "tune", "--project", str(up), "--engine", str(eng), "--preset", "laptop",
                        "--workers", "8,13,15", "--reps", "2", "--out", str(root / "tune")]) == 0
    t = json.loads((root / "tune" / "tune.json").read_text())
    assert t["simulated"] and set(t["variants"]) == {"stock", "workers-13", "workers-15"}    # 8 = stock
    assert main(base + ["ue5", "apply", "--tune", str(root / "tune" / "tune.json")]) == 2     # simulated: refused
    assert main(base + ["ue5", "apply"]) == 1                                                # no evidence
    assert not (root / "la" / "Unreal Engine" / "Engine" / "Config" / "UserEngine.ini").exists()
    # Real (non-simulated) cold tunes on a Zen engine need --allow-zen.
    assert main(["--state-dir", st, "ue5", "tune", "--project", str(up), "--engine", str(eng), "--preset", "laptop",
                 "--workers", "13", "--cold-ddc", str(root / "c")]) == 2
    assert "--allow-zen" in capsys.readouterr().out
    kinds = [e["kind"] for e in evidence.ledger(root / "st")]
    assert kinds == ["ue5-audit", "ue5-tune"]
