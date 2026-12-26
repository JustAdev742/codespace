// What gets sent to the graphics card. Everything is sculpted to more figures than anybody could ever see, so what is
// sent has as many as can be seen; and once it has arrived, nobody keeps another one here. On a telephone that is the
// difference between a game and a page that shuts itself.

import * as THREE from 'three';
import type { Baked, Made, Puppet } from '../sculpt/jobs.ts';
import { LAYER } from './textures.ts';

type Numbers = Float32Array | readonly number[];

/** Numbers that take up half the room, on anything new enough to have heard of them. */
const Half = (globalThis as unknown as { Float16Array?: Float32ArrayConstructor }).Float16Array ?? Float32Array;
/** The highest that a point can be counted with half the figures: the one after it means something else. */
const FEW = 65535;

/** There is one on the card. This one can go. */
function arrived(this: THREE.BufferAttribute | THREE.InterleavedBuffer): void {
  this.array = new (this.array.constructor as Float32ArrayConstructor)(0);
}

/** Which way each point faces, to within a quarter of a degree or so. */
function ways(from: Numbers): THREE.BufferAttribute {
  const n = from.length / 3;
  const to = new Int8Array(n * 4);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) to[i * 4 + k] = Math.round((from[i * 3 + k] as number) * 127);
  return new THREE.BufferAttribute(to, 4, true);
}

/** What colour it is. Nothing starts anywhere but on a fourth, or there are machines that copy the whole of it out again. */
function tones(from: Numbers): THREE.BufferAttribute | THREE.InterleavedBufferAttribute {
  if (Half === Float32Array) return new THREE.BufferAttribute(new Float32Array(from), 3);
  const n = from.length / 3;
  const to = new Half(n * 4);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) to[i * 4 + k] = from[i * 3 + k] as number;
  return new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(to, 4), 3, 0);
}

/**
 * What it is made of. Which way the grain of a piece of wood goes is written very small, after the point, and would be lost;
 * so it is sent as so many below nought instead.
 */
export function stuffs(from: Numbers): THREE.BufferAttribute {
  const to = new Half(from);
  for (let i = 0; i < from.length; i += 4) {
    const x = from[i] as number;
    if (x > LAYER.wood && x < LAYER.wood + 1) to[i] = -Math.round((x - LAYER.wood) * 2048);
  }
  return new THREE.BufferAttribute(to, 4);
}
/** What that is, whichever way the grain goes in it. The shaders want it back as it was. */
export const stuffOf = (sent: number): number => (sent < 0 ? LAYER.wood : Math.floor(sent));
export const STUFF_OF = /* glsl */ `float stuffOf(float sent) { return sent < 0.0 ? ${LAYER.wood.toFixed(1)} - sent / 2048.0 : sent; }`;

/** How much each point goes along with each bone. Between them they have to come to one, to the last figure, or it goes off on its own. */
function shares(from: Numbers): THREE.BufferAttribute {
  const to = new Uint8Array(from.length);
  for (let i = 0; i < from.length; i += 4) {
    let most = i;
    let left = 255;
    for (let k = i; k < i + 4; k++) {
      const w = Math.round((from[k] as number) * 255);
      to[k] = w;
      left -= w;
      if (w > (to[most] as number)) most = k;
    }
    to[most] = (to[most] as number) + left;
  }
  return new THREE.BufferAttribute(to, 4, true);
}

export interface Points {
  position: Numbers;
  normal?: Numbers;
  color?: Numbers;
  surf?: Numbers;
  bake?: Numbers;
  skinIndex?: Uint8Array;
  skinWeight?: Numbers;
}

/** Everything there is to know about some points, packed. */
export function packed(p: Points): Record<string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute> {
  const out: Record<string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute> = {
    position: new THREE.BufferAttribute(p.position instanceof Float32Array ? p.position : new Float32Array(p.position), 3),
  };
  if (p.normal?.length) out.normal = ways(p.normal);
  if (p.color?.length) out.color = tones(p.color);
  if (p.surf?.length) out.aSurf = stuffs(p.surf);
  if (p.bake?.length) out.aBake = new THREE.BufferAttribute(new Half(p.bake), 2);
  if (p.skinIndex?.length) out.skinIndex = new THREE.BufferAttribute(p.skinIndex, 4);
  if (p.skinWeight?.length) out.skinWeight = shares(p.skinWeight);
  return out;
}

