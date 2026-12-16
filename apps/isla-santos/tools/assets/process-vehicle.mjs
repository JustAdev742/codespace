#!/usr/bin/env node
/**
 * Vehicle asset pipeline: turns a wheel-less Meshy car body (GLB) into the web-ready file the
 * game loads from public/models/vehicles/, and measures it so the physics and the procedural
 * wheels can be placed on it.
 *
 *   node tools/assets/process-vehicle.mjs <in.glb> <out.glb> --length 4.05 [--wheel 0.31]
 *       [--tyre 0.2] [--front +z|-z] [--texture 2048] [--detail 1024] [--quality 86]
 *       [--lod 0.22] [--axles zFront,zRear] [--head x,y,z] [--lightbar] [--report out.json]
 *
 * - bakes node transforms, turns the car to face -z (the game's heading-0 forward), scales it
 *   uniformly to --length metres and centres it on x and z
 * - finds the wheel arches in the side silhouette of each side's outer skin and fits a circle to
 *   each arch edge; the wheels sit at the arch centres, one size for both axles (--wheel, or
 *   89 % of the smaller arch), and the ground plane (y = 0) goes under them
 * - Meshy fills some wheel wells although its picture had none: blocks hanging below the sills,
 *   or discs flush with the body side, sometimes on one side only. Those are found from the
 *   whole model's silhouette and cut away, with anything else inside an arch that is not part of
 *   the outer skin; the game puts a dark liner behind its wheels. --axles zFront,zRear (metres,
 *   front at -z) narrows the search when bumpers, mud flaps or push bars get in the way
 * - adds a simplified LOD1 mesh (meshopt simplifier) for distant traffic
 * - base colour → WebP at --texture, normal and metal/roughness → WebP at --detail
 * - EXT_meshopt_compression with quantised attributes (decoded by three's MeshoptDecoder)
 *
 * Prints a JSON report (dimensions, axle positions, wheel radius, track, ground clearance)
 * that src/shared/content/vehicles.ts copies. Meshy places the car's front at +z; pass
 * --front -z for a model that faces the other way and check the result in /lab/vehicle.html.
 *
 * The source files are not committed (each is ~6 MB and re-downloadable by the account owner
 * from the Meshy task ids recorded in docs/ASSETS.md).
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { compactPrimitive, dedup, meshopt, prune, simplifyPrimitive, textureCompress, transformMesh, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { statSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const FLAGS = new Set(['--lightbar']);
const positional = args.filter((a, i) => !a.startsWith('--') && !((args[i - 1] ?? '').startsWith('--') && !FLAGS.has(args[i - 1])));
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const [input, output] = positional;
const length = Number(opt('length', NaN));
if (!input || !output || !(length > 1)) {
  console.error('usage: process-vehicle.mjs <in.glb> <out.glb> --length <m> [--wheel r] [--tyre w] [--front +z|-z] [--texture 2048] [--detail 1024] [--quality 86] [--lod 0.22] [--axles zf,zr] [--head x,y,z] [--lightbar] [--report file]');
  process.exit(2);
}
const front = opt('front', '+z');
const wheelArg = Number(opt('wheel', NaN));
const tyreWidth = Number(opt('tyre', 0.21));
const texSize = Number(opt('texture', 2048));
const detailSize = Number(opt('detail', 1024));
const quality = Number(opt('quality', 86));
const lodRatio = Number(opt('lod', 0.22));
const reportPath = opt('report', null);
const axlesArg = opt('axles', null);
const lightBar = args.includes('--lightbar');
// Headlamp centre (right side; mirrored) when the lenses do not stand out from the paint.
const headAt = opt('head', null)?.split(',').map(Number) ?? null;

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(input);
const root = doc.getRoot();
const scene = root.getDefaultScene() ?? root.listScenes()[0];

// --- 1. bake transforms -------------------------------------------------------------------
const meshNodes = root.listNodes().filter((n) => n.getMesh());
if (!meshNodes.length) throw new Error('no mesh');
for (const node of meshNodes) {
  transformMesh(node.getMesh(), node.getWorldMatrix());
}
for (const node of root.listNodes()) {
  node.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]);
}
const prims = meshNodes.flatMap((n) => n.getMesh().listPrimitives());

const bounds = () => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const v = [0, 0, 0];
  for (const p of prims) {
    const pos = p.getAttribute('POSITION');
    for (let i = 0; i < pos.getCount(); i++) {
      pos.getElement(i, v);
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
    }
  }
  return { lo, hi };
};
// Applies a 4x4 column-major matrix to every primitive (positions and normals).
const apply = (m) => { for (const node of meshNodes) transformMesh(node.getMesh(), m); };

// --- 2. orient: length along z, front at -z -------------------------------------------------
let b = bounds();
if (b.hi[0] - b.lo[0] > b.hi[2] - b.lo[2]) {
  // Longest along x: turn 90 degrees about y (x -> z).
  apply([0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1]);
  console.warn('note: model was longest along x; turned 90 degrees, check its front');
  b = bounds();
}
if (front === '+z') apply([-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]);
b = bounds();

// --- 3. scale to length, centre x/z, body bottom at y = 0 (for now) --------------------------
const s = length / (b.hi[2] - b.lo[2]);
const cx = (b.hi[0] + b.lo[0]) / 2, cz = (b.hi[2] + b.lo[2]) / 2;
apply([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, -cx * s, -b.lo[1] * s, -cz * s, 1]);
b = bounds();
const height = b.hi[1];

// --- 4. side silhouettes: lowest point per 1 cm slice along z ------------------------------
// Two of them: the whole model, and its outer skin only (surfaces within SKIN of the widest
// point of the lower body at that slice). Meshy sometimes fills the wheel wells with solid
// blocks although the picture had none; those sit 20 cm or more inside the body side, so the
// skin silhouette still shows the open arch while the whole one shows the block below the sills.
const BIN = 0.01;
const MAX_SPAN = 0.25;
const SKIN = 0.13;
const bins = Math.ceil((b.hi[2] - b.lo[2]) / BIN) + 1;
const z0 = b.lo[2];
const kOf = (z) => Math.max(0, Math.min(bins - 1, Math.floor((z - z0) / BIN)));
const zAt = (k) => z0 + (k + 0.5) * BIN;
const forEachTriangle = (fn) => {
  const a = [0, 0, 0], c = [0, 0, 0], d = [0, 0, 0];
  for (const p of prims) {
    const pos = p.getAttribute('POSITION');
    const idx = p.getIndices();
    const tris = idx ? idx.getCount() / 3 : pos.getCount() / 3;
    for (let t = 0; t < tris; t++) {
      pos.getElement(idx ? idx.getScalar(t * 3) : t * 3, a);
      pos.getElement(idx ? idx.getScalar(t * 3 + 1) : t * 3 + 1, c);
      pos.getElement(idx ? idx.getScalar(t * 3 + 2) : t * 3 + 2, d);
      fn(a, c, d);
    }
  }
};
// Each side is measured on its own: Meshy does not always model the two alike.
const sideOf = (a, c, d) => (a[0] + c[0] + d[0] < 0 ? 0 : 1);
// Widest point of the lower body (below 45 % of the height, under the mirrors) per side and
// slice, spread over +-0.45 m so that an arch's middle gets the flare around it.
const outerAt = [new Float64Array(bins), new Float64Array(bins)];
{
  const lim = height * 0.45;
  const raw = [new Float64Array(bins), new Float64Array(bins)];
  forEachTriangle((a, c, d) => {
    const vs = [a, c, d];
    // the triangle clipped to y < lim: its widest point is a vertex below or an edge crossing
    let w = -1;
    for (let e = 0; e < 3; e++) {
      const p0 = vs[e], p1 = vs[(e + 1) % 3];
      if (p0[1] < lim) w = Math.max(w, Math.abs(p0[0]));
      if ((p0[1] - lim) * (p1[1] - lim) < 0) w = Math.max(w, Math.abs(p0[0] + ((lim - p0[1]) / (p1[1] - p0[1])) * (p1[0] - p0[0])));
    }
    if (w < 0) return;
    const r = raw[sideOf(a, c, d)];
    for (let k = kOf(Math.min(a[2], c[2], d[2])); k <= kOf(Math.max(a[2], c[2], d[2])); k++) r[k] = Math.max(r[k], w);
  });
  const reach = Math.round(0.45 / BIN);
  for (const side of [0, 1]) {
    for (let k = 0; k < bins; k++) for (let j = Math.max(0, k - reach); j <= Math.min(bins - 1, k + reach); j++) outerAt[side][k] = Math.max(outerAt[side][k], raw[side][j]);
  }
}
const isSkin = (a, c, d) => {
  const k = kOf((a[2] + c[2] + d[2]) / 3);
  return Math.min(Math.abs(a[0]), Math.abs(c[0]), Math.abs(d[0])) > outerAt[sideOf(a, c, d)][k] - SKIN;
};
// Meshy closes the underside with a few long floor triangles, and walls the inside of some wheel
// wells with long slivers; both run across the arches and would hide them, so a long triangle
// counts only if it is an upright part of the outer skin (a van's flat side is a few long ones).
const isLong = (a, c, d) => {
  if (Math.max(a[2], c[2], d[2]) - Math.min(a[2], c[2], d[2]) <= MAX_SPAN) return false;
  const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  return Math.abs(ny) > 0.5 * Math.hypot(nx, ny, nz) || !isSkin(a, c, d);
};
function silhouette(keep) {
  const bottom = new Float64Array(bins).fill(Infinity);
  forEachTriangle((a, c, d) => {
    const vs = [a, c, d];
    const zmin = Math.min(a[2], c[2], d[2]), zmax = Math.max(a[2], c[2], d[2]);
    if (isLong(a, c, d) || !keep(a, c, d)) return;
    const bLo = Math.max(0, Math.floor((zmin - z0) / BIN)), bHi = Math.min(bins - 1, Math.floor((zmax - z0) / BIN));
    for (let k = bLo; k <= bHi; k++) {
      const s0 = z0 + k * BIN, s1 = s0 + BIN;
      let m = Infinity;
      // A linear function over the triangle clipped to the slab is lowest at a vertex inside
      // the slab or where an edge crosses one of the slab's two planes.
      for (let e = 0; e < 3; e++) {
        const p0 = vs[e], p1 = vs[(e + 1) % 3];
        if (p0[2] >= s0 && p0[2] <= s1) m = Math.min(m, p0[1]);
        for (const zp of [s0, s1]) {
          if ((p0[2] - zp) * (p1[2] - zp) < 0) {
            const u = (zp - p0[2]) / (p1[2] - p0[2]);
            m = Math.min(m, p0[1] + u * (p1[1] - p0[1]));
          }
        }
      }
      if (m < bottom[k]) bottom[k] = m;
    }
  });
  // Sill height: low quantile over the middle of the car (between the arches). Slices crossed
  // only by long floor triangles stay at Infinity and are skipped.
  const mid = [];
  for (let k = Math.floor(bins * 0.38); k < Math.ceil(bins * 0.62); k++) if (Number.isFinite(bottom[k])) mid.push(bottom[k]);
  mid.sort((p, q) => p - q);
  return { bottom, sill: mid[Math.floor(mid.length * 0.2)] ?? 0 };
}
const sides = [0, 1].map((side) => ({
  side,
  whole: silhouette((a, c, d) => sideOf(a, c, d) === side),
  skin: silhouette((a, c, d) => sideOf(a, c, d) === side && isSkin(a, c, d)),
}));
const sill = Math.min(sides[0].whole.sill, sides[1].whole.sill);
if (process.env.PROFILE_DUMP) {
  const { writeFileSync } = await import('node:fs');
  const arr = (x) => [...x].map((y) => (Number.isFinite(y) ? +y.toFixed(3) : null));
  writeFileSync(process.env.PROFILE_DUMP, JSON.stringify({ z0, BIN, sides: sides.map((q) => ({ whole: arr(q.whole.bottom), skin: arr(q.skin.bottom), sill: q.whole.sill, skinSill: q.skin.sill, outer: arr(outerAt[q.side]) })) }));
}

// --- 5. wheels -------------------------------------------------------------------------------
// The arch is a circle fitted to the skin's lower edge where it rises over a wheel. A block (a
// solid wheel-shaped lump hanging below the sills) is found by a circle fitted to its lower
// outline; it is cut away, and stands in for the arch only where no arch shows.
function circleFit(pts) {
  // Kasa algebraic fit: z^2 + y^2 + D z + E y + F = 0.
  let szz = 0, szy = 0, sz = 0, syy = 0, sy = 0, n = 0, bz = 0, by = 0, b1 = 0;
  for (const [z, y] of pts) {
    const r = -(z * z + y * y);
    szz += z * z; szy += z * y; sz += z; syy += y * y; sy += y; n++;
    bz += z * r; by += y * r; b1 += r;
  }
  const [D, E, F] = solve3([[szz, szy, sz], [szy, syy, sy], [sz, sy, n]], [bz, by, b1]);
  const z = -D / 2, y = -E / 2, r = Math.sqrt(Math.max(0, z * z + y * y - F));
  let rms = 0;
  for (const [pz, py] of pts) rms += (Math.hypot(pz - z, py - y) - r) ** 2;
  return { z, y, r, rms: Math.sqrt(rms / pts.length) };
}
function solve3(M, v) {
  const A = M.map((row, i) => [...row, v[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 4; k++) A[r][k] -= f * A[c][k];
    }
  }
  return [A[0][3] / A[0][0], A[1][3] / A[1][1], A[2][3] / A[2][2]];
}
/** Longest run of slices in [fromK, toK] passing test (a run touching the window's ends is
 * dropped when bounded is set: that is a bumper curving up, not an arch). */
