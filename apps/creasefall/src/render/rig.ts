import {
  BackSide, BufferAttribute, DataTexture, FloatType, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, NearestFilter, RGBAFormat,
} from 'three/webgpu';
import { hypot } from '../core/math.ts';
import type { BufferGeometry, Matrix4 } from 'three/webgpu';
import { Fn, attribute, cameraPosition, float, instanceIndex, int, ivec2, max, mix, normalLocal, positionLocal, select, smoothstep, textureLoad, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { Rgb } from './palette.ts';
import type { PaperMesh } from './paperMesh.ts';
import { paperMaterial } from './paper.ts';
import type { Node, PaperOptions, PaperWorld } from './paper.ts';

/** Colour slots a rig vertex can point at instead of using its own tone. */
export const SLOTS = 6;

/**
 * How much ink a printed pattern puts on a spot, 0-1. `at` is in metres on the sheet. Seen from too far
 * to make out, every pattern turns into the even tint it would have there.
 */
function print(at: Node, kind: Node): Node {
  return Fn(() => {
    const band = (v: Node, period: number, share: number): Node => {
      const p = v.div(period).toVar(), w = max(p.fwidth(), 1e-4).toVar(), d = p.fract().sub(0.5).abs().toVar();
      return mix(smoothstep(w.mul(0.7), w.mul(-0.7), d.sub(share / 2)), float(share), smoothstep(0.35, 0.8, w));
    };
    const out = float(0).toVar(), u = at.x, v = at.y;
    const ruled = band(v, 0.042, 0.17), across = band(u, 0.042, 0.17), slant = band(u.add(v), 0.085, 0.42), wave = band(v.add(u.mul(74).sin().mul(0.0095)), 0.05, 0.3);
    const cell = (k: number): Node => band(k ? u : v, 0.09, 0.5);
    const g = vec2(u, v).div(0.058).toVar(), row = g.y.floor().mod(2).mul(0.5) as Node, w = max(g.fwidth().length(), 1e-4) as Node;
    const dot = vec2(g.x.add(row).fract().sub(0.5), g.y.fract().sub(0.5)).length() as Node;
    const dots = mix(smoothstep(w.mul(0.5), w.mul(-0.5), dot.sub(0.25)), float(0.2), smoothstep(0.4, 0.9, w)) as Node;
    const a = cell(0), b = cell(1), checks = a.mul(float(1).sub(b)).add(b.mul(float(1).sub(a))) as Node;
    ([ruled, max(ruled, across), dots, slant, wave, checks] as Node[]).forEach((k, i) => out.assign(select(kind.equal(i + 1) as Node, k, out)));
    return out;
  })() as Node;
}

/** Normals shared by all faces that meet in a point, so that a skin pushed outwards stays closed. */
function soften(g: BufferGeometry): BufferAttribute {
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), part = g.getAttribute('part'), sums = new Map<string, [number, number, number]>();
  const key = (i: number): string => `${part.getX(i)} ${Math.round(p.getX(i) * 500)} ${Math.round(p.getY(i) * 500)} ${Math.round(p.getZ(i) * 500)}`;
  for (let i = 0; i < p.count; i++) {
    let s = sums.get(key(i));
    if (!s) sums.set(key(i), (s = [0, 0, 0]));
    s[0] += n.getX(i); s[1] += n.getY(i); s[2] += n.getZ(i);
  }
  const out = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const s = sums.get(key(i))!, l = hypot(s[0]!, s[1]!, s[2]!);
    // Both sides of a thin sheet cancel out: it keeps its own.
    out.set(l > 0.2 ? [s[0] / l, s[1] / l, s[2] / l] : [n.getX(i), n.getY(i), n.getZ(i)], i * 3);
  }
  return new BufferAttribute(out, 3);
}

/**
 * Draws any number of jointed figures in one call. Origami needs no skinning: every part is rigid,
 * so the vertex shader looks up one 3x4 matrix per part and instance from a small float texture.
 */
export class RigBatch {
  readonly mesh: Mesh;
  readonly parts: number;
  readonly capacity: number;
  private readonly data: Float32Array<ArrayBuffer>;
  private readonly texture: DataTexture;
  private readonly geometry: InstancedBufferGeometry;
  private readonly stride: number;

