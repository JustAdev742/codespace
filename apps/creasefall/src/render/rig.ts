import {
  BufferAttribute, DataTexture, FloatType, InstancedBufferGeometry, Mesh, NearestFilter, RGBAFormat,
} from 'three/webgpu';
import type { Matrix4 } from 'three/webgpu';
import { Fn, attribute, float, instanceIndex, int, ivec2, normalLocal, positionLocal, select, textureLoad, varying, vec3, vec4 } from 'three/tsl';
import type { Rgb } from './palette.ts';
import type { PaperMesh } from './paperMesh.ts';
import { paperMaterial } from './paper.ts';
import type { Node, PaperOptions, PaperWorld } from './paper.ts';

/** Colour slots a rig vertex can point at instead of using its own tone. */
export const SLOTS = 6;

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

  constructor(world: PaperWorld, shape: PaperMesh, parts: number, capacity: number, options: PaperOptions = {}) {
    this.parts = parts;
    this.capacity = capacity;
    const width = parts * 3 + SLOTS + 1;
    this.stride = width * 4;
    this.data = new Float32Array(width * capacity * 4);
    this.texture = new DataTexture(this.data, width, capacity, RGBAFormat, FloatType);
    this.texture.minFilter = this.texture.magFilter = NearestFilter;
    this.texture.needsUpdate = true;

    const source = shape.build({ parts: true });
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
    const colour = varying(select(slot.greaterThan(0), painted.mul(own), own)) as Node;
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
  setSlot(i: number, slot: number, c: Rgb): void {
    const o = i * this.stride + this.parts * 12 + (slot - 1) * 4;
    this.data[o] = c[0] ** 2.2; this.data[o + 1] = c[1] ** 2.2; this.data[o + 2] = c[2] ** 2.2;
  }

  setMisc(i: number, fade: number, flash: number, gloss = 0): void {
    const o = i * this.stride + (this.parts * 3 + SLOTS) * 4;
    this.data[o] = fade; this.data[o + 1] = flash; this.data[o + 2] = gloss;
  }

  commit(count: number): void {
    this.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    this.texture.needsUpdate = true;
  }
}
