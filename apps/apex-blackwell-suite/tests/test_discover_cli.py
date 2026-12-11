import json

from apex import cli
from apex.discover import _redact, analyse, discover


def test_discover_sim(backend, tmp_path):
    rep = discover(backend=backend, outdir=tmp_path, run_collector=False, cuda=False, log=lambda *_: None)
    topics = {f["topic"] for f in rep["findings"]}
    assert "silicon" in topics and "clocks" in topics
    assert any("GB207" in f["text"] for f in rep["findings"])
    assert (tmp_path / "discovery.md").exists()
    assert json.loads((tmp_path / "discovery.json").read_text())["nvml"]["identity"]["pci_device_id"] == "0x2D98"


def test_analyse_laptop_findings():
    report = {"nvml": {"identity": {"pci_device_id": "0x2D98"}, "capabilities": {}},
              "collector": {
                  "available": True,
                  "memory": {"channel_assessment": "SINGLE-CHANNEL: one SODIMM installed."},
                  "security": {"testsigning": True, "secure_boot": False},
                  "software": {"nvpwr_service": "Running"},
                  "driver_events": {"display_tdr_4101_30d": 3},
                  "lenovo_wmi": {"getters": {"LENOVO_GPU_METHOD": {
                      "GPU_Get_cTGP_PowerLimit": {"Current_cTGP_PowerLimit": 100, "Min_cTGP_PowerLimit": 55,
                                                  "Max_cTGP_PowerLimit": 115}}}},
                  "gpus": [{"ids": {"vendor_id": "0x1002"}, "current_resolution": "1920x1200@165"}]}}
    f = analyse(report)
    text = " ".join(x["text"] for x in f)
    assert "SINGLE-CHANNEL" in text
    assert "test-signing is ON" in text and "Secure Boot is OFF" in text
    assert "Nvpwrcontrol remnants" in text
    assert "cTGP headroom" in text
    assert "display driver resets" in text
    assert "AMD iGPU" in text


def test_analyse_platform_findings():
    report = {"nvml": {"identity": {"pci_device_id": "0x2D98", "memory_total_mib": 8151}, "capabilities": {}},
              "collector": {
                  "available": True,
                  "power": {"battery_status": {"PowerOnline": False}},
                  "platform": {
                      "resizable_bar": {"bar1_total_mib": 256},
                      "hags_hwschmode": 1,
                      "processor_power": {"boost_mode": {"ac": 0, "dc": 0}, "max_state_pct": {"ac": 99, "dc": 99},
                                          "epp": {"ac": 80, "dc": 80}},
                      "hvci_enabled": 1,
                      "whea_errors_30d": 2, "kernel_power_41_30d": 1,
                      "displays": [{"adapter": "AMD Radeon", "refresh_hz": 60, "max_refresh_hz": 165}],
                      "apex_state_present": True}}}
    f = analyse(report)
    text = " ".join(x["text"] for x in f)
    assert "Resizable BAR looks OFF" in text
    assert "scheduling is OFF" in text
    assert "Precision Boost is DISABLED" in text and "99%" in text and "80/100" in text
    assert "never recommends turning it off" in text
    assert "WHEA" in text and "Kernel-Power 41" in text
    assert "165 Hz" in text and "on battery" in text and "apex restore" in text
    # healthy values produce 'good' findings, not warnings
    report["collector"]["platform"] = {"resizable_bar": {"bar1_total_mib": 8192}, "hags_hwschmode": 2,
                                       "processor_power": {"boost_mode": {"ac": 2}}}
    report["collector"]["power"] = {}
    f = analyse(report)
    assert {x["level"] for x in f if x["topic"] in ("pcie", "scheduling")} == {"good"}
    assert not any(x["level"] in ("warn", "action") and x["topic"] in ("cpu", "stability") for x in f)


def test_redaction():
    d = _redact({"uuid": "GPU-123", "a": [{"serial": "X1"}], "name": "keep", "serial": None})
    assert d == {"uuid": "REDACTED", "a": [{"serial": "REDACTED"}], "name": "keep", "serial": None}


def base(tmp_path):
    return ["--simulate", "--state-dir", str(tmp_path / "state"), "-y"]


def test_cli_apply_hold_restores(tmp_path, capsys):
    assert cli.main(base(tmp_path) + ["apply", "--core", "100", "--mem", "500", "--duration", "2"]) == 0
    out = capsys.readouterr().out
    assert "core offset -> +100" in out


def test_cli_rejects_unsafe(tmp_path, capsys):
    assert cli.main(base(tmp_path) + ["apply", "--core", "600"]) == 2
    assert cli.main(base(tmp_path) + ["apply", "--power", "140"]) == 2
    assert "fixed by firmware" in capsys.readouterr().out


def test_cli_keep_status_restore(tmp_path, capsys):
    # each CLI call builds a fresh simulated GPU, so check the files the CLI writes
    assert cli.main(base(tmp_path) + ["apply", "--mem", "750", "--keep"]) == 0
    kept = tmp_path / "state" / cli.KEPT_FILE
    assert kept.exists() and json.loads(kept.read_text())["profile"]["mem_offset_mhz"] == 750
    assert not (tmp_path / "state" / "applied_marker.json").exists()
    assert cli.main(base(tmp_path) + ["status"]) == 0
    assert '"kept_profile"' in capsys.readouterr().out
    assert cli.main(base(tmp_path) + ["restore"]) == 0
    assert not kept.exists()


def test_cli_confirmation_required(tmp_path, monkeypatch):
    monkeypatch.setattr("builtins.input", lambda *_: "n")
    args = ["--simulate", "--state-dir", str(tmp_path / "s"), "apply", "--core", "50", "--duration", "1"]
    assert cli.main(args) == 1


def test_cli_bench_and_research(tmp_path):
    assert cli.main(base(tmp_path) + ["bench", "--fma", "3", "--bw", "2", "--out", str(tmp_path / "b")]) == 0
    assert json.loads((tmp_path / "b" / "bench.json").read_text())["workloads"]
    plan = {"repeats": 1, "warmup_s": 2, "cooldown_s": 2,
            "workloads": [{"type": "fma", "seconds": 4}],
            "profiles": [{"name": "m", "mem_offset_mhz": 250}]}
    (tmp_path / "plan.json").write_text(json.dumps(plan))
    assert cli.main(base(tmp_path) + ["research", "--plan", str(tmp_path / "plan.json"),
                                      "--out", str(tmp_path / "r")]) == 0
    assert (tmp_path / "r" / "report.md").exists()


def test_cli_discover_sim(tmp_path):
    assert cli.main(["--simulate", "discover", "--out", str(tmp_path / "d"), "--no-cuda"]) == 0
    assert (tmp_path / "d" / "discovery.json").exists()
