// Eggs: the treasure everyone is fighting over.
//  - One shared shell (a lathe; origin at the egg's centre, half-height = `radius`, the blunt end
//    down), glossy, with a speckle map per gang drawn on a small canvas.
//  - The crack overlay is a dark jagged ribbon round the shell plus a chipped hole and a yolk
//    drip, sized to read at 8 m; `setCracked` only toggles its visibility.
//  - The Golden Egg is bigger, gold with an engraved band, and twinkles (a sprite driven by the
//    shared clock, so it needs no update call).
// Every egg of a gang looks exactly like every other: there is deliberately no "fake" look.
import * as THREE from 'three';
import { eggMaterial, globalTime } from '../materials.js';
import { TAU, col } from './kit.js';

// shell tint and speckle style per gang index: 0 posse/none, 1 magpie, 2 vulture, 3 heron, 4 rooster
const STYLE = [
  { base: 0xf3e9d2, dot: 0x8a6a4a, n: 26, size: [0.6, 1.6], blot: 0 }, // trail egg: cream, fine freckles
  { base: 0xbfdfe8, dot: 0x5e5a38, n: 90, size: [0.7, 2.2], blot: 0 }, // magpie: blue-green, dense olive speckle
  { base: 0xe9dcc6, dot: 0x8e4a2e, n: 16, size: [1.8, 5.5], blot: 1 }, // vulture: buff with rust blotches
  { base: 0xcfe3bf, dot: 0x7d9a70, n: 10, size: [0.6, 1.4], blot: 0 }, // heron: plain pale green
  { base: 0xf2e2b0, dot: 0xa87a4a, n: 22, size: [0.5, 1.3], blot: 0 }, // hen: warm tan, a few freckles
];
const GOLD = 0xf5c542;
const W = 0.72; // width / height ratio of the shell

// --- shared geometry --------------------------------------------------------------------
const prof = (y) => Math.sqrt(Math.max(0, 1 - y * y)) * (1 - 0.13 * y) * (W / 1.0043);
let _shell = null, _crack = null, _sparkleTex = null;
function shellGeo() {
  if (_shell) return _shell;
  const pts = [];
  const N = 10;
  for (let i = 0; i <= N; i++) { const a = (i / N) * Math.PI, y = -Math.cos(a); pts.push(new THREE.Vector2(Math.max(1e-4, prof(y)), y)); }
  _shell = new THREE.LatheGeometry(pts, 12); // (its own normals are seam-aware: do not recompute)
  return _shell;
}

