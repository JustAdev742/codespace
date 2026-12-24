import { ClampToEdgeWrapping, DataTexture, LinearFilter, RGBAFormat, Vector2 } from 'three/webgpu';
import { exp, float, max, min, mix, positionWorld, smoothstep, texture, uniform, vec2, vec3 } from 'three/tsl';
import { BALANCE, DT } from '../config/balance.ts';
import { clamp01 } from '../core/math.ts';
import { BURNING, BURNT } from '../sim/fire.ts';
import type { Fire } from '../sim/fire.ts';
import type { Sim } from '../sim/sim.ts';
import type { Node, PaperWorld } from './paper.ts';

/** Linear colour of a flame's light. */
export const EMBER = vec3(1.0, 0.23, 0.035) as Node;

/**
 * What fire has done to the ground, kept as a small picture with one dot per square of the fire grid.
 * The ground and the grass read it. R is ash, G is how hot it still is, B is how dry the grass was.
 */
export class Scorch {
  readonly map: DataTexture;
  private readonly data: Uint8Array;
  private readonly char: Float32Array;
  private readonly heat: Float32Array;
  private readonly origin: Node;
  private readonly size: Node;
  /** Cells whose picture has not caught up with the simulation yet. */
  private readonly moving = new Set<number>();
  private seen = -1;
  private sweep = 0;
  private since = 0;

  /** `wear` says how trodden the ground is at a place, 0-1. */
  constructor(fire: Fire, wear?: (x: number, z: number) => number) {
    const n = fire.cols * fire.rows;
    this.data = new Uint8Array(n * 4);
    this.char = new Float32Array(n); this.heat = new Float32Array(n);
    const cell = BALANCE.fire.cell;
    for (let i = 0; i < n; i++) {
      this.data[i * 4 + 2] = fire.dry[i]! * 255;
      if (wear) this.data[i * 4 + 3] = clamp01(wear(fire.x0 + ((i % fire.cols) + 0.5) * cell, fire.z0 + (Math.floor(i / fire.cols) + 0.5) * cell)) * 255;
    }
    this.map = new DataTexture(this.data, fire.cols, fire.rows, RGBAFormat);
    this.map.minFilter = this.map.magFilter = LinearFilter;
    this.map.wrapS = this.map.wrapT = ClampToEdgeWrapping;
    this.map.needsUpdate = true;
    this.origin = uniform(new Vector2(fire.x0, fire.z0)) as Node;
    this.size = uniform(new Vector2(fire.cols * BALANCE.fire.cell, fire.rows * BALANCE.fire.cell)) as Node;
  }

  at(xz: Node): Node { return texture(this.map, xz.sub(this.origin).div(this.size)) as Node; }

  /** Wipes the picture for a new match on the same ground. */
  reset(): void {
    this.char.fill(0); this.heat.fill(0); this.moving.clear();
    for (let i = 0; i < this.data.length; i += 4) this.data[i] = this.data[i + 1] = 0;
    this.seen = -1;
    this.map.needsUpdate = true;
  }

  /** Moves the picture towards what the simulation says. Costs nothing once it has caught up. */
  update(sim: Sim, dt: number): void {
    const { fire } = sim, { data, char, heat, moving } = this;
    for (const i of fire.burning) moving.add(i);
    this.sweep += dt;
    // What burnt out or grew back shows up in the version. A look over the whole island now and then is enough.
    if (this.seen !== fire.version && this.sweep > 0.4) {
      this.seen = fire.version; this.sweep = 0;
      for (let i = 0; i < char.length; i++) if (fire.state[i] !== 0 || char[i] !== 0) moving.add(i);
    }
    if (moving.size === 0 || dt <= 0) return;
    this.since += dt;
    for (const i of moving) {
      const s = fire.state[i]!, age = (sim.tick - fire.since[i]!) * DT;
      const wantChar = s === BURNT ? 1 : s === BURNING ? clamp01(age / (BALANCE.fire.grassBurn * 0.7)) * 0.96 : 0;
      const wantHeat = s === BURNING ? 1 : 0;
      char[i] = Math.max(char[i]! - dt * 0.3, Math.min(char[i]! + dt * 2, wantChar));
      heat[i] = Math.max(heat[i]! - dt * 0.45, Math.min(heat[i]! + dt * 3, wantHeat));
      if (char[i] === wantChar && heat[i] === wantHeat && s !== BURNING) moving.delete(i);
      data[i * 4] = Math.round(char[i]! * 255);
      data[i * 4 + 1] = Math.round(heat[i]! * 255);
    }
    // Sending the picture costs more than drawing it, so a big one goes out at half the rate.
    if (this.since < 0.03 && data.length > 200_000 && moving.size > 0) return;
    this.since = 0;
    this.map.needsUpdate = true;
  }

  /** Ragged noise that turns the soft dots into torn edges. */
  private rough(world: PaperWorld): { broad: Node; fine: Node } {
    const p = positionWorld.xz as Node;
    return { broad: (texture(world.grain, p.mul(0.061)) as Node).g.sub(0.5), fine: (texture(world.grain, p.mul(0.37)) as Node).g.sub(0.5) };
  }

