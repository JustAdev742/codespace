/**
 * Readers for the MakeHuman and MPFB asset formats the people kit is built from: Wavefront OBJ
 * meshes, .proxy and .mhclo bindings, .mhmat materials and the NumPy arrays the compiled body
 * targets ship in.
 *
 * Written for this project from the published file formats. Only the CC0 assets are used; none
 * of the MakeHuman (AGPL) or MPFB (GPL) program code is.
 */
import { unzipSync } from 'fflate';

export interface ObjMesh {
  /** Positions, xyz per vertex, in the file's units. */
  v: Float32Array;
  /** Texture coordinates, uv per entry (v up, as OBJ has it). */
  vt: Float32Array;
  /** Per face: 0-based vertex indices and texture-coordinate indices (-1 when absent). */
  faces: { v: number[]; t: number[] }[];
  /** Vertex indices per group name. */
  groups: Map<string, Set<number>>;
}

export function parseObj(text: string): ObjMesh {
  const v: number[] = [];
  const vt: number[] = [];
  const faces: ObjMesh['faces'] = [];
  const groups = new Map<string, Set<number>>();
  let group: Set<number> | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line[0] === '#') continue;
    const w = line.split(/\s+/);
    switch (w[0]) {
      case 'v':
        v.push(Number(w[1]), Number(w[2]), Number(w[3]));
        break;
      case 'vt':
        vt.push(Number(w[1]), Number(w[2]));
        break;
      case 'g': {
        const name = w.slice(1).join(' ');
        group = groups.get(name) ?? new Set<number>();
        groups.set(name, group);
        break;
      }
      case 'f': {
        const fv: number[] = [];
        const ft: number[] = [];
        for (const corner of w.slice(1)) {
          const [a, b] = corner.split('/');
          const vi = parseInt(a!, 10);
          fv.push(vi < 0 ? v.length / 3 + vi : vi - 1);
          if (b) {
            const ti = parseInt(b, 10);
            ft.push(ti < 0 ? vt.length / 2 + ti : ti - 1);
          } else ft.push(-1);
        }
        if (fv.length < 3) throw new Error(`OBJ face with ${fv.length} corners`);
        faces.push({ v: fv, t: ft });
        if (group) for (const i of fv) group.add(i);
        break;
      }
      default:
        break;
    }
  }
  return { v: Float32Array.from(v), vt: Float32Array.from(vt), faces, groups };
}

/**
 * A mesh bound to the MakeHuman base mesh (a .proxy body or an .mhclo clothing item): each of
 * its vertices sits at a weighted mix of three base-mesh vertices plus an offset scaled by the
 * body's size, so it follows every change of body shape.
 */
export interface Binding {
  name: string;
  obj: string;
  material: string | null;
  tags: string[];
  author: string | null;
  license: string | null;
  zDepth: number;
  /** x, y, z: [base vertex a, base vertex b, the a-b distance along that axis the offsets were made at]. */
  scale: ([number, number, number] | null)[];
  /** Three base-mesh vertex indices per vertex. */
  ref: Int32Array;
  /** Three weights per vertex. */
  weight: Float32Array;
  /** Offset per vertex (x, y, z), in units of the scale references. */
  offset: Float32Array;
  /** Base-mesh vertices this item covers (MakeHuman hides them under it). */
  deleteVerts: Set<number>;
}

