// The camera: five metres back, never through a wall, and always interested in who is looking at her.

import { noise3 } from '../render/noise.ts';
import { over } from '../sim/solids.ts';
import type { Hero, World } from '../sim/types.ts';
import { clamp, flat, forward, lerp, rightOf, smooth, wrap, yawTo, type Vec3 } from '../sim/vec.ts';

const BACK = 5;
const HIGH = 1.36;
export const FOV = 52;

export class Eye {
  yaw: number;
  pitch = 0.17;
  dist = BACK;
  fov = FOV;
  readonly at: Vec3 = { x: 0, y: 0, z: 0 };
  readonly pos: Vec3 = { x: 0, y: 2, z: 5 };
  readonly look: Vec3 = { x: 0, y: 1, z: 0 };
  /** How sharp the picture is and where. */
  focus = BACK;
  private want = BACK;
  private room = BACK;
  private trauma = 0;
  private t = 0;
  private side = 0.34;
  /** Looks up a little when there is something enormous to look at. */
  private tip = 0;
  /** Raised to see over something. */
  private lift = 0;
  /** Seconds since the player last moved the camera themselves. */
  private idle = 9;
  /** Drift round behind her as she runs, for anybody without a hand on the mouse. */
  helps = false;
  private started = false;
  /** An angle the story would like, and how much. */
  private hint: { yaw: number; pull: number; left: number } | null = null;

  constructor(yaw: number) {
    this.yaw = yaw;
  }

