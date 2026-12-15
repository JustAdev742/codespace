import type { MapSpec } from './spec';

export interface DistrictCell {
  id: string;
  /** Convex polygon (world metres), clipped to the map bounds; empty if the district never wins. */
  polygon: Array<[number, number]>;
}

/**
 * Exact power-diagram cells of the districts, the same partition IslandGeo.districtAt
 * answers point by point: a point p is in district i when
 *   |p − sᵢ|² − rᵢ² ≤ |p − sⱼ|² − rⱼ²  for every j,
 * which is the half-plane 2(sⱼ − sᵢ)·p ≤ (|sⱼ|² − rⱼ²) − (|sᵢ|² − rᵢ²). Intersecting those
 * half-planes with the bounds rectangle gives each cell as a convex polygon, so maps can
 * draw crisp district borders and generators can iterate a district's area directly.
 */
export function districtCells(spec: MapSpec): DistrictCell[] {
  const b = spec.bounds;
  return spec.districts.map((d) => {
    let poly: Array<[number, number]> = [
      [b.minX, b.minZ],
      [b.maxX, b.minZ],
      [b.maxX, b.maxZ],
      [b.minX, b.maxZ],
    ];
    const ki = d.seed[0] ** 2 + d.seed[1] ** 2 - d.radius ** 2;
    for (const o of spec.districts) {
      if (o === d) continue;
      const ax = 2 * (o.seed[0] - d.seed[0]);
      const az = 2 * (o.seed[1] - d.seed[1]);
      const c = o.seed[0] ** 2 + o.seed[1] ** 2 - o.radius ** 2 - ki;
      poly = clipHalfPlane(poly, ax, az, c);
      if (!poly.length) break;
    }
    return { id: d.id, polygon: poly };
  });
}

/** Sutherland–Hodgman against one half-plane: keep ax·x + az·z ≤ c. */
function clipHalfPlane(poly: Array<[number, number]>, ax: number, az: number, c: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
    const fp = ax * p[0] + az * p[1] - c;
    const fq = ax * q[0] + az * q[1] - c;
    if (fp <= 0) out.push(p);
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}
