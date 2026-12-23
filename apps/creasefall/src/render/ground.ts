import { Mesh, Group } from 'three/webgpu';
import { makeNoise2 } from '../core/rng.ts';
import type { Level } from '../sim/types.ts';
import { PAPER, mixRgb, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import { AB, BC, CA, PaperMesh } from './paperMesh.ts';
import type { P3 } from './paperMesh.ts';
import { paperMaterial } from './paper.ts';
import type { PaperWorld } from './paper.ts';
import type { Scorch } from './scorch.ts';

const CHUNK = 56;

/** The ground: trodden cream sheets, coral grassland, all folded along the terrain's own ridges. */
export function makeGround(level: Level, world: PaperWorld, wear: (x: number, z: number) => number, scorch: Scorch): Group {
  const { vertices, indices } = level.terrain;
  const tint = makeNoise2(3301), patch = makeNoise2(808);
  const chunks = new Map<string, PaperMesh>();
  const p = (i: number): P3 => [vertices[i * 3]!, vertices[i * 3 + 1]!, vertices[i * 3 + 2]!];

  // A fold is drawn where two facets really meet at an angle.
  const slope = new Map<number, number[]>();
  const normalOf = (t: number): P3 => {
    const a = p(indices[t]!), b = p(indices[t + 1]!), c = p(indices[t + 2]!);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  };
  const normals: P3[] = [];
  const key = (a: number, b: number) => (a < b ? a * 65536 + b : b * 65536 + a);
  for (let t = 0; t < indices.length; t += 3) {
    normals.push(normalOf(t));
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
      const k = key(indices[t + a]!, indices[t + b]!);
      const list = slope.get(k);
      if (list) list.push(t / 3); else slope.set(k, [t / 3]);
    }
  }
  const sharp = (a: number, b: number): boolean => {
    const pair = slope.get(key(a, b))!;
    if (pair.length < 2) return true;
    const m = normals[pair[0]!]!, n = normals[pair[1]!]!;
    return m[0] * n[0] + m[1] * n[1] + m[2] * n[2] < 0.9965;
  };

  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t]!, ib = indices[t + 1]!, ic = indices[t + 2]!;
    const a = p(ia), b = p(ib), c = p(ic);
    if (a[1] < -2.4 && b[1] < -2.4 && c[1] < -2.4) continue;
    const x = (a[0] + b[0] + c[0]) / 3, y = (a[1] + b[1] + c[1]) / 3, z = (a[2] + b[2] + c[2]) / 3;
    const n = normals[t / 3]!;
    const w = wear(x, z);
    const g = tint(x / 13, z / 13) * 0.5 + 0.5, h = patch(x / 5, z / 5) * 0.5 + 0.5;

    let grass: Rgb = mixRgb(PAPER.coral, PAPER.salmon, g * 0.9);
    grass = mixRgb(grass, PAPER.oat, h * 0.28);
    grass = mixRgb(grass, PAPER.brick, Math.max(0, 0.9 - n[1]) * 2.2);
    grass = mixRgb(grass, PAPER.cream, Math.max(0, Math.min(0.75, (y - 7) / 7)));
    const path = mixRgb(PAPER.milk, PAPER.cream, 0.45 + h * 0.5);
    const beach = mixRgb(PAPER.oat, PAPER.cream, h * 0.6);
    const trodden = w > 0.6 + (h - 0.5) * 0.5;
    let col = mixRgb(grass, path, trodden ? 1 : w * 0.35);
    col = mixRgb(col, beach, Math.max(0, Math.min(1, (1.35 - y) / 0.7)));
    col = shade(col, 1 + patch(x * 1.7, z * 1.7) * 0.035);

    const folds = (sharp(ia, ib) ? AB : 0) | (sharp(ib, ic) ? BC : 0) | (sharp(ic, ia) ? CA : 0);
    const id = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let m = chunks.get(id);
    if (!m) { m = new PaperMesh(); chunks.set(id, m); }
    m.currentSlot = trodden ? 8 : 0;
    m.tri(a, b, c, col, trodden ? 0 : folds);
  }

  const material = paperMaterial(world, { creaseWidth: 0.014, mapFolds: true, paint: (c) => scorch.paint(world, c), flash: scorch.glow(world) });
  const group = new Group();
  for (const m of chunks.values()) {
    const mesh = new Mesh(m.build(), material);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    mesh.name = 'ground';
    group.add(mesh);
  }
  return group;
}
