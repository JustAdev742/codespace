import { TAU } from '../../core/math.ts';
import { Rng, makeNoise2 } from '../../core/rng.ts';
import { LevelBuilder, buildTerrain, groundHeight } from '../builder.ts';
import type { Level, Surface } from '../types.ts';
import { islandHeight, roadDistance } from './ground.ts';
import { corrugate, harbor, lanternRow, lighthouse, marsh, orchard, quarry, roost, theIndex } from './landmarks.ts';
import { crates, deck, house, pencil, shed } from './parts.ts';
import { BRIDGES, EXTENT, HILLS, LANDMARKS, LIGHTHOUSE, ORCHARD, SITES, placeAt } from './plan.ts';

/** Width of a facet of ground. */
export const GROUND_CELL = 5;
const bounds = { x0: -EXTENT, z0: -EXTENT, x1: EXTENT, z1: EXTENT };
const meadow = makeNoise2(515), woods = makeNoise2(2718);

/** Grass long and dry enough to carry fire: the orchard, and meadows between the places. */
export function islandDry(x: number, z: number, h: number): boolean {
  if (h < 2.4 || h > 46) return false;
  const orchardD = Math.hypot(x - ORCHARD.x, z - ORCHARD.z);
  if (orchardD < 74) return true;
  const n = meadow(x / 48, z / 48) + meadow(x / 13, z / 13) * 0.28;
  if (n < 0.06) return false;
  for (const l of LANDMARKS) if (l.id !== 'orchard' && l.id !== 'roost' && Math.hypot(x - l.x, z - l.z) < l.radius * 0.72) return false;
  return roadDistance(x, z) > 2.6;
}

const slopeAt = (x: number, z: number): number => { const h = islandHeight(x, z); return Math.hypot(islandHeight(x + 1.5, z) - h, islandHeight(x, z + 1.5) - h) / 1.5; };

/** Whether nature may put something here: not on a track, in a yard, or on somebody's roof. */
function free(x: number, z: number, room: number): boolean {
  if (Math.hypot(x, z) < 60) return false;
  for (const l of LANDMARKS) {
    const d = Math.hypot(x - l.x, z - l.z);
    if (l.id === 'roost' ? d < 24 : d < (l.id === 'index' ? 94 : l.id === 'harbor' ? 82 : 74)) return false;
  }
  for (const s of SITES) if (Math.hypot(x - s.x, z - s.z) < 13 + room) return false;
  for (const k of HILLS) if (Math.hypot(x - k.x, z - k.z) < k.flat + room) return false;
  for (const b of BRIDGES) for (const [bx, bz] of [b.a, b.b]) if (Math.hypot(x - bx, z - bz) < 7 + room) return false;
  return roadDistance(x, z) > 3 + room;
}

