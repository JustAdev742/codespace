/**
 * Terrain graded to the roads and railway: the one height function rendering, physics and
 * gameplay use for the ground, so roads never float above or sink into the terrain.
 *
 * For a query point the nearby ground-level road segments (and rail bed) are found in the
 * network's segment grid. Within a segment's corridor (carriageway + sidewalks) the ground is
 * the road surface (flat across, the profile's height along). Beyond it the natural terrain is
 * clamped into a cone around the road surface whose sides rise and fall at the class's
 * embankment slope — cuttings and embankments that meet the natural ground where they would
 * cross it. Bridge, viaduct and tunnel edges do not grade (the ground passes under / over them).
 *
 * Cost: one grid lookup + a few point–segment distances plus the terrain sample: about 2.9 µs
 * per query averaged over a 6 × 4 km grid through the city (Node, this container's CPU; see
 * docs/WORLD_GENERATION.md). No allocation per query.
 */
import { CLASS_PARAMS } from './roadTypes';
import type { RoadNetwork } from './roads';
import { RAIL_PARAMS } from './roads';
import type { TerrainModel } from './terrain';

/** Search radius (m): the widest corridor half-width plus the longest embankment run. */
export const GRADE_SEARCH = 52;

/**
 * Extra output of RoadGrading.info(): the graded height plus where the nearest ground-level road
 * corridor is — terrain meshing uses it to tuck the ground just under road and sidewalk meshes.
 */
export interface GradeInfo {
  /** Graded height (m), same as height(x, z). */
  h: number;
  /** Distance (m) beyond the nearest ground-level road corridor edge (≤ 0 inside a corridor). */
  edgeDist: number;
  /** Road surface height (m) at the nearest point of that corridor (NaN when none within reach). */
  roadY: number;
  /** Inside the rail bed (ground-level track). */
  rail: boolean;
}

export class RoadGrading {
  readonly #net: RoadNetwork;
  readonly #terrain: TerrainModel;
  /** Per edge: corridor half-width (m), embankment slope, ground-level flag. */
  readonly #half: Float32Array;
  readonly #slope: Float32Array;
  readonly #ground: Uint8Array;

  constructor(net: RoadNetwork, terrain: TerrainModel) {
    this.#net = net;
    this.#terrain = terrain;
    const n = net.edges.length;
    this.#half = new Float32Array(n);
    this.#slope = new Float32Array(n);
    this.#ground = new Uint8Array(n);
    for (const e of net.edges) {
      this.#half[e.id] = e.corridorHalf + 0.5;
      this.#slope[e.id] = CLASS_PARAMS[e.cls].embankment;
      this.#ground[e.id] = e.structure === 'ground' ? 1 : 0;
    }
  }

  /** Natural terrain height graded to the nearby roads (m). */
  height(x: number, z: number): number {
    return this.gradeAt(x, z, this.#terrain.height(x, z));
  }

  /** Graded height plus the nearest ground-level corridor (one pass; see GradeInfo). */
  info(x: number, z: number, out: GradeInfo): GradeInfo {
    out.edgeDist = Infinity;
    out.roadY = NaN;
    out.rail = false;
    out.h = this.gradeAt(x, z, this.#terrain.height(x, z), out);
    return out;
  }

  /**
   * Grade a given natural height at (x, z). Returns the height unchanged where no road is
   * within reach. Deterministic: segments are applied in id order, the flat corridor last.
   * With `info`, also records the nearest ground-level corridor (its edgeDist/roadY/rail).
   */
  gradeAt(x: number, z: number, natural: number, info?: GradeInfo): number {
    const net = this.#net;
    const idx = net.index;
    const R = GRADE_SEARCH;
    let h = natural;
    let flatD = Infinity, flatY = 0;
    let lo = -Infinity, hi = Infinity;
    idx.query(x - R, z - R, x + R, z + R, (sg) => {
      const id = idx.owner(sg);
      if (!this.#ground[id]) return;
      const e = net.edges[id]!;
      const i = idx.index(sg);
      const p = e.pts;
      const ax = p[i * 3]!, ay = p[i * 3 + 1]!, az = p[i * 3 + 2]!;
      const dx = p[i * 3 + 3]! - ax, dz = p[i * 3 + 5]! - az;
      const l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = ax + dx * t - x, ez = az + dz * t - z;
      const d = Math.sqrt(ex * ex + ez * ez);
      const y = ay + (p[i * 3 + 4]! - ay) * t;
      const half = this.#half[id]!;
      if (info && d - half < info.edgeDist) {
        info.edgeDist = d - half;
        info.roadY = y;
      }
      if (d <= half) {
        if (d < flatD) {
          flatD = d;
          flatY = y;
        }
        return;
      }
      const reach = coneReach(d - half, this.#slope[id]!, R - half);
      // Intersect the cones of all nearby roads (keeps junction corners consistent).
      if (y - reach > lo) lo = y - reach;
      if (y + reach < hi) hi = y + reach;
    });
    // Rail bed (same treatment, fixed half-width and a 0.6 embankment). A road corridor wins
    // over the bed where both apply: at level crossings the road surface runs across the line.
    let railD = Infinity, railY = 0;
    const ri = net.railIndex;
    ri.query(x - R, z - R, x + R, z + R, (sg) => {
      const r = net.rails[ri.owner(sg)]!;
      const i = ri.index(sg);
      if (r.structure[i] !== 0 || r.structure[i + 1] !== 0) return;
      const p = r.pts;
      const ax = p[i * 3]!, ay = p[i * 3 + 1]!, az = p[i * 3 + 2]!;
      const dx = p[i * 3 + 3]! - ax, dz = p[i * 3 + 5]! - az;
      const l2 = dx * dx + dz * dz;
      let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = ax + dx * t - x, ez = az + dz * t - z;
      const d = Math.sqrt(ex * ex + ez * ez);
      const y = ay + (p[i * 3 + 4]! - ay) * t - 0.6;
      if (d <= RAIL_PARAMS.halfWidth) {
        if (d < railD) {
          railD = d;
          railY = y;
        }
        if (info) info.rail = true;
        return;
      }
      const reach = coneReach(d - RAIL_PARAMS.halfWidth, 0.6, R - RAIL_PARAMS.halfWidth);
      if (y - reach > lo) lo = y - reach;
      if (y + reach < hi) hi = y + reach;
    });
    if (flatD < Infinity) return flatY;
    if (railD < Infinity) return railY;
    if (lo > hi) return (lo + hi) * 0.5;
    if (h < lo) h = lo;
    else if (h > hi) h = hi;
    return h;
  }
}

/**
 * Height the ground may differ from the road at `w` metres beyond the corridor edge: the
 * embankment slope, steepening near the search radius so that where a very deep cut or fill
 * would reach further than the search, the graded ground still meets the natural ground
 * continuously (a short steep face instead of a seam).
 */
function coneReach(w: number, slope: number, span: number): number {
  const u = w / span;
  const u3 = u * u * u;
  return w * slope + u3 * u3 * 240;
}
