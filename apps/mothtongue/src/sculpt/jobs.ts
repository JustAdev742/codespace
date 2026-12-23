// Everything that has to be sculpted before the curtain goes up, as jobs that can run side by side.

import { LAYER } from '../render/textures.ts';
import { skinOf, shadeOf, type Figure } from './figure.ts';
import { folkFigure } from './folk.ts';
import { heroFigure } from './hero.ts';
import type { Skinned } from './mesh.ts';
import type { Frame, Rest } from './rig.ts';
import type { P3 } from './shape.ts';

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

export interface Puppet {
  skin: Baked;
  shade: Baked;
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

const puppet = (f: Figure & { seam?: P3[] }): Puppet => ({ skin: pack(skinOf(f)), shade: pack(shadeOf(f)), frame: f.frame, rest: f.rest, seam: f.seam ?? [] });

export type Job = { kind: 'hero' } | { kind: 'folk'; id: number };

export function run(job: Job): Puppet {
  void LAYER;
  return job.kind === 'hero' ? puppet(heroFigure()) : puppet(folkFigure(job.id));
}

export const buffersOf = (p: Puppet): ArrayBuffer[] => [p.skin, p.shade].flatMap((b) => Object.values(b).map((a: ArrayLike<number> & { buffer: ArrayBufferLike }) => a.buffer as ArrayBuffer));
