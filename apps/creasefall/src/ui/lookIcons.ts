import type { LookItem, PaperLook, PlaneLook, PrintLook } from '../looks/looks.ts';
import { PAPERS, Part, crestPart, fighterShape, inkOf, planeParts } from '../render/fighterModel.ts';
import type { FighterColours } from '../render/fighterModel.ts';
import { PAPER, mixRgb } from '../render/palette.ts';
import type { Rgb } from '../render/palette.ts';
import type { PaperMesh } from '../render/paperMesh.ts';

const W = 132, H = 104, SCALE = 2;
const css = (c: Rgb, k = 1): string => `rgb(${c.map((v) => Math.round(Math.min(1, v * k) * 255)).join(',')})`;
type Pen = CanvasRenderingContext2D;
let shape: PaperMesh | null = null;

/** Where a part sits for its portrait: the head on its shoulders, everything else where it was drawn. */
const LIFT: Record<number, number> = { [Part.torso]: -0.53 };

interface Shot { parts: readonly number[]; yaw: number; pitch: number; colours: FighterColours; fit?: number; dy?: number; dx?: number; behind?: (g: Pen, at: (x: number, y: number, z: number) => [number, number]) => void }

/** A portrait of some parts of the real model, turned and flattened onto a stamp. */
function portrait(g: Pen, o: Shot): void {
  const m = (shape ??= fighterShape()), cy = Math.cos(o.yaw), sy = Math.sin(o.yaw), cp = Math.cos(o.pitch), sp = Math.sin(o.pitch);
  // Eye coordinates: x to the right, y up, z towards the viewer. The figure looks along -z.
  const turn = (x: number, y: number, z: number): [number, number, number] => { const a = x * cy + z * sy, b = -x * sy + z * cy; return [a, y * cp - b * sp, y * sp + b * cp]; };
  const tones: Record<number, Rgb> = { 1: o.colours.main, 2: o.colours.second, 3: o.colours.trim, 4: o.colours.dark };
  const tris: Array<{ d: number; p: Array<[number, number]>; fill: string }> = [];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < m.count; i += 3) {
    const part = m.part[i]!;
    if (!o.parts.includes(part)) continue;
    const n = turn(m.normal[i * 3]!, m.normal[i * 3 + 1]!, m.normal[i * 3 + 2]!);
    if (n[2] < 0.01) continue;
    const p: Array<[number, number]> = [];
    let d = 0;
    for (let k = 0; k < 3; k++) {
      const j = (i + k) * 3, [x, y, z] = turn(m.position[j]!, m.position[j + 1]! + (LIFT[part] ?? 0), m.position[j + 2]!);
      p.push([x, y]); d += z;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const slot = Math.round(m.tone[i * 4 + 3]! * 8), tint = tones[slot] ?? ([1, 1, 1] as const), light = Math.min(1.1, 0.6 + n[1] * 0.26 + n[0] * 0.2 + n[2] * 0.26);
    tris.push({ d, p, fill: css([0, 1, 2].map((k) => m.tone[i * 4 + k]! * tint[k]! * light) as unknown as Rgb) });
  }
  tris.sort((a, b) => a.d - b.d);
  const s = Math.min((W - 14) / (x1 - x0), (H - 12) / (y1 - y0)) * (o.fit ?? 1), ox = W / 2 - ((x0 + x1) / 2) * s + (o.dx ?? 0) * W, oy = H / 2 + ((y0 + y1) / 2) * s + (o.dy ?? 0) * H;
  o.behind?.(g, (x, y, z) => { const [a, b] = turn(x, y, z); return [ox + a * s, oy - b * s]; });
  const trace = (p: Array<[number, number]>): void => { g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(ox + x * s, oy - y * s) : g.moveTo(ox + x * s, oy - y * s))); g.closePath(); };
  g.lineJoin = 'round'; g.strokeStyle = css(PAPER.ink); g.lineWidth = 3.4;
  for (const t of tris) { trace(t.p); g.stroke(); }
  for (const t of tris) { trace(t.p); g.fillStyle = g.strokeStyle = t.fill; g.lineWidth = 0.7; g.fill(); g.stroke(); }
}

