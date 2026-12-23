import type { Rarity, WeaponId } from '../config/balance.ts';
import { GUNS, Gun, STOCKS } from '../render/weaponModels.ts';
import { PaperMesh } from '../render/paperMesh.ts';
import type { DataTexture } from 'three/webgpu';

const cache = new Map<string, string>();

/** A side view of the real weapon model, drawn once to a small picture. */
export function weaponIcon(id: WeaponId, rarity: Rarity): string {
  const key = `${id}${rarity}`;
  const known = cache.get(key);
  if (known) return known;
  const model = GUNS[id], m: PaperMesh = model.shape();
  const stock = STOCKS[rarity]!;
  const W = 300, H = 120;
  interface Tri { d: number; pts: Array<[number, number]>; fill: string }
  const tris: Tri[] = [];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < m.count; i += 3) {
    const part = m.part[i]!;
    const [, oy, oz] = part === Gun.action ? model.action : part === Gun.mag ? model.mag : part === Gun.cord ? [0, 0.112, -0.772] as const : [0, 0, 0] as const;
    const stretch = part === Gun.cord ? 0.8 : 1;
    const nx = m.normal[i * 3]!, ny = m.normal[i * 3 + 1]!, nz = m.normal[i * 3 + 2]!;
    if (nx < 0.02) continue;
    const pts: Array<[number, number]> = [];
    let d = 0;
    for (let k = 0; k < 3; k++) {
      const j = (i + k) * 3;
      const px = -(m.position[j + 2]! * stretch + oz), py = m.position[j + 1]! + oy;
      pts.push([px, py]); d += m.position[j]!;
      x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
    }
    const slot = Math.round(m.tone[i * 4 + 3]! * 8);
    const tint = slot === 1 ? stock.main : slot === 2 ? stock.trim : ([1, 1, 1] as const);
    const light = Math.min(1.12, 0.72 + ny * 0.3 + nx * 0.22 - nz * 0.1);
    const c = [0, 1, 2].map((k) => Math.round(Math.min(1, m.tone[i * 4 + k]! * tint[k]! * light) * 255));
    tris.push({ d, pts, fill: `rgb(${c.join(',')})` });
  }
  tris.sort((a, b) => a.d - b.d);
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d')!;
  const s = Math.min((W - 14) / (x1 - x0), (H - 14) / (y1 - y0));
  const tx = W / 2 - ((x0 + x1) / 2) * s, ty = H / 2 + ((y0 + y1) / 2) * s;
  g.lineJoin = 'round';
  const trace = (t: Tri): void => { g.beginPath(); t.pts.forEach(([x, y], i) => (i ? g.lineTo(tx + x * s, ty - y * s) : g.moveTo(tx + x * s, ty - y * s))); g.closePath(); };
  // A dark outline behind everything keeps pale paper readable on a pale card.
  g.strokeStyle = '#14202f'; g.lineWidth = 7;
  for (const t of tris) { trace(t); g.stroke(); }
  for (const t of tris) { trace(t); g.fillStyle = t.fill; g.strokeStyle = t.fill; g.lineWidth = 0.8; g.fill(); g.stroke(); }
  const url = canvas.toDataURL();
  cache.set(key, url);
  return url;
}

/** The paper grain used on every surface of the world, as a tile for the interface. */
export function grainTile(tex: DataTexture): string {
  const src = tex.image as { data: Uint8Array; width: number; height: number };
  const n = src.width;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const g = canvas.getContext('2d')!;
  const img = g.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = src.data[(y * src.width + x) * 4]! / 255 - 0.5, i = (y * n + x) * 4;
    const ink = v < 0;
    img.data[i] = ink ? 60 : 255; img.data[i + 1] = ink ? 40 : 250; img.data[i + 2] = ink ? 30 : 240;
    img.data[i + 3] = Math.min(255, Math.abs(v) * 150);
  }
  g.putImageData(img, 0, 0);
  return canvas.toDataURL();
}
