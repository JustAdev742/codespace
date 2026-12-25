// A test player. It has a stick, a camera, five buttons, a pair of eyes and slow reactions, and it
// never touches anything else.

import type { CryId, Intent } from '../sim/types.ts';
import type { Percept, SeenPerson } from '../sim/percept.ts';
import { Rng } from '../sim/rng.ts';
import { DEG, clamp, forward, rightOf, turn, wrap } from '../sim/vec.ts';

export interface Skill {
  /** Seconds between something happening and doing anything about it. */
  reaction: number;
  /** How far off the stick is, in radians. */
  wobble: number;
  /** How often it tries to get out of the way of a blow it has seen coming. */
  dodges: number;
  /** How near the middle of a knot is near enough. */
  care: number;
  /** Seconds between presses when it is hitting things. */
  mash: number;
  /** How often it fights whoever is in the way instead of running past. */
  brawls: number;
}

export const SKILLS = {
  sharp: { reaction: 0.17, wobble: 3 * DEG, dodges: 0.9, care: 0.55, mash: 0.2, brawls: 0.25 },
  steady: { reaction: 0.25, wobble: 7 * DEG, dodges: 0.65, care: 0.85, mash: 0.3, brawls: 0.4 },
  clumsy: { reaction: 0.36, wobble: 13 * DEG, dodges: 0.35, care: 1.05, mash: 0.42, brawls: 0.55 },
} satisfies Record<string, Skill>;

export interface Attempt {
  promised: CryId;
  got: CryId | null;
}

export class Tester {
  private rng: Rng;
  private seen: Percept[] = [];
  private t = 0;
  private view: number;
  private goal: { id: number; since: number } | null = null;
  private press = { jump: 0, dodge: 0, strike: 0, ring: 0 };
  private nextHit = 0;
  private nextJump = 0;
  private busy = 0;
  private judged = new Map<number, boolean>();
  private hold = 0;
  private scan = 1;
  private bored = 0;
  private bias = 0;
  /** Where it was a moment ago, and which way it is going round something. */
  private step = { x: 0, z: 0, at: 0 };
  private round: { by: number; until: number } | null = null;
  private was: { legend: CryId | null; at: number } = { legend: null, at: 0 };
  private waiting: { promised: CryId; until: number; heard: number } | null = null;
  /** Nothing to do but look. A person lets go of the mouse here, or at least stops swinging it. */
  watching = false;
  /** Every time it did what the picture said, and what came of it. */
  readonly attempts: Attempt[] = [];

  private readonly skill: Skill;
  /** What it says to the last man. */
  private readonly mercy: boolean;

  /** The picture has been turned round for it, and it goes on from there like anybody else. */
  shown(view: number): void {
    this.view = view;
  }

  constructor(seed: number, skill: Skill, view: number, mercy = true) {
    this.rng = new Rng(seed ^ 0x5bd1e995);
    this.skill = skill;
    this.view = view;
    this.mercy = mercy;
  }

