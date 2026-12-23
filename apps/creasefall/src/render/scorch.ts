import { ClampToEdgeWrapping, DataTexture, LinearFilter, RGBAFormat, Vector2 } from 'three/webgpu';
import { exp, mix, positionWorld, smoothstep, texture, uniform, vec3 } from 'three/tsl';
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
  private seen = -1;
  private busy = true;

  constructor(fire: Fire) {
    const n = fire.cols * fire.rows;
    this.data = new Uint8Array(n * 4);
    this.char = new Float32Array(n); this.heat = new Float32Array(n);
    for (let i = 0; i < n; i++) this.data[i * 4 + 2] = fire.dry[i]! * 255;
    this.map = new DataTexture(this.data, fire.cols, fire.rows, RGBAFormat);
    this.map.minFilter = this.map.magFilter = LinearFilter;
    this.map.wrapS = this.map.wrapT = ClampToEdgeWrapping;
    this.map.needsUpdate = true;
    this.origin = uniform(new Vector2(fire.x0, fire.z0)) as Node;
    this.size = uniform(new Vector2(fire.cols * BALANCE.fire.cell, fire.rows * BALANCE.fire.cell)) as Node;
  }

  at(xz: Node): Node { return texture(this.map, xz.sub(this.origin).div(this.size)) as Node; }

  /** Moves the picture towards what the simulation says. Costs nothing once it has caught up. */
  update(sim: Sim, dt: number): void {
    const { fire } = sim;
    if (this.seen !== fire.version || fire.burning.length > 0) { this.seen = fire.version; this.busy = true; }
    if (!this.busy || dt <= 0) return;
    let moving = fire.burning.length > 0;
    const { data, char, heat } = this;
    for (let i = 0; i < char.length; i++) {
      const s = fire.state[i]!;
      if (s === 0 && char[i] === 0 && heat[i] === 0) continue;
      const age = (sim.tick - fire.since[i]!) * DT;
      const wantChar = s === BURNT ? 1 : s === BURNING ? clamp01(age / (BALANCE.fire.grassBurn * 0.7)) * 0.96 : 0;
      const wantHeat = s === BURNING ? 1 : 0;
      char[i] = Math.max(char[i]! - dt * 0.3, Math.min(char[i]! + dt * 2, wantChar));
      heat[i] = Math.max(heat[i]! - dt * 0.45, Math.min(heat[i]! + dt * 3, wantHeat));
      if (char[i] !== wantChar || heat[i] !== wantHeat) moving = true;
      data[i * 4] = Math.round(char[i]! * 255);
      data[i * 4 + 1] = Math.round(heat[i]! * 255);
    }
    this.busy = moving;
    this.map.needsUpdate = true;
  }

  /** Ragged noise that turns the soft dots into torn edges. */
  private rough(world: PaperWorld): { broad: Node; fine: Node } {
    const p = positionWorld.xz as Node;
    return { broad: (texture(world.grain, p.mul(0.061)) as Node).g.sub(0.5), fine: (texture(world.grain, p.mul(0.37)) as Node).g.sub(0.5) };
  }

  /** Straw where the grass is dry, then a brown rim, then ash. */
  paint(world: PaperWorld, col: Node): Node {
    const s = this.at(positionWorld.xz), { broad, fine } = this.rough(world);
    const dry = smoothstep(0.46, 0.51, s.b.add(broad.mul(0.8)).add(fine.mul(0.35))) as Node;
    const straw = vec3(0.76, 0.5, 0.17).mul(col.g.mul(1.5).add(0.42)) as Node;
    const grass = mix(col, straw, dry.mul(0.6)) as Node;
    const burnt = s.r.add(broad.mul(0.55).add(fine.mul(0.5)).mul(smoothstep(0, 0.12, s.r))) as Node;
    const brown = mix(grass, grass.mul(vec3(0.42, 0.27, 0.19)), smoothstep(0.12, 0.42, burnt).mul(0.9)) as Node;
    const flecks = (texture(world.grain, (positionWorld as Node).xz.mul(1.3)) as Node).r;
    const ash = vec3(0.021, 0.02, 0.024).add(vec3(0.16, 0.15, 0.15).mul(smoothstep(0.56, 0.78, flecks))) as Node;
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

