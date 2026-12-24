import { Matrix4, Quaternion, Vector3 } from 'three/webgpu';
import type { PerspectiveCamera } from 'three/webgpu';
import { DEG, clamp, clamp01, damp, lerp, smoothstep } from '../core/math.ts';
import type { Show } from '../replay/show.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { Physics } from '../sim/physics.ts';
import type { Level, Prop } from '../sim/types.ts';

const UP = new Vector3(0, 1, 0);
const eye = new Vector3(), me = new Vector3(), them = new Vector3(), look = new Vector3(), back = new Vector3(), away = new Vector3(), turn = new Matrix4(), want = new Quaternion(), pivot = { x: 0, y: 0, z: 0 }, dir = { x: 0, y: 0, z: 0 };

/** Where it can stand behind somebody: to the right or left, and at shoulder height, above it, or high up. */
const STANDS = [[1, 0.85, 1], [-1, 0.85, 1], [1, 2.3, 1.15], [-1, 2.3, 1.15], [1, 4.6, 1.3], [0, 7, 1.4]] as const;

/** How much of the way from the eye to a point runs through leaves. They stop no shot, but they fill the picture. */
function leaves(trees: readonly Prop[], eye: Vector3, to: Vector3): number {
  let sum = 0;
  const dx = to.x - eye.x, dy = to.y - eye.y, dz = to.z - eye.z, l2 = dx * dx + dz * dz || 1, l = Math.sqrt(l2);
  for (const p of trees) {
    const t = clamp01(((p.x - eye.x) * dx + (p.z - eye.z) * dz) / l2), off = Math.hypot(eye.x + dx * t - p.x, eye.z + dz * t - p.z), y = eye.y + dy * t, r = 1.9 * p.s;
    if (off > r || y < p.y + 0.7 * p.s || y > p.y + 5.2 * p.s) continue;
    // One right in front of the eye hides everything, one far off a small part.
    sum += (1.3 - off / r) * (4 / (3 + t * l));
  }
  return sum;
}

const at = (f: Fighter, alpha: number, up: number, out: Vector3): Vector3 => out.set(lerp(f.prevPos.x, f.pos.x, alpha), lerp(f.prevPos.y, f.pos.y, alpha) + up, lerp(f.prevPos.z, f.pos.z, alpha));

/** The views a replay has of its own. Over the attacker's shoulder the ordinary camera is used, and only zoomed. */
export class ReplayCamera {
  private bearing = 0;
  private fresh = true;
  private zoom = 1;
  private reach = 5;
  private stand = 0;
  private side = 1;
  private height = 0.85;
  private long = 1;
  private trees: Prop[] = [];

  reset(): void { this.fresh = true; this.zoom = 1; this.reach = 5; }

  /** Brings a distant target closer, but only while it is near the middle of what the attacker sees. */
  closer(camera: PerspectiveCamera, show: Show, dt: number): number {
    at(show.target, show.alpha, 1, me);
    const d = me.distanceTo(camera.position);
    camera.getWorldDirection(look);
    const off = look.angleTo(me.sub(camera.position).normalize());
    const seen = 1 - smoothstep(10 * DEG, 17 * DEG, off), k = smoothstep(3.2, 1.6, show.left) * seen;
    this.zoom = lerp(this.zoom, lerp(1, clamp(d / 24, 1, 2.6), k), damp(3, dt));
    return this.zoom;
  }

