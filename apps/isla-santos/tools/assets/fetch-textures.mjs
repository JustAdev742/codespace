#!/usr/bin/env node
/**
 * Downloads CC0 textures from Poly Haven and re-encodes them for the game.
 *
 *   node tools/assets/fetch-textures.mjs <out dir> <id> [<id> ...] [--size 1024]
 *
 * For each texture id it asks the Poly Haven API for the 1k JPEG albedo ("Diffuse") and the
 * OpenGL normal map ("nor_gl"), and writes `<id>_diff_1k.jpg` (quality 86) and
 * `<id>_nor_gl_1k.jpg` (quality 84, 4:4:4 chroma so the normal channels are not subsampled),
 * with all metadata stripped. Nothing downloaded is written to disk unprocessed. It prints one
 * table row per texture (name, authors, real-world size) for docs/ASSETS.md.
 *
 * The facade set (src/client/world/materials/facadeTextures.ts) was fetched with:
 *
 *   node tools/assets/fetch-textures.mjs public/assets/textures/facade \
 *     red_brick_03 whitewashed_brick painted_plaster_wall white_stucco_02 concrete_wall_008 \
 *     exterior_wall_cladding_03 white_sandstone_blocks_02 granite_tile_03 corrugated_iron \
 *     white_planks_clean clay_roof_tiles_02 roof_slates_02 bitumen painted_metal_shutter
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const args = process.argv.slice(2);
let size = 1024;
const at = args.indexOf('--size');
if (at >= 0) {
  size = Number(args[at + 1]);
  args.splice(at, 2);
}
const [out, ...ids] = args;
if (!out || !ids.length || !Number.isFinite(size) || size < 64) {
  console.error('usage: fetch-textures.mjs <out dir> <id> [<id> ...] [--size 1024]');
  process.exit(2);
}
fs.mkdirSync(out, { recursive: true });

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function getBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

let total = 0;
for (const id of ids) {
  if (!/^[a-z0-9_]+$/.test(id)) throw new Error(`bad texture id: ${id}`);
  const info = await getJson(`https://api.polyhaven.com/info/${id}`);
  const files = await getJson(`https://api.polyhaven.com/files/${id}`);
  const diff = files.Diffuse?.['1k']?.jpg?.url, nor = files.nor_gl?.['1k']?.jpg?.url;
  if (!diff || !nor) throw new Error(`${id}: no 1k JPEG Diffuse / nor_gl listed`);
  for (const url of [diff, nor]) if (!url.startsWith('https://dl.polyhaven.org/')) throw new Error(`${id}: unexpected download host in ${url}`);
  const d = await sharp(await getBytes(diff)).resize(size, size, { fit: 'fill' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
  const n = await sharp(await getBytes(nor)).resize(size, size, { fit: 'fill' }).jpeg({ quality: 84, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer();
  fs.writeFileSync(path.join(out, `${id}_diff_1k.jpg`), d);
  fs.writeFileSync(path.join(out, `${id}_nor_gl_1k.jpg`), n);
  total += d.length + n.length;
  const metres = Array.isArray(info.dimensions) ? (info.dimensions[0] / 1000).toFixed(2).replace(/\.?0+$/, '') : '?';
  console.log(`| \`${id}\` | ${metres} m | ${Object.keys(info.authors ?? {}).join(', ')} | https://polyhaven.com/a/${id} | ${((d.length + n.length) / 1024).toFixed(0)} KB |`);
}
console.log(`${ids.length} textures, ${(total / 1048576).toFixed(1)} MB in ${out}`);
