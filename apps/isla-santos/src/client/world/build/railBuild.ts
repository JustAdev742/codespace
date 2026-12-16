/**
 * Railway meshing for one streamed cell (pure, runs in the cell workers): ballast bed with
 * sloped shoulders, concrete sleepers (finest LOD only), steel rails, and on rail bridges /
 * viaducts a deck with parapets and piers; tunnels get the same shell as road tunnels.
 * Segments belong to the cell holding their midpoint; frames are mitred like road ribbons.
 *
 * The rail line's points are the rail-head height; the graded bed (terrain) is 0.6 m below.
 */
import type { RailLine } from '../../../shared/world/gen/roadTypes';
import type { WorldCell, WorldData } from '../../../shared/world/gen/world';
import { MeshBuilder, type MeshData } from './meshBuilder';
import { boxMesh, pushBox } from './roadBuild';

export const RAIL_MAX_LOD = 2;

/** Track centres (m from the line centre), gauge and component sizes. */
const TRACK = 2.1;
const GAUGE = 1.435;
const RAIL_H = 0.17;
const SLEEPER_STEP = 0.65;

interface F {
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  m: number;
}

const fa: F = { x: 0, y: 0, z: 0, tx: 1, tz: 0, m: 1 };
const fb: F = { x: 0, y: 0, z: 0, tx: 1, tz: 0, m: 1 };

/**
 * Rail meshes of a cell (`lod` ≥ 0; −1 for colliders only) and, with `physics`, collider boxes
 * for rail decks and piers (10 floats each).
 */
export function buildRail(world: WorldData, cell: WorldCell, lod: number, physics: boolean): { meshes: Record<string, MeshData | null>; boxes: number[] } {
  const ballast = new MeshBuilder({ normal: 3 }, 512);
  const steel = new MeshBuilder({ normal: 3 }, 512);
  const struct = new MeshBuilder({ normal: 3 }, 1024);
  const bN = ballast.slot('normal'), sN = steel.slot('normal'), cN = struct.slot('normal');
  const boxes: number[] = [];
  const ox = cell.x0, oz = cell.z0;
  const visual = lod >= 0;
  for (const R of world.roads.rails) {
    const p = R.pts;
    const n = p.length / 3;
    // Quick reject: does the line pass near the cell at all?
    if (!nearCell(R, cell)) continue;
    for (let i = 0; i < n - 1; i++) {
      const mx = (p[i * 3]! + p[i * 3 + 3]!) / 2, mz = (p[i * 3 + 2]! + p[i * 3 + 5]!) / 2;
      if (mx < cell.x0 || mx >= cell.x1 || mz < cell.z0 || mz >= cell.z1) continue;
      frame(R, i, fa);
      frame(R, i + 1, fb);
      const st = R.structure[i]!;
      if (visual) {
        // Ballast: top ±(TRACK + 1.6) at rail − 0.3, shoulders down to ±5 at the bed (rail − 0.6).
        const tw = TRACK + 1.6;
        strip(ballast, bN, ox, oz, fa, fb, -tw, tw, -0.3, -0.3);
        strip(ballast, bN, ox, oz, fa, fb, -5.2, -tw, st === 0 ? -0.75 : -0.6, -0.3);
        strip(ballast, bN, ox, oz, fa, fb, tw, 5.2, -0.3, st === 0 ? -0.75 : -0.6);
        for (const t of [-TRACK, TRACK]) {
          for (const r of [-GAUGE / 2, GAUGE / 2]) {
            const u = t + r;
            // Rail: two sides and the head.
            wall(steel, sN, ox, oz, fa, fb, u - 0.036, -RAIL_H, 0, -1);
            wall(steel, sN, ox, oz, fa, fb, u + 0.036, -RAIL_H, 0, 1);
            strip(steel, sN, ox, oz, fa, fb, u - 0.036, u + 0.036, 0, 0);
          }
        }
        if (lod === 0) {
          // Sleepers at a fixed arc-length pitch (phase carried along the line).
          const s0 = R.cum[i]!, s1 = R.cum[i + 1]!;
          let s = Math.ceil(s0 / SLEEPER_STEP) * SLEEPER_STEP;
          for (; s < s1; s += SLEEPER_STEP) {
            const t = (s - s0) / (s1 - s0);
            const x = fa.x + (fb.x - fa.x) * t, y = fa.y + (fb.y - fa.y) * t, z = fa.z + (fb.z - fa.z) * t;
            const yaw = Math.atan2(-fa.tz, fa.tx);
            for (const tr of [-TRACK, TRACK]) {
              boxMesh(struct, cN, x - fa.tz * tr - ox, y - RAIL_H - 0.09, z + fa.tx * tr - oz, 0.13, 0.09, 1.3, yaw);
            }
          }
        }
        if (st === 1 || st === 2) {
          // Deck slab sides, underside and parapets.
          for (const side of [-1, 1]) {
            wall(struct, cN, ox, oz, fa, fb, side * 6, -0.6, 0.6, -side);
            strip(struct, cN, ox, oz, fa, fb, side * 6, side * 6.4, 0.6, 0.6);
            wall(struct, cN, ox, oz, fa, fb, side * 6.4, -2.2, 0.6, side);
          }
          strip(struct, cN, ox, oz, fa, fb, 6.4, -6.4, -2.2, -2.2, true);
        } else if (st === 3) {
          for (const side of [-1, 1]) {
            wall(struct, cN, ox, oz, fa, fb, side * 6.5, -1, 6.5, -side);
          }
          strip(struct, cN, ox, oz, fa, fb, -6.5, 6.5, 6.5, 6.5, true);
        }
      }
      if (physics && (st === 1 || st === 2)) {
        const len = Math.hypot(fb.x - fa.x, fb.z - fa.z);
        const yaw = Math.atan2(-(fb.z - fa.z), fb.x - fa.x), pitch = Math.atan2(fb.y - fa.y, len);
        pushBox(boxes, (fa.x + fb.x) / 2 - ox, (fa.y + fb.y) / 2 - 1.1, (fa.z + fb.z) / 2 - oz, len / 2 + 0.1, 0.8, 6, yaw, pitch);
      }
    }
    if (visual || physics) railPiers(world, R, cell, struct, cN, boxes, visual, physics);
  }
  return { meshes: { ballast: ballast.finish(), steel: steel.finish(), railStruct: struct.finish() }, boxes };
}

