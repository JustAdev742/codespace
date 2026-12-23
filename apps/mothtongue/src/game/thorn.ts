// The thorn is a cage of black limbs round one thick post, and the camera would sooner be inside it than anywhere
// else. A hole worn through a cage is a cage with stumps hanging in it. So it is all there, or none of it is. The
// same goes for a rack of scythes, which she nearly always has her back to when anybody says she has ten arms, and
// for the house, which is where every giant begins. The camera may stand on the far side of any of them. It never
// stands in one, and it never gets to argue with whoever is turning it. Sheaves and the scarecrow are slight enough
// for the moths, but half a sheaf is not a thing either, so they go the same way.

import { THORN_BEAMS, THORN_YAW } from '../sculpt/things.ts';
import { EDGES, PLACE, STUB, STUBS, ground, stubTop } from '../sim/bonfire.ts';
import { forward, rightOf, yawTo, type Vec3 } from '../sim/vec.ts';

type Limb = Vec3 & { r: number };

/** Points along the trunk and the great branches, where they really are, and how thick it is there. */
const LIMBS: readonly Limb[] = (() => {
  const out: Limb[] = [];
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

/** The same for the scythes: their rail, and them hanging from it. */
const RACK: readonly Limb[] = (() => {
  const out: Limb[] = [];
  const { x, z } = PLACE.scythes;
  const y = ground(x, z);
  const along = rightOf(yawTo(PLACE.scythes, PLACE.fire));
  for (let i = -6; i <= 6; i++) for (const up of [0.3, 0.7, 1.1, 1.5, 1.9]) out.push({ x: x + along.x * i * 0.25, y: y + up, z: z + along.z * i * 0.25, r: 0.08 });
  return out;
})();

/** Sheaves, and the scarecrow: where each of them stands, how far it reaches all round, and what there is of it. */
export const SLIGHT: readonly { x: number; z: number; wide: number; limbs: readonly Limb[] }[] = [
  ...[{ x: 1.2, z: 14.1 }, { x: 5.6, z: 14 }, ...EDGES.filter((e) => e.what === 'stook')].map(({ x, z }) => ({
    x,
    z,
    wide: 0.85,
    // Wide at the foot, narrow where it is tied, and wide again at the ears.
    limbs: [0.4, 0.34, 0.26, 0.3, 0.4].map((r, i) => ({ x, y: ground(x, z) + 0.15 + i * 0.3, z, r })),
  })),
  (() => {
    const { x, z } = PLACE.scarecrow;
    const y = ground(x, z);
    const along = rightOf(yawTo(PLACE.scarecrow, PLACE.fire));
    const limbs: Limb[] = [];
    for (let i = 0; i < 8; i++) limbs.push({ x, y: y + 0.2 + i * 0.3, z, r: i > 1 ? 0.22 : 0.06 });
    for (const a of [-1, -0.75, -0.5, 0.5, 0.75, 1]) limbs.push({ x: x + along.x * a, y: y + 1.5, z: z + along.z * a, r: 0.14 });
    return { x, z, wide: 1.4, limbs };
  })(),
];

/** The house is a wall, so long either way from the middle, so high and so thick, and this much more beyond the end of it. */
const WALL = { long: 3.5, high: 4.7, thick: 0.4, over: 0.9 };
/** As near to it as this with its back to it, the camera is about to be on the other side. */
const BACKED = 1.3;

/** The same for the house, which mustn't stand in front of a giant either, if there is one at `tall`, or whatever it is hitting. */
export function houseClear(eye: Vec3, her: Vec3, tall: (Vec3 & { high: number }) | null, blow: Vec3 | null = null): number {
  const { x, z } = PLACE.gable;
  const top = ground(x, z) + WALL.high;
  const n = forward(yawTo(PLACE.gable, PLACE.fire));
  const along = (p: { x: number; z: number }): number => (p.x - x) * n.z - (p.z - z) * n.x;
  const out = (p: { x: number; z: number }): number => (p.x - x) * n.x + (p.z - z) * n.z;
  const [a, b] = [along(eye), out(eye)];
  /** How far past the end of it, or over the top, the line from the eye to there goes by. End on, it is still a post. */
  const past = (p: Vec3, over: number): number => {
    let least = 9;
    for (const face of [-WALL.thick, WALL.thick]) {
      const [from, to] = [b - face, out(p) - face];
      if (from * to >= 0) continue;
      const t = from / (from - to);
      least = Math.min(least, Math.max(Math.abs(a + (along(p) - a) * t) - WALL.long - over, eye.y + (p.y - eye.y) * t - top));
    }
    // And whichever of the two broken walls it goes through on the way.
    for (const w of STUBS) {
      const [from, to] = [a + w.side * STUB.off, along(p) + w.side * STUB.off];
      if (from * to >= 0) continue;
      const t = from / (from - to);
      const o = b + (out(p) - b) * t;
      least = Math.min(least, Math.max(o - w.out - 0.2, STUB.from - o, eye.y + (p.y - eye.y) * t - ground(x, z) - stubTop(w, o) - 0.1));
    }
    return least;
  };
  const d = out(her);
  if (b * d > 0 && Math.abs(b) < BACKED && Math.abs(a) < WALL.long + 1 && (d - b) * Math.sign(b) > 0.2 * Math.hypot(her.x - eye.x, her.z - eye.z)) return -1;
  let least = Math.min(past({ ...her, y: her.y + 1.5 }, WALL.over), past({ ...her, y: her.y + 0.35 }, WALL.over));
  if (tall) {
    // From behind, the house is a black slab and the giant is the whole picture, so none of it may be hidden.
    const far = Math.hypot(tall.x - eye.x, tall.z - eye.z) || 1;
    const [sx, sz] = [(tall.z - eye.z) / far, (eye.x - tall.x) / far];
    for (const side of b < 1.5 ? [-0.2, 0, 0.2] : [0])
      for (const h of [0.3, 0.75])
        least = Math.min(least, past({ x: tall.x + sx * side * tall.high, y: tall.y + h * tall.high, z: tall.z + sz * side * tall.high }, 0));
  }
  if (blow) least = Math.min(least, past({ ...blow, y: blow.y + 1.2 }, 0.3));
  return least;
}

/** Anything nearer the lens than this is a black bar across everything. */
const NEAR = 1.7;

/** How far the nearest limb is from being in front of her, to a camera at `eye`. Less than nothing, and it is. */
export const thornClear = (eye: Vec3, her: Vec3): number => clearOf(LIMBS, eye, her);
export const rackClear = (eye: Vec3, her: Vec3): number => clearOf(RACK, eye, her);
export const slightClear = (which: number, eye: Vec3, her: Vec3): number => clearOf((SLIGHT[which] as (typeof SLIGHT)[number]).limbs, eye, her);

function clearOf(limbs: readonly Limb[], eye: Vec3, her: Vec3): number {
  let least = 9;
  const line = (['head', 'chest', 'shins'] as const).map((_, i) => {
    const y = her.y + ([1.5, 1.0, 0.35][i] as number);
    const [dx, dy, dz] = [her.x - eye.x, y - eye.y, her.z - eye.z];
    const len = Math.hypot(dx, dy, dz) || 1;
    return { dx: dx / len, dy: dy / len, dz: dz / len, len };
  });
  for (const p of limbs) {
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
