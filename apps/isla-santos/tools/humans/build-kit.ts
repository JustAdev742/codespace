/**
 * Builds the people kit (public/models/humans/): the bodies, clothes, shoes, hats and hair the
 * game dresses its people from, all CC0 MakeHuman assets fitted to one Mixamo-named skeleton.
 *
 *   npx tsx tools/humans/build-kit.ts [--cache .cache/humans] [--seed <folder>]... [--out public/models/humans]
 *                                     [--sex m|f] [--only id,id,...]
 *
 * For each sex:
 *   1. The MakeHuman base mesh gets the macro targets for a neutral adult of that sex, and once
 *      more for each body morph (older, heavier, thinner, more muscular, each of three ethnic
 *      shapes). Every bound mesh (the body proxy, eyes, brows, lashes, each garment and hair) is
 *      fitted to each of those bodies through its .proxy/.mhclo binding, so a morph's offsets are
 *      exact at its end point and the garments follow the body.
 *   2. The skeleton is MPFB's Mixamo rig placed on that body (finger bones folded into the hand:
 *      the game measures hands and adds its own finger joints, as for every character). Skin
 *      weights come from MPFB's base-mesh weights through the same bindings.
 *   3. Each garment records which body triangles it covers (MakeHuman's delete_verts), so the
 *      game drops skin that would poke through clothes.
 *   4. One GLB per sex holds every mesh, skinned to the skeleton, with the morphs as morph
 *      targets (meshopt-compressed); textures go next to it as WebP so the game loads only the
 *      ones the people on screen wear. kit.json describes it all.
 *
 * Source files are downloaded once into the cache folder and checked against SHA-256 (sources.ts).
 */
import { Document, NodeIO, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, quantize } from '@gltf-transform/functions';
import { unzipSync } from 'fflate';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { EYE_COLOURS, ITEMS, SKINS, type Fix, type ItemDef, type Sex, type Slot } from './catalogue';
import { applyTargets, fitBinding, parseBinding, parseMhmat, parseObj, TargetLibrary, type Binding, type ObjMesh } from './formats';
import { ageSetting, macroTargets, NEUTRAL, type Macro } from './macro';
import { loadSource, type SourceId } from './sources';

// --- options -------------------------------------------------------------------------------

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const many = (name: string) => args.flatMap((a, i) => (a === `--${name}` && args[i + 1] ? [args[i + 1]!] : []));
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const cache = resolve(root, opt('cache') ?? '.cache/humans');
const seeds = many('seed').map((d) => resolve(d));
const out = resolve(root, opt('out') ?? 'public/models/humans');
const SEXES: Sex[] = opt('sex') ? [opt('sex') as Sex] : ['m', 'f'];
const only = opt('only')?.split(',');

// --- skeleton and morphs ---------------------------------------------------------------------

/** The kit skeleton, parents first. Mixamo names; the GLB prefixes them with "mixamorig:". */
export const BONES = [
  'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
  'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
  'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase',
  'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase',
] as const;

/** Body morphs, each the difference between the neutral adult and one changed setting. */
const MORPHS: { name: string; set: Partial<Macro> }[] = [
  { name: 'old', set: { age: ageSetting(75) } },
  { name: 'heavy', set: { weight: 1 } },
  { name: 'thin', set: { weight: 0 } },
  { name: 'muscular', set: { muscle: 1 } },
  { name: 'african', set: { african: 1, asian: 0, caucasian: 0 } },
  { name: 'asian', set: { african: 0, asian: 1, caucasian: 0 } },
  { name: 'caucasian', set: { african: 0, asian: 0, caucasian: 1 } },
];

/** MakeHuman units are decimetres. */
const UNIT = 0.1;

// --- sources ---------------------------------------------------------------------------------

const text = (b: Uint8Array) => new TextDecoder().decode(b);

const items = ITEMS.filter((d) => d.sex.some((s) => SEXES.includes(s)) && (!only || d.slot === 'body' || only.includes(d.id)));

/** Item folders wanted from each archive, by folder name (packs differ in their top folder). */
const wanted = new Map<SourceId, Set<string>>();
const want = (src: SourceId, dir: string) => {
  if (!wanted.has(src)) wanted.set(src, new Set());
  wanted.get(src)!.add(dir.split('/').pop()!);
};
for (const d of items) want(d.src, d.dir);
for (const [dir] of SKINS) want('system', dir);
want('system', 'eyes/materials');

const archives = new Map<SourceId, Record<string, Uint8Array>>();
for (const [src, names] of wanted) {
  const bytes = await loadSource(src, cache, seeds);
  archives.set(src, unzipSync(bytes, {
    filter: (f) => !f.name.endsWith('.thumb') && f.name.split('/').some((part) => names.has(part)),
  }));
}

/** A file of an item folder, matched without regard to case; null when absent. */
function find(src: SourceId, dir: string, name: string): Uint8Array | null {
  const files = archives.get(src)!;
  const folder = dir.split('/').pop()!.toLowerCase();
  const leaf = name.split('/').pop()!.toLowerCase();
  const rel = name.toLowerCase();
  for (const [path, bytes] of Object.entries(files)) {
    const p = path.toLowerCase();
    if (p.endsWith(`/${folder}/${leaf}`) || p === `${folder}/${leaf}`) return bytes;
    // Relative paths such as ../materials/brown.mhmat.
    if (rel.startsWith('../') && p.endsWith(rel.slice(2))) return bytes;
  }
  return null;
}
function need(src: SourceId, dir: string, name: string): Uint8Array {
  const b = find(src, dir, name);
  if (!b) throw new Error(`${src}: ${dir}/${name} not found`);
  return b;
}
function folderFiles(src: SourceId, dir: string, ext: string): string[] {
  const folder = dir.split('/').pop()!.toLowerCase();
  return Object.keys(archives.get(src)!).filter((p) => {
    const parts = p.toLowerCase().split('/');
    return parts[parts.length - 2] === folder && p.toLowerCase().endsWith(ext);
  });
}