/** Point on the unit shell at angle a (around y, 0 = +z) and height y, pushed out by `off`. */
function surf(a, y, off, out) {
  const r = prof(y) + off;
  out.set(Math.sin(a) * r, y * (1 + off * 0.5), Math.cos(a) * r);
  return out;
}
function crackGeo() {
  if (_crack) return _crack;
  const pos = [], colr = [], idx = [];
  const dark = col(0x2a1a12), yolk = col(0xf0b02c), white = col(0xfff4dc);
  let n = 0;
  const P = new THREE.Vector3(), U = new THREE.Vector3(), D = new THREE.Vector3();
  const push = (v, c) => { pos.push(v.x, v.y, v.z); colr.push(c.r, c.g, c.b); return n++; };
  // a ribbon along a path of [a, y] points, `w` wide (unit-egg units), hugging the surface
  const ribbon = (path, w, c) => {
    const first = n;
    for (const [a, y] of path) {
      surf(a, y + w * 0.5, 0.018, U); surf(a, y - w * 0.5, 0.018, D);
      push(U, c); push(D, c);
    }
    for (let i = 0; i < path.length - 1; i++) { const a0 = first + i * 2; idx.push(a0, a0 + 1, a0 + 3, a0, a0 + 3, a0 + 2); }
  };
  // a flat patch (fan) on the surface from an outline of [a, y] around a centre
  const patch = (ca, cy, outline, c, off = 0.02) => {
    const c0 = push(surf(ca, cy, off, P), c);
    const first = n;
    for (const [a, y] of outline) push(surf(a, y, off, P), c);
    for (let i = 0; i < outline.length; i++) idx.push(c0, first + i, first + ((i + 1) % outline.length));
  };
  // the main crack: a jagged line most of the way round, just above the middle
  const main = [];
  for (let i = 0; i <= 12; i++) { const a = -2.1 + (i / 12) * 4.2; main.push([a, 0.18 + (i % 2 ? 0.14 : -0.1) * (0.7 + 0.3 * Math.sin(i * 2.3))]); }
  ribbon(main, 0.2, dark);
  // branches
  ribbon([[main[3][0], main[3][1]], [main[3][0] + 0.12, main[3][1] + 0.18], [main[3][0] - 0.05, main[3][1] + 0.32], [main[3][0] + 0.08, main[3][1] + 0.44]], 0.13, dark);
  ribbon([[main[9][0], main[9][1]], [main[9][0] - 0.15, main[9][1] - 0.16], [main[9][0] + 0.02, main[9][1] - 0.3]], 0.13, dark);
  // a chunk knocked out where the crack is widest (dark hole, pale broken rim), yolk oozing below
  const ha = main[6][0] + 0.08, hy = main[6][1] + 0.02;
  const hole = [], rim = [];
  for (let i = 0; i < 7; i++) { const t = (i / 7) * TAU, rr = 0.15 * (0.75 + 0.35 * ((i * 37) % 5) / 5); hole.push([ha + Math.cos(t) * rr * 1.2, hy + Math.sin(t) * rr]); rim.push([ha + Math.cos(t) * rr * 1.55, hy + Math.sin(t) * rr * 1.35]); }
  patch(ha, hy, rim, white, 0.012);
  patch(ha, hy, hole, dark, 0.03);
  const drip = [[ha - 0.12, hy - 0.08], [ha + 0.05, hy - 0.12], [ha + 0.1, hy - 0.24], [ha + 0.07, hy - 0.42], [ha + 0.03, hy - 0.5], [ha - 0.01, hy - 0.42], [ha - 0.04, hy - 0.24], [ha - 0.1, hy - 0.16]];
  patch(ha, hy - 0.2, drip, yolk, 0.024);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  _crack = g;
  return g;
}

// --- canvas maps -------------------------------------------------------------------------
const hexCss = (h) => `#${h.toString(16).padStart(6, '0')}`;
function canvas(w, h) {
  if (typeof document !== 'undefined') { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  return null;
}
function speckleMap(style, seed) {
  const cv = canvas(128, 64);
  if (!cv) return null;
  const g = cv.getContext('2d');
  g.fillStyle = hexCss(style.base); g.fillRect(0, 0, 128, 64);
  // a soft darker blunt end, a lighter crown: reads as a curved shell even when flat-lit
  const grad = g.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.07)'); grad.addColorStop(0.5, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(255,255,255,0.06)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 64);
  let s = seed * 9.73;
  const r = () => { s = (s * 16807 + 0.5) % 2147483647; return (s % 10000) / 10000; };
  g.fillStyle = hexCss(style.dot);
  for (let i = 0; i < style.n; i++) {
    // more marks toward the blunt end (bottom of the map = v 0 = the egg's bottom)
    const x = r() * 128, y = Math.pow(r(), 0.7) * 58 + 3;
    const sz = style.size[0] + r() * (style.size[1] - style.size[0]);
    g.globalAlpha = style.blot ? 0.55 + r() * 0.3 : 0.7 + r() * 0.3;
    for (const dx of [0, -128, 128]) {
      g.beginPath();
      g.ellipse(x + dx, 64 - y, sz * (style.blot ? 1.4 : 1), sz * (style.blot ? 0.9 : 1), r() * 3, 0, TAU);
      g.fill();
    }
  }
  g.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}
