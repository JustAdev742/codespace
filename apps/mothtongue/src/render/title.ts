// The name of the thing, sewn in gold, and a moth with a piece of iron for a body.

import * as THREE from 'three';
import type { P3 } from '../sculpt/shape.ts';
import { SPACE, glyph, setLine, type Pt } from '../ui/font.ts';
import { leaf, spineOf } from './forms.ts';
import { hash } from './noise.ts';
import { mixTint, tint } from './palette.ts';
import { Rig } from './rig.ts';
import { GOLD_LAYER } from './set.ts';
import { Embroidery, Pattern, type Rgb } from './stitch.ts';

const FRONT: P3 = [0, 0, 1];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Spreads points evenly along a line. */
function evenly(p: readonly Pt[], gap: number): Pt[] {
  const out: Pt[] = [];
  let left = 0;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1] as Pt;
    const b = p[i] as Pt;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) continue;
    let d = left;
    for (; d <= l; d += gap) out.push([a[0] + ((b[0] - a[0]) * d) / l, a[1] + ((b[1] - a[1]) * d) / l]);
    left = d - l;
  }
  const end = p.at(-1);
  if (end) out.push(end);
  return out;
}

/** Letters in satin stitch: thick down, thin across, and flared at the ends like something cut in stone. */
export function lettering(o: Pattern, text: string, cap: number, weight: number, bone = 0): number {
  const k = cap / 14;
  const light = mixTint('goldPale', 'oatPale', 0.3, 1.12);
  const gold = tint('gold', 1.05);
  const low = mixTint('goldDeep', 'madderBright', 0.4, 0.95);
  const cord = tint('madderDeep', 1.0);
  const cloth = tint('indigoDeep', 0.42);
  const track = 1.15;
  let x = 0;
  const placed = [...text].map((ch) => {
    const g = glyph(ch);
    const at = x;
    x += g.width + SPACE + track;
    return { g, at };
  });
  const total = x - SPACE - track;
  const gap = 0.27;
  const hold = { a: bone };
  const X = (v: number): number => (v - total / 2) * k;
  let layer = 0;
  for (const { g, at } of placed)
    for (const stroke of g.strokes) {
      const first = stroke[0] as Pt;
      const end = stroke.at(-1) as Pt;
      const round = Math.hypot(first[0] - end[0], first[1] - end[1]) < 0.01;
      // A corner is two pieces of satin that meet, not one that bends.
      const parts: Pt[][] = [[]];
      stroke.forEach((p, i) => {
        parts.at(-1)?.push(p);
        const a = stroke[i - 1];
        const b = stroke[i + 1];
        if (!a || !b) return;
        const turn = Math.abs(Math.atan2((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]), (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1])));
        if (turn > 0.9) parts.push([p]);
      });
      for (const part of parts) {
        const s = evenly(part, gap);
        const n = s.length;
        if (n < 2) continue;
        const z = 0.0032 * (layer++ % 5);
        const long = (n - 1) * gap;
        let was: [number, number] | null = null;
        for (let i = 0; i < n; i++) {
          const p = s[i] as Pt;
          const a = (round && i < 3 ? s[n - 4 + i] : s[Math.max(0, i - 3)]) as Pt;
          const b = (round && i > n - 4 ? s[3 - (n - 1 - i)] : s[Math.min(n - 1, i + 3)]) as Pt;
          const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          const t: Pt = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
          const side: Pt = [-t[1], t[0]];
          const d = Math.min(i, n - 1 - i) * gap;
          const flare = round ? 0 : 0.62 * Math.exp(-((d / 1.15) ** 2)) * Math.min(1, long / 5);
          const w = weight * (0.5 + 0.5 * Math.abs(t[1]) ** 1.2) * (1 + flare) * (0.97 + 0.06 * hash(i + at));
          const ord = 0.02 + 0.95 * Math.max(0, Math.min(1, (at + p[0]) / total));
          for (const m of [1, -1]) {
            const lit = Math.max(0, Math.min(1, 0.5 + 0.62 * m * (side[0] * -0.62 + side[1] * 0.78)));
            const c = lit > 0.5 ? mix(gold, light, (lit - 0.5) * 2) : mix(low, gold, lit * 2);
            const e: Pt = [side[0] * m * w + t[0] * 0.24, side[1] * m * w + t[1] * 0.24];
            const kk = 0.9 + 0.2 * hash(i * 3 + m + at);
            o.stitch([X(at + p[0] + e[0] / 2), (p[1] + e[1] / 2) * k, 0.03 * cap + z], [e[0] * k, e[1] * k, -0.02 * cap], FRONT, gap * k * 1.55, [c[0] * kk, c[1] * kk, c[2] * kk], 0.36, ord + 0.012 * hash(i + m), hold);
            if (i % 3 === 0) o.stitch([X(at + p[0] + side[0] * m * (w + 0.1)), (p[1] + side[1] * m * (w + 0.1)) * k, 0.008 + z], [t[0] * gap * k * 4.2, t[1] * gap * k * 4.2, 0], FRONT, gap * k * 1.5, cord, 0.16, ord + 0.02, hold);
          }
          const g1 = o.cloth([X(at + p[0] + side[0] * (w + 0.36)), (p[1] + side[1] * (w + 0.36)) * k, -0.004], FRONT, cloth, ord, hold);
          const g2 = o.cloth([X(at + p[0] - side[0] * (w + 0.36)), (p[1] - side[1] * (w + 0.36)) * k, -0.004], FRONT, cloth, ord, hold);
          if (was) {
            o.tri(was[0], was[1], g1);
            o.tri(was[1], g2, g1);
          }
          was = [g1, g2];
          // A cord across each cut end.
          if (!round && (i === 0 || i === n - 1)) {
            const back = i === 0 ? -1 : 1;
            o.stitch([X(at + p[0] + t[0] * back * 0.12), (p[1] + t[1] * back * 0.12) * k, 0.012 + z], [side[0] * w * 2.1 * k, side[1] * w * 2.1 * k, 0], FRONT, gap * k * 1.5, cord, 0.16, ord + 0.02, hold);
          }
        }
      }
    }
  return total * k;
}

