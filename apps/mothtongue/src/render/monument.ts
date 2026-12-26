// What they put up to somebody, once there was nobody left who had ever met her. It is real stone: it was quarried, and
// carted, and paid for. But whoever cut it had only been told about her, so what he cut is what he was told, every stitch
// of it, and nobody who comes to look at it could say any more which of it is her.
//
// If there is nothing left of what was said, he has still cut what there was: somebody in a coat, on the grass, with no
// name on her. People see to it that she is warm.

import * as THREE from 'three';
import type { Baked, Puppet } from '../sculpt/jobs.ts';
import { pack } from '../sculpt/jobs.ts';
import { crate, faceOf, tinted } from '../sculpt/mason.ts';
import { empty, type Skinned } from '../sculpt/mesh.ts';
import { BONE } from '../sculpt/rig.ts';
import { letters } from '../sculpt/sign.ts';
import type { P3, Skin } from '../sculpt/shape.ts';
import { knitted, metal, rock } from '../sculpt/skins.ts';
import { cobble, pole, through } from '../sculpt/sweep.ts';
import { geometryOf } from '../sculpt/workshop.ts';
import { bonfire, makeHero } from '../sim/bonfire.ts';
import type { Country } from '../sim/country.ts';
import { goatOf, statureOf, worn, type Past, type Stature } from '../sim/past.ts';
import { Capital } from '../sim/sayings.ts';
import type { ThingId } from '../sim/tale.ts';
import { clamp, smooth } from '../sim/vec.ts';
import { setLine, wrapLines } from '../ui/font.ts';
import { HeroActor } from './act.ts';
import type { Body, Pose } from './body.ts';
import { hash, noise3 } from './noise.ts';
import { paint } from './paint.ts';
import { tint } from './palette.ts';
import { pair } from './set.ts';
import type { Embroidery } from './stitch.ts';
import { LAYER } from './textures.ts';
import { Told } from './told.ts';

const V = THREE.Vector3;
const M = THREE.Matrix4;
type Rgb3 = readonly [number, number, number];

/** What it was cut out of. */
const BLOCK: Rgb3 = tint('stonePale', 1.08);
const MOSS: Rgb3 = tint('moss', 0.9);
const LICHEN: Rgb3 = tint('stubble', 0.8);
/** And the same, for a stitch: what colour, and how much of it there is in the bottom of a groove. */
const CUT = new THREE.Vector4(BLOCK[0] * 0.84, BLOCK[1] * 0.86, BLOCK[2] * 0.92, 0.72);
/** There are things nobody could do in stone, though somebody has generally said that they would have a go: what lies along the ground, and what isn't there. */
const BEYOND: ReadonlySet<ThingId> = new Set(['river', 'night', 'frost', 'dance', 'unseen', 'giant']);
/** What fits where it touches, and shows a good deal of what is underneath. */
const CLOSE: ReadonlySet<ThingId> = new Set(['hot', 'green', 'gold']);
/** How long the shaft of the Tongue is without the end that rings. */
const STICK = 0.6;

const DRESSED = rock('stonePale', 0.7);
const SOOT: Skin = { ...rock('timber', 0.4), layer: 'clay', scale: 1 };
/** What they say about her is in gold, and somebody has been round the edges of it. */
const GILDED: Skin = { ...rock('goldPale', 1.12), layer: 'brush', scale: 1.3, rough: 0.46 };
const SCRATCH: Skin = { ...rock('stonePale', 1.5), layer: 'clay', scale: 1 };

