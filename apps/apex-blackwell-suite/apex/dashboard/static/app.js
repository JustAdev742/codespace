/* APEX dashboard client. Plain JS + SVG, no libraries, no network beyond 127.0.0.1.
   All labels go into the DOM with textContent (values come from tools and drivers). */
"use strict";

const TOKEN = new URLSearchParams(location.search).get("t") || "";
const SVGNS = "http://www.w3.org/2000/svg";
const state = { rows: [], windowS: 300, paused: false, info: {}, lastSeq: 0 };

const SERIES = {
  gpu: { name: "GPU", color: "--series-gpu" },
  cpu: { name: "CPU", color: "--series-cpu" },
  hot: { name: "GPU hotspot", color: "--series-hot" },
};

// One unit per chart (no dual axes). Colour follows the entity: GPU, CPU, hotspot.
const CHARTS = [
  { id: "temp", title: "Temperature", unit: "°C", min: 30, series: [["gpu", "gpu_temp"], ["hot", "gpu_hotspot"], ["cpu", "cpu_temp"]],
    ref: () => state.info.temp_abort_c ? { v: state.info.temp_abort_c, label: `APEX abort ${state.info.temp_abort_c} °C` } : null },
  { id: "power", title: "Power", unit: "W", min: 0, series: [["gpu", "gpu_power"], ["cpu", "cpu_power"]],
    ref: () => { const r = last(); return r && r.power_limit ? { v: r.power_limit, label: `GPU limit ${fmt(r.power_limit, 0)} W` } : null; } },
  { id: "clock", title: "Clock speed", unit: "MHz", min: 0, series: [["gpu", "gpu_clock"], ["cpu", "cpu_clock"]] },
  { id: "util", title: "Utilisation", unit: "%", min: 0, max: 100, series: [["gpu", "gpu_util"], ["cpu", "cpu_util"]] },
];

