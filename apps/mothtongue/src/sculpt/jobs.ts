// Everything that has to be sculpted before the curtain goes up, as jobs that can run side by side.

import { skinOf, shadeOf, type Figure } from './figure.ts';
import { isHome, type AnyKey } from '../sim/souls.ts';
import { folkFigure } from './folk.ts';
import { handFigure } from './hands.ts';
import { friendFigure } from './friend.ts';
import { heroFigure } from './hero.ts';
import { homeFigure } from './homefolk.ts';
import { soulFigure } from './souls.ts';
import type { Skinned } from './mesh.ts';
import type { Frame, Rest } from './rig.ts';
import type { P3 } from './shape.ts';
import { layerOf } from '../render/textures.ts';
import { thingOf, type ThingName } from './things.ts';

export interface Baked {
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  surf: Float32Array;
  bake: Float32Array;
  skinIndex: Uint8Array;
  skinWeight: Float32Array;
  index: Uint32Array;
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

const puppet = (f: Figure & { seam?: P3[] }, far: boolean): Puppet => ({ skin: pack(skinOf(f)), far: far ? pack(skinOf(f, true)) : null, shade: pack(shadeOf(f)), frame: f.frame, rest: f.rest, seam: f.seam ?? [] });

export type Job = { kind: 'hero' } | { kind: 'friend' } | { kind: 'folk'; id: number } | { kind: 'soul'; key: AnyKey } | { kind: 'thing'; name: ThingName } | { kind: 'hands' } | { kind: 'paint'; layer: number };

export function run(job: Job): Made | Puppet | Paint {
  if (job.kind === 'paint') return { paint: layerOf(job.layer) };
  if (job.kind === 'hero') return puppet(heroFigure(), true);
  if (job.kind === 'friend') return puppet(friendFigure(), true);
  if (job.kind === 'folk') return puppet(folkFigure(job.id), true);
  if (job.kind === 'soul') return puppet(isHome(job.key) ? homeFigure(job.key) : soulFigure(job.key), true);
  const t = job.kind === 'hands' ? handFigure() : thingOf(job.name);
  return { skin: pack(t.skin), shade: pack(t.shade) };
}

export const buffersOf = (p: Made | Puppet | Paint): ArrayBuffer[] => 'paint' in p ? [p.paint.buffer] : [p.skin, p.shade, ...('far' in p && p.far ? [p.far] : [])].flatMap((b) => Object.values(b).map((a: ArrayLike<number> & { buffer: ArrayBufferLike }) => a.buffer as ArrayBuffer));
