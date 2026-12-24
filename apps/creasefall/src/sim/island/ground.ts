import { clamp01, lerp, smoothstep } from '../../core/math.ts';
import { makeNoise2 } from '../../core/rng.ts';
import { CHANNELS, CORRUGATE, EXTENT, HARBOR, HILLS, INDEX, LANTERNS, LIGHTHOUSE, MARSH, ORCHARD, QUARRY, ROADS, SITES, TERRACES, pathDistance, turn } from './plan.ts';

const broad = makeNoise2(4071), fine = makeNoise2(911), coast = makeNoise2(77);
const SEABED = -4.6;

/** Flattens towards `to` inside `r`, with an even bank of `edge` metres around it. */
const level = (h: number, to: number, d: number, r: number, edge: number): number => (d > r + edge ? h : lerp(to, h, smoothstep(r, r + edge, d)));
const near = (x: number, z: number, cx: number, cz: number, r: number): boolean => Math.abs(x - cx) < r && Math.abs(z - cz) < r;

/** Land before anyone built on it: the ring, its straits, and the eight hills. */
function wild(x: number, z: number): number {
  const r = Math.hypot(x, z) || 1, cx = x / r, cz = z / r;
  // Headlands and bays: each island keeps its own outline.
  const outer = 430 + coast(cx * 2.3 + 9, cz * 2.3) * 46 + coast(cx * 5.6, cz * 5.6 + 3) * 26 + coast(x / 34, z / 34) * 16;
  const inner = 92 + coast(cx * 3 + 40, cz * 3) * 20 + coast(x / 26 + 7, z / 26) * 9;
  const shore = Math.min((outer - r) / 62, (r - inner) / 40);
  const inland = smoothstep(0, 1, clamp01(Math.min((outer - r) / 150, (r - inner) / 110)));
  // A beach that shelves evenly, then rolling ground behind it.
  let h = SEABED + (3.4 - SEABED) * smoothstep(-0.55, 0.62, shore);
  h += inland * (6.4 + broad(x / 78, z / 78) * 6.6 + broad(x / 35 + 60, z / 35) * 3.1);
  h += smoothstep(0, 0.4, shore) * fine(x / 12, z / 12) * 0.55;
  for (const c of CHANNELS) {
    const d = pathDistance(c.path, x, z) + coast(x / 44 + 3, z / 44) * 9 + coast(x / 17, z / 17) * 3;
    if (d < c.half + 24) h = lerp(Math.min(h, -2.3), h, smoothstep(c.half * 0.55, c.half + 24, d));
  }
  for (const i of ISLETS) {
    if (!near(x, z, i[0], i[1], i[2] * 1.7)) continue;
    const d = Math.hypot(x - i[0], z - i[1]) * (1 + coast(x / 13, z / 13) * 0.3);
    h = Math.max(h, lerp(i[3], SEABED, smoothstep(i[2] * 0.3, i[2] * 1.25, d)));
  }
  for (const k of HILLS) {
    if (!near(x, z, k.x, k.z, k.radius * 1.35)) continue;
    const dx = x - k.x, dz = z - k.z, far = Math.hypot(dx, dz), peak = k.near === 'roost', a = Math.atan2(dz, dx);
    // Spurs and hollows: no hill is round, but every top is.
    const bend = smoothstep(k.flat, k.radius * 0.6, far);
    const d = far * (1 + bend * (coast(Math.cos(a) * 1.7 + k.x, Math.sin(a) * 1.7 + k.z) * 0.26 + coast(Math.cos(a) * 4 + k.z, Math.sin(a) * 4) * 0.09));
    if (d >= k.radius) continue;
    const t = clamp01((d - k.flat) / (k.radius - k.flat));
    // The peak is pleated like a fan; the others are plain folds.
    const pleat = peak ? Math.abs(((a * 9) / Math.PI + 18) % 2 - 1) * 5.6 * Math.sin(Math.PI * t) : fine(x / 14, z / 14) * 1.2 * Math.sin(Math.PI * t);
    const shape = peak ? (1 - t) ** 1.18 : 0.5 + 0.5 * Math.cos(Math.PI * t);
    h = Math.max(h, 0) < k.height ? Math.max(h, lerp(Math.max(h, SEABED * t), k.height, shape) + pleat) : h;
  }
  return h;
}

/** Little islands off the coast and in the lagoon: x, z, radius, height. */
const ISLETS: ReadonlyArray<readonly [number, number, number, number]> = [
  [-46, -42, 9, 2.6], [50, 40, 11, 3], [44, -48, 8, 2.2], [-54, 46, 10, 2.8],
  [-190, -452, 20, 7], [150, -466, 17, 6], [486, -186, 18, 7], [470, 208, 21, 8], [-90, 462, 16, 6], [-452, 330, 19, 7], [-478, 150, 15, 5], [120, 474, 14, 5],
];

const siteHeights = SITES.map((s) => Math.max(1.6, wild(s.x, s.z)));

