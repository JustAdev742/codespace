import os
import subprocess
import sys
import time

from apex import recovery
from apex.cpu_policy import BALANCED, RESOURCE, CpuPolicy, CpuPolicyManager, FakePowercfg
from apex.recovery import Journal, replay


def test_journal_open_sessions_and_torn_line(tmp_path):
    j = Journal(tmp_path)
    a = j.begin("a")
    j.change(a, "r", {"x": 1})
    b = j.begin("b", persistent=True)
    j.change(b, "r", {"x": 2})
    c = j.begin("c")
    j.end(c)
    with j.path.open("a") as fh:
        fh.write('{"op": "chan')          # power loss mid-write
    assert [s["session"] for s in j.open_sessions()] == [a]
    assert {s["session"] for s in j.open_sessions(include_persistent=True)} == {a, b}


def test_replay_undoes_in_reverse_and_keeps_failures_open(tmp_path):
    j = Journal(tmp_path)
    sid = j.begin("exp")
    j.change(sid, "ok", {"n": 1})
    j.change(sid, "ok", {"n": 2})
    done = []
    replay(j, {"ok": lambda u, same: done.append((u["n"], same)) or "fine"}, log=lambda *_: None)
    assert done == [(2, True), (1, True)]
    assert j.open_sessions() == []

    sid = j.begin("bad")
    j.change(sid, "boom", {})

    def boom(u, same):
        raise OSError("no")
    notes = replay(j, {"boom": boom}, log=lambda *_: None)
    assert any("FAILED" in n for n in notes)
    assert [s["session"] for s in j.open_sessions()] == [sid]     # retried next time


def test_replay_reports_other_boot(tmp_path, monkeypatch):
    j = Journal(tmp_path)
    monkeypatch.setattr(recovery, "boot_id", lambda: "boot-1")
    sid = j.begin("x")
    j.change(sid, "r", {})
    monkeypatch.setattr(recovery, "boot_id", lambda: "boot-2")
    seen = []
    replay(j, {"r": lambda u, same: seen.append(same) or "ok"}, log=lambda *_: None)
    assert seen == [False]


def test_compact_keeps_open_sessions(tmp_path):
    j = Journal(tmp_path)
    keep = j.begin("open")
    for _ in range(50):
        s = j.begin("closed")
        j.end(s)
    j.compact(keep_last=10)
    assert [s["session"] for s in j.open_sessions()] == [keep]
    assert len(j.entries()) <= 11


def test_watch_recovers_when_parent_dies(tmp_path):
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(0.3)"])
    hit = []
    assert recovery.watch(child.pid, lambda: hit.append(1), poll=0.05) == "recovered"
    assert hit == [1]


def test_watch_released_by_stop_file(tmp_path):
    stop = tmp_path / "release"
    stop.write_text("")
    assert recovery.watch(os.getpid(), lambda: None, poll=0.05, stop_file=stop) == "released"
    assert not stop.exists()


def test_watchdog_process_restores_power_scheme_after_kill(tmp_path):
    """End to end: a process applies a CPU policy and is killed (no handlers run);
    the detached watchdog notices and replays the journal."""
    state = tmp_path / "state"
    fake_file = state / "fake_powercfg.json"
    script = tmp_path / "victim.py"
    script.write_text(
        "import sys, time\n"
        f"sys.path.insert(0, {recovery.PACKAGE_PARENT!r})\n"
        "from apex.recovery import Journal, spawn_watchdog\n"
        "from apex.cpu_policy import CpuPolicy, CpuPolicyManager, FakePowercfg\n"
        f"state = {str(state)!r}\n"
        f"m = CpuPolicyManager(Journal(state), runner=FakePowercfg({str(fake_file)!r}), log=lambda *_: None)\n"
        "m.apply(CpuPolicy(max_state_pct=99), 'victim')\n"
        "spawn_watchdog(state, ['--simulate'])\n"
        "print('ready', flush=True)\n"
        "time.sleep(60)\n")
    p = subprocess.Popen([sys.executable, str(script)], stdout=subprocess.PIPE, text=True)
    assert p.stdout.readline().strip() == "ready"
    assert FakePowercfg(str(fake_file)).active_values()["PROCTHROTTLEMAX"] == 99
    time.sleep(0.5)
    p.kill()
    p.wait()
    deadline = time.time() + 20
    while time.time() < deadline and Journal(state).open_sessions():
        time.sleep(0.2)
    assert Journal(state).open_sessions() == []
    fake = FakePowercfg(str(fake_file))
    assert fake.active_values()["PROCTHROTTLEMAX"] == 100
    fake._load()
    assert list(fake.schemes) == [BALANCED]


