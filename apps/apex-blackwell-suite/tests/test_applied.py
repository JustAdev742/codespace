import json

from apex import applied, cli
from apex.backend import GpuState
from apex.recovery import Journal


class FakeBackend:
    def __init__(self, state):
        self._s = state

    def state(self):
        return self._s


def test_nothing_applied(tmp_path):
    assert applied.collect(tmp_path, task_query=lambda: 1) == []
    assert "Nothing applied" in applied.markdown([])


def test_state_folder_items(tmp_path):
    (tmp_path / "kept_profile.json").write_text(json.dumps({"profile": {"name": "gaming"}}))
    (tmp_path / "applied_marker.json").write_text("{}")
    (tmp_path / "win_applied.json").write_text(json.dumps({"values": {
        r"HKCU\Software\Microsoft\GameBar\AutoGameModeEnabled": {"op": "game-mode", "previous": 0, "written": 1}}}))
    (tmp_path / "ue5_applied.json").write_text(json.dumps({"files": {r"C:\u\UserEngine.ini": {}}}))
    j = Journal(tmp_path)
    sid = j.begin("cpu-profile")
    j.change(sid, "cpu_scheme", {"created": "x"}, "scheme")       # begin without end: interrupted
    items = applied.collect(tmp_path, journal=j, task_query=lambda: 0)
    got = {(i.area, i.kind, i.undo) for i in items}
    assert ("GPU", "setting", "apex restore") in got
    assert ("GPU", "pending", "apex recover") in got
    assert ("Recovery", "pending", "apex recover") in got
    assert ("Windows", "setting", "apex windows revert") in got
    assert ("UE5", "setting", "apex ue5 revert") in got
    assert ("Recovery", "installed", "apex recovery uninstall") in got
    win = next(i for i in items if i.area == "Windows")
    assert "game-mode" in win.what and "1" in win.what and "was 0" in win.what


def test_live_gpu_differs_from_stock(tmp_path):
    stock = GpuState(0, 0, 115.0)
    assert applied.gpu_items(tmp_path, FakeBackend(GpuState(0, 0, 115.0)), stock) == []
    items = applied.gpu_items(tmp_path, FakeBackend(GpuState(150, 500, 115.0)), stock)
    assert len(items) == 1 and "+150" in items[0].what and "+500" in items[0].what
    # a kept profile already explains the offsets: one item, not two
    (tmp_path / "kept_profile.json").write_text(json.dumps({"profile": {"name": "max"}}))
    assert len(applied.gpu_items(tmp_path, FakeBackend(GpuState(150, 500, 115.0)), stock)) == 1


def test_cli_exit_codes_follow_apply_and_restore(tmp_path, capsys):
    base = ["--simulate", "--state-dir", str(tmp_path), "--yes"]
    assert cli.main(base + ["applied"]) == 0
    assert cli.main(base + ["profile", "apply", "max", "--keep"]) == 0
    assert cli.main(base + ["applied", "--json"]) == 3
    out = capsys.readouterr().out
    rows = json.loads(out[out.index('{\n  "applied"'):])["applied"]
    assert {r["area"] for r in rows} == {"GPU", "CPU"}
    assert cli.main(base + ["restore"]) == 0
    assert cli.main(base + ["applied"]) == 0


def test_hidden_logon_task_is_inferred_from_launcher(tmp_path):
    from apex import recovery
    assert applied.task_items(lambda: 1, tmp_path, admin=False) == []
    (tmp_path / recovery.LAUNCHER).write_text("x")
    items = applied.task_items(lambda: 1, tmp_path, admin=False)
    assert len(items) == 1 and "probably installed" in items[0].what
    assert applied.task_items(lambda: 1, tmp_path, admin=True) == []      # an admin query is authoritative
    assert "probably" not in applied.task_items(lambda: 0, tmp_path, admin=False)[0].what
