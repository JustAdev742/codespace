import { PLACES } from '../config/balance.ts';
import { clamp01, lerp } from '../core/math.ts';
import type { Fighter } from '../sim/fighter.ts';
import { leanAt } from '../sim/flood.ts';
import { BRIDGES, EXTENT, LANDMARKS, LIGHTHOUSE, ROADS } from '../sim/island/plan.ts';
import type { MatchMode } from '../sim/matchMode.ts';
import type { Sim } from '../sim/sim.ts';
import type { Level } from '../sim/types.ts';
import { h } from './dom.ts';
import { minutes } from './result.ts';

/** Pixels of the printed map across the whole island, and cells of the ink drawn over it. */
const PRINT = 1080, LAND = 720, CELLS = 360;
const PER = (EXTENT * 2) / CELLS;
/** Metres across the small map. */
const NEAR = 210;
const INK = '#14202f', MILK = '#fbf5ea';
const SEA = [38, 58, 78], LOW = [236, 216, 178], HIGH = [250, 240, 222], DRY = [226, 203, 140];

export interface DryGround { x: number; z: number; far: number }

/** The folded map: a printed island, with the ink that stands and the ink that is coming laid over it. */
export class MapSheet {
  readonly root: HTMLElement;
  readonly mini = h('canvas', { class: 'mini-map' });
  private readonly big = h('canvas', {});
  private readonly note = h('p', { class: 'map-note' });
  private readonly print = document.createElement('canvas');
  private readonly wash = document.createElement('canvas');
  /** Where the next rise will reach, as a soft mask that a hatching is laid into. */
  private readonly soon = document.createElement('canvas');
  private readonly mask: ImageData;
  private readonly ruled = document.createElement('canvas');
  private readonly hatch = document.createElement('canvas');
  private readonly pixels: ImageData;
  private readonly heights = new Float32Array(CELLS * CELLS);
  private level: Level | null = null;
  private drawn = 99;
  private painted = '';
  private danger = '#e2005f';
  open = false;

  constructor() {
    this.print.width = this.print.height = PRINT;
    this.wash.width = this.wash.height = this.soon.width = this.soon.height = CELLS;
    this.pixels = new ImageData(CELLS, CELLS);
    this.mask = new ImageData(CELLS, CELLS);
    this.hatch.width = this.hatch.height = 16;
    this.root = h('div', { class: 'map-sheet sheet', role: 'img', 'aria-label': 'Map of the island', hidden: true }, this.big, h('div', { class: 'map-side' }, this.legend(), this.note));
  }

  private legend(): HTMLElement {
    return h('ul', { class: 'legend' }, h('li', { class: 'now' }, 'Ink now'), h('li', { class: 'soon' }, 'Under ink next'), h('li', { class: 'dry' }, 'Stays dry'));
  }

  toggle(): boolean { this.open = !this.open; this.root.hidden = !this.open; this.drawn = 99; return this.open; }
  close(): void { this.open = false; this.root.hidden = true; }

  /** Before a match. The land is printed once and never changes. */
  begin(level: Level): void {
    this.close();
    this.painted = '';
    this.drawn = 99;
    this.engrave(level);
  }