function el(tag, attrs = {}, text) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}
function svg(tag, attrs = {}) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}
function cssVar(name) { return getComputedStyle(document.body).getPropertyValue(name).trim(); }
function fmt(v, nd = 0) {
  if (v === null || v === undefined || Number.isNaN(v)) return "-";
  return Number(v).toLocaleString(undefined, { minimumFractionDigits: nd, maximumFractionDigits: nd });
}
function last() { return state.rows.length ? state.rows[state.rows.length - 1] : null; }
function timeStr(t) { return new Date(t * 1000).toLocaleTimeString(); }
async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { "X-APEX-Token": TOKEN, ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

// ------------------------------------------------------------------ tiles
const TILE_DEFS = [
  { group: "Status" },
  { id: "lim", label: "Clock limiter", status: true, wide: true },
  { id: "prof", label: "Active profile", text: true, wide: true },
  { group: "GPU" },
  { id: "gclk", label: "Core clock", unit: "MHz", get: r => r.gpu_clock, note: r => r.mem_clock ? `memory ${fmt(r.mem_clock)} MHz` : "" },
  { id: "gpow", label: "Power", unit: "W", nd: 1, get: r => r.gpu_power, note: r => r.power_limit ? `limit ${fmt(r.power_limit, 0)} W` : "" },
  { id: "gtmp", label: "Temperature", unit: "°C", get: r => r.gpu_temp, note: r => r.fan_pct != null ? `fan ${r.fan_pct}%` : "" },
  { id: "ghot", label: "Hotspot", unit: "°C", get: r => r.gpu_hotspot, note: r => r.gpu_hotspot == null ? "needs HWiNFO" : "" },
  { id: "gutl", label: "Utilisation", unit: "%", get: r => r.gpu_util, note: r => r.pstate != null ? `P${r.pstate}` : "" },
  { id: "vram", label: "VRAM", unit: "MiB", get: r => r.vram_used, meter: r => state.info.vram_total_mib ? r.vram_used / state.info.vram_total_mib : null,
    note: r => state.info.vram_total_mib ? `of ${fmt(state.info.vram_total_mib)} MiB` : "" },
  { group: "CPU and system" },
  { id: "cclk", label: "CPU clock (effective)", unit: "MHz", get: r => r.cpu_clock, note: r => r.cpu_clock == null ? "not reported" : "" },
  { id: "cpow", label: "CPU package power", unit: "W", nd: 1, get: r => r.cpu_power, note: r => r.cpu_power == null ? "needs HWiNFO" : "" },
  { id: "ctmp", label: "CPU temperature", unit: "°C", get: r => r.cpu_temp, note: r => r.cpu_temp == null ? "needs HWiNFO" : "" },
  { id: "cutl", label: "CPU utilisation", unit: "%", get: r => r.cpu_util, note: r => r.cpu_core_max != null ? `busiest core ${fmt(r.cpu_core_max)}%` : "" },
  { id: "ram", label: "RAM", unit: "MiB", get: r => r.ram_used, meter: r => r.ram_total ? r.ram_used / r.ram_total : null,
    note: r => r.ram_total ? `of ${fmt(r.ram_total)} MiB` : "not reported" },
];
const STATUS_ICON = {   // shape + label carry the state; colour supports it
  good: "M4 8.5l3 3 5-6", warning: "M8 3.5v5 M8 11.5v.5", serious: "M8 3.5v5 M8 11.5v.5", critical: "M5 5l6 6 M11 5l-6 6", neutral: "M4 8h8",
};

function buildTiles() {
  const host = document.getElementById("tiles");
  for (const d of TILE_DEFS) {
    if (d.group) { host.append(el("div", { class: "group-label" }, d.group)); continue; }
    const t = el("div", { class: "tile" + (d.wide ? " wide" : ""), id: `tile-${d.id}` });
    t.append(el("div", { class: "t-label" }, d.label));
    if (d.status) {
      const s = el("div", { class: "status" });
      const ic = svg("svg", { width: 18, height: 18, viewBox: "0 0 16 16", "aria-hidden": "true" });
      ic.append(svg("circle", { cx: 8, cy: 8, r: 8, class: "st-bg" }), svg("path", { d: "", stroke: "#fff", "stroke-width": 2, fill: "none", "stroke-linecap": "round" }));
      s.append(ic, el("span", { class: "st-text" }, "-"));
      t.append(s, el("div", { class: "t-note" }, ""));
    } else if (d.text) {
      t.append(el("div", { class: "t-value" }, "-"), el("div", { class: "t-note" }, ""));
    } else {
      const v = el("div", { class: "t-value" });
      v.append(el("span", { class: "num" }, "-"), el("span", { class: "t-unit" }, d.unit));
      t.append(v);
      if (d.meter) { const m = el("div", { class: "meter" }); m.append(el("div")); t.append(m); }
      t.append(el("div", { class: "t-note" }, ""));
    }
    host.append(t);
  }
}

function updateTiles(r) {
  for (const d of TILE_DEFS) {
    if (d.group) continue;
    const t = document.getElementById(`tile-${d.id}`);
    if (d.status) {
      const role = r.limiter_role || "neutral";
      t.querySelector(".st-bg").setAttribute("fill", cssVar(role === "neutral" ? "--neutral" : `--${role}`));
      const p = t.querySelector("path");
      p.setAttribute("d", STATUS_ICON[role] || STATUS_ICON.neutral);
      p.setAttribute("stroke", role === "warning" ? "#0b0b0b" : "#ffffff");
      t.querySelector(".st-text").textContent = r.limiter || "-";
      t.querySelector(".t-note").textContent = (r.reasons || []).filter(x => x !== "gpu_idle").join(", ") || "no NVML throttle reason";
      continue;
    }
    if (d.text) {
      const p = state.info.profile;
      t.querySelector(".t-value").textContent = p ? p.name : "Stock";
      t.querySelector(".t-note").textContent = p ? p.detail : (state.info.cpu_scheme ? `power scheme: ${state.info.cpu_scheme}` : "");
      continue;
    }
    t.querySelector(".num").textContent = fmt(d.get(r), d.nd || 0);
    t.querySelector(".t-note").textContent = d.note ? d.note(r) : "";
    if (d.meter) {
      const f = d.meter(r);
      const m = t.querySelector(".meter");
      m.querySelector("div").style.width = f == null ? "0" : `${Math.min(100, f * 100).toFixed(1)}%`;
      m.className = "meter" + (f >= 0.95 ? " crit" : f >= 0.85 ? " warn" : "");
    }
  }
}

// ----------------------------------------------------------------- charts
function niceStep(range, target = 4) {
  const raw = range / target, p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
}

function buildCharts() {
  const host = document.getElementById("charts");
  for (const c of CHARTS) {
    const fig = el("figure", { class: "chart", id: `chart-${c.id}` });
    const head = el("div", { class: "head" });
    head.append(el("h2", {}, `${c.title} (${c.unit})`));
    const leg = el("div", { class: "legend", id: `legend-${c.id}` });
    head.append(leg);
    const tbtn = el("button", { "aria-pressed": "false" }, "Table");
    tbtn.addEventListener("click", () => {
      c.table = !c.table;
      tbtn.setAttribute("aria-pressed", String(c.table));
      tbtn.textContent = c.table ? "Chart" : "Table";
      renderChart(c);
    });
    head.append(tbtn);
    const plot = el("div", { class: "plot" });
    const s = svg("svg", { role: "img", tabindex: "0", "aria-label": `${c.title} over time. Use left and right arrows to read values.` });
    const tip = el("div", { class: "tooltip", role: "status" });
    const tbl = el("div", { class: "tablewrap" });
    plot.append(s, tip, tbl);
    fig.append(head, plot);
    host.append(fig);
    c.svg = s; c.tip = tip; c.tbl = tbl; c.hover = null;
    s.addEventListener("pointermove", ev => { const b = s.getBoundingClientRect(); c.hover = { x: ev.clientX - b.left }; c.hoverIdx = null; renderChart(c); });
    s.addEventListener("pointerleave", () => { c.hover = null; c.hoverIdx = null; renderChart(c); });
    s.addEventListener("keydown", ev => {
      const rows = visibleRows();
      if (!rows.length) return;
      if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
        const i = c.hoverIdx == null ? rows.length - 1 : c.hoverIdx + (ev.key === "ArrowLeft" ? -1 : 1);
        c.hoverIdx = Math.max(0, Math.min(rows.length - 1, i));
        c.hover = null;
        renderChart(c);
        ev.preventDefault();
      } else if (ev.key === "Escape") { c.hoverIdx = null; renderChart(c); }
    });
    s.addEventListener("blur", () => { c.hoverIdx = null; renderChart(c); });
  }
}