console.log('reading base mesh, rig, weights and targets');
const base = parseObj(text(await loadSource('base', cache, seeds)));
const rig = JSON.parse(text(await loadSource('rig', cache, seeds))) as {
  bones: Record<string, { parent: string; head: { strategy: string; cube_name?: string; vertex_indices?: number[] } }>;
};
const weightsJson = JSON.parse(text(await loadSource('weights', cache, seeds))) as { weights: Record<string, [number, number][]> };
const wheel = unzipSync(await loadSource('wheel', cache, seeds), { filter: (f) => f.name === 'makehuman/data/targets.npz' });
const targets = new TargetLibrary(wheel['makehuman/data/targets.npz']!, 'targets/macrodetails/');
const baseCount = base.v.length / 3;

function keptBone(name: string): number {
  const n = name.replace(/^mixamorig:/, '');
  const i = (BONES as readonly string[]).indexOf(n);
  if (i >= 0) return i;
  const finger = /^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)\d$/.exec(n);
  if (finger) return (BONES as readonly string[]).indexOf(`${finger[1]}Hand`);
  throw new Error(`rig bone ${name} has no place in the kit skeleton`);
}
const PARENTS = BONES.map((b) => {
  const p = rig.bones[`mixamorig:${b}`]?.parent;
  if (p === undefined) throw new Error(`rig has no bone ${b}`);
  return p === '' ? -1 : keptBone(p);
});
PARENTS.forEach((p, i) => {
  if (p >= i) throw new Error(`bone ${BONES[i]} listed before its parent`);
});

/** Per base vertex: bone → weight (fingers folded into the hand), normalised. */
const baseWeights: Map<number, number>[] = Array.from({ length: baseCount }, () => new Map());
for (const [bone, list] of Object.entries(weightsJson.weights)) {
  const b = keptBone(bone);
  for (const [v, w] of list) baseWeights[v]!.set(b, (baseWeights[v]!.get(b) ?? 0) + w);
}
for (const m of baseWeights) {
  let s = 0;
  for (const w of m.values()) s += w;
  if (s > 0) for (const [k, w] of m) m.set(k, w / s);
}

function jointPositions(coords: Float32Array): Float32Array {
  const outJ = new Float32Array(BONES.length * 3);
  BONES.forEach((b, i) => {
    const h = rig.bones[`mixamorig:${b}`]!.head;
    const verts = h.strategy === 'CUBE' ? [...(base.groups.get(h.cube_name!) ?? [])] : (h.vertex_indices ?? []);
    if (verts.length === 0) throw new Error(`bone ${b}: no vertices for its head (${h.strategy} ${h.cube_name ?? ''})`);
    for (const v of verts) for (let a = 0; a < 3; a++) outJ[i * 3 + a] += coords[v * 3 + a]! / verts.length;
  });
  return outJ;
}

// --- meshes ----------------------------------------------------------------------------------

interface Gpu {
  /** GPU vertex → OBJ vertex. */
  map: Int32Array;
  /** glTF convention (v down). */
  uv: Float32Array;
  index: Uint32Array;
  /** First triangle of each OBJ face. */
  faceTri: Int32Array;
}

function expand(obj: ObjMesh, flip: boolean): Gpu {
  const key = new Map<number, number>();
  const map: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const faceTri: number[] = [];
  for (const f of obj.faces) {
    faceTri.push(index.length / 3);
    const ids = f.v.map((v, k) => {
      const t = f.t[k]!;
      const kk = v * 1048576 + (t + 1);
      let id = key.get(kk);
      if (id === undefined) {
        id = map.length;
        key.set(kk, id);
        map.push(v);
        uv.push(t >= 0 ? obj.vt[t * 2]! : 0, t >= 0 ? 1 - obj.vt[t * 2 + 1]! : 0);
      }
      return id;
    });
    for (let k = 1; k + 1 < ids.length; k++) {
      if (flip) index.push(ids[0]!, ids[k + 1]!, ids[k]!);
      else index.push(ids[0]!, ids[k]!, ids[k + 1]!);
    }
  }
  return { map: Int32Array.from(map), uv: Float32Array.from(uv), index: Uint32Array.from(index), faceTri: Int32Array.from(faceTri) };
}

/** Smooth vertex normals per OBJ vertex (area-weighted Newell normals of the polygons). */
function vertexNormals(pos: Float32Array, obj: ObjMesh, flip: boolean): Float32Array {
  const n = new Float32Array(pos.length);
  for (const f of obj.faces) {
    let nx = 0, ny = 0, nz = 0;
    for (let k = 0; k < f.v.length; k++) {
      const a = f.v[k]! * 3;
      const b = f.v[(k + 1) % f.v.length]! * 3;
      nx += (pos[a + 1]! - pos[b + 1]!) * (pos[a + 2]! + pos[b + 2]!);
      ny += (pos[a + 2]! - pos[b + 2]!) * (pos[a]! + pos[b]!);
      nz += (pos[a]! - pos[b]!) * (pos[a + 1]! + pos[b + 1]!);
    }
    for (const v of f.v) {
      n[v * 3] += nx;
      n[v * 3 + 1] += ny;
      n[v * 3 + 2] += nz;
    }
  }
  const s = flip ? -1 : 1;
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i]!, n[i + 1]!, n[i + 2]!);
    if (l > 0) {
      n[i] = (s * n[i]!) / l;
      n[i + 1] = (s * n[i + 1]!) / l;
      n[i + 2] = (s * n[i + 2]!) / l;
    } else n[i + 1] = 1;
  }
  return n;
}

/** Do the polygons face outward? Mean of normal · (vertex − centroid) over the mesh. */
function facesOutward(pos: Float32Array, obj: ObjMesh): boolean {
  const c = [0, 0, 0];
  const count = pos.length / 3;
  for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) c[a]! += pos[i * 3 + a]! / count;
  const n = vertexNormals(pos, obj, false);
  let s = 0;
  for (let i = 0; i < count; i++) {
    s += n[i * 3]! * (pos[i * 3]! - c[0]!) + n[i * 3 + 1]! * (pos[i * 3 + 1]! - c[1]!) + n[i * 3 + 2]! * (pos[i * 3 + 2]! - c[2]!);
  }
  return s >= 0;
}

