// Tenter, as nobody would have it but her: everybody else is looking at something. All the pictures of that morning, and of
// what is out along the road, and of the evening when they have all gone home.

import { DESK, FRAMES, LEANS, OUT_THERE, PLINTH, PUT_OUT, STALLS, STANDS_AT, TROUGH } from '../sim/city.ts';
import { temperOf } from '../sim/cost.ts';
import { soulBy } from '../sim/country.ts';
import { IT, long, type Reckoning } from '../sim/reckon.ts';
import { idOf } from '../sim/souls.ts';
import { SEES } from '../sim/tenter.ts';
import type { Hero, World } from '../sim/types.ts';
import { uplandY } from '../sim/upland.ts';
import { inTown, toTown, townYaw } from '../sim/valley.ts';
import { flat, lerp, smooth, v3, type Vec3 } from '../sim/vec.ts';
import { Director, at, mid, way, type Angle, type Next } from './director.ts';

/** Anywhere, and so high up off whatever is there. */
export const off = (u: number, v: number, up: number): Vec3 => {
  const p = inTown(u, v);
  return { ...p, y: uplandY(p.x, p.z) + up };
};

/** How long after she has stopped, and the music has, before anybody shows her what they are all looking at. */
export const LOOKS_UP = SEES - 0.05;

/** Whoever said something last, and whether they are still saying it. */
export class Voice {
  private who: number | null = null;
  private till = -9;
  private text = '';
  /** `was` is what they would have said, if there had never been anybody before her. The pictures only know that one. */
  hears(world: World, who: number, text: string, was = text): void {
    this.who = who;
    this.text = was;
    this.till = world.t + long(text) + 0.55;
  }
  again(): void {
    this.who = null;
    this.till = -9;
  }
  now(world: World): number | null {
    return world.t < this.till ? this.who : null;
  }
  line(world: World): string | null {
    return world.t < this.till ? this.text : null;
  }
}

const [LARK, TACK, DOCKET, PELL, REEVE, TIB, COMFIT] = [idOf('lark'), idOf('tack'), idOf('docket'), idOf('pell'), idOf('reeve'), idOf('tib'), idOf('comfit')];
const HALLWARDS = townYaw(Math.PI);

/** What there is in the square that isn't people: a pair of boots eight feet high, for a start. */
const THINGS = [{ ...inTown(PLINTH.u, PLINTH.v), r: 1.15 }, { ...inTown(DESK.u, DESK.v), r: 0.5 }, ...STALLS.map((s) => ({ ...inTown(s.u, s.v), r: 1.3 })), ...FRAMES.map((f) => ({ ...inTown(f.u, f.v), r: 0.9 }))];

export class City extends Director {
  private readonly voice = new Voice();
  protected override inTheWay: { x: number; z: number; r: number }[] = THINGS;

  override again(): void {
    super.again();
    this.voice.again();
  }
  hears(world: World, who: number, text: string, was?: string): void {
    this.voice.hears(world, who, text, was);
  }

  protected on(world: World): boolean {
    return world.cost?.scene === 'city';
  }

  protected choose(world: World, h: Hero): Next {
    const c = world.cost as Reckoning;
    const { t } = c;
    this.inTheWay = [...THINGS, ...(world.rival && c.it ? [{ x: world.rival.pos.x, z: world.rival.pos.z, r: 0.38 * c.it.tall }] : [])];
    switch (c.part) {
      case 'road':
        // The size of it. She has been in three towns, and one of them was a street.
        return t < 4.8 && !this.busy ? ['the road', () => ({ from: off(-9.0, 28.4, 1.35), to: at(-1.0, 8, 4.3), fov: 43, by: way(0.16, -0.2, 0.02), slow: 7, on: at(-3, 12, 3), cuts: true, then: townYaw(2.72) }), false] : null;
      case 'desk':
        return this.desk(h, t);
      case 'mark':
        return this.mark(world, t);
      case 'down':
        return this.down(world, h, c, t);
      case 'out':
        return this.out(world, c, t);
      case 'hub':
        return this.hub(world, h, t);
      case 'falls':
        return this.falls(world, c, t);
      case 'dusk':
        return t < 3.4 && !this.busy ? ['nobody', () => ({ from: off(0.55, 11.6, 1.5), to: at(-0.1, -6.4, 1.35), fov: 33, by: way(-0.02, -0.16), slow: 7, on: at(0, -6.4, 1.2), cuts: true, then: HALLWARDS }), false] : null;
      case 'asks':
        return this.asks(world, h, t);
      case 'stays':
      case 'goes':
        return this.answered(world, h, c, t);
      default:
        return null;
    }
  }