  /** Looks at the screen, and says what its hands are doing for the next sixtieth of a second. */
  play(now: Percept, dt: number): Intent {
    this.t += dt;
    this.seen.push(now);
    const lag = Math.round(this.skill.reaction / dt);
    const p = this.seen.length > lag ? (this.seen.shift() as Percept) : (this.seen[0] as Percept);
    for (const k of ['jump', 'dodge', 'strike', 'ring'] as const) this.press[k] = Math.max(0, this.press[k] - dt);
    if (this.t % 0.7 < dt) this.bias = this.rng.range(-1, 1) * this.skill.wobble;

    if (this.waiting) {
      const shout = now.shouted[this.waiting.heard];
      if (shout) {
        this.attempts.push({ promised: this.waiting.promised, got: shout });
        this.waiting = null;
      } else if (this.t > this.waiting.until) {
        this.attempts.push({ promised: this.waiting.promised, got: null });
        this.waiting = null;
      }
    }

    // Hands off everything while the pose is held.
    if (this.hold > 0) {
      this.hold -= dt;
      return this.out(0, 0, p);
    }
    // Nothing left to do but watch.
    this.watching = p.over;
    if (p.over) return this.out(0, 0, p);

    const beaten = p.people.find((q) => q.beaten);
    if (beaten) return this.lastWord(p, beaten);

    // Get out of the way of what it can see coming.
    for (const q of p.people) {
      if (!q.winding && !q.lunging) {
        this.judged.delete(q.id);
        continue;
      }
      if (q.herald || this.judged.has(q.id)) continue;
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (d > 4.2 && !q.lunging) continue;
      const will = this.rng.chance(this.skill.dodges);
      this.judged.set(q.id, will);
      if (will && p.free) {
        this.press.dodge = 0.08;
        this.busy = this.t + 0.4 + this.skill.reaction;
        const side = this.rng.chance(0.5) ? 1 : -1;
        const a = Math.atan2(p.x - q.x, p.z - q.z) + side * 70 * DEG;
        return this.toward(p, a, 1);
      }
    }

    // Belief is still spreading for a second or two after the shout, and it is no use when it has nearly gone.
    if (p.legend !== this.was.legend) this.was = { legend: p.legend, at: this.t };
    if (p.legend && (p.crowd >= 2 || this.t - this.was.at < 1.5)) return this.beLegendary(p);
    if (p.tongue && !p.legend) return this.goTo(p, p.tongue.x, p.tongue.z);

    // When there are only a couple of them left there is nothing for it but to hit them.
    const upright = p.people.filter((q) => !q.herald && q.onFeet);
    if (p.knots.length === 0) {
      this.bored += dt;
      const near = this.nearest(p, upright);
      if (near && this.bored > 0.8) return this.brawl(p, near);
      // Look round for one.
      this.view = wrap(this.view + this.scan * 2.4 * dt);
      return this.out(0, 0, p);
    }
    this.bored = 0;
    return this.makeForKnot(p, now, upright);
  }

  private makeForKnot(p: Percept, now: Percept, upright: SeenPerson[]): Intent {
    if (p.onKnot && p.picture) {
      const k = [...p.knots].sort((a, b) => this.far(p, a) - this.far(p, b))[0];
      // It knows what its own hands have just done.
      const settled = this.t > this.busy;
      if (k && this.far(p, k) < this.skill.care && p.free && !p.airborne && settled) {
        this.waiting = { promised: p.picture, until: this.t + 1.6, heard: now.shouted.length };
        this.press.ring = 0.08;
        this.hold = 0.95 + this.skill.reaction;
        this.goal = null;
        return this.out(0, 0, p);
      }
    }
    let k = p.knots.find((q) => q.id === this.goal?.id);
    if (!k || (this.goal && this.t - this.goal.since > 7)) {
      // The nearest, unless there is a crowd standing on it.
      const cost = (q: { x: number; z: number }): number =>
        this.far(p, q) + 1.6 * upright.filter((u) => Math.hypot(u.x - q.x, u.z - q.z) < 2.2).length + this.rng.range(0, 1.5);
      k = [...p.knots].sort((a, b) => cost(a) - cost(b))[0];
      this.goal = k ? { id: k.id, since: this.t } : null;
    }
    if (!k) return this.out(0, 0, p);
    // Somebody in the way?
    const a = Math.atan2(k.x - p.x, k.z - p.z);
    const block = upright.find(
      (q) => Math.hypot(q.x - p.x, q.z - p.z) < 2 && Math.abs(wrap(Math.atan2(q.x - p.x, q.z - p.z) - a)) < 0.6,
    );
    if (block && this.rng.chance(this.skill.brawls * 0.2)) this.hit();
    if (k.y - p.y > 0.6 && this.far(p, k) < 3.1 && !p.airborne && this.t > this.nextJump) {
      this.press.jump = 0.3;
      this.nextJump = this.t + 0.7 + this.skill.reaction;
      this.busy = this.t + 0.55 + this.skill.reaction;
    }
    return this.goTo(p, k.x, k.z);
  }

