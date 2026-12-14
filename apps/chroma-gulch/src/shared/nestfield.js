// The numbers the nest-floor shader works from, and a CPU copy of what it does with them.
//
// The renderer draws each nest's patchwork per pixel (render/nestfloor.js) rather than from a
// painted texture, so its answer to "which patch is under this point" has to be the
// simulation's, or players would be judged against a floor they cannot see. The seeds go to the
// GPU as they are. The warp that makes patch borders wander is gradient noise, which a fragment
// shader cannot evaluate cheaply, so it is baked once into a small half-float table that the
// shader samples bilinearly; the ragged outline of the floor is baked the same way around the
// circle. `fieldSeedIndex` and `fieldRim` repeat the shader's arithmetic on the very same
// tables, so a test can hold the drawing to `zone.seedAt` and `zone.rimAt`.
//
// Testing all 26 seeds twice per pixel is most of the shader's cost, and almost all of it is
// wasted: around any one spot only the two or three nearest seeds can matter. So the bake also
// writes a coarse grid over warped space listing, per cell, every seed that can be the nearest
// one, or own a border within BORDER_REACH, for any point of that cell. The list is derived
// from a strict bound, not a guess, so culling to it changes no pixel.

export const FIELD_N = 256; // warp samples per side, over the square of half-size r + FIELD_PAD
export const RIM_N = 1024; // outline samples around the circle
export const FIELD_PAD = 7;
export const MAX_SEEDS = 26; // seeds a nest may have; also the index that means "no seed" in a candidate list
export const CAND_N = 64; // candidate cells per side, over warped space
export const CAND_K = 8; // seeds listed per cell: two rgba texels side by side
export const CAND_PAD = 3; // warped positions stray at most 2.4 m beyond the warp square
export const BORDER_REACH = 0.75; // a border farther off than this (m) does not shade a pixel

const _f32 = new Float32Array(1), _u32 = new Uint32Array(_f32.buffer);

/** IEEE 754 binary16 bits for `v`, rounded to nearest. */
export function toHalf(v) {
  _f32[0] = v;
  const x = _u32[0], sign = (x >>> 16) & 0x8000, exp = ((x >>> 23) & 0xff) - 112, man = x & 0x7fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    return sign | (((man | 0x800000) >> (1 - exp)) + 0x1000) >> 13;
  }
  if (exp >= 31) return sign | 0x7c00;
  const h = sign | (exp << 10) | (man >> 13);
  return man & 0x1000 ? h + 1 : h; // a carry out of the mantissa lands in the exponent, as it should
}

export function fromHalf(h) {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 0x1f, m = h & 0x3ff;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

/**
 * Bake a nest's warp and outline.
 * @returns {{n:number, rimN:number, half:number, r:number, x:number, z:number,
 *   warpHalf:Uint16Array, rimHalf:Uint16Array, warp:Float32Array, rim:Float32Array}}
 *   `warpHalf`/`rimHalf` are what gets uploaded; `warp`/`rim` are those same values decoded,
 *   i.e. exactly what the GPU reads back.
 */
export function bakeNestField(nest, n = FIELD_N, rimN = RIM_N) {
  const half = nest.r + FIELD_PAD, zone = nest.zone;
  const warpHalf = new Uint16Array(n * n * 2), warp = new Float32Array(n * n * 2), tmp = [0, 0];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = nest.x - half + ((i + 0.5) / n) * 2 * half, z = nest.z - half + ((j + 0.5) / n) * 2 * half;
    zone.warp(x, z, tmp);
    const o = (j * n + i) * 2;
    warpHalf[o] = toHalf(tmp[0]); warpHalf[o + 1] = toHalf(tmp[1]);
    warp[o] = fromHalf(warpHalf[o]); warp[o + 1] = fromHalf(warpHalf[o + 1]);
  }
  const rimHalf = new Uint16Array(rimN), rim = new Float32Array(rimN);
  for (let i = 0; i < rimN; i++) {
    const a = -Math.PI + ((i + 0.5) / rimN) * 2 * Math.PI;
    rimHalf[i] = toHalf(zone.rimAt(Math.cos(a), Math.sin(a)) - nest.r);
    rim[i] = fromHalf(rimHalf[i]);
  }
  const cand = bakeCandidates(nest, half + CAND_PAD);
  return { n, rimN, half, r: nest.r, x: nest.x, z: nest.z, warpHalf, rimHalf, warp, rim, ...cand };
}

/**
 * Per cell of warped space: the seeds that matter there, lowest index first, MAX_SEEDS for none.
 *
 * For a point p with nearest seed A, seed B owns a border within reach E only if
 * (|pB|^2 - |pA|^2) / (2|AB|) < E; since |pB| + |pA| >= |AB| that needs |pB| - |pA| < 2E.
 * Every point of a cell is within its half-diagonal h of the centre c, so B can matter in the
 * cell only if |cB| <= min_i |c i| + 2E + 2h. Seeds that pass are listed. `candOverflow` counts
 * the cells that needed more than CAND_K among those the floor can reach (a painted point lies
 * within r + 3.5 of the centre and the warp moves it at most 3.4 m); a test requires zero. Far
 * outside the seeds every seed is "about as near", but nothing is painted there.
 */