function longestRun(bottom, fromK, toK, test, bounded) {
  let best = null, start = -1;
  for (let k = fromK; k <= toK + 1; k++) {
    const ok = k <= toK && Number.isFinite(bottom[k]) && test(bottom[k]);
    if (ok && start < 0) start = k;
    if (!ok && start >= 0) {
      if (!(bounded && (start === fromK || k > toK)) && (!best || k - start > best.to - best.from + 1)) best = { from: start, to: k - 1 };
      start = -1;
    }
  }
  return best;
}
/** Circle fit that drops outliers (mud flaps, push bars, spoilers) and refits. */
function trimmedFit(pts) {
  let cur = pts;
  let c = circleFit(cur);
  for (let i = 0; i < 4; i++) {
    const tol = Math.max(0.01, 2.5 * c.rms);
    const keep = cur.filter(([z, y]) => Math.abs(Math.hypot(z - c.z, y - c.y) - c.r) < tol);
    if (keep.length === cur.length || keep.length < 8) break;
    cur = keep;
    c = circleFit(cur);
  }
  return { ...c, used: cur.length, of: pts.length };
}
function fitArch({ bottom, sill: base }, fromK, toK) {
  const run = longestRun(bottom, fromK, toK, (y) => y > base + 0.1, true);
  if (!run || (run.to - run.from + 1) * BIN < 0.25) return null;
  let { from, to } = run;
  while (from > fromK && Number.isFinite(bottom[from - 1]) && bottom[from - 1] > base + 0.03) from--;
  while (to < toK && Number.isFinite(bottom[to + 1]) && bottom[to + 1] > base + 0.03) to++;
  const pts = [];
  for (let k = from; k <= to; k++) if (Number.isFinite(bottom[k])) pts.push([zAt(k), bottom[k]]);
  const c = trimmedFit(pts);
  let apex = 0;
  for (const [, y] of pts) apex = Math.max(apex, y);
  const ok = c.r > 0.25 && c.r < 0.62 && c.rms < 0.015 && c.used >= 0.6 * c.of;
  return { ...c, apex, ok };
}
function fitBlock({ bottom, sill: base }, fromK, toK) {
  const dip = longestRun(bottom, fromK, toK, (y) => y < base - 0.035, false);
  if (!dip || dip.to - dip.from < 10) return null;
  const pts = [];
  for (let k = dip.from; k <= dip.to; k++) pts.push([zAt(k), bottom[k]]);
  const c = trimmedFit(pts);
  const ok = c.r > 0.22 && c.r < 0.55 && c.rms < 0.01 && c.used >= 0.5 * c.of;
  return { ...c, ok };
}
const f3 = (x) => (x == null ? '-' : x.toFixed(3));
const mean = (xs) => xs.reduce((p, q) => p + q, 0) / xs.length;
function findWheel(fromK, toK, name) {
  const found = sides.map(({ side, whole, skin }) => {
    // The skin shows arches whose wells Meshy filled; the whole model shows arches whose lower
    // edge the skin misses (a diffuser or an inset bumper running into the arch).
    let arch = fitArch(skin, fromK, toK);
    if (!arch?.ok) {
      const other = fitArch(whole, fromK, toK);
      if (other?.ok || !arch) arch = other;
    }
    const block = fitBlock(whole, fromK, toK);
    const say = (what, c) => c && `${what} z ${f3(c.z)} y ${f3(c.y)} r ${f3(c.r)} rms ${f3(c.rms)} ${c.used}/${c.of}${c.ok ? '' : ' (rejected)'}`;
    console.warn(`${name} ${side ? 'right' : 'left'}: ${[say('arch', arch), say('block', block)].filter(Boolean).join('; ') || 'nothing found'}`);
    return { side, arch: arch?.ok ? arch : null, block: block?.ok ? block : null };
  });
  // The opening: both sides' arches averaged when they agree, else the cleaner fit.
  let arches = found.map((f) => f.arch).filter(Boolean);
  if (arches.length === 2 && (Math.abs(arches[0].z - arches[1].z) > 0.05 || Math.abs(arches[0].y - arches[1].y) > 0.05 || Math.abs(arches[0].r - arches[1].r) > 0.05)) {
    console.warn(`${name}: the two sides' arches disagree; keeping the cleaner fit`);
    arches = [arches[0].rms <= arches[1].rms ? arches[0] : arches[1]];
  }
  const blocks = found.map((f) => f.block).filter(Boolean);
  if (arches.length) {
    const arch = { z: mean(arches.map((q) => q.z)), y: mean(arches.map((q) => q.y)), r: mean(arches.map((q) => q.r)), rms: Math.max(...arches.map((q) => q.rms)), used: Math.min(...arches.map((q) => q.used)), apex: Math.max(...arches.map((q) => q.apex)) };
    // A block in the arch is cut away even when it sits off-centre; one elsewhere (a bumper lip,
    // a step) is not a wheel and stays.
    const cutBlocks = found.filter((f) => f.block && Math.hypot(f.block.z - arch.z, f.block.y - arch.y) < 0.55 * arch.r)
      .map((f) => ({ side: f.side, z: f.block.z, y: f.block.y, r: f.block.r }));
    return { kind: cutBlocks.length ? 'arch+block' : 'arch', z: arch.z, y: arch.y, radius: arch.r * 0.89, archZ: arch.z, archY: arch.y, archRadius: arch.r, apex: arch.apex, rms: arch.rms, points: arch.used, cutBlocks };
  }
  if (blocks.length) {
    console.warn(`${name}: no arch found; the opening is taken as the block plus 12 %`);
    const cutBlocks = found.filter((f) => f.block).map((f) => ({ side: f.side, z: f.block.z, y: f.block.y, r: f.block.r }));
    const z = mean(blocks.map((q) => q.z)), y = mean(blocks.map((q) => q.y)), r = mean(blocks.map((q) => q.r));
    return { kind: 'block', z, y, radius: r, archZ: z, archY: y, archRadius: r / 0.88, apex: null, rms: Math.max(...blocks.map((q) => q.rms)), points: Math.min(...blocks.map((q) => q.used)), cutBlocks };
  }
  throw new Error(`${name}: no wheel arch or wheel block found between z ${zAt(fromK).toFixed(2)} and ${zAt(toK).toFixed(2)}; pass --axles`);
}
// Search windows: each half of the car, or +-0.55 m around the axles given with --axles.
const half = Math.floor(bins / 2);
const hint = axlesArg ? axlesArg.split(',').map(Number) : null;
const frontArch = hint ? findWheel(kOf(hint[0] - 0.55), kOf(hint[0] + 0.55), 'front') : findWheel(Math.floor(bins * 0.04), half, 'front');
const rearArch = hint ? findWheel(kOf(hint[1] - 0.55), kOf(hint[1] + 0.55), 'rear') : findWheel(half, Math.ceil(bins * 0.96) - 1, 'rear');
// One wheel size for both axles (as on the pictures Meshy worked from): 89 % of the smaller arch,
// which leaves the usual few centimetres between tyre and arch lip; --wheel sets it outright.
{
  const r = Number.isFinite(wheelArg) ? wheelArg : 0.89 * Math.min(frontArch.archRadius, rearArch.archRadius);
  frontArch.radius = r;
  rearArch.radius = r;
}
const wheelFront = frontArch.radius;
const wheelRear = rearArch.radius;
// Ground plane under the wheels at rest (average of the two axles).
const ground = ((frontArch.y - wheelFront) + (rearArch.y - wheelRear)) / 2;

