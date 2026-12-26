// A front room. There are only two people in it, and one of them can't say anything, so somebody has got to know when to
// look at which. It is all from the inside, with the door shut; until it is light, and it is all from the step.

import { BUCKET, CASEMENT, CHAIRS, HERS, HER_DOOR, LAST_CHAIR, ROOM, STOOL } from '../sim/city.ts';
import type { Company } from '../sim/chair.ts';
import { soulBy } from '../sim/country.ts';
import type { Reaction } from '../sim/fire.ts';
import type { Reckoning } from '../sim/reckon.ts';
import { idOf } from '../sim/souls.ts';
import type { Hero, World } from '../sim/types.ts';
import { forward, v3, type Vec3 } from '../sim/vec.ts';
import * as W from '../sim/words/chair.ts';
import { Voice } from './city.ts';
import { Director, at, mid, way, type Angle, type Next } from './director.ts';

const ENID = idOf('enid');
/** How high up everybody's face is, on their knees, and off them. */
const FACE: Record<number, readonly [number, number]> = { [idOf('comfit')]: [1.05, 1.3], [idOf('wick')]: [0.7, 0.8], [idOf('peg')]: [1.17, 1.46], [idOf('hask')]: [1.24, 1.6], [idOf('ivy')]: [1.04, 1.3] };
const HER = at(BUCKET.u, BUCKET.v, 0.98);
const YOU = at(STOOL.u, STOOL.v, 1.1);
const THE_ONE = CHAIRS[LAST_CHAIR] as (typeof CHAIRS)[number];
/** What there is by the hearth, that nobody has touched. */
const TEA = at(16.4, -3.56, 0.5);

/** Things that she says, and where to look while she does. */
const HINTS: Readonly<Record<Reaction, readonly (() => Angle)[]>> = {
  laugh: [
    () => ({ from: at(14.0, -4.62, 0.98), to: at(13.85, -5.95, 0.5), fov: 37, by: way(0.05, 0), slow: 6, on: at(13.85, -5.95, 0.5), crowd: true }),
    () => ({ from: at(16.05, -4.55, 1.02), to: at(16.85, -5.75, 0.5), fov: 38, by: way(0.02, -0.03), slow: 6, on: at(16.85, -5.75, 0.5), crowd: true }),
  ],
  wince: [
    () => ({ from: at(14.35, -4.3, 1.36), to: at(16.3, -6.25, 1.36), fov: 33, by: way(0.07, 0), slow: 6, on: at(16.0, -6.2, 1.4), crowd: true }),
    () => ({ from: at(14.55, -3.5, 1.16), to: TEA, fov: 29, by: way(0.03, -0.01), slow: 6, on: TEA, crowd: true }),
  ],
  boots: [
    () => ({ from: at(16.1, -3.62, 0.92), to: at(15.66, -4.3, 0.62), fov: 31, by: way(-0.02, -0.02), slow: 6, on: at(15.66, -4.3, 0.62), crowd: true }),
    () => ({ from: at(16.1, -3.62, 0.92), to: at(15.66, -4.3, 0.62), fov: 31, by: way(-0.02, -0.02), slow: 6, on: at(15.66, -4.3, 0.62), crowd: true }),
  ],
  pour: [
    () => ({ from: at(14.55, -3.5, 1.16), to: TEA, fov: 29, by: way(0.03, -0.01), slow: 6, on: TEA, crowd: true }),
    () => ({ from: at(14.1, -3.4, 1.35), to: at(17.2, -5.3, 1.98), fov: 37, by: way(0.02, 0.09), slow: 7, on: at(17.2, -5.0, 2.0), crowd: true }),
  ],
};

export class FrontRoom extends Director {
  private readonly voice = new Voice();

  override again(): void {
    super.again();
    this.voice.again();
  }
  hears(world: World, who: number, text: string, was?: string): void {
    this.voice.hears(world, who, text, was);
  }
  protected on(world: World): boolean {
    return world.cost?.scene === 'chair' && !!world.cost.company;
  }

  protected choose(world: World, h: Hero): Next {
    const c = world.cost as Reckoning;
    const m = c.company as Company;
    // Whatever she is saying, if it is her; and they are singing, whoever else is.
    const says = this.voice.now(world) === ENID ? this.voice.line(world) : null;
    switch (c.part) {
      case 'in':
        return this.comesIn(world, h, says);
      case 'talk':
        return this.talk(c, m, says);
      case 'sings':
        return this.sings(c, m, says);
      case 'sits':
        return this.sits(world, c, says);
      default:
        return this.step(world, h, c, m);
    }
  }

  // ---------------------------------------------------------------- with the door shut

