// Nest layouts: the stealth levels. Each nest is a ~100 m site with a patchwork floor of
// crisp colour zones (the camouflage puzzle), cover that blocks sight, egg clutches, and the
// posts and patrol routes the bird gang uses.
import { hexToRgb } from './colors.js';
import { SURF } from './surfaces.js';
import { TAU, clamp, lerp } from './math.js';

/** Gang identity: palette of floor colours, cover set and flavour. */
export const GANGS = {
  magpie: {
    name: 'The Glitter Magpies',
    blurb: 'Hoarders of anything shiny. Easily distracted, quick to squawk.',
    feather: hexToRgb('#23262E'), accent: hexToRgb('#3FB6C8'),
    palette: [
      { c: hexToRgb('#B25F2E'), surf: SURF.SAND, name: 'rust' },
      { c: hexToRgb('#77808A'), surf: SURF.ROCK, name: 'gravel' },
      { c: hexToRgb('#3F6FA8'), surf: SURF.PLANK, name: 'tarp' },
      { c: hexToRgb('#9B6B40'), surf: SURF.PLANK, name: 'plank' },
    ],
    cover: ['scrap', 'wagon', 'crates', 'scrap', 'barrels', 'fence'],
  },
  vulture: {
    name: 'The Dust Vultures',
    blurb: 'Patient watchers of the canyon. They circle, and they wait.',
    feather: hexToRgb('#4A3B36'), accent: hexToRgb('#D94F3A'),
    palette: [
      { c: hexToRgb('#E9DFC8'), surf: SURF.SALT, name: 'bone' },
      { c: hexToRgb('#6B4A4E'), surf: SURF.ROCK, name: 'shadowrock' },
      { c: hexToRgb('#9A948C'), surf: SURF.SAND, name: 'ash' },
      { c: hexToRgb('#C8754A'), surf: SURF.SAND, name: 'reddust' },
    ],
    cover: ['boulder', 'ribcage', 'tent', 'boulder', 'cart', 'boulder'],
  },
  heron: {
    name: 'The Reedwater Herons',
    blurb: 'Still as posts, with a stare that reaches clear across the marsh.',
    feather: hexToRgb('#8FA3B8'), accent: hexToRgb('#E8C23A'),
    palette: [
      { c: hexToRgb('#77984A'), surf: SURF.GRASS, name: 'reed' },
      { c: hexToRgb('#9B6B40'), surf: SURF.PLANK, name: 'boardwalk' },
      { c: hexToRgb('#2F6B4A'), surf: SURF.MUD, name: 'lily' },
      { c: hexToRgb('#B9B08C'), surf: SURF.SAND, name: 'silt' },
    ],
    cover: ['reedbed', 'boat', 'reedbed', 'logs', 'hut', 'reedbed'],
  },
  rooster: {
    name: "Don Gallo's Roost",
    blurb: 'The old rooster keeps the Golden Egg, and he does not sleep soundly.',
    feather: hexToRgb('#8E2B22'), accent: hexToRgb('#E9B93A'),
    palette: [
      { c: hexToRgb('#D9B24A'), surf: SURF.GRASS, name: 'straw' },
      { c: hexToRgb('#4A4648'), surf: SURF.ROCK, name: 'basalt' },
      { c: hexToRgb('#9E2B2B'), surf: SURF.PLANK, name: 'carpet' },
      { c: hexToRgb('#E9DFC8'), surf: SURF.SALT, name: 'bone' },
    ],
    cover: ['pillar', 'pillar', 'crates', 'pillar', 'wagon', 'pillar'],
  },
};

/** Collision footprint of each cover piece. `ghost` cover hides you but can be walked through. */
/** How far behind the Golden Egg's pedestal Don Gallo beds down (the dais is 2.3 m across, he is 1.6). */
export const BOSS_DEN = 4.2;
export const COVER = {
  scrap: { k: 0, r: 1.9, h: 2.4, sight: true },
  wagon: { k: 1, hx: 2.3, hz: 1.2, h: 2.3, sight: true },
  crates: { k: 1, hx: 1.3, hz: 1.3, h: 2.2, sight: true },
  barrels: { k: 0, r: 1.2, h: 1.6, sight: true },
  fence: { k: 1, hx: 3.2, hz: 0.25, h: 1.1, sight: false },
  boulder: { k: 0, r: 2.1, h: 2.8, sight: true },
  ribcage: { k: 0, r: 1.7, h: 2.2, sight: false },
  tent: { k: 1, hx: 2.0, hz: 1.6, h: 2.6, sight: true },
  cart: { k: 1, hx: 2.0, hz: 1.1, h: 1.9, sight: true },
  reedbed: { k: 0, r: 2.6, h: 2.4, sight: true, ghost: true },
  boat: { k: 1, hx: 2.4, hz: 0.9, h: 1.9, sight: true },
  logs: { k: 1, hx: 2.2, hz: 1.0, h: 2.0, sight: true },
  hut: { k: 1, hx: 2.2, hz: 2.0, h: 3.8, sight: true },
  pillar: { k: 0, r: 1.5, h: 6, sight: true },
};

