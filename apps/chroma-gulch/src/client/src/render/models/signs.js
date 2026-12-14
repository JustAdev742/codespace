// Painted signs: one small canvas per sign sheet (512 x 256), drawn with the game's display
// fonts and redrawn once they have loaded. A sheet's main board fills the top half; the bottom
// half holds two square-ish sub panels. SignBuilder merges textured quads that sample regions of
// one sheet, so a whole building's lettering is a single small mesh with one material.
import * as THREE from 'three';
import { mat } from './propkit.js';

export const R_MAIN = [0, 0.5, 1, 1];
export const R_SUB1 = [0, 0, 0.5, 0.5];
export const R_SUB2 = [0.5, 0, 1, 0.5];
/** Region of the sheet in canvas pixels -> UV rect. */
export const region = (x, y, w, h) => [x / 512, 1 - (y + h) / 256, (x + w) / 512, 1 - y / 256];

const SHEETS = new Map();
/**
 * Cached sign material for a sheet. `draw(ctx)` paints the 512 x 256 canvas. Returns null outside
 * a browser (no document), in which case callers simply skip their signs.
 * opts.alphaTest: lettering painted straight onto a surface (transparent canvas, cut-out edges).
 */
export function signMaterial(key, draw, opts = {}) {
  let m = SHEETS.get(key);
  if (m !== undefined) return m;
  if (typeof document === 'undefined') { SHEETS.set(key, null); return null; }
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const ctx = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const paint = () => { ctx.clearRect(0, 0, 512, 256); draw(ctx); tex.needsUpdate = true; };
  paint();
  if (document.fonts && document.fonts.load) {
    Promise.all([document.fonts.load('64px Rye'), document.fonts.load('600 32px "Zilla Slab"')]).then(paint, () => {});
  }
  m = new THREE.MeshLambertMaterial({ map: tex });
  if (opts.alphaTest) m.alphaTest = opts.alphaTest;
  m.userData.sheet = key;
  SHEETS.set(key, m);
  return m;
}

// --- drawing helpers ---------------------------------------------------------------------
export const RYE = (px) => `${px}px Rye, Georgia, serif`;
export const SLAB = (px, wt = 600) => `${wt} ${px}px "Zilla Slab", Georgia, serif`;
/** A painted board: plank background with grain, an inset border and centred lettering. */
export function board(ctx, x, y, w, h, bg, fg, text, font, opts = {}) {
  ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
  ctx.globalAlpha = 0.12; ctx.fillStyle = '#000';
  const planks = opts.planks ?? 3;
  for (let i = 1; i < planks; i++) ctx.fillRect(x, y + (h * i) / planks - 1, w, 2);
  ctx.globalAlpha = 1;
  if (opts.border !== false) { ctx.strokeStyle = opts.borderCol || fg; ctx.lineWidth = Math.max(3, h * 0.05); const k = h * 0.09; ctx.strokeRect(x + k, y + k, w - 2 * k, h - 2 * k); }
  ctx.fillStyle = fg; ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (opts.shadow) { ctx.fillStyle = opts.shadow; ctx.fillText(text, x + w / 2 + 3, y + h / 2 + (opts.dy ?? 4) + 3, w * 0.86); ctx.fillStyle = fg; }
  ctx.fillText(text, x + w / 2, y + h / 2 + (opts.dy ?? 4), w * 0.86);
}