  jolt(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  turn(dx: number, dy: number): void {
    if (Math.abs(dx) + Math.abs(dy) > 1e-4) {
      this.idle = 0;
      this.hint = null;
    }
    this.yaw = wrap(this.yaw - dx);
    this.pitch = clamp(this.pitch + dy, -0.32, 0.95);
  }

  /** Swings gently round until the witness, the hero and the thing behind her are all in the picture. */
  frame(world: World, h: Hero, witness: Vec3, prop: { x: number; z: number } | null): void {
    void world;
    if (this.idle < 0.35) return;
    const line = yawTo(witness, h.pos);
    // From behind one shoulder of the line between them, on whichever side is nearer.
    const a = wrap(line + 1.18);
    const b = wrap(line - 1.18);
    const c = Math.abs(wrap(a - this.yaw)) < Math.abs(wrap(b - this.yaw)) ? a : b;
    void prop;
    this.hint = { yaw: c, pull: 1.7, left: 1.5 };
  }

  update(world: World, h: Hero, p: Vec3, dt: number): void {
    this.t += dt;
    this.idle += dt;
    const k = (rate: number): number => (this.started ? 1 - Math.exp(-dt * rate) : 1);
    this.at.x += (p.x - this.at.x) * k(20);
    this.at.z += (p.z - this.at.z) * k(20);
    this.at.y += (p.y - this.at.y) * k(h.grounded ? 9 : 5);

    if (this.hint) {
      const d = wrap(this.hint.yaw - this.yaw);
      this.yaw = wrap(this.yaw + clamp(d * this.hint.pull * dt, -1.5 * dt, 1.5 * dt));
      this.hint.left -= dt;
      if (this.hint.left <= 0) this.hint = null;
    }

    const pace = Math.hypot(h.vel.x, h.vel.z);
    if (this.helps && !this.hint && this.idle > 0.9 && pace > 2 && h.state !== 'dodge') {
      const d = wrap(Math.atan2(h.vel.x, h.vel.z) - this.yaw);
      this.yaw = wrap(this.yaw + Math.sin(d) * 1.05 * dt * Math.min(1, this.idle - 0.9) * (Math.abs(d) > 2.5 ? 0 : 1));
      this.pitch += (0.17 - this.pitch) * (1 - Math.exp(-dt * 0.7));
    }

    // Further back while something is true, so that the people believing it are in the picture.
    let want = BACK;
    let fov = FOV;
    let side = 0.34;
    if (h.ring?.phase === 'hold') want = 6;
    if (h.cry) {
      const since = world.t - h.cry.since;
      const wide = { fire: 8.4, wings: 9.2, horns: 8.2, giant: 12.4, arms: 8, crows: 8.6 }[h.cry.id];
      want = lerp(wide, wide - 1.3, smooth((since - 3) / 3));
      side = 0.1;
      fov = h.cry.id === 'giant' ? FOV + 9 : FOV + 2;
    }
    this.tip += ((h.cry?.id === 'giant' ? -0.17 : h.cry?.id === 'wings' && !h.grounded ? 0.1 : 0) - this.tip) * k(2.2);
    if (world.phase === 'word' || world.phase === 'after') {
      const last = world.people.find((q) => q.state === 'beaten' || q.state === 'cold');
      if (last && flat(last.pos, h.pos) < 7) want = 4.1;
      side = 0.6;
    }
    if (h.state === 'down') want = 5.8;
    this.want += (want - this.want) * k(want > this.want ? 4.6 : 1.7);
    this.side += (side - this.side) * k(3);
    this.fov += (fov - this.fov) * k(3);

    const f = forward(this.yaw);
    const r = rightOf(this.yaw);
    this.look.x = this.at.x + r.x * this.side;
    this.look.z = this.at.z + r.z * this.side;
    this.look.y = this.at.y + HIGH - this.tip * 9;
    // Nothing to stand on back there? Then up, and look over the top of it, before coming in close.
    const enough = Math.min(this.want, 3.9);
    let lift = 0;
    let free = 0;
    for (const more of [0, 0.22, 0.44, 0.66, 0.88]) {
      const got = this.reach(world, f, Math.min(1.25, this.pitch + this.tip + more));
      if (got > free + 0.35) {
        free = got;
        lift = more;
      }
      if (free >= enough) break;
    }
    this.lift += (lift - this.lift) * k(lift > this.lift ? 7 : 2.2);
    const pitch = clamp(this.pitch + this.tip + this.lift, -0.32, 1.25);
    const cp = Math.cos(pitch);
    const bx = -f.x * cp;
    const by = Math.sin(pitch);
    const bz = -f.z * cp;
    free = this.reach(world, f, pitch);
    this.room += (free - this.room) * (free < this.room ? k(30) : k(3.2));
    this.dist = Math.min(this.room, this.want);
    this.pos.x = this.look.x + bx * this.dist;
    this.pos.y = this.look.y + by * this.dist;
    this.pos.z = this.look.z + bz * this.dist;
    const floor = world.ground(this.pos.x, this.pos.z) + 0.32;
    if (this.pos.y < floor) this.pos.y = floor;

    this.trauma = Math.max(0, this.trauma - dt * 1.9);
    const s = this.trauma * this.trauma;
    if (s > 0.0005) {
      const n = (i: number): number => noise3(this.t * 17, i * 9.7, 3) * s;
      this.pos.x += n(1) * 0.34;
      this.pos.y += n(2) * 0.34;
      this.look.x += n(3) * 0.3;
      this.look.y += n(4) * 0.3;
    }
    this.focus = Math.hypot(this.pos.x - this.at.x, this.pos.y - this.at.y - 1, this.pos.z - this.at.z);
    this.started = true;
  }

  /** How far back the camera can go at this angle before it meets something. */
  private reach(world: World, f: { x: number; z: number }, pitch: number): number {
    const p = Math.max(-0.32, pitch);
    const cp = Math.cos(p);
    const sp = Math.sin(p);
    for (let d = 0.5; d <= this.want + 0.001; d += 0.14) if (this.solid(world, this.look.x - f.x * cp * d, this.look.y + sp * d, this.look.z - f.z * cp * d)) return Math.max(0.9, d - 0.24);
    return this.want;
  }

  private solid(world: World, x: number, y: number, z: number): boolean {
    if (y < world.ground(x, z) + 0.28) return true;
    // Round the outside runs a wall, and the fire is nowhere to put a camera.
    const d = Math.hypot(x, z);
    if (d > world.radius - 0.1 && d < world.radius + 1.6 && y < world.ground(x, z) + 1.75) return true;
    if (d < 1.5 && y < 3.2) return true;
    for (const s of world.solids) {
      // Posts, sheaves and scarecrows are too slight to stop a camera, and the moths see to them.
      // The brazier isn't: nobody wants to look out of the middle of a fire.
      const slight = s.id !== 'brazier' && (s.r > 0 ? s.r < 0.6 : !s.blocks && !s.stand);
      if (slight || s.low || y > s.y1 + 0.2 || y < s.y0 - 0.2) continue;
      if (over(s, x, z, 0.24)) return true;
    }
    return false;
  }
}