export function parseBinding(text: string): Binding {
  const out: Binding = {
    name: '', obj: '', material: null, tags: [], author: null, license: null, zDepth: 50,
    scale: [null, null, null], ref: new Int32Array(0), weight: new Float32Array(0), offset: new Float32Array(0),
    deleteVerts: new Set(),
  };
  const ref: number[] = [];
  const weight: number[] = [];
  const offset: number[] = [];
  let mode: 'head' | 'verts' | 'delete' = 'head';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '') continue;
    if (line[0] === '#') {
      const m = /^#\s*(author|license)\s+(.+)$/i.exec(line);
      if (m) out[m[1]!.toLowerCase() as 'author' | 'license'] = m[2]!.trim();
      continue;
    }
    const w = line.split(/\s+/);
    const numeric = /^-?\d/.test(w[0]!);
    if (numeric && mode === 'verts') {
      if (w.length >= 9) {
        ref.push(+w[0]!, +w[1]!, +w[2]!);
        weight.push(+w[3]!, +w[4]!, +w[5]!);
        offset.push(+w[6]!, +w[7]!, +w[8]!);
      } else if (w.length === 1) {
        ref.push(+w[0]!, +w[0]!, +w[0]!);
        weight.push(1, 0, 0);
        offset.push(0, 0, 0);
      } else throw new Error(`binding row with ${w.length} fields: ${line}`);
      continue;
    }
    if (numeric && mode === 'delete') {
      for (let i = 0; i < w.length; i++) {
        const a = Number(w[i]);
        if (w[i + 1] === '-') {
          const b = Number(w[i + 2]);
          for (let k = a; k <= b; k++) out.deleteVerts.add(k);
          i += 2;
        } else out.deleteVerts.add(a);
      }
      continue;
    }
    // Other keywords may sit between `verts` and its rows (material, vertexboneweights_file):
    // only the two section keywords change what numeric rows mean.
    switch (w[0]) {
      case 'verts': mode = 'verts'; break;
      case 'delete_verts': mode = 'delete'; break;
      case 'name': out.name = w.slice(1).join(' '); break;
      case 'obj_file': out.obj = w.slice(1).join(' '); break;
      case 'material': out.material = w.slice(1).join(' '); break;
      case 'tag': out.tags.push(w.slice(1).join(' ').toLowerCase()); break;
      case 'z_depth': out.zDepth = Number(w[1]); break;
      case 'license': out.license = w.slice(1).join(' '); break;
      case 'author': out.author = w.slice(1).join(' '); break;
      case 'x_scale': case 'y_scale': case 'z_scale':
        out.scale['xyz'.indexOf(w[0][0]!)] = [Number(w[1]), Number(w[2]), Number(w[3])];
        break;
      default: break;
    }
  }
  out.ref = Int32Array.from(ref);
  out.weight = Float32Array.from(weight);
  out.offset = Float32Array.from(offset);
  return out;
}

/**
 * Positions of a bound mesh on a body: `base` is the base mesh's coordinates (with whatever
 * targets are applied), in MakeHuman units.
 */
export function fitBinding(b: Binding, base: Float32Array): Float32Array {
  const s = [1, 1, 1];
  for (let axis = 0; axis < 3; axis++) {
    const sc = b.scale[axis];
    if (!sc) continue;
    s[axis] = Math.abs(base[sc[0] * 3 + axis]! - base[sc[1] * 3 + axis]!) / sc[2];
  }
  const n = b.ref.length / 3;
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    for (let axis = 0; axis < 3; axis++) {
      let p = 0;
      for (let k = 0; k < 3; k++) p += b.weight[i * 3 + k]! * base[b.ref[i * 3 + k]! * 3 + axis]!;
      out[i * 3 + axis] = p + b.offset[i * 3 + axis]! * s[axis]!;
    }
  }
  return out;
}

/** Key/value lines of a .mhmat material (later keys win; shaderParam/shaderConfig keep their second word). */
export function parseMhmat(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '' || line[0] === '#') continue;
    const w = line.split(/\s+/);
    if (w[0] === 'shaderParam' || w[0] === 'shaderConfig') out.set(`${w[0]}.${w[1]}`, w.slice(2).join(' '));
    else out.set(w[0]!, w.slice(1).join(' '));
  }
  return out;
}

export interface NpyArray {
  descr: string;
  shape: number[];
  data: Int16Array | Uint16Array | Int32Array | Uint32Array | Float32Array | Float64Array;
}