/** Somebody, out of a block. The dark of an eye is only a hole, and the red of a sash is only where it goes round. */
function quarried(b: Baked, stick: boolean): Baked {
  const n = b.position.length / 3;
  const color = new Float32Array(n * 3);
  const surf = new Float32Array(n * 4);
  const bake = new Float32Array(b.bake);
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [b.position[i * 3] as number, b.position[i * 3 + 1] as number, b.position[i * 3 + 2] as number];
    const lum = 0.3 * (b.color[i * 3] as number) + 0.55 * (b.color[i * 3 + 1] as number) + 0.15 * (b.color[i * 3 + 2] as number);
    const eye = b.skinIndex[i * 4] === BONE.eyeL || b.skinIndex[i * 4] === BONE.eyeR;
    const cut = eye ? (lum < 0.2 ? 0.26 : 0.86) : 0.8 + 0.34 * Math.min(1, Math.sqrt(lum) * 1.5);
    const vein = 1 + 0.13 * noise3(x * 2.7, y * 2.7, z * 2.7) + 0.08 * noise3(x * 13, y * 13, z * 13);
    const up = b.normal[i * 3 + 1] as number;
    const bone = b.skinIndex[i * 4] as number;
    // She was cut with her arm up. The light has always been able to get in under there, and up the sleeve of it.
    const opened = (bone >= BONE.armL && bone <= BONE.handR) || bone >= BONE.indexL ? 1 : bone === BONE.spine || bone === BONE.chest ? smooth(clamp((Math.abs(x) - 0.06) / 0.08, 0, 1)) : 0;
    bake[i * 2] = Math.max(bake[i * 2] as number, 0.84 * opened);
    const hollow = 1 - (bake[i * 2] as number);
    // It has rained on it a good many times, and dried out from the top.
    const hand = [BONE.handL, BONE.handR].includes(b.skinIndex[i * 4] as 11) || (b.skinIndex[i * 4] as number) >= BONE.indexL;
    const green = (hand ? 0 : 1) * smooth(clamp(0.9 * up - 0.5 + 0.5 * hollow + 1.1 * noise3(x * 2.3 + 7, y * 2.3, z * 2.3), 0, 1)) * 0.62;
    const spot = smooth(clamp((noise3(x * 7 + 31, y * 7, z * 7) - 0.42) * 6, 0, 1)) * 0.5 * (1 - green);
    for (let k = 0; k < 3; k++) {
      const stone = (BLOCK[k] as number) * cut * vein;
      color[i * 3 + k] = stone + ((MOSS[k] as number) - stone) * green + ((LICHEN[k] as number) - stone) * spot;
    }
    surf.set([LAYER.stone, 1.7, 0.84, 0.03 + 0.5 * green], i * 4);
  }
  // He would never say what it had been going to have on the end of it.
  const whole = (list: Uint32Array): Uint32Array => {
    if (!stick) return list;
    const off = (v: number): boolean => b.skinIndex[v * 4] === BONE.weapon && (b.position[v * 3 + 1] as number) > STICK;
    const out: number[] = [];
    for (let i = 0; i < list.length; i += 3) {
      const [p, q, r] = [list[i] as number, list[i + 1] as number, list[i + 2] as number];
      if (!off(p) && !off(q) && !off(r)) out.push(p, q, r);
    }
    return new Uint32Array(out);
  };
  return { ...b, color, surf, bake, index: whole(b.index), ...(b.less ? { less: b.less.map(whole) } : {}) };
}

/** As nobody who had met her ever saw her stand. */
function strikes(q: Pose): void {
  q.hips(0.01, 0.006, 0.02, -0.02, -0.16, -0.05);
  q.spine(-0.07, 0.12, 0.05);
  q.head(-0.24, 0.3, 0.02);
  // One foot up on something, and one hand on her hip, and the Tongue held up for everybody to see how heavy it is.
  q.feet(0.17, 0.185, 0.23, -0.15, 0, -0.07);
  q.carry(1);
  q.gripR = 0.05;
  q.shaft(-0.3, 1.34, 0.1, -0.34, 1, 0.16, 'right');
  q.handL(0.33, 0.735, 0.05, 1.45);
  q.face(0, 0.3, -0.2);
}
/** Or as anybody stands, who is waiting for somebody. */
function waits(q: Pose): void {
  q.hips(0, -0.01, 0, 0.02, 0, 0.02);
  q.spine(0.07, 0, -0.01);
  q.head(0.16, 0.1, 0.05);
  q.feet(0.1, 0, 0.03, -0.1, 0, -0.02);
  q.shaft(0, 1, 0, 0, 1, 0, 'none');
  q.handL(0.05, 0.71, 0.25, 0.5);
  q.handR(-0.05, 0.73, 0.27, 0.5);
  q.carry(0);
  q.face(0, 0.66, 0.1);
}