function nearCell(R: RailLine, cell: WorldCell): boolean {
  const p = R.pts;
  for (let i = 0; i < p.length; i += 3 * 8) {
    const x = p[i]!, z = p[i + 2]!;
    if (x > cell.x0 - 60 && x < cell.x1 + 60 && z > cell.z0 - 60 && z < cell.z1 + 60) return true;
  }
  const L = p.length - 3;
  return p[L]! > cell.x0 - 60 && p[L]! < cell.x1 + 60 && p[L + 2]! > cell.z0 - 60 && p[L + 2]! < cell.z1 + 60;
}

function frame(R: RailLine, i: number, out: F): void {
  const p = R.pts;
  const n = p.length / 3;
  let dx = 0, dz = 0, sx = 1, sz = 0;
  if (i > 0) {
    const ax = p[i * 3]! - p[i * 3 - 3]!, az = p[i * 3 + 2]! - p[i * 3 - 1]!;
    const l = Math.hypot(ax, az) || 1;
    dx += ax / l;
    dz += az / l;
    sx = ax / l;
    sz = az / l;
  }
  if (i < n - 1) {
    const bx = p[i * 3 + 3]! - p[i * 3]!, bz = p[i * 3 + 5]! - p[i * 3 + 2]!;
    const l = Math.hypot(bx, bz) || 1;
    dx += bx / l;
    dz += bz / l;
    sx = bx / l;
    sz = bz / l;
  }
  const l = Math.hypot(dx, dz) || 1;
  out.tx = dx / l;
  out.tz = dz / l;
  out.m = 1 / Math.max(0.55, out.tx * sx + out.tz * sz || 1);
  out.x = p[i * 3]!;
  out.y = p[i * 3 + 1]!;
  out.z = p[i * 3 + 2]!;
}

const Q0 = [0, 0, 0], Q1 = [0, 0, 0], Q2 = [0, 0, 0], Q3 = [0, 0, 0];

function pt(f: F, u: number, dy: number, ox: number, oz: number, out: number[]): void {
  out[0] = f.x - f.tz * u * f.m - ox;
  out[1] = f.y + dy;
  out[2] = f.z + f.tx * u * f.m - oz;
}

