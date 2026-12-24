import type { Rgb } from './palette.ts';
import type { P3, PaperMesh, Trait } from './paperMesh.ts';

export type Style = 'pyramid' | 'pleat' | 'flat' | 'diag';

export const add = (o: P3, u: P3, a: number, v: P3, b: number, n: P3, c: number): P3 => [
  o[0] + u[0] * a + v[0] * b + n[0] * c, o[1] + u[1] * a + v[1] * b + n[1] * c, o[2] + u[2] * a + v[2] * b + n[2] * c,
];

/** Fills a rectangle with folded cells. `u` cross `v` must point out of the surface. */
export function foldedFace(
  m: PaperMesh, o: P3, u: P3, v: P3, w: number, h: number, style: Style, cell: number, relief: number,
  color: (i: number, j: number, k: number) => Rgb, t: Trait = {},
): void {
  const n: P3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const nu = style === 'flat' ? 1 : Math.max(1, Math.round(w / cell));
  const nv = style === 'flat' || style === 'pleat' ? 1 : Math.max(1, Math.round(h / cell));
  const du = w / nu, dv = h / nv;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const at = (a: number, b: number, c = 0): P3 => add(o, u, (i + a) * du, v, (j + b) * dv, n, c);
      if (style === 'flat') m.quad(at(0, 0), at(1, 0), at(1, 1), at(0, 1), color(i, j, 0), t);
      else if (style === 'pleat') {
        m.quad(at(0, 0), at(0.5, 0, relief), at(0.5, 1, relief), at(0, 1), color(i, j, 0), t);
        m.quad(at(0.5, 0, relief), at(1, 0), at(1, 1), at(0.5, 1, relief), color(i, j, 1), t);
      } else if (style === 'diag') {
        if ((i + j) % 2) m.tri(at(0, 0), at(1, 0), at(1, 1), color(i, j, 0), 7, t).tri(at(0, 0), at(1, 1), at(0, 1), color(i, j, 1), 7, t);
        else m.tri(at(0, 0), at(1, 0), at(0, 1), color(i, j, 0), 7, t).tri(at(1, 0), at(1, 1), at(0, 1), color(i, j, 1), 7, t);
      } else {
        const c = at(0.5, 0.5, relief);
        m.tri(at(0, 0), at(1, 0), c, color(i, j, 0), 7, t).tri(at(1, 0), at(1, 1), c, color(i, j, 1), 7, t)
          .tri(at(1, 1), at(0, 1), c, color(i, j, 2), 7, t).tri(at(0, 1), at(0, 0), c, color(i, j, 3), 7, t);
      }
    }
  }
}

export interface Face { o: P3; u: P3; v: P3; w: number; h: number; side: 'top' | 'bottom' | 'x' | 'z' }

export function boxFaces(sx: number, sy: number, sz: number): Face[] {
  const x = sx / 2, y = sy / 2, z = sz / 2;
  return [
    { o: [-x, y, z], u: [1, 0, 0], v: [0, 0, -1], w: sx, h: sz, side: 'top' },
    { o: [-x, -y, -z], u: [1, 0, 0], v: [0, 0, 1], w: sx, h: sz, side: 'bottom' },
    { o: [-x, -y, z], u: [1, 0, 0], v: [0, 1, 0], w: sx, h: sy, side: 'z' },
    { o: [x, -y, -z], u: [-1, 0, 0], v: [0, 1, 0], w: sx, h: sy, side: 'z' },
    { o: [x, -y, z], u: [0, 0, -1], v: [0, 1, 0], w: sz, h: sy, side: 'x' },
    { o: [-x, -y, -z], u: [0, 0, 1], v: [0, 1, 0], w: sz, h: sy, side: 'x' },
  ];
}