/** One block, squared, and knocked about a bit since. It is all there but the bottom of it, which nobody is ever going to see. */
function hewn(o: Skinned, c: P3, half: P3, skin: Skin, seed: number, green: (p: P3, n: P3) => number): void {
  const across = (h: number): number[] => {
    const r = 0.03;
    const n = Math.max(2, Math.round((h - r) / 0.09));
    return [-h, -h + r * 0.35, ...Array.from({ length: n + 1 }, (_, i) => -h + r + ((h - r) * 2 * i) / n), h - r * 0.35, h];
  };
  for (const [a, b, n, m] of [[0, 1, 2, 1], [0, 1, 2, -1], [2, 1, 0, -1], [2, 1, 0, 1], [0, 2, 1, 1]] as const) {
    const [us, vs] = [across(half[a]), across(half[b])];
    const from = o.position.length / 3;
    for (const v of vs)
      for (const u of us) {
        const p: [number, number, number] = [0, 0, 0];
        [p[a], p[b], p[n]] = [u, v, half[n] * m];
        // Every edge of it has lost something. Nobody remembers what to.
        const worn = 0.016 + 0.03 * Math.max(0, noise3(p[0] * 6 + seed, p[1] * 6, p[2] * 6 - seed)) ** 1.5;
        const inside = p.map((q, i) => clamp(q, -(half[i] as number) + worn, (half[i] as number) - worn));
        const off = p.map((q, i) => q - (inside[i] as number));
        const l = Math.hypot(...off) || 1;
        const way = off.map((q) => q / l) as unknown as P3;
        const dent = 0.006 * noise3(p[0] * 9 + seed, p[1] * 9, p[2] * 9);
        const at = inside.map((q, i) => (c[i] as number) + q + (way[i] as number) * (worn + dent)) as unknown as P3;
        const moss = smooth(clamp(green(at, way), 0, 1)) * 0.85;
        const tone = 0.93 + 0.13 * noise3(at[0] * 4 + seed, at[1] * 4, at[2] * 4) + 0.08 * noise3(at[0] * 17, at[1] * 17, at[2] * 17);
        o.position.push(...at);
        o.normal.push(...way);
        for (let k = 0; k < 3; k++) o.color.push((skin.color[k] as number) * tone * (1 - moss) + (MOSS[k] as number) * 0.8 * moss);
        o.surf.push(LAYER.stone, skin.scale, skin.rough, 0.03 + 0.7 * moss);
        o.bake.push(m > 0 && n === 1 ? 0.96 : 0.62 + 0.34 * smooth(clamp((v + half[b]) / 0.12, 0, 1)), 0);
        o.skinIndex.push(0, 0, 0, 0);
        o.skinWeight.push(1, 0, 0, 0);
      }
    // The way round that whoever is outside it would go.
    const out = (n === 2 ? 1 : n === 0 ? -1 : -1) * m > 0;
    for (let j = 0; j < vs.length - 1; j++)
      for (let i = 0; i < us.length - 1; i++) {
        const [p, q, r, s] = [from + j * us.length + i, from + j * us.length + i + 1, from + (j + 1) * us.length + i + 1, from + (j + 1) * us.length + i];
        if (out) o.index.push(p, q, r, p, r, s);
        else o.index.push(p, r, q, p, s, r);
      }
  }
}

/** What it stands on. */
interface Block {
  half: number;
  high: number;
}