function goldMap() {
  const cv = canvas(128, 64);
  if (!cv) return null;
  const g = cv.getContext('2d');
  g.fillStyle = hexCss(GOLD); g.fillRect(0, 0, 128, 64);
  // an engraved band with diamonds round the waist, and fine filigree lines
  g.fillStyle = '#c98f1e'; g.fillRect(0, 27, 128, 3); g.fillRect(0, 40, 128, 3);
  g.fillStyle = '#fff0a8';
  for (let i = 0; i < 8; i++) { const x = i * 16 + 8; g.beginPath(); g.moveTo(x, 30); g.lineTo(x + 5, 35); g.lineTo(x, 40); g.lineTo(x - 5, 35); g.closePath(); g.fill(); }
  g.strokeStyle = 'rgba(160,100,20,0.55)'; g.lineWidth = 1.2;
  for (let i = 0; i < 6; i++) { g.beginPath(); for (let x = 0; x <= 128; x += 4) { const y = 12 + i * 2 + Math.sin(x * 0.2 + i) * 2.5 + (i > 2 ? 34 : 0); x ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}
function sparkleTex() {
  if (_sparkleTex !== null) return _sparkleTex;
  const cv = canvas(64, 64);
  if (!cv) return (_sparkleTex = undefined);
  const g = cv.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 30);
  grd.addColorStop(0, 'rgba(255,255,240,1)'); grd.addColorStop(0.25, 'rgba(255,236,150,0.55)'); grd.addColorStop(1, 'rgba(255,220,120,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  g.fillStyle = 'rgba(255,255,245,1)';
  g.beginPath(); g.moveTo(32, 1); g.lineTo(35, 29); g.lineTo(63, 32); g.lineTo(35, 35); g.lineTo(32, 63); g.lineTo(29, 35); g.lineTo(1, 32); g.lineTo(29, 29); g.closePath(); g.fill();
  _sparkleTex = new THREE.CanvasTexture(cv);
  _sparkleTex.colorSpace = THREE.SRGBColorSpace;
  return _sparkleTex;
}

// --- materials (one per gang, shared by every egg of that gang) --------------------------------
const MATS = new Map();
let _crackMat = null;
function shellMat(kind, gang) {
  const key = kind === 1 ? 'gold' : `g${gang}`;
  let m = MATS.get(key);
  if (m) return m;
  if (kind === 1) {
    const map = goldMap();
    m = eggMaterial(map ? 0xffffff : GOLD, { map, roughness: 0.26, metalness: 0.45, emissive: 0x6b4500, emissiveIntensity: 0.55 });
  } else {
    const st = STYLE[gang] || STYLE[0];
    const map = speckleMap(st, gang + 1);
    m = eggMaterial(map ? 0xffffff : st.base, { map });
  }
  MATS.set(key, m);
  return m;
}
// A shell's shadow is drawn with a depth material of the eggs' own. The renderer's shared one is
// handed each caster's texture as it goes, and eggs are the only casters that have one, so whether
// it compiled a second, textured depth shader in the middle of a raid depended on what happened to
// be drawn just before the first egg. With their own, that shader is compiled at the boot rehearsal.
let _depthMat = null;
function shellDepthMat() { return _depthMat || (_depthMat = new THREE.MeshDepthMaterial()); }
function crackMat() {
  return _crackMat || (_crackMat = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
}

export function createEgg(kind = 0, gang = 0) {
  const golden = kind === 1;
  gang = Number.isInteger(gang) && gang >= 0 && gang < STYLE.length ? gang : 0;
  const radius = golden ? 0.36 : 0.22;
  const root = new THREE.Group();
  root.name = golden ? 'egg:golden' : `egg:${gang}`;
  const shell = new THREE.Mesh(shellGeo(), shellMat(kind, gang));
  shell.scale.setScalar(radius);
  shell.castShadow = true;
  shell.customDepthMaterial = shellDepthMat();
  const crack = new THREE.Mesh(crackGeo(), crackMat());
  crack.scale.setScalar(radius);
  crack.visible = false;
  root.add(shell, crack);
  if (golden) {
    const tex = sparkleTex();
    if (tex) {
      const sm = new THREE.SpriteMaterial({ map: tex, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
      const sp = new THREE.Sprite(sm);
      sp.position.set(-0.32 * radius, 0.55 * radius, 0.55 * radius);
      sp.scale.setScalar(radius * 1.3);
      // twinkle on the shared clock: no update call needed
      sp.onBeforeRender = () => {
        const t = globalTime.value;
        const ph = (t * 0.55) % 1;
        const tw = ph < 0.22 ? Math.sin((ph / 0.22) * Math.PI) : 0;
        sm.opacity = 0.15 + 0.85 * tw;
        sm.rotation = t * 0.8;
      };
      root.add(sp);
    }
  }
  return { root, radius, golden, setCracked(on) { crack.visible = !!on; } };
}

export function eggStats() {
  const s = shellGeo(), c = crackGeo();
  return { shell: s.index ? s.index.count / 3 : s.attributes.position.count / 3, crack: c.index.count / 3 };
}
