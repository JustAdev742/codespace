import json
import os

from apex import director, procs, recovery


def make(resolutions=None, **kw):
    calls = []
    res = resolutions or {"max_ue5": ("ue5_dev", "measured", "r"), "max_render": ("render", "measured", "r"),
                          "max_gaming": ("gaming_cool", "measured", "r"), "max_ai": ("ai", "default", "none yet")}
    d = director.Director(director.DEFAULT_RULES + [director.Rule("Game.exe", "max_gaming", 40)],
                          resolve=lambda g: res[g], apply=lambda p: calls.append(("apply", p)),
                          restore=lambda: calls.append(("restore",)), **kw)
    return d, calls


def run(d, seq, t0=0.0, **kw):
    for i, running in enumerate(seq):
        d.step(set(running), t0 + i, **kw)


def test_hysteresis_enter_and_exit():
    d, calls = make(enter_polls=2, exit_polls=3)
    run(d, [["UnrealEditor.exe"]])
    assert calls == [] and d.current_profile is None              # seen once: not yet
    run(d, [["UnrealEditor.exe"]], 1)
    assert calls == [("apply", "ue5_dev")] and d.current_goal == "max_ue5"
    run(d, [[], ["ShaderCompileWorker.exe"], [], []], 2)          # flicker during a build: held
    assert calls == [("apply", "ue5_dev")]
    run(d, [[], [], []], 6)
    assert calls[-1] == ("restore",) and d.current_profile is None and d.current_goal is None


def test_priority_and_switch():
    d, calls = make(enter_polls=1)
    run(d, [["blender.exe"]])
    assert d.current_profile == "render"
    run(d, [["blender.exe", "Game.exe"]], 1)                     # game outranks Blender
    assert calls == [("apply", "render"), ("restore",), ("apply", "gaming_cool")]


def test_unmeasured_goal_stays_stock_unless_allowed():
    d, calls = make(enter_polls=1)
    run(d, [["llama-server.exe"]])
    assert calls == [] and d.current_goal == "max_ai" and d.events[-1].kind == "skip"
    d2, calls2 = make(enter_polls=1, allow_unmeasured=True)
    run(d2, [["llama-server"]])
    assert calls2 == [("apply", "ai")]
    d3, calls3 = make({"max_render": ("stock", "stock-best", "stock measured best")}, enter_polls=1)
    run(d3, [["blender"]])
    assert calls3 == []                                          # measured: stock is best


def test_steps_aside_for_experiments_and_heat():
    d, calls = make(enter_polls=1, cooldown_s=10)
    run(d, [["UnrealEditor"]])
    run(d, [["UnrealEditor"]], 1, busy=True)
    assert calls[-1] == ("restore",) and d.events[-1].kind == "pause"
    run(d, [["UnrealEditor"]], 2, busy=True)
    assert calls.count(("restore",)) == 1                        # once, not every poll
    run(d, [["UnrealEditor"]], 3)
    assert calls[-1] == ("apply", "ue5_dev")                     # resumed
    run(d, [["UnrealEditor"]], 4, hot=True)
    assert calls[-1] == ("restore",)
    run(d, [["UnrealEditor"]] * 5, 5)
    assert calls[-1] == ("restore",)                             # still cooling down
    run(d, [["UnrealEditor"]], 15)
    assert calls[-1] == ("apply", "ue5_dev")


def test_failed_apply_leaves_stock():
    def boom(p):
        raise ValueError("rejected by controller")
    calls = []
    d = director.Director(director.DEFAULT_RULES, resolve=lambda g: ("render", "measured", ""), apply=boom,
                          restore=lambda: calls.append("restore"), enter_polls=1)
    d.step({"blender"}, 0)
    assert d.current_profile is None and calls == ["restore"] and "could not be applied" in d.events[-1].detail


def test_rules_roundtrip(tmp_path):
    assert director.load_rules(tmp_path)[0].process == "UnrealEditor"
    director.save_rules(tmp_path, [director.Rule("X.exe", "max_gaming", 50)])
    assert director.load_rules(tmp_path) == [director.Rule("X.exe", "max_gaming", 50)]


def test_run_loop_restores_and_writes_state(tmp_path):
    d, calls = make(enter_polls=1)
    clock = iter(range(100))
    logs = []
    director.run_loop(d, tmp_path, probe=lambda: [procs.Proc("blender.exe", 1, 10)], interval=0, duration=3,
                      sleep=lambda s: None, clock=lambda: next(clock), log=logs.append, busy=lambda: False)
    assert calls == [("apply", "render"), ("restore",)]
    st = director.read_state(tmp_path)
    assert st["profile"] == "stock" and st["running"] is False       # final state: stopped
    assert any("apply" in m for m in logs) and any("optimiser stopped" in m for m in logs)


def test_other_apex_active(tmp_path):
    j = recovery.Journal(tmp_path)
    assert not director.other_apex_active(tmp_path)
    j._append({"op": "begin", "session": "a", "kind": "experiment", "pid": os.getppid(), "boot": recovery.boot_id(),
               "persistent": False})
    assert director.other_apex_active(tmp_path)                    # a live process holds a session
    j.end("a")
    from apex.controller import Controller
    (tmp_path / Controller.MARKER_FILE).write_text(json.dumps({"pid": 99999999, "boot": recovery.boot_id()}))
    assert not director.other_apex_active(tmp_path)                # dead pid: not busy


def test_cli_auto(tmp_path, capsys):
    from apex.cli import main
    st = str(tmp_path / "st")
    base = ["--simulate", "--state-dir", st]
    assert main(base + ["auto", "add", "Game.exe", "max_gaming"]) == 0
    assert main(base + ["auto", "add", "Game.exe", "nope"]) == 2
    capsys.readouterr()
    assert main(base + ["auto", "rules"]) == 0
    out = capsys.readouterr().out
    assert "| Game.exe | max_gaming | 40 | gaming | default |" in out
    assert main(base + ["auto", "run", "--interval", "0.05", "--duration", "0.2"]) == 0
    assert main(base + ["auto", "status"]) == 0
    assert "stopped - goal none, profile stock" in capsys.readouterr().out
    assert main(base + ["auto", "remove", "Game.exe"]) == 0