  // ---------------------------------------------------------------- a man with a ledger

  private desk(h: Hero, t: number): Next {
    const p = toTown(h.pos.x, h.pos.z);
    if (t < 2.45) return ['name', () => ({ from: at(1.35, 5.75, 1.62), to: at(-2.2, 4.1, 1.14), fov: 35, by: way(-0.1, -0.03, 0), slow: 6, on: at(-1.9, 4.2, 1.2), witness: DOCKET }), true];
    // There is a name. It is only that nobody has got any way of hearing it.
    if (t < 4.55) return ['says it', () => ({ from: at(p.u - 1.72, p.v - 0.62, 1.42), to: at(p.u, p.v, 1.45), fov: 28, by: way(0.05, 0.02, 0), slow: 5, witness: DOCKET }), true];
    if (t < 8.55) return ['up and down', () => ({ from: at(-0.35, 2.92, 1.22), to: at(-3.3, 4.02, 1.25), fov: 30, by: way(-0.05, 0.02, 0), slow: 7, on: at(-3.4, 4.2, 1.35), witness: DOCKET }), true];
    return ['nobody, one', () => ({ from: at(-1.95, 5.05, 1.86), to: at(-3.02, 4.16, 1.08), fov: 33, by: way(-0.03, -0.02, 0), slow: 6, on: at(-2.9, 4.2, 1.1), witness: DOCKET }), true];
  }

  // ---------------------------------------------------------------- the music plays

  private mark(world: World, t: number): Next {
    const r = world.rival;
    const tall = r?.size ?? 1;
    // They have all got the same look on their faces. It isn't for her. She is the one out of focus.
    if (t < 2.75) return ['all of them', () => ({ from: at(0.1, -4.75, 1.46), to: at(0.06, 2.6, 1.34), fov: 37, by: way(-0.02, 0.12, 0), slow: 5, on: at(0.1, 1.2, 1.4), witness: COMFIT, crowd: true, haze: 0.45 }), true];
    // This is where it happens. It has always happened here.
    if (t < 6.1) return ['any moment', () => ({ from: at(-0.55, 0.12, 1.12), to: at(0.16, 2.9, 1.46), fov: 42, by: way(0.03, 0.1, 0.02), slow: 6, haze: 0.45 }), true];
    if (t < LOOKS_UP - 1.2) return ['go out', () => ({ from: at(3.35, 0.35, 1.18), to: at(0.52, 3.0, 1.12), fov: 35, by: way(-0.05, 0.03, 0), slow: 7, on: at(0.6, 2.8, 1.2) }), true];
    // They mean it, too.
    if (t < LOOKS_UP) return ['there she is', () => ({ from: at(0.02, -10.35, 0.92), to: at(0.05, -7.2, 1.16), fov: 39, by: way(0, 0.1, 0.01), slow: 4, on: at(0, -7.5, 1.2), witness: TIB, crowd: true }), true];
    if (tall < 2) {
      if (t < LOOKS_UP + 5.8) return ['that', () => ({ from: at(0.8, -5.2, 1.3), to: at(0, STANDS_AT.v, 1.15), fov: 34, by: way(-0.04, -0.12, 0), slow: 7, on: at(0, STANDS_AT.v, 1.2), crowd: true }), true];
    } else if (t < LOOKS_UP + 5.8) return ['forty feet', () => {
      const from = at(1.08, 5.6, 0.72);
      const [low, high] = [at(0, -3, 1.1), at(0.1, STANDS_AT.v, tall * 0.985)];
      const { cost } = world;
      return { from, to: () => mid(low, high, smooth(((cost?.t ?? 0) - LOOKS_UP - 0.35) / 3.7)), fov: 57, by: way(-0.03, 0.04, 0), slow: 8, on: at(0, -1.4, 2.4), aside: true };
    }, true];
    if (t < LOOKS_UP + 10.15) return ['that’s you', () => ({ from: at(0.42, 0.62, 1.2), to: at(0.72, 2.85, 1.24), fov: 34, by: way(0.02, 0.05, 0), slow: 7, on: at(0.6, 2.8, 1.3), haze: 0.45 }), true];
    // It has. They are even done up wrong in the same place.
    return ['boots', () => ({ from: at(0.3, STANDS_AT.v + 7.1, 1.02), to: at(0.0, STANDS_AT.v, 0.27 * tall), fov: 45, by: way(-0.02, -0.09, 0.03), slow: 7, on: at(0, STANDS_AT.v + 0.9, 1), crowd: true, cuts: true, then: HALLWARDS }), true];
  }

  // ---------------------------------------------------------------- it looks