export class SignBuilder {
  constructor() { this.pos = []; this.uv = []; this.idx = []; this.n = 0; }
  /** A w x h quad facing +z in its own space, transformed by m, showing `uv` = [u0, v0, u1, v1]. */
  quad(w, h, uv, m) {
    const mm = mat(m);
    const v = new THREE.Vector3();
    const [u0, v0, u1, v1] = uv;
    for (const [x, y, u, t] of [[-w / 2, -h / 2, u0, v0], [w / 2, -h / 2, u1, v0], [w / 2, h / 2, u1, v1], [-w / 2, h / 2, u0, v1]]) {
      v.set(x, y, 0);
      if (mm) v.applyMatrix4(mm);
      this.pos.push(v.x, v.y, v.z); this.uv.push(u, t);
    }
    const b = this.n;
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    this.n += 4;
    return this;
  }
  build() {
    if (!this.n) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/** Mesh for a built sign geometry, or null (no document / no quads). */
export function signMesh(geo, material) {
  if (!geo || !material) return null;
  const m = new THREE.Mesh(geo, material);
  m.receiveShadow = true;
  m.name = 'signs';
  return m;
}

// --- little painted pictures for sub panels ------------------------------------------------
export function wantedPoster(ctx, x, y, w, h, who) {
  ctx.fillStyle = '#eadcb2'; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#8a6a44'; ctx.lineWidth = 3; ctx.strokeRect(x + 4, y + 4, w - 8, h - 8);
  ctx.fillStyle = '#3a2414'; ctx.font = RYE(Math.round(h * 0.17)); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('WANTED', x + w / 2, y + h * 0.15, w * 0.9);
  const cx = x + w / 2, cy = y + h * 0.52, s = h * 0.24;
  ctx.fillStyle = '#4a3424';
  if (who === 'cuckoo') {
    ctx.beginPath(); ctx.ellipse(cx - s * 0.1, cy + s * 0.25, s * 0.75, s * 0.55, -0.3, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + s * 0.45, cy - s * 0.35, s * 0.38, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(cx + s * 0.75, cy - s * 0.42); ctx.lineTo(cx + s * 1.15, cy - s * 0.3); ctx.lineTo(cx + s * 0.75, cy - s * 0.22); ctx.fill();
    ctx.beginPath(); ctx.moveTo(cx - s * 0.7, cy + s * 0.3); ctx.lineTo(cx - s * 1.3, cy + s * 0.65); ctx.lineTo(cx - s * 0.65, cy + s * 0.62); ctx.fill();
    ctx.fillStyle = '#eadcb2'; ctx.beginPath(); ctx.arc(cx + s * 0.55, cy - s * 0.42, s * 0.09, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 3; i++) ctx.fillRect(cx - s * 0.5 + i * s * 0.3, cy + s * 0.1, s * 0.12, s * 0.45);
  } else {
    // a chameleon in a hat: curly tail, round body, big eye
    ctx.beginPath(); ctx.ellipse(cx, cy + s * 0.2, s * 0.62, s * 0.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(cx + s * 0.55, cy - s * 0.25, s * 0.45, s * 0.34, -0.2, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = s * 0.16; ctx.strokeStyle = '#4a3424';
    ctx.beginPath(); ctx.arc(cx - s * 0.8, cy + s * 0.45, s * 0.28, -Math.PI * 0.2, Math.PI * 1.5); ctx.stroke();
    ctx.fillRect(cx + s * 0.15, cy - s * 0.78, s * 0.75, s * 0.12);
    ctx.fillRect(cx + s * 0.3, cy - s * 1.05, s * 0.45, s * 0.3);
    ctx.fillStyle = '#eadcb2'; ctx.beginPath(); ctx.arc(cx + s * 0.62, cy - s * 0.28, s * 0.14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#4a3424'; ctx.beginPath(); ctx.arc(cx + s * 0.66, cy - s * 0.28, s * 0.06, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = '#3a2414'; ctx.font = SLAB(Math.round(h * 0.11), 600);
  ctx.fillText(who === 'cuckoo' ? 'THE CUCKOO' : 'EGG BANDITS', x + w / 2, y + h * 0.86, w * 0.9);
}
export function clockFace(ctx, x, y, w, h, bg) {
  ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
  const cx = x + w / 2, cy = y + h / 2, r = Math.min(w, h) * 0.44;
  ctx.fillStyle = '#e6b845'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f4ecd6'; ctx.beginPath(); ctx.arc(cx, cy, r * 0.84, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#2a2420';
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; ctx.beginPath(); ctx.arc(cx + Math.sin(a) * r * 0.68, cy - Math.cos(a) * r * 0.68, r * (i % 3 ? 0.04 : 0.07), 0, Math.PI * 2); ctx.fill(); }
  ctx.strokeStyle = '#2a2420'; ctx.lineCap = 'round';
  ctx.lineWidth = r * 0.09; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + r * 0.32, cy - r * 0.3); ctx.stroke();
  ctx.lineWidth = r * 0.06; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx - r * 0.08, cy - r * 0.6); ctx.stroke();
}
export function horseshoe(ctx, x, y, w, h, bg, fg, text) {
  ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
  // a lucky horseshoe (open end up) at the left, the word clear of it on the right
  const cx = x + w * 0.18, cy = y + h * 0.47, r = h * 0.26;
  ctx.strokeStyle = fg; ctx.lineWidth = h * 0.1; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(cx, cy, r, Math.PI * 1.8, Math.PI * 1.2); ctx.stroke();
  ctx.fillStyle = fg; ctx.font = RYE(Math.round(h * 0.34)); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w * 0.64, y + h * 0.54, w * 0.56);
}
