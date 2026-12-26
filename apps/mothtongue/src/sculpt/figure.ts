// A finished puppet, before it learns to move.

import { cover, empty, measure, place, sculpt, type Block, type Skinned, type SculptOptions } from './mesh.ts';
import type { Field, Lump, P3, Rgb } from './shape.ts';
import { BONE, handBone, type Frame, type Rest } from './rig.ts';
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
  /** How far up her own legs anybody has ever seen: past that there is always a coat. And what the inside of that is like. */
  modest?: { above: number; lining: Rgb };
}

const BOX: { min: P3; max: P3 } = { min: [-1, -0.05, -0.95], max: [1, 2.5, 0.95] };

/**
 * Hands with nothing to bend in them: nobody across a field can see what somebody's fingers are up to. They have to be
 * a bit fatter than they are, or there is less of a finger than there is of the clay it is meant to be made out of;
 * and the fingers fatter than that, so that the four of them make one of something and not a hook.
 */
const mittens = (list: readonly Lump[], fat: number): Lump[] =>
  list.map((l) => {
    const more = l.bone >= BONE.indexL ? fat + 0.007 : fat;
    return { ...l, bone: handBone(l.bone), d: l.cut || l.dab ? l.d : (x, y, z) => l.d(x, y, z) - more };
  });

const THIGHS: readonly number[] = [BONE.thighL, BONE.thighR];
/** What is under a coat comes out through the side of it as soon as she sits down, unless it was never there. Any that still does is a bit of the lining. */
function shorten(out: Skinned, { above, lining }: { above: number; lining: Rgb }): void {
  const leg = (i: number): number => {
    let w = 0;
    for (let k = i * 4; k < i * 4 + 4; k++) if (THIGHS.includes(out.skinIndex[k] as number)) w += out.skinWeight[k] as number;
    return w;
  };
  const gone = (i: number): boolean => (out.position[i * 3 + 1] as number) >= above && leg(i) > 0.55;
  for (let i = 0; i < out.position.length / 3; i++) {
    const up = Math.max(0, Math.min(1, ((out.position[i * 3 + 1] as number) - above + 0.17) / 0.04));
    if (up <= 0 || leg(i) < 0.4) continue;
    for (let k = 0; k < 3; k++) out.color[i * 3 + k] = (out.color[i * 3 + k] as number) * (1 - up) + (lining[k] as number) * up;
  }
  let n = 0;
  for (let i = 0; i < out.index.length; i += 3) {
    const [a, b, c] = [out.index[i] as number, out.index[i + 1] as number, out.index[i + 2] as number];
    if (gone(a) && gone(b) && gone(c)) continue;
    out.index[n++] = a;
    out.index[n++] = b;
    out.index[n++] = c;
  }
  out.index.length = n;
}

/** The skin that is seen. `far` makes a plainer copy, for the other side of the field. */
export function skinOf(f: Figure, far = false): Skinned {
  const c = (f.coarse ?? 1) * (far ? 1.62 : 1);
  const out = empty();
  const pieces = [
    { lumps: f.body, cell: 0.0195 * (c > 1 ? c * 1.16 : c), melt: 0.035 },
    { lumps: f.face, cell: 0.0098 * c * (far ? 0.8 : (f.keen ?? 1)), melt: 0.022 },
    { lumps: far ? mittens(f.hands, 0.0055) : f.hands, cell: far ? 0.0115 * c * 1.08 : 0.006, melt: far ? 0.012 : 0.0045 },
  ].map((p) => ({ ...p, block: measure(p.lumps, { ...BOX, cell: p.cell }) }));
  const shade = pieces.map((p) => p.block).filter((b): b is Block => b !== null);
  pieces.forEach((p, i) => {
    if (p.block) cover(p.block, { ...BOX, cell: p.cell, shade, tone: f.tone, melt: p.melt }, out);
    if (i === 0 && f.modest !== undefined) shorten(out, f.modest);
  });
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
  sculpt(mittens(f.hands.filter(solid), 0.011), { ...BOX, cell: 0.044, plain: true }, out);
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
