import { describe, expect, it } from 'vitest';
import { capsule, ellipsoid, smin, surfaceNets } from './mesher';

/** Fraction of triangles whose geometric normal agrees with the outward vertex normals. */
function windingAgreement(mesh: ReturnType<typeof surfaceNets>): number {
  const { positions: p, normals: n, indices: ix } = mesh;
  let ok = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t]! * 3, b = ix[t + 1]! * 3, c = ix[t + 2]! * 3;
    const ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!;
    const vx = p[c]! - p[a]!, vy = p[c + 1]! - p[a + 1]!, vz = p[c + 2]! - p[a + 2]!;
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    const nx = n[a]! + n[b]! + n[c]!, ny = n[a + 1]! + n[b + 1]! + n[c + 1]!, nz = n[a + 2]! + n[b + 2]! + n[c + 2]!;
    if (gx * nx + gy * ny + gz * nz > 0) ok++;
  }
  return ok / (ix.length / 3);
}

describe('surface nets', () => {
  it('meshes a sphere with outward winding and vertices on the surface', () => {
    const r = 0.5;
    const mesh = surfaceNets((x, y, z) => Math.hypot(x, y, z) - r, { min: [-0.7, -0.7, -0.7], max: [0.7, 0.7, 0.7], cell: 0.05 });
    expect(mesh.indices.length).toBeGreaterThan(1000);
    expect(windingAgreement(mesh)).toBe(1);
    let maxErr = 0;
    for (let v = 0; v < mesh.positions.length; v += 3) {
      const d = Math.hypot(mesh.positions[v]!, mesh.positions[v + 1]!, mesh.positions[v + 2]!);
      maxErr = Math.max(maxErr, Math.abs(d - r));
    }
    expect(maxErr).toBeLessThan(0.002);
  });

  it('keeps smooth unions watertight: every edge is shared by exactly two triangles', () => {
    const f = (x: number, y: number, z: number) =>
      smin(capsule(x, y, z, -0.3, 0, 0, 0.3, 0, 0, 0.12, 0.08), ellipsoid(x, y, z, 0, 0.15, 0, 0.18, 0.12, 0.1), 0.06);
    const mesh = surfaceNets(f, { min: [-0.5, -0.3, -0.3], max: [0.5, 0.4, 0.3], cell: 0.02 });
    const edges = new Map<string, number>();
    const ix = mesh.indices;
    for (let t = 0; t < ix.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const a = ix[t + e]!, b = ix[t + ((e + 1) % 3)]!;
        const key = a < b ? `${a}_${b}` : `${b}_${a}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    for (const count of edges.values()) expect(count).toBe(2);
    expect(windingAgreement(mesh)).toBeGreaterThan(0.995);
  });

  it('ellipsoid distance is negative inside and positive outside', () => {
    expect(ellipsoid(0, 0, 0, 0, 0, 0, 0.2, 0.1, 0.3)).toBeLessThan(0);
    expect(ellipsoid(0.25, 0, 0, 0, 0, 0, 0.2, 0.1, 0.3)).toBeCloseTo(0.05, 2);
    expect(ellipsoid(0, 0, 0.35, 0, 0, 0, 0.2, 0.1, 0.3)).toBeCloseTo(0.05, 2);
  });
});
