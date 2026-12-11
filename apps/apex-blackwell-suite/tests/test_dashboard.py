import http.client
import json
import time

import pytest

from apex.dashboard.server import Dashboard, limiter_of
from apex.sim import SimBackend, SimGpu


@pytest.fixture
def dash():
    g = SimGpu()
    restored = []
    d = Dashboard(SimBackend(g), state_fn=lambda: {"identity": {"name": "sim"}},
                  restore_fn=lambda: restored.append(1) or ["ok: restored"], sim_gpu=g, interval=0.05).start()
    d.restored = restored
    time.sleep(0.3)
    yield d
    d.stop()


def req(d, method, path, headers=None, host=None):
    c = http.client.HTTPConnection("127.0.0.1", d.port, timeout=5)
    h = {"Host": host or f"127.0.0.1:{d.port}", **(headers or {})}
    c.request(method, path, headers=h)
    r = c.getresponse()
    body = r.read()
    c.close()
    return r.status, body, r


def test_page_and_api_need_token(dash):
    assert req(dash, "GET", "/")[0] == 403
    st, body, r = req(dash, "GET", f"/?t={dash.token}")
    assert st == 200 and b"APEX Blackwell" in body
    assert "default-src 'self'" in r.getheader("Content-Security-Policy")
    assert req(dash, "GET", "/api/state")[0] == 403
    st, body, _ = req(dash, "GET", "/api/state", {"X-APEX-Token": dash.token})
    assert st == 200 and json.loads(body)["identity"]["name"] == "sim"
    assert req(dash, "GET", "/static/app.js")[0] == 200
    assert req(dash, "GET", "/static/../server.py")[0] == 404


def test_dns_rebinding_host_is_refused(dash):
    assert req(dash, "GET", f"/?t={dash.token}", host="evil.example:80")[0] == 421
    assert req(dash, "POST", "/api/restore", {"X-APEX-Token": dash.token}, host="evil.example")[0] == 421


def test_history_has_telemetry(dash):
    st, body, _ = req(dash, "GET", f"/api/history?t={dash.token}")
    rows = json.loads(body)
    assert st == 200 and rows and {"gpu_clock", "gpu_power", "cpu_power", "limiter"} <= rows[-1].keys()


def test_restore_needs_post_and_header_token(dash):
    assert req(dash, "POST", f"/api/restore?t={dash.token}")[0] == 403        # query token is not enough
    assert dash.restored == []
    st, body, _ = req(dash, "POST", "/api/restore", {"X-APEX-Token": dash.token})
    assert st == 200 and json.loads(body)["ok"] and dash.restored == [1]


def test_stream_sends_events(dash):
    c = http.client.HTTPConnection("127.0.0.1", dash.port, timeout=5)
    c.request("GET", f"/api/stream?t={dash.token}&since=0", headers={"Host": f"127.0.0.1:{dash.port}"})
    r = c.getresponse()
    assert r.getheader("Content-Type") == "text/event-stream"
    line = b""
    while not line.startswith(b"data: "):
        line = r.fp.readline()
    rows = json.loads(line[6:])
    assert rows[0]["seq"] >= 1
    c.close()


def test_limiter_status_roles():
    assert limiter_of(["sw_power_cap"], 99) == ("warning", "Power limit")
    assert limiter_of(["sw_thermal", "sw_power_cap"], 99)[0] == "serious"
    assert limiter_of([], 99)[0] == "good"
    assert limiter_of([], 10)[0] == "neutral"


def test_latest_results_newest_per_kind(tmp_path):
    from apex import cli, evidence
    assert cli.latest_results(tmp_path) == []                       # no ledger yet
    evidence.ledger_append(tmp_path, "lab", tmp_path / "a.json", {"label": "old"})
    evidence.ledger_append(tmp_path, "report", tmp_path / "r.json", {"tie": 3, "laptop_wins": 2})
    evidence.ledger_append(tmp_path, "lab", tmp_path / "b.json", {"label": "new", "skipped": None})
    evidence.ledger_append(tmp_path, "something-else", None, {"x": 1})
    rows = {r["kind"]: r for r in cli.latest_results(tmp_path)}
    assert set(rows) == {"Lab run", "Desktop-replacement report"}
    assert rows["Lab run"]["path"].endswith("b.json") and rows["Lab run"]["summary"] == "label: new"
    assert rows["Desktop-replacement report"]["summary"] == "tie: 3, laptop wins: 2"