  /** Straw where the grass is dry, then a brown rim, then ash. With `tracks`, trodden ground is laid over it as cream sheets. */
  paint(world: PaperWorld, col: Node, tracks = false): Node {
    const s = this.at(positionWorld.xz), { broad, fine } = this.rough(world);
    if (tracks) return this.scorched(world, this.track(world, this.straw(col, s, broad, fine), s, broad, fine), s, broad, fine);
    return this.scorched(world, this.straw(col, s, broad, fine), s, broad, fine);
  }

  private straw(col: Node, s: Node, broad: Node, fine: Node): Node {
    const dry = smoothstep(0.46, 0.51, s.b.add(broad.mul(0.8)).add(fine.mul(0.35))) as Node;
    const straw = vec3(0.8, 0.455, 0.2).mul(col.g.mul(1.5).add(0.42)) as Node;
    return mix(col, straw, dry.mul(0.6)) as Node;
  }

  /** A sheet laid over the grass: a torn edge with a shadow under it, folded in squares like a map that was carried. */
  private track(world: PaperWorld, col: Node, s: Node, broad: Node, fine: Node): Node {
    const p = positionWorld as Node, edge = s.a.add(broad.mul(0.34)).add(fine.mul(0.2)).sub(0.5).toVar() as Node;
    const g = vec2(p.x.mul(0.96).add(p.z.mul(0.28)), p.z.mul(0.96).sub(p.x.mul(0.28))).div(5.4) as Node;
    const cell = g.fract().sub(0.5).abs().sub(0.5).abs().mul(5.4) as Node, near = min(cell.x, cell.y), px = max(g.fwidth().mul(5.4).length(), 1e-4) as Node;
    const fold = float(1).sub(smoothstep(0.018, float(0.018).add(px), near)).mul(min(1, float(0.045).div(px))) as Node;
    const checker = g.floor().dot(vec2(1, 1)).mod(2).mul(0.05).sub(0.025) as Node, tooth = (texture(world.grain, p.xz.mul(1.1)) as Node).r.sub(0.5).mul(0.1) as Node;
    const sheet = vec3(0.86, 0.755, 0.6).mul(checker.add(tooth).add(0.98).sub(exp(near.mul(-4.5)).mul(0.1))).add(vec3(0.13, 0.12, 0.1).mul(fold)) as Node;
    const shadow = smoothstep(-0.16, 0, edge).mul(0.3) as Node, soft = max(edge.fwidth(), 0.012) as Node;
    return mix(col.mul(float(1).sub(shadow)), sheet, smoothstep(soft.negate(), soft, edge)) as Node;
  }

  private scorched(world: PaperWorld, grass: Node, s: Node, broad: Node, fine: Node): Node {
    const burnt = s.r.add(broad.mul(0.55).add(fine.mul(0.5)).mul(smoothstep(0, 0.12, s.r))) as Node;
    const brown = mix(grass, grass.mul(vec3(0.42, 0.27, 0.19)), smoothstep(0.12, 0.42, burnt).mul(0.9)) as Node;
    const flecks = (texture(world.grain, (positionWorld as Node).xz.mul(1.3)) as Node).r;
    // Charred paper, not a hole: every fold keeps a tone of its own, and pale ash gathers in drifts.
    const tone = grass.g.mul(1.5).add(0.55) as Node, drifts = smoothstep(-0.04, 0.2, broad.add(fine.mul(0.5))) as Node;
    const ash = vec3(0.06, 0.053, 0.055).mul(tone).add(vec3(0.115, 0.104, 0.1).mul(drifts)).add(vec3(0.17, 0.155, 0.15).mul(smoothstep(0.56, 0.78, flecks))) as Node;
    return mix(brown, ash, smoothstep(0.44, 0.56, burnt).mul(0.95)) as Node;
  }

  /** Embers along the front and in the cracks behind it, and the light the flames throw around them. */
  glow(world: PaperWorld): Node {
    const s = this.at(positionWorld.xz), { broad, fine } = this.rough(world);
    const burnt = s.r.add(broad.mul(0.55).add(fine.mul(0.5)).mul(smoothstep(0, 0.12, s.r))) as Node;
    const front = exp(burnt.sub(0.47).abs().mul(-17)) as Node;
    const cracks = smoothstep(0.13, 0.2, fine).mul(smoothstep(0.5, 0.7, burnt)).mul(0.45) as Node;
    return EMBER.mul(s.g.mul(front.add(cracks).mul(1.5).add(smoothstep(0.62, 0.4, burnt).mul(0.07).add(0.012))));
  }

  /** For things that stand on the ground: how burnt it is at their foot, read in the vertex shader. */
  foot(xz: Node): Node { return (texture(this.map, xz.sub(this.origin).div(this.size)) as Node).level(0); }
}

