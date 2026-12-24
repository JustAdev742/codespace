import { hypot } from '../core/math.ts';
import { Box3, BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicNodeMaterial, Sphere, Vector3 } from 'three/webgpu';
import type { Side } from 'three/webgpu';
import { makeNoise2 } from '../core/rng.ts';
import type { Level } from '../sim/types.ts';
import { PAPER, mixRgb, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import { AB, BC, CA, PaperMesh } from './paperMesh.ts';
import type { P3 } from './paperMesh.ts';
import { paperMaterial } from './paper.ts';
import type { PaperWorld } from './paper.ts';
import type { Scorch } from './scorch.ts';
import { SHADE_LAYER } from './view.ts';

/** How one level's ground is coloured and cut up. */
export interface GroundStyle {
  /** Width of the squares it is drawn in. */
  chunk: number;
  /** Side of the squares that shadows are cast in. Without it every patch casts its own. */
  shade?: number;
  /** Colour of one facet from its middle and how level it lies, or null for the yard's own rule. */
  colour?: (x: number, y: number, z: number, level: number, g: number, h: number) => Rgb;
}

/** The ground: trodden cream sheets, coral grassland, all folded along the terrain's own ridges. */
export function makeGround(level: Level, world: PaperWorld, wear: (x: number, z: number) => number, scorch: Scorch, style: GroundStyle = { chunk: 56 }): Group {
  const { vertices, indices } = level.terrain;
  const tint = makeNoise2(3301), patch = makeNoise2(808);
  const chunks = new Map<string, PaperMesh>();
  const p = (i: number): P3 => [vertices[i * 3]!, vertices[i * 3 + 1]!, vertices[i * 3 + 2]!];

  // A fold is drawn where two facets really meet at an angle.
  const slope = new Map<number, number[]>();
  const normalOf = (t: number): P3 => {
    const a = p(indices[t]!), b = p(indices[t + 1]!), c = p(indices[t + 2]!);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  };
  const normals: P3[] = [];
  const key = (a: number, b: number) => (a < b ? a * 262144 + b : b * 262144 + a);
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
    const w = style.colour ? 0 : wear(x, z);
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
    if (style.colour) col = style.colour(x, y, z, n[1], g, h);
    col = shade(col, 1 + patch(x * 1.7, z * 1.7) * 0.035);

    const folds = (sharp(ia, ib) ? AB : 0) | (sharp(ib, ic) ? BC : 0) | (sharp(ic, ia) ? CA : 0);
    const id = `${Math.floor(x / style.chunk)},${Math.floor(z / style.chunk)}`;
    let m = chunks.get(id);
    if (!m) { m = new PaperMesh(); chunks.set(id, m); }
    m.currentSlot = trodden ? 8 : 0;
    m.tri(a, b, c, col, trodden ? 0 : folds);
  }

  const material = paperMaterial(world, { creaseWidth: 0.014, mapFolds: !style.colour, ...(style.colour ? { facets: true } : {}), paint: (c) => scorch.paint(world, c, style.colour !== undefined), flash: scorch.glow(world) });
  const group = new Group();
  for (const m of chunks.values()) {
    const mesh = new Mesh(m.build(), material);
    mesh.receiveShadow = true;
    mesh.castShadow = !style.shade;
    mesh.name = 'ground';
    group.add(mesh);
  }
  if (style.shade) group.add(...shades(level, style.shade, material.side));
  return group;
}

/** The same land once more in a few large squares that are only ever drawn into the shadow maps. */
function shades(level: Level, size: number, side: Side): Mesh[] {
  const { vertices, indices } = level.terrain, squares = new Map<string, number[]>();
  const position = new BufferAttribute(vertices instanceof Float32Array ? vertices : new Float32Array(vertices), 3), material = new MeshBasicNodeMaterial({ side });
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]!, b = indices[t + 1]!, c = indices[t + 2]!;
    if (Math.max(vertices[a * 3 + 1]!, vertices[b * 3 + 1]!, vertices[c * 3 + 1]!) < -0.5) continue;
    const id = `${Math.floor(vertices[a * 3]! / size)},${Math.floor(vertices[a * 3 + 2]! / size)}`;
    const list = squares.get(id);
    if (list) list.push(a, b, c); else squares.set(id, [a, b, c]);
  }
  return [...squares.values()].map((list) => {
    const geometry = new BufferGeometry(), box = new Box3(), v = new Vector3();
    geometry.setAttribute('position', position);
    geometry.setIndex(new BufferAttribute(new Uint32Array(list), 1));
    for (const i of list) box.expandByPoint(v.fromBufferAttribute(position, i));
    geometry.boundingBox = box;
    geometry.boundingSphere = box.getBoundingSphere(new Sphere());
    return shadeOnly(new Mesh(geometry, material));
  });
}

/** Makes a mesh that is never seen and only throws a shadow. */
export function shadeOnly(mesh: Mesh): Mesh {
  mesh.layers.set(SHADE_LAYER);
  mesh.castShadow = true;
  mesh.name = 'shade';
  return mesh;
}