  /** Draws the land itself, once. */
  engrave(level: Level): void {
    if (this.level === level) return;
    this.level = level;
    for (let j = 0; j < CELLS; j++) for (let i = 0; i < CELLS; i++) this.heights[j * CELLS + i] = level.heightAt((i + 0.5) * PER - EXTENT, (j + 0.5) * PER - EXTENT);
    const land = document.createElement('canvas'), g = this.print.getContext('2d')!, step = (EXTENT * 2) / LAND;
    land.width = land.height = LAND;
    const lg = land.getContext('2d')!, img = lg.createImageData(LAND, LAND), px = img.data;
    const row = new Float32Array(LAND + 1), above = new Float32Array(LAND + 1);
    for (let j = 0; j < LAND; j++) {
      above.set(row);
      for (let i = 0; i <= LAND; i++) row[i] = level.heightAt(i * step - EXTENT, j * step - EXTENT);
      if (j === 0) above.set(row);
      for (let i = 0; i < LAND; i++) {
        const y = row[i]!, e = row[i + 1]!, n = above[i]!, o = (j * LAND + i) * 4;
        let c: number[], k = 1;
        if (y <= 0) { c = SEA; k = 1 + clamp01((y + 5) / 5) * 0.34; } else {
          const dry = level.dryAt?.(i * step - EXTENT, j * step - EXTENT) ? 0.75 : 0, up = clamp01(y / 50);
          c = [0, 1, 2].map((q) => lerp(lerp(LOW[q]!, HIGH[q]!, up), DRY[q]!, dry));
          // Light from the north-west, and a printed line every eight metres.
          k = Math.min(1.09, Math.max(0.7, 1 + (e - n) * 0.13));
          if (Math.floor(y / 8) !== Math.floor(e / 8) || Math.floor(y / 8) !== Math.floor(n / 8)) k *= 0.84;
          if (e <= 0 || n <= 0) k *= 0.5;
        }
        px[o] = c[0]! * k; px[o + 1] = c[1]! * k; px[o + 2] = c[2]! * k; px[o + 3] = 255;
      }
    }
    lg.putImageData(img, 0, 0);
    g.drawImage(land, 0, 0, PRINT, PRINT);
    const at = (m: number): number => ((m + EXTENT) / (EXTENT * 2)) * PRINT;
    g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = 'rgb(168 112 60 / 0.75)'; g.lineWidth = 3.4; g.setLineDash([8, 6]);
    for (const r of ROADS) { g.beginPath(); r.forEach(([x, z], i) => (i ? g.lineTo(at(x), at(z)) : g.moveTo(at(x), at(z)))); g.stroke(); }
    g.setLineDash([]);
    g.strokeStyle = '#8a5a34'; g.lineWidth = 5;
    for (const b of BRIDGES) { g.beginPath(); g.moveTo(at(b.a[0]), at(b.a[1])); g.lineTo(at(b.b[0]), at(b.b[1])); g.stroke(); }
    // Every house and wall stands on it as a small dark plan.
    g.fillStyle = 'rgb(92 66 48 / 0.62)';
    for (const p of level.pieces) {
      if (!p.collide || p.sy < 1.1 || p.sx * p.sz < 0.6 || p.y - p.sy / 2 > level.heightAt(p.x, p.z) + 7) continue;
      g.save(); g.translate(at(p.x), at(p.z)); g.rotate(-p.ry); g.fillRect(-p.sx / 2, -p.sz / 2, Math.max(1.4, p.sx), Math.max(1.4, p.sz)); g.restore();
    }
    g.fillStyle = MILK; g.strokeStyle = INK; g.lineWidth = 3;
    g.beginPath(); g.arc(at(LIGHTHOUSE.x), at(LIGHTHOUSE.z), 8, 0, 7); g.fill(); g.stroke();
  }