function site(b: LevelBuilder, kind: (typeof SITES)[number]['kind'], n: number): void {
  const t = n % 3;
  switch (kind) {
    case 'cottage':
      house(b, { w: 8, d: 7.5, storeys: 1 + (n % 2), tint: t, roofTint: (t + 1) % 3, loot: 1, envelope: true, back: true, deep: 2.4 });
      b.box('envelope', -7, -0.4, 4.5, 4.6, 1.7, 0.4, { tint: 1, ry: 0.2 }); b.loot(6.2, 0.05, 3); crates(b, 7, -3.5, 2, n);
      break;
    case 'farm':
      house(b, { w: 9.5, d: 7.5, storeys: 2, tint: t, roofTint: t, loot: 1, envelope: true, back: true, deep: 2.6 });
      b.at(-1, -0.1, -10.5, Math.PI * 0.03, () => { shed(b, 6, 4.2, t); b.loot(1.6, 0.1, 0.2); b.loot(-1.6, 0.1, -0.8, n % 2 === 0); });
      b.box('stack', 9, -0.3, 6, 3, 1.5, 2, { tint: n % 6 });
      break;
    case 'camp':
      for (const [x, z, ry] of [[-4.5, -2, 0.5], [4.6, -2.6, -0.6]] as const) b.at(x, 0, z, ry, () => { for (const s of [-1, 1]) b.box('roof', s * 1.15, 0.9, 0, 0.14, 3, 4.4, { rz: s * 0.72, tint: (n + (s + 1) / 2) % 3 }); b.loot(0, 0.06, 0); });
      b.box('pencil', 0, -0.2, 4, 0.7, 0.7, 4.4, { ry: 1.5, tint: t }); crates(b, 0.4, -7, 3, n); b.loot(2.6, 0.05, 3); b.loot(0, 0.05, 1, true, Math.PI);
      break;
    case 'depot':
      for (const [x, z, h] of [[-5, -3, 2.6], [0, -5, 1.3], [5.4, -1, 2.2], [-3, 5, 1.2]] as const) b.box('stack', x, -0.4, z, 4.2, h + 0.4, 2.8, { ry: x * 0.12, tint: Math.abs(x + n) % 6 });
      b.box('tape', 4, -0.3, 6, 2.6, 2.9, 1.2, { ry: 0.5, tint: t });
      crates(b, 0, 1, 4, n); b.loot(0, 0.94, -5, true); b.loot(5.4, 1.84, -1); b.loot(-6.4, 0.05, 1.4); b.loot(2.4, 0.05, -2.2);
      break;
    case 'watch':
      for (const [x, z] of [[-2.6, -2.6], [2.6, -2.6], [-2.6, 2.6], [2.6, 2.6]] as const) b.cylinder('pencil', x, -2, z, 0.55, 9.4, { tint: (n + (x > 0 ? 1 : 0)) % 3 });
      b.box('floor', 0, 6.2, 0, 7, 0.24, 7, { tint: 1 });
      for (const s of [-1, 1]) { b.box('wall', s * 3.4, 6.44, 0, 0.2, 0.95, 7, { tint: t }); b.box('wall', 0, 6.44, -3.4 * s, s > 0 ? 6.6 : 0.01, 0.95, 0.2, { tint: t }); }
      b.box('roof', 0, 9.3, 0, 8.4, 0.18, 8.4, { tint: t }); for (const [x, z] of [[-3, -3], [3, 3]] as const) b.box('post', x, 6.4, z, 0.3, 3, 0.3, { tint: 1 });
      b.box('floor', 7, 3, 1.8, 3.6, 0.24, 3.4, { tint: 1 });
      b.wedge('plank', 7, 0, 6.3, 2.4, 3.24, 5.6, { tint: 0 }); b.wedge('plank', 4.2, 3.24, 0.2, 2, 3.2, 3.6, { ry: Math.PI / 2, tint: 0 });
      b.loot(-1.6, 6.5, -1.6, true, 0.6); b.loot(1.4, 6.5, -1.4); b.loot(-1.8, 0.05, 1); b.loot(7.6, 3.3, 1.2);
      break;
    case 'ruin':
      b.wall('wall', -6, -4, 5, -4, -0.6, 3.4, 0.3, [{ from: 3, to: 5.4, bottom: 0.6, top: 3 }], { tint: t });
      b.wall('wall', -6, -4, -6, 4.5, -0.6, 2.5, 0.3, [{ from: 5.5, to: 8, bottom: 0, top: 2.5 }], { tint: t });
      b.box('wall', 5, -0.6, -1.4, 0.3, 1.9, 5, { tint: t }); b.box('wall', 1.6, -0.6, 4.6, 4.4, 1.7, 0.3, { tint: t });
      b.box('floor', 0.8, -0.5, 7.6, 3.6, 0.6, 2.6, { rx: 0.12, tint: t }); crates(b, 2.6, -1.6, 3, n);
      b.loot(-4.4, 0.05, -2.4, true); b.loot(0, 0.05, 1.4); b.loot(-1, 0.05, 6);
      break;
    case 'desk':
      // Somebody very large was working here.
      pencil(b, -3.4, -0.1, 0, 12, 0.35, t); b.box('eraser', 4.4, -0.3, -3, 4.6, 2.2, 2.4, { ry: 0.5, tint: 0 });
      b.box('tape', 3, -0.3, 4.6, 3.4, 3.6, 1.6, { ry: -0.4, tint: t }); b.box('ruler', 0.6, 0.66, -6.4, 1.6, 0.16, 9, { rx: 0.17, ry: 1.2, tint: 0 });
      b.box('staple', -7, -0.2, -4, 3.6, 1.1, 1.1, { ry: 0.8, tint: 0 });
      b.loot(1, 0.05, 1, true, 0.4); b.loot(4.4, 1.94, -3); b.loot(-5.4, 0.05, 3.4); b.loot(0.4, 0.05, -4);
  }
}

