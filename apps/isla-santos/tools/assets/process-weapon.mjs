#!/usr/bin/env node
/**
 * Weapon asset pipeline: turns a Meshy weapon model (GLB) into the web-ready file the game
 * loads from public/models/weapons/, in the weapon frame of src/shared/content/weapons.ts.
 *
 *   node tools/assets/process-weapon.mjs <in.glb> <out.glb> --length 0.19 [--muzzle +x|-x|+z|-z]
 *       [--grip z,y] [--support z,y] [--stock z,y] [--texture 1024] [--detail 1024]
 *       [--quality 86] [--elevation side.png] [--report out.json]
 *
 * - bakes node transforms, finds the long axis and the muzzle end (the end whose cross-section
 *   is smaller; --muzzle overrides), turns the barrel to -z and scales the weapon uniformly to
 *   --length metres
 * - measuring frame: x centred, the weapon's lowest point at y = 0, its length from z = -L/2
 *   (muzzle) to +L/2 (rear). --elevation draws the side view in that frame with a centimetre
 *   grid, to read the anchors off
 * - --grip z,y (measuring frame) becomes the origin: where the right hand holds the weapon.
 *   --support and --stock (measuring frame) are reported in the final frame for weapons.ts;
 *   the muzzle is found from the barrel's end face
 * - base colour → WebP at --texture, normal and metal/roughness → WebP at --detail;
 *   EXT_meshopt_compression with quantised attributes (decoded by three's MeshoptDecoder)
 *
 * The source files are not committed (each is 5–8 MB and re-downloadable by the account owner
 * from the Meshy task ids recorded in docs/ASSETS.md).
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, textureCompress, transformMesh, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { statSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const positional = args.filter((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'));
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const pair = (name) => {
  const v = opt(name, null);
  if (!v) return null;
  const [z, y] = v.split(',').map(Number);
  if (!Number.isFinite(z) || !Number.isFinite(y)) throw new Error(`--${name} wants z,y`);
  return { z, y };
};
const [input, output] = positional;
const length = Number(opt('length', NaN));
if (!input || !output || !(length > 0.05)) {
  console.error('usage: process-weapon.mjs <in.glb> <out.glb> --length <m> [--muzzle +x|-x|+z|-z] [--grip z,y] [--support z,y] [--stock z,y] [--texture 1024] [--detail 1024] [--quality 86] [--elevation side.png] [--report file]');
  process.exit(2);
}
const texSize = Number(opt('texture', 1024));
const detailSize = Number(opt('detail', 1024));
const quality = Number(opt('quality', 86));
const muzzleArg = opt('muzzle', null);
const elevationPath = opt('elevation', null);
const reportPath = opt('report', null);
const grip = pair('grip');
const support = pair('support');
const stock = pair('stock');

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(input);
const root = doc.getRoot();

// --- bake transforms ------------------------------------------------------------------------
const meshNodes = root.listNodes().filter((n) => n.getMesh());
for (const node of meshNodes) {
  transformMesh(node.getMesh(), node.getWorldMatrix());
  node.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]);
}
for (const node of root.listNodes()) if (!node.getMesh()) node.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]);
const prims = meshNodes.flatMap((n) => n.getMesh().listPrimitives());

function eachPosition(fn) {
  for (const p of prims) {
    const a = p.getAttribute('POSITION');
    const v = [0, 0, 0];
    for (let i = 0; i < a.getCount(); i++) fn(a.getElement(i, v));
  }
}
function bounds() {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  eachPosition((v) => {
    for (let k = 0; k < 3; k++) {
      if (v[k] < lo[k]) lo[k] = v[k];
      if (v[k] > hi[k]) hi[k] = v[k];
    }
  });
  return { lo, hi };
}
/** Apply a 4x4 column-major matrix to every primitive (positions, normals, tangents). */
const apply = (m) => {
  for (const node of meshNodes) transformMesh(node.getMesh(), m);
};