// Open the wheel wells: every triangle wholly inside the arch (less its lip), lying from the body
// side inwards by a tyre width and a margin, and not part of the outer skin. That takes out the
// blocks; the skin around the arch stays, and the game puts a dark liner behind its wheels.
let cut = 0;
for (const a of [frontArch, rearArch]) {
  const rr = (a.archRadius - 0.015) ** 2;
  const inside = (v) => (v[2] - a.archZ) ** 2 + (v[1] - a.archY) ** 2 < rr;
  // A block can be flush with the body side: inside a block everything goes.
  const inBlock = (v, side) => a.cutBlocks.some((q) => q.side === side && (v[2] - q.z) ** 2 + (v[1] - q.y) ** 2 < (q.r + 0.012) ** 2);
  const outerSide = [outerAt[0][kOf(a.archZ)], outerAt[1][kOf(a.archZ)]];
  const outer = Math.max(...outerSide);
  let n = 0;
  for (const p of prims) {
    const pos = p.getAttribute('POSITION');
    const idx = p.getIndices();
    const keep = [];
    const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0];
    for (let t = 0; t < idx.getCount(); t += 3) {
      const i0 = idx.getScalar(t), i1 = idx.getScalar(t + 1), i2 = idx.getScalar(t + 2);
      pos.getElement(i0, A); pos.getElement(i1, B); pos.getElement(i2, C);
      const side = sideOf(A, B, C);
      const inner = outerSide[side] - (tyreWidth + 0.15);
      const band = [A, B, C].every((q) => Math.abs(q[0]) > inner);
      const gone = band && ([A, B, C].every((q) => inBlock(q, side)) || ([A, B, C].every(inside) && !isSkin(A, B, C)));
      if (gone) n++;
      else keep.push(i0, i1, i2);
    }
    idx.setArray(new Uint32Array(keep));
  }
  a.cut = n;
  a.cutOuter = outer;
  cut += n;
}
if (cut) {
  for (const p of prims) compactPrimitive(p);
  console.warn(`note: opened the wheel wells, cutting ${frontArch.cut} + ${rearArch.cut} triangles`);
}

