// What is written up in Slubwater, and by the bridge. Somebody went up a ladder to do it, who had been told what to put.
//
// The first time round there is only the inn, which has always been called after a church. Once there has been somebody,
// it is called after her: the board has been done again, and so has the sign, though nobody has gone to the trouble of
// taking the church off first. And the bridge has got a name. It is the one before's, if there have been two of them,
// because it takes longer than that to get a new board out of whoever minds a bridge.

import * as THREE from 'three';
import { pack } from '../sculpt/jobs.ts';
import { OAK, UP, crate, faceOf, quad, tinted } from '../sculpt/mason.ts';
import { empty, type Skinned } from '../sculpt/mesh.ts';
import type { Skin } from '../sculpt/shape.ts';
import { brushOn, letters } from '../sculpt/sign.ts';
import { rock, timber } from '../sculpt/skins.ts';
import { INN, signFace } from '../sculpt/slub.ts';
import { board, pole, through } from '../sculpt/sweep.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { worn, type Past } from '../sim/past.ts';
import { Capital } from '../sim/sayings.ts';
import type { ThingId } from '../sim/tale.ts';
import { NAMEBOARD, treadY } from '../sim/valley.ts';
import { WRITTEN_UP } from '../sim/words/since.ts';
import { setLine } from '../ui/font.ts';
import { pair } from './set.ts';

const flat = (c: Skin): Skin => ({ ...c, layer: 'brush', scale: 1.3 });
const CREAM = flat(rock('linen', 1.1));
const INDIGO = flat(rock('indigo', 1.05));
/** How high a letter has to be, for a line of them to go into that much board. */
const tallFor = (text: string, room: number, most: number): number => Math.min(most, (room * 14) / setLine(text).width);
const wideOf = (text: string, high: number): number => (setLine(text).width * high) / 14;

/** All along the front of it, over everybody's heads. */
function overTheDoor(name: string | null): Skinned {
  const o = empty();
  const [first, then] = name ? [Capital(name), WRITTEN_UP.late] : [WRITTEN_UP.inn, null];
  const f = faceOf(INN.u0 - 0.08, INN.v1 + INN.jut, INN.u1 + 0.08, INN.v1 + INN.jut);
  const [mid, y] = [f.long / 2, INN.floor + (then ? 0.17 : 0.15)];
  const tall = tallFor(first, 3.9, 0.23);
  const [half, high] = [Math.max(wideOf(first, tall), then ? wideOf(then, 0.1) : 0) / 2 + 0.24, then ? 0.29 : 0.21];
  board(o, f.at(mid - half, y, 0.13), f.at(mid + half, y + 0.01, 0.13), UP, high * 2, 0.06, tinted(OAK, 0.95), { steps: 7, seed: 5 });
  const [a, b, lo, hi] = [mid - half + 0.045, mid + half - 0.045, y - high + 0.045, y + high - 0.04];
  quad(o, [f.at(a, lo, 0.182), f.at(b, lo, 0.182), f.at(b, hi, 0.182), f.at(a, hi, 0.182)], f.n, INDIGO, { shade: 0.95 });
  letters(o, f, first, mid, then ? y - 0.03 : y - tall / 2 + 0.01, tall, 0.188, CREAM, tall * 0.1);
  if (then) letters(o, f, then, mid, y - high + 0.09, 0.1, 0.188, CREAM, 0.0105);
  return o;
}