/**
 * A gang guards its nest, not the road. A few strides past the ragged edge of the painted
 * floor a chameleon is nobody's business: the buggy, and the last of the walk back to it, are
 * safe ground however far the watch can see - the giant gull included.
 */
export const NEST_EDGE = 3;
export function inNest(nest, x, z) {
  const dx = x - nest.x, dz = z - nest.z;
  return Math.hypot(dx, dz) <= nest.zone.rimAt(dx, dz) + NEST_EDGE;
}
export const CLUTCH_EGGS = { central: 6, satellite: 2, satellites: 4 }; // 14 eggs per nest

export function buildNests(world, sites, rng) {
  for (const site of sites) world.nests.push(buildNest(world, site, rng.fork(site.id)));
}

const _p = { x: 0, z: 0, hit: null };
/** Would a body of radius `r` standing at (x, z) be inside something solid? */
function inTheWay(world, x, z, r) {
  _p.x = x; _p.z = z;
  world.resolveCircle(_p, r);
  return Math.abs(_p.x - x) + Math.abs(_p.z - z) > 0.02;
}
/** The stretch of the straight walk a -> b that a body of radius `r` cannot make, as { from, to } along it (0..1); null if it is all clear. */
function blockedSpan(world, a, b, r) {
  const dx = b.x - a.x, dz = b.z - a.z, n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.3));
  let from = -1, to = -1;
  for (let k = 0; k <= n; k++) {
    if (!inTheWay(world, a.x + dx * (k / n), a.z + dz * (k / n), r)) continue;
    if (from < 0) from = k / n;
    to = k / n;
  }
  return from < 0 ? null : { from, to };
}
/**
 * Walk-round points for the leg a -> b: none when the straight line is clear, null when no way
 * round was found. A point is tried to either side of the middle of what is in the way, a little
 * further out each time, and the shorter way round that works is taken.
 */
function detour(world, nest, a, b, r, depth = 0) {
  const span = blockedSpan(world, a, b, r);
  if (!span) return [];
  if (depth >= 3) return null;
  const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz) || 1, t = (span.from + span.to) / 2;
  const mx = a.x + dx * t, mz = a.z + dz * t, nx = -dz / d, nz = dx / d;
  // (the top level looks at every way round and takes the shortest; below it, the first that works)
  let best = null, bl = 1e9;
  for (const off of depth ? [2, 4, 7] : [1.5, 2.5, 3.5, 5, 7, 10]) {
    for (const side of [1, -1]) {
      const v = { x: mx + nx * off * side, z: mz + nz * off * side, via: true };
      if (Math.hypot(v.x - nest.x, v.z - nest.z) > nest.r + 6 || inTheWay(world, v.x, v.z, r)) continue;
      const first = detour(world, nest, a, v, r, depth + 1);
      if (!first) continue;
      const second = detour(world, nest, v, b, r, depth + 1);
      if (!second) continue;
      const list = [...first, v, ...second];
      let len = 0, px = a.x, pz = a.z;
      for (const q of list) { len += Math.hypot(q.x - px, q.z - pz); px = q.x; pz = q.z; }
      len += Math.hypot(b.x - px, b.z - pz);
      if (len < bl) { bl = len; best = list; }
    }
    if (best && depth) return best;
  }
  return best;
}
/**
 * A patrol beat a bird of radius `r` can stroll without grinding against the furniture: its
 * posts moved clear of cover, and any leg that would run into something given a walk-round point
 * or two. Those are marked `via`: a bird passes them without stopping to look about.
 */
