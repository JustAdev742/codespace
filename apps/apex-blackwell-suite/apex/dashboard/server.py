"""Component 6: diagnostic dashboard - a local web page, no installs, no internet.

``apex dashboard`` starts a server on 127.0.0.1 only, with a random token in the
URL it prints. The page streams telemetry (Server-Sent Events) and can do exactly
one thing besides display: **restore stock** (GPU offsets and the APEX power
scheme), which only ever moves the machine back to its defaults.

Security: bound to loopback; every API call needs the token; the Host header must
be the loopback address it was served on (stops DNS-rebinding pages); the restore
endpoint is POST-only and also needs the token in a header, so a cross-site form
cannot trigger it; static files are served from this package only.
"""

from __future__ import annotations

import json
import secrets
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from ..backend import decode_reasons
from ..telemetry import classify_limiter, summarize

STATIC = Path(__file__).resolve().parent / "static"
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml"}

LIMITER_STATUS = {          # NVML reason -> (status role, label)
    "sw_thermal": ("serious", "Thermal limit"), "hw_thermal": ("critical", "Hardware thermal limit"),
    "hw_slowdown": ("critical", "Hardware slowdown"), "hw_power_brake": ("critical", "Power brake (EC/adapter)"),
    "sw_power_cap": ("warning", "Power limit"),
}


def limiter_of(reasons: list[str], util: float | None) -> tuple[str, str]:
    for key in ("hw_power_brake", "hw_slowdown", "hw_thermal", "sw_thermal", "sw_power_cap"):
        if key in reasons:
            return LIMITER_STATUS[key]
    if util is not None and util < 50:
        return "neutral", "Light load"
    return "good", "No limiter (V/F curve)"