  /** Where the ink stands and where it is going, painted a couple of times a second at most. */
  private paint(match: MatchMode, sim: Sim): void {
    const { flood } = match, key = `${flood.phase}${flood.stage}${flood.stage === 'calm' ? '' : Math.floor(sim.tick / 30)}`;
    if (key === this.painted) return;
    this.painted = key;
    const { data } = this.pixels, soft = this.mask.data, { ink } = sim, next = flood.next, { hill } = flood;
    const css = getComputedStyle(document.documentElement).getPropertyValue('--danger').trim();
    if (/^#[0-9a-f]{6}$/i.test(css)) this.danger = css;
    for (let j = 0; j < CELLS; j++) for (let i = 0; i < CELLS; i++) {
      const o = j * CELLS + i, q = o * 4, y = this.heights[o]!, d = Math.hypot((i + 0.5) * PER - EXTENT - hill.x, (j + 0.5) * PER - EXTENT - hill.z);
      const wet = clamp01((ink.level + leanAt(ink.lean, d) - y) * 1.4 + 0.5);
      data[q] = 20; data[q + 1] = 32; data[q + 2] = 47; data[q + 3] = (y > 0 ? 226 : 120) * wet;
      soft[q + 3] = 255 * clamp01((next ? next.base + leanAt(next.lean, d) - y : 1) * 1.4 + 0.5) * (1 - wet);
    }
    this.soon.getContext('2d')!.putImageData(this.mask, 0, 0);
    this.wash.getContext('2d')!.putImageData(this.pixels, 0, 0);
  }

  /** The nearest place that will still be dry after the next rise. Walking there beats swimming. */
  dry(match: MatchMode, f: Fighter): DryGround | null {
    const { flood } = match, next = flood.next;
    if (!next) return null;
    const { hill } = flood, stand = f.pos.y - flood.nextAt(f.pos.x, f.pos.z);
    if (stand > 0.4 && f.grounded) return { x: f.pos.x, z: f.pos.z, far: 0 };
    let best: DryGround | null = null;
    for (let j = 1; j < CELLS; j += 3) for (let i = 1; i < CELLS; i += 3) {
      const x = (i + 0.5) * PER - EXTENT, z = (j + 0.5) * PER - EXTENT, far = Math.hypot(x - f.pos.x, z - f.pos.z);
      if (best && far >= best.far) continue;
      if (this.heights[j * CELLS + i]! > next.base + leanAt(next.lean, Math.hypot(x - hill.x, z - hill.z)) + 0.8) best = { x, z, far };
    }
    return best;
  }

  update(match: MatchMode, sim: Sim, f: Fighter, yaw: number, dt: number): void {
    this.drawn += dt;
    this.paint(match, sim);
    this.picture(this.mini, match, sim, f, yaw, NEAR);
    if (!this.open || this.drawn < 0.1) return;
    this.drawn = 0;
    this.picture(this.big, match, sim, f, yaw, EXTENT * 2);
    const s = Math.ceil(match.flood.left);
    this.note.textContent = match.flood.stage === 'calm' ? `The ink rises in ${minutes(s)}.` : match.flood.stage === 'rise' ? `The ink is rising, ${minutes(s)} to go.` : 'The last hill is sinking.';
  }

  /** The whole map for a menu page, as it is right now. */
  page(match: MatchMode, sim: Sim, f: Fighter, yaw: number): HTMLElement {
    const canvas = h('canvas', { role: 'img', 'aria-label': 'Map of the island' });
    canvas.width = canvas.height = 900;
    this.paint(match, sim);
    this.picture(canvas, match, sim, f, yaw, EXTENT * 2);
    return h('div', { class: 'map-page' }, canvas, this.legend());
  }

  /** Hatches the mask of the next rise, with lines equally fine on every size of map. */
  private rule(w: number, x0: number, z0: number, size: number, unit: number): void {
    const { ruled, hatch } = this, r = ruled.getContext('2d')!, p = hatch.getContext('2d')!, n = Math.max(6, Math.round(9 * unit));
    if (ruled.width !== w) ruled.width = ruled.height = w;
    if (hatch.width !== n || hatch.title !== this.danger) {
      hatch.width = hatch.height = n; hatch.title = this.danger;
      p.fillStyle = this.danger; p.globalAlpha = 0.2; p.fillRect(0, 0, n, n);
      p.globalAlpha = 0.85; p.strokeStyle = this.danger; p.lineWidth = n * 0.24;
      for (const k of [-n, 0, n]) { p.beginPath(); p.moveTo(k - 2, n + 2); p.lineTo(k + n + 2, -2); p.stroke(); }
    }
    r.setTransform(1, 0, 0, 1, 0, 0);
    r.globalCompositeOperation = 'copy';
    r.drawImage(this.soon, x0, z0, size, size);
    r.globalCompositeOperation = 'source-in';
    // The lines stay with the land while the small map moves over it.
    const dx = Math.round(x0) % n, dz = Math.round(z0) % n;
    r.translate(dx, dz);
    r.fillStyle = r.createPattern(hatch, 'repeat')!;
    r.fillRect(-dx, -dz, w, w);
  }

  private picture(canvas: HTMLCanvasElement, match: MatchMode, sim: Sim, f: Fighter, yaw: number, across: number): void {
    const css = canvas.clientWidth, full = across > 500;
    if (css > 0) { const want = Math.round(css * Math.min(2, devicePixelRatio)); if (canvas.width !== want) canvas.width = canvas.height = want; }
    const g = canvas.getContext('2d')!, w = canvas.width, s = w / across, unit = w / (css || 520);
    const cx = full ? 0 : f.pos.x, cz = full ? 0 : f.pos.z, X = (x: number): number => (x - cx) * s + w / 2, Z = (z: number): number => (z - cz) * s + w / 2;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#2c4358'; g.fillRect(0, 0, w, w);
    const x0 = X(-EXTENT), z0 = Z(-EXTENT), size = EXTENT * 2 * s;
    g.drawImage(this.print, x0, z0, size, size);
    this.rule(w, x0, z0, size, unit);
    g.drawImage(this.ruled, 0, 0);
    g.drawImage(this.wash, x0, z0, size, size);
    if (full) {
      // Names over a paper-coloured halo, so they read on land and ink alike.
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
      const px = Math.max(9.5 * unit, w * 0.021);
      g.font = `${px}px "Creasefall Fold"`;
      for (const l of LANDMARKS) {
        const x = Math.min(w - px * 4.6, Math.max(px * 4.6, X(l.x))), y = Z(l.z) - 26 * s;
        g.strokeStyle = MILK; g.lineWidth = px * 0.42; g.strokeText(PLACES[l.id].name, x, y);
        g.fillStyle = INK; g.fillText(PLACES[l.id].name, x, y);
      }
    }
    const seen = match.revealed.get(f.id);
    if (seen && seen.until > sim.tick) {
      const by = sim.fighters[seen.id]!;
      if (by.here) { g.fillStyle = this.danger; g.strokeStyle = MILK; g.lineWidth = 2 * unit; g.beginPath(); g.arc(X(by.pos.x), Z(by.pos.z), 6 * unit, 0, 7); g.fill(); g.stroke(); }
    }
    const r = (full ? 11 : 8.5) * unit;
    g.save();
    g.translate(X(f.pos.x), Z(f.pos.z)); g.rotate(-yaw);
    g.beginPath(); g.moveTo(0, -r * 1.25); g.lineTo(r * 0.85, r); g.lineTo(0, r * 0.5); g.lineTo(-r * 0.85, r); g.closePath();
    g.fillStyle = MILK; g.strokeStyle = INK; g.lineWidth = 2.6 * unit; g.lineJoin = 'miter'; g.stroke(); g.fill();
    g.restore();
  }
}
