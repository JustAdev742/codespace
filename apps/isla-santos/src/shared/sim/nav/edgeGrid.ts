/**
 * Which road edges are near a point: a coarse grid over the edges' centrelines, built once.
 *
 * The population manager asks it for the streets around the player (where may a car appear,
 * which kerbs have parking bays); nothing here depends on the client.
 */
import type { NavRoads } from './laneGraph';

export class EdgeGrid {
  readonly cell: number;
  readonly #cells = new Map<number, number[]>();
  readonly #seen: Uint32Array;
  #stamp = 0;

  constructor(roads: NavRoads, cell = 128) {
    this.cell = cell;
    this.#seen = new Uint32Array(roads.edges.length);
    for (const e of roads.edges) {
      const pts = e.pts;
      let last = NaN;
      for (let i = 0; i + 2 < pts.length; i += 3) {
        const k = key(Math.floor(pts[i]! / cell), Math.floor(pts[i + 2]! / cell));
        if (k === last) continue;
        last = k;
        let list = this.#cells.get(k);
        if (!list) this.#cells.set(k, (list = []));
        if (list[list.length - 1] !== e.id) list.push(e.id);
      }
    }
  }

  /**
   * Ids of the edges with a centreline point in a cell that touches the circle (each once),
   * appended to `out`. Returns how many were added.
   */
  query(x: number, z: number, r: number, out: number[]): number {
    const c = this.cell;
    const stamp = ++this.#stamp;
    const x0 = Math.floor((x - r) / c), x1 = Math.floor((x + r) / c), z0 = Math.floor((z - r) / c), z1 = Math.floor((z + r) / c);
    let n = 0;
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        const list = this.#cells.get(key(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const id = list[i]!;
          if (this.#seen[id] === stamp) continue;
          this.#seen[id] = stamp;
          out.push(id);
          n++;
        }
      }
    }
    return n;
  }
}

function key(cx: number, cz: number): number {
  return (cx + 32768) * 65536 + (cz + 32768);
}