  /** Her, from by the fire: she is sat with her face to it. */
  private readonly her = (): Angle => ({ from: at(16.42, -2.86, 1.2), to: HER, fov: 32, by: way(-0.03, -0.05), slow: 8, on: HER, crowd: true });
  /** And with everything that there is of her, up the wall and all. */
  private readonly all = (): Angle => ({ from: at(13.42, -1.8, 1.48), to: at(15.35, -4.72, 1.14), fov: 48, by: way(0.03, -0.05), slow: 8, on: HER, crowd: true });
  /** Two people by a fire. */
  private readonly two = (): Angle => ({ from: at(13.16, -3.24, 1.26), to: at(15.7, -3.72, 0.96), fov: 47, by: way(0.05, 0), slow: 10, on: at(15.5, -3.6, 1), crowd: true });
  private readonly you = (): Angle => ({ from: at(14.92, -4.16, 1.22), to: at(STOOL.u, STOOL.v, 1.06), fov: 36, by: way(0.01, 0.04), slow: 6, on: YOU, crowd: true });

  private comesIn(world: World, h: Hero, says: string | null): Next {
    if (says === W.WHO_IS_THAT) return ['is that yours', () => ({ from: at(15.1, -3.75, 1.24), to: at(12.95, -2.05, 1.24), fov: 38, by: way(-0.04, 0.03), slow: 6, on: at(12.95, -2.1, 1.3), crowd: true }), true];
    if (says === W.IN[1]) return ['eleven', () => ({ from: at(12.62, -4.85, 1.0), to: at(15.1, -6.05, 0.6), fov: 43, by: way(0.09, 0), slow: 7, on: at(13.85, -5.95, 0.6), crowd: true }), true];
    if (says === W.IN[2]) return ['tuesday', () => ({ from: at(14.42, -4.72, 0.98), to: at(THE_ONE.u, THE_ONE.v, 0.52), fov: 35, by: way(0.02, -0.05), slow: 6, on: at(THE_ONE.u, THE_ONE.v, 0.5), crowd: true }), true];
    if (says === W.IN[3]) return ['a stool', this.her, true];
    if (h.state === 'sit' || this.had('a stool')) return ['by the fire', this.two, true];
    void world;
    return ['somebody in', () => ({ from: at(12.62, -2.98, 1.6), to: at(15.5, -4.2, 1.02), fov: 49, by: way(0.06, -0.02), slow: 9, on: HER, crowd: true }), true];
  }

  private talk(c: Reckoning, m: Company, says: string | null): Next {
    if (m.asking) {
      // Not if they have already thought of something.
      if (!m.lean && says) for (const [f, list] of Object.entries(W.WANTS) as [Reaction, readonly string[]][]) {
        const i = list.indexOf(says);
        if (i >= 0) return [`${f} ${i}`, HINTS[f][i] as () => Angle, true];
      }
      return ['by the fire', this.two, true];
    }
    if (says === W.OPENS[0]) return ['jam', HINTS.pour[0] as () => Angle, true];
    if (!m.now) return says ? ['her', this.her, true] : ['by the fire', this.two, true];
    const lines = W.KNOWN[m.now];
    const i = says ? lines.indexOf(says) : -1;
    if (i < 0) return m.found.at(-1) === m.now && !this.had(`known ${m.now}`) ? ['you', this.you, true] : ['by the fire', this.two, true];
    if (says === W.KNOWN.pour[1]) return ['the white one', () => ({ from: at(13.72, -2.05, 1.62), to: at(ROOM.u0 + 0.03, -2.74, 2.02), fov: 30, by: way(-0.06, -0.01), slow: 6, on: at(ROOM.u0 + 0.03, -2.7, 2.05), crowd: true }), true];
    // It is the last but one that does it.
    if (c.used.off === undefined && i >= lines.length - 2) return [`off ${m.now}`, this.all, true];
    return [`known ${m.now}`, this.her, true];
  }

  /** It gets in at the window. */
  private sings(c: Reckoning, m: Company, says: string | null): Next {
    if (c.t < 3.2) return ['them again', () => ({ from: at(14.5, -4.52, 1.52), to: at(ROOM.u0, CASEMENT.v + 0.02, 1.2), fov: 41, by: way(-0.06, -0.01), slow: 6, on: at(10.4, CASEMENT.v, 1), crowd: true }), true];
    // From where she has just got up, so that away is towards it.
    if (m.shut === 0) return ['a good push', () => ({ from: at(17.0, -1.72, 1.66), to: at(14.0, -4.05, 1.06), fov: 47, on: at(15.2, -3.6, 1.1), crowd: true, steer: true }), true];
    const s = c.t - c.n;
    if (s < 1.0) return ['shut', () => ({ from: at(13.95, -6.0, 1.5), to: at(12.52, -4.62, 1.3), fov: 46, by: way(-0.04, 0.02), slow: 5, on: at(12.6, CASEMENT.v, 1.3), crowd: true }), true];
    if (s < 3.4) return ['off again', this.all, true];
    return says ? ['her', this.her, true] : ['by the fire', this.two, true];
  }

