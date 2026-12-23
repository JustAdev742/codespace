import type { PieceLook, StaticPiece, Surface, Terrain } from './types.ts';

const SURFACE_OF: Record<PieceLook, Surface> = {
  panel: 'paper', card: 'card', stack: 'paper', envelope: 'paper', ruler: 'card', foil: 'foil',
  vellum: 'vellum', post: 'card', crate: 'card', counter: 'card', roof: 'paper', base: 'card', hidden: 'card',
};

export interface PieceOptions {
  rx?: number; ry?: number; rz?: number;
  tint?: number;
  surface?: Surface;
  collide?: boolean;
}

export interface Opening { from: number; to: number; bottom: number; top: number }

/** Collects level pieces. Positions give the middle of the bottom face. */
export class LevelBuilder {
  readonly pieces: StaticPiece[] = [];

  private add(shape: StaticPiece['shape'], look: PieceLook, x: number, y: number, z: number, sx: number, sy: number, sz: number, o: PieceOptions): StaticPiece {
    const piece: StaticPiece = {
      shape, look, surface: o.surface ?? SURFACE_OF[look],
      x, y: y + sy / 2, z, rx: o.rx ?? 0, ry: o.ry ?? 0, rz: o.rz ?? 0, sx, sy, sz,
      tint: o.tint ?? 0, collide: o.collide ?? true,
    };
    this.pieces.push(piece);
    return piece;
  }

  box(look: PieceLook, x: number, y: number, z: number, sx: number, sy: number, sz: number, o: PieceOptions = {}): StaticPiece {
    return this.add('box', look, x, y, z, sx, sy, sz, o);
  }

  /** A ramp that rises towards local -Z. */
  wedge(look: PieceLook, x: number, y: number, z: number, sx: number, sy: number, sz: number, o: PieceOptions = {}): StaticPiece {
    return this.add('wedge', look, x, y, z, sx, sy, sz, o);
  }

  cylinder(look: PieceLook, x: number, y: number, z: number, d: number, h: number, o: PieceOptions = {}): StaticPiece {
    return this.add('cylinder', look, x, y, z, d, h, d, o);
  }

  /** A straight wall along X or Z with rectangular openings, measured from its low end. */
  wall(look: PieceLook, x0: number, z0: number, x1: number, z1: number, y: number, h: number, thick: number, openings: Opening[] = [], o: PieceOptions = {}): void {
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    const length = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    const ox = Math.min(x0, x1), oz = Math.min(z0, z1);
    const put = (a: number, b: number, lo: number, hi: number) => {
      if (b - a < 0.01 || hi - lo < 0.01) return;
      const mid = (a + b) / 2;
      if (alongX) this.box(look, ox + mid, y + lo, z0, b - a, hi - lo, thick, o);
      else this.box(look, x0, y + lo, oz + mid, thick, hi - lo, b - a, o);
    };
    let at = 0;
    for (const open of [...openings].sort((p, q) => p.from - q.from)) {
      put(at, open.from, 0, h);
      put(open.from, open.to, 0, open.bottom);
      put(open.from, open.to, open.top, h);
      at = open.to;
    }
    put(at, length, 0, h);
  }
}

/** Samples a height function on a jittered grid, so the ground folds in irregular facets. */
export function buildTerrain(
  heightAt: (x: number, z: number) => number,
  bounds: { x0: number; z0: number; x1: number; z1: number },
  cell: number,
  jitter: (i: number, j: number) => readonly [number, number],
): Terrain {
  const nx = Math.ceil((bounds.x1 - bounds.x0) / cell);
  const nz = Math.ceil((bounds.z1 - bounds.z0) / cell);
  const vertices = new Float32Array((nx + 1) * (nz + 1) * 3);
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const [jx, jz] = i === 0 || j === 0 || i === nx || j === nz ? [0, 0] : jitter(i, j);
      const x = bounds.x0 + (i + jx) * cell, z = bounds.z0 + (j + jz) * cell;
      const k = (j * (nx + 1) + i) * 3;
      vertices[k] = x;
      vertices[k + 1] = heightAt(x, z);
      vertices[k + 2] = z;
    }
  }
  const indices = new Uint32Array(nx * nz * 6);
  let n = 0;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      // Fold along whichever diagonal is shorter in height, so ridges stay crisp.
      const flat = Math.abs(vertices[a * 3 + 1]! - vertices[d * 3 + 1]!) <= Math.abs(vertices[b * 3 + 1]! - vertices[c * 3 + 1]!);
      const tris = flat ? [a, c, d, a, d, b] : [a, c, b, b, c, d];
      for (const t of tris) indices[n++] = t;
    }
  }
  return { vertices, indices };
}