/** Bones: 0 is the body, 1 and 2 the wings. */
export function mothPattern(o: Pattern, s: number): void {
  const oat = tint('oatPale', 1.12);
  const straw = mixTint('oatPale', 'gold', 0.45, 1.15);
  const red = tint('madder', 1.25);
  const gold = tint('gold', 1.15);
  const blue = tint('indigo', 1.45);
  const dark = tint('indigoDeep', 1.2);
  const cloth = tint('indigoDeep', 0.4);
  for (const m of [1, -1]) {
    const bone = m > 0 ? 1 : 2;
    const wing = (pts: P3[], root: number, wide: number, eye: number, from: number, z: number): void => {
      leaf(o, {
        ...spineOf(pts.map(([x, y]): P3 => [x * s * m, y * s, z * s]), FRONT),
        wide: (v) => (root + (wide - root) * v ** 0.85) * s * Math.sqrt(Math.max(0, 1 - Math.max(0, (v - 0.7) / 0.31) ** 2)),
        gap: 0.0098 * s,
        len: 0.043 * s,
        slant: 0.32,
        color: (u, v) => {
          const d = Math.hypot(u * wide * 1.05, (v - eye) * 0.62);
          if (d < 0.034) return dark;
          if (d < 0.066) return gold;
          if (v > 0.9) return blue;
          if (v > 0.84) return straw;
          if (Math.abs(v - 0.33) < 0.035) return red;
          return v < 0.27 ? straw : oat;
        },
        glow: () => 0.36,
        cloth,
        ord: (v) => from + 0.42 * v,
        hold: () => ({ a: bone }),
        edge: dark,
        edgeWidth: 0.018 * s,
      });
    };
    wing([[0.04, -0.02, 0], [0.19, -0.13, 0], [0.38, -0.27, 0]], 0.05, 0.155, 0.7, 0.1, -0.012);
    wing([[0.03, 0.06, 0], [0.26, 0.17, 0], [0.58, 0.29, 0]], 0.045, 0.2, 0.68, 0.2, 0.012);
    leaf(o, { ...spineOf([[0.012, 0.2, 0.03], [0.07, 0.33, 0.03], [0.2, 0.42, 0.03]].map(([x, y, z]): P3 => [(x as number) * s * m, (y as number) * s, (z as number) * s]), FRONT), wide: (v) => 0.012 * s * (1 - v * 0.4), gap: 0.012 * s, len: 0.05 * s, color: () => straw, glow: () => 0.4, cloth, ord: (v) => 0.7 + 0.25 * v, hold: () => ({ a: 0 }), edge: undefined });
  }
  const iron = tint('ironWorn', 1.5);
  const cold = mixTint('ironWorn', 'indigoPale', 0.45, 1.7);
  leaf(o, {
    ...spineOf([[0, 0.21, 0.04], [0, 0.0, 0.05], [0, -0.21, 0.05], [0, -0.4, 0.04]].map(([x, y, z]): P3 => [(x as number) * s, (y as number) * s, (z as number) * s]), FRONT),
    wide: (v) => s * (v < 0.6 ? 0.03 + 0.012 * Math.sin(v * 16) : 0.034 + 0.062 * Math.sin(Math.min(1, (v - 0.6) / 0.4) * Math.PI) ** 0.8) * Math.min(1, (1.02 - v) * 9) ** 0.5,
    gap: 0.013 * s,
    len: 0.05 * s,
    color: (u, v) => (u * 0.8 + Math.sin(v * 30) * 0.12 < -0.1 ? cold : iron),
    glow: () => 0.3,
    cloth,
    ord: (v) => 0.02 + 0.3 * v,
    hold: () => ({ a: 0 }),
    edge: dark,
    edgeWidth: 0.02 * s,
  });
}

