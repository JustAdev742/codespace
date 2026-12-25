// A finished puppet, before it learns to move.

import { cover, empty, measure, place, sculpt, type Block, type Skinned, type SculptOptions } from './mesh.ts';
import type { Field, Lump, P3 } from './shape.ts';
import { handBone, type Frame, type Rest } from './rig.ts';
import type { Care } from './tools.ts';

export interface Figure {
  frame: Frame;
  rest: Rest;
  /** Body and clothes. */
  body: Lump[];
  /** Head and hands, in finer clay. */
  face: Lump[];
  hands: Lump[];
  /** What it carries, standing at the origin, if that is made of clay. */
  weapon: Lump[];
  /** And if it isn't: something that draws it. */
  tool?: (into: Skinned, care: Care) => void;
  /** Painted on at the end. */
  tone?: SculptOptions['tone'];
  extra?: (out: Skinned, far: boolean) => void;
  /** 1 is the hero's own standard; larger is coarser. */
  coarse?: number;
  /** And smaller is finer, for the face alone. */
  keen?: number;
}

const BOX: { min: P3; max: P3 } = { min: [-1, -0.05, -0.95], max: [1, 2.5, 0.95] };

/** Hands with nothing to bend in them: nobody across a field can see what somebody's fingers are up to. */
const mittens = (list: readonly Lump[]): Lump[] => list.map((l) => ({ ...l, bone: handBone(l.bone) }));

/** The skin that is seen. `far` makes a plainer copy, for the other side of the field. */
export function skinOf(f: Figure, far = false): Skinned {
  const c = (f.coarse ?? 1) * (far ? 1.62 : 1);
  const out = empty();
  const pieces = [
    { lumps: f.body, cell: 0.0195 * (c > 1 ? c * 1.16 : c), melt: 0.035 },
    { lumps: f.face, cell: 0.0098 * c * (far ? 0.8 : (f.keen ?? 1)), melt: 0.022 },
    { lumps: far ? mittens(f.hands) : f.hands, cell: far ? 0.0115 * c * 1.08 : 0.006, melt: far ? 0.012 : 0.0045 },
  ].map((p) => ({ ...p, block: measure(p.lumps, { ...BOX, cell: p.cell }) }));
  const shade = pieces.map((p) => p.block).filter((b): b is Block => b !== null);
  for (const p of pieces) if (p.block) cover(p.block, { ...BOX, cell: p.cell, shade, tone: f.tone, melt: p.melt }, out);
  if (f.weapon.length > 0) sculpt(f.weapon, { min: [-0.6, -1, -0.6], max: [0.6, 1.7, 0.6], cell: 0.0105 * c }, out);
  f.tool?.(out, far ? 1 : 0);
  f.extra?.(out, far);
  return out;
}

/** A plainer one that only throws shadows. */
export function shadeOf(f: Figure): Skinned {
  const solid = (l: Lump): boolean => !l.dab;
  const out = empty();
  const body = [...f.body, ...f.face].filter(solid).map((l) => (l.whole ? { ...l, d: l.whole } : l));
  sculpt(body, { ...BOX, cell: 0.052, plain: true }, out);
  sculpt(mittens(f.hands.filter(solid)), { ...BOX, cell: 0.044, plain: true }, out);
  if (f.weapon.length > 0) sculpt(f.weapon.filter(solid), { min: [-0.6, -1, -0.6], max: [0.6, 1.7, 0.6], cell: 0.034, plain: true }, out);
  f.tool?.(out, 2);
  return out;
}

/** Where a line first meets a surface. */
export function onto(f: Field, from: P3, dir: P3, far = 1.2): P3 {
  let t = 0;
  for (let i = 0; i < 160 && t < far; i++) {
    const d = f(from[0] + dir[0] * t, from[1] + dir[1] * t, from[2] + dir[2] * t);
    if (d < 0.0008) break;
    t += Math.max(0.0008, d * 0.45);
  }
  return [from[0] + dir[0] * t, from[1] + dir[1] * t, from[2] + dir[2] * t];
}

export { place };