/** Three rows of cut stones, and what somebody was paid to put on them; and, low down, what somebody wasn't. */
function plinthOf(b: Block, name: string, owned: boolean): THREE.BufferGeometry {
  const o = empty();
  const { half: h, high } = b;
  const [foot, cap] = [0.24, 0.17];
  const rows = [
    { y: foot / 2, k: foot / 2, e: h },
    { y: (foot + high - cap) / 2, k: (high - cap - foot) / 2 + 0.01, e: h - 0.09 },
    { y: high - cap / 2, k: cap / 2, e: h - 0.01 },
  ];
  // One block on another, with a lid on it.
  rows.forEach(({ y, k, e }, r) =>
    hewn(o, [0, y, 0], [e, k, e], tinted(DRESSED, 0.92 + 0.14 * hash(r + 40)), r * 9 + 3, (p, n) => 0.6 * n[1] - 0.44 + (r === 0 ? 0.26 : 0) + 1.0 * noise3(p[0] * 3.4 + r * 5, p[1] * 3.4, p[2] * 3.4)));
  const f = faceOf(-h, h - 0.09, h, h - 0.09);
  const room = (h - 0.09) * 2 - 0.15;
  // As large as will go on it. Some people have got a good deal more name than stone.
  const lines = wrapLines(name, setLine(name).width > 210 ? 190 : 1e3);
  const wide = Math.max(...lines.map((l) => setLine(l).width));
  const tall = Math.min(lines.length > 1 ? 0.115 : 0.165, (room * 14) / wide);
  const mid = (foot + high - cap) / 2 + 0.03;
  const paint = (l: string, y: number, size: number, wide: number): void => {
    letters(o, f, l, h, y, size, 0.008, SOOT, wide + 0.0052);
    letters(o, f, l, h, y, size, 0.0125, GILDED, wide);
  };
  lines.forEach((l, i) => paint(l, mid + ((lines.length - 1) / 2 - i) * tall * 1.5 - tall * 0.2, tall, tall * 0.085));
  const born = 'born here';
  paint(born, mid - ((lines.length - 1) / 2) * tall * 1.5 - tall * 0.2 - 0.115, 0.06, 0.0058);
  // It is an old woman's writing, and it was done with a nail.
  if (owned) ['it was', 'a goat'].forEach((l, i) => letters(o, faceOf(-h, h, h, h), l, h * 1.24 + i * 0.31, 0.072 + i * 0.026, 0.058, 0.009, SCRATCH, 0.0042));
  return geometryOf(pack(o));
}

/** Somebody has knitted it for her. There is a new one every winter, and she has never said that it itches. */
function scarfFor(neck: THREE.Vector3, chest: THREE.Vector3): THREE.BufferGeometry {
  const o: Skinned = empty();
  const red = { ...knitted('madder', 1.12), scale: 5 };
  const { x, y, z } = neck;
  for (let r = 0; r < 2; r++) {
    const round = Array.from({ length: 15 }, (_, i): P3 => {
      const a = (i / 14) * Math.PI * 2 + r * 1.9;
      return [x + Math.sin(a) * (0.128 + 0.014 * r), y - 0.03 + r * 0.052 + 0.018 * Math.cos(a) - 0.012 * Math.sin(a * 2), z + 0.012 + Math.cos(a) * (0.122 + 0.016 * r)];
    });
    pole(o, through(round), (u) => 0.037 + 0.006 * Math.sin(u * 17), red, 0, { sides: 9, steps: 34, seed: r * 3 });
  }
  for (const [i, m] of [-1, 1].entries()) {
    const long = i ? 0.36 : 0.52;
    pole(o, through([[x + 0.02 * m, y - 0.02, z + 0.15], [x + 0.03 * m + 0.012, y - 0.13, chest.z + 0.235], [x + 0.05 * m + 0.02, y - long * 0.6, chest.z + 0.25], [x + 0.065 * m + 0.03, y - long, chest.z + 0.235]]), (u) => 0.034 + 0.012 * u, tinted(red, i ? 0.92 : 1), 0, { sides: 8, steps: 12, seed: 7 + i, open: 0.2 });
  }
  return geometryOf(pack(o));
}

