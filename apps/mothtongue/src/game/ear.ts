// Somebody is telling a story, and she has stopped to hear it. We see it from the side, with a face at each end of the
// picture and the story hanging in between. It is hers again the moment anybody lays a finger on anything.

import { blocked } from '../sim/glimpse.ts';
import { mouthOf } from '../sim/road.ts';
import type { Hero, World } from '../sim/types.ts';
import { ROAD } from '../sim/place.ts';
import { clamp, flat, lerp, offWay, wrap, yawTo, type Vec3 } from '../sim/vec.ts';
import type { Eye } from './camera.ts';
import type { Shot } from './show.ts';

/** How near she has to be, how long she has to have stood there, and how long the second time. */
const NEAR = 8.5;
const SETTLES = 0.7;
const AGAIN = 2.4;
const FOV = 38;
/** How big the picture of it is when it hangs between them, and how far over their heads. */
const DISC = 1.6;
const OVER = 1.12;

export class Ear {
  /** Whose story it is, and where it hangs. */
  stop: number | null = null;
  readonly disc: Vec3 = { x: 0, y: 0, z: 0 };
  readonly size = DISC;
  private still = 0;
  private t = 0;
  /** Which of them she has walked out on. */
  private left: number | null = null;
  private from: { a: number; far: number; up: number; tilt: number } | null = null;
  private readonly to: Shot = { pos: { x: 0, y: 0, z: 0 }, look: { x: 0, y: 0, z: 0 }, fov: FOV, focus: 5 };

  again(): void {
    this.still = this.t = 0;
    this.stop = this.left = null;
    this.from = null;
  }

  /** `about` is whether anybody is doing anything with their hands. */
  update(world: World, h: Hero, dt: number, about: boolean, aspect: number, eye: Eye): void {
    const s = world.country?.speech ?? null;
    this.still = about || h.state !== 'move' || h.held.glimpse ? 0 : this.still + dt;
    const near = s !== null && world.phase === 'road' && flat(mouthOf(world, s.stop), h.pos) < NEAR;
    if (near && s && !this.from && this.still > (this.left === s.stop ? AGAIN : SETTLES)) {
      this.stop = s.stop;
      this.t = 0;
      this.from = this.stand(world, h, mouthOf(world, s.stop), aspect, eye);
      if (!this.from) this.still = -3;
    }
    // It stays to see it fly off.
    this.t = s !== null && s.stop === this.stop ? 0 : this.t + dt;
    if (this.from && (this.still <= 0 || this.t > 1.1 || world.phase !== 'road')) {
      this.left = this.stop;
      this.from = this.stop = null;
    }
    if (this.from && this.stop !== null) this.frame(world, h, mouthOf(world, this.stop));
  }

  /** The picture, while there is one. */
  get shot(): Shot | null {
    return this.from ? this.to : null;
  }

  /**
   * How far off to stand, that far round from square on, to have both of them in the picture and the story over them,
   * and which way up to look. `over` is how far each thing goes above the eye that is looking: the top of the story,
   * the lap of whoever is telling it, and her knees.
   */
  private back(d: number, round: number, over: readonly [number, number, number], aspect: number): { far: number; tilt: number } | null {
    const half = Math.tan((FOV * Math.PI) / 360);
    const side = (d / 2) * Math.cos(round) + 0.5;
    for (let far = 3.6; far < 11; far += 0.2) {
      const [near, off] = [far - (d / 2) * Math.sin(round), far + (d / 2) * Math.sin(round)];
      if (near < 2.5) continue;
      const [top, low] = [over[0] / far, Math.min(over[1] / near, over[2] / off)];
      if (top - low > half * 1.94) continue;
      if ((Math.atan2(side, near) + Math.atan2(side, off)) / 2 < Math.atan(half * aspect) * 0.93) return { far, tilt: (top + low) / 2 };
    }
    return null;
  }