function visibleRows() {
  const r = last();
  if (!r) return [];
  const t0 = r.t - state.windowS;
  return state.rows.filter(x => x.t >= t0 && !x.error);
}

function activeSeries(c, rows) {
  return c.series.filter(([, key]) => rows.some(r => r[key] != null && !Number.isNaN(r[key])));
}

function renderLegend(c, act) {
  const leg = document.getElementById(`legend-${c.id}`);
  leg.textContent = "";
  if (act.length < 2) return;           // one series: the title says what it is
  for (const [sid] of act) {
    const sp = el("span");
    const key = el("i");
    key.style.background = cssVar(SERIES[sid].color);
    sp.append(key, document.createTextNode(SERIES[sid].name));
    leg.append(sp);
  }
}

function renderTable(c, rows, act) {
  c.tbl.textContent = "";
  const t = el("table", { class: "data" });
  const hr = el("tr");
  hr.append(el("th", {}, "Time"));
  for (const [sid] of act) hr.append(el("th", {}, `${SERIES[sid].name} (${c.unit})`));
  const th = el("thead"); th.append(hr); t.append(th);
  const tb = el("tbody");
  for (const r of rows.slice(-60).reverse()) {
    const tr = el("tr");
    tr.append(el("td", {}, timeStr(r.t)));
    for (const [, key] of act) tr.append(el("td", {}, fmt(r[key], c.unit === "W" ? 1 : 0)));
    tb.append(tr);
  }
  t.append(tb);
  c.tbl.append(t);
}

