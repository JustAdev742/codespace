import { Vector3 } from 'three/webgpu';
import type { PerspectiveCamera } from 'three/webgpu';
import { DEG, damp, lerp, wrapAngle, yawOf } from '../core/math.ts';
import type { LookKind } from '../looks/looks.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { Sim } from '../sim/sim.ts';

type Loose<T> = { -readonly [K in keyof T]: T[K] };

/** Where the figure stands for its fitting, and which way the camera sees it from. */
const PLACE = { x: 414, z: 96, from: 1.15, far: 4.4, up: 1.05 };
const look = new Vector3();

/**
 * The figure on the page with the looks. It is the player's own, borrowed from the quiet match behind the title
 * and drawn somewhere with a good view: nothing in that match knows of it.
 */
export class Fitting {
  readonly sim: Sim;
  readonly figure: Fighter;
  kind: LookKind = 'paper';
  /** How far it has been turned by hand. */
  turn = 0;
  private clock = 0;
  private away = 0;
  private readonly ground: number;

  constructor(sim: Sim, player: Fighter) {
    this.ground = sim.level.heightAt(PLACE.x, PLACE.z);
    const at = { x: PLACE.x, y: this.ground, z: PLACE.z }, f = Object.create(player) as Loose<Fighter>;
    Object.assign(f, { alive: true, away: false, flight: false, grounded: true, motion: 'ground', health: 100, laminate: 0, soaked: 0, alight: 0, pos: at, prevPos: { ...at }, vel: { x: 0, y: 0, z: 0 }, slots: [null, null, null], yaw: 0, prevYaw: 0, pitch: 0, prevPitch: 0, ads: 0, prevAds: 0, glideTime: 1, stepOffset: 0, crouched: false, sprinting: false, folding: -1, reloadLeft: 0, groundNormal: { x: 0, y: 1, z: 0 } });
    this.figure = f as Fighter;
    // Around the stand there is nobody else.
    const others = sim.fighters.map((o) => (o === player ? this.figure : o)).filter((o) => o === this.figure || Math.hypot(o.pos.x - PLACE.x, o.pos.z - PLACE.z) > 40);
    // However late the match behind it is, here the ink is low and nobody has anything in the air.
    const ink = Object.create(sim.ink, Object.fromEntries(Object.entries({ level: 0, prev: 0, lean: 0, prevLean: 0, peak: 0, blots: [], lift: (): number => 0, at: (): number => 0 }).map(([k, value]) => [k, { value }])));
    this.sim = Object.create(sim, { ink: { value: ink }, projectiles: { value: [] }, fighters: { get: () => [this.figure, ...others.slice(1)] } }) as Sim;
  }

  /** Planes and their trails are shown in the air, going round in front of the camera. */
  private get flying(): boolean { return this.kind === 'plane' || this.kind === 'trail'; }

  update(dt: number, calm: boolean): void {
    this.clock += dt;
    const f = this.figure as Loose<Fighter>;
    Object.assign(f.prevPos, f.pos);
    this.away = lerp(this.away, this.flying ? 1 : 0, damp(4, dt));
    if (this.flying) {
      const r = 2, speed = 6.5, a = this.clock * (speed / r), c = Math.cos(PLACE.from), s = Math.sin(PLACE.from);
      // A slanted ring, further from the camera than the figure stands.
      const x = Math.cos(a) * r, z = Math.sin(a) * r * 1.1 - 5.4, y = 1.3 + Math.sin(a + 0.6) * 0.5;
      const px = PLACE.x + x * c + z * s, pz = PLACE.z - x * s + z * c, h = Math.max(dt, 1e-3);
      f.vel.x = (px - f.pos.x) / h; f.vel.z = (pz - f.pos.z) / h; f.vel.y = 0;
      const v = Math.hypot(f.vel.x, f.vel.z);
      if (v > 30) { f.vel.x *= speed / v; f.vel.z *= speed / v; }
      f.pos.x = px; f.pos.z = pz; f.pos.y = this.ground + y;
      f.motion = 'glide'; f.grounded = false;
      f.yaw = f.prevYaw = yawOf(f.vel.x, f.vel.z);
    } else {
      f.pos.x = PLACE.x; f.pos.z = PLACE.z; f.pos.y = this.ground;
      f.vel.x = f.vel.y = f.vel.z = 0;
      f.motion = 'ground'; f.grounded = true;
      // Facing the camera, and slowly turning this way and that.
      f.prevYaw = f.yaw;
      f.yaw = wrapAngle(PLACE.from + Math.PI + 0.5 + this.turn + (calm ? 0 : Math.sin(this.clock * 0.5) * 0.55));
      if (Math.abs(f.yaw - f.prevYaw) > 1) f.prevYaw = f.yaw;
    }
  }

  /** Sets up the camera and returns the field of view. */
  view(camera: PerspectiveCamera): number {
    const s = Math.sin(PLACE.from), c = Math.cos(PLACE.from), far = PLACE.far + this.away * 1.6, x = PLACE.x + s * far, z = PLACE.z + c * far;
    const y = Math.max(this.ground, this.sim.level.heightAt(x, z)) + PLACE.up;
    camera.position.set(x, y, z);
    camera.lookAt(look.set(PLACE.x, this.ground + 1.0 + this.away * 0.3, PLACE.z));
    return Math.atan(Math.tan(18 * DEG) * Math.max(1, 1.5 / camera.aspect)) / DEG * 2;
  }
}
