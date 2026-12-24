import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from 'three/webgpu';
import { glyphQuads, advance } from '../type/glyphs.ts';
import type { Rgb } from './palette.ts';

export type P3 = readonly [number, number, number];

export interface Trait {
  /** How much light passes through from behind, 0-1. */
  thin?: number;
  /** Foil and laminate shine. */
  gloss?: number;
  /** Lit from inside, like a lantern. */
  glow?: number;
  /** Darkening where faces meet the ground or each other. */
  ao?: number;
}

/** Which edges of a triangle are real folds. Bits: ab, bc, ca. */
export const AB = 1, BC = 2, CA = 4, ALL = 7, NONE = 0;

const FAR = 50;
const v0 = new Vector3(), v1 = new Vector3(), v2 = new Vector3();
const e1 = new Vector3(), e2 = new Vector3(), n = new Vector3();

function bytes(list: readonly number[]): Uint8Array {
  const out = new Uint8ClampedArray(list.length);
  for (let i = 0; i < list.length; i++) out[i] = list[i]! * 255;
  return new Uint8Array(out.buffer);
}

/**
 * Builds flat-shaded triangle soup that knows where its folds are. Every vertex carries its distance
 * to each edge of its triangle in metres, so the paper shader can draw crease lines of a constant
 * real width without textures, extra geometry or a post pass.
 */
export class PaperMesh {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly tone: number[] = [];
  readonly trait: number[] = [];
  readonly edge: number[] = [];
  readonly uv: number[] = [];
  readonly part: number[] = [];
  /** Tags the vertices that follow: a rigid part of a rig, or a palette slot. */
  currentPart = 0;
  currentSlot = 0;
  private readonly matrix = new Matrix4();
  private readonly stack: Matrix4[] = [];

  get count(): number { return this.position.length / 3; }

  push(m: Matrix4): this {
    this.stack.push(this.matrix.clone());
    this.matrix.multiply(m);
    return this;
  }

  pop(): this {
    this.matrix.copy(this.stack.pop()!);
    return this;
  }

  /** Draws something with its origin moved and turned. */
  at(x: number, y: number, z: number, ry: number, draw: () => void): this {
    this.push(new Matrix4().makeRotationY(ry).setPosition(x, y, z));
    draw();
    return this.pop();
  }

  /** Counter-clockwise seen from the front. */
  tri(a: P3, b: P3, c: P3, color: Rgb, folds = ALL, t: Trait = {}): this {
    v0.set(...a).applyMatrix4(this.matrix);
    v1.set(...b).applyMatrix4(this.matrix);
    v2.set(...c).applyMatrix4(this.matrix);
    e1.subVectors(v1, v0);
    e2.subVectors(v2, v0);
    n.crossVectors(e1, e2);
    const area2 = n.length();
    if (area2 < 1e-9) return this;
    n.multiplyScalar(1 / area2);

    const ab = v0.distanceTo(v1), bc = v1.distanceTo(v2), ca = v2.distanceTo(v0);
    const ha = area2 / bc, hb = area2 / ca, hc = area2 / ab;
    // Component order: distance to ab, bc, ca.
    const on = (bit: number, v: number) => (folds & bit ? v : FAR);
    this.edge.push(
      on(AB, 0), on(BC, ha), on(CA, 0),
      on(AB, 0), on(BC, 0), on(CA, hb),
      on(AB, hc), on(BC, 0), on(CA, 0),
    );
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    for (const p of [v0, v1, v2]) {
      this.position.push(p.x, p.y, p.z);
      this.normal.push(n.x, n.y, n.z);
      this.tone.push(color[0], color[1], color[2], this.currentSlot / 8);
      this.trait.push(t.thin ?? 0, t.gloss ?? 0, t.glow ?? 0, 1 - (t.ao ?? 0));
      if (ay >= ax && ay >= az) this.uv.push(p.x, p.z);
      else if (ax >= az) this.uv.push(p.z, p.y);
      else this.uv.push(p.x, p.y);
      this.part.push(this.currentPart);
    }
    return this;
  }

  /** Convex, counter-clockwise. The diagonal is only drawn as a fold when `diagonal` is set. */
  quad(a: P3, b: P3, c: P3, d: P3, color: Rgb, t: Trait = {}, diagonal = false, second?: Rgb): this {
    this.tri(a, b, c, color, diagonal ? ALL : AB | BC, t);
    this.tri(a, c, d, second ?? color, diagonal ? ALL : BC | CA, t);
    return this;
  }

  poly(points: P3[], color: Rgb, t: Trait = {}): this {
    const m = points.length;
    for (let i = 1; i < m - 1; i++) {
      const folds = BC | (i === 1 ? AB : 0) | (i === m - 2 ? CA : 0);
      this.tri(points[0]!, points[i]!, points[i + 1]!, color, folds, t);
    }
    return this;
  }