  private down(world: World, h: Hero, c: Reckoning, t: number): Next {
    const r = world.rival;
    if (!r) return null;
    const tall = r.size;
    const x = c.used.x === undefined ? h.pos.x : c.used.x;
    const z = c.used.z === undefined ? h.pos.z : c.used.z;
    const p = toTown(x, z);
    const face = (up = 1.5): Vec3 => at(0, STANDS_AT.v + 0.14 * tall, tall * up);
    if (t < 2.85) return ['it looks', () => ({ from: this.clear(world, [[0.75, 2.35], [-0.6, 2.4], [0.1, 2.1], [1.5, 2.3], [-1.4, 2.2], [2.1, 1.7]].map(([u, v]) => at(p.u + (u as number), p.v + (v as number), 0.62)), face(1.2)), to: () => mid(at(p.u, p.v, 1.6), face(1.42), 0.62), fov: 54, by: way(-0.03, 0.02, 0.01), slow: 6, on: face(1.2), aside: true }), true];
    // There are ten people in between, and they all think it is them.
    if (t < 4.62) return ['it stoops', () => {
      const from = this.clear(world, [[-1.5, -4.3], [1.4, -4.4], [-2.3, -3.8], [2.4, -3.7], [0.3, -4.7], [-0.8, -3.6]].map(([u, v]) => at(p.u + (u as number), p.v + (v as number), 1.12)), at(p.u, p.v, 1.4));
      return { from, to: at(p.u, p.v, 1.86), fov: 47, by: way(0, 0.14, 0.02), slow: 5, on: at(p.u, p.v, 1.4), crowd: true, aside: true, haze: 0.6 };
    }, true];
    const up = (): Vec3 => ({ x: h.pos.x, y: h.pos.y + 1, z: h.pos.z });
    if (t < 7.75) return ['up she goes', () => ({ from: at(p.u - 1.1, p.v + 4.3, 0.95), to: () => mid(up(), face(1.36), 0.42), fov: 54, by: way(0.04, 0.03, 0.02), slow: 7, on: up, aside: true }), true];
    // From underneath and in front, where there is a face to be seen, and somebody very small for it to be looking at.
    if (t < 9.6) return ['how do you do', () => ({ from: at(-0.5 * tall, STANDS_AT.v + 1.46 * tall, tall * 1.2), to: () => mid(up(), face(1.46), 0.58), fov: 43, by: way(0.12, -0.08, 0.03), slow: 6, on: face(1.4), aside: true }), true];
    // From behind the shoulder it hasn't got hold of.
    return ['only', () => ({ from: () => { const q = up(); const d = way(1.5, 4.7); return v3(q.x + d.x, q.y + 0.36, q.z + d.z); }, to: () => mid(up(), face(1.47), 0.52), fov: 36, by: way(0.02, -0.08, 0), slow: 8, on: face(1.48), crowd: true }), true];
  }

  /** Whichever of these there is nobody's elbow in front of. */
  private clear(world: World, from: readonly Vec3[], to: Vec3): Vec3 {
    const all = [...world.people.filter((p) => p.state !== 'gone'), ...(world.country?.souls ?? []).filter((s) => s.act !== 'gone')].map((p) => p.pos);
    let [best, most] = [from[0] as Vec3, -1];
    from.forEach((f, i) => {
      const d = Math.max(0.1, flat(f, to));
      const [x, z] = [(to.x - f.x) / d, (to.z - f.z) / d];
      let room = 1.2;
      for (const p of all) {
        const along = (p.x - f.x) * x + (p.z - f.z) * z;
        if (along < -0.3 || along > 3) continue;
        // And an elbow of theirs goes as far again as they do.
        room = Math.min(room, Math.abs((p.x - f.x) * z - (p.z - f.z) * x) - 0.6 - 0.2 * Math.max(0, along));
      }
      room -= i * 0.03;
      if (room > most) [best, most] = [f, room];
    });
    return best;
  }

  private out(world: World, c: Reckoning, t: number): Next {
    const spot = temperOf(c.kept) === 'cruel' ? TROUGH : PUT_OUT;
    const h = world.heroes[c.n % world.heroes.length] as Hero;
    if (t < 3.15) return ['over the wall', () => ({ from: off(-13.6, 18.8, 1.0), to: at(LEANS.u + 0.9, 7.4, 6.3), fov: 58, by: way(0.12, -0.05, 0), slow: 6, on: at(spot.u, spot.v, 4) }), true];
    if (t < 5.6) return ['down there', () => ({ from: off(spot.u - 2.7, spot.v + 3.7, 0.85), to: () => ({ x: h.pos.x, y: h.pos.y + 1.05, z: h.pos.z }), fov: 47, by: way(0.05, -0.02, 0.01), slow: 6 }), true];
    return ['a cat', () => ({ from: off(PUT_OUT.u - 0.5, PUT_OUT.v + 3.35, 1.2), to: () => mid({ x: h.pos.x, y: h.pos.y + 1.0, z: h.pos.z }, off(PUT_OUT.u + 1.7, PUT_OUT.v - 0.5, 1.0), 0.42), fov: 37, by: way(0.03, -0.03, 0), slow: 10, cuts: true, then: yawFrom(h, { u: 0, v: 13 }) }), true];
  }