/** What somebody can do with a brush, about anything they have been told was on her. It goes behind her, or on top. */
const ABOUT: Partial<Record<ThingId, (b: ReturnType<typeof brushOn>, behind: boolean) => void>> = {
  goat: (b, behind) => { if (!behind) for (const m of [1, -1]) { b.bar([0.51 + m * 0.035, -0.312], [0.51 + m * 0.062, -0.258], 0.021, CREAM, 0.034); b.bar([0.51 + m * 0.062, -0.262], [0.51 + m * 0.05, -0.222], 0.014, CREAM, 0.034); } },
  bull: (b, behind) => { if (!behind) for (const m of [1, -1]) { b.bar([0.51 + m * 0.03, -0.318], [0.51 + m * 0.135, -0.3], 0.032, CREAM, 0.034); b.bar([0.51 + m * 0.128, -0.306], [0.51 + m * 0.152, -0.228], 0.021, CREAM, 0.034); } },
  king: (b, behind) => { if (!behind) b.patch([[0.45, -0.315], [0.57, -0.315], [0.585, -0.245]], flat(rock('stubble', 1.5)), 0.034), b.patch([[0.45, -0.315], [0.57, -0.315], [0.435, -0.245]], flat(rock('stubble', 1.5)), 0.034), b.patch([[0.46, -0.315], [0.56, -0.315], [0.51, -0.225]], flat(rock('stubble', 1.7)), 0.035); },
  twin: (b, behind) => { if (!behind) { b.disc(0.632, -0.374, 0.052, flat(rock('madder', 1.1)), 0.026); b.disc(0.634, -0.383, 0.036, flat(rock('skin', 1)), 0.028); for (const s of [0.621, 0.648]) b.disc(s, -0.378, 0.0055, flat(rock('timber', 0.3)), 0.029); } },
  fire: (b, behind) => { if (behind) for (const [s, y, k] of [[0.38, -0.27, 1], [0.44, -0.22, 1.1], [0.58, -0.215, 1.1], [0.65, -0.26, 1]] as const) b.patch([[s - 0.05 * k, -0.6], [s + 0.05 * k, -0.6], [s + 0.045 * k, -0.42], [s, y], [s - 0.045 * k, -0.42]], flat(rock('ginger', 1.35)), 0.019); },
  wings: (b, behind) => { if (behind) for (const m of [1, -1]) b.patch(m > 0 ? [[0.55, -0.52], [0.8, -0.42], [0.79, -0.27], [0.55, -0.42]] : [[0.47, -0.42], [0.225, -0.27], [0.215, -0.42], [0.47, -0.52]], flat(rock('goldPale', 0.95)), 0.019); },
  arms: (b, behind) => { if (behind) for (const m of [1, -1]) for (const y of [-0.3, -0.4, -0.5, -0.6]) b.bar([0.51 + m * 0.05, -0.47], [0.51 + m * 0.2, y], 0.032, flat(rock('oatmeal', 1.15)), 0.02); },
};

/** On both sides of the sign: her, over the front of it. It is his best coat paint, and it stops where the coat does. */
function herOverIt(p: Past): Skinned {
  const o = empty();
  const [coat, dark, hair] = p.as === 0 ? [rock('oat', 1.1), rock('oat', 0.86), rock('moorit', 0.95)] : [rock('sage', 0.86), rock('sage', 0.66), rock('bark', 0.8)];
  const [skin, red] = [flat(rock('skin', 1)), flat(rock('madder', 1.25))];
  const things = worn(p).map((s) => s.thing);
  for (const m of [1, -1] as const) {
    const b = brushOn(o, signFace(m));
    for (const t of things) ABOUT[t]?.(b, true);
    b.patch([[0.39, -0.655], [0.635, -0.655], [0.585, -0.41], [0.435, -0.41]], flat(coat), 0.022);
    for (const s of [0.455, 0.51, 0.568]) b.bar([s, -0.65], [0.51 + (s - 0.51) * 0.6, -0.55], 0.008, flat(dark), 0.024);
    for (const [from, to] of [[[0.45, -0.43], [0.368, -0.53]], [[0.57, -0.43], [0.655, -0.525]]] as const) {
      b.bar(from, to, 0.054, flat(dark), 0.024);
      b.disc(to[0], to[1], 0.022, skin, 0.026);
    }
    b.bar([0.408, -0.532], [0.612, -0.532], 0.026, p.as === 0 ? red : flat(rock('oatPale', 1)), 0.028);
    b.disc(0.51, -0.36, 0.062, flat(hair), 0.03);
    if (p.as === 1) {
      b.disc(0.507, -0.288, 0.027, flat(hair), 0.03);
      b.bar([0.48, -0.312], [0.534, -0.312], 0.016, red, 0.032);
    }
    b.disc(0.51, -0.371, 0.044, skin, 0.032);
    for (const s of [0.494, 0.527]) b.disc(s, -0.366, 0.0062, flat(rock('timber', 0.3)), 0.034);
    for (const t of things) ABOUT[t]?.(b, false);
  }
  return o;
}

