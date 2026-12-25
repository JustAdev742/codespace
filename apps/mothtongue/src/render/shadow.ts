// Her shadow, which hears about things before she does and can't keep them to itself. Whatever she is about to
// be told she is, it has a go at first: gets up on somebody else's legs, wavers like something seen in a river,
// or goes down between the stones and isn't there. None of it is done to her, only to what the light makes of her.

import * as THREE from 'three';
import type { Hero } from '../sim/types.ts';
import type { ThingId } from '../sim/tale.ts';
import { clamp, lerp, smooth } from '../sim/vec.ts';
import { OUT } from '../sim/valley.ts';
import { night } from './paint.ts';

/** Everything from her hem up goes up as it is; what is below that has to make up the difference. */
const HEM = 0.34;

/** For whatever the light goes round: where a bit of her is, and where the shadow thinks it is. */
export const ACT = /* glsl */ `
uniform vec4 uAct;
uniform vec2 uSide;
uniform vec3 uSwell;
vec3 act(vec3 p) {
  float y = (p.y - uAct.x) * uSwell.z;
  p.xz = uSwell.xy + (p.xz - uSwell.xy) * uSwell.z;
  float up = clamp(y / ${HEM.toFixed(2)}, 0.0, 1.0);
  p.xz += uSide * uAct.z * up * (sin(y * 9.0 - uTime * 6.5) + 0.45 * sin(y * 19.0 + uTime * 4.1)) * 0.085;
  p.y = uAct.x + (y + uAct.y * up) * (1.0 - uAct.w);
  return p;
}
`;

/** How far up each of them puts it, for a moment. */
const STILTS: Partial<Record<ThingId, number>> = { strides: 1.55, hooves: 0.62, dance: 0.36, honest: 0.3 };
/** And some of them it only shakes at. */
const SHAKES: ReadonlySet<ThingId | null> = new Set(['river', 'ghost', 'dead', 'night', 'rain', 'frost']);

export class Shadow {
  /** Where its feet are, how far up it has got, how much it wavers, and how much of it has gone. */
  private readonly act = { value: new THREE.Vector4() };
  /** Across the light, so that whatever it does can be seen on a wall. */
  private readonly side = { value: new THREE.Vector2(OUT.z, -OUT.x) };
  /** Where she is, and how many times her size it has got. */
  private readonly swell = { value: new THREE.Vector3(0, 0, 1) };
  readonly uniforms = { uAct: this.act, uSide: this.side, uSwell: this.swell, uTime: night.uTime };
  private big = 1;
  private up = 0;
  private v = 0;
  private wave = 0;
  private sunk = 0;
  /** What it is showing off about, and for how long it has been. */
  private what: ThingId | null = null;
  private t = 0;

  /** The two sorts of lamp want to be told separately. */
  wear(mesh: THREE.Mesh): void {
    const bend = (m: THREE.Material): THREE.Material => {
      m.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, this.uniforms);
        s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nuniform float uTime;\n${ACT}`).replace('#include <skinning_vertex>', '#include <skinning_vertex>\ntransformed = act(transformed);');
      };
      return m;
    };
    mesh.customDepthMaterial = bend(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
    mesh.customDistanceMaterial = bend(new THREE.MeshDistanceMaterial());
  }

  /** It has heard something. */
  hear(thing: ThingId): void {
    this.what = thing;
    this.t = 0;
  }

  begin(): void {
    this.what = null;
    this.up = this.v = this.wave = this.sunk = 0;
    this.big = 1;
  }

  /** Whether there is anything left of it to see. */
  get gone(): boolean {
    return this.sunk > 0.97;
  }

  /** `only`: what everybody is looking at it for. */
  update(h: Hero, at: { x: number; y: number; z: number }, dt: number, only: ThingId | null = null): void {
    this.t += dt;
    const feet = at.y;
    const has = (x: ThingId): boolean => h.said.some((s) => s.thing === x);
    // Up with a bounce, and down again once she has the real ones.
    const hops = this.what === 'dance' ? 0.5 + 0.5 * Math.sin(this.t * 13) : 1;
    const to = this.what && this.t < 2.1 ? (STILTS[this.what] ?? 0) * hops : 0;
    const o = to > this.up ? 13 : 8.5;
    const f = 1 + 2 * dt * 0.42 * o;
    const det = 1 / (f + dt * dt * o * o);
    const was = this.up;
    this.up = (f * was + dt * this.v + dt * dt * o * o * to) * det;
    this.v = (this.v + dt * o * o * (to - was)) * det;
    const wet = SHAKES.has(this.what) && this.t < 2.4 ? 1 : has('river') || has('ghost') ? 0.32 : 0;
    this.wave += (wet - this.wave) * (1 - Math.exp(-dt * 6));
    // Gone is gone; but it can't keep away if there is something new to try on.
    const none = only && only !== 'unseen' ? false : (this.what === 'unseen' && this.t < 3) || has('unseen');
    this.sunk = clamp(this.sunk + (none ? dt / 0.42 : -dt / 0.5), 0, 1);
    // It fills the whole of the light, before what is filling it has turned up.
    const huge = this.what === 'giant' && this.t < 1.25 ? 1 + 0.7 * smooth(clamp(this.t / 0.95, 0, 1)) : 1;
    this.big += (huge - this.big) * (1 - Math.exp(-dt * (huge > this.big ? 16 : 7)));
    this.swell.value.set(at.x, at.z, this.big);
    this.act.value.set(feet, Math.max(-0.2, this.up), this.wave, lerp(0, 0.995, this.sunk * this.sunk * (3 - 2 * this.sunk)));
  }
}