  /** Both sides of a thin sheet. */
  sheet(points: P3[], color: Rgb, back: Rgb, t: Trait = {}): this {
    this.poly(points, color, t);
    this.poly([...points].reverse(), back, t);
    return this;
  }

  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: Rgb | ((face: number) => Rgb), t: Trait = {}, open = 0): this {
    const x = sx / 2, y = sy / 2, z = sz / 2;
    const p = (i: number, j: number, k: number): P3 => [cx + i * x, cy + j * y, cz + k * z];
    const c = (f: number): Rgb => (typeof color === 'function' ? color(f) : color);
    const faces: Array<[P3, P3, P3, P3]> = [
      [p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), p(-1, 1, -1)],
      [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)],
      [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)],
      [p(1, -1, -1), p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1)],
      [p(1, -1, 1), p(1, -1, -1), p(1, 1, -1), p(1, 1, 1)],
      [p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)],
    ];
    faces.forEach((f, i) => { if (!(open & (1 << i))) this.quad(...f, c(i), t); });
    return this;
  }

  /**
   * A tube of rings joined by alternating triangles: the zigzag that a pleated paper tube makes.
   * Rings are listed bottom to top; `twist` turns each ring by half a segment.
   */
  tube(rings: Array<{ y: number; rx: number; rz?: number; x?: number; z?: number }>, sides: number, color: (ring: number, side: number, up: boolean) => Rgb, t: Trait = {}, twist = true, caps = true, phase = 0): this {
    const point = (r: number, i: number): P3 => {
      const ring = rings[r]!;
      const a = ((i + (twist && r % 2 ? 0.5 : 0)) / sides) * Math.PI * 2 + phase;
      return [(ring.x ?? 0) + Math.sin(a) * ring.rx, ring.y, (ring.z ?? 0) + Math.cos(a) * (ring.rz ?? ring.rx)];
    };
    for (let r = 0; r < rings.length - 1; r++) {
      for (let i = 0; i < sides; i++) {
        const a = point(r, i), b = point(r, i + 1), c = point(r + 1, i), d = point(r + 1, i + 1);
        if (!twist) { this.quad(a, b, d, c, color(r, i, true), t); continue; }
        if (r % 2 === 0) {
          this.tri(a, b, c, color(r, i, true), ALL, t);
          this.tri(b, d, c, color(r, i, false), ALL, t);
        } else {
          this.tri(a, b, d, color(r, i, true), ALL, t);
          this.tri(a, d, c, color(r, i, false), ALL, t);
        }
      }
    }
    if (caps) {
      const last = rings.length - 1;
      if (rings[0]!.rx > 1e-3) this.poly(Array.from({ length: sides }, (_, i) => point(0, sides - i)), color(0, 0, true), t);
      if (rings[last]!.rx > 1e-3) this.poly(Array.from({ length: sides }, (_, i) => point(last, i)), color(last - 1, 0, true), t);
    }
    return this;
  }

  /** Lettering in the XY plane, `size` metres tall, with an optional depth for standing letters. */
  text(str: string, size: number, color: Rgb, depth = 0, align: 'left' | 'centre' = 'centre', side: Rgb = color, t: Trait = {}): this {
    const k = size / 7.24;
    let w = 0;
    for (const ch of str.toUpperCase()) w += advance(ch);
    let x = align === 'centre' ? (-w * k) / 2 : 0;
    for (const ch of str.toUpperCase()) {
      for (const q of glyphQuads(ch)) {
        const pts: Array<[number, number]> = [0, 1, 2, 3].map((i) => [x + q[i * 2]! * k, (q[i * 2 + 1]! + 0.62) * k]);
        let area = 0;
        pts.forEach((p, i) => { const r = pts[(i + 1) % 4]!; area += p[0] * r[1] - r[0] * p[1]; });
        if (area < 0) pts.reverse();
        const front = pts.map((p): P3 => [p[0], p[1], depth / 2]);
        this.poly(front, color, t);
        if (depth > 0) {
          const back = pts.map((p): P3 => [p[0], p[1], -depth / 2]);
          this.poly([...back].reverse(), side, t);
          for (let i = 0; i < 4; i++) {
            const j = (i + 1) % 4;
            this.quad(back[i]!, back[j]!, front[j]!, front[i]!, side, t);
          }
        }
      }
      x += advance(ch) * k;
    }
    return this;
  }

  build(options: { parts?: boolean } = {}): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normal), 3));
    g.setAttribute('tone', new BufferAttribute(bytes(this.tone), 4, true));
    g.setAttribute('fibre', new BufferAttribute(bytes(this.trait), 4, true));
    g.setAttribute('edge', new BufferAttribute(new Float32Array(this.edge), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    if (options.parts) g.setAttribute('part', new BufferAttribute(new Float32Array(this.part), 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