/** Strip between offsets u0 (at height dy0) and u1 (at dy1); faces up unless `down`. */
function strip(B: MeshBuilder, nS: number, ox: number, oz: number, a: F, b: F, u0: number, u1: number, dy0: number, dy1: number, down = false): void {
  pt(a, u0, dy0, ox, oz, Q0);
  pt(a, u1, dy1, ox, oz, Q1);
  pt(b, u1, dy1, ox, oz, Q2);
  pt(b, u0, dy0, ox, oz, Q3);
  emit(B, nS, down ? -1 : 1, 0, 0);
}

/** Vertical wall at offset u from dy0 to dy1 facing side (±1 = right / left of the line). */
function wall(B: MeshBuilder, nS: number, ox: number, oz: number, a: F, b: F, u: number, dy0: number, dy1: number, side: number): void {
  pt(a, u, dy0, ox, oz, Q0);
  pt(b, u, dy0, ox, oz, Q1);
  pt(b, u, dy1, ox, oz, Q2);
  pt(a, u, dy1, ox, oz, Q3);
  emit(B, nS, 0, -a.tz * side, a.tx * side);
}

/** Emit Q0..Q3 with the winding whose normal agrees with (upSign) or the facing (fx, fz). */
function emit(B: MeshBuilder, nS: number, upSign: number, fx: number, fz: number): void {
  const ux = Q1[0]! - Q0[0]!, uy = Q1[1]! - Q0[1]!, uz = Q1[2]! - Q0[2]!;
  const vx = Q3[0]! - Q0[0]!, vy = Q3[1]! - Q0[1]!, vz = Q3[2]! - Q0[2]!;
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  nx /= l;
  ny /= l;
  nz /= l;
  const flip = upSign !== 0 ? ny * upSign < 0 : nx * fx + nz * fz < 0;
  if (flip) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const a = B.v(Q0[0]!, Q0[1]!, Q0[2]!), b = B.v(Q1[0]!, Q1[1]!, Q1[2]!), c = B.v(Q2[0]!, Q2[1]!, Q2[2]!), d = B.v(Q3[0]!, Q3[1]!, Q3[2]!);
  for (const v of [a, b, c, d]) B.set(nS, v, nx, ny, nz);
  if (flip) B.quad(a, d, c, b);
  else B.quad(a, b, c, d);
}

/** Piers under rail bridges and viaducts every 30 m, owned by position. */
function railPiers(world: WorldData, R: RailLine, cell: WorldCell, B: MeshBuilder, nS: number, boxes: number[], visual: boolean, physics: boolean): void {
  const p = R.pts;
  const n = p.length / 3;
  const step = 30;
  for (let i = 0; i < n - 1; i++) {
    const st = R.structure[i]!;
    if (st !== 1 && st !== 2) continue;
    const s0 = R.cum[i]!, s1 = R.cum[i + 1]!;
    const k0 = Math.ceil(s0 / step), k1 = Math.floor((s1 - 1e-6) / step);
    for (let k = k0; k <= k1; k++) {
      const t = (k * step - s0) / (s1 - s0);
      const x = p[i * 3]! + (p[i * 3 + 3]! - p[i * 3]!) * t, z = p[i * 3 + 2]! + (p[i * 3 + 5]! - p[i * 3 + 2]!) * t;
      if (x < cell.x0 || x >= cell.x1 || z < cell.z0 || z >= cell.z1) continue;
      const y = p[i * 3 + 1]! + (p[i * 3 + 4]! - p[i * 3 + 1]!) * t;
      const top = y - 2.2;
      let ground = world.groundHeight(x, z);
      const w = world.waterLevel(x, z);
      if (w !== null && ground < w) ground = Math.min(ground, w - 0.5);
      if (top - ground < 1.5) continue;
      const dx = p[i * 3 + 3]! - p[i * 3]!, dz = p[i * 3 + 5]! - p[i * 3 + 2]!;
      const yaw = Math.atan2(-dz, dx);
      const h = top - ground;
      if (visual) boxMesh(B, nS, x - cell.x0, ground + h / 2, z - cell.z0, 1.2, h / 2 + 0.2, 4.2, yaw);
      if (physics) pushBox(boxes, x - cell.x0, ground + h / 2, z - cell.z0, 1.2, h / 2 + 0.2, 4.2, yaw);
    }
  }
}