// --- 6. ground to y = 0 ---------------------------------------------------------------------
apply([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -ground, 0, 1]);
b = bounds();

// Body half-width at each axle (outer flare around the wheel) and below the mirrors.
function halfWidthNear(zc, yc, r) {
  let w = 0;
  const v = [0, 0, 0];
  for (const p of prims) {
    const pos = p.getAttribute('POSITION');
    for (let i = 0; i < pos.getCount(); i++) {
      pos.getElement(i, v);
      if (Math.abs(v[2] - zc) < r * 0.9 && v[1] > yc - ground - 0.05 && v[1] < yc - ground + r * 1.1) w = Math.max(w, Math.abs(v[0]));
    }
  }
  return w;
}
// Body half-width without the mirrors: the widest point of each 1 cm slice up to 65 % of the
// height (shoulders and flares included), then a high percentile over the length, which the
// mirrors (a few slices) do not reach.
let bodyHalf = 0;
{
  const wz = new Float64Array(bins);
  const lim = (height - ground) * 0.65;
  const v = [0, 0, 0];
  for (const p of prims) {
    const pos = p.getAttribute('POSITION');
    for (let i = 0; i < pos.getCount(); i++) {
      pos.getElement(i, v);
      if (v[1] < lim) { const k = kOf(v[2]); wz[k] = Math.max(wz[k], Math.abs(v[0])); }
    }
  }
  const ws = [...wz].filter((x) => x > 0).sort((p, q) => p - q);
  bodyHalf = ws[Math.floor(ws.length * 0.92)] ?? 0;
}
const flareF = halfWidthNear(frontArch.archZ, frontArch.archY, frontArch.archRadius);
const flareR = halfWidthNear(rearArch.archZ, rearArch.archY, rearArch.archRadius);