/** Skin weights per OBJ vertex: the base-mesh weights at the vertex's binding references. */
function itemWeights(b: Binding): { joints: Uint8Array; weights: Float32Array } {
  const n = b.ref.length / 3;
  const joints = new Uint8Array(n * 4);
  const weights = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const acc = new Map<number, number>();
    for (let k = 0; k < 3; k++) {
      const w = Math.max(0, b.weight[i * 3 + k]!);
      if (w === 0) continue;
      for (const [bone, bw] of baseWeights[b.ref[i * 3 + k]!]!) acc.set(bone, (acc.get(bone) ?? 0) + w * bw);
    }
    const top = [...acc].sort((x, y) => y[1] - x[1]).slice(0, 4);
    const sum = top.reduce((s, [, w]) => s + w, 0);
    if (sum <= 0) {
      joints[i * 4] = 0;
      weights[i * 4] = 1;
      continue;
    }
    top.forEach(([bone, w], k) => {
      joints[i * 4 + k] = bone;
      weights[i * 4 + k] = w / sum;
    });
  }
  return { joints, weights };
}

interface Built {
  def: ItemDef;
  binding: Binding;
  obj: ObjMesh;
  flip: boolean;
  gpu: Gpu;
  joints: Uint8Array;
  weights: Float32Array;
  /** Per shape (0: neutral, then MORPHS): positions per OBJ vertex, metres, feet on y = 0. */
  shapes: Float32Array[];
  normals: Float32Array[];
  material: Map<string, string>;
}

// --- textures --------------------------------------------------------------------------------

mkdirSync(join(out, 'tex'), { recursive: true });
const written = new Map<string, { file: string; alpha: boolean; bytes: number }>();
/** Alpha of the cut-out textures (at most 512 square), for the coverage test below. */
interface AlphaMap { W: number; H: number; a: Uint8Array }
const alphaMaps = new Map<string, AlphaMap>();

interface TexOptions {
  size: number;
  ao?: Uint8Array | null;
  tint?: boolean;
  fixes?: Fix[];
  normal?: boolean;
  quality?: number;
  /** Meshes using the texture: texture space they leave unused is cleared (watermarks, notes). */
  uvs?: { uv: Float32Array; index: Uint32Array }[];
}

/**
 * Texels covered by the meshes' triangles, grown by `pad` texels so mipmaps do not bleed in the
 * cleared colour. Null when a mesh tiles the texture (coordinates outside 0..1).
 */
function coverage(meshes: { uv: Float32Array; index: Uint32Array }[], W: number, H: number, pad: number): Uint8Array | null {
  for (const m of meshes) for (const v of m.uv) if (v < -0.001 || v > 1.001) return null;
  const mask = new Uint8Array(W * H);
  for (const m of meshes) {
    const { uv, index } = m;
    for (let t = 0; t < index.length; t += 3) {
      const ax = uv[index[t]! * 2]! * W, ay = uv[index[t]! * 2 + 1]! * H;
      const bx = uv[index[t + 1]! * 2]! * W, by = uv[index[t + 1]! * 2 + 1]! * H;
      const cx = uv[index[t + 2]! * 2]! * W, cy = uv[index[t + 2]! * 2 + 1]! * H;
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (Math.abs(area) < 1e-9) { mask[y * W + x] = 1; continue; }
          const px = x + 0.5, py = y + 0.5;
          const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
          const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
          if (w0 >= -0.02 && w1 >= -0.02 && 1 - w0 - w1 >= -0.02) mask[y * W + x] = 1;
        }
      }
    }
  }
  // Grow by `pad` (separable max filter).
  const tmp = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    let last = -Infinity;
    for (let x = 0; x < W; x++) { if (mask[y * W + x]) last = x; if (x - last <= pad) tmp[y * W + x] = 1; }
    last = Infinity;
    for (let x = W - 1; x >= 0; x--) { if (mask[y * W + x]) last = x; if (last - x <= pad) tmp[y * W + x] = 1; }
  }
  const out = new Uint8Array(W * H);
  for (let x = 0; x < W; x++) {
    let last = -Infinity;
    for (let y = 0; y < H; y++) { if (tmp[y * W + x]) last = y; if (y - last <= pad) out[y * W + x] = 1; }
    last = Infinity;
    for (let y = H - 1; y >= 0; y--) { if (tmp[y * W + x]) last = y; if (last - y <= pad) out[y * W + x] = 1; }
  }
  return out;
}