  /** It is only a chair. */
  private sits(world: World, c: Reckoning, says: string | null): Next {
    if (c.t < 3.1) return ['her', this.her, true];
    const it = world.rival;
    if (it && c.used.till && (says === W.SIT_DOWN || c.t > c.used.till - 2.8)) return ['and all', () => ({ from: at(14.55, -2.75, 1.38), to: at(15.75, -5.85, 0.88), fov: 44, by: way(0.03, -0.04), slow: 8, on: at(15.5, -5.8, 0.9), crowd: true }), true];
    if (c.once.includes('down') && c.t > c.n + 2.0) return ['only a chair', () => ({ from: at(THE_ONE.u + 1.42, -3.86, 1.26), to: at(THE_ONE.u + 0.16, THE_ONE.v + 0.12, 0.66), fov: 41, by: way(-0.02, -0.05), slow: 14, on: at(THE_ONE.u, THE_ONE.v, 0.95), crowd: true }), true];
    return ['gets up', () => ({ from: at(16.5, -3.0, 1.42), to: at(14.95, -5.6, 0.86), fov: 42, by: way(-0.03, -0.02), slow: 9, on: at(THE_ONE.u, THE_ONE.v, 0.8), crowd: true }), true];
  }

  // ---------------------------------------------------------------- with it open

  private step(world: World, h: Hero, c: Reckoning, m: Company): Next {
    const who = this.voice.now(world);
    if (c.once.includes('out')) {
      const door = at(HERS.u - 0.27, HER_DOOR.v, 1.1);
      // They have gone, and it is the first thing that there is to hear.
      if (who === ENID && this.voice.line(world) === W.ON_THE_STEP[1]) return ['listens', () => ({ from: at(10.45, -3.05, 1.2), to: at(HERS.u - 0.27, HER_DOOR.v, 1.24), fov: 31, by: way(0.03, 0.02), slow: 7, on: door, crowd: true, witness: ENID }), true];
      if (who !== null && who >= 0 && who !== ENID) return [`said ${who}`, () => this.of(world, who, 2.1, 32, who === idOf('pell') ? 1.05 : who === idOf('tack') ? 1.34 : 1.5), true];
      // A few candles on the ground; and three of them, on a step, with nothing that they have to do.
      if (this.had('listens')) return ['the birds', () => ({ from: at(5.3, -5.0, 0.86), to: at(HERS.u - 0.6, HER_DOOR.v - 0.05, 1.42), fov: 34, by: way(0.05, 0.02, 0.01), slow: 12, on: door, crowd: true, clear: 1.6 }), true];
      return ['the step', () => ({ from: at(8.7, -3.25, 1.42), to: at(HERS.u - 0.1, HER_DOOR.v + 0.1, 1.06), fov: 40, by: way(0.05, 0.02), slow: 8, on: door, crowd: true }), true];
    }
    // The first thing she has ever said that was any use to anybody.
    if (who !== null && who < 0) return [`says ${m.told}`, () => this.face(h), true];
    if (who !== null && c.t > 4.2) return [`they ${who}`, () => this.of(world, who, 1.9, 34, FACE[who]?.[c.used[`up ${soulBy(world, who)?.key}`] === undefined ? 0 : 1] ?? 1.3), true];
    if (m.told > W.TELLS.length && who === null) return ['nothing', () => this.face(h), true];
    return ['on the step', () => ({ from: at(6.7, -4.3, 1.5), to: at(11.1, -1.95, 1.18), fov: 38, by: way(0.07, 0.03), slow: 10, on: at(10.6, -2.1, 1.2), crowd: true }), true];
  }
  private face(h: Hero): Angle {
    const f = forward(h.yaw);
    const on = v3(h.pos.x, h.pos.y + 1.46, h.pos.z);
    const from: Vec3 = v3(h.pos.x + f.x * 1.75 - f.z * 0.36, h.pos.y + 1.42, h.pos.z + f.z * 1.75 + f.x * 0.36);
    return { from, to: mid(on, on), fov: 30, by: v3(-f.x * 0.04, 0, -f.z * 0.04), slow: 7, on, crowd: true };
  }
}