  /** Behind the one it happened to, looking where it came from; or slowly round them when it came from nowhere. */
  place(camera: PerspectiveCamera, physics: Physics, level: Level, show: Show, dt: number, fov: number): number {
    const { target, by, alpha } = show, glide = target.motion === 'glide' ? 1 : 0;
    at(target, alpha, 1.35, me);
    let bearing: number, far = 0;
    if (by) {
      at(by, alpha, by.alive ? 1.2 : 0.3, them);
      far = Math.hypot(them.x - me.x, them.z - me.z);
      bearing = Math.atan2(them.x - me.x, them.z - me.z);
    } else bearing = this.fresh ? target.yaw + Math.PI : this.bearing + dt * 0.32;
    // Turns with whoever circles, but never whips round.
    const by2 = Math.atan2(Math.sin(bearing - this.bearing), Math.cos(bearing - this.bearing));
    this.bearing = this.fresh || !by ? bearing : this.bearing + by2 * damp(5, dt);
    const b = this.bearing;
    back.set(-Math.sin(b), 0, -Math.cos(b));
    const wanted = (by ? 3.7 : 4.6) + glide * 3;
    if (by) {
      if (this.fresh) this.trees = (level.props ?? []).filter((p) => (p.kind === 'pine' || p.kind === 'fan' || p.kind === 'blossom') && Math.hypot(p.x - me.x, p.z - me.z) < Math.max(30, far + 12));
      // It stays where it is until another place is clearly better.
      let best = this.fresh ? Infinity : this.cost(physics, this.stand, wanted, b) - 0.5, pick = this.fresh ? 0 : this.stand;
      for (let i = 0; i < STANDS.length; i++) { const c = this.cost(physics, i, wanted, b); if (c < best - 1e-3) { best = c; pick = i; } }
      this.stand = pick;
      const [side, height, long] = STANDS[pick]!, k = this.fresh ? 1 : damp(3, dt);
      this.side = lerp(this.side, side, k); this.height = lerp(this.height, height, k); this.long = lerp(this.long, long, k);
    } else { this.side = 0; this.height = 1.5; this.long = 1; }
    // To one side, so that the attacker is not hidden behind the victim.
    this.offset(this.side, this.height, wanted * this.long, b);
    const length = away.length();
    away.multiplyScalar(1 / length);
    pivot.x = me.x; pivot.y = me.y; pivot.z = me.z; dir.x = away.x; dir.y = away.y; dir.z = away.z;
    const clear = physics.probeCast(pivot, dir, length);
    this.reach = clear < this.reach || this.fresh ? clear : lerp(this.reach, clear, damp(6, dt));
    camera.position.copy(me).addScaledVector(away, this.reach);
    if (by) {
      // Towards the attacker, with the victim kept in the lower part of the picture.
      const k = clamp01(6 / Math.max(far, 6));
      look.copy(them).lerp(me, k * 0.32);
    } else look.copy(me).setY(me.y - 0.5);
    turn.lookAt(camera.position, look, UP);
    want.setFromRotationMatrix(turn);
    if (this.fresh) camera.quaternion.copy(want); else camera.quaternion.slerp(want, damp(14, dt));
    this.fresh = false;
    this.zoom = lerp(this.zoom, by ? clamp(far / 34, 1, 1.9) : 1, damp(3, dt));
    return fov / this.zoom;
  }

  private offset(side: number, height: number, long: number, b: number): void {
    away.set(-Math.sin(b), 0, -Math.cos(b)).multiplyScalar(long).add(look.set(-Math.cos(b), 0, Math.sin(b)).multiplyScalar(side * 1.15)).setY(height);
  }

  /** What is wrong with one place to stand: walls that push it closer, leaves in the way, and height for its own sake. */
  private cost(physics: Physics, n: number, wanted: number, b: number): number {
    const [side, height, long] = STANDS[n]!;
    this.offset(side, height, wanted * long, b);
    const length = away.length();
    away.multiplyScalar(1 / length);
    pivot.x = me.x; pivot.y = me.y; pivot.z = me.z; dir.x = away.x; dir.y = away.y; dir.z = away.z;
    const clear = physics.probeCast(pivot, dir, length);
    eye.copy(me).addScaledVector(away, clear);
    // A wall between the camera and the attacker is only worth climbing over when it is close by.
    const gap = eye.distanceTo(them), k = Math.min(gap, 14);
    dir.x = (them.x - eye.x) / gap; dir.y = (them.y - eye.y) / gap; dir.z = (them.z - eye.z) / gap;
    pivot.x = eye.x; pivot.y = eye.y; pivot.z = eye.z;
    const open = physics.probeCast(pivot, dir, k);
    return (1 - clear / length) * 2 + (1 - open / k) * 1.5 + leaves(this.trees, eye, them) * 1.6 + leaves(this.trees, eye, me) * 1.6 + n * 0.06 + height * 0.05;
  }
}