/** Decode, clean up and write one texture as WebP; returns its kit-relative path and whether it keeps alpha. */
async function writeTexture(src: Uint8Array, name: string, o: TexOptions): Promise<{ file: string; alpha: boolean; bytes: number }> {
  const done = written.get(name);
  if (done) return done;
  const { data, info } = await sharp(src).ensureAlpha().raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const px = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const k = W / 2048;
  for (const f of o.fixes ?? []) {
    const [x0, y0, x1, y1] = f.box.map((v) => Math.round(v * k)) as [number, number, number, number];
    if (f.kind === 'fill') {
      // The colour just left of the box.
      const sx = Math.max(0, x0 - 4), sy = Math.min(H - 1, Math.round((y0 + y1) / 2));
      const c = [0, 1, 2].map((ch) => px[(sy * W + sx) * 4 + ch]!);
      for (let y = y0; y < Math.min(y1, H); y++) for (let x = x0; x < Math.min(x1, W); x++) for (let ch = 0; ch < 3; ch++) px[(y * W + x) * 4 + ch] = c[ch]!;
    } else {
      // Copy fabric from the offset area, feathered over the outer eighth of the box.
      const dx = Math.round(f.from[0] * k), dy = Math.round(f.from[1] * k);
      const fw = Math.max(2, Math.round((x1 - x0) / 8)), fh = Math.max(2, Math.round((y1 - y0) / 8));
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const e = Math.min((x - x0) / fw, (x1 - 1 - x) / fw, (y - y0) / fh, (y1 - 1 - y) / fh, 1);
          const t = e * e * (3 - 2 * e);
          const s = ((y + dy) * W + (x + dx)) * 4, d = (y * W + x) * 4;
          for (let ch = 0; ch < 3; ch++) px[d + ch] = Math.round(px[d + ch]! * (1 - t) + px[s + ch]! * t);
        }
      }
    }
  }
  if (o.ao) {
    const ao = await sharp(o.ao).greyscale().resize(W, H, { fit: 'fill' }).raw().toBuffer();
    for (let i = 0; i < W * H; i++) {
      const m = 1 - 0.85 * (1 - ao[i]! / 255);
      for (let ch = 0; ch < 3; ch++) px[i * 4 + ch] = Math.round(px[i * 4 + ch]! * m);
    }
  }
  let transparent = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i]! < 250) transparent++;
  const alpha = !o.normal && transparent > W * H * 0.002;
  const used = o.uvs ? coverage(o.uvs, W, H, Math.max(2, Math.round(8 * k))) : null;
  if (used) {
    // Unused texture space takes the mean colour of the used space (and no alpha).
    const sum = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < W * H; i++) {
      if (!used[i]) continue;
      for (let ch = 0; ch < 3; ch++) sum[ch]! += px[i * 4 + ch]!;
      n++;
    }
    const mean = sum.map((v) => Math.round(v / Math.max(1, n)));
    for (let i = 0; i < W * H; i++) {
      if (used[i]) continue;
      for (let ch = 0; ch < 3; ch++) px[i * 4 + ch] = mean[ch]!;
      if (alpha) px[i * 4 + 3] = 0;
    }
  }
  if (o.tint) {
    // Shading only: luminance scaled so the garment's median tone lands at 0.9.
    const lum = new Float32Array(W * H);
    const sample: number[] = [];
    for (let i = 0; i < W * H; i++) {
      lum[i] = 0.2126 * px[i * 4]! + 0.7152 * px[i * 4 + 1]! + 0.0722 * px[i * 4 + 2]!;
      if (px[i * 4 + 3]! > 128 && i % 7 === 0 && (!used || used[i])) sample.push(lum[i]!);
    }
    sample.sort((a, b) => a - b);
    const med = Math.max(8, sample[Math.floor(sample.length / 2)] ?? 128);
    for (let i = 0; i < W * H; i++) {
      const g = Math.min(255, Math.round((lum[i]! / med) * 0.9 * 255));
      px[i * 4] = g;
      px[i * 4 + 1] = g;
      px[i * 4 + 2] = g;
    }
  }
  if (alpha) {
    const step = Math.max(1, Math.ceil(Math.max(W, H) / 512));
    const aw = Math.ceil(W / step), ah = Math.ceil(H / step);
    const a = new Uint8Array(aw * ah);
    for (let y = 0; y < ah; y++) for (let x = 0; x < aw; x++) a[y * aw + x] = px[((y * step) * W + x * step) * 4 + 3]!;
    alphaMaps.set(name, { W: aw, H: ah, a });
  }
  let img = sharp(px, { raw: { width: W, height: H, channels: 4 } }).resize(o.size, o.size, { fit: 'fill' });
  if (!alpha) img = img.removeAlpha();
  const file = `tex/${name}.webp`;
  await img.webp({ quality: o.quality ?? (o.normal ? 90 : 84), alphaQuality: 90, effort: 5 }).toFile(join(out, file));
  const result = { file, alpha, bytes: statSync(join(out, file)).size };
  written.set(name, result);
  return result;
}

// --- distance versions -----------------------------------------------------------------------------

/**
 * Levels of detail: each a triangle list over the item's own vertices, so the game swaps only
 * the index. Each is simplified from the full mesh towards a share of its triangles, but stops
 * early rather than move the surface by more than its error (metres), and kit.json records the
 * error reached: the game picks, per mesh, the coarsest level whose error stays under a pixel at
 * the wearer's distance. Texture seams and open edges (hems, cuffs, hair cards) only collapse
 * along themselves, so garments keep their outline.
 *
 * Brows and lashes have no levels (the game hides them with distance) and eyes only two.
 */
const LOD_PLAN = [
  { share: 0.25, error: 0.006 },
  { share: 0.08, error: 0.02 },
  { share: 0.025, error: 0.05 },
];

await MeshoptSimplifier.ready;

function simplifyLods(slot: Slot, pos: Float32Array, index: Uint32Array): { index: Uint32Array; error: number }[] {
  if (slot === 'brows' || slot === 'lashes') return [];
  const plan = slot === 'eyes' ? LOD_PLAN.slice(0, 2) : LOD_PLAN;
  return plan.map((l) => {
    const target = Math.max(3, Math.floor((index.length / 3) * l.share) * 3);
    // Seams kept exactly. Letting collapses cross them (meshopt's Permissive mode) reached
    // every target, but smeared the textures of hair and printed cloth, even far away. A few
    // meshes stop well above their targets instead: the female body, a pleated skirt, a bob.
    const [lod, error] = MeshoptSimplifier.simplify(index, pos, 3, target, l.error, ['ErrorAbsolute']);
    return { index: lod, error };
  });
}

// --- per sex -------------------------------------------------------------------------------------

interface KitItem {
  id: string;
  slot: Slot;
  label: string;
  node: string;
  colour: 'keep' | 'tint';
  palette?: string[];
  weight?: number;
  maxAge?: number;
  map: string | null;
  normalMap: string | null;
  alpha: boolean;
  doubleSided: boolean;
  /** Body triangles this item covers: [first, count] runs, ascending. */
  hides?: [number, number][];
  /** The same for the simpler levels, with the wider tolerance (FAR_COVER_*). */
  hidesFar?: [number, number][];
  /** How far the item reaches below the bare feet (m): shoes lift the wearer by it. */
  sole?: number;
  /** Garments this one is worn over, each with the runs of its triangles hidden under this one. */
  over?: Record<string, [number, number][]>;
  /** The same for the simpler levels. */
  overFar?: Record<string, [number, number][]>;
  vertices: number;
  triangles: number;
  /** Simpler versions for distance: [triangles, error in metres] per level (nodes `<node>#lod1`, ...). */
  lods?: [number, number][];
  author: string | null;
  license: string | null;
  source: string;
}

interface KitSex {
  glb: string;
  bytes: number;
  height: number;
  bodyTriangles: number;
  joints: number[][];
  jointDeltas: Record<string, number[][]>;
  items: KitItem[];
}

const kitSexes: Partial<Record<Sex, KitSex>> = {};
const startedAt = performance.now();

/**
 * Body vertices a garment covers, found from the geometry: the line through the vertex along
 * its normal, from 1.2 cm inside the skin to 4 cm outside, meets the garment's surface where
 * the garment faces the same way and is not cut out. Garment packs often list no body
 * vertices to delete, and skin then shows through the cloth.
 */
