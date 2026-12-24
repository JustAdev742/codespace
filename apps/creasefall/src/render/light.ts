import { Color, Vector3 } from 'three/webgpu';
import { DEG, clamp01, lerp, smoothstep } from '../core/math.ts';
import type { PaperWorld } from './paper.ts';

/** One hour of the evening, in sRGB. Bands are the sheets of the sky, horizon first. */
interface Hour {
  at: number;
  /** Height of the sun over the horizon and where it stands, in degrees. */
  height: number; turn: number;
  sun: string; strength: number;
  above: string; below: string; fill: number;
  bands: readonly [string, string, string, string, string, string, string];
  /** The torn white edge of those sheets, the clouds, and the glow round the sun. */
  lip: string; cloud: string; glow: string;
  /** What distance fades into: towards the sun, and away from it. */
  horizon: string; haze: string; far: string;
  /** How strongly lanterns and lamps stand out. */
  lamps: number;
}

/**
 * A match begins in the afternoon and ends at dusk. The sun goes down by as much as the ink comes up, so how late
 * it is can be read off any shadow. Even the last hour keeps enough light from above to see everybody by.
 */
const HOURS: readonly Hour[] = [
  {
    at: 0, height: 31, turn: 24.7, sun: '#ffdcae', strength: 4.5, above: '#bcd5e2', below: '#d99a80', fill: 1.55,
    bands: ['#f7cba6', '#f7dab9', '#f3e4c9', '#e0e3d2', '#c2d6d1', '#a2c3c6', '#86aeb8'],
    lip: '#f7f2e9', cloud: '#ffffff', glow: '#ffdcae', horizon: '#f6dcbe', haze: '#ccd9d4', far: '#658090', lamps: 1,
  },
  {
    at: 0.42, height: 21, turn: 31, sun: '#ffc98a', strength: 4.7, above: '#b6cbd8', below: '#dc9678', fill: 1.42,
    bands: ['#f6b585', '#f8c998', '#f6d9b0', '#e8dcc0', '#c4d0c4', '#95b7ba', '#6f9ba8'],
    lip: '#fbf0dd', cloud: '#ffeedd', glow: '#ffc27c', horizon: '#f7c899', haze: '#d2cfbf', far: '#5d7a8a', lamps: 1.15,
  },
  {
    at: 0.78, height: 13.5, turn: 38, sun: '#ffab6c', strength: 4.5, above: '#a9b9cb', below: '#cf8570', fill: 1.4,
    bands: ['#f08d62', '#f5a878', '#f3c096', '#d9bfa4', '#a3b0ab', '#6c919b', '#47748a'],
    lip: '#fbe2c4', cloud: '#ffd3b4', glow: '#ff9a5a', horizon: '#f2a676', haze: '#bdb0a6', far: '#486578', lamps: 1.5,
  },
  {
    at: 1, height: 10.5, turn: 43, sun: '#ff9d68', strength: 4.1, above: '#9bb2c8', below: '#b57b68', fill: 1.6,
    bands: ['#e8744f', '#ef9267', '#e6ac82', '#a8aca0', '#66899a', '#3d667b', '#264a62'],
    lip: '#f2cfae', cloud: '#f3b79c', glow: '#ff935c', horizon: '#dd8562', haze: '#948f95', far: '#2f4a5e', lamps: 2,
  },
];

const a = new Color(), b = new Color();

/** Where the light of an hour is kept, and what it is written to. */
export class Daylight {
  readonly dir = new Vector3(1, 0, 0);
  readonly sun = new Color();
  readonly above = new Color();
  readonly below = new Color();
  strength = 0;
  fill = 0;
  private now = -1;

  private readonly mix = (k: number, x: string, y: string, out: Color): Color => out.copy(a.set(x)).lerp(b.set(y), k);

  /** Sets the hour, 0-1. Returns whether anything changed. */
  set(hour: number, world: PaperWorld): boolean {
    const h = clamp01(hour);
    if (Math.abs(h - this.now) < 1e-5) return false;
    this.now = h;
    let i = 0;
    while (i < HOURS.length - 2 && h > HOURS[i + 1]!.at) i++;
    const p = HOURS[i]!, q = HOURS[i + 1]!, k = clamp01((h - p.at) / (q.at - p.at)), c = new Color(), num = (x: number, y: number): number => lerp(x, y, k);
    const height = num(p.height, q.height) * DEG, turn = num(p.turn, q.turn) * DEG;
    this.dir.set(Math.cos(height) * Math.cos(turn), Math.sin(height), Math.cos(height) * Math.sin(turn));
    this.mix(k, p.sun, q.sun, this.sun); this.mix(k, p.above, q.above, this.above); this.mix(k, p.below, q.below, this.below);
    this.strength = num(p.strength, q.strength); this.fill = num(p.fill, q.fill);
    const put = (u: { value: { set(x: number, y: number, z: number): void } }, x: string, y: string): void => { this.mix(k, x, y, c); u.value.set(c.r, c.g, c.b); };
    world.sunDir.value.copy(this.dir);
    world.bands.forEach((u, n) => put(u, p.bands[n]!, q.bands[n]!));
    put(world.lip, p.lip, q.lip); put(world.cloud, p.cloud, q.cloud); put(world.glow, p.glow, q.glow);
    put(world.horizon, p.horizon, q.horizon); put(world.haze, p.haze, q.haze); put(world.far, p.far, q.far);
    world.lamps.value = num(p.lamps, q.lamps);
    return true;
  }
}

/** The hour of a match: it moves only while the ink does. `done` counts risen phases, `risen` is how far the present one is. */
export const hourOf = (done: number, risen: number, phases: number): number => clamp01((done + smoothstep(0, 1, risen)) / phases) ** 0.72;