export interface Stand extends Block {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** How many times as large as life. */
  size: number;
}

/** How much larger than anybody was, for how much there is to be said of them. */
const LARGER: Readonly<Record<Stature, number>> = { small: 1.02, plain: 1.14, great: 1.3 };

export class Monument {
  readonly group = new THREE.Group();
  readonly past: Past;
  readonly stature: Stature;
  private readonly body: Body;
  private readonly told: Told;
  private readonly mat: THREE.Material;
  /** Every stitch that he was told about. */
  private readonly sewn: Embroidery[] = [];
  /** How everything lay when he had finished, before anybody lifted it on to anything. */
  private readonly lay: [THREE.Bone, THREE.Matrix4][] = [];
  private readonly nobody: boolean;
  private readonly bits = new THREE.Group();
  private base: THREE.Object3D | null = null;
  private at: Stand | null = null;
  private bare = false;
  /** How much of what is on her is still on her. */
  private left = 1;

  constructor(made: Puppet, past: Past, like: Told, layer: number, same = true) {
    this.past = past;
    this.stature = statureOf(past);
    const small = this.stature === 'small';
    this.mat = paint({ key: 'stone', loose: true });
    const stone: Puppet = { ...made, skin: quarried(made.skin, small), far: made.far && quarried(made.far, small) };
    const actor = new HeroActor(stone, this.mat, layer);
    this.body = actor.body;
    this.told = new Told(made, this.body, layer, like, true, same);
    this.told.yarns.mesh.visible = false;
    const had = worn(past);
    this.nobody = had.some((s) => s.thing === 'unseen');
    this.dress(had.filter((s) => !BEYOND.has(s.thing)));
    this.group.add(...this.body.parts, this.told.group, this.bits);
    this.group.visible = false;
  }

  private dress(said: ReturnType<typeof worn>): void {
    const h = makeHero(7, 0, 0, 0);
    h.pos.y = 0;
    h.said = said;
    const world = bonfire(1);
    Object.assign(world, { people: [], solids: [], props: [], heroes: [h], ground: () => 0, radius: 1e6, phase: 'road' });
    world.country = { open: false, day: 0, souls: [], life: [], town: { becoming: null, door: { at: 'open', how: null } } } as unknown as Country;
    const { body, told } = this;
    const still = new V();
    told.staged = true;
    told.view = told.from = Math.PI;
    told.lens = new V(0, 1.4, 5);
    // It took him a good deal longer than this.
    for (let i = 0; i < 60; i++) {
      world.t += 0.05;
      const q = body.pose;
      q.snap = 1;
      if (this.stature === 'small') waits(q);
      else strikes(q);
      body.update(0.05, h.pos, 0, 0, 0, () => 0, still);
      // An eye that looks at you is one thing, and an egg is another: he has set them further in.
      for (const b of [BONE.eyeL, BONE.eyeR, BONE.lidL, BONE.lidR]) body.boneMatrix(b).multiply(new M().makeTranslation(0, 0, -0.007)).scale(new V(0.8, 0.8, 0.8));
      told.update(world, h, 0.05, 0.05);
    }
    this.rest(said);
    for (const e of Object.values(told.forms).flat()) if (e.cover > 0) this.cut(e, false);
    for (const [what, m] of told.legend.made) if (m.e.cover > 0) this.cut(m.e, CLOSE.has(what as ThingId));
    for (const b of [...body.bones, ...[...told.rigs()].flatMap((r) => r.bones)]) this.lay.push([b, b.matrixWorld.clone()]);
    if (this.stature === 'small') {
      const scarf = pair(scarfFor(body.joint(BONE.neck, new V()), body.joint(BONE.chest, new V())), null, paint({ key: 'still', loose: true }));
      this.bits.add(scarf);
    } else {
      // Something for her to have her foot on.
      const o = empty();
      const at = body.joint(BONE.footL, new V());
      const top = at.y - 0.075;
      if (!this.nobody) cobble(o, [at.x + 0.01, top / 2, at.z + 0.05], [0.16, top / 2 + 0.008, 0.19], { ...tinted(DRESSED, 0.9), scale: 3.1 }, { cut: true, seed: 5, turn: [0, 0.35, 0], fine: true, sides: ['front', 'back', 'left', 'right', 'top'] });
      // Horns don't stay up by themselves, and nor does weather.
      else if (said.length) pole(o, through([[0, 0, 0], [0.012, 0.8, -0.01], [0, 1.52, 0]]), () => 0.022, metal('iron', 0.9), 0, { sides: 8, steps: 5 });
      if (said.some((s) => s.thing === 'rain')) pole(o, through([[0.02, 0, -0.36], [0.03, 1.2, -0.37], [0, 2.32, -0.12]]), () => 0.02, metal('iron', 0.9), 0, { sides: 8, steps: 12 });
      if (o.index.length) this.bits.add(pair(geometryOf(pack(o)), null, this.mat));
    }
  }