const COVER_IN = 0.012, COVER_OUT = 0.04, COVER_CELL = 0.03;
/**
 * The same test for the game's simpler levels, which move surfaces by up to a few centimetres:
 * a simplified garment can dip under a simplified body where the two run close, so far away a
 * body vertex counts as covered when the garment lies anywhere from 3 cm inside it to 15 cm out.
 */
const FAR_COVER_IN = 0.03, FAR_COVER_OUT = 0.15;
function geometricCover(body: Built, cloth: Built, alpha: AlphaMap | null, inside = COVER_IN, outside = COVER_OUT): Uint8Array {
  const P = body.shapes[0]!, N = body.normals[0]!, C = cloth.shapes[0]!;
  const vt = cloth.obj.vt;
  const tri: number[] = [], triT: number[] = [], triN: number[] = [];
  const sign = cloth.flip ? -1 : 1;
  for (const f of cloth.obj.faces) {
    for (let k = 1; k + 1 < f.v.length; k++) {
      const a = f.v[0]!, b = f.v[k]!, c = f.v[k + 1]!;
      tri.push(a, b, c);
      triT.push(f.t[0] ?? -1, f.t[k] ?? -1, f.t[k + 1] ?? -1);
      const e1 = [C[b * 3]! - C[a * 3]!, C[b * 3 + 1]! - C[a * 3 + 1]!, C[b * 3 + 2]! - C[a * 3 + 2]!];
      const e2 = [C[c * 3]! - C[a * 3]!, C[c * 3 + 1]! - C[a * 3 + 1]!, C[c * 3 + 2]! - C[a * 3 + 2]!];
      const n = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
      const l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
      triN.push((sign * n[0]!) / l, (sign * n[1]!) / l, (sign * n[2]!) / l);
    }
  }
  const cell = (v: number) => Math.floor(v / COVER_CELL);
  const key = (x: number, y: number, z: number) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);
  const grid = new Map<number, number[]>();
  const nt = tri.length / 3;
  for (let t = 0; t < nt; t++) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) {
      const v = C[tri[t * 3 + k]! * 3 + a]!;
      lo[a] = Math.min(lo[a]!, v);
      hi[a] = Math.max(hi[a]!, v);
    }
    for (let x = cell(lo[0]!); x <= cell(hi[0]!); x++) for (let y = cell(lo[1]!); y <= cell(hi[1]!); y++) for (let z = cell(lo[2]!); z <= cell(hi[2]!); z++) {
      const kk = key(x, y, z);
      const list = grid.get(kk);
      if (list) list.push(t);
      else grid.set(kk, [t]);
    }
  }
  const nv = P.length / 3;
  const covered = new Uint8Array(nv);
  const stamp = new Int32Array(nt).fill(-1);
  for (let i = 0; i < nv; i++) {
    const nx = N[i * 3]!, ny = N[i * 3 + 1]!, nz = N[i * 3 + 2]!;
    const ax = P[i * 3]! - nx * inside, ay = P[i * 3 + 1]! - ny * inside, az = P[i * 3 + 2]! - nz * inside;
    const dx = nx * (inside + outside), dy = ny * (inside + outside), dz = nz * (inside + outside);
    const lo = [cell(Math.min(ax, ax + dx)), cell(Math.min(ay, ay + dy)), cell(Math.min(az, az + dz))];
    const hi = [cell(Math.max(ax, ax + dx)), cell(Math.max(ay, ay + dy)), cell(Math.max(az, az + dz))];
    search: for (let x = lo[0]!; x <= hi[0]!; x++) for (let y = lo[1]!; y <= hi[1]!; y++) for (let z = lo[2]!; z <= hi[2]!; z++) {
      const list = grid.get(key(x, y, z));
      if (!list) continue;
      for (const t of list) {
        if (stamp[t] === i) continue;
        stamp[t] = i;
        if (nx * triN[t * 3]! + ny * triN[t * 3 + 1]! + nz * triN[t * 3 + 2]! < 0.3) continue;
        const a = tri[t * 3]! * 3, b = tri[t * 3 + 1]! * 3, c = tri[t * 3 + 2]! * 3;
        const e1x = C[b]! - C[a]!, e1y = C[b + 1]! - C[a + 1]!, e1z = C[b + 2]! - C[a + 2]!;
        const e2x = C[c]! - C[a]!, e2y = C[c + 1]! - C[a + 1]!, e2z = C[c + 2]! - C[a + 2]!;
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-14) continue;
        const inv = 1 / det;
        const tx = ax - C[a]!, ty = ay - C[a + 1]!, tz = az - C[a + 2]!;
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const h = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (h < 0 || h > 1) continue;
        if (alpha) {
          const ta = triT[t * 3]!, tb = triT[t * 3 + 1]!, tc = triT[t * 3 + 2]!;
          if (ta >= 0 && tb >= 0 && tc >= 0) {
            const w = 1 - u - v;
            const tu = w * vt[ta * 2]! + u * vt[tb * 2]! + v * vt[tc * 2]!;
            const tv = w * vt[ta * 2 + 1]! + u * vt[tb * 2 + 1]! + v * vt[tc * 2 + 1]!;
            const ix = ((Math.floor(tu * alpha.W) % alpha.W) + alpha.W) % alpha.W;
            const iy = ((Math.floor((1 - tv) * alpha.H) % alpha.H) + alpha.H) % alpha.H;
            if (alpha.a[iy * alpha.W + ix]! < 128) continue;
          }
        }
        covered[i] = 1;
        break search;
      }
    }
  }
  return covered;
}
const COVER_SLOTS = new Set<Slot>(['outfit', 'top', 'bottom', 'dress', 'shoes']);

/** The item's triangles whose polygon has every corner covered, as [first, count] runs. */
function facesToRuns(item: Built, covered: Uint8Array): [number, number][] {
  const runs: [number, number][] = [];
  item.obj.faces.forEach((f, fi) => {
    if (!f.v.every((v) => covered[v])) return;
    const first = item.gpu.faceTri[fi]!;
    const count = f.v.length - 2;
    const last = runs[runs.length - 1];
    if (last && last[0] + last[1] === first) last[1] += count;
    else runs.push([first, count]);
  });
  return runs;
}

/** Texture-space users of the skins (each sex's body) and of the eye colours. */
const skinUvs = new Map<Sex, { uv: Float32Array; index: Uint32Array }>();
let eyeUvs: { uv: Float32Array; index: Uint32Array } | null = null;

