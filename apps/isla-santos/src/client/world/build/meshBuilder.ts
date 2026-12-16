/**
 * Growable typed-array mesh builder used by the cell builders in Web Workers (and in Node
 * tests). No Three.js: the output is plain typed arrays that are transferred to the main thread
 * and wrapped in BufferAttributes there without copying.
 *
 * Every builder declares its float attributes up front (`position` is always present); vertices
 * are appended with v(...) and per-attribute setters, triangles with tri()/quad(). Arrays grow
 * by doubling, so building a cell allocates O(log n) times, not per vertex.
 */

export interface AttributeData {
  array: Float32Array;
  itemSize: number;
}

/** A finished mesh: attributes by name and an index buffer (16-bit when it fits). */
export interface MeshData {
  attributes: Record<string, AttributeData>;
  index: Uint16Array | Uint32Array;
  vertexCount: number;
  /** Vertical extent of the positions (for bounding volumes). */
  minY: number;
  maxY: number;
}

export class MeshBuilder {
  readonly names: string[];
  readonly sizes: number[];
  #arrays: Float32Array[];
  #index: Uint32Array;
  #nv = 0;
  #ni = 0;
  #minY = Infinity;
  #maxY = -Infinity;

  /** `layout` maps attribute name → item size; `position` (3) is added if missing. */
  constructor(layout: Record<string, number>, capacity = 256) {
    const l: Record<string, number> = { position: 3, ...layout };
    this.names = Object.keys(l);
    this.sizes = this.names.map((n) => l[n]!);
    this.#arrays = this.sizes.map((s) => new Float32Array(capacity * s));
    this.#index = new Uint32Array(capacity * 3);
  }

  get vertexCount(): number {
    return this.#nv;
  }

  get indexCount(): number {
    return this.#ni;
  }

  /** Attribute slot of a name (cache it outside hot loops). */
  slot(name: string): number {
    const i = this.names.indexOf(name);
    if (i < 0) throw new Error(`[world] mesh builder has no attribute ${name}`);
    return i;
  }

  /** Append a vertex at (x, y, z); other attributes start at 0. Returns its index. */
  v(x: number, y: number, z: number): number {
    const n = this.#nv;
    if ((n + 1) * 3 > this.#arrays[0]!.length) this.#grow();
    const p = this.#arrays[0]!;
    p[n * 3] = x;
    p[n * 3 + 1] = y;
    p[n * 3 + 2] = z;
    if (y < this.#minY) this.#minY = y;
    if (y > this.#maxY) this.#maxY = y;
    this.#nv = n + 1;
    return n;
  }

  /** Set attribute `slot` of vertex `i` (1–4 components). */
  set(slot: number, i: number, a: number, b = 0, c = 0, d = 0): void {
    const s = this.sizes[slot]!;
    const arr = this.#arrays[slot]!;
    const o = i * s;
    arr[o] = a;
    if (s > 1) arr[o + 1] = b;
    if (s > 2) arr[o + 2] = c;
    if (s > 3) arr[o + 3] = d;
  }

  tri(a: number, b: number, c: number): void {
    if (this.#ni + 3 > this.#index.length) {
      const next = new Uint32Array(this.#index.length * 2);
      next.set(this.#index);
      this.#index = next;
    }
    const ix = this.#index;
    ix[this.#ni] = a;
    ix[this.#ni + 1] = b;
    ix[this.#ni + 2] = c;
    this.#ni += 3;
  }

  /** Two triangles a-b-c, a-c-d (counter-clockwise when seen from the front). */
  quad(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /** Copy the arrays out at their final size. Returns null for an empty mesh. */
  finish(): MeshData | null {
    if (this.#nv === 0 || this.#ni === 0) return null;
    const attributes: Record<string, AttributeData> = {};
    this.names.forEach((n, k) => {
      attributes[n] = { array: this.#arrays[k]!.slice(0, this.#nv * this.sizes[k]!), itemSize: this.sizes[k]! };
    });
    const index = this.#nv <= 65535 ? Uint16Array.from(this.#index.subarray(0, this.#ni)) : this.#index.slice(0, this.#ni);
    return { attributes, index, vertexCount: this.#nv, minY: this.#minY, maxY: this.#maxY };
  }

  #grow(): void {
    this.#arrays = this.#arrays.map((a) => {
      const next = new Float32Array(a.length * 2);
      next.set(a);
      return next;
    });
  }
}

/** Every ArrayBuffer of a mesh (for postMessage transfer lists). */
export function meshBuffers(m: MeshData | null | undefined, out: ArrayBuffer[]): void {
  if (!m) return;
  for (const a of Object.values(m.attributes)) out.push(a.array.buffer as ArrayBuffer);
  out.push(m.index.buffer as ArrayBuffer);
}

/**
 * Flat-shaded normals are computed per face by the builders where they need them; this fills
 * smooth vertex normals for an indexed mesh (area-weighted face normals).
 */
export function computeNormals(m: MeshData): void {
  const pos = m.attributes.position!.array;
  let nor = m.attributes.normal?.array;
  if (!nor) {
    nor = new Float32Array(pos.length);
    m.attributes.normal = { array: nor, itemSize: 3 };
  } else nor.fill(0);
  const ix = m.index;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t]! * 3, b = ix[t + 1]! * 3, c = ix[t + 2]! * 3;
    const ux = pos[b]! - pos[a]!, uy = pos[b + 1]! - pos[a + 1]!, uz = pos[b + 2]! - pos[a + 2]!;
    const vx = pos[c]! - pos[a]!, vy = pos[c + 1]! - pos[a + 1]!, vz = pos[c + 2]! - pos[a + 2]!;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) {
      nor[o] = nor[o]! + nx;
      nor[o + 1] = nor[o + 1]! + ny;
      nor[o + 2] = nor[o + 2]! + nz;
    }
  }
  for (let i = 0; i < nor.length; i += 3) {
    const l = Math.hypot(nor[i]!, nor[i + 1]!, nor[i + 2]!) || 1;
    nor[i] = nor[i]! / l;
    nor[i + 1] = nor[i + 1]! / l;
    nor[i + 2] = nor[i + 2]! / l;
  }
}