/** Which points go together, with no more figures than it takes to count them. */
export const joined = (list: Uint32Array | readonly number[], points: number): THREE.BufferAttribute =>
  new THREE.BufferAttribute(points > FEW ? (list instanceof Uint32Array ? list : new Uint32Array(list)) : new Uint16Array(list), 1).onUpload(arrived);

/** Some points, joined up. Nothing about it is ever going to change, so whatever is sent needn't be kept. */
export function shaped(points: ReturnType<typeof packed>, list: Uint32Array | readonly number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(points)) {
    g.setAttribute(name, a);
    (a instanceof THREE.InterleavedBufferAttribute ? a.data : a).onUpload(arrived);
  }
  g.setIndex(joined(list, (points.position as THREE.BufferAttribute).count));
  // Somebody is going to want to know how big it is, and by then it will be too late to measure.
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** The same points, joined up some other way. */
export function rejoined(g: THREE.BufferGeometry, index: THREE.BufferAttribute): THREE.BufferGeometry {
  const to = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes)) to.setAttribute(name, a);
  to.setIndex(index);
  to.boundingBox = g.boundingBox;
  to.boundingSphere = g.boundingSphere;
  return to;
}

/** With fewer and fewer triangles, if it comes with any of those. */
export const plainOf = (g: THREE.BufferGeometry): readonly THREE.BufferAttribute[] => (g.userData.less as THREE.BufferAttribute[] | undefined) ?? [];

const ready = new WeakMap<Baked, THREE.BufferGeometry>();
/**
 * Something sculpted, ready to be drawn. Whatever only throws a shadow has no colour, and it doesn't matter which way it
 * is facing either. However many people ask for the same thing, there is one lot of points, and nobody is to move them.
 */
export function geometryOf(b: Baked): THREE.BufferGeometry {
  let first = ready.get(b);
  if (!first) {
    const { index, less, normal, ...rest } = b;
    first = shaped(packed(b.color.length ? { ...rest, normal } : rest), index);
    const n = b.position.length / 3;
    const plain: THREE.BufferAttribute[] = [];
    less?.forEach((list, i) => plain.push(i > 0 && list === less[i - 1] ? (plain[i - 1] as THREE.BufferAttribute) : joined(list, n)));
    if (plain.length) first.userData.less = plain;
    ready.set(b, first);
  }
  const g = rejoined(first, first.index as THREE.BufferAttribute);
  if (first.userData.less) g.userData.less = first.userData.less;
  return g;
}

const spent = new WeakSet<Baked>();
/** Whether there is anything left of this to cut up. */
export const whole = (m: Made): boolean => !spent.has(m.skin);
/** The same thing, for somebody who will be finished with it at some other time. */
export const lent = (m: Made): Made => ({ skin: { ...m.skin }, shade: { ...m.shade } });

/**
 * Everything that was going to be made out of this has been, and there is a great deal of it. Whoever wants to draw it
 * again can have what was sent, if any of it was; and whoever wants to cut it up will have to ask for another.
 */
export function spend(m: Made | Puppet): void {
  for (const b of [m.skin, m.shade, 'far' in m ? m.far : null]) {
    if (!b || spent.has(b)) continue;
    spent.add(b);
    for (const k of Object.keys(b) as (keyof Baked)[]) {
      // Anybody who has been forgotten about had better hear of it here than find out from somebody with a telephone.
      const get = (): Float32Array | undefined => {
        if (import.meta.env.DEV) throw new Error(`Somebody wants the ${k} of something that has been thrown away`);
        return k === 'less' ? undefined : NONE;
      };
      Object.defineProperty(b, k, { get, enumerable: false });
    }
  }
}
const NONE = new Float32Array(0);
