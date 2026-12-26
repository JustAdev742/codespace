// Cloth, stretched out on hooks along the side of a road; and on each of them, sewn, one thing that somebody has said
// about her. When it is taken back it unpicks itself, and there is only the cloth, with the holes in it.

import * as THREE from 'three';
import type { Made } from '../sculpt/jobs.ts';
import type { ThingName } from '../sculpt/things.ts';
import { geometryOf } from './freight.ts';
import type { Piece } from '../sim/cost.ts';
import { FRAME } from '../sim/city.ts';
import { thinner } from './coarse.ts';
import { Press, sheet, type Sheet } from './draft.ts';
import { OVER, satin } from './hoop.ts';
import { heightFor, type Likeness } from './likeness.ts';
import { BROUGHT, paint } from './paint.ts';
import { dots } from './pocket.ts';
import { merge, pair, spotsOf, type Put } from './set.ts';

const N = 640;
/** How much cloth there is on one, inside the hooks. */
const WIDE = 2 * (FRAME.half - 0.085);
const HIGH = FRAME.top - FRAME.foot - 0.06;
const MIDDLE = (FRAME.top + FRAME.foot) / 2;
const BROAD = WIDE / HIGH;

interface Hung {
  mesh: THREE.Mesh;
  mat: THREE.Material;
  /** Its drawing, and that sewn, and that on cloth. */
  sheet: Sheet;
  thread: THREE.ShaderMaterial;
  on: THREE.WebGLRenderTarget;
  /** How much of it there is, how much there ought to be, and how much there was when it was last looked at. */
  done: number;
  to: number;
  was: number;
  /** Sewn down round the edge as well. */
  fast: { value: number };
  /** Somebody has got hold of a thread of it. */
  pulled: { value: number };
  piece: Piece | null;
}

const PICTURE = /* glsl */ `
uniform sampler2D uSewn;
uniform float uFast;
uniform float uPulled;
uniform float uHoles;`;

export class Stretched {
  readonly group = new THREE.Group();
  private readonly hung: Hung[] = [];
  private frames: THREE.Mesh | null = null;
  /** Where they are standing. */
  private count = '';
  private readonly press = new Press(dots(N), BROAD);
  private readonly page = new THREE.Scene();
  private readonly flat = new THREE.OrthographicCamera((-OVER * BROAD) / 2, (OVER * BROAD) / 2, OVER / 2, -OVER / 2, 0, 1);
  private readonly quad: THREE.Mesh<THREE.PlaneGeometry, THREE.Material>;
  private readonly made: Record<ThingName, Made>;
  /** Which of them still have to be drawn. */
  private due: number[] = [];