// Collision hull: the belt line (where the sides turn in towards the windows), and the cabin box
// above it. Width per 2 cm of height over the middle 40 % of the length, mirrors left out (they
// stand outside the lower body's width); the belt is the lowest height, above half the roof, at
// which the body has narrowed by 9 cm, kept within 55-72 % of the roof; the roof is the roof
// panel's height (a light bar or a fin above it is ignored); the cabin spans the length over
// which the top of the car stands above 60 % of the way from belt to roof.
const hull = (() => {
  const Y = 0.02;
  const rows = Math.ceil(b.hi[1] / Y) + 1;
  const w = new Float64Array(rows);
  const top = new Float64Array(bins).fill(-Infinity);
  const zMid0 = b.lo[2] + 0.3 * (b.hi[2] - b.lo[2]), zMid1 = b.lo[2] + 0.7 * (b.hi[2] - b.lo[2]);
  forEachTriangle((a, c, d) => {
    const vs = [a, c, d];
    for (const q of vs) { const k = kOf(q[2]); top[k] = Math.max(top[k], q[1]); }
    const zc = (a[2] + c[2] + d[2]) / 3;
    if (zc < zMid0 || zc > zMid1) return;
    // Widest point of the triangle within each 2 cm slab of height: a vertex inside the slab or
    // an edge crossing one of its planes (big flat panels have few vertices).
    const y0 = Math.min(a[1], c[1], d[1]), y1 = Math.max(a[1], c[1], d[1]);
    for (let r = Math.max(0, Math.floor(y0 / Y)); r <= Math.min(rows - 1, Math.floor(y1 / Y)); r++) {
      const s0 = r * Y, s1 = s0 + Y;
      let m = -1;
      for (let e = 0; e < 3; e++) {
        const p0 = vs[e], p1 = vs[(e + 1) % 3];
        if (p0[1] >= s0 && p0[1] <= s1) m = Math.max(m, Math.abs(p0[0]));
        for (const yp of [s0, s1]) {
          if ((p0[1] - yp) * (p1[1] - yp) < 0) m = Math.max(m, Math.abs(p0[0] + ((yp - p0[1]) / (p1[1] - p0[1])) * (p1[0] - p0[0])));
        }
      }
      if (m >= 0 && m <= bodyHalf + 0.01) w[r] = Math.max(w[r], m);
    }
  });
  const tops = [...top].filter((y) => y > 0.75 * b.hi[1]).sort((p, q) => p - q);
  const roof = tops[Math.floor(tops.length * 0.85)] ?? b.hi[1];
  let wBody = 0;
  for (let r = 0; r < rows && r * Y < roof * 0.5; r++) wBody = Math.max(wBody, w[r]);
  let belt = roof * 0.72;
  for (let r = Math.ceil((roof * 0.5) / Y); r < rows; r++) if (w[r] > 0 && w[r] < wBody - 0.09) { belt = r * Y; break; }
  belt = Math.min(roof * 0.72, Math.max(roof * 0.55, belt));
  const cut = belt + 0.6 * (roof - belt);
  let k0 = -1, k1 = -1;
  for (let k = 0; k < bins; k++) if (top[k] > cut) { if (k0 < 0) k0 = k; k1 = k; }
  const cabinWidth = 2 * w[Math.min(rows - 1, Math.round((belt + 0.5 * (roof - belt)) / Y))];
  return { belt, roof, cabinLength: (k1 - k0 + 1) * BIN, cabinZ: (zAt(k0) + zAt(k1)) / 2, cabinWidth };
})();

