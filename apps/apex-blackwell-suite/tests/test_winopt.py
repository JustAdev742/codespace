"""Windows audit (pure analysis of gathered facts) and reversible per-user registry writes."""
import pytest

from apex import recovery, winopt
from apex.winopt import DX_GLOBAL, GAMEBAR, GPU_PREFS, HKCU, HKLM, REG_DWORD, REG_SZ, FakeReg

UE = r"C:\Program Files\Epic Games\UE_5.6\Engine\Binaries\Win64\UnrealEditor.exe"


def ids(fs):
    return {f.id: f for f in fs}


def test_audit_findings():
    facts = {"windows": True, "on_ac": True, "lenovo_mode": 2, "overlay": "00000000-0000-0000-0000-000000000000",
             "game_mode": 0, "hags": 1, "dx_global": "VRROptimizeEnable=0;", "gpu_prefs": {},
             "apps": [UE], "gpu": {"display_active": 0, "display_mode": 0, "bar1_total_mib": 256,
                                   "memory_total_mib": 8151},
             "memory": {"phys_total_gb": 15.2, "phys_avail_gb": 0.9, "commit_used_gb": 20, "commit_limit_gb": 22},
             "processes": [{"name": "UnrealEditor", "rss_mb": 9000}], "pagefile": {"automatic": False, "files": []},
             "memory_compression": False, "amd_drivers": [{"DeviceName": "AMD GPIO Controller"}],
             "cpu_hogs": [{"name": "MsMpEng", "cpu_pct": 6.0}, {"name": "SomeUpdater", "cpu_pct": 9.0},
                          {"name": "Idle", "cpu_pct": 80}]}
    f = ids(winopt.audit(facts))
    assert f["lenovo-mode"].severity == "medium" and "Balanced" in f["lenovo-mode"].title
    assert f["game-mode"].apex_can_apply == "game-mode"
    assert f["hags"].apex_can_apply is None                     # admin + reboot: left to the user
    assert f["windowed-opt"].apex_can_apply == "windowed-opt"
    assert "hybrid-display" in f and f["rebar"].severity == "medium"
    assert f[f"gpu-pref:{UE}"].severity == "medium"             # hybrid mode makes the preference matter more
    assert f["memory-pressure"].severity == "high" and f["pagefile"].severity == "high"
    assert "amd-ppm" in f and "memory-compression" in f
    bg = f["background-cpu"]
    assert "never disable" in bg.detail and "SomeUpdater" in bg.detail and "Idle" not in bg.detail
    assert winopt.audit(facts)[0].severity == "high"            # sorted by severity
    md = winopt.audit_markdown(winopt.audit(facts), facts)
    assert "apex windows apply game-mode" in md and "never disables security" in md


def test_quiet_when_all_good():
    facts = {"windows": True, "on_ac": True, "lenovo_mode": 3, "overlay": "ded574b5-45a0-4f42-8737-46345c09c238",
             "game_mode": None, "hags": 2, "dx_global": "SwapEffectUpgradeEnable=1;", "apps": [UE],
             "gpu_prefs": {UE: "GpuPreference=2;"}, "gpu": {"display_active": 1, "bar1_total_mib": 8192,
                                                            "memory_total_mib": 8151},
             "memory": {"phys_total_gb": 15.2, "phys_avail_gb": 8}, "amd_drivers": [{"DeviceName": "AMD PPM Provisioning File Driver"}]}
    fs = winopt.audit(facts)
    assert {f.severity for f in fs} == {"info"}
    assert winopt.audit({"on_ac": False})[0].id == "battery"