  private beLegendary(p: Percept): Intent {
    const prey = p.people.filter((q) => q.believing && q.onFeet);
    const heard = p.people.find((q) => q.herald && Math.hypot(q.x - p.x, q.z - p.z) < 9);
    // Somebody is telling the truth. Stop them.
    if (heard && this.skill.dodges > 0.5 && heard.winding) return this.brawl(p, heard);
    const near = this.nearest(p, prey);
    if (!near) {
      this.view = wrap(this.view + this.scan * 0.045);
      return this.out(0, 0, p);
    }
    const d = Math.hypot(near.x - p.x, near.z - p.z);
    const reach = { fire: 4.2, wings: 4.6, horns: 5.5, giant: 7.5, arms: 2.4, crows: 6.5, iron: 2.8, ghost: 5, water: 3.8, twin: 2.8 }[p.legend as CryId];
    if (d < reach) {
      if ((p.legend === 'horns' || p.legend === 'crows') && d > 2.2 && this.t > this.nextHit) {
        this.nextHit = this.t + 0.55 + this.skill.mash;
        this.press.dodge = 0.08;
      } else this.hit();
    }
    return this.goTo(p, near.x, near.z);
  }

  private brawl(p: Percept, q: SeenPerson): Intent {
    if (Math.hypot(q.x - p.x, q.z - p.z) < 2.5) this.hit();
    return this.goTo(p, q.x, q.z);
  }

  private lastWord(p: Percept, q: SeenPerson): Intent {
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (d > 2.8) return this.goTo(p, q.x, q.z);
    this.watching = true;
    if (this.t > this.nextHit) {
      this.nextHit = this.t + 1.3;
      if (this.mercy) this.press.ring = 0.08;
      else this.press.strike = 0.08;
    }
    return this.out(0, 0, p);
  }

  private hit(): void {
    if (this.t < this.nextHit) return;
    this.nextHit = this.t + this.skill.mash;
    this.press.strike = 0.07;
  }

  private far(p: Percept, q: { x: number; z: number }): number {
    return Math.hypot(q.x - p.x, q.z - p.z);
  }

  private nearest(p: Percept, list: SeenPerson[]): SeenPerson | null {
    return [...list].sort((a, b) => this.far(p, a) - this.far(p, b))[0] ?? null;
  }

  private goTo(p: Percept, x: number, z: number): Intent {
    const a = Math.atan2(x - p.x, z - p.z);
    const d = Math.hypot(x - p.x, z - p.z);
    return this.toward(p, a, clamp(d / 0.8, 0.35, 1));
  }

  /** Pushes the stick towards a bearing in the world, and brings the camera round behind it. */
  private toward(p: Percept, a: number, m: number): Intent {
    this.view = turn(this.view, a, Math.max(0.006, Math.abs(wrap(a - this.view)) * 0.055));
    // Pushing at something that isn't going to move. Hop, and try to one side.
    if (this.t - this.step.at > 0.45) {
      if (this.t - this.step.at < 0.6 && m > 0.5 && p.free && Math.hypot(p.x - this.step.x, p.z - this.step.z) < 0.35) {
        this.round = { by: (this.rng.chance(0.5) ? 1 : -1) * 1.5, until: this.t + 0.7 };
        this.press.jump = 0.12;
      }
      this.step = { x: p.x, z: p.z, at: this.t };
    }
    if (this.round && this.t > this.round.until) this.round = null;
    const world = a + this.bias + (this.round?.by ?? 0);
    // The bonfire is in the way more often than you would think.
    const f = forward(world);
    const r = rightOf(world);
    let x = f.x;
    let z = f.z;
    const ahead = -p.x * f.x - p.z * f.z;
    const side = -p.x * r.x - p.z * r.z;
    if (ahead > 0 && ahead < 4 && Math.abs(side) < 1.9) {
      const s = side > 0 ? -1 : 1;
      x += r.x * s * 0.9;
      z += r.z * s * 0.9;
    }
    const n = Math.hypot(x, z);
    const vf = forward(this.view);
    const vr = rightOf(this.view);
    return this.out(((x * vr.x + z * vr.z) / n) * m, ((x * vf.x + z * vf.z) / n) * m, p);
  }

  private out(mx: number, my: number, _p: Percept): Intent {
    return {
      mx,
      my,
      view: this.view,
      jump: this.press.jump > 0,
      dodge: this.press.dodge > 0,
      strike: this.press.strike > 0,
      ring: this.press.ring > 0,
      glimpse: false,
    };
  }
}
