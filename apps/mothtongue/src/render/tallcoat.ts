// The biggest coat in the world. Somebody of eight says so, and for as long as it takes to say it, it is. Then there is
// only the one of her believing it, and it comes to bits.

import * as THREE from 'three';
import type { P3 } from '../sculpt/shape.ts';
import type { World } from '../sim/types.ts';
import { clamp, lerp } from '../sim/vec.ts';
import { tube } from './forms.ts';
import { hash } from './noise.ts';
import { mixTint, tint } from './palette.ts';
import { Rig } from './rig.ts';
import { Embroidery, Pattern, type Hold } from './stitch.ts';

type Rgb = readonly [number, number, number];
const ALL: Hold = { a: 0 };
const TOP = 1.0;
/** How long she has been talking when it gets to that part, and how long it lasts. */
const SAYS = 1.25;
const LASTS = 1.15;

/** How far out it comes, going round from her left, and down from the collar. */
const out = (a: number, v: number): number => lerp(0.2, 0.86, v ** 0.72) * (1 + 0.075 * v * Math.sin(a * 9 + 1.3 * Math.sin(v * 3))) * (1 - 0.1 * v * Math.max(0, Math.sin(a)));
/** It is open down the front, or there would be nowhere for her knees to go. */
const gap = (v: number): number => 0.1 + 0.34 * v;