  // ---------------------------------------------------------------- two people who ought to know

  private hub(world: World, h: Hero, t: number): Next {
    // The first there is to be seen of what is on the hooks.
    if (t < 0.6 && this.had('a cat')) return null;
    const who = this.voice.now(world);
    if (this.busy || who === null) return null;
    if (who === LARK && flat(h.pos, inTown(OUT_THERE.lark.u, OUT_THERE.lark.v)) < 10) return ['lark', () => this.of(world, LARK, 2.3, 27, 1.16), false];
    if (who === TACK && flat(h.pos, inTown(OUT_THERE.tack.u, OUT_THERE.tack.v)) < 10) return ['tack', () => this.of(world, TACK, 2.5, 28, 1.42), false];
    return null;
  }

  // ---------------------------------------------------------------- meanwhile

  private falls(world: World, c: Reckoning, t: number): Next {
    const it = c.it;
    if (!it) return null;
    // It was all of that a moment ago. The camera stays where it is, and it is the other thing that moves.
    if (t < 6.3) return ['comes off', () => {
      const tall = it.tall;
      // High enough for whatever it is that is on its way; and for the last of it, near enough to see who that is.
      const [near, up] = tall > 3.4 ? [0, c.kept.just === 'head' || c.kept.just === 'back' ? 0.52 : 0.34] : [-5.2, 0.3];
      const from = this.clear(world, [[3.1, 1.9], [2.4, 2.3], [4.2, 1.3], [-1.6, 2.1], [-3.4, 1.6], [0.4, 1.6], [1.2, 2.4], [-0.6, 2.4]].map(([u, v]) => at((u as number) * (near ? 0.6 : 1), (v as number) + near, near ? 1.62 : 1.95)), at(0, STANDS_AT.v, 2));
      return { from, to: () => at(-0.1, STANDS_AT.v, up * tall + 0.44 * it.tall), fov: tall > 3.4 ? 60 : 40, by: way(-0.06, -0.09, 0.02), slow: 9, on: at(0, STANDS_AT.v, 6), crowd: true, aside: true };
    }, true];
    const who = this.voice.now(world);
    if (t < 8.45) return ['snow', () => ({ ...this.of(world, who !== null && who > 99 ? who : COMFIT, 2.7, 33, 1.4), light: 1.1 }), true];
    if (who === REEVE) return ['again', () => this.of(world, REEVE, 2.7, 31, 1.5), true];
    if (who === DOCKET || t > 8.5) return ['who', () => ({ from: at(-1.2, 5.3, 1.62), to: at(-3.4, 4.2, 1.28), fov: 30, by: way(-0.03, -0.02, 0), slow: 7, on: at(-3.4, 4.2, 1.3), witness: DOCKET, cuts: true }), true];
    return null;
  }

  // ---------------------------------------------------------------- it is only as big as she is

  /** The two of them, from the side they are both on. */
  private pair(a: Vec3, b: Vec3, side: number, far: number, fov: number, up = 1.28): Angle {
    const d = Math.max(0.6, flat(a, b));
    const [x, z] = [(b.x - a.x) / d, (b.z - a.z) / d];
    const m = mid(a, b);
    const f = { x: -z * side, z: x * side };
    const out = far + d * 0.6;
    return { from: v3(m.x + f.x * out - x * 0.4, m.y + up, m.z + f.z * out - z * 0.4), to: v3(m.x, m.y + up - 0.02, m.z), fov, by: v3(-f.x * 0.05, 0, -f.z * 0.05), slow: 9, on: v3(m.x, m.y + 1.2, m.z), crowd: true };
  }
  /** Whichever of them it is, from by the other one's ear. */
  private over(a: Vec3, b: Vec3, far: number, fov: number, side: number): Angle {
    const d = Math.max(0.6, flat(a, b));
    const [x, z] = [(b.x - a.x) / d, (b.z - a.z) / d];
    return { from: v3(b.x - x * far + z * side, b.y + 1.5, b.z - z * far - x * side), to: v3(b.x, b.y + 1.47, b.z), fov, by: v3(x * 0.04, 0, z * 0.04), slow: 9, on: v3(b.x, b.y + 1.45, b.z), crowd: true };
  }

