// The thorn is a cage of black limbs round one thick post, and the camera would sooner be inside it than anywhere
// else. A hole worn through a cage is a cage with stumps hanging in it. So it is all there, or none of it is.

import { THORN_BEAMS, THORN_YAW } from '../sculpt/things.ts';
import { PLACE, ground } from '../sim/bonfire.ts';
import type { Vec3 } from '../sim/vec.ts';

/** Points along the trunk and the great branches, where they really are, and how thick it is there. */
const LIMBS: readonly (Vec3 & { r: number })[] = (() => {
  const out: (Vec3 & { r: number })[] = [];
  const [c, s] = [Math.cos(THORN_YAW), Math.sin(THORN_YAW)];
  const { x, z } = PLACE.thorn;
  const y = ground(x, z);
  const put = (p: readonly [number, number, number], r: number): void => {
    out.push({ x: x + p[0] * c + p[2] * s, y: y + p[1], z: z - p[0] * s + p[2] * c, r });
  };
  for (let i = 0; i <= 14; i++) put([0, i * 0.15, 0], 0.36 - i * 0.01);
  for (const b of THORN_BEAMS)
    for (let i = 0; i + 1 < b.length; i++) {
      const [p, q] = [b[i] as readonly [number, number, number], b[i + 1] as readonly [number, number, number]];
      for (let k = 0; k < 4; k++) {
        const t = k / 4;
        put([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t], 0.125 - (0.1 * (i + t)) / (b.length - 1));
      }
    }
  return out;
})();

/** Anything nearer the lens than this is a black bar across everything. */
const NEAR = 1.7;

/** How far the nearest limb is from being in front of her, to a camera at `eye`. Less than nothing, and it is. */
export function thornClear(eye: Vec3, her: Vec3): number {
  let least = 9;
  const line = (['head', 'chest', 'shins'] as const).map((_, i) => {
    const y = her.y + ([1.5, 1.0, 0.35][i] as number);
    const [dx, dy, dz] = [her.x - eye.x, y - eye.y, her.z - eye.z];
    const len = Math.hypot(dx, dy, dz) || 1;
    return { dx: dx / len, dy: dy / len, dz: dz / len, len };
  });
  for (const p of LIMBS) {
    const [x, y, z] = [p.x - eye.x, p.y - eye.y, p.z - eye.z];
    for (const l of line) {
      const t = x * l.dx + y * l.dy + z * l.dz;
      if (t < 0 || t > l.len - 0.25) continue;
      least = Math.min(least, Math.hypot(x - l.dx * t, y - l.dy * t, z - l.dz * t) - p.r - 0.16);
    }
    const mid = line[1] as (typeof line)[number];
    if (x * mid.dx + z * mid.dz > -0.3) least = Math.min(least, Math.hypot(x, y, z) - NEAR);
  }
  return least;
}
