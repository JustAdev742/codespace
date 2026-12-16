/**
 * Vertical profiles of roads and railways: given the natural ground under a horizontal
 * alignment (sampled at a uniform spacing), find a road surface that
 *
 *   - never exceeds the class's maximum grade (a hard limit: the result is g-Lipschitz),
 *   - stays close to the ground (cut the humps, fill the dips symmetrically),
 *   - respects hard lower bounds (water clearance, decks over crossing roads, viaducts) and
 *     upper bounds (passing under another structure),
 *   - meets fixed end heights (junctions) when given,
 *   - has smooth vertical curves (moving-average smoothing that preserves the grade limit).
 *
 * The core is exact and O(n): the largest g-Lipschitz function below the ground U and the
 * smallest above it L are computed with two linear sweeps (1-D distance transforms with a cone
 * of slope g); their mean (U + L) / 2 equals the ground wherever the ground is already within
 * the grade limit and splits cut and fill evenly where it is not. Max/min with Lipschitz
 * bounds, averaging and clamping into a Lipschitz band all preserve the limit, so the final
 * grade never exceeds g (up to floating-point noise) unless the end heights themselves demand it.
 *
 * Structures (bridges, viaducts, tunnels) are then read off the difference between the road
 * and the ground, with short gaps merged and slivers removed.
 */

export interface ProfileInput {
  /** Uniform sample spacing (m). */
  ds: number;
  /** Natural ground under each sample. */
  ground: Float64Array;
  /** Hard lower bound for the surface (-Infinity where none). */
  lo?: Float64Array;
  /** Hard upper bound for the surface (+Infinity where none). */
  hi?: Float64Array;
  /** Maximum grade (fraction). */
  maxGrade: number;
  /** Vertical-curve smoothing window (m); 0 disables smoothing. */
  smoothWindow: number;
  /** Fixed surface height at the first / last sample. */
  start?: number;
  end?: number;
}

/** Solve a road profile. Returns the surface height per sample. */
export function solveProfile(inp: ProfileInput): Float64Array {
  const n = inp.ground.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  const step = inp.maxGrade * inp.ds;
  const U = new Float64Array(inp.ground);
  const L = new Float64Array(inp.ground);
  coneMin(U, step);
  coneMax(L, step);
  for (let i = 0; i < n; i++) out[i] = (U[i]! + L[i]!) * 0.5;

  let lo: Float64Array | null = null;
  if (inp.lo) {
    lo = new Float64Array(inp.lo);
    coneMax(lo, step);
  }
  let hi: Float64Array | null = null;
  if (inp.hi) {
    hi = new Float64Array(inp.hi);
    coneMin(hi, step);
  }
  applyBounds(out, lo, hi, inp, step);

  const w = Math.round(inp.smoothWindow / inp.ds / 2);
  if (w >= 1) {
    // Two box passes ≈ a triangular kernel: parabolic-looking vertical curves.
    boxSmooth(out, w);
    boxSmooth(out, Math.max(1, w >> 1));
    applyBounds(out, lo, hi, inp, step);
  }
  return out;
}

function applyBounds(h: Float64Array, lo: Float64Array | null, hi: Float64Array | null, inp: ProfileInput, step: number): void {
  const n = h.length;
  if (hi) for (let i = 0; i < n; i++) if (h[i]! > hi[i]!) h[i] = hi[i]!;
  // Lower bounds win over upper bounds: a deck must clear what it passes over.
  if (lo) for (let i = 0; i < n; i++) if (h[i]! < lo[i]!) h[i] = lo[i]!;
  const s0 = inp.start, s1 = inp.end;
  if (s0 === undefined && s1 === undefined) return;
  for (let i = 0; i < n; i++) {
    let bandLo = -Infinity, bandHi = Infinity;
    if (s0 !== undefined) {
      bandLo = s0 - step * i;
      bandHi = s0 + step * i;
    }
    if (s1 !== undefined) {
      const k = n - 1 - i;
      bandLo = Math.max(bandLo, s1 - step * k);
      bandHi = Math.min(bandHi, s1 + step * k);
    }
    if (bandLo > bandHi) {
      // Infeasible ends (steeper than the limit): fall back to the straight grade between them.
      const t = n > 1 ? i / (n - 1) : 0;
      h[i] = (s0 ?? s1!) + ((s1 ?? s0!) - (s0 ?? s1!)) * t;
      continue;
    }
    if (h[i]! < bandLo) h[i] = bandLo;
    else if (h[i]! > bandHi) h[i] = bandHi;
  }
}

/** In place: a[i] = min_j (a[j] + step·|i − j|). */
export function coneMin(a: Float64Array, step: number): void {
  const n = a.length;
  for (let i = 1; i < n; i++) if (a[i - 1]! + step < a[i]!) a[i] = a[i - 1]! + step;
  for (let i = n - 2; i >= 0; i--) if (a[i + 1]! + step < a[i]!) a[i] = a[i + 1]! + step;
}

