import type { Frame, Vec3 } from './types';

/**
 * Tiles of soft ground with ruts in them, each one square metre with 16 x 16 cells. `at` holds two numbers per tile: metres along the
 * core's x and y axes (in three.js x and -z). `depth` holds 256 per tile, x fastest: how far the ground lies below where you made it
 * [m]; heaps are below zero.
 */
export interface RutTiles { step: number; epoch: number; /** These are all tiles there are; the ground is even everywhere else. */ all: boolean; count: number; at: Int32Array; depth: Float32Array }

/**
 * The depth of the ruts in a rectangle, ready for a texture: `width` x `height` cells of 1/16 m, columns along the core's x and rows
 * along its y axis (the vehicle's left; -z in three.js), just as in `addHeightfield`.
 *
 * ```ts
 * const map = world.rutMap({ corner: { x: 0, y: 0, z: 40 }, nx: 60, ny: 40 });      // 60 m x 40 m
 * const texture = new DataTexture(map.depth, map.width, map.height, RedFormat, FloatType);
 * function frame(dt) { world.step(dt); if (map.update()) texture.needsUpdate = true; }
 * ```
 */
export class RutMap {
  readonly width: number; readonly height: number; readonly depth: Float32Array;
  /** Tiles that the last update changed: numbers below nx * ny, counted along the rows. After `rebuilt` everything may have changed. */
  readonly changed: number[] = []; rebuilt = false;
  private readonly x0: number; private readonly y0: number; private seen = -1; private epoch = -1;
  /** @internal */ constructor(frame: Frame, corner: Vec3, readonly nx: number, readonly ny: number, private readonly ask: (since: number, epoch: number) => RutTiles | null) {
    const [x, y] = frame.toCore(corner); this.x0 = Math.round(x); this.y0 = Math.round(y); this.width = 16 * nx; this.height = 16 * ny; this.depth = new Float32Array(this.width * this.height);
  }
  /** Brings the depths up to date. Returns whether anything has changed. */
  update(): boolean {
    const r = this.ask(this.seen, this.epoch); this.changed.length = 0; this.rebuilt = false; if (!r || (r.step === this.seen && r.epoch === this.epoch)) return false;
    const first = this.seen < 0; this.seen = r.step; this.epoch = r.epoch; if (r.all) { this.depth.fill(0); this.rebuilt = true; }
    for (let k = 0; k < r.count; ++k) {
      const x = r.at[2 * k] - this.x0, y = r.at[2 * k + 1] - this.y0; if (x < 0 || y < 0 || x >= this.nx || y >= this.ny) continue; this.changed.push(y * this.nx + x);
      for (let j = 0; j < 16; ++j) this.depth.set(r.depth.subarray(256 * k + 16 * j, 256 * k + 16 * j + 16), (16 * y + j) * this.width + 16 * x);
    }
    return this.changed.length > 0 || (this.rebuilt && !first);
  }
}