function renderChart(c) {
  const rows = visibleRows();
  const act = activeSeries(c, rows);
  renderLegend(c, act);
  const s = c.svg;
  s.textContent = "";
  c.tip.style.display = "none";
  if (c.table) { s.style.display = "none"; c.tbl.style.display = "block"; renderTable(c, rows, act); return; }
  s.style.display = "block"; c.tbl.style.display = "none";
  const W = s.clientWidth || 600, H = 220, padL = 44, padR = 96, padT = 10, padB = 24;
  if (!rows.length || !act.length) {
    const tx = svg("text", { x: W / 2, y: H / 2, "text-anchor": "middle" });
    tx.textContent = rows.length ? "No data from this machine for this chart" : "Waiting for data...";
    s.append(tx);
    return;
  }
  const tEnd = rows[rows.length - 1].t, tStart = tEnd - state.windowS;
  const ref = c.ref ? c.ref() : null;
  let vmax = c.max != null ? c.max : 0, vmin = c.min;
  for (const r of rows) for (const [, k] of act) if (r[k] != null) { vmax = Math.max(vmax, r[k]); vmin = Math.min(vmin, r[k]); }
  if (ref) vmax = Math.max(vmax, ref.v);
  if (c.max == null) vmax = vmax * 1.08 + 1;
  const step = niceStep(vmax - vmin);
  vmin = Math.floor(vmin / step) * step;
  vmax = c.max != null ? c.max : Math.ceil(vmax / step) * step;
  const x = t => padL + (t - tStart) / (tEnd - tStart || 1) * (W - padL - padR);
  const y = v => padT + (1 - (v - vmin) / (vmax - vmin || 1)) * (H - padT - padB);
  // grid + y ticks
  for (let v = vmin; v <= vmax + 1e-9; v += step) {
    s.append(svg("line", { x1: padL, x2: W - padR, y1: y(v), y2: y(v), class: v === vmin ? "base" : "grid" }));
    const tx = svg("text", { x: padL - 6, y: y(v) + 4, "text-anchor": "end" });
    tx.textContent = fmt(v);
    s.append(tx);
  }
  // x ticks: minutes ago
  const xt = state.windowS <= 60 ? 15 : state.windowS <= 300 ? 60 : 180;
  for (let a = 0; a <= state.windowS; a += xt) {
    const tx = svg("text", { x: x(tEnd - a), y: H - 6, "text-anchor": a === 0 ? "end" : "middle" });
    tx.textContent = a === 0 ? "now" : (a < 60 ? `-${a}s` : `-${a / 60}m`);
    s.append(tx);
  }
  // reference line (limit / abort), over grid, under data
  if (ref && ref.v <= vmax) {
    s.append(svg("line", { x1: padL, x2: W - padR, y1: y(ref.v), y2: y(ref.v), class: "ref" }));
    const tx = svg("text", { x: padL + 4, y: y(ref.v) - 4 });
    tx.textContent = ref.label;
    s.append(tx);
  }
  // lines (gaps where a value is missing)
  const ends = [];
  for (const [sid, key] of act) {
    let d = "", pen = false;
    for (const r of rows) {
      if (r[key] == null) { pen = false; continue; }
      d += `${pen ? "L" : "M"}${x(r.t).toFixed(1)},${y(r[key]).toFixed(1)}`;
      pen = true;
    }
    s.append(svg("path", { d, class: "line", stroke: cssVar(SERIES[sid].color) }));
    const lr = [...rows].reverse().find(r => r[key] != null);
    if (lr) ends.push({ sid, key, v: lr[key], cy: y(lr[key]), cx: x(lr.t) });
  }
  // end dots + direct labels in series priority (GPU first); a label that would collide with
  // one already placed is dropped, not nudged - legend, tooltip and table view still carry it
  const placed = [];
  for (const e of ends) {
    s.append(svg("circle", { cx: e.cx, cy: e.cy, r: 4, class: "dot", fill: cssVar(SERIES[e.sid].color) }));
    if (placed.every(py => Math.abs(py - e.cy) >= 14)) {
      const tx = svg("text", { x: e.cx + 8, y: e.cy + 4, class: "end" });
      tx.textContent = `${act.length > 1 ? SERIES[e.sid].name + " " : ""}${fmt(e.v, c.unit === "W" ? 1 : 0)}`;
      s.append(tx);
      placed.push(e.cy);
    }
  }
  // crosshair + tooltip (pointer or keyboard)
  let idx = c.hoverIdx;
  if (c.hover) {
    const tAt = tStart + (c.hover.x - padL) / (W - padL - padR) * (tEnd - tStart);
    let best = 0;
    rows.forEach((r, i) => { if (Math.abs(r.t - tAt) < Math.abs(rows[best].t - tAt)) best = i; });
    idx = best;
  }
  if (idx != null && rows[idx]) {
    const r = rows[idx], cx = x(r.t);
    s.append(svg("line", { x1: cx, x2: cx, y1: padT, y2: H - padB, class: "cross" }));
    for (const [sid, key] of act) if (r[key] != null)
      s.append(svg("circle", { cx, cy: y(r[key]), r: 4, class: "dot", fill: cssVar(SERIES[sid].color) }));
    const tip = c.tip;
    tip.textContent = "";
    tip.append(el("div", { class: "tt-time" }, timeStr(r.t)));
    for (const [sid, key] of act) {
      const row = el("div", { class: "row" });
      const k = el("i"); k.style.background = cssVar(SERIES[sid].color);
      row.append(k, el("b", {}, `${fmt(r[key], c.unit === "W" ? 1 : 0)} ${c.unit}`), el("span", {}, SERIES[sid].name));
      tip.append(row);
    }
    tip.style.display = "block";
    const left = cx + 12 + 160 > W ? cx - 172 : cx + 12;
    tip.style.left = `${left}px`;
    tip.style.top = "8px";
  }
}

function renderAll() {
  const r = last();
  if (r && !r.error) updateTiles(r);
  for (const c of CHARTS) renderChart(c);
}

// ------------------------------------------------------------- data flow
function ingest(rows) {
  for (const r of rows) {
    if (r.seq <= state.lastSeq) continue;
    state.rows.push(r);
    state.lastSeq = r.seq;
  }
  if (state.rows.length > 1000) state.rows.splice(0, state.rows.length - 1000);
  const r = last();
  const banner = document.getElementById("banner");
  if (r && r.error) { banner.textContent = `Telemetry error: ${r.error}`; banner.className = "banner show"; }
  else banner.className = "banner";
  if (!state.paused) renderAll();
}