  constructor(made: Record<ThingName, Made>, n = 5) {
    this.made = made;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(OVER * BROAD, OVER), new THREE.MeshBasicMaterial());
    this.quad.frustumCulled = false;
    this.page.add(this.quad);
    const cloth = new THREE.PlaneGeometry(WIDE, HIGH, 18, 16);
    const m = cloth.attributes.position as THREE.BufferAttribute;
    const count = m.count;
    // It is pulled from every side at once, and it goes in between the hooks.
    for (let i = 0; i < count; i++) {
      const [x, y] = [m.getX(i) / WIDE, m.getY(i) / HIGH];
      const edge = Math.max(Math.abs(x), Math.abs(y)) * 2;
      const scallop = edge > 0.99 ? 0.012 * (1 - Math.abs(Math.cos((Math.abs(x) > Math.abs(y) ? y * 9 : x * 13) * Math.PI))) : 0;
      m.setXYZ(i, m.getX(i) * (1 - (Math.abs(x) >= Math.abs(y) ? scallop : 0)), m.getY(i) * (1 - (Math.abs(y) > Math.abs(x) ? scallop : 0)) + MIDDLE, 0.055 - 0.012 * (1 - edge));
    }
    cloth.computeVertexNormals();
    const fill = (name: string, size: number, v: readonly number[]): void => {
      const a = new Float32Array(count * size);
      for (let i = 0; i < count; i++) a.set(v, i * size);
      cloth.setAttribute(name, new THREE.BufferAttribute(a, size));
    };
    fill('color', 3, [0.62, 0.475, 0.29]);
    fill('aSurf', 4, [2, 5.2, 0.94, 0.55]);
    fill('aBake', 2, [1, 0]);
    for (let i = 0; i < n; i++) {
      const to = sheet(dots(N), BROAD);
      const on = new THREE.WebGLRenderTarget(Math.round(dots(N) * BROAD), dots(N), { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, type: THREE.HalfFloatType, anisotropy: 4 });
      const thread = satin(to);
      const u = thread.uniforms;
      Object.assign(u, { uOver: { value: OVER }, uBroad: { value: BROAD }, uRows: { value: 96 }, uBare: { value: 1 }, uHem: { value: 0.1 } });
      const [fast, pulled, holes] = [{ value: 0 }, { value: 0 }, { value: 0 }];
      const mat = paint({
        key: 'stretched', loose: true, side: THREE.DoubleSide,
        uniforms: { uSewn: { value: on.texture }, uFast: fast, uPulled: pulled, uHoles: holes, uBrought: BROUGHT },
        sway: /* glsl */ `{
  // The wind gets behind it.
  vec2 in1 = 1.0 - pow(abs(vec2(transformed.x / ${(WIDE / 2).toFixed(3)}, (transformed.y - ${MIDDLE.toFixed(3)}) / ${(HIGH / 2).toFixed(3)})), vec2(2.4));
  float full = max(0.0, in1.x) * max(0.0, in1.y);
  float blow = 0.6 + 0.4 * sin(uTime * 1.7 + modelMatrix[3].x) + 0.3 * sin(uTime * 4.3 + modelMatrix[3].z + transformed.y * 2.0);
  transformed.z += full * (0.05 * blow + 0.008 * sin(uTime * 11.0 + transformed.y * 6.0));
}`,
        declareFragment: PICTURE,
        tint: /* glsl */ `{
  vec2 at = vec2(vRest.x / ${WIDE.toFixed(3)} + 0.5, (vRest.y - ${(MIDDLE - HIGH / 2).toFixed(3)}) / ${HIGH.toFixed(3)});
  vec4 s = texture2D(uSewn, at);
  float on = clamp(s.a * 1.15, 0.0, 1.0);
  // Off to the side there is a shadow of it, and where it was there are holes.
  float under = texture2D(uSewn, at + vec2(-0.006, 0.009)).a;
  vec3 silk = s.rgb / max(s.a, 0.02) * 1.55;
  if (gl_FrontFacing) {
    diffuseColor.rgb *= 1.0 - 0.45 * under * (1.0 - on);
    diffuseColor.rgb = mix(diffuseColor.rgb, silk, on);
  } else {
    // The back of it is only the ends of everything, but anybody could see what it was.
    float ends = 0.5 + 0.5 * sin(at.x * 420.0 + 7.0 * sin(at.y * 90.0)) * sin(at.y * 310.0 + 5.0 * sin(at.x * 70.0));
    diffuseColor.rgb = mix(diffuseColor.rgb * (1.0 - 0.3 * under), silk * 0.62, on * (0.45 + 0.4 * ends));
  }
  float in2 = min(min(at.x, 1.0 - at.x) * ${WIDE.toFixed(3)}, min(at.y, 1.0 - at.y) * ${HIGH.toFixed(3)});
  // Gone all the way round, twice, by somebody who does it for a living.
  float hem = max(smoothstep(0.011, 0.007, abs(in2 - 0.05)), smoothstep(0.011, 0.007, abs(in2 - 0.078)));
  float along = (abs(at.x - 0.5) * ${WIDE.toFixed(3)} > ${(WIDE / 2).toFixed(3)} - in2 - 0.001 ? at.y * ${HIGH.toFixed(3)} : at.x * ${WIDE.toFixed(3)}) / 0.034;
  hem *= smoothstep(0.04, 0.12, fract(along)) * smoothstep(0.96, 0.86, fract(along));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.28, 0.055), hem * uFast);
  totalEmissiveRadiance += silk * on * 0.12 * uPulled;
}`,
      });
      const mesh = new THREE.Mesh(cloth, mat);
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.group.add(mesh);
      this.hung.push({ mesh, mat, sheet: to, thread, on, done: 0, to: 0, was: -1, fast, pulled, piece: null });
    }
    this.group.visible = false;
  }

  /** Puts so many of them where they go, with nothing on them yet. */
  stand(at: readonly { x: number; y: number; z: number; yaw: number }[]): void {
    const where = at.map((p) => `${p.x.toFixed(1)},${p.z.toFixed(1)}`).join(' ');
    if (this.frames) {
      if (this.count === where) return;
      this.group.remove(this.frames);
      thinner.drop(this.frames);
      this.frames.geometry.dispose();
      this.frames = null;
    }
    this.count = where;
    for (const h of this.hung) h.mesh.visible = false;
    if (at.length === 0) return;
    const puts: Put[] = at.map((p) => ({ made: this.made.tenterframe, ...p }));
    const y = Math.min(...puts.map((p) => p.y));
    const low = puts.map((p) => ({ ...p, y: p.y - y }));
    this.frames = pair(geometryOf(merge(low.map((p) => ({ b: p.made.skin, p })))), geometryOf(merge(low.map((p) => ({ b: p.made.shade, p })))), paint({ key: 'still', loose: true, uniforms: { uBrought: BROUGHT } }), spotsOf(low));
    this.frames.position.y = y;
    this.group.add(this.frames);
    this.hung.forEach((h, i) => {
      const p = at[i];
      h.mesh.visible = p !== undefined;
      if (!p) return;
      h.mesh.position.set(p.x, p.y, p.z);
      h.mesh.rotation.y = p.yaw;
    });
  }

  /** What there is to be on each of them. */
  hang(pieces: readonly Piece[], given: readonly string[] = [], just: string | null = null): void {
    this.hung.forEach((h, i) => {
      h.piece = pieces[i] ?? null;
      // The one that has only just been taken back is on there until somebody goes out to look.
      const gone = !h.piece || (h.piece.off && !given.includes('all') && h.piece.said.part !== just) || given.includes(h.piece.said.part);
      h.to = h.done = gone ? 0 : 1.06;
      h.was = -1;
      h.fast.value = h.piece?.fast ? 1 : 0;
    });
    this.due = pieces.map((_, i) => i).filter((i) => i < this.hung.length);
  }
  /** One of them comes to bits. */
  lose(i: number): void {
    const h = this.hung[i];
    if (h) h.to = 0;
  }
  fasten(i: number): void {
    const h = this.hung[i];
    if (h) h.fast.value = Math.max(h.fast.value, 0.001);
  }
  pull(i: number, k: number): void {
    this.hung.forEach((h, n) => (h.pulled.value = n === i ? k : 0));
  }
  /** The middle of one, in the world. */
  middle(i: number, out: THREE.Vector3): THREE.Vector3 {
    const h = this.hung[i];
    return h ? out.set(0, MIDDLE + 0.1, 0.08).applyEuler(h.mesh.rotation).add(h.mesh.position) : out.set(0, 0, 0);
  }
  get ready(): boolean {
    return this.due.length === 0;
  }

  /** Draws whichever is next, if there is one, and goes over any that have changed. */
  update(r: THREE.WebGLRenderer, dt: number, who: (hero: number) => Likeness | null, all = false): void {
    if (!this.group.visible) return;
    while (this.due.length > 0) {
      const i = this.due[0] as number;
      const h = this.hung[i] as Hung;
      const by = h.piece && who(h.piece.hero);
      if (h.piece && !by) break;
      this.due.shift();
      if (!h.piece || !by) continue;
      by.wear([h.piece.said], []);
      by.cut();
      const tall = heightFor([h.piece.said], 2.5) * 1.03;
      by.look(tall, 0.32, BROAD, 0, 0.09);
      by.update(0.05, by.facing - 0.42);
      by.draw(r, this.press, h.sheet);
      by.face(h.thread, OVER * BROAD, OVER);
      h.was = -1;
      if (!all) break;
    }
    for (const h of this.hung) {
      if (!h.piece) continue;
      if (h.fast.value > 0) h.fast.value = Math.min(1, h.fast.value + dt * 0.7);
      h.done += Math.max(-dt * 0.55, Math.min(dt * 0.9, h.to - h.done));
      if (Math.abs(h.done - h.was) < 1e-4) continue;
      h.was = h.done;
      h.thread.uniforms.uDone!.value = h.done;
      const m = this.quad;
      m.material = h.thread;
      const clear = r.getClearAlpha();
      r.setClearAlpha(0);
      r.setRenderTarget(h.on);
      r.clear();
      r.render(this.page, this.flat);
      r.setRenderTarget(null);
      r.setClearAlpha(clear);
    }
  }
  dispose(): void {
    this.press.dispose();
  }
}