def test_apply_revert_roundtrip(tmp_path):
    reg = FakeReg({(HKCU, GPU_PREFS): {DX_GLOBAL: ("VRROptimizeEnable=0;", REG_SZ)}})
    j = recovery.Journal(tmp_path)
    done = winopt.apply_ops(tmp_path, ["game-mode", "windowed-opt", f"gpu-pref:{UE}"], reg=reg, journal=j)
    assert all(d["changed"] for d in done)
    assert reg.get(HKCU, GAMEBAR, "AutoGameModeEnabled") == (1, REG_DWORD)
    assert reg.get(HKCU, GPU_PREFS, DX_GLOBAL)[0] == "VRROptimizeEnable=0;SwapEffectUpgradeEnable=1;"  # kept
    assert reg.get(HKCU, GPU_PREFS, UE)[0] == "GpuPreference=2;"
    assert not j.open_sessions()                                # each write closed its journal session
    again = winopt.apply_ops(tmp_path, ["game-mode"], reg=reg, journal=j)
    assert again[0]["changed"] is False
    notes = winopt.revert(tmp_path, reg=reg)
    assert len(notes) == 3
    assert reg.get(HKCU, GAMEBAR, "AutoGameModeEnabled") is None           # did not exist before
    assert reg.get(HKCU, GPU_PREFS, DX_GLOBAL)[0] == "VRROptimizeEnable=0;"
    assert reg.get(HKCU, GPU_PREFS, UE) is None
    assert winopt.applied(tmp_path) == {}


def test_revert_respects_later_user_changes(tmp_path):
    reg = FakeReg()
    winopt.apply_ops(tmp_path, ["game-mode"], reg=reg, journal=recovery.Journal(tmp_path))
    reg.set(HKCU, GAMEBAR, "AutoGameModeEnabled", 0, REG_DWORD)           # the user turned it off later
    notes = winopt.revert(tmp_path, reg=reg)
    assert "left alone" in notes[0] and reg.get(HKCU, GAMEBAR, "AutoGameModeEnabled")[0] == 0
    winopt.revert(tmp_path, reg=reg, force=True)
    assert reg.get(HKCU, GAMEBAR, "AutoGameModeEnabled") is None


def test_crash_mid_write_is_undone_by_replay(tmp_path):
    reg = FakeReg({(HKCU, GAMEBAR): {"AutoGameModeEnabled": (0, REG_DWORD)}})
    j = recovery.Journal(tmp_path)
    sid = j.begin("win-registry")                               # what apply_ops does, minus end(): a crash
    j.change(sid, winopt.RESOURCE, {"hive": HKCU, "path": GAMEBAR, "name": "AutoGameModeEnabled", "previous": 0,
                                    "type": REG_DWORD}, "game-mode")
    reg.set(HKCU, GAMEBAR, "AutoGameModeEnabled", 1, REG_DWORD)
    assert j.open_sessions()
    notes = recovery.replay(j, {winopt.RESOURCE: lambda u, same: winopt.undo_registry(u, same, reg=reg)},
                            log=lambda *_: None)
    assert any("restored" in n for n in notes)
    assert reg.get(HKCU, GAMEBAR, "AutoGameModeEnabled")[0] == 0
    assert not j.open_sessions()


def test_only_hkcu_and_programs():
    reg = FakeReg()
    with pytest.raises(PermissionError):
        reg.set(HKLM, r"SYSTEM\x", "HwSchMode", 2, REG_DWORD)
    with pytest.raises(ValueError):
        winopt.plan_op("gpu-pref:C:/notes.txt", reg)
    with pytest.raises(ValueError):
        winopt.plan_op("disable-defender", reg)


def test_store_python_is_refused(monkeypatch, tmp_path):
    from apex import ue5, winsys
    assert winsys.store_python(r"C:\Program Files\WindowsApps\PythonSoftwareFoundation.Python.3.12_3.12.2032.0_x64__qbz5n2kfra8p0")
    assert not winsys.store_python(r"C:\Users\me\AppData\Local\Programs\Python\Python313")
    assert not winsys.store_python("/usr")
    monkeypatch.setattr(winsys, "store_python", lambda prefix=None: True)
    with pytest.raises(winsys.StorePythonError):
        winopt.apply_ops(tmp_path, ["game-mode"])
    with pytest.raises(winsys.StorePythonError):
        ue5.apply_overrides(tmp_path, {"Engine:[/Script/Engine.RendererSettings]:r.Foo": "1"}, "t")
    assert not (tmp_path / winopt.APPLIED).exists()
    # an explicit registry or folder (tests, simulation) is not the Store sandbox question
    winopt.apply_ops(tmp_path, ["game-mode"], reg=winopt.FakeReg())