function bakeCandidates(nest, candHalf, n = CAND_N) {
  const seeds = nest.seeds, cs = (2 * candHalf) / n, h = (cs * Math.SQRT2) / 2;
  if (seeds.length > MAX_SEEDS) throw new Error(`${nest.id}: ${seeds.length} seeds, the floor shader takes ${MAX_SEEDS}`);
  const cand = new Uint8Array(n * n * CAND_K).fill(MAX_SEEDS);
  let candOverflow = 0, candMax = 0;
  const d = new Float64Array(seeds.length), order = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const cx = nest.x - candHalf + (i + 0.5) * cs, cz = nest.z - candHalf + (j + 0.5) * cs;
    let dmin = Infinity;
    for (let k = 0; k < seeds.length; k++) { d[k] = Math.hypot(seeds[k].x - cx, seeds[k].z - cz); if (d[k] < dmin) dmin = d[k]; }
    order.length = 0;
    for (let k = 0; k < seeds.length; k++) if (d[k] <= dmin + 2 * BORDER_REACH + 2 * h) order.push(k);
    const reachable = Math.hypot(cx - nest.x, cz - nest.z) < nest.r + 3.5 + 3.4 + h;
    if (reachable && order.length > candMax) candMax = order.length;
    if (order.length > CAND_K) { if (reachable) candOverflow++; order.sort((a, b) => d[a] - d[b]); order.length = CAND_K; }
    order.sort((a, b) => a - b); // lowest index first, so ties resolve as zone.seedAt resolves them
    for (let k = 0; k < order.length; k++) cand[(j * n + i) * CAND_K + k] = order[k];
  }
  // `cand` is the texture's bytes: 2n x n texels, cell (i, j) at texels (2i, j) and (2i + 1, j)
  return { cand, candN: n, candHalf, candOverflow, candMax };
}

/** `texture(uField, uv).rg` at a point `rx, rz` metres from the nest centre: bilinear, clamped. */
export function fieldWarp(field, rx, rz, out = [0, 0]) {
  const n = field.n, w = field.warp;
  const u = (rx / (2 * field.half) + 0.5) * n - 0.5, v = (rz / (2 * field.half) + 0.5) * n - 0.5;
  const i0 = Math.floor(u), j0 = Math.floor(v), fu = u - i0, fv = v - j0;
  const cl = (k) => (k < 0 ? 0 : k > n - 1 ? n - 1 : k);
  const a = (cl(j0) * n + cl(i0)) * 2, b = (cl(j0) * n + cl(i0 + 1)) * 2, c = (cl(j0 + 1) * n + cl(i0)) * 2, d = (cl(j0 + 1) * n + cl(i0 + 1)) * 2;
  for (let k = 0; k < 2; k++) {
    const top = w[a + k] + (w[b + k] - w[a + k]) * fu, bot = w[c + k] + (w[d + k] - w[c + k]) * fu;
    out[k] = top + (bot - top) * fv;
  }
  return out;
}

/** Radius of the floor's outline toward `rx, rz`, as the shader reads it (linear, wrapping). */
export function fieldRim(field, rx, rz) {
  const n = field.rimN, u = (Math.atan2(rz, rx) / (2 * Math.PI) + 0.5) * n - 0.5;
  const i0 = Math.floor(u), f = u - i0, a = field.rim[((i0 % n) + n) % n], b = field.rim[(((i0 + 1) % n) + n) % n];
  return field.r + a + (b - a) * f;
}

const _w = [0, 0];
/** Offset into `field.cand` of the cell holding the warped point `wx, wz` (relative to the nest). */
function candCell(field, wx, wz) {
  const n = field.candN, cl = (v) => (v < 0 ? 0 : v > n - 1 ? n - 1 : Math.floor(v));
  return (cl((wz / (2 * field.candHalf) + 0.5) * n) * n + cl((wx / (2 * field.candHalf) + 0.5) * n)) * CAND_K;
}

/**
 * What the shader works out at world `x, z`:
 *   seed    index of the patch's seed (nearest to the warped point among the cell's candidates)
 *   border  warped metres to the nearest border with a patch of another paint (Infinity if none listed)
 *   other   index of the seed across that border, or -1
 * `paintOf(seed)` gives a seed's paint id; patches of one paint have no border between them.
 * With `brute` every seed is tested instead of the cell's candidates (the unculled reference).
 */
export function fieldPatch(field, seeds, x, z, paintOf = (s) => (s.c ? s.name : null), brute = false) {
  const rx = x - field.x, rz = z - field.z;
  fieldWarp(field, rx, rz, _w);
  const wx = rx + _w[0], wz = rz + _w[1];
  const o = candCell(field, wx, wz), count = brute ? seeds.length : CAND_K;
  const idx = (k) => (brute ? k : field.cand[o + k]);
  let seed = -1, bd = Infinity;
  for (let k = 0; k < count; k++) {
    const i = idx(k);
    if (i >= seeds.length) break; // the list is packed: the first empty slot ends it
    const dx = seeds[i].x - field.x - wx, dz = seeds[i].z - field.z - wz, d = dx * dx + dz * dz;
    if (d < bd) { bd = d; seed = i; }
  }
  let border = Infinity, other = -1;
  const pa = paintOf(seeds[seed]), ax = seeds[seed].x - field.x, az = seeds[seed].z - field.z;
  for (let k = 0; k < count; k++) {
    const i = idx(k);
    if (i >= seeds.length) break;
    if (paintOf(seeds[i]) === pa) continue;
    const bx = seeds[i].x - field.x, bz = seeds[i].z - field.z;
    const e = ((bx - wx) ** 2 + (bz - wz) ** 2 - bd) / (2 * Math.hypot(ax - bx, az - bz));
    if (e < border) { border = e; other = i; }
  }
  return { seed, border, other };
}

/** Index of the seed the shader picks at world `x, z`. */
export function fieldSeedIndex(field, seeds, x, z) {
  return fieldPatch(field, seeds, x, z).seed;
}

/** Whether the shader paints world `x, z` at all (inside the outline, on a painted patch). */
export function fieldContains(field, seeds, x, z) {
  const rx = x - field.x, rz = z - field.z;
  return Math.hypot(rx, rz) < fieldRim(field, rx, rz) && seeds[fieldSeedIndex(field, seeds, x, z)].c !== null;
}
