// Two test players, who can only see their own half of the screen, and have to talk to each other. One of them never
// rings anything: they go where they are told. The other one never hits anybody: they look, and point, and shout.

import type { Way } from '../sim/friend.ts';
import type { Percept } from '../sim/percept.ts';
import { Rng } from '../sim/rng.ts';
import { idle } from '../sim/step.ts';
import type { CryId, Intent } from '../sim/types.ts';
import { turn, wrap } from '../sim/vec.ts';
import type { Skill } from './tester.ts';

/** Which way that is, from wherever they happen to be looking. */
const TURNS: Record<Way, number | null> = { on: 0, left: Math.PI / 2, right: -Math.PI / 2, back: Math.PI, there: null };

abstract class Hands {
  protected readonly rng: Rng;
  protected readonly skill: Skill;
  protected view: number;
  protected t = 0;
  private press = { jump: 0, dodge: 0, strike: 0, ring: 0 };
  private judged = new Map<number, boolean>();
  private seen: Percept[] = [];

  constructor(seed: number, skill: Skill, view: number) {
    this.rng = new Rng(seed ^ 0x2f6e2b1);
    this.skill = skill;
    this.view = view;
  }
  shown(view: number): void {
    this.view = view;
  }
  protected tap(k: 'jump' | 'dodge' | 'strike' | 'ring', long = 0.08): void {
    this.press[k] = long;
  }
  play(now: Percept, dt: number): Intent {
    this.t += dt;
    this.seen.push(now);
    const p = this.seen.length > Math.round(this.skill.reaction / dt) ? (this.seen.shift() as Percept) : (this.seen[0] as Percept);
    for (const k of ['jump', 'dodge', 'strike', 'ring'] as const) this.press[k] = Math.max(0, this.press[k] - dt);
    let out = this.duck(p) ?? this.think(p, now, dt);
    if (this.t < 0.5) out = {};
    return { ...idle(this.view), jump: this.press.jump > 0, dodge: this.press.dodge > 0, strike: this.press.strike > 0, ring: this.press.ring > 0, ...out };
  }
  /** Gets out of the way of whatever it can see coming. */
  private duck(p: Percept): Partial<Intent> | null {
    for (const q of p.people) {
      if (!q.winding && !q.lunging) {
        this.judged.delete(q.id);
        continue;
      }
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      if (q.herald || this.judged.has(q.id) || (d > 4.2 && !q.lunging)) continue;
      const will = this.rng.chance(this.skill.dodges);
      this.judged.set(q.id, will);
      if (!will || !p.free) continue;
      this.tap('dodge');
      return this.stick(Math.atan2(q.x - p.x, q.z - p.z) + (this.rng.chance(0.5) ? 1.7 : -1.7));
    }
    return null;
  }
  /** The stick, that way across the ground. */
  protected stick(yaw: number, hard = 1): Partial<Intent> {
    const a = wrap(yaw - this.view);
    return { mx: -Math.sin(a) * hard, my: Math.cos(a) * hard, view: this.view };
  }
  protected look(yaw: number, dt: number, rate = 3): void {
    this.view = turn(this.view, yaw, rate * dt);
  }
  protected abstract think(p: Percept, now: Percept, dt: number): Partial<Intent>;
}

/** Goes where they are told. Whatever they are when they get there, they make the most of it. */
export class Framed extends Hands {
  private told: { way: Way; at: number; yaw: number } | null = null;
  private last = 0;
  /** Somebody has called across the field. */
  hear(way: Way): void {
    this.told = { way, at: this.t, yaw: this.view + (TURNS[way] ?? 0) };
  }
  protected think(p: Percept, _now: Percept, dt: number): Partial<Intent> {
    const beaten = p.people.find((q) => q.beaten);
    if (beaten || p.over) return {};
    const near = [...p.people].filter((q) => q.onFeet && !q.herald).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
    const alone = p.people.filter((q) => !q.herald).length <= 1;
    if ((p.legend && p.crowd > 0) || alone) {
      // Whoever believes it, and is nearest. Then the next one.
      const to = near.find((q) => q.believing) ?? (alone ? near[0] : undefined);
      if (to) {
        const yaw = Math.atan2(to.x - p.x, to.z - p.z);
        this.look(yaw, dt);
        const d = Math.hypot(to.x - p.x, to.z - p.z);
        if (d < (p.legend ? 5 : 2.6) && this.t - this.last > this.skill.mash) {
          this.last = this.t;
          this.tap('strike');
        }
        return this.stick(yaw, d > 1.6 ? 1 : 0.2);
      }
    }
    // It is lying about somewhere, and nobody can hit anybody without it.
    if (p.tongue && !p.legend) return this.stick(Math.atan2(p.tongue.x - p.x, p.tongue.z - p.z));
    const close = near[0];
    if (close && Math.hypot(close.x - p.x, close.z - p.z) < 1.9 && this.t - this.last > this.skill.mash && this.rng.chance(this.skill.brawls)) {
      this.last = this.t;
      this.tap('strike');
      return this.stick(Math.atan2(close.x - p.x, close.z - p.z), 0.4);
    }
    if (!this.told || this.t - this.told.at > 1.6 || this.told.way === 'there') return {};
    return this.stick(this.told.yaw + this.rng.range(-1, 1) * this.skill.wobble);
  }
}

/** Looks, points, and shouts. */
export class Framer extends Hands {
  private round = 1;
  private nothing = 0;
  private hits = 0;
  readonly promised: { cry: CryId; got: CryId | null; at: number; free: boolean }[] = [];
  private due: { cry: CryId; at: number; free: boolean } | null = null;

  protected think(p: Percept, now: Percept, dt: number): Partial<Intent> {
    const you = p.friend;
    if (this.due && (now.friend?.legend === this.due.cry || this.t > this.due.at + 0.6)) {
      this.promised.push({ cry: this.due.cry, got: now.friend?.legend ?? null, at: this.due.at, free: this.due.free });
      this.due = null;
    }
    if (!you || p.over || p.people.some((q) => q.beaten)) return {};
    const yaw = Math.atan2(you.x - p.x, you.z - p.z);
    this.look(yaw, dt);
    const d = Math.hypot(you.x - p.x, you.z - p.z);
    if (you.lined && !you.legend && !now.friend?.legend && p.free && !this.due) {
      this.tap('ring');
      // They may have walked out of it in the time it takes to press anything. That isn't the picture's fault.
      if (now.friend?.lined) this.due = { cry: now.friend.lined, at: this.t, free: now.free };
      return { glimpse: false };
    }
    // Whoever has got in between them.
    const close = p.people.filter((q) => q.onFeet && !q.herald).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
    if (close && Math.hypot(close.x - p.x, close.z - p.z) < 1.9 && this.t > this.hits) {
      this.hits = this.t + this.skill.mash / this.skill.brawls;
      this.tap('strike');
      return this.stick(Math.atan2(close.x - p.x, close.z - p.z), 0.4);
    }
    this.nothing = p.frames.length === 0 && !you.legend ? this.nothing + dt : 0;
    if (this.nothing > 4) {
      this.round *= -1;
      this.nothing = 0;
    }
    // Keep back, and if there is nothing to be made of it from here, go round to where there might be.
    const go = d < 6 ? yaw + Math.PI : d > 14 ? yaw : this.nothing > 0.6 ? yaw + 1.45 * this.round : null;
    return { ...(go === null ? {} : this.stick(go, 0.9)), glimpse: true };
  }
}
