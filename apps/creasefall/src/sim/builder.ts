import type { HousePlan, PieceLook, Prop, PropKind, Spot, StaticPiece, Surface, Terrain, Warm } from './types.ts';

const SURFACE_OF: Record<PieceLook, Surface> = {
  panel: 'paper', card: 'card', stack: 'paper', envelope: 'paper', ruler: 'card', foil: 'foil',
  vellum: 'vellum', post: 'card', crate: 'card', counter: 'card', roof: 'paper', base: 'card', hidden: 'card',
  wall: 'paper', floor: 'card', cabinet: 'foil', drawer: 'foil', flute: 'card', lantern: 'vellum', staple: 'foil', pad: 'paper',
  pencil: 'card', eraser: 'paper', pleat: 'pleat', plank: 'card', tower: 'paper', tape: 'paper',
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
  readonly props: Prop[] = [];
  readonly spots: Spot[] = [];
  readonly warm: Warm[] = [];
  readonly houses: HousePlan[] = [];
  /** Where the next pieces go: everything inside `at` is placed and turned as one. */
  private frame = { x: 0, y: 0, z: 0, ry: 0, c: 1, s: 0 };

  at(x: number, y: number, z: number, ry: number, build: () => void): void {
    const was = this.frame, p = this.world(x, z), turned = was.ry + ry;
    this.frame = { x: p[0], y: was.y + y, z: p[1], ry: turned, c: Math.cos(turned), s: Math.sin(turned) };
    build();
    this.frame = was;
  }

  /** A local point in world coordinates. */
  world(x: number, z: number): [number, number] {
    const f = this.frame;
    return [f.x + x * f.c + z * f.s, f.z + z * f.c - x * f.s];
  }

  get yaw(): number { return this.frame.ry; }
  get height(): number { return this.frame.y; }

  prop(kind: PropKind, x: number, y: number, z: number, ry = 0, s = 1, tint = 0): void {
    const [wx, wz] = this.world(x, z);
    this.props.push({ kind, x: wx, y: this.frame.y + y, z: wz, ry: this.frame.ry + ry, s, tint });
  }

  /** Somewhere for loot to lie, or for an envelope to stand. */
  loot(x: number, y: number, z: number, envelope = false, yaw = 0): void {
    const [wx, wz] = this.world(x, z);
    this.spots.push({ x: wx, y: this.frame.y + y, z: wz, yaw: this.frame.ry + yaw, envelope });
  }

  /** A local point in the world, height included. */
  point(x: number, y: number, z: number): { x: number; y: number; z: number } {
    const [wx, wz] = this.world(x, z);
    return { x: wx, y: this.frame.y + y, z: wz };
  }

  heat(x: number, y: number, z: number, radius: number, height: number): void {
    const [wx, wz] = this.world(x, z);
    this.warm.push({ x: wx, y: this.frame.y + y, z: wz, radius, height });
  }

  private add(shape: StaticPiece['shape'], look: PieceLook, x: number, y: number, z: number, sx: number, sy: number, sz: number, o: PieceOptions): StaticPiece {
    const [wx, wz] = this.world(x, z);
    const piece: StaticPiece = {
      shape, look, surface: o.surface ?? SURFACE_OF[look],
      x: wx, y: this.frame.y + y + sy / 2, z: wz, rx: o.rx ?? 0, ry: (o.ry ?? 0) + this.frame.ry, rz: o.rz ?? 0, sx, sy, sz,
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

/** Exact height of the folded ground: finds the triangle a point stands on instead of asking the smooth shape behind it. */
export function groundHeight(t: Terrain, bounds: { x0: number; z0: number; x1: number; z1: number }, cell: number): (x: number, z: number) => number {
  const nx = Math.ceil((bounds.x1 - bounds.x0) / cell), nz = Math.ceil((bounds.z1 - bounds.z0) / cell);
  const { vertices: v, indices } = t;
  /** Height on one triangle, or NaN beside it. */
  const on = (n: number, x: number, z: number): number => {
    const a = indices[n]! * 3, b = indices[n + 1]! * 3, c = indices[n + 2]! * 3;
    const ax = v[a]!, az = v[a + 2]!, bx = v[b]! - ax, bz = v[b + 2]! - az, cx = v[c]! - ax, cz = v[c + 2]! - az;
    const det = bx * cz - cx * bz, px = x - ax, pz = z - az;
    const s = (px * cz - cx * pz) / det, u = (bx * pz - px * bz) / det;
    return s < -1e-6 || u < -1e-6 || s + u > 1 + 1e-6 ? NaN : v[a + 1]! + s * (v[b + 1]! - v[a + 1]!) + u * (v[c + 1]! - v[a + 1]!);
  };
  // The own square first; jitter can hand the point to a neighbour.
  const order: ReadonlyArray<readonly [number, number]> = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]];
  return (px, pz) => {
    const x = Math.min(bounds.x1 - 0.01, Math.max(bounds.x0 + 0.01, px)), z = Math.min(bounds.z1 - 0.01, Math.max(bounds.z0 + 0.01, pz));
    const i = Math.floor((x - bounds.x0) / cell), j = Math.floor((z - bounds.z0) / cell);
    for (const [di, dj] of order) {
      const c = i + di, r = j + dj;
      if (c < 0 || r < 0 || c >= nx || r >= nz) continue;
      const n = (r * nx + c) * 6;
      let h = on(n, x, z);
      if (Number.isNaN(h)) h = on(n + 3, x, z);
      if (!Number.isNaN(h)) return h;
    }
    return v[(j * (nx + 1) + i) * 3 + 1]!;
  };
}