/** In place: a[i] = max_j (a[j] − step·|i − j|). */
export function coneMax(a: Float64Array, step: number): void {
  const n = a.length;
  for (let i = 1; i < n; i++) if (a[i - 1]! - step > a[i]!) a[i] = a[i - 1]! - step;
  for (let i = n - 2; i >= 0; i--) if (a[i + 1]! - step > a[i]!) a[i] = a[i + 1]! - step;
}

/** In-place centred moving average of radius r samples; the ends use a shrinking window. */
export function boxSmooth(a: Float64Array, r: number): void {
  const n = a.length;
  if (n < 3 || r < 1) return;
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i]! + a[i]!;
  for (let i = 0; i < n; i++) {
    const k = Math.min(r, i, n - 1 - i);
    a[i] = (pre[i + k + 1]! - pre[i - k]!) / (2 * k + 1);
  }
}

/** Steepest grade (fraction) of a profile measured over windows of `window` metres. */
export function maxGradeOf(h: ArrayLike<number>, ds: number, window = 20): number {
  const k = Math.max(1, Math.round(window / ds));
  let best = 0;
  for (let i = 0; i + k < h.length; i++) best = Math.max(best, Math.abs(h[i + k]! - h[i]!) / (k * ds));
  if (h.length > 1 && h.length <= k) best = Math.abs(h[h.length - 1]! - h[0]!) / ((h.length - 1) * ds);
  return best;
}

/** Structure codes per sample (same order as roadTypes.STRUCTURES). */
export const S_GROUND = 0, S_BRIDGE = 1, S_VIADUCT = 2, S_TUNNEL = 3;

export interface StructureRules {
  /** Elevation above ground (m) at which an elevated deck is a structure. */
  above: number;
  /** Depth below ground (m) at which the road is in a tunnel. */
  below: number;
  /** Elevated stretches over dry land become viaducts (freeways in town) rather than bridges. */
  elevatedKind: number;
  /** Ground gaps shorter than this (m) between two structures are bridged over. */
  mergeGap: number;
  /** Structures shorter than this (m) revert to ground (unless they span water). */
  minLength: number;
  /** Tunnels shorter than this (m) become open cuttings instead. */
  minTunnel: number;
}

/**
 * Classify each sample as ground / bridge / viaduct / tunnel. `water[i]` marks samples over
 * water (always a bridge); `forceElevated[i]` marks samples that must be elevated (e.g. a deck
 * over a crossing road) even if the clearance threshold is not reached.
 */
export function classifyStructures(
  h: Float64Array,
  ground: Float64Array,
  water: Uint8Array,
  ds: number,
  r: StructureRules,
  forceElevated?: Uint8Array,
): Uint8Array {
  const n = h.length;
  const kind = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const d = h[i]! - ground[i]!;
    if (water[i]) kind[i] = S_BRIDGE;
    else if (d >= r.above || forceElevated?.[i]) kind[i] = r.elevatedKind;
    else if (-d >= r.below) kind[i] = S_TUNNEL;
  }
  // Elevated runs touching water are bridges throughout.
  forRuns(kind, (k, i0, i1) => {
    if (k !== S_VIADUCT) return;
    let wet = false;
    for (let i = Math.max(0, i0 - 1); i <= Math.min(n - 1, i1 + 1); i++) if (water[i]) wet = true;
    if (wet) for (let i = i0; i <= i1; i++) kind[i] = S_BRIDGE;
  });
  const gap = Math.round(r.mergeGap / ds);
  // Merge short ground gaps between two elevated runs (or two tunnels).
  forRuns(kind, (k, i0, i1) => {
    if (k !== S_GROUND || i0 === 0 || i1 === n - 1 || i1 - i0 + 1 > gap) return;
    const before = kind[i0 - 1]!, after = kind[i1 + 1]!;
    const elevated = (x: number) => x === S_BRIDGE || x === S_VIADUCT;
    if (elevated(before) && elevated(after)) for (let i = i0; i <= i1; i++) kind[i] = before === S_BRIDGE || after === S_BRIDGE ? S_BRIDGE : S_VIADUCT;
    else if (before === S_TUNNEL && after === S_TUNNEL) for (let i = i0; i <= i1; i++) kind[i] = S_TUNNEL;
  });
  const minLen = Math.round(r.minLength / ds);
  const minTunnel = Math.round(r.minTunnel / ds);
  forRuns(kind, (k, i0, i1) => {
    if (k === S_GROUND) return;
    const len = i1 - i0 + 1;
    if (k === S_TUNNEL ? len < minTunnel : len < minLen) {
      let wet = false;
      let forced = false;
      for (let i = i0; i <= i1; i++) {
        if (water[i]) wet = true;
        if (forceElevated?.[i]) forced = true;
      }
      if (!wet && !forced) for (let i = i0; i <= i1; i++) kind[i] = S_GROUND;
    }
  });
  return kind;
}

/** Call fn(kind, firstIndex, lastIndex) for every maximal run of equal values. */
export function forRuns(a: Uint8Array, fn: (k: number, i0: number, i1: number) => void): void {
  let i0 = 0;
  for (let i = 1; i <= a.length; i++) {
    if (i === a.length || a[i] !== a[i0]) {
      fn(a[i0]!, i0, i - 1);
      i0 = i;
    }
  }
}