def test_task_launcher_and_schtasks_args(tmp_path):
    launcher = recovery.write_task_launcher(tmp_path)
    text = launcher.read_text()
    assert "recover" in text and recovery.PACKAGE_PARENT in text
    compile(text, str(launcher), "exec")
    args = recovery.schtasks_args("install", launcher, python_exe=r"C:\Python\python.exe")
    assert "/SC" in args and "ONLOGON" in args
    tr = args[args.index("/TR") + 1]
    assert str(launcher) in tr and len(tr) < 261
    assert recovery.schtasks_args("uninstall")[-3:] == ["/TN", recovery.TASK_NAME, "/F"]


# ------------------------------------------------------------- CPU policy
def mgr(tmp_path):
    fake = FakePowercfg()
    return fake, CpuPolicyManager(Journal(tmp_path), runner=fake, log=lambda *_: None)


def test_cpu_policy_apply_and_restore(tmp_path):
    fake, m = mgr(tmp_path)
    m.apply(CpuPolicy(max_state_pct=99, boost_mode=0, epp=60), "gaming-cool")
    assert fake.active_values()["PROCTHROTTLEMAX"] == 99
    assert m.schemes()[m.active()] == "APEX gaming-cool"
    assert fake.schemes[BALANCED]["values"]["PROCTHROTTLEMAX"] == 100      # original untouched
    m.restore()
    assert m.active() == BALANCED
    assert list(m.schemes()) == [BALANCED]
    assert m.journal.open_sessions(include_persistent=True) == []


def test_cpu_policy_refuses_stacking_and_bad_values(tmp_path):
    _, m = mgr(tmp_path)
    try:
        m.apply(CpuPolicy(boost_mode=9), "x")
        raise AssertionError("expected ValueError")
    except ValueError:
        pass
    m.apply(CpuPolicy(boost_mode=0), "a")
    try:
        m.apply(CpuPolicy(boost_mode=2), "b")
        raise AssertionError("expected OSError")
    except OSError:
        pass


def test_cpu_policy_failure_midway_is_undone(tmp_path):
    fake, m = mgr(tmp_path)
    real = fake.__call__

    def flaky(args):
        if args[0] == "/setactive":
            return 1, "access denied"
        return real(args)
    m.run = flaky
    try:
        m.apply(CpuPolicy(max_state_pct=99), "x")
        raise AssertionError("expected failure")
    except OSError:
        pass
    m.run = fake
    assert list(m.schemes()) == [BALANCED]
    assert m.journal.open_sessions() == []


def test_cpu_policy_survives_crash_via_replay_and_orphans(tmp_path):
    fake, m = mgr(tmp_path)
    m.apply(CpuPolicy(max_state_pct=99), "kept", persistent=True)
    # new process after a crash: replay without persistent keeps a kept profile
    m2 = CpuPolicyManager(Journal(tmp_path), runner=fake, log=lambda *_: None)
    replay(m2.journal, {RESOURCE: m2.undo}, log=lambda *_: None)
    assert m2.schemes()[m2.active()] == "APEX kept"
    replay(m2.journal, {RESOURCE: m2.undo}, log=lambda *_: None, include_persistent=True)
    assert m2.active() == BALANCED
    # state folder lost: an APEX scheme nobody remembers is cleaned up
    m.apply(CpuPolicy(max_state_pct=99), "lost")
    m3 = CpuPolicyManager(Journal(tmp_path / "fresh"), runner=fake, log=lambda *_: None)
    notes = m3.cleanup_orphans()
    assert m3.active() == BALANCED and len(notes) == 2


def test_read_parses_ac_dc_values(tmp_path):
    fake, m = mgr(tmp_path)
    vals = m.read()
    assert vals == {"max_state_pct": 100, "min_state_pct": 5, "boost_mode": 2, "epp": 33}


def test_journal_append_after_torn_line(tmp_path):
    from apex.recovery import Journal
    j = Journal(tmp_path)
    sid = j.begin("x", persistent=False)
    with open(j.path, "a") as fh:
        fh.write('{"torn": ')                      # power cut mid-write
    j.change(sid, "res", {"a": 1})
    assert any(e.get("resource") == "res" for e in j.entries())