class Sampler:
    """Collects one sample per second into a ring buffer and fans it out to listeners."""

    def __init__(self, backend, extra_sources=(), interval: float = 1.0, history: int = 900,
                 sim_gpu=None, info_fn=None):
        self.backend, self.extra_sources, self.interval = backend, list(extra_sources), interval
        self.buf: deque = deque(maxlen=history)
        self.cond = threading.Condition()
        self.seq = 0
        self.sim_gpu = sim_gpu
        self.info_fn = info_fn or (lambda: {})
        self._stop = threading.Event()
        self._t0 = time.time()
        self.thread = threading.Thread(target=self._loop, name="apex-dashboard-sampler", daemon=True)

    def start(self) -> "Sampler":
        self.thread.start()
        return self

    def stop(self) -> None:
        self._stop.set()
        with self.cond:
            self.cond.notify_all()

    def _sim_step(self) -> None:
        """Demo load for --simulate: a game with menus, a render, and idle spells."""
        g = self.sim_gpu
        k = int(time.time() - self._t0)
        phase = (k // 40) % 4
        act, cpu = [(1.0, 0.55), (0.25, 0.15), (1.0, 0.95), (0.03, 0.05)][phase]
        g.cpu_load = cpu
        g.run(self.interval, activity=act)

    def collect(self) -> dict:
        if self.sim_gpu is not None:
            self._sim_step()
        s = self.backend.sample()
        for src in self.extra_sources:
            try:
                s.extra.update(src() or {})
            except Exception:  # noqa: BLE001 - optional sources
                pass
        reasons = decode_reasons(s.reasons)
        role, label = limiter_of(reasons, s.util_gpu_pct)
        x = s.extra
        row = {"t": round(time.time(), 2), "gpu_clock": s.gpu_clock_mhz, "mem_clock": s.mem_clock_mhz,
               "gpu_power": s.power_w, "power_limit": s.power_limit_w, "gpu_temp": s.temp_c,
               "gpu_util": s.util_gpu_pct, "vram_used": s.mem_used_mib, "pstate": s.pstate,
               "reasons": reasons, "limiter_role": role, "limiter": label,
               "gpu_hotspot": x.get("gpu_hotspot_c"),
               "cpu_temp": x.get("cpu_temp_c", x.get("cpu_tctl_c")),
               "cpu_power": x.get("cpu_package_w", x.get("cpu_ppt_w")),
               "cpu_clock": x.get("cpu_eff_clock_mhz"), "cpu_util": x.get("cpu_util_pct"),
               "cpu_core_max": x.get("cpu_max_core_util_pct"),
               "ram_used": x.get("ram_used_mib"), "ram_total": x.get("ram_total_mib"),
               "fan_pct": s.fan_pct}
        return row

    def _loop(self) -> None:
        while not self._stop.is_set():
            t0 = time.monotonic()
            try:
                row = self.collect()
            except Exception as e:  # noqa: BLE001 - keep the page alive, show the error
                row = {"t": round(time.time(), 2), "error": str(e)[:200]}
            with self.cond:
                self.seq += 1
                row["seq"] = self.seq
                self.buf.append(row)
                self.cond.notify_all()
            self._stop.wait(max(0.0, self.interval - (time.monotonic() - t0)))

    def since(self, seq: int, timeout: float = 15.0) -> list[dict]:
        with self.cond:
            if self.seq <= seq:
                self.cond.wait(timeout)
            return [r for r in self.buf if r.get("seq", 0) > seq]


def make_handler(sampler: Sampler, token: str, state_fn, restore_fn, host_ok: set[str]):
    class Handler(BaseHTTPRequestHandler):
        server_version = "APEX"
        sys_version = ""

        def log_message(self, *a):          # quiet console
            pass

        # ------------------------------------------------------------ helpers
        def _host_ok(self) -> bool:
            return self.headers.get("Host", "") in host_ok

        def _token_ok(self, q: dict) -> bool:
            given = self.headers.get("X-APEX-Token") or (q.get("t") or [""])[0]
            return secrets.compare_digest(given, token)

        def _send(self, code: int, body: bytes, ctype: str = "application/json", extra: dict | None = None):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self'; script-src 'self'; "
                                                        "connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def _json(self, code: int, obj) -> None:
            self._send(code, json.dumps(obj, default=str).encode())

        # -------------------------------------------------------------- GET
        def do_GET(self):
            u = urlparse(self.path)
            q = parse_qs(u.query)
            if not self._host_ok():
                return self._json(421, {"error": "wrong host"})
            if u.path in ("/", "/index.html"):
                if not self._token_ok(q):
                    return self._send(403, b"Open the full URL printed by 'apex dashboard' (it carries a token).",
                                      "text/plain; charset=utf-8")
                return self._send(200, (STATIC / "index.html").read_bytes(), TYPES[".html"])
            if u.path.startswith("/static/"):
                name = u.path[len("/static/"):]
                f = (STATIC / name).resolve()
                if f.parent != STATIC or not f.is_file() or f.suffix not in TYPES:
                    return self._json(404, {"error": "not found"})
                return self._send(200, f.read_bytes(), TYPES[f.suffix])
            if not self._token_ok(q):
                return self._json(403, {"error": "bad token"})
            if u.path == "/api/state":
                return self._json(200, state_fn())
            if u.path == "/api/history":
                return self._json(200, list(sampler.buf))
            if u.path == "/api/summary":
                return self._json(200, summary_of(list(sampler.buf)))
            if u.path == "/api/stream":
                return self._stream(int((q.get("since") or ["0"])[0] or 0))
            return self._json(404, {"error": "not found"})

        def _stream(self, seq: int) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            try:
                while True:
                    rows = sampler.since(seq)
                    if rows:
                        seq = rows[-1]["seq"]
                        payload = json.dumps(rows, default=str)
                        self.wfile.write(f"id: {seq}\ndata: {payload}\n\n".encode())
                    else:
                        self.wfile.write(b": keep-alive\n\n")
                    self.wfile.flush()
                    if sampler._stop.is_set():
                        return
            except (BrokenPipeError, ConnectionResetError, OSError):
                return

        # ------------------------------------------------------------- POST
        def do_POST(self):
            u = urlparse(self.path)
            if not self._host_ok():
                return self._json(421, {"error": "wrong host"})
            if not self.headers.get("X-APEX-Token") or not self._token_ok({}):
                return self._json(403, {"error": "bad token"})
            if u.path == "/api/restore":
                try:
                    notes = restore_fn()
                except Exception as e:  # noqa: BLE001
                    return self._json(500, {"ok": False, "error": str(e)})
                failed = [n for n in notes if str(n).startswith("FAILED")]
                return self._json(200, {"ok": not failed, "notes": notes})
            return self._json(404, {"error": "not found"})

    return Handler


def summary_of(rows: list[dict]) -> dict:
    """Session summary from the dashboard buffer (same limiter logic as reports)."""
    from ..backend import Sample
    samples = []
    for r in rows:
        if "error" in r:
            continue
        samples.append(Sample(t=r["t"], gpu_clock_mhz=r.get("gpu_clock"), power_w=r.get("gpu_power"),
                              temp_c=r.get("gpu_temp"), util_gpu_pct=r.get("gpu_util"),
                              power_limit_w=r.get("power_limit"), mem_used_mib=r.get("vram_used"),
                              reasons=None))
    s = summarize(samples) if samples else {"samples": 0}
    s["limiter"] = classify_limiter(s)
    return s


class Dashboard:
    def __init__(self, backend, extra_sources=(), state_fn=None, restore_fn=None, port: int = 0,
                 sim_gpu=None, interval: float = 1.0):
        self.token = secrets.token_urlsafe(18)
        self.sampler = Sampler(backend, extra_sources, interval=interval, sim_gpu=sim_gpu)
        self.httpd = ThreadingHTTPServer(("127.0.0.1", port), None)
        self.port = self.httpd.server_address[1]
        hosts = {f"127.0.0.1:{self.port}", f"localhost:{self.port}"}
        self.httpd.RequestHandlerClass = make_handler(self.sampler, self.token, state_fn or (lambda: {}),
                                                      restore_fn or (lambda: ["no restore available"]), hosts)
        self.httpd.daemon_threads = True

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}/?t={self.token}"

    def start(self) -> "Dashboard":
        self.sampler.start()
        threading.Thread(target=self.httpd.serve_forever, name="apex-dashboard-http", daemon=True).start()
        return self

    def stop(self) -> None:
        self.sampler.stop()
        self.httpd.shutdown()
        self.httpd.server_close()