for (const sex of SEXES) {
  console.log(`\n== ${sex === 'm' ? 'male' : 'female'} kit`);
  const macro0: Macro = { ...NEUTRAL, sex: sex === 'm' ? 1 : 0 };
  const shapes = [macro0, ...MORPHS.map((m) => ({ ...macro0, ...m.set }))];
  const coords = shapes.map((m) => applyTargets(base.v, targets, macroTargets(m)));

  const defs = items.filter((d) => d.sex.includes(sex));
  const bodyDef = defs.find((d) => d.slot === 'body');
  if (!bodyDef) throw new Error(`no body for ${sex}`);
  const ordered = [bodyDef, ...defs.filter((d) => d !== bodyDef)];

  let ground = 0;
  const built: Built[] = [];
  for (const def of ordered) {
    const bindName = folderFiles(def.src, def.dir, def.slot === 'body' ? '.proxy' : '.mhclo')[0];
    if (!bindName) throw new Error(`${def.id}: no binding file in ${def.dir}`);
    const binding = parseBinding(text(need(def.src, def.dir, bindName.split('/').pop()!)));
    const obj = parseObj(text(need(def.src, def.dir, binding.obj)));
    if (obj.v.length / 3 !== binding.ref.length / 3) {
      throw new Error(`${def.id}: ${obj.v.length / 3} OBJ vertices but ${binding.ref.length / 3} binding rows`);
    }
    const fitted = coords.map((c) => fitBinding(binding, c));
    if (def.slot === 'body') {
      ground = Infinity;
      for (let i = 1; i < fitted[0]!.length; i += 3) ground = Math.min(ground, fitted[0]![i]!);
    }
    const metres = fitted.map((p) => {
      const m = new Float32Array(p.length);
      for (let i = 0; i < p.length; i += 3) {
        m[i] = p[i]! * UNIT;
        m[i + 1] = (p[i + 1]! - ground) * UNIT;
        m[i + 2] = p[i + 2]! * UNIT;
      }
      return m;
    });
    const flip = !facesOutward(metres[0]!, obj) && def.slot !== 'hair';
    const gpu = expand(obj, flip);
    const { joints, weights } = itemWeights(binding);
    const materialFile = binding.material ?? folderFiles(def.src, def.dir, '.mhmat')[0]?.split('/').pop() ?? null;
    const material = materialFile ? parseMhmat(text(need(def.src, def.dir, materialFile))) : new Map<string, string>();
    built.push({
      def, binding, obj, flip, gpu, joints, weights, shapes: metres,
      normals: metres.map((p) => vertexNormals(p, obj, flip)), material,
    });
    console.log(`  ${def.id.padEnd(16)} ${String(gpu.map.length).padStart(6)} verts ${String(gpu.index.length / 3).padStart(6)} tris${flip ? ' (winding flipped)' : ''}`);
  }

  // Skeleton on the neutral body, and how each morph moves the joints.
  const jointsAt = coords.map((c) => {
    const j = jointPositions(c);
    for (let i = 0; i < j.length; i += 3) {
      j[i] *= UNIT;
      j[i + 1] = (j[i + 1]! - ground) * UNIT;
      j[i + 2] *= UNIT;
    }
    return j;
  });
  const j0 = jointsAt[0]!;
  const jointDeltas: Record<string, number[][]> = {};
  MORPHS.forEach((m, k) => {
    const j = jointsAt[k + 1]!;
    jointDeltas[m.name] = BONES.map((_, i) => [0, 1, 2].map((a) => +(j[i * 3 + a]! - j0[i * 3 + a]!).toFixed(4)));
    const worst = Math.max(...BONES.map((_, i) => Math.hypot(j[i * 3]! - j0[i * 3]!, j[i * 3 + 1]! - j0[i * 3 + 1]!, j[i * 3 + 2]! - j0[i * 3 + 2]!)));
    console.log(`  morph ${m.name.padEnd(10)} moves joints up to ${(worst * 100).toFixed(1)} cm`);
  });

  const body = built[0]!;
  skinUvs.set(sex, { uv: body.gpu.uv, index: body.gpu.index });
  const eyeItem = built.find((b) => b.def.slot === 'eyes');
  if (eyeItem) eyeUvs = { uv: eyeItem.gpu.uv, index: eyeItem.gpu.index };
  const bodyTriangles = body.gpu.index.length / 3;
  let height = 0;
  for (let i = 1; i < body.shapes[0]!.length; i += 3) height = Math.max(height, body.shapes[0]![i]!);

  // Body triangles each garment covers: a body vertex is covered when its main binding
  // reference is one the garment deletes, or when the garment's surface lies just over it
  // (geometricCover); a polygon is covered when all its corners are.
  function hides(b: Built, alpha: AlphaMap | null, far = false): [number, number][] {
    const cloth = b.binding;
    const n = body.binding.ref.length / 3;
    const covered = !COVER_SLOTS.has(b.def.slot) ? new Uint8Array(n)
      : far ? geometricCover(body, b, alpha, FAR_COVER_IN, FAR_COVER_OUT) : geometricCover(body, b, alpha);
    for (let i = 0; i < n; i++) {
      let best = 0;
      for (let k = 1; k < 3; k++) if (body.binding.weight[i * 3 + k]! > body.binding.weight[i * 3 + best]!) best = k;
      if (cloth.deleteVerts.has(body.binding.ref[i * 3 + best]!)) covered[i] = 1;
    }
    return facesToRuns(body, covered);
  }

  // --- GLB ---
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene('people');
  const armature = doc.createNode('Armature');
  scene.addChild(armature);
  const jointNodes: Node[] = BONES.map((b) => doc.createNode(`mixamorig:${b}`));
  BONES.forEach((_, i) => {
    const p = PARENTS[i]!;
    const t = [0, 1, 2].map((a) => j0[i * 3 + a]! - (p >= 0 ? j0[p * 3 + a]! : 0)) as [number, number, number];
    jointNodes[i]!.setTranslation(t);
    (p >= 0 ? jointNodes[p]! : armature).addChild(jointNodes[i]!);
  });
  const ibm = new Float32Array(BONES.length * 16);
  BONES.forEach((_, i) => {
    ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -j0[i * 3]!, -j0[i * 3 + 1]!, -j0[i * 3 + 2]!, 1], i * 16);
  });
  const skin = doc.createSkin('people')
    .setInverseBindMatrices(doc.createAccessor('ibm').setType('MAT4').setArray(ibm).setBuffer(buffer))
    .setSkeleton(jointNodes[0]!);
  for (const n of jointNodes) skin.addJoint(n);

  const acc = (type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4', array: Float32Array | Uint8Array | Uint16Array | Uint32Array) =>
    doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const perGpu = (src: Float32Array, b: Built) => {
    const outA = new Float32Array(b.gpu.map.length * 3);
    for (let i = 0; i < b.gpu.map.length; i++) {
      const v = b.gpu.map[i]!;
      outA[i * 3] = src[v * 3]!;
      outA[i * 3 + 1] = src[v * 3 + 1]!;
      outA[i * 3 + 2] = src[v * 3 + 2]!;
    }
    return outA;
  };

  const kitItems: KitItem[] = [];
  const pendingLods: { nodeName: string; vertices: number; lods: { index: Uint32Array }[] }[] = [];
  for (const b of built) {
    const g = b.gpu;
    const nv = g.map.length;
    const jointsGpu = new Uint8Array(nv * 4);
    const weightsGpu = new Float32Array(nv * 4);
    for (let i = 0; i < nv; i++) {
      jointsGpu.set(b.joints.subarray(g.map[i]! * 4, g.map[i]! * 4 + 4), i * 4);
      weightsGpu.set(b.weights.subarray(g.map[i]! * 4, g.map[i]! * 4 + 4), i * 4);
    }
    const pos0 = perGpu(b.shapes[0]!, b);
    const nrm0 = perGpu(b.normals[0]!, b);
    const prim = doc.createPrimitive()
      .setAttribute('POSITION', acc('VEC3', pos0))
      .setAttribute('NORMAL', acc('VEC3', nrm0))
      .setAttribute('TEXCOORD_0', acc('VEC2', g.uv))
      .setAttribute('JOINTS_0', acc('VEC4', jointsGpu))
      .setAttribute('WEIGHTS_0', acc('VEC4', weightsGpu))
      .setIndices(acc('SCALAR', nv < 65536 ? Uint16Array.from(g.index) : g.index));
    MORPHS.forEach((m, k) => {
      const p = perGpu(b.shapes[k + 1]!, b);
      for (let i = 0; i < p.length; i++) p[i] = p[i]! - pos0[i]!;
      // Offsets only: the game recomputes normals for each body it builds.
      prim.addTarget(doc.createPrimitiveTarget(m.name).setAttribute('POSITION', acc('VEC3', p)));
    });
    const nodeName = `${b.def.slot}:${b.def.id}`;
    const mesh = doc.createMesh(nodeName).addPrimitive(prim).setWeights(MORPHS.map(() => 0)).setExtras({ targetNames: MORPHS.map((m) => m.name) });
    scene.addChild(doc.createNode(nodeName).setMesh(mesh).setSkin(skin));
    const lods = simplifyLods(b.def.slot, pos0, g.index);
    if (lods.length) pendingLods.push({ nodeName, vertices: nv, lods });

    // Textures (bodies wear the skins, written below; eyes take their colour per person).
    let map: string | null = null, normalMap: string | null = null, alpha = false;
    if (b.def.slot !== 'body' && b.def.slot !== 'eyes') {
      const diffuse = b.material.get('diffuseTexture');
      if (!diffuse) throw new Error(`${b.def.id}: material has no diffuse texture`);
      const size = b.def.size ?? 1024;
      const aoName = b.material.get('aomapTexture');
      const d = await writeTexture(need(b.def.src, b.def.dir, diffuse), b.def.id, {
        size, ao: aoName ? find(b.def.src, b.def.dir, aoName) : null, tint: b.def.colour === 'tint', fixes: b.def.fixes,
        uvs: [{ uv: b.gpu.uv, index: b.gpu.index }],
      });
      map = d.file;
      alpha = d.alpha;
      const nName = b.material.get('normalmapTexture');
      const nBytes = nName ? find(b.def.src, b.def.dir, nName) : null;
      if (nBytes) normalMap = (await writeTexture(nBytes, `${b.def.id}_n`, { size: Math.min(size, 1024), normal: true, uvs: [{ uv: b.gpu.uv, index: b.gpu.index }] })).file;
    }
    let sole: number | undefined;
    if (b.def.slot === 'shoes') {
      let minY = Infinity;
      for (let i = 1; i < b.shapes[0]!.length; i += 3) minY = Math.min(minY, b.shapes[0]![i]!);
      sole = +Math.max(0, -minY).toFixed(4);
    }
    // The packs are released as CC0, but some files still carry an older licence line: those stay out.
    if (b.binding.license && !/cc0/i.test(b.binding.license)) {
      throw new Error(`${b.def.id} (${b.def.src}:${b.def.dir}) says "license ${b.binding.license}": only CC0 items may ship`);
    }
    const hiding = b.def.slot !== 'body' && (b.binding.deleteVerts.size > 0 || COVER_SLOTS.has(b.def.slot));
    const itemAlpha = alpha ? alphaMaps.get(b.def.id) ?? null : null;
    const runs = hiding ? hides(b, itemAlpha) : [];
    const farRuns = hiding && COVER_SLOTS.has(b.def.slot) ? hides(b, itemAlpha, true) : [];
    const covers = runs.length ? runs : undefined;
    kitItems.push({
      id: b.def.id, slot: b.def.slot, label: b.def.label, node: nodeName, colour: b.def.colour,
      ...(b.def.palette ? { palette: b.def.palette } : {}),
      ...(b.def.weight !== undefined ? { weight: b.def.weight } : {}),
      ...(b.def.maxAge !== undefined ? { maxAge: b.def.maxAge } : {}),
      map, normalMap, alpha,
      doubleSided: b.material.get('backfaceCull')?.toLowerCase() === 'false' || b.def.slot === 'hair',
      ...(covers ? { hides: covers } : {}),
      ...(farRuns.length ? { hidesFar: farRuns } : {}),
      ...(sole !== undefined ? { sole } : {}),
      vertices: nv, triangles: g.index.length / 3,
      ...(lods.length ? { lods: lods.map((l) => [l.index.length / 3, +l.error.toFixed(4)] as [number, number]) } : {}),
      author: b.binding.author, license: b.binding.license ?? 'CC0 (MakeHuman asset pack)', source: `${b.def.src}:${b.def.dir}`,
    });
  }

  // Garments worn together: an untucked top is worn over the bottom and a tucked one inside it.
  // Where the inner garment's surface runs close under the outer one the two cross back and
  // forth and the inner shows through in patches, so those inner triangles are hidden.
  const entries = new Map(kitItems.map((k) => [k.id, k]));
  const tops = built.filter((b) => b.def.slot === 'top');
  const bottoms = built.filter((b) => b.def.slot === 'bottom');
  let layered = 0;
  for (const t of tops) {
    for (const bt of bottoms) {
      const [outer, inner] = t.def.tucked ? [bt, t] : [t, bt];
      const e = entries.get(outer.def.id)!;
      const outerAlpha = e.alpha ? alphaMaps.get(outer.def.id) ?? null : null;
      const runs = facesToRuns(inner, geometricCover(inner, outer, outerAlpha));
      const farRuns = facesToRuns(inner, geometricCover(inner, outer, outerAlpha, FAR_COVER_IN, FAR_COVER_OUT));
      if (farRuns.length) (e.overFar ??= {})[inner.def.id] = farRuns;
      if (!runs.length) continue;
      (e.over ??= {})[inner.def.id] = runs;
      layered += runs.reduce((n, r) => n + r[1], 0);
    }
  }
  if (tops.length && bottoms.length) console.log(`  layers: ${tops.length} tops x ${bottoms.length} bottoms, ${layered} triangles hidden in all`);

  // Meshopt compression of quantised attributes. Positions and morph offsets share one
  // quantisation grid over the whole scene; for skinned meshes its dequantisation is folded into
  // the inverse bind matrices, which the game undoes with the joint positions in kit.json
  // (kit.ts) because it builds bodies on the CPU and places the skeleton itself.
  // No reorder(): the garments' `hides` runs are body triangle numbers, which must survive.
  await MeshoptEncoder.ready;
  await doc.transform(
    dedup(), prune(),
    quantize({ quantizationVolume: 'scene', quantizePosition: 16, quantizeNormal: 10, quantizeTexcoord: 12, quantizeWeight: 8 }),
  );
  // Distance versions go in after quantize, which would otherwise compact a primitive that uses
  // few of its vertices and renumber them. Each shares the item's quantised attributes and skin.
  const nodes = new Map(doc.getRoot().listNodes().map((n) => [n.getName(), n]));
  let lodTriangles = 0;
  for (const p of pendingLods) {
    // Quantize moves the grid into the inverse bind matrices of a new skin: use the node's own.
    const node = nodes.get(p.nodeName);
    const prim = node?.getMesh()?.listPrimitives()[0];
    const itemSkin = node?.getSkin();
    if (!prim || !itemSkin) throw new Error(`${p.nodeName}: no primitive or skin after quantize`);
    p.lods.forEach((l, k) => {
      const lp = doc.createPrimitive();
      for (const semantic of prim.listSemantics()) lp.setAttribute(semantic, prim.getAttribute(semantic));
      lp.setIndices(acc('SCALAR', p.vertices < 65536 ? Uint16Array.from(l.index) : l.index));
      const name = `${p.nodeName}#lod${k + 1}`;
      scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(lp)).setSkin(itemSkin));
      lodTriangles += l.index.length / 3;
    });
  }
  console.log(`  distance versions: ${pendingLods.length} items, ${lodTriangles} triangles in all`);
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const glb = `people-${sex}.glb`;
  rmSync(join(out, glb), { force: true });
  await io.write(join(out, glb), doc);
  const bytes = statSync(join(out, glb)).size;
  console.log(`  wrote ${glb}: ${(bytes / 1048576).toFixed(2)} MiB, ${kitItems.length} meshes, body ${bodyTriangles} triangles, height ${height.toFixed(3)} m`);

  kitSexes[sex] = {
    glb, bytes, height: +height.toFixed(4), bodyTriangles,
    joints: BONES.map((_, i) => [0, 1, 2].map((a) => +j0[i * 3 + a]!.toFixed(4))),
    jointDeltas, items: kitItems,
  };
}