/** One array from a .npy file (little-endian numeric types only; no pickled objects). */
export function readNpy(buf: Uint8Array): NpyArray {
  if (buf[0] !== 0x93 || String.fromCharCode(...buf.subarray(1, 6)) !== 'NUMPY') throw new Error('not a .npy array');
  const major = buf[6]!;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const headerLen = major === 1 ? view.getUint16(8, true) : view.getUint32(8, true);
  const start = major === 1 ? 10 : 12;
  const header = new TextDecoder().decode(buf.subarray(start, start + headerLen));
  const descr = /'descr':\s*'([^']+)'/.exec(header)?.[1];
  const shapeText = /'shape':\s*\(([^)]*)\)/.exec(header)?.[1];
  if (!descr || shapeText === undefined) throw new Error(`unreadable .npy header: ${header}`);
  if (/'fortran_order':\s*True/.test(header)) throw new Error('fortran-ordered .npy not supported');
  const shape = shapeText.split(',').map((s) => s.trim()).filter((s) => s !== '').map(Number);
  const count = shape.reduce((a, b) => a * b, 1);
  const size = { '<i2': 2, '<u2': 2, '<i4': 4, '<u4': 4, '<f4': 4, '<f8': 8 }[descr];
  if (!size) throw new Error(`.npy type ${descr} not supported`);
  const begin = start + headerLen;
  // A copy, so the typed array starts on an aligned offset.
  const bytes = buf.slice(begin, begin + count * size).buffer;
  if (bytes.byteLength !== count * size) throw new Error('truncated .npy data');
  const data =
    descr === '<i2' ? new Int16Array(bytes) : descr === '<u2' ? new Uint16Array(bytes)
    : descr === '<i4' ? new Int32Array(bytes) : descr === '<u4' ? new Uint32Array(bytes)
    : descr === '<f4' ? new Float32Array(bytes) : new Float64Array(bytes);
  return { descr, shape, data };
}

/**
 * MakeHuman's compiled body targets (makehuman/data/targets.npz inside the MakeHuman wheel):
 * per target an index array (base-mesh vertices) and an int16 offset array in thousandths of a
 * MakeHuman unit (checked against the plain-text .target files).
 */
export class TargetLibrary {
  readonly #entries: Record<string, Uint8Array>;

  constructor(npz: Uint8Array, prefix = 'targets/') {
    this.#entries = unzipSync(npz, { filter: (f) => f.name.startsWith(prefix) });
  }

  has(name: string): boolean {
    return `targets/${name}.index.npy` in this.#entries || `targets/${name}.index` in this.#entries;
  }

  /** Offsets of one target, in MakeHuman units, or null when the target is empty. */
  get(name: string): { index: Uint32Array; delta: Float32Array } | null {
    const entry = (suffix: string) => this.#entries[`targets/${name}.${suffix}.npy`] ?? this.#entries[`targets/${name}.${suffix}`];
    const ib = entry('index');
    const vb = entry('vector');
    if (!ib || !vb) throw new Error(`no target ${name}`);
    const index = readNpy(ib);
    const vector = readNpy(vb);
    if (index.shape[0] === 0) return null;
    if (vector.shape[0] !== index.shape[0] || vector.shape[1] !== 3) throw new Error(`target ${name}: shape mismatch`);
    const delta = new Float32Array(vector.data.length);
    const scale = vector.descr === '<i2' ? 1e-3 : 1;
    for (let i = 0; i < delta.length; i++) delta[i] = vector.data[i]! * scale;
    return { index: Uint32Array.from(index.data), delta };
  }
}

/** Base-mesh coordinates with targets applied (weight × offset each). */
export function applyTargets(base: Float32Array, lib: TargetLibrary, targets: readonly (readonly [string, number])[]): Float32Array {
  const out = base.slice();
  for (const [name, w] of targets) {
    if (w === 0) continue;
    const t = lib.get(name);
    if (!t) continue;
    for (let i = 0; i < t.index.length; i++) {
      const v = t.index[i]! * 3;
      out[v] = out[v]! + w * t.delta[i * 3]!;
      out[v + 1] = out[v + 1]! + w * t.delta[i * 3 + 1]!;
      out[v + 2] = out[v + 2]! + w * t.delta[i * 3 + 2]!;
    }
  }
  return out;
}