/** Height of the ground that everything stands on. */
export function islandHeight(x: number, z: number): number {
  let h = wild(x, z);

  // Tracks are worn a little smoother than the land beside them.
  if (h > 1) {
    for (let i = 0; i < SITES.length; i++) {
      const s = SITES[i]!;
      if (near(x, z, s.x, s.z, 24)) h = level(h, siteHeights[i]!, Math.hypot(x - s.x, z - s.z), 11, 12);
    }
  }

  if (near(x, z, HILLS[0]!.x, HILLS[0]!.z, 110)) for (const t of TERRACES) {
    const tx = HILLS[0]!.x + Math.cos(t.angle) * t.r, tz = HILLS[0]!.z + Math.sin(t.angle) * t.r;
    h = level(h, t.h, Math.hypot(x - tx, z - tz), t.size, 7);
  }

  // The Index: a straight canyon through a table of land, open at both ends.
  if (near(x, z, INDEX.x, INDEX.z, 130)) {
    const [u, v] = turn(x - INDEX.x, z - INDEX.z, -INDEX.ry), a = Math.abs(u);
    const table = smoothstep(82, 52, a) * smoothstep(INDEX.length + 20, INDEX.length - 14, Math.abs(v));
    h = lerp(h, INDEX.rim, table);
    const cut = smoothstep(INDEX.half + 5, INDEX.half - 1, a) * smoothstep(INDEX.length + 34, INDEX.length + 6, Math.abs(v));
    h = lerp(h, INDEX.floor, cut);
    // Two side gullies lead from the floor to the table.
    for (const [gv, side] of [[-22, 1], [24, -1]] as const) {
      const along = u * side;
      if (along > INDEX.half - 2 && along < 48) h = lerp(lerp(INDEX.floor, INDEX.rim, clamp01((along - INDEX.half) / 32)), h, smoothstep(3.6, 7.4, Math.abs(v - gv)));
    }
  }

  // Staple Quarry: two benches down to a floor that floods early, with ramps on opposite sides.
  if (near(x, z, QUARRY.x, QUARRY.z, 90)) {
    const dx = x - QUARRY.x, dz = z - QUARRY.z, d = Math.hypot(dx, dz) + fine(x / 15, z / 15) * 1.6, a = Math.atan2(dz, dx);
    const Q = QUARRY;
    let pit = lerp(Q.floor, Q.ledge, smoothstep(Q.r0, Q.r0 + 4, d));
    pit = lerp(pit, Q.rim, smoothstep(Q.r1, Q.r1 + 5, d));
    const ramp = (at: number): number => smoothstep(0.24, 0.13, Math.abs(Math.atan2(Math.sin(a - at), Math.cos(a - at))));
    const slope = Q.floor + (Q.rim - Q.floor) * clamp01((d - 14) / (Q.r1 + 8 - 14));
    pit = lerp(pit, slope, Math.max(ramp(2.6), ramp(-0.7)));
    h = lerp(pit, h, smoothstep(Q.r2, Q.r2 + 20, d));
  }

  // Pleat Harbor: a flat quay that drops straight into the sea.
  if (near(x, z, HARBOR.x, HARBOR.z, 130)) {
    const [u, v] = turn(x - HARBOR.x, z - HARBOR.z, -HARBOR.ry);
    if (Math.abs(u) < 92 && v > -62) {
      const side = smoothstep(92, 66, Math.abs(u)) * smoothstep(-62, -40, v);
      h = lerp(h, v < 44 ? HARBOR.quay : lerp(HARBOR.quay, SEABED, smoothstep(44, 51, v)), side);
    }
  }

  // Corrugate: one level yard.
  if (near(x, z, CORRUGATE.x, CORRUGATE.z, 110)) {
    const [u, v] = turn(x - CORRUGATE.x, z - CORRUGATE.z, -CORRUGATE.ry);
    const d = Math.max(Math.abs(u) - 50, Math.abs(v) - 44, 0);
    h = level(h, CORRUGATE.floor, d, 4, 24);
  }

  // Lantern Row: a street on a low saddle.
  if (near(x, z, LANTERNS.x, LANTERNS.z, 90)) {
    const [u, v] = turn(x - LANTERNS.x, z - LANTERNS.z, -LANTERNS.ry);
    h = level(h, LANTERNS.street, Math.max(Math.abs(u) - 22, Math.abs(v) - 44, 0), 3, 22);
  }

  // Blotter Marsh: ground that is only just ground.
  if (near(x, z, MARSH.x, MARSH.z, 110)) {
    const d = Math.hypot(x - MARSH.x, z - MARSH.z), pools = broad(x / 13 + 5, z / 13) * 1.25 + fine(x / 6, z / 6) * 0.28;
    h = level(h, MARSH.floor + pools, d, 58, 34);
  }

  // Origami Orchard: three broad terraces, stepped like a stage.
  if (near(x, z, ORCHARD.x, ORCHARD.z, 120)) {
    const [u, v] = turn(x - ORCHARD.x, z - ORCHARD.z, -ORCHARD.ry);
    const step = (t: number): number => smoothstep(-2.4, 2.4, v - t);
    const stage = ORCHARD.floor + 4.4 - 4.4 * step(-20) - 4 * step(22);
    h = level(h, stage + 0.3 * fine(x / 9, z / 9), Math.max(Math.abs(u) - 48, Math.abs(v) - 52, 0), 3, 26);
  }

  if (near(x, z, 0, 0, 46)) h = Math.max(h, level(SEABED, LIGHTHOUSE.rock + fine(x / 5, z / 5) * 0.5, Math.hypot(x, z), LIGHTHOUSE.radius, 13));
  // The last strip before the edge of the world is always deep.
  return lerp(h, Math.min(h, SEABED), smoothstep(EXTENT - 34, EXTENT - 6, Math.max(Math.abs(x), Math.abs(z))));
}

/** Distance to the nearest track. */
export const roadDistance = (x: number, z: number): number => { let d = Infinity; for (const r of ROADS) d = Math.min(d, pathDistance(r, x, z)); return d; };