function connect() {
  const conn = document.getElementById("conn");
  const es = new EventSource(`/api/stream?t=${encodeURIComponent(TOKEN)}&since=${state.lastSeq}`);
  es.onopen = () => { conn.textContent = "Live"; };
  es.onmessage = ev => ingest(JSON.parse(ev.data));
  es.onerror = () => { conn.textContent = "Reconnecting..."; };
}

async function loadState() {
  try {
    state.info = await api("/api/state");
    const id = state.info.identity || {};
    document.getElementById("ident").textContent =
      `${id.name || "GPU"} · driver ${id.driver_version || "?"} · VBIOS ${id.vbios_version || "?"}` +
      (state.info.simulated ? " · SIMULATED" : "");
    const notes = document.getElementById("notes");
    notes.textContent = "";
    for (const n of state.info.notes || []) notes.append(el("li", {}, n));
    renderResults(state.info.results || []);
    renderApplied(state.info.applied);
  } catch (e) {
    document.getElementById("ident").textContent = "Could not load machine info (token?)";
  }
}

function renderResults(items) {
  if (!items.length) return;                      // keep the "no results yet" hint
  const box = document.getElementById("results");
  box.textContent = "";
  const t = el("table", { class: "data" });
  const hr = el("tr");
  for (const h of ["Result", "When", "Summary", "File"]) hr.append(el("th", { scope: "col" }, h));
  const th = el("thead"); th.append(hr); t.append(th);
  const tb = el("tbody");
  for (const r of items) {
    const tr = el("tr");
    tr.append(el("td", {}, r.kind));
    tr.append(el("td", {}, r.time ? new Date(r.time).toLocaleString() : "-"));
    tr.append(el("td", {}, r.summary || "-"));
    tr.append(el("td", { class: "path" }, r.path || "-"));
    tb.append(tr);
  }
  t.append(tb);
  box.append(t);
}

function renderApplied(items) {
  const box = document.getElementById("applied");
  box.textContent = "";
  if (!Array.isArray(items)) { box.append(el("p", { class: "sub" }, "Not available.")); return; }
  if (!items.length) {
    box.append(el("p", { class: "sub" }, "Nothing applied: every setting APEX can change is at its original value."));
    return;
  }
  const t = el("table", { class: "data" });
  const hr = el("tr");
  for (const h of ["Area", "What", "Undo with"]) hr.append(el("th", { scope: "col" }, h));
  const th = el("thead"); th.append(hr); t.append(th);
  const tb = el("tbody");
  for (const r of items) {
    const tr = el("tr");
    tr.append(el("td", {}, r.area));
    tr.append(el("td", {}, r.what + (r.kind === "pending" ? " (interrupted: run apex recover)" : "")));
    const td = el("td"); td.append(el("code", {}, r.undo)); tr.append(td);
    tb.append(tr);
  }
  t.append(tb);
  box.append(t);
}

function setup() {
  buildTiles();
  buildCharts();
  document.querySelectorAll("#window button").forEach(b => b.addEventListener("click", () => {
    state.windowS = Number(b.dataset.s);
    document.querySelectorAll("#window button").forEach(o => o.setAttribute("aria-pressed", String(o === b)));
    renderAll();
  }));
  const pause = document.getElementById("pause");
  pause.addEventListener("click", () => {
    state.paused = !state.paused;
    pause.setAttribute("aria-pressed", String(state.paused));
    pause.textContent = state.paused ? "Resume" : "Pause";
    if (!state.paused) renderAll();
  });
  document.getElementById("theme").addEventListener("click", () => {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    renderAll();
  });
  const dlg = document.getElementById("confirm");
  document.getElementById("restore").addEventListener("click", () => dlg.showModal());
  document.getElementById("cancel").addEventListener("click", () => dlg.close());
  document.getElementById("do-restore").addEventListener("click", async () => {
    dlg.close();
    const banner = document.getElementById("banner");
    try {
      const res = await api("/api/restore", { method: "POST" });
      banner.textContent = res.ok ? "Stock restored." : `Some steps failed: ${(res.notes || []).join("; ")}`;
    } catch (e) { banner.textContent = `Restore failed: ${e.message}`; }
    banner.className = "banner show";
    loadState();
  });
  window.addEventListener("resize", () => renderAll());
  loadState();
  setInterval(loadState, 15000);
  connect();
}

setup();