function skirts(o: Pattern): void {
  const at = (a: number, v: number, off = 0): P3 => {
    const r = out(a, v) + off;
    return [Math.cos(a) * r, lerp(TOP, 0.05, v), Math.sin(a) * r * 0.94];
  };
  const facing = (a: number, v: number): P3 => {
    const e = 0.01;
    const [p, q, r] = [at(a, v), at(a + e, v), at(a, v + e)];
    const [x, y] = [[q[0] - p[0], q[1] - p[1], q[2] - p[2]], [r[0] - p[0], r[1] - p[1], r[2] - p[2]]] as const;
    const n: P3 = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    const l = Math.hypot(...n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const wool = tint('oatPale', 1.16);
  const fold = mixTint('oat', 'raffiaDark', 0.4, 0.92);
  const red = tint('madder', 1.25);
  const gold = tint('gold', 1.3);
  const pane = tint('goldPale', 1.5);
  const night = tint('indigoDeep', 0.5);
  // There were people living in it.
  const windows = [[0.72, 0.52], [2.42, 0.44], [2.62, 0.74], [0.5, 0.79], [3.95, 0.66], [5.1, 0.5], [5.55, 0.8], [4.6, 0.86]] as const;
  const look = (a: number, v: number): readonly [Rgb, number] => {
    for (const [wa, wv] of windows) {
      const dx = Math.atan2(Math.sin(a - wa), Math.cos(a - wa)) * out(a, v);
      const dy = (v - wv) * TOP;
      if (Math.abs(dx) < 0.082 && Math.abs(dy) < 0.1) {
        const bar = Math.abs(dx) > 0.066 || Math.abs(dy) > 0.082 || Math.abs(dx) < 0.008 || Math.abs(dy + 0.012) < 0.014;
        return bar ? [night, 0.05] : [pane, 1.05];
      }
    }
    if (v > 0.93) return [red, 0.15];
    if (v > 0.9) return [gold, 0.2];
    return [Math.sin(a * 9 + 1.3 * Math.sin(v * 3)) < -0.25 ? fold : wool, 0.13];
  };
  // The cloth it is on.
  const [round, down] = [44, 12];
  const id: number[][] = [];
  const start = (v: number): number => Math.PI / 2 + gap(v);
  const span = (v: number): number => Math.PI * 2 - 2 * gap(v);
  for (let j = 0; j <= down; j++) {
    const v = j / down;
    id.push(Array.from({ length: round + 1 }, (_, i) => {
      const a = start(v) + (span(v) * i) / round;
      return o.cloth(at(a, v, -0.008), facing(a, v), mixTint('raffiaDark', 'bark', 0.4, 0.42), 0.04 + 0.8 * v, ALL);
    }));
  }
  for (let j = 0; j < down; j++)
    for (let i = 0; i < round; i++) {
      const [a, b, c, d] = [id[j]?.[i], id[j]?.[i + 1], id[j + 1]?.[i], id[j + 1]?.[i + 1]] as [number, number, number, number];
      o.tri(a, d, b);
      o.tri(a, c, d);
    }
  // And the thread, from the collar down.
  const lanes = 420;
  const len = 0.088;
  const first = o.fresh(lanes);
  for (let i = 0; i < lanes; i++) {
    o.thread = first + i;
    for (let v = ((i * 0.382) % 1) * (len / TOP) * 0.8; v < 1; v += (len * 0.8) / TOP) {
      const share = out(0, v) / out(0, 1);
      if (Math.floor((i + 1) * share) === Math.floor(i * share)) continue;
      const a = start(v) + (span(v) * (i + 0.5)) / lanes;
      const [p, q] = [at(a, v, 0.004), at(a, Math.min(1, v + 0.02), 0.004)];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) || 1;
      const j = 0.9 + 0.2 * hash(o.count * 3 + 5);
      const [c, glow] = look(a, v);
      const k = (len * j) / l;
      o.stitch(p, [(q[0] - p[0]) * k, (q[1] - p[1]) * k, (q[2] - p[2]) * k], facing(a, v), 0.0215, [c[0] * j, c[1] * j, c[2] * j], glow, 0.05 + 0.85 * v, ALL);
    }
  }
  // Buttons, the size of plates.
  for (let k = 0; k < 4; k++) {
    const v = 0.12 + 0.2 * k;
    const a = start(v) + 0.09 / out(0, v);
    const [p, n] = [at(a, v, 0.016), facing(a, v)];
    o.thread = o.fresh(1);
    for (let i = 0; i < 9; i++) {
      const t = (i / 9) * Math.PI * 2;
      const side: P3 = [-Math.sin(a), 0, Math.cos(a)];
      o.stitch([p[0] + side[0] * Math.cos(t) * 0.024, p[1] + Math.sin(t) * 0.024, p[2] + side[2] * Math.cos(t) * 0.024], [-side[0] * Math.sin(t) * 0.03, Math.cos(t) * 0.03, -side[2] * Math.sin(t) * 0.03], n, 0.03, gold, 0.3, 0.3 + 0.15 * k, ALL);
    }
  }
}

function tallCoat(): Pattern {
  const o = new Pattern();
  o.fray = 0.42;
  skirts(o);
  const wool = tint('oatPale', 1.1);
  const red = tint('madder', 1.25);
  const cloth = mixTint('raffiaDark', 'bark', 0.4, 0.42);
  // The arms of it get as far as the ground, and somebody has turned the cuffs back.
  for (const m of [1, -1]) {
    const way = [[0.17, 0.93, -0.02], [0.52, 0.84, -0.06], [0.86, 0.5, -0.04], [0.98, 0.1, 0.12]] as const;
    const path = (v: number): P3 => {
      const k = clamp(v, 0, 0.9999) * 3;
      const [i, t] = [Math.floor(k), k - Math.floor(k)];
      const [p, q] = [way[i] as readonly [number, number, number], way[i + 1] as readonly [number, number, number]];
      const s = t * t * (3 - 2 * t);
      return [m * lerp(p[0], q[0], t), lerp(p[1], q[1], s), lerp(p[2], q[2], t)];
    };
    tube(o, { guides: false, path, length: 1.35, radius: (v) => (v > 0.82 ? 0.2 : 0.115 + 0.06 * v), gap: 0.0145, len: 0.092, color: (a, v) => (v > 0.82 ? red : Math.sin(a * 5 + v * 9) < -0.6 ? mixTint('oat', 'raffiaDark', 0.4, 0.92) : wool), glow: 0.13, cloth, ord: (v) => 0.25 + 0.6 * v, hold: () => ALL, sides: 12, steps: 14, up: [0, 0, 1] });
  }
  // And a collar that she could be rained on in.
  tube(o, { guides: false, path: (v) => [0, lerp(0.92, 1.3, v), -0.06 - 0.07 * v], length: 0.38, radius: (v) => 0.19 + 0.12 * v, gap: 0.0145, len: 0.08, color: (a, v) => (v > 0.8 ? red : Math.sin(a * 11) < -0.5 ? mixTint('oat', 'raffiaDark', 0.4, 0.92) : wool), glow: 0.13, cloth, ord: (v) => 0.1 + 0.3 * v, hold: () => ALL, sides: 20, steps: 4 });
  return o;
}

export class TallCoat {
  readonly group = new THREE.Group();
  private readonly rig = new Rig([[0, 0, 0]]);
  private sewn: Embroidery | null = null;
  private readonly layer: number;

  constructor(layer: number) {
    this.layer = layer;
  }

  clear(): void {
    this.sewn?.clear();
  }

  update(world: World, dt: number): void {
    const c = world.country?.camp;
    const h = world.heroes[c?.coat?.who ?? 0];
    const said = c?.coat;
    if (!said || !h || said.t > 9 || (said.how !== 'grow' && said.how !== 'sweeten' && said.how !== 'sour')) {
      if (this.sewn && this.sewn.cover > 0) this.sewn.clear();
      return;
    }
    if (!this.sewn) {
      this.sewn = new Embroidery(tallCoat(), this.rig.skeleton, this.layer, { shadow: true, loose: 60 });
      this.group.add(this.sewn.group);
    }
    const on = said.t > SAYS && said.t < SAYS + LASTS;
    // Only one of them is what anybody would call big.
    const size = said.how === 'grow' ? 1 : 0.74;
    const late = Math.max(0, said.t - SAYS - LASTS);
    // It drops off her shoulders before it has finished coming apart.
    const drop = Math.min(0.24, 0.5 * late * late);
    this.rig.at(0).makeRotationY(h.yaw).setPosition(h.pos.x, h.pos.y - 0.02 - drop, h.pos.z).scale(new THREE.Vector3(size * (1 + drop * 0.5), size * (1 - drop), size * (1 + drop * 0.5)));
    this.sewn.mood.value = said.how === 'sweeten' ? 1 : said.how === 'sour' ? -1 : 0;
    this.sewn.update(dt, on ? 1 : 0, 3, 0.62, 1.4);
  }
}