/** A loose sheet with one corner turned over, printed the way the fighter would be. */
function sheet(g: Pen, kind: PrintLook): void {
  const c = PAPERS.milk, x = 27, y = 10, w = 78, h = 84, ear = 20;
  g.save();
  g.beginPath(); g.moveTo(x, y); g.lineTo(x + w - ear, y); g.lineTo(x + w, y + ear); g.lineTo(x + w, y + h); g.lineTo(x, y + h); g.closePath();
  g.lineWidth = 3.4; g.lineJoin = 'round'; g.strokeStyle = css(PAPER.ink); g.stroke(); g.fillStyle = css(c.main); g.fill(); g.clip();
  g.fillStyle = g.strokeStyle = css(inkOf(c)); g.lineWidth = 2.6;
  const line = (ax: number, ay: number, bx: number, by: number): void => { g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); };
  if (kind === 'ruled' || kind === 'squared') for (let i = 1; i < 9; i++) { line(x, y + i * 10.4, x + w, y + i * 10.4); if (kind === 'squared') line(x + i * 10.4, y, x + i * 10.4, y + h); }
  if (kind === 'dots') for (let r = 0; r < 8; r++) for (let i = 0; i < 8; i++) { g.beginPath(); g.arc(x + 4 + i * 12.6 + (r % 2) * 6.3, y + 7 + r * 11.4, 3.1, 0, 7); g.fill(); }
  if (kind === 'stripes') { g.lineWidth = 8.4; for (let i = -6; i < 12; i++) line(x + i * 20, y + h + 6, x + i * 20 + h + 12, y - 6); }
  if (kind === 'waves') for (let i = 0; i < 8; i++) { g.beginPath(); for (let k = 0; k <= w; k += 2) g.lineTo(x + k, y + 7 + i * 11.4 + Math.sin(k * 0.42) * 3.1); g.stroke(); }
  if (kind === 'checks') for (let r = 0; r < 7; r++) for (let i = 0; i < 6; i++) if ((r + i) % 2) g.fillRect(x + i * 13, y + r * 13, 13, 13);
  g.restore();
  g.beginPath(); g.moveTo(x + w - ear, y); g.lineTo(x + w, y + ear); g.lineTo(x + w - ear, y + ear); g.closePath(); g.fillStyle = css(PAPER.oat); g.fill();
  g.lineWidth = 1.4; g.strokeStyle = css(PAPER.ink); g.stroke();
}

function trail(g: Pen, id: string): void {
  // One plane banking across the stamp, and behind each wing what it leaves there.
  const stroke = (at: (x: number, y: number, z: number) => [number, number], side: number, c: Rgb, w: number): void => {
    g.beginPath(); for (let k = 0; k <= 20; k++) { const z = 1.1 + k * 0.13; g.lineTo(...at(side * (1.1 + Math.sin(k * 0.24) * 0.16), 0, z)); }
    g.strokeStyle = css(c); g.lineWidth = w; g.lineCap = 'round'; g.stroke();
  };
  portrait(g, {
    parts: planeParts('dart'), yaw: 0.72, pitch: 0.95, colours: PAPERS.milk, fit: 0.56, dx: -0.14, dy: -0.16,
    behind: (pen, at) => {
      for (const s of [-1, 1]) {
        if (id === 'ribbon') { stroke(at, s, PAPER.ink, 7.4); stroke(at, s, s < 0 ? PAPER.brick : PAPER.coral, 5); continue; }
        stroke(at, s, id === 'chalk' ? PAPER.dusk : id === 'drips' ? PAPER.slate : id === 'sparks' ? PAPER.butter : PAPER.mist, id === 'chalk' ? 2.6 : 1.8);
        const bits = [PAPER.coral, PAPER.butter, PAPER.dusk, PAPER.brick, PAPER.slate];
        if (id !== 'chalk') for (let k = 0; k < 9; k++) {
          const [x, y] = at(s * (1.1 + Math.sin(k * 2.1) * 0.24), 0, 1.35 + k * 0.29);
          pen.save(); pen.translate(x, y + (id === 'drips' ? 5 : 0)); pen.rotate(id === 'drips' ? 0 : k * 1.9); pen.beginPath();
          if (id === 'confetti') { pen.rect(-3.4, -2.2, 6.8, 4.4); pen.fillStyle = css(bits[k % 5]!); } else if (id === 'drips') { pen.moveTo(0, -5); pen.quadraticCurveTo(4.6, 2.4, 0, 4.4); pen.quadraticCurveTo(-4.6, 2.4, 0, -5); pen.fillStyle = css(PAPER.ink); } else { for (let i = 0; i < 8; i++) { const r = i % 2 ? 1.7 : 5.6; pen.lineTo(Math.cos(i * 0.785) * r, Math.sin(i * 0.785) * r); } pen.closePath(); pen.fillStyle = css(PAPER.butter); pen.strokeStyle = css(PAPER.umber); pen.lineWidth = 1.4; pen.stroke(); }
          pen.fill(); pen.restore();
        }
      }
    },
  });
}

const cache = new Map<string, string>();

/** The picture on an item's stamp, drawn once from the same model that is worn. */
export function lookIcon(i: LookItem): string {
  const key = `${i.kind}.${i.id}`, known = cache.get(key);
  if (known) return known;
  const canvas = document.createElement('canvas');
  canvas.width = W * SCALE; canvas.height = H * SCALE;
  const g = canvas.getContext('2d')!;
  g.scale(SCALE, SCALE);
  if (i.kind === 'paper') portrait(g, { parts: [Part.torso, Part.head, crestPart('blade')], yaw: Math.PI - 0.55, pitch: 0.12, colours: PAPERS[i.id as PaperLook] });
  else if (i.kind === 'crest') portrait(g, { parts: [Part.head, crestPart(i.id as never)], yaw: Math.PI - 0.62, pitch: 0.16, colours: { ...PAPERS.milk, main: mixRgb(PAPER.milk, PAPER.mist, 0.4) } });
  else if (i.kind === 'plane') portrait(g, { parts: planeParts(i.id as PlaneLook), yaw: 0.6, pitch: 1.02, colours: PAPERS.milk });
  else if (i.kind === 'print') sheet(g, i.id as PrintLook);
  else trail(g, i.id);
  const url = canvas.toDataURL();
  cache.set(key, url);
  return url;
}