function walkable(world, nest, route, r) {
  for (const w of route) {
    _p.x = w.x; _p.z = w.z;
    world.resolveCircle(_p, r + 0.4);
    w.x = _p.x; w.z = _p.z;
  }
  const out = [];
  for (let i = 0; i < route.length; i++) {
    const a = route[i], b = route[(i + 1) % route.length];
    out.push(a);
    const round = detour(world, nest, a, b, r);
    if (!round || !round.length) continue;
    // pull the string tight: from each point, straight to the furthest one that can be walked to
    const pts = [a, ...round, b];
    for (let k = 0; k < pts.length - 1;) {
      let j = pts.length - 1;
      while (j > k + 1 && blockedSpan(world, pts[k], pts[j], r)) j--;
      if (j < pts.length - 1) out.push(pts[j]);
      k = j;
    }
  }
  return out;
}

function buildNest(world, site, rng) {
  const gang = GANGS[site.gang];
  const cx = site.x, cz = site.z, R = site.r;
  const y = world.heightAt(cx, cz);
  const entry = Math.atan2(site.staging.x - cx, site.staging.z - cz); // yaw from centre toward the buggy
  const at = (ang, rad) => ({ x: cx + Math.sin(ang) * rad, z: cz + Math.cos(ang) * rad });
  const nest = {
    id: site.id, gang: site.gang, name: site.name, x: cx, y, z: cz, r: R, final: !!site.final,
    entry,
    staging: { x: site.staging.x, z: site.staging.z, y: world.heightAt(site.staging.x, site.staging.z), yaw: entry + Math.PI },
    camp: site.camp ? { x: site.camp.x, z: site.camp.z, y: world.heightAt(site.camp.x, site.camp.z) } : null,
    hoard: null, clutches: [], eggSpots: [], posts: [], patrols: [], cover: [], seeds: [],
  };

  // --- clutches ---
  const hoard = at(entry + Math.PI, 5);
  nest.hoard = { x: hoard.x, z: hoard.z, y };
  if (nest.final) {
    nest.clutches.push({ id: 0, x: hoard.x, z: hoard.z, central: true, golden: true });
    nest.eggSpots.push({ x: hoard.x, z: hoard.z, y: y + 1.5, clutch: 0, golden: true });
  } else {
    nest.clutches.push({ id: 0, x: hoard.x, z: hoard.z, central: true });
    for (let i = 0; i < CLUTCH_EGGS.central; i++) {
      const a = (i / CLUTCH_EGGS.central) * TAU;
      nest.eggSpots.push({ x: hoard.x + Math.sin(a) * 1.15, z: hoard.z + Math.cos(a) * 1.15, y: y + 0.55, clutch: 0 });
    }
    const satAngles = [entry + 0.95, entry - 0.95, entry + 2.25, entry - 2.25];
    satAngles.forEach((a0, i) => {
      const a = a0 + rng.range(-0.18, 0.18);
      const p = at(a, i < 2 ? rng.range(24, 28) : rng.range(27, 33));
      nest.clutches.push({ id: i + 1, x: p.x, z: p.z, central: false });
      for (let j = 0; j < CLUTCH_EGGS.satellite; j++) {
        const b = a + Math.PI / 2;
        const o = (j - 0.5) * 0.9;
        nest.eggSpots.push({ x: p.x + Math.sin(b) * o, z: p.z + Math.cos(b) * o, y: y + 0.4, clutch: i + 1 });
      }
    });
  }

  // --- floor colour seeds (voronoi patchwork) ---
  const pal = gang.palette;
  const seeds = [];
  let guard = 0;
  while (seeds.length < 26 && guard++ < 900) {
    const a = rng.range(0, TAU), rad = Math.sqrt(rng.next()) * (R + 2);
    const p = at(a, rad);
    if (seeds.some((s) => Math.hypot(s.x - p.x, s.z - p.z) < 12)) continue;
    const rim = rad > R * 0.9;
    // roughly a third of the inner patches stay the natural ground so the site belongs to its biome
    const natural = rim || rng.chance(0.24);
    const pick = natural ? null : pal[rng.int(pal.length)];
    seeds.push({ x: p.x, z: p.z, c: pick ? pick.c : null, surf: pick ? pick.surf : undefined, name: pick ? pick.name : 'ground' });
  }
  // every palette colour must appear at least twice, or the puzzle has no pieces
  pal.forEach((pc, i) => {
    const inner = seeds.filter((s) => Math.hypot(s.x - cx, s.z - cz) < R * 0.9);
    const have = inner.filter((s) => s.name === pc.name).length;
    for (let k = have; k < 2; k++) {
      const s = inner[(i * 5 + k * 3 + 1) % inner.length];
      s.c = pc.c; s.surf = pc.surf; s.name = pc.name;
    }
  });
  nest.seeds = seeds;
  const nCol = world._noise.nCol;
  // Patch borders wander: the nearest seed is looked up from a warped position. `warp` and
  // `rimAt` are exposed on the zone so the renderer can draw exactly this layout.
  const warp = (x, z, out) => {
    out[0] = nCol(x * 0.09, z * 0.09) * 2.4;
    out[1] = nCol(x * 0.09 + 31, z * 0.09 - 12) * 2.4;
    return out;
  };
  /** Radius of the painted floor's ragged outline in the direction (dx, dz) from the centre. */
  const rimAt = (dx, dz) => {
    const d = Math.hypot(dx, dz) || 1;
    return R + nCol(cx * 0.01 + (dx / d) * 2.2, 5.3 + (dz / d) * 2.2) * 3.5;
  };
  const wv = [0, 0];
  const seedAt = (x, z) => {
    warp(x, z, wv);
    const wx = x + wv[0], wz = z + wv[1];
    let best = null, bd = 1e18;
    for (let i = 0; i < seeds.length; i++) {
      const s = seeds[i];
      const d = (s.x - wx) * (s.x - wx) + (s.z - wz) * (s.z - wz);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  };
  const tmp = [0, 0, 0];
  nest.zone = world.addZone({
    kind: 'nest', nest: nest.id, x: cx, z: cz, br: R + 6,
    contains: (x, z) => {
      const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz);
      if (d > R + 5) return false;
      return d < rimAt(dx, dz) && seedAt(x, z).c !== null;
    },
    colorAt: (x, z) => seedAt(x, z).c || world.groundColorAt(x, z, tmp),
    surfaceAt: (x, z) => seedAt(x, z).surf,
    seedAt, warp, rimAt,
  });

  // --- cover ---
  const placed = [];
  const tooClose = (p, min) =>
    placed.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < min) ||
    nest.clutches.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < (c.central ? 6.5 : 4.2));
  const addCover = (type, p, rot) => {
    const def = COVER[type];
    const col = { ...def, x: p.x, z: p.z, rot: def.k === 1 ? rot : 0, cover: type };
    world.addCollider(col);
    // anything tall enough to hide behind throws shade worth standing in
    if (def.sight && !def.ghost && def.h >= 1.9) world.addShade(p.x, p.z, (def.k === 0 ? def.r : Math.max(def.hx, def.hz)) + 2.6, 0.6);
    const piece = { t: 'cover', v: type, gang: site.gang, x: p.x, y: world.heightAt(p.x, p.z), z: p.z, r: rot, s: 1 };
    world.props.push(piece);
    nest.cover.push({ type, x: p.x, z: p.z, r: rot, ghost: !!def.ghost, sight: def.sight });
    placed.push(p);
  };
  let ci = 0;
  if (nest.final) {
    for (let i = 0; i < 8; i++) addCover('pillar', at(entry + (i + 0.5) * (TAU / 8), 19), 0);
    for (let i = 0; i < 6; i++) {
      const p = at(entry + i * (TAU / 6) + 0.3, rng.range(30, 36));
      addCover(i % 2 ? 'crates' : 'wagon', p, rng.range(0, TAU));
    }
  } else {
    // two pieces shielding each satellite clutch from the hoard, then a scatter through the mid ring
    for (const c of nest.clutches) {
      if (c.central) continue;
      const toC = Math.atan2(cx - c.x, cz - c.z);
      for (const side of [-1, 1]) {
        const p = { x: c.x + Math.sin(toC + side * 0.75) * 5.5, z: c.z + Math.cos(toC + side * 0.75) * 5.5 };
        if (!tooClose(p, 4)) addCover(gang.cover[ci++ % gang.cover.length], p, toC + Math.PI / 2 + rng.range(-0.3, 0.3));
      }
    }
    guard = 0;
    while (placed.length < 21 && guard++ < 500) {
      const a = rng.range(0, TAU), rad = rng.range(9, R - 4);
      const p = at(a, rad);
      // keep the lane from the buggy into the site readable
      const lane = Math.abs(Math.atan2(Math.sin(a - entry), Math.cos(a - entry)));
      if (lane < 0.22 && rad > R * 0.55) continue;
      if (tooClose(p, 7)) continue;
      addCover(gang.cover[ci++ % gang.cover.length], p, rng.range(0, TAU));
    }
  }

  // --- bird posts and patrols ---
  if (nest.final) {
    // Don Gallo sleeps behind the Golden Egg's dais, facing the way in over it: the prize in
    // plain view, the dragon right behind it
    const den = at(entry + Math.PI, 5 + BOSS_DEN);
    nest.posts.push({ kind: 'boss', x: den.x, z: den.z, yaw: entry, arc: 0 });
    for (let i = 0; i < 6; i++) {
      const a = entry + (i + 0.5) * (TAU / 6);
      const p = at(a, 27);
      nest.posts.push({ kind: 'sentry', x: p.x, z: p.z, yaw: a + (i % 2 ? 0.6 : -0.6), arc: 1.0 });
    }
    nest.patrols.push([0, 1, 2, 3, 4, 5].map((i) => at(entry + i * (TAU / 6), 34)));
    nest.patrols.push([0, 1, 2, 3].map((i) => at(entry + i * (TAU / 4) + 0.4, 12)));
  } else {
    nest.posts.push({ kind: 'sitter', x: hoard.x, z: hoard.z, yaw: entry, arc: 1.3 });
    // sentries look outward across the approaches
    const sentryAngles = [entry, entry + 1.65, entry - 1.65, entry + Math.PI, entry + 0.8, entry - 0.8];
    for (const a of sentryAngles) {
      let p = at(a + rng.range(-0.12, 0.12), rng.range(14, 19));
      for (let t = 0; t < 8 && tooClose(p, 3.5); t++) p = at(a + rng.range(-0.3, 0.3), rng.range(13, 20));
      nest.posts.push({ kind: 'sentry', x: p.x, z: p.z, yaw: a, arc: 0.95 });
      // the signal post (bell, lantern, pennant) stands just behind the sentry's back
      world.addCollider({ k: 0, x: p.x - Math.sin(a) * 0.6, z: p.z - Math.cos(a) * 0.6, r: 0.15, h: 2.7, sight: false });
      world.props.push({ t: 'perch', gang: site.gang, x: p.x, y, z: p.z, r: a, s: 1 });
    }
    // outer ring patrol, and a figure through the middle linking the far clutches
    const ring = [];
    for (let i = 0; i < 7; i++) ring.push(at(entry + i * (TAU / 7) + 0.2, lerp(30, 37, rng.next())));
    nest.patrols.push(ring);
    const c = nest.clutches;
    nest.patrols.push([{ x: c[3].x, z: c[3].z }, at(entry + Math.PI, 14), { x: c[4].x, z: c[4].z }, at(entry + Math.PI / 2, 10), at(entry - Math.PI / 2, 10)]);
    nest.patrols.push([at(entry + 0.5, 22), at(entry - 0.5, 22), at(entry - 1.4, 17), at(entry + 1.4, 17)]);
  }

  // decorative anchors the renderer builds from
  world.props.push({ t: 'hoard', gang: site.gang, x: hoard.x, y, z: hoard.z, r: entry, s: 1, final: nest.final });
  // the twig hoard is a low mound; the Golden Egg's pedestal is a column
  world.addCollider(nest.final ? { k: 0, x: hoard.x, z: hoard.z, r: 0.55, h: 1.3, sight: false } : { k: 0, x: hoard.x, z: hoard.z, r: 0.7, h: 0.5, sight: false });
  for (const c of nest.clutches) if (!c.central) world.props.push({ t: 'clutch', gang: site.gang, x: c.x, y, z: c.z, r: rng.range(0, TAU), s: 1 });
  world.props.push({ t: 'hitch', x: nest.staging.x, y: nest.staging.y, z: nest.staging.z, r: nest.staging.yaw, s: 1 });
  if (nest.camp) world.props.push({ t: 'camp', x: nest.camp.x, y: nest.camp.y, z: nest.camp.z, r: 0, s: 1 });

  // Every beat made walkable, now that everything solid is in place. The first one is also the
  // giant gull's, so it is cleared for a bird that size.
  nest.patrols = nest.patrols.map((route, i) => walkable(world, nest, route, i === 0 ? 1.6 : 1.0));

  // arena bounds for the showdown
  nest.arena = { x: cx, z: cz, r: clamp(Math.hypot(site.staging.x - cx, site.staging.z - cz) + 14, 62, 86) };
  return nest;
}
