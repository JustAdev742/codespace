// Everything that has to be sculpted before the curtain goes up, as jobs that can run side by side.

import { skinOf, shadeOf, type Figure } from './figure.ts';
import { isHill, isHome, type AnyKey } from '../sim/souls.ts';
import { folkFigure } from './folk.ts';
import { handFigure } from './hands.ts';
import { friendFigure } from './friend.ts';
import { heirFigure } from './heir.ts';
import { heroFigure } from './hero.ts';
import { hillFigure } from './hillfolk.ts';
import { homeFigure } from './homefolk.ts';
import { soulFigure } from './souls.ts';
import { less } from './less.ts';
import type { Skinned } from './mesh.ts';
import type { Frame, Rest } from './rig.ts';
import type { P3 } from './shape.ts';
import { layerOf } from '../render/textures.ts';
import { BENCH, thingOf, type ThingName } from './things.ts';

export interface Baked {
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  surf: Float32Array;
  bake: Float32Array;
  skinIndex: Uint8Array;
  skinWeight: Float32Array;
  index: Uint32Array;
  /** Plainer and plainer lists of triangles over the same points, for when it is further and further off. */
  less?: Uint32Array[];
}

/** One layer of paint. */
export interface Paint {
  paint: Uint8Array<ArrayBuffer>;
}

/** Something finished: what is seen, and the plainer thing that throws its shadow. */
export interface Made {
  skin: Baked;
  shade: Baked;
}

export interface Puppet extends Made {
  /** The same person, from further away. */
  far: Baked | null;
  frame: Frame;
  rest: Rest;
  seam: P3[];
}

export const pack = (s: Skinned): Baked => ({
  position: new Float32Array(s.position),
  normal: new Float32Array(s.normal),
  color: new Float32Array(s.color),
  surf: new Float32Array(s.surf),
  bake: new Float32Array(s.bake),
  skinIndex: new Uint8Array(s.skinIndex),
  skinWeight: new Float32Array(s.skinWeight),
  index: new Uint32Array(s.index),
});

/** How far anything may be from where it ought to be, in metres, from about eight metres off, twenty, and forty-six. */
const ROUGH = [0.008, 0.025, 0.08];
/** Somebody a few steps away; somebody across a field; and a shadow. */
const [NEARBY, ACROSS, DARK] = [[0.0008], [0.004], [0.01]];

const with_ = (b: Baked, steps: readonly number[]): Baked => ({ ...b, less: less(b, steps) });

/** How many of its leaves a tree has when it is as far off as that. The ones that go first are the ones that would have been missed least: nobody can tell which. */
const LEFT = [1, 0.75, 0.34];
/** A tree. From a way off there are fewer leaves on it, and each of them is no more than a scrap. */
function leafy(b: Baked, leaves: readonly number[]): Baked {
  const first = Math.min(...leaves);
  const last = Math.max(...leaves) + 5;
  const bare = b.index.filter((_, i) => { const v = b.index[i - (i % 3)] as number; return v < first || v > last; });
  const lists = less({ ...b, index: bare }, ROUGH).map((l, k) => {
    const on = leaves.flatMap((v, i) => ((i * 0.618034) % 1 >= (LEFT[k] as number) ? [] : k === 0 ? [v, v + 3, v + 2, v, v + 2, v + 1, v, v + 5, v + 4, v, v + 4, v + 3] : [v, v + 3, v + 2, v, v + 4, v + 3]));
    const all = new Uint32Array(l.length + on.length);
    all.set(l);
    all.set(on, l.length);
    return all;
  });
  return { ...b, less: lists };
}

const puppet = (f: Figure & { seam?: P3[] }, far: boolean): Puppet => ({ skin: with_(pack(skinOf(f)), NEARBY), far: far ? with_(pack(skinOf(f, true)), ACROSS) : null, shade: with_(pack(shadeOf(f)), DARK), frame: f.frame, rest: f.rest, seam: f.seam ?? [] });

export type Job = { kind: 'hero' } | { kind: 'heir' } | { kind: 'friend' } | { kind: 'player' } | { kind: 'folk'; id: number } | { kind: 'soul'; key: AnyKey } | { kind: 'thing'; name: ThingName } | { kind: 'hands' } | { kind: 'paint'; layer: number };

export function run(job: Job): Made | Puppet | Paint {
  if (job.kind === 'paint') return { paint: layerOf(job.layer) };
  if (job.kind === 'hero') return puppet(heroFigure(), true);
  if (job.kind === 'heir') return puppet(heirFigure(), true);
  if (job.kind === 'friend') return puppet(friendFigure(), true);
  if (job.kind === 'player') return puppet(heroFigure('player'), true);
  if (job.kind === 'folk') return puppet(folkFigure(job.id), true);
  if (job.kind === 'soul') return puppet(isHill(job.key) ? hillFigure(job.key) : isHome(job.key) ? homeFigure(job.key) : soulFigure(job.key), true);
  if (job.kind === 'hands' || (BENCH as readonly ThingName[]).includes(job.name)) {
    const t = job.kind === 'hands' ? handFigure() : thingOf(job.name);
    return { skin: pack(t.skin), shade: pack(t.shade) };
  }
  const t = thingOf(job.name);
  return { skin: t.leaves.length ? leafy(pack(t.skin), t.leaves) : with_(pack(t.skin), ROUGH), shade: with_(pack(t.shade), DARK) };
}

export const buffersOf = (p: Made | Puppet | Paint): ArrayBuffer[] => 'paint' in p ? [p.paint.buffer] : [...new Set([p.skin, p.shade, ...('far' in p && p.far ? [p.far] : [])].flatMap(({ less = [], ...b }) => [...Object.values(b), ...less].map((a: ArrayLike<number> & { buffer: ArrayBufferLike }) => a.buffer as ArrayBuffer)))];
