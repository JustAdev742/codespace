// The valley map. Drawn once from the world's own heights and colours, so it is always
// exactly the terrain you drive over. It is also where the posse votes on today's nest.
import { h, clear, show, setText, toggle } from './dom.js';
import { WORLD_HALF, GRID_N, CELL, WATER_Y } from '../../../shared/world.js';
import { GANGS } from '../../../shared/nests.js';
import { PHASE, TEAM, MOUNT } from '../../../shared/constants.js';
import { ROLE_DEFS } from '../../../shared/roles.js';
import { rgbToCss } from '../../../shared/colors.js';

const pct = (v) => `${(((v + WORLD_HALF) / (WORLD_HALF * 2)) * 100).toFixed(2)}%`;
const place = (el, x, z) => { el.style.left = pct(x); el.style.top = pct(z); };
const fmt = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** Roughly how wide a map label prints, in pixels, and how tall a marker with its label is. */
const labelW = (text) => Math.max(20, text.length * 6.4);
const MARK_H = 24;

/** Paint the survey: hill-shaded ground colour, contour lines, water, roads and woods. */
function drawBase(canvas, world) {
  const N = GRID_N, ctx = canvas.getContext('2d');
  const img = ctx.createImageData(N, N), d = img.data;
  const H = world.heights, C = world.colors, R = world.roadMask;
  const paper = [0.93, 0.85, 0.66];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const k = j * N + i;
      const hL = H[j * N + Math.max(0, i - 1)], hR = H[j * N + Math.min(N - 1, i + 1)];
      const hU = H[Math.max(0, j - 1) * N + i], hD = H[Math.min(N - 1, j + 1) * N + i];
      let nx = hL - hR, ny = 2 * CELL, nz = hU - hD;
      const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      const light = 0.58 + 0.62 * (nx * -0.55 + ny * 0.62 + nz * -0.45);
      let r = C[k * 3] * light, g = C[k * 3 + 1] * light, b = C[k * 3 + 2] * light;
      const hh = H[k];
      // ink a contour every 12 m: steep ground reads as dense lines, which is how you plan a gentle route
      const band = Math.floor(hh / 12);
      if (hh > WATER_Y + 1 && (band !== Math.floor(hR / 12) || band !== Math.floor(hD / 12))) { r *= 0.74; g *= 0.72; b *= 0.7; }
      const x = i * CELL - WORLD_HALF, z = j * CELL - WORLD_HALF;
      if (hh < WATER_Y && world._inLakeBasin(x, z)) {
        const t = Math.min(1, (WATER_Y - hh) / 5);
        r = r * (1 - t) * 0.5 + 0.2 * t + 0.1; g = g * (1 - t) * 0.6 + 0.46 * t + 0.12; b = b * (1 - t) * 0.6 + 0.58 * t + 0.14;
      }
      const road = R[k];
      if (road > 0.35) { const t = Math.min(1, (road - 0.35) * 2.4) * 0.75; r += (0.42 - r) * t; g += (0.27 - g) * t; b += (0.17 - b) * t; }
      // sit the survey on parchment
      r += (paper[0] - r) * 0.2; g += (paper[1] - g) * 0.2; b += (paper[2] - b) * 0.2;
      const o = k * 4;
      d[o] = Math.min(255, r * 255); d[o + 1] = Math.min(255, g * 255); d[o + 2] = Math.min(255, b * 255); d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const px = (v) => ((v + WORLD_HALF) / (WORLD_HALF * 2)) * N;
  for (const p of world.props) {
    if (p.t === 'pine' || p.t === 'oak') { ctx.fillStyle = p.t === 'pine' ? 'rgba(38,74,42,0.7)' : 'rgba(64,92,40,0.7)'; ctx.beginPath(); ctx.arc(px(p.x), px(p.z), 1.15, 0, 6.3); ctx.fill(); }
    else if (p.t === 'building') { ctx.fillStyle = 'rgba(70,36,20,0.9)'; ctx.fillRect(px(p.x) - 1.6, px(p.z) - 1.6, 3.2, 3.2); }
  }
  ctx.strokeStyle = 'rgba(60,34,20,0.75)'; ctx.lineWidth = 1.2; ctx.setLineDash([3, 2]);
  for (const a of world.airstrips) { ctx.beginPath(); ctx.moveTo(px(a.ax), px(a.az)); ctx.lineTo(px(a.bx), px(a.bz)); ctx.stroke(); }
}