// --- 7. LOD1 ----------------------------------------------------------------------------------
await doc.transform(weld({}));
if (lodRatio > 0 && lodRatio < 1) {
  const src = meshNodes[0].getMesh();
  const lodMesh = doc.createMesh('LOD1');
  for (const p of src.listPrimitives()) {
    const q = p.clone();
    simplifyPrimitive(q, { simplifier: MeshoptSimplifier, ratio: lodRatio, error: 0.004, lockBorder: false });
    lodMesh.addPrimitive(q);
  }
  const lodNode = doc.createNode('LOD1').setMesh(lodMesh);
  scene.addChild(lodNode);
  meshNodes[0].setName('LOD0');
  src.setName('LOD0');
}

// --- 8. lamps -------------------------------------------------------------------------------
// Finds the head and tail lamps in the base colour texture: every texel is taken to its place on
// the car (rasterising the triangles in UV space); near-white texels on forward-facing surfaces
// at the front, unlike the paint, are headlamp lenses, and red texels facing backwards at the
// rear are tail lamps, and strongly red or blue texels on the roof are a police light bar. They
// become the material's emissive texture (red channel head, green tail, blue light bar, black
// elsewhere, emissive factor 0 so other viewers show no glow); the game lights them with its own
// colours and strengths. The lamps' centres (left first) go in the report.
const lamps = await (async () => {
  const prim = meshNodes[0].getMesh().listPrimitives()[0];
  const tex = prim.getMaterial()?.getBaseColorTexture();
  const uv = prim.getAttribute('TEXCOORD_0');
  if (!tex || !uv) return null;
  const N = 1024;
  const { data: rgb } = await sharp(Buffer.from(tex.getImage())).resize(N, N, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const P = new Float32Array(N * N * 3), Nz = new Float32Array(N * N), Nx = new Float32Array(N * N);
  const covered = new Uint8Array(N * N);
  const pos = prim.getAttribute('POSITION'), idx = prim.getIndices();
  const A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0], ua = [0, 0], ub = [0, 0], uc = [0, 0];
  for (let t = 0; t < idx.getCount(); t += 3) {
    const i0 = idx.getScalar(t), i1 = idx.getScalar(t + 1), i2 = idx.getScalar(t + 2);
    pos.getElement(i0, A); pos.getElement(i1, B); pos.getElement(i2, C);
    uv.getElement(i0, ua); uv.getElement(i1, ub); uv.getElement(i2, uc);
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    const x0 = ua[0] * N - 0.5, y0 = ua[1] * N - 0.5, x1 = ub[0] * N - 0.5, y1 = ub[1] * N - 0.5, x2 = uc[0] * N - 0.5, y2 = uc[1] * N - 0.5;
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-12) continue;
    const bx0 = Math.max(0, Math.floor(Math.min(x0, x1, x2))), bx1 = Math.min(N - 1, Math.ceil(Math.max(x0, x1, x2)));
    const by0 = Math.max(0, Math.floor(Math.min(y0, y1, y2))), by1 = Math.min(N - 1, Math.ceil(Math.max(y0, y1, y2)));
    for (let py = by0; py <= by1; py++) for (let px = bx0; px <= bx1; px++) {
      const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) / area;
      const w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue;
      const k = py * N + px;
      covered[k] = 1;
      P[k * 3] = w0 * A[0] + w1 * B[0] + w2 * C[0];
      P[k * 3 + 1] = w0 * A[1] + w1 * B[1] + w2 * C[1];
      P[k * 3 + 2] = w0 * A[2] + w1 * B[2] + w2 * C[2];
      Nz[k] = nz; Nx[k] = nx;
    }
  }
  const bb = bounds();
  const front = bb.lo[2], rearEnd = bb.hi[2];
  const clear = sill - ground;
  // The paint: the commonest colour on the doors (side-facing texels, mid-length, sill to belt).
  const hist = new Map();
  for (let k = 0; k < N * N; k++) {
    if (!covered[k] || Math.abs(Nx[k]) < 0.8) continue;
    const z = P[k * 3 + 2], y = P[k * 3 + 1];
    if (z < front + 0.35 * (rearEnd - front) || z > front + 0.65 * (rearEnd - front) || y < clear + 0.15 || y > hull.belt - 0.05) continue;
    const key = (rgb[k * 3] >> 4) << 8 | (rgb[k * 3 + 1] >> 4) << 4 | rgb[k * 3 + 2] >> 4;
    hist.set(key, (hist.get(key) ?? 0) + 1);
  }
  let paintKey = 0, best = -1;
  for (const [key, n] of hist) if (n > best) { best = n; paintKey = key; }
  const paint = [((paintKey >> 8) & 15) / 15, ((paintKey >> 4) & 15) / 15, (paintKey & 15) / 15];
  const head = new Uint8Array(N * N), tail = new Uint8Array(N * N), bar = new Uint8Array(N * N);
  // Where each kind of lamp can be: the mask never grows past these places.
  const headZone = (x, y, z) => headAt
    ? Math.abs(Math.abs(x) - Math.abs(headAt[0])) < 0.24 && Math.abs(y - headAt[1]) < 0.1 && z < headAt[2] + 0.25
    : z < front + 0.5 && y > clear + 0.12 && y < hull.belt + 0.08 && Math.abs(x) > 0.12 * bodyHalf * 2;
  const tailZone = (x, y, z) => z > rearEnd - 0.5 && y > clear + 0.12;
  // Hue in degrees, -180..180 with red at 0.
  const hue = (r, g, b, max, min) => {
    const d = max - min || 1e-6;
    const h = max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d;
    return h * 60 > 180 ? h * 60 - 360 : h * 60;
  };
  for (let k = 0; k < N * N; k++) {
    if (!covered[k] || Math.abs(Nz[k]) < 0.25) continue;
    const x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2];
    const r = rgb[k * 3] / 255, g = rgb[k * 3 + 1] / 255, bl = rgb[k * 3 + 2] / 255;
    const max = Math.max(r, g, bl), min = Math.min(r, g, bl);
    const dPaint = Math.hypot(r - paint[0], g - paint[1], bl - paint[2]);
    if (headZone(x, y, z)) {
      // Near-white lenses; with --head, anything bright around the given centre unlike the paint.
      if (headAt ? dPaint > 0.25 && 0.3 * r + 0.59 * g + 0.11 * bl > 0.35 : max > 0.75 && (max - min) < 0.22 * max && dPaint >= 0.15) head[k] = 1;
    }
    // Tail lamps: bright red, not orange (a red or orange car's shaded paint is excluded by
    // hue) and not the dark smoked-red garnish some cars carry between their lamps.
    if (tailZone(x, y, z) && r > 0.42 && (max - min) > 0.55 * max && Math.abs(hue(r, g, bl, max, min)) < 12 && dPaint >= 0.15) tail[k] = 1;
  }
  // A roof light bar (with --lightbar): strongly red or blue texels standing on the roof.
  for (let k = 0; lightBar && k < N * N; k++) {
    if (!covered[k]) continue;
    const y = P[k * 3 + 1];
    if (y < hull.roof - 0.03 || y > hull.roof + 0.3) continue;
    const r = rgb[k * 3] / 255, g = rgb[k * 3 + 1] / 255, bl = rgb[k * 3 + 2] / 255;
    if (Math.hypot(r - paint[0], g - paint[1], bl - paint[2]) < 0.15) continue;
    if ((r > 0.35 && r > 1.8 * g && r > 1.8 * bl) || (bl > 0.35 && bl > 1.5 * r && bl > 1.2 * g)) bar[k] = 1;
  }
  // Drop specks (fewer than 3 of 8 neighbours set), close holes (grow 3 texels, shrink 3), then
  // grow 2 more to cover seams; growth stays inside the lamp's zone or the gutters between UV
  // islands, so it never lights an unrelated part that happens to be its neighbour in the atlas.
  const step = (m, grow, allowed) => {
    const out = m.slice();
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
      const k = y * N + x;
      const any = m[k - 1] || m[k + 1] || m[k - N] || m[k + N];
      const all = m[k - 1] && m[k + 1] && m[k - N] && m[k + N];
      if (grow && !m[k] && any && allowed(k)) out[k] = 1;
      if (!grow && m[k] && !all) out[k] = 0;
    }
    return out;
  };
  const clean = (m, zone) => {
    const allowed = (k) => !covered[k] || zone(P[k * 3], P[k * 3 + 1], P[k * 3 + 2]);
    let out = new Uint8Array(N * N);
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
      const k = y * N + x;
      if (!m[k]) continue;
      const n = m[k - 1] + m[k + 1] + m[k - N] + m[k + N] + m[k - N - 1] + m[k - N + 1] + m[k + N - 1] + m[k + N + 1];
      if (n >= 3) out[k] = 1;
    }
    for (let i = 0; i < 3; i++) out = step(out, true, allowed);
    for (let i = 0; i < 3; i++) out = step(out, false, allowed);
    for (let i = 0; i < 2; i++) out = step(out, true, allowed);
    return out;
  };
  const barZone = (x, y) => y > hull.roof - 0.03 && y < hull.roof + 0.3;
  const H = clean(head, headZone), T = clean(tail, tailZone), R = clean(bar, barZone);
  // Centres per side from the texels' places on the car (the tail centre leaves out a high
  // stop lamp above the belt; it still glows).
  const centre = (m, side, maxY) => {
    let n = 0, sx = 0, sy = 0, sz = 0;
    for (let k = 0; k < N * N; k++) {
      if (!m[k] || !covered[k]) continue;
      const x = P[k * 3], y = P[k * 3 + 1];
      if ((x < 0) !== (side < 0) || y > maxY) continue;
      n++; sx += x; sy += y; sz += P[k * 3 + 2];
    }
    return n >= 40 ? { at: [sx / n, sy / n, sz / n], texels: n } : null;
  };
  const out = Buffer.alloc(N * N * 3);
  let headCount = 0, tailCount = 0;
  let barCount = 0, bx0 = Infinity, bx1 = -Infinity, by = 0, bz = 0;
  for (let k = 0; k < N * N; k++) {
    out[k * 3] = H[k] ? 255 : 0; out[k * 3 + 1] = T[k] ? 255 : 0; out[k * 3 + 2] = R[k] ? 255 : 0;
    headCount += H[k]; tailCount += T[k];
    if (R[k] && covered[k]) { barCount++; bx0 = Math.min(bx0, P[k * 3]); bx1 = Math.max(bx1, P[k * 3]); by += P[k * 3 + 1]; bz += P[k * 3 + 2]; }
  }
  const png = await sharp(out, { raw: { width: N, height: N, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer();
  const mask = doc.createTexture('lamps').setImage(new Uint8Array(png)).setMimeType('image/png');
  for (const m of root.listMaterials()) m.setEmissiveTexture(mask).setEmissiveFactor([0, 0, 0]);
  return {
    paint: paint.map((c) => Math.round(c * 255)),
    head: [centre(H, -1, Infinity), centre(H, 1, Infinity)],
    tail: [centre(T, -1, hull.belt + 0.15), centre(T, 1, hull.belt + 0.15)],
    headTexels: headCount, tailTexels: tailCount,
    bar: barCount >= 60 ? { x: (bx0 + bx1) / 2, y: by / barCount, z: bz / barCount, width: bx1 - bx0, texels: barCount } : null,
  };
})();
if (process.env.LAMP_DUMP && lamps) {
  const t = root.listTextures().find((x) => x.getName() === 'lamps');
  const base = meshNodes[0].getMesh().listPrimitives()[0].getMaterial().getBaseColorTexture();
  const N = 1024;
  const bimg = await sharp(Buffer.from(base.getImage())).resize(N, N, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const mimg = await sharp(Buffer.from(t.getImage())).raw().toBuffer();
  for (let k = 0; k < N * N; k++) {
    if (mimg[k * 3]) { bimg[k * 3] = 0; bimg[k * 3 + 1] = 255; bimg[k * 3 + 2] = 255; }
    if (mimg[k * 3 + 1]) { bimg[k * 3] = 0; bimg[k * 3 + 1] = 255; bimg[k * 3 + 2] = 0; }
    if (mimg[k * 3 + 2]) { bimg[k * 3] = 255; bimg[k * 3 + 1] = 0; bimg[k * 3 + 2] = 255; }
  }
  await sharp(bimg, { raw: { width: N, height: N, channels: 3 } }).png().toFile(process.env.LAMP_DUMP);
}

// --- 9. textures and compression -----------------------------------------------------------
let tris = 0, verts = 0, lodTris = 0;
for (const mesh of root.listMeshes()) {
  for (const p of mesh.listPrimitives()) {
    if (p.getAttribute('TANGENT')) p.setAttribute('TANGENT', null);
    const t = (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
    if (mesh.getName() === 'LOD1') lodTris += t;
    else { tris += t; verts += p.getAttribute('POSITION').getCount(); }
  }
}
await doc.transform(
  prune(),
  dedup(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [texSize, texSize], quality, slots: /^baseColorTexture$/ }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [detailSize, detailSize], quality: Math.min(95, quality + 6), slots: /^(normalTexture|metallicRoughnessTexture|occlusionTexture)$/ }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write(output, doc);

const r3 = (x) => Math.round(x * 1000) / 1000;
const kb = (p) => Math.round(statSync(p).size / 1024);
const report = {
  input, output, inKB: kb(input), outKB: kb(output), vertices: verts, triangles: tris, lodTriangles: lodTris,
  scale: r3(s),
  length: r3(b.hi[2] - b.lo[2]), widthWithMirrors: r3(b.hi[0] - b.lo[0]), bodyWidth: r3(bodyHalf * 2), height: r3(b.hi[1]),
  clearance: r3(sill - ground), frontZ: r3(b.lo[2]), rearZ: r3(b.hi[2]),
  front: { kind: frontArch.kind, z: r3(frontArch.z), wheelY: r3(frontArch.y - ground), wheelRadius: r3(wheelFront), archZ: r3(frontArch.archZ), archY: r3(frontArch.archY - ground), archRadius: r3(frontArch.archRadius), apex: frontArch.apex && r3(frontArch.apex - ground), cut: frontArch.cut, halfTrack: r3(flareF - tyreWidth / 2 - 0.015), flareHalfWidth: r3(flareF), fitRms: r3(frontArch.rms), points: frontArch.points },
  rear: { kind: rearArch.kind, z: r3(rearArch.z), wheelY: r3(rearArch.y - ground), wheelRadius: r3(wheelRear), archZ: r3(rearArch.archZ), archY: r3(rearArch.archY - ground), archRadius: r3(rearArch.archRadius), apex: rearArch.apex && r3(rearArch.apex - ground), cut: rearArch.cut, halfTrack: r3(flareR - tyreWidth / 2 - 0.015), flareHalfWidth: r3(flareR), fitRms: r3(rearArch.rms), points: rearArch.points },
  wheelbase: r3(rearArch.z - frontArch.z),
  hull: { belt: r3(hull.belt), cabinLength: r3(hull.cabinLength), cabinZ: r3(hull.cabinZ), cabinWidth: r3(hull.cabinWidth), roof: r3(hull.roof) },
  lamps: lamps && {
    paint: lamps.paint, headTexels: lamps.headTexels, tailTexels: lamps.tailTexels,
    head: lamps.head.map((c) => c && { at: c.at.map(r3), texels: c.texels }),
    tail: lamps.tail.map((c) => c && { at: c.at.map(r3), texels: c.texels }),
    bar: lamps.bar && { x: r3(lamps.bar.x), y: r3(lamps.bar.y), z: r3(lamps.bar.z), width: r3(lamps.bar.width), texels: lamps.bar.texels },
  },
};
console.log(JSON.stringify(report, null, 1));
if (reportPath) writeFileSync(reportPath, JSON.stringify(report, null, 1) + '\n');
