#!/usr/bin/env node
/**
 * Character asset pipeline: turns a rigged Meshy character (GLB, Mixamo skeleton) into the
 * web-ready file the game loads from public/models/characters/.
 *
 *   node tools/assets/process-character.mjs <in.glb> <out.glb> [--texture 2048] [--quality 86]
 *
 * - drops TANGENT (the assets have no normal map), unused data and duplicates
 * - base colour texture → WebP at the requested size (mipmapped by the GPU at load)
 * - EXT_meshopt_compression with quantised attributes (decoded by three's MeshoptDecoder)
 *
 * The source files are not committed (each is ~6 MB and re-downloadable by the account owner
 * from the Meshy task ids recorded in docs/assets.md).
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { statSync } from 'node:fs';

const args = process.argv.slice(2);
const positional = args.filter((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'));
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const [input, output] = positional;
if (!input || !output) {
  console.error('usage: process-character.mjs <in.glb> <out.glb> [--texture 2048] [--quality 86]');
  process.exit(2);
}
const size = opt('texture', 2048);
const quality = opt('quality', 86);

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(input);
const root = doc.getRoot();

let triangles = 0;
let vertices = 0;
for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    if (prim.getAttribute('TANGENT')) prim.setAttribute('TANGENT', null);
    triangles += (prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION').getCount()) / 3;
    vertices += prim.getAttribute('POSITION').getCount();
  }
}
const skins = root.listSkins();
if (skins.length !== 1) throw new Error(`expected one skin, found ${skins.length}`);
const joints = skins[0].listJoints().map((j) => j.getName());
for (const required of ['Hips', 'Spine', 'Spine2', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase']) {
  if (!joints.some((n) => n.replace(/^mixamorig[:_]?/, '') === required)) throw new Error(`missing joint ${required}`);
}

await doc.transform(
  prune(),
  dedup(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [size, size], quality }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write(output, doc);

const kb = (p) => Math.round(statSync(p).size / 1024);
console.log(JSON.stringify({ input, output, inKB: kb(input), outKB: kb(output), vertices, triangles, joints: joints.length, texture: size }));