// --- orientation: barrel to -z -----------------------------------------------------------------
let b = bounds();
const ext = [b.hi[0] - b.lo[0], b.hi[1] - b.lo[1], b.hi[2] - b.lo[2]];
const axis = ext[0] >= ext[2] ? 0 : 2;
/** Vertical extent of the slab within `frac` of an end of the long axis. */
function endHeight(end, frac) {
  const span = b.hi[axis] - b.lo[axis];
  let lo = Infinity, hi = -Infinity;
  eachPosition((v) => {
    const t = (v[axis] - b.lo[axis]) / span;
    if (end > 0 ? t > 1 - frac : t < frac) {
      if (v[1] < lo) lo = v[1];
      if (v[1] > hi) hi = v[1];
    }
  });
  return hi - lo;
}
let muzzle = muzzleArg;
if (!muzzle) {
  const hPlus = endHeight(1, 0.06), hMinus = endHeight(-1, 0.06);
  muzzle = `${hPlus < hMinus ? '+' : '-'}${axis === 0 ? 'x' : 'z'}`;
  console.error(`[weapon] long axis ${axis === 0 ? 'x' : 'z'}, end heights +${hPlus.toFixed(3)} / -${hMinus.toFixed(3)}: muzzle at ${muzzle}`);
}
// Rotation about +y taking the muzzle direction to -z.
const yaw = { '+x': Math.PI / 2, '-x': -Math.PI / 2, '+z': Math.PI, '-z': 0 }[muzzle];
if (yaw === undefined) throw new Error(`bad --muzzle ${muzzle}`);
{
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // Column-major rotation about y: x' = c x + s z, z' = -s x + c z.
  apply([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
}
b = bounds();
const scale = length / (b.hi[2] - b.lo[2]);
{
  // Measuring frame: x centred, bottom at y = 0, z from -L/2 to +L/2.
  const cx = (b.lo[0] + b.hi[0]) / 2, cz = (b.lo[2] + b.hi[2]) / 2;
  apply([scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, -cx * scale, -b.lo[1] * scale, -cz * scale, 1]);
}
b = bounds();

// --- muzzle point: centre of the barrel's end face --------------------------------------------
let mx = 0, my = 0, mn = 0;
eachPosition((v) => {
  if (v[2] < b.lo[2] + 0.004) {
    mx += v[0];
    my += v[1];
    mn++;
  }
});
const muzzlePoint = [mx / mn, my / mn, b.lo[2]];

// --- side elevation ------------------------------------------------------------------------------
if (elevationPath) await drawElevation(elevationPath);

/** Side view from the weapon's right (+x) with a 1 cm grid, as an SVG rendered to PNG. */
async function drawElevation(path) {
  const pxPerM = Math.min(4000, 1500 / length);
  const pad = 60;
  const W = Math.ceil(length * pxPerM) + pad * 2;
  const H = Math.ceil((b.hi[1] - b.lo[1]) * pxPerM) + pad * 2;
  const X = (z) => pad + (z - b.lo[2]) * pxPerM;
  const Y = (y) => H - pad - (y - b.lo[1]) * pxPerM;
  const tris = [];
  for (const p of prims) {
    const pos = p.getAttribute('POSITION');
    const idx = p.getIndices();
    const n = idx ? idx.getCount() : pos.getCount();
    const a = [0, 0, 0], c = [0, 0, 0], d = [0, 0, 0];
    for (let i = 0; i < n; i += 3) {
      pos.getElement(idx ? idx.getScalar(i) : i, a);
      pos.getElement(idx ? idx.getScalar(i + 1) : i + 1, c);
      pos.getElement(idx ? idx.getScalar(i + 2) : i + 2, d);
      // Face normal x: light the faces that look at the viewer.
      const ux = c[1] - a[1], uz = c[2] - a[2], vx = d[1] - a[1], vz = d[2] - a[2];
      const ny = uz * (d[0] - a[0]) - (c[0] - a[0]) * vz;
      const nz = (c[0] - a[0]) * vx - ux * (d[0] - a[0]);
      const nxx = ux * vz - uz * vx;
      const len = Math.hypot(nxx, ny, nz) || 1;
      tris.push({ x: (a[0] + c[0] + d[0]) / 3, shade: Math.abs(nxx / len), pts: [a.slice(), c.slice(), d.slice()] });
    }
  }
  tris.sort((p, q) => p.x - q.x);
  const parts = [];
  parts.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
  for (let cm = Math.ceil(b.lo[2] * 100); cm <= Math.floor(b.hi[2] * 100); cm++) {
    const x = X(cm / 100);
    parts.push(`<line x1="${x}" y1="${pad / 2}" x2="${x}" y2="${H - pad / 2}" stroke="${cm % 5 ? '#e4e8ee' : '#b8c2d0'}" stroke-width="${cm % 5 ? 1 : 1.5}"/>`);
    if (cm % 5 === 0) parts.push(`<text x="${x}" y="${H - 8}" font-size="14" font-family="sans-serif" text-anchor="middle" fill="#345">${cm}</text>`);
  }
  for (let cm = 0; cm <= Math.floor(b.hi[1] * 100); cm++) {
    const y = Y(cm / 100);
    parts.push(`<line x1="${pad / 2}" y1="${y}" x2="${W - pad / 2}" y2="${y}" stroke="${cm % 5 ? '#e4e8ee' : '#b8c2d0'}" stroke-width="${cm % 5 ? 1 : 1.5}"/>`);
    if (cm % 5 === 0) parts.push(`<text x="10" y="${y + 5}" font-size="14" font-family="sans-serif" fill="#345">${cm}</text>`);
  }
  for (const t of tris) {
    const g = Math.round(70 + 150 * t.shade);
    parts.push(`<polygon points="${t.pts.map((p) => `${X(p[2]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')}" fill="rgb(${g},${g},${Math.min(255, g + 8)})"/>`);
  }
  const mark = (z, y, color, label) => {
    parts.push(`<circle cx="${X(z)}" cy="${Y(y)}" r="7" fill="none" stroke="${color}" stroke-width="3"/>`);
    parts.push(`<text x="${X(z) + 10}" y="${Y(y) - 10}" font-size="16" font-family="sans-serif" fill="${color}">${label}</text>`);
  };
  mark(muzzlePoint[2], muzzlePoint[1], '#d23', 'muzzle');
  if (grip) mark(grip.z, grip.y, '#16a', 'grip');
  if (support) mark(support.z, support.y, '#192', 'support');
  if (stock) mark(stock.z, stock.y, '#a60', 'stock');
  parts.push(`<text x="${W - 12}" y="24" font-size="16" font-family="sans-serif" text-anchor="end" fill="#345">${input.split('/').pop()}  length ${length} m  (cm grid; muzzle at left, z = -L/2)</text>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join('')}</svg>`;
  await sharp(Buffer.from(svg)).png().toFile(path);
  console.error(`[weapon] elevation ${path} (${tris.length} triangles)`);
}

// --- origin at the grip --------------------------------------------------------------------------
const origin = grip ? [0, grip.y, grip.z] : [0, 0, 0];
if (!grip) console.error('[weapon] no --grip: the model keeps the measuring frame (origin bottom centre)');
apply([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -origin[0], -origin[1], -origin[2], 1]);
const toFinal = (p) => [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];

// --- textures, compression --------------------------------------------------------------------------
// Measured before compression: meshopt quantises positions and moves the scale into the node.
const fb = bounds();
let tris = 0, verts = 0;
for (const p of prims) {
  verts += p.getAttribute('POSITION').getCount();
  tris += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
}
await doc.transform(
  weld({}),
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
  input, output, inKB: kb(input), outKB: kb(output), vertices: verts, triangles: Math.round(tris), muzzleWas: muzzle, scale: r3(scale),
  length: r3(fb.hi[2] - fb.lo[2]), height: r3(fb.hi[1] - fb.lo[1]), width: r3(fb.hi[0] - fb.lo[0]),
  bounds: { lo: fb.lo.map(r3), hi: fb.hi.map(r3) },
  anchors: {
    muzzle: toFinal(muzzlePoint).map(r3),
    support: support ? toFinal([0, support.y, support.z]).map(r3) : null,
    stock: stock ? toFinal([0, stock.y, stock.z]).map(r3) : null,
  },
};
console.log(JSON.stringify(report, null, 1));
if (reportPath) writeFileSync(reportPath, JSON.stringify(report, null, 1) + '\n');
