// The same car a second time, as nodes and beams in a classic explicit solver at 2000 Hz: the baseline of the benchmark, compiled with the same
// flags. It gets the same pedals and drives beside the player's car on the flat, up to the same wall. Drawn as what it is: lines, coloured by load.
import * as THREE from 'three';

interface Module {
  HEAPF32: Float32Array; HEAP32: Int32Array; stringToNewUTF8(s: string): number; _free(p: number): void;
  _nbw_create(json: number): number; _nbw_destroy(s: number): void; _nbw_place(s: number, speed: number, wall: number): void; _nbw_step(s: number, steps: number, dt: number, throttle: number, brake: number, steer: number): void;
  _nbw_node_count(s: number): number; _nbw_beam_count(s: number): number; _nbw_nodes(s: number): number; _nbw_beams(s: number): number; _nbw_loads(s: number): number; _nbw_speed(s: number): number;
  _nbw_save(s: number): number; _nbw_restore(s: number, c: number): void; _nbw_forget(c: number): void;
}
export const BASELINE_HZ = 2000;
let module: Promise<Module> | null = null;
const calm = new THREE.Color(0x86a9c9), busy = new THREE.Color(0xfbb315), over = new THREE.Color(0xff3a14);

export class NodeBeamCar {
  readonly group = new THREE.Group(); readonly nodes: number; readonly beams: number;
  private lines: THREE.LineSegments; private at: Float32Array; private colour: Float32Array; private last: Float32Array; private stale = true; private c = new THREE.Color();
  private constructor(private m: Module, private s: number, private wall: number, private speed: number) {
    m._nbw_place(s, speed, wall); this.nodes = m._nbw_node_count(s); this.beams = m._nbw_beam_count(s); this.last = new Float32Array(4 * this.nodes);
    this.at = new Float32Array(6 * this.beams); this.colour = new Float32Array(6 * this.beams); const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.at, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(this.colour, 3).setUsage(THREE.DynamicDrawUsage));
    this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, toneMapped: false })); this.lines.frustumCulled = false; this.group.add(this.lines); this.remember();
  }
  /** `x`, `y`, `z`: where the middle of its front axle starts; it looks east. `wall`: how far the wall is from there. */
  static async create(file: string, x: number, y: number, z: number, speed: number, wall: number): Promise<NodeBeamCar> {
    module ??= import('../../../build/web/nodebeam.mjs').then(f => f.default() as Promise<Module>); const m = await module, text = m.stringToNewUTF8(file), s = m._nbw_create(text); m._free(text);
    if (!s) throw new Error('the baseline cannot be made from this vehicle file'); const car = new NodeBeamCar(m, s, wall, speed); car.group.position.set(x, y, z); return car;
  }
  reset(): void { this.m._nbw_place(this.s, this.speed, this.wall); this.remember(); }
  remember(): void { const p = this.m._nbw_nodes(this.s) >> 2; this.last.set(this.m.HEAPF32.subarray(p, p + 4 * this.nodes)); }
  step(seconds: number, throttle: number, brake: number, steer: number): void { this.m._nbw_step(this.s, Math.round(seconds * BASELINE_HZ), 1 / BASELINE_HZ, throttle, brake, steer); this.stale = true; }
  get kmh(): number { return this.m._nbw_speed(this.s) * 3.6; }
  save(): number { return this.m._nbw_save(this.s); }
  restore(state: number): void { this.m._nbw_restore(this.s, state); this.remember(); this.stale = true; }
  forget(state: number): void { this.m._nbw_forget(state); }
  /** Poses the lines between the last two ticks. */
  draw(alpha: number): void {
    const m = this.m, beams = m._nbw_beams(this.s) >> 2, loads = m._nbw_loads(this.s) >> 2, now = m._nbw_nodes(this.s) >> 2, F = m.HEAPF32, I = m.HEAP32, A = this.last;
    for (let i = 0; i < this.beams; ++i) for (let e = 0; e < 2; ++e) {
      const n = I[beams + 2 * i + e], o = 6 * i + 3 * e; if (n < 0) { this.at[o] = this.at[o + 1] = this.at[o + 2] = 0; continue; }
      const k = 4 * n, x = A[k] + (F[now + k] - A[k]) * alpha, y = A[k + 1] + (F[now + k + 1] - A[k + 1]) * alpha, z = A[k + 2] + (F[now + k + 2] - A[k + 2]) * alpha; this.at[o] = x; this.at[o + 1] = z; this.at[o + 2] = -y;
      if (this.stale) { const l = Math.min(1, F[loads + i]); (l < 0.5 ? this.c.lerpColors(calm, busy, l * 2) : this.c.lerpColors(busy, over, l * 2 - 1)).toArray(this.colour, o); }
    }
    const g = this.lines.geometry; g.attributes.position.needsUpdate = true; if (this.stale) g.attributes.color.needsUpdate = true; this.stale = false;
  }
  remove(): void { this.group.removeFromParent(); this.lines.geometry.dispose(); this.m._nbw_destroy(this.s); }
}