/** Two posts and three planks. The ground is at nought, and whoever is coming along the road is out in front of it. */
function byTheBridge(name: string | null): { skin: Skinned; shade: Skinned } {
  const o = empty();
  const shade = empty();
  const lines = name ? [Capital(name), WRITTEN_UP.bridge] : [WRITTEN_UP.nobodys, WRITTEN_UP.bridge];
  const room = 1.42;
  const tall = Math.max(0.11, Math.min(...lines.map((l) => tallFor(l, room, 0.19))));
  const half = Math.max(0.62, Math.max(...lines.map((l) => wideOf(l, tall))) / 2 + 0.13);
  const [lo, hi] = [0.86, 0.86 + tall * 3.0 + 0.34];
  const grey = timber('timberPale', 0.55);
  for (const m of [-1, 1]) {
    pole(o, through([[m * (half - 0.16) + 0.02, -0.7, -0.07], [m * (half - 0.15), 0.8, -0.07], [m * (half - 0.17) - 0.015, hi + 0.12, -0.075]]), (u) => 0.062 - 0.01 * u, tinted(grey, 0.86 + m * 0.06), 0, { sides: 8, steps: 6, seed: 3 + m });
    crate(shade, m * (half - 0.15) - 0.05, m * (half - 0.15) + 0.05, -0.4, hi, -0.12, -0.02);
  }
  const n = 3;
  const deep = (hi - lo) / n;
  for (let i = 0; i < n; i++) {
    const y = lo + (i + 0.5) * deep;
    board(o, [-half - 0.03 * ((i * 7) % 3), y - 0.008, 0], [half + 0.03 * ((i * 5) % 3), y + 0.008, 0], UP, deep * 0.965, 0.045, tinted(grey, 0.92 + 0.09 * ((i * 2) % 3)), { steps: 6, seed: 11 + i });
  }
  crate(shade, -half, half, lo, hi, -0.02, 0.02);
  const f = faceOf(-half, 0, half, 0);
  const up = hi - 0.1 - tall;
  const dry = o.bake.length;
  lines.forEach((l, i) => letters(o, f, l, half, up - i * tall * 1.5, tall, 0.047, CREAM, tall * 0.105));
  // Whoever minds it asked for that to go on as well, and stood there until it had.
  letters(o, f, WRITTEN_UP.owes, half, lo + 0.075, tallFor(WRITTEN_UP.owes, half * 2 - 0.16, 0.085), 0.047, CREAM, 0.0092);
  // It is still wet enough, or new enough, to be read by anybody with a moon.
  for (let i = dry + 1; i < o.bake.length; i += 2) o.bake[i] = 0.13;
  return { skin: o, shade };
}

export class Boards {
  /** On the front of the inn; and on its sign, which it is to be hung on. */
  readonly inn = new THREE.Group();
  readonly sign = new THREE.Group();
  /** By the road, on her way in. */
  readonly bridge = new THREE.Group();
  private readonly mat: THREE.Material;
  private says = '';

  constructor(mat: THREE.Material) {
    this.mat = mat;
    this.bridge.position.set(NAMEBOARD.x, treadY(NAMEBOARD.x, NAMEBOARD.z), NAMEBOARD.z);
    this.bridge.rotation.y = NAMEBOARD.yaw;
    this.write([]);
  }

  /** It has all been done again since anybody last looked. */
  write(past: readonly Past[]): void {
    const last = past.at(-1) ?? null;
    const old = past.at(-2) ?? last;
    const says = JSON.stringify([last && [last.name, last.as, worn(last).map((s) => s.thing)], old && [old.name]]);
    if (says === this.says) return;
    this.says = says;
    const put = (into: THREE.Group, o: Skinned | null, shade: Skinned | null = null): void => {
      for (const c of [...into.children] as THREE.Mesh[]) {
        into.remove(c);
        c.geometry.dispose();
      }
      if (o) into.add(pair(geometryOf(pack(o)), shade ? geometryOf(pack(shade)) : null, this.mat));
    };
    put(this.inn, overTheDoor(last?.name ?? null));
    // There is no use in painting somebody if nobody can say what she was like.
    put(this.sign, last?.name ? herOverIt(last) : null);
    const by = old ? byTheBridge(old.name) : null;
    put(this.bridge, by?.skin ?? null, by?.shade ?? null);
  }
}