export function buildMap(ui) {
  const { state, world, net } = ui.ctx;
  const canvas = h('canvas.base', { width: GRID_N, height: GRID_N, 'aria-hidden': 'true' });
  const pins = h('div.pins'), dyn = h('div.pins'), pings = h('div.pins');
  const title = h('h2', 'The valley'), timer = h('span.countdown'), note = h('p.hint');
  const sheet = h('div.sheet', { dataset: { tap: '' } }, canvas, pins, pings, dyn, h('div.compass', h('b', 'N')));
  const closeBtn = h('button.btn.small', { onclick: () => api.close() }, 'Fold the map', h('span.keyonly', ' (M)'));
  const panel = h('div.panel.mappanel', { tabIndex: -1 }, h('div.maphead', title, timer), sheet, h('div.mapfoot', note, closeBtn));
  const el = h('div.overlay.mapview', { hidden: true, role: 'dialog', 'aria-label': 'The valley map' }, panel);
  let drawn = false, mode = 'view', slow = 0;
  const nestPins = new Map(), lmPins = new Map(), dots = new Map();
  const standing = []; // labels that never move (town, airstrips, landmarks): { el, x, z }

  function build() {
    clear(pins); standing.length = 0;
    for (const n of world.nests) {
      const g = GANGS[n.gang] || { name: 'Don Gallo', accent: [0.9, 0.72, 0.2] };
      const votes = h('span.votes');
      const b = h('button.mk.nest', { type: 'button', onclick: () => { if (mode === 'plan' && !b.disabled) net.act('dest', { nest: n.id }); } },
        h('span.pin', { style: { background: rgbToCss(g.accent) } }), h('span.lab', h('b', n.name), h('small', n.final ? 'Don Gallo and the Golden Egg' : g.name)), votes);
      place(b, n.x, n.z);
      nestPins.set(n.id, { el: b, votes, x: n.x, dx: 0 });
      pins.append(b);
    }
    for (const l of world.landmarks) {
      const m = h('div.mk.lm', { title: l.name }, h('span.cam'), h('small', l.name));
      place(m, l.x, l.z);
      lmPins.set(l.id, m);
      pins.append(m);
      standing.push({ el: m, x: l.x, z: l.z, w: labelW(l.name) });
    }
    const t = h('div.mk.town', h('span.star'), h('small', 'Dusty Fork'));
    place(t, world.town.x, world.town.z); pins.append(t);
    standing.push({ el: t, x: world.town.x, z: world.town.z, w: labelW('Dusty Fork') });
    for (const a of world.airstrips) {
      const m = h('div.mk.strip', h('small', a.name)), x = (a.ax + a.bx) / 2, z = (a.az + a.bz) / 2;
      place(m, x, z); pins.append(m);
      standing.push({ el: m, x, z, w: labelW(a.name) });
    }
  }
  sheet.addEventListener('click', (e) => {
    // while the posse picks a nest, a tap that misses one marks nothing for everyone else to see
    if (mode === 'plan' || e.target.closest('button')) return;
    const r = sheet.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * WORLD_HALF * 2 - WORLD_HALF, z = ((e.clientY - r.top) / r.height) * WORLD_HALF * 2 - WORLD_HALF;
    net.act('ping', { x, z, k: 'look' });
  });

  function refresh() {
    const g = state.g, s = g.s || {};
    const plan = g.ph === PHASE.TRAIL && g.sub === 'plan';
    setText(title, plan ? (s.final ? 'The last ride' : 'Where do we ride today?') : 'The valley');
    setText(timer, plan ? fmt((s.final ? 7 : state.rules.planTime || 25) - g.st) : '');
    setText(note, plan
      ? (s.final ? 'Every nest is raided. Only the Roost is left.' : state.you.team === TEAM.POSSE ? 'Pick a nest. Most votes wins; dense contour lines mean rough ground for the crate.' : 'Only the posse chooses the road.')
      : `${ui.touch ? 'Tap' : 'Click'} the map to mark a spot for the posse. Cameras are landmarks worth a photograph.`);
    const options = plan ? s.options || [] : [];
    for (const [id, p] of nestPins) {
      const raided = (state.visited || []).includes(id);
      toggle(p.el, 'raided', raided);
      toggle(p.el, 'dest', g.nest === id && !plan);
      toggle(p.el, 'open', options.includes(id));
      p.el.disabled = mode === 'plan' ? !options.includes(id) || state.you.team !== TEAM.POSSE : true;
      clear(p.votes);
      if (plan && s.votes) {
        for (const [pid, nest] of Object.entries(s.votes)) if (nest === id) p.votes.append(h('span.vote-chip', state.name(pid)));
        toggle(p.el, 'sel', s.votes[state.myId] === id);
      } else toggle(p.el, 'sel', false);
    }
    const photos = state.photos || new Set();
    for (const [id, m] of lmPins) toggle(m, 'done', photos.has(id));
    // People and vehicles. A posse rides together, so its names would print in one heap: every
    // dot is always drawn, but a name only where it has room. The nests' names come first, then
    // "You", then "The crate"; the standing labels (town, airstrip, landmark) step aside for
    // those, and a rider's name appears when that rider is off somewhere on their own, which is
    // when it is wanted.
    const seen = new Set();
    const dot = (key, cls, x, z, color, label) => {
      let dEl = dots.get(key);
      if (!dEl) { dEl = h(`div.mk.dot.${cls}`, h('i'), h('small')); dots.set(key, dEl); dyn.append(dEl); }
      place(dEl, x, z);
      if (color) dEl.firstChild.style.background = color;
      setText(dEl.lastChild, label || '');
      seen.add(key);
    };
    const marks = [];
    for (const [id, r] of state.roster) {
      const p = state.players.get(id), last = p && p.last;
      if (!last || r.team === TEAM.BIRD) continue;
      const me = id === state.myId;
      marks.push({ key: 'p' + id, cls: me ? 'me' : 'pl', x: last.x, z: last.z, color: rgbToCss(ROLE_DEFS[r.role].skin), label: me ? 'You' : r.name, rank: me ? 0 : 3 });
    }
    for (const [id, v] of state.vehicles) {
      if (!v.last) continue;
      const buggy = v.kind === MOUNT.BUGGY, plane = v.kind === MOUNT.PLANE;
      marks.push({ key: 'v' + id, cls: buggy ? 'buggy' : plane ? 'plane' : 'horse', x: v.last.p[0], z: v.last.p[2], color: null, label: buggy ? 'The crate' : plane ? 'Plane' : '', rank: buggy ? 1 : plane ? 2 : 4 });
    }
    marks.sort((a, b) => a.rank - b.rank);
    const W = sheet.clientWidth || 1, k = W / (WORLD_HALF * 2); // map pixels to the metre
    // A nest by the edge of the sheet keeps its name on the sheet: the label slides inward, the pin stays on the spot.
    for (const p of nestPins.values()) {
      const cx = (p.x + WORLD_HALF) * k, half = p.el.offsetWidth / 2;
      const dx = Math.round(Math.max(4 + half - cx, Math.min(0, W - 4 - half - cx)));
      if (dx !== p.dx) { p.dx = dx; p.el.style.setProperty('--dx', `${dx}px`); }
    }
    // a nest's name is printed large, under its pin, with the gang's name under that
    const taken = world.nests.map((n) => ({ x: n.x + nestPins.get(n.id).dx / k, z: n.z, w: n.name.length * 9.6, up: 18, down: 50 }));
    /** Is there room for a label `w` wide at (x, z)? If so it is taken. */
    const room = (x, z, w) => {
      for (const t of taken) { const dz = (z - t.z) * k; if (Math.abs(x - t.x) * k < (w + t.w) / 2 + 3 && dz > -t.up && dz < t.down) return false; }
      taken.push({ x, z, w, up: MARK_H, down: MARK_H });
      return true;
    };
    const name = (m) => dot(m.key, m.cls, m.x, m.z, m.color, m.label && room(m.x, m.z, labelW(m.label)) ? m.label : '');
    let i = 0;
    for (; i < marks.length && marks[i].rank <= 1; i++) name(marks[i]);
    for (const f of standing) toggle(f.el, 'under', !room(f.x, f.z, f.w));
    for (; i < marks.length; i++) name(marks[i]);
    for (const [key, dEl] of dots) if (!seen.has(key)) { dEl.remove(); dots.delete(key); }
  }

  const api = {
    el,
    get open() { return !el.hidden; },
    get mode() { return mode; },
    show(m = 'view') {
      if (!drawn) { drawBase(canvas, world); build(); drawn = true; }
      mode = m; slow = 0;
      toggle(el, 'plan', m === 'plan');
      show(closeBtn, m !== 'plan');
      show(el, true);
      refresh();
      // the keyboard comes to the map, but to no button: a key already on its way down must not pick a nest
      ui.syncInert(); panel.focus({ preventScroll: true });
    },
    close() { show(el, false); },
    update(dt) {
      if (el.hidden) return;
      slow -= dt;
      if (slow > 0) return;
      slow = 0.2;
      refresh();
    },
    ping(x, z, name) {
      const m = h('div.mk.ping', h('i'), h('small', name));
      place(m, x, z); pings.append(m);
      setTimeout(() => m.remove(), 12000);
    },
  };
  return api;
}