// --- skins and eyes ---------------------------------------------------------------------------------

console.log('\n== skins and eyes');
const skins: { id: string; sex: Sex; age: string; tone: string; map: string }[] = [];
for (const [dir, sex, age, tone] of SKINS) {
  if (!SEXES.includes(sex)) continue;
  const mat = parseMhmat(text(need('system', dir, `${dir.split('/').pop()}.mhmat`)));
  const id = `${age}-${tone}-${sex}`;
  const uvs = skinUvs.get(sex);
  const t = await writeTexture(need('system', dir, mat.get('diffuseTexture')!), `skin-${id}`, { size: 1024, quality: 86, ...(uvs ? { uvs: [uvs] } : {}) });
  skins.push({ id, sex, age, tone, map: t.file });
}
const eyes: { id: string; map: string }[] = [];
for (const colour of EYE_COLOURS) {
  const mat = parseMhmat(text(need('system', 'eyes/materials', `${colour}.mhmat`)));
  const t = await writeTexture(need('system', 'eyes/materials', mat.get('diffuseTexture')!), `eye-${colour}`, { size: 256, ...(eyeUvs ? { uvs: [eyeUvs] } : {}) });
  eyes.push({ id: colour, map: t.file });
}

const kit = {
  version: 1,
  note: 'Built by tools/humans/build-kit.ts from CC0 MakeHuman / MPFB assets; see docs/ASSETS.md.',
  bones: BONES,
  morphs: MORPHS.map((m) => m.name),
  morphAges: { old: 75 },
  sexes: kitSexes,
  skins,
  eyes,
};
writeFileSync(join(out, 'kit.json'), `${JSON.stringify(kit, null, 1)}\n`);
let texBytes = 0;
for (const t of written.values()) texBytes += t.bytes;
console.log(`\nkit.json written; ${written.size} textures, ${(texBytes / 1048576).toFixed(2)} MiB; ${((performance.now() - startedAt) / 1000).toFixed(1)} s`);