  private asks(world: World, h: Hero, t: number): Next {
    const r = world.rival;
    if (!r) return null;
    const [a, b] = [h.pos, r.pos];
    if (t < 3.2) return ['the two', () => this.pair(a, b, 1, 2.6, 33), true];
    if (t < 5.5) return ['on', () => this.over(a, b, 1.75, 27, 0.42), true];
    if (t < 7.8) return ['got', () => this.over(b, a, 1.7, 27, 0.4), true];
    if (t < 11.0) return ['only a', () => this.over(a, b, 1.45, 25, -0.36), true];
    // Whatever she does about it, she does it standing here.
    return ['may i', () => ({ ...this.pair(a, b, 1, 2.1, 31), cuts: true }), false];
  }

  private answered(world: World, h: Hero, c: Reckoning, t: number): Next {
    const r = world.rival;
    if (!r) return null;
    if (c.part === 'goes') {
      if (t < 5.4) return ['oh', () => this.over(h.pos, r.pos, 2.3, 31, 0.5), false];
      if (t < 11.6) return ['that’s all right', () => this.gone(world, h, r), false];
      return null;
    }
    // It goes and stands behind her, where it thinks it won't be in the way. It is a head taller, with the hood.
    if (t < 1.5) return flat(h.pos, r.pos) < 5 ? ['it comes', () => ({ ...this.pair(h.pos, r.pos, -1, 2.7, 33), to: () => ({ ...mid(h.pos, r.pos), y: h.pos.y + 1.26 }) }), true] : null;
    const who = this.voice.now(world);
    if (t > 9 || who === null) return null;
    if (who === IT) return flat(h.pos, r.pos) < 3 ? ['what do i say', () => this.behindHer(h, r), true] : null;
    if (who === PELL && !this.busy) return ['she never does', () => this.told(world, h, r), false];
    return null;
  }
  /** What there still is of it, past her shoulder; and then where it has all gone. */
  private gone(world: World, h: Hero, r: Hero): Angle {
    const [p, q] = [{ ...r.pos }, { ...h.pos }];
    const d = Math.max(0.6, flat(p, q));
    const [x, z] = [(p.x - q.x) / d, (p.z - q.z) / d];
    const up = (): number => smooth(((world.cost?.t ?? 0) - 6.4) / 4.6);
    const to = (): Vec3 => { const k = up(); const m = mid(q, p, lerp(0.62, 1.1, k)); return v3(m.x, q.y + lerp(1.18, 4.3, k), m.z); };
    return { from: v3(q.x - x * 1.75 + z * 1.0, q.y + 0.95, q.z - z * 1.75 - x * 1.0), to, fov: 44, by: v3(0, 0.02, 0), slow: 9, on: () => v3(p.x, p.y + 1.3, p.z), crowd: true, cuts: true, then: HALLWARDS };
  }
  /** Somebody small, telling it. From whichever side she isn't. */
  private told(world: World, h: Hero, r: Hero): Angle {
    const pell = (soulBy(world, PELL) ?? r).pos;
    const [x, z] = [r.pos.x - pell.x, r.pos.z - pell.z];
    const m = mid(pell, r.pos);
    const side = (h.pos.x - m.x) * -z + (h.pos.z - m.z) * x > 0 ? -1 : 1;
    return this.pair(pell, r.pos, side, 1.75, 34, 1.12);
  }
  /** Somebody, and whoever is looking over their shoulder. */
  private behindHer(h: Hero, r: Hero): Angle {
    const d = Math.max(0.5, flat(h.pos, r.pos));
    const [x, z] = [(h.pos.x - r.pos.x) / d, (h.pos.z - r.pos.z) / d];
    const at_ = (a: number, s: number, up: number): Vec3 => v3(h.pos.x + x * a + z * s, h.pos.y + up, h.pos.z + z * a - x * s);
    return { from: at_(2.05, 0.72, 1.46), to: () => ({ ...mid(h.pos, r.pos, 0.42), y: h.pos.y + 1.33 }), fov: 33, by: v3(-x * 0.05, 0, -z * 0.05), slow: 9, on: () => ({ ...mid(h.pos, r.pos, 0.35), y: h.pos.y + 1.4 }), crowd: true, cuts: true };
  }
}

const yawFrom = (h: Hero, to: { u: number; v: number }): number => {
  const p = inTown(to.u, to.v);
  return Math.atan2(p.x - h.pos.x, p.z - h.pos.z);
};