  /** Whatever flew has had to sit down, and whatever walks at her heel has had to fit on the same stone. He was very good about it. */
  private rest(said: ReturnType<typeof worn>): void {
    const { body, told } = this;
    const { made } = told.legend;
    const wolf = made.get('wolf');
    if (wolf && wolf.e.cover > 0) {
      const s = wolf.big;
      const to = new M().makeTranslation(-0.37, 0, 0.06).multiply(new M().makeScale(0.5 / s, 0.5 / s, 0.5 / s)).multiply(new M().makeTranslation(0.5 + 0.3 * s, 0, 0.55 + 0.42 * s));
      for (const b of wolf.rig?.bones ?? []) b.matrixWorld.premultiply(to);
    }
    // No drops. He did try one.
    const rain = made.get('rain');
    if (rain && rain.e.cover > 0) for (const b of rain.rig?.bones.slice(1) ?? []) b.matrixWorld.makeScale(1e-4, 1e-4, 1e-4);
    // She has got her own put up behind her. It saved on carting.
    const dead = made.get('dead');
    if (dead && dead.e.cover > 0 && dead.rig) {
      dead.rig.at(0).makeScale(1e-4, 1e-4, 1e-4);
      dead.rig.at(1).compose(new V(0, -0.01, -0.33), new THREE.Quaternion().setFromAxisAngle(new V(1, 0, 0), -0.03), new V(1.3, 1.3, 1.3));
    }
    if (!said.some((s) => s.thing === 'crows')) return;
    const p = (b: number, x: number, y: number, z: number): THREE.Vector3 => body.point(b, x, y, z, new V());
    const up = (v: THREE.Vector3, y: number): THREE.Vector3 => v.setY(v.y + y);
    told.roost([
      [up(p(BONE.weapon, 0, 1.055, 0), 0.09), 0.7, 1.05], [up(body.joint(BONE.foreL, new V()), 0.14), 1.2, 0.95], [up(p(BONE.head, 0, 1.72, -0.02), 0.09), -0.5, 1.1],
      [new V(0.4, 0.085, 0.36), 0.3, 1.1], [new V(-0.4, 0.085, 0.3), -0.9, 1], [new V(0.36, 0.085, -0.3), 2.3, 1.05], [new V(-0.3, 0.085, -0.4), 3.6, 1.1],
    ]);
  }

