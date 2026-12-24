import { Vector3 } from 'three/webgpu';
import type { PerspectiveCamera } from 'three/webgpu';
import { clamp01, damp, lerp, smoothstep } from '../core/math.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { Physics } from '../sim/physics.ts';
import type { Level } from '../sim/types.ts';

const me = new Vector3(), away = new Vector3(), look = new Vector3(), pivot = { x: 0, y: 0, z: 0 }, dir = { x: 0, y: 0, z: 0 };

/** Swings from behind the winner round to the front and stays there, drifting a little. */
export class VictoryCamera {
  private from = 0;
  private reach = 3;

  /** `behind` is the way the winner faces as it begins. */
  begin(behind: number): void { this.from = behind; this.reach = 3; }

  place(camera: PerspectiveCamera, physics: Physics, level: Level, f: Fighter, alpha: number, since: number, dt: number, calm: boolean): void {
    const k = calm ? 1 : smoothstep(0, 1, clamp01(since / 2.3)), drift = calm ? 0 : Math.sin(Math.max(0, since - 2.3) * 0.16) * 0.42, b = this.from + Math.PI * (k * 0.88) + drift;
    me.set(lerp(f.prevPos.x, f.pos.x, alpha), lerp(f.prevPos.y, f.pos.y, alpha) + 1.15, lerp(f.prevPos.z, f.pos.z, alpha));
    away.set(Math.sin(b), lerp(0.24, -0.02, k), Math.cos(b)).normalize();
    pivot.x = me.x; pivot.y = me.y; pivot.z = me.z; dir.x = away.x; dir.y = away.y; dir.z = away.z;
    const clear = physics.probeCast(pivot, dir, lerp(3.2, 4.4, k));
    this.reach = clear < this.reach ? clear : lerp(this.reach, clear, damp(4, dt));
    camera.position.copy(me).addScaledVector(away, this.reach);
    camera.position.y = Math.max(camera.position.y, level.heightAt(camera.position.x, camera.position.z) + 0.35);
    camera.lookAt(look.copy(me).setY(me.y + 0.12));
  }
}