const FAR = 1.1;
/** How far above the middle of the picture the words stand, in halves of its height. */
const LINE = 0.5;

export class Title {
  readonly group = new THREE.Group();
  /** Anything nearer than this belongs to the title, and the linen goes behind it. */
  readonly keep = FAR + 0.16;
  readonly far = FAR;
  /** 0 to 1: how much of it has been sewn. */
  done = 0;
  private readonly rig = new Rig([[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]]);
  private readonly word: Embroidery;
  private readonly moth: Embroidery;
  private readonly wide: number;
  private t = 0;
  /** She has rung the thing right under it. */
  private rung = false;

  constructor() {
    const word = new Pattern();
    this.wide = lettering(word, 'Mothtongue', 0.6, 1.12, 3);
    this.word = new Embroidery(word, this.rig.skeleton, GOLD_LAYER, { shadow: false, solid: true });
    const moth = new Pattern();
    mothPattern(moth, 1);
    this.moth = new Embroidery(moth, this.rig.skeleton, GOLD_LAYER, { shadow: false, solid: true });
    for (const e of [this.word, this.moth]) {
      e.shade.visible = false;
      e.thread.layers.set(GOLD_LAYER);
      e.cloth.layers.set(GOLD_LAYER);
      e.fly.value = 0.6;
      e.free.value = 1;
      this.group.add(e.group);
    }
  }

  get gone(): boolean {
    return !this.word.group.visible && !this.moth.group.visible;
  }

  /** Whatever is left of it goes at once: nothing may hang in front of the first thing anybody shouts. */
  shake(): void {
    this.rung = true;
  }

  update(dt: number, cam: THREE.PerspectiveCamera, undo = false): void {
    if (!undo) this.rung = false;
    this.t += dt;
    const t = this.t;
    const want = undo ? 0 : this.done;
    const off = this.rung ? 7 : 1.1;
    // It doesn't fall to bits. It takes off.
    const up = !undo ? 0 : this.rung ? 5.5 : 1.5;
    for (const e of [this.word, this.moth]) e.rise.value += (up - e.rise.value) * (undo ? 1 - Math.exp(-dt * 7) : 1);
    this.word.update(dt, want, undo ? 1 : 1.1, off, this.rung ? 1.7 : 1);
    this.moth.update(dt, undo ? 0 : Math.min(1, this.done * 1.6), undo ? 1 : 1.3, off * 1.25, this.rung ? 1.7 : 1);
    // Everything here is measured in halves of the height of the picture, so that it stays put while the lens changes.
    const half = Math.tan((cam.fov * Math.PI) / 360) * FAR;
    const k = Math.min((1.32 * cam.aspect) / this.wide, 0.66) * half;
    const base = new THREE.Matrix4().multiplyMatrices(cam.matrixWorld, new THREE.Matrix4().makeTranslation(0, LINE * half, -FAR).scale(new THREE.Vector3(k, k, k)));
    const turn = new THREE.Matrix4();
    const m = new THREE.Matrix4();
    // It has come down on the end of the last letter, and is not quite still.
    const body = new THREE.Matrix4().multiplyMatrices(base, m.makeTranslation(this.wide / 2 + 0.13, 0.4 + 0.01 * Math.sin(t * 1.3), 0.1).scale(new THREE.Vector3(0.6, 0.6, 0.6)).multiply(turn.makeRotationZ(-0.42 + 0.03 * Math.sin(t * 0.9))));
    const beat = 0.2 + 0.12 * Math.sin(t * 1.9) + 0.5 * Math.max(0, Math.sin(t * 0.53)) ** 24 * Math.sin(t * 34);
    this.rig.at(0).copy(body);
    this.rig.at(1).multiplyMatrices(body, turn.makeRotationY(-beat));
    this.rig.at(2).multiplyMatrices(body, turn.makeRotationY(beat));
    this.rig.at(3).copy(base);
  }
}

/** So that nobody has to measure a line twice. */
export const lineWidth = (text: string, cap: number): number => (setLine(text).width * cap) / 14;