  /**
   * Where to stand to see both of them: square on if they are close, and if they aren't, round past whoever is telling
   * it, so that what we see is her face with the light on it.
   */
  private stand(world: World, h: Hero, m: Vec3, aspect: number, eye: Eye): { a: number; far: number; up: number; tilt: number } | null {
    const mid = { x: (m.x + h.pos.x) / 2, z: (m.z + h.pos.z) / 2 };
    const d = flat(m, h.pos);
    const line = Math.atan2(h.pos.x - m.x, h.pos.z - m.z);
    const top = Math.max(m.y, h.pos.y + 1.5) + OVER + DISC * 0.66;
    const { i } = offWay(ROAD, mid.x, mid.z);
    const [p, q] = [ROAD[Math.max(0, Math.round(i) - 2)], ROAD[Math.min(ROAD.length - 1, Math.round(i) + 2)]];
    const home = p && q ? Math.atan2(q.x - p.x, q.z - p.z) : 0;
    const came = Math.atan2(eye.pos.x - mid.x, eye.pos.z - mid.z);
    const best = Math.acos(Math.min(1, 2.7 / Math.max(0.1, d)));
    let most = 1.15;
    let found: { a: number; far: number; up: number; tilt: number } | null = null;
    for (const s of [1, -1])
      for (const by of [0, 0.18, -0.18, 0.36, -0.36, 0.6, -0.6]) {
        const round = best + by;
        if (round > 1.25) continue;
        const a = line + s * (Math.PI / 2 + round);
        const eyes = Math.min(m.y, h.pos.y + 1.45) + 0.05;
        const got = this.back(d, round, [top - eyes, m.y - 0.62 - eyes, h.pos.y + 0.3 - eyes], aspect);
        if (!got) continue;
        const { far, tilt } = got;
        const at = { x: mid.x + Math.sin(a) * far, z: mid.z + Math.cos(a) * far };
        const up = Math.max(eyes, world.ground(at.x, at.z) + 0.7);
        if (world.solids.some((o) => o.blocks && Math.hypot(o.x - at.x, o.z - at.z) < (o.r || Math.hypot(o.hx, o.hz)) + 0.35 && up < o.y1 + 0.2)) continue;
        const sees = (x: number, y: number, z: number): number => {
          const off = Math.hypot(x - at.x, z - at.z);
          if (blocked(world.solids, at.x, up, at.z, lerp(x, at.x, 0.55 / off), y, lerp(z, at.z, 0.55 / off), null)) return 0;
          for (let k = 1; k < 7; k++) if (world.ground(lerp(at.x, x, k / 7), lerp(at.z, z, k / 7)) > lerp(up, y, k / 7) - 0.1) return 0.2;
          return 1;
        };
        // Two heads over the top of a wall isn't two people talking.
        let hid = 0;
        for (let k = 0; k <= 5; k++) hid += sees(lerp(m.x, h.pos.x, k / 5), lerp(m.y - 0.5, h.pos.y + 0.8, k / 5), lerp(m.z, h.pos.z, k / 5)) < 1 ? 0.14 : 0;
        const score = sees(m.x, m.y, m.z) + sees(h.pos.x, h.pos.y + 1.45, h.pos.z) - hid - Math.abs(by) * 0.35 - Math.abs(up - m.y) * 0.3 - Math.abs(wrap(a - came)) * 0.06 + 0.1 * Math.cos(a + Math.PI - home);
        if (score > most) [most, found] = [score, { a, far, up, tilt: tilt - (up - eyes) / far }];
      }
    return found;
  }

  private frame(world: World, h: Hero, m: Vec3): void {
    const { a, far, up, tilt } = this.from as { a: number; far: number; up: number; tilt: number };
    const mid = { x: (m.x + h.pos.x) / 2, z: (m.z + h.pos.z) / 2 };
    const top = Math.max(m.y, h.pos.y + 1.5);
    // It leans in while it listens.
    const d = far * (1 - 0.05 * clamp((world.country?.speech?.t ?? 6) / 6, 0, 1));
    const from = { x: mid.x + Math.sin(a) * d, z: mid.z + Math.cos(a) * d };
    // Half way between the two of them as they look from here, which isn't half way between them.
    const [ya, yb] = [yawTo(from, m), yawTo(from, h.pos)];
    const yaw = ya + wrap(yb - ya) / 2;
    const to = { x: from.x + Math.sin(yaw) * d, z: from.z + Math.cos(yaw) * d };
    Object.assign(this.disc, { x: to.x, y: top + OVER, z: to.z });
    Object.assign(this.to.pos, { x: from.x, y: up, z: from.z });
    Object.assign(this.to.look, { x: to.x, y: up + tilt * d, z: to.z });
    this.to.focus = flat(from, h.pos);
    this.to.deep = 1.15;
    this.to.soft = Math.min(d, flat(from, m)) * 0.55;
  }
}