  constructor(world: PaperWorld, shape: PaperMesh, parts: number, capacity: number, options: PaperOptions & { /** The first colour slot can carry a printed pattern, in the colour of the fifth. */ printed?: boolean } = {}) {
    this.parts = parts;
    this.capacity = capacity;
    const width = parts * 3 + SLOTS + 1;
    this.stride = width * 4;
    this.data = new Float32Array(width * capacity * 4);
    this.texture = new DataTexture(this.data, width, capacity, RGBAFormat, FloatType);
    this.texture.minFilter = this.texture.magFilter = NearestFilter;
    this.texture.needsUpdate = true;

    const source = shape.build({ parts: true });
    source.setAttribute('soft', soften(source));
    const g = new InstancedBufferGeometry();
    for (const name of Object.keys(source.attributes)) g.setAttribute(name, source.getAttribute(name) as BufferAttribute);
    g.instanceCount = 0;
    this.geometry = g;

    const row = int(instanceIndex as Node) as Node;
    const part = int(attribute('part', 'float') as Node) as Node;
    const fetch = (x: Node): Node => textureLoad(this.texture, ivec2(x, row)) as Node;
    const position = Fn(() => {
      const first = part.mul(3);
      const a = fetch(first).toVar(), b = fetch(first.add(1)).toVar(), c = fetch(first.add(2)).toVar();
      const p = vec4(positionLocal as Node, 1).toVar();
      const n = vec3(normalLocal as Node).toVar();
      normalLocal.assign(vec3(a.xyz.dot(n), b.xyz.dot(n), c.xyz.dot(n)).normalize());
      return vec3(a.dot(p), b.dot(p), c.dot(p));
    })();

    const tone = attribute('tone', 'vec4') as Node;
    const slot = int(tone.w.mul(8).add(0.5)) as Node;
    const own = tone.rgb.pow(vec3(2.2));
    const painted = fetch(slot.sub(1).max(0).add(parts * 3)).rgb;
    const plain = varying(select(slot.greaterThan(0), painted.mul(own), own)) as Node;
    let colour = plain;
    if (options.printed) {
      const first = fetch(int(parts * 3)), ink = varying(vec4(fetch(int(parts * 3 + 4)).rgb.mul(own), select(slot.equal(1) as Node, first.w, 0))) as Node;
      colour = mix(plain, ink.rgb, print(uv() as Node, ink.w.add(0.5).floor()).mul(0.85)) as Node;
    }
    const misc = varying(fetch(int(parts * 3 + SLOTS))) as Node;

    const material = paperMaterial(world, {
      creaseWidth: 0.0035, uvScale: 2.6, ...options,
      position, color: colour, fade: misc.x, gloss: misc.z, flash: vec3(misc.y).mul(vec3(1, 0.96, 0.9)),
    });
    material.maskShadowNode = float(1).greaterThan(0) as Node;
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.name = 'rig';
  }

  /**
   * A cut-out edge: a second, slightly larger skin seen only where it sticks out behind the figure. It is as good
   * as nothing close up and grows with distance, so that it stays about a pixel and a half wide on the screen.
   */
  outline(colour: Rgb): Mesh {
    const row = int(instanceIndex as Node) as Node, part = int(attribute('part', 'float') as Node) as Node;
    const fetch = (x: Node): Node => textureLoad(this.texture, ivec2(x, row)) as Node;
    const m = new MeshBasicNodeMaterial({ side: BackSide });
    m.positionNode = Fn(() => {
      const first = part.mul(3), a = fetch(first).toVar(), b = fetch(first.add(1)).toVar(), c = fetch(first.add(2)).toVar();
      const p = vec4(positionLocal as Node, 1).toVar(), n = (attribute('soft', 'vec3') as Node).toVar();
      const at = vec3(a.dot(p), b.dot(p), c.dot(p)).toVar(), out = vec3(a.xyz.dot(n), b.xyz.dot(n), c.xyz.dot(n)).toVar();
      const off = at.sub(cameraPosition).toVar(), far = off.length().toVar();
      const on = fetch(int(this.parts * 3 + SLOTS)).w.toVar(), wide = far.min(80).mul(0.0014).mul(on).toVar();
      // Set back a little, or thin sheets would show the skin of their own other side. Without any width there is no skin at all,
      // which goes for the whole figure at once: corners sent away one by one would drag their neighbours along.
      const skin = at.add(out.div(out.length().max(1e-4)).mul(wide)).add(off.div(far).mul(wide.mul(2).add(0.02)));
      return select(on.greaterThan(0.01) as Node, skin, vec3(0, -9000, 0));
    })();
    m.colorNode = vec3(colour[0] ** 2.2, colour[1] ** 2.2, colour[2] ** 2.2);
    const mesh = new Mesh(this.geometry, m);
    mesh.frustumCulled = false;
    mesh.name = 'edge';
    return mesh;
  }

  setPart(i: number, part: number, m: Matrix4): void {
    const o = i * this.stride + part * 12, e = m.elements, d = this.data;
    d[o] = e[0]!; d[o + 1] = e[4]!; d[o + 2] = e[8]!; d[o + 3] = e[12]!;
    d[o + 4] = e[1]!; d[o + 5] = e[5]!; d[o + 6] = e[9]!; d[o + 7] = e[13]!;
    d[o + 8] = e[2]!; d[o + 9] = e[6]!; d[o + 10] = e[10]!; d[o + 11] = e[14]!;
  }

  /** Collapses a part to nothing at a point. */
  hidePart(i: number, part: number): void {
    const o = i * this.stride + part * 12;
    this.data.fill(0, o, o + 12);
  }

  /** Slots count from 1; 0 means the vertex keeps its own colour. */
  setSlot(i: number, slot: number, c: Rgb, pattern = 0): void {
    const o = i * this.stride + this.parts * 12 + (slot - 1) * 4;
    this.data[o] = c[0] ** 2.2; this.data[o + 1] = c[1] ** 2.2; this.data[o + 2] = c[2] ** 2.2; this.data[o + 3] = pattern;
  }

  setMisc(i: number, fade: number, flash: number, gloss = 0, edge = 0): void {
    const o = i * this.stride + (this.parts * 3 + SLOTS) * 4;
    this.data[o] = fade; this.data[o + 1] = flash; this.data[o + 2] = gloss; this.data[o + 3] = edge;
  }

  get count(): number { return this.geometry.instanceCount; }

  commit(count: number): void {
    this.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    this.texture.needsUpdate = true;
  }
}