  /** What was thread is stone, all the way down, and it doesn't shine, or shake, or give off any light. */
  private cut(e: Embroidery, close: boolean): void {
    e.stand(1);
    e.gild.value = 1;
    e.into.value = CUT;
    e.sheen.value = e.glow.value = e.ash.value = 0;
    e.free.value = 1;
    e.mood.value = Math.max(0, e.mood.value);
    e.lent.value.w = 0;
    e.update(0, 1, 1, 1, 0);
    (e.thread.material.uniforms.uBoil as THREE.IUniform) = { value: 0 };
    const was = e.cloth.geometry;
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(was.attributes)) g.setAttribute(name, a);
    g.setIndex(was.index);
    const n = (was.attributes.position as THREE.BufferAttribute).count;
    const color = new Float32Array(n * 3);
    const surf = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const k = close ? 0.92 : 0.5;
      color.set([BLOCK[0] * k, BLOCK[1] * k * 0.98, BLOCK[2] * k * 0.95], i * 3);
      surf.set([LAYER.stone, 2.1, 0.92, 0], i * 4);
    }
    g.setAttribute('color', new THREE.BufferAttribute(color, 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(surf, 4));
    e.cloth.geometry = g;
    this.sewn.push(e);
  }

  /** Where it has been put. Nobody has ever had to move one. */
  stand(s: Stand, bare = false): void {
    const small = this.stature === 'small';
    if (!this.base || this.at?.half !== s.half || this.at.high !== s.high) {
      if (this.base) this.group.remove(this.base);
      this.base = small ? new THREE.Group() : this.block(s);
      this.group.add(this.base);
    }
    this.at = s;
    const giant = worn(this.past).find((t) => t.thing === 'giant');
    const size = s.size * LARGER[this.stature] * (giant ? 1.12 + 0.12 * giant.size : 1);
    const feet = s.y + (small ? 0 : s.high - 0.02);
    const put = new M().compose(new V(s.x, feet, s.z), new THREE.Quaternion().setFromAxisAngle(new V(0, 1, 0), s.yaw), new V(size, size, size));
    for (const [b, m] of this.lay) b.matrixWorld.multiplyMatrices(put, m);
    this.bits.matrixAutoUpdate = false;
    this.bits.matrix.copy(put);
    this.bits.updateMatrixWorld(true);
    this.base.position.set(s.x, s.y, s.z);
    this.base.rotation.y = s.yaw;
    this.base.updateMatrixWorld(true);
    const ball = new THREE.Sphere(new V(s.x, feet + 1.05 * size, s.z), 2.1 * size);
    for (const m of this.body.parts) m.boundingSphere = ball;
    this.body.pos.set(s.x, feet, s.z);
    this.large = size;
    this.bare = bare;
    this.left = bare ? 0 : 1;
    for (const e of this.sewn) e.stand(this.left);
    this.group.visible = true;
  }
  private large = 1;

  private block(b: Block): THREE.Object3D {
    const o = empty();
    crate(o, -b.half, b.half, 0, b.high, -b.half, b.half);
    return pair(plinthOf(b, Capital(this.past.name ?? 'her'), goatOf(this.past) === 'owned'), geometryOf(pack(o)), this.mat);
  }

  away(): void {
    this.at = null;
    this.group.visible = false;
  }
  get here(): boolean {
    return this.at !== null;
  }

  /** A moment goes by, which is nothing to it; unless somebody has stopped saying it. Then it goes the way it went on, and there is only whoever that is underneath. */
  update(dt: number, bare: boolean): void {
    if (!this.at) return;
    // Another few seconds after the last of it, for whatever is still on its way down.
    if (bare !== this.bare) this.going = 9;
    this.bare = bare;
    if (this.going <= 0) return;
    this.going -= dt;
    this.left = clamp(this.left + (bare ? -0.34 : 0.6) * dt, 0, 1);
    for (const e of this.sewn) e.update(dt, this.left, 2.4, 0.9, bare ? 0.6 : 0);
  }
  private going = 0;

  /** Who is looking at it, and how much smaller than usual everything is to them. */
  seen(eye: THREE.Vector3, small: number): void {
    const { at } = this;
    if (!at) return;
    const near = (Math.hypot(eye.x - at.x, eye.z - at.z) * small) / this.large;
    this.body.show(!this.nobody, near);
    this.told.seen(near);
    // Stone doesn't shine, so there is nothing on the side of a stitch of it to see.
    for (const e of this.sewn) e.ribbon(near > 2.6);
  }
}