/** Two pencils and a board. What is written on it is drawn by whoever draws the island: `tint` is the place. */
function signpost(b: LevelBuilder, x: number, y: number, z: number, ry: number, place: number): void {
  b.at(x, y, z, ry, () => {
    for (const s of [-1, 1]) b.cylinder('pencil', s * 3.7, -1, 0, 0.4, 5, { tint: place % 3 });
    b.box('wall', 0, 2, 0, 7, 1.5, 0.2, { tint: 1 });
    b.prop('sign', 0, 2, 0, 0, 1, place);
  });
}

/** The whole archipelago. Always the same: what changes from match to match is the loot, the wind and the last hill. */
export function buildIsland(): Level {
  const b = new LevelBuilder(), rng = new Rng(20_31), fold = makeNoise2(33);
  const terrain = buildTerrain(islandHeight, bounds, GROUND_CELL, (i, j) => [fold(i * 1.7 + 0.5, j * 1.3) * 0.27, fold(i * 1.1 + 31.5, j * 1.9 + 8) * 0.27]);
  const heightAt = groundHeight(terrain, bounds, GROUND_CELL);

  lighthouse(b); harbor(b); theIndex(b); orchard(b); marsh(b); lanternRow(b); quarry(b); corrugate(b); roost(b);

  const bridges: NonNullable<Level['bridges']> = BRIDGES.map((r) => ({ a: { x: r.a[0], y: Math.max(0.9, heightAt(...r.a)) + 0.12, z: r.a[1] }, b: { x: r.b[0], y: Math.max(0.9, heightAt(...r.b)) + 0.12, z: r.b[1] } }));
  for (const r of BRIDGES) {
    const [ax, az] = r.a, [bx, bz] = r.b, y0 = Math.max(0.9, heightAt(ax, az)) + 0.12, y1 = Math.max(0.9, heightAt(bx, bz)) + 0.12;
    b.at((ax + bx) / 2, 0, (az + bz) / 2, Math.atan2(bx - ax, bz - az), () => deck(b, Math.hypot(bx - ax, bz - az), r.width, y0, y1, 1.6));
  }
  SITES.forEach((s, n) => b.at(s.x, heightAt(s.x, s.z) + 0.02, s.z, s.turn, () => site(b, s.kind, n)));

  // Something to stand on, and to shelter behind, on every last hill.
  for (const k of HILLS.slice(1)) b.at(k.x, heightAt(k.x, k.z), k.z, k.x, () => {
    b.box('stack', 3.4, -0.5, 1.2, 3, 1.6, 2, { tint: 2 }); b.box('eraser', -4, -0.5, -3, 2.8, 1.7, 1.5, { ry: 0.7, tint: 1 }); b.box('envelope', -1, -0.5, 5.2, 4.4, 1.9, 0.4, { ry: 0.3, tint: 0 });
    b.loot(0.6, 0.05, -0.4, true); b.loot(-2.6, 0.05, 1.4);
  });

  // Woods in clumps, single trees and rocks between them.
  for (let gz = -EXTENT + 40; gz < EXTENT - 40; gz += 13) for (let gx = -EXTENT + 40; gx < EXTENT - 40; gx += 13) {
    const x = gx + rng.range(0, 12), z = gz + rng.range(0, 12), pick = rng.next(), size = rng.next(), spin = rng.range(0, TAU), tint = rng.int(3);
    const wood = woods(x / 62, z / 62) + woods(x / 21, z / 21) * 0.35;
    const chance = wood > 0.2 ? 0.8 : wood > 0 ? 0.24 : 0.07;
    if (pick > chance + 0.1) continue;
    const h = heightAt(x, z);
    if (h < 1.9 || h > 52 || !free(x, z, 1) || slopeAt(x, z) > 0.75) continue;
    if (pick < chance) {
      const kind = h < 5 || meadow(x / 90, z / 90) > 0.25 ? 'fan' : 'pine', s = 1.15 + size * 0.75;
      b.prop(kind, x, h - 0.1, z, spin, s, tint);
      b.cylinder('hidden', x, h - 1, z, 0.36 * s, 4 * s);
    } else {
      const s = 0.8 + size * 1.7;
      b.prop('rock', x, h - 0.15, z, spin, s, tint);
      b.cylinder('hidden', x, h - 1, z, 1.55 * s, 1 + 0.68 * s, { surface: 'paper' });
    }
  }
  // Things left lying about, so that open ground is never empty for long.
  for (let gz = -EXTENT + 60; gz < EXTENT - 60; gz += 31) for (let gx = -EXTENT + 60; gx < EXTENT - 60; gx += 31) {
    const x = gx + rng.range(0, 26), z = gz + rng.range(0, 26), what = rng.int(6), ry = rng.range(0, TAU), tint = rng.int(3), keep = rng.next(), item = rng.next();
    const h = heightAt(x, z);
    if (keep > 0.62 || h < 1.6 || !free(x, z, 3) || slopeAt(x, z) > 0.5) continue;
    b.at(x, h - 0.35, z, ry, () => {
      if (what === 0) b.box('eraser', 0, 0, 0, 2.8, 1.8, 1.5, { tint: tint % 2 });
      else if (what === 1) pencil(b, 0, 0, 0, 7, 0, tint);
      else if (what === 2) b.box('stack', 0, 0, 0, 3.2, 1.7, 2.1, { tint: tint * 2 });
      else if (what === 3) b.box('envelope', 0, 0, 0, 4.4, 2.1, 0.45, { tint });
      else if (what === 4) b.box('tape', 0, 0, 0, 2.6, 2.8, 1.2, { tint });
      else crates(b, 0, 0, 3, tint + 3);
      if (item < 0.3) b.loot(0, 0.4, 2.2);
    });
  }

  // A name board for every place, beside the way in from the lagoon.
  for (const l of LANDMARKS) {
    const home = Math.atan2(-l.z, -l.x);
    let best: { x: number; z: number; ry: number } | null = null, bestCost = Infinity;
    for (let k = 0; k < 220; k++) {
      const a = home + ((k % 22) - 10.5) * 0.09, r = l.radius * (0.74 + Math.floor(k / 22) * 0.06), x = l.x + Math.cos(a) * r, z = l.z + Math.sin(a) * r, road = roadDistance(x, z);
      if (road < 5.5 || heightAt(x, z) < 2 || slopeAt(x, z) > 0.22) continue;
      if (b.pieces.some((p) => p.collide && Math.hypot(p.x - x, p.z - z) < 5.5 + Math.max(p.sx, p.sz) / 2)) continue;
      const cost = Math.abs(road - 7.5) + Math.abs(a - home) * 6;
      if (cost < bestCost) { bestCost = cost; best = { x, z, ry: Math.atan2(-x, -z) }; }
    }
    if (best) signpost(b, best.x, heightAt(best.x, best.z), best.z, best.ry, LANDMARKS.indexOf(l));
  }

  const surfaceAt = (x: number, z: number): Surface => (islandDry(x, z, heightAt(x, z)) ? 'grass' : 'paper');
  return {
    name: 'The Archipelago', inkLevel: 0, foldBase: 0,
    terrain, pieces: b.pieces, props: b.props, spots: b.spots, warm: b.warm, houses: b.houses, bridges,
    spawn: { x: LIGHTHOUSE.x, y: LIGHTHOUSE.cap, z: LIGHTHOUSE.z, yaw: 0 },
    surfaceAt, heightAt, dryAt: (x, z) => islandDry(x, z, heightAt(x, z)), bounds,
  };
}

export { placeAt };
