/**
 * What a car looks like in the world: the Meshy body (two levels of detail), dark arch liners,
 * four procedural wheels on suspension, steering and spin pivots, and the lamps.
 *
 *   root            world transform (set by the owner every rendered frame)
 *   ├ lean          cosmetic extra roll and pitch about a point near the road, on top of what
 *   │ └ shell       the physics body does, so the body visibly leans and dives; the wheels stay
 *   │   ├ body0/1   on the road
 *   │   └ liners
 *   └ corner x4     wheel centre: rest position plus suspension travel
 *     └ steer       steering angle
 *       ├ brake     disc and caliper (steer, do not turn)
 *       └ mirror    scale.x = -1 on the left so the rim faces outward
 *         └ spin    rolling angle
 *           ├ tyre
 *           └ rim
 *
 * Lamps come from a mask the asset pipeline painted over the body texture (red = headlights,
 * green = tail lights, blue = roof light bar): a shader patch lights them from four uniforms,
 * and repaints the body in any colour (paint.ts). Turn indicators have no place in the mask:
 * they are amber halos at the corners of the car (glow.ts).
 */
import * as THREE from 'three';
import type { VehicleDef } from '../../../shared/content/vehicles';
import { blinkOn, INDICATOR_COLOR, type LampGlow } from './glow';
import type { VehicleTemplate } from './library';
import { bodyMaterial, setPaint, type BodyUniforms } from './paint';
import { brakeMaterial, linerMaterial, rimMaterial, tyreMaterial, wheelGeometries, wheelGeometriesLow } from './wheels';

export interface WheelPose {
  /** Steering angle (rad, positive to the right). */
  steer: number;
  /** Rolling angle (rad, positive rolling forward). */
  spin: number;
  /** Wheel centre above its rest position (m). */
  lift: number;
}

export interface VehicleLook {
  wheels: readonly WheelPose[];
  /** Engine running (daytime running lights). */
  engine: boolean;
  headlights: boolean;
  /** 0..1 brake pedal. */
  brake: number;
  siren: boolean;
  /** Body-frame acceleration (m/s², x right, z backward) for the cosmetic lean. */
  accelX: number;
  accelZ: number;
  /** Turn indicator: -1 left, 1 right, 0 off; `hazard` flashes both sides. */
  indicator?: number;
  hazard?: boolean;
  /** 0 day .. 1 night: how far the lamps carry (halos grow in the dark). */
  night?: number;
}

/** Extra roll and pitch per m/s² on top of the physics body's own (rad). */
const LEAN_ROLL = 0.0036;
const LEAN_PITCH = 0.0018;
const LEAN_MAX = 0.06;
const LEAN_PIVOT = 0.3;

/** Near: full body and wheels; far: the low-poly body and plain wheels. */
export type Detail = 'full' | 'far';

interface Corner {
  corner: THREE.Object3D;
  steer: THREE.Object3D;
  spinHi: THREE.Object3D;
  spinLo: THREE.Object3D;
  hi: THREE.Object3D[];
  lo: THREE.Object3D[];
  restY: number;
  maxLift: number;
}

export class VehicleVisual {
  readonly root = new THREE.Group();
  readonly #lean = new THREE.Group();
  readonly #shell = new THREE.Group();
  readonly #corners: Corner[] = [];
  #body0: THREE.Mesh | null = null;
  #body1: THREE.Mesh | null = null;
  #liners: THREE.Mesh | null = null;
  #material: THREE.MeshStandardMaterial | null = null;
  #uniforms: BodyUniforms | null = null;
  #paint: string | null = null;
  #detail: Detail = 'full';
  #roll = 0;
  #rollV = 0;
  #pitch = 0;
  #pitchV = 0;
  #time = Math.random() * 10;

  constructor(readonly def: VehicleDef) {
    this.root.name = `vehicle:${def.id}`;
    this.#lean.position.y = LEAN_PIVOT;
    this.#shell.position.y = -LEAN_PIVOT;
    this.#lean.add(this.#shell);
    this.root.add(this.#lean);
    this.#buildWheels();
  }

  get loaded(): boolean {
    return this.#body0 !== null;
  }

  /** Attach the body once its model has loaded. */
  setTemplate(t: VehicleTemplate): void {
    if (this.#body0) return;
    const { material, uniforms } = bodyMaterial(t.material, t.file);
    this.#material = material;
    this.#uniforms = uniforms;
    setPaint(uniforms.paint.value, this.#paint);
    const make = (src: THREE.Mesh) => {
      const m = new THREE.Mesh(src.geometry, material);
      m.name = src.name;
      // Quantised geometry: keep the node transform that decodes it.
      m.position.copy(src.position);
      m.quaternion.copy(src.quaternion);
      m.scale.copy(src.scale);
      m.castShadow = true;
      m.receiveShadow = true;
      this.#shell.add(m);
      return m;
    };
    this.#body0 = make(t.lod0);
    this.#body1 = t.lod1 ? make(t.lod1) : null;
    this.#liners = new THREE.Mesh(t.liners, linerMaterial());
    this.#liners.name = 'arch-liners';
    this.#shell.add(this.#liners);
    this.setDetail(this.#detail, true);
  }

  /** Repaint the body (a CSS colour), or null for the colour the model was textured in. */
  setPaint(css: string | null): void {
    this.#paint = css;
    if (this.#uniforms) setPaint(this.#uniforms.paint.value, css);
  }

  get paint(): string | null {
    return this.#paint;
  }

  #buildWheels(): void {
    const def = this.def;
    const b = def.body;
    for (const front of [true, false]) {
      const axle = front ? b.front : b.rear;
      const h = front ? def.front : def.rear;
      const spec = { radius: axle.radius, rimRadius: def.wheels.rimRadius, width: h.tyreWidth, rim: def.wheels.rim };
      const hiGeo = wheelGeometries(spec, def.wheels.caliperColor);
      const loGeo = wheelGeometriesLow(spec);
      const rimMat = rimMaterial(def.wheels.rimColor, def.wheels.rim);
      for (const left of [true, false]) {
        const corner = new THREE.Group();
        corner.name = `${front ? 'front' : 'rear'}-${left ? 'left' : 'right'}`;
        corner.position.set(left ? -axle.halfTrack : axle.halfTrack, axle.y, axle.z);
        const steer = new THREE.Group();
        corner.add(steer);
        const brake = new THREE.Mesh(hiGeo.brake, brakeMaterial());
        const mirror = new THREE.Group();
        if (left) {
          mirror.scale.x = -1;
          brake.scale.x = -1;
        }
        steer.add(brake, mirror);
        const spinHi = new THREE.Group();
        const spinLo = new THREE.Group();
        mirror.add(spinHi, spinLo);
        const tyre = new THREE.Mesh(hiGeo.tyre, tyreMaterial());
        tyre.castShadow = true;
        const rim = new THREE.Mesh(hiGeo.rim, rimMat);
        spinHi.add(tyre, rim);
        const tyreLo = new THREE.Mesh(loGeo.tyre, tyreMaterial());
        tyreLo.castShadow = true;
        const rimLo = new THREE.Mesh(loGeo.rim, rimMat);
        spinLo.add(tyreLo, rimLo);
        this.root.add(corner);
        this.#corners.push({
          corner, steer, spinHi, spinLo, hi: [brake, spinHi], lo: [spinLo], restY: axle.y,
          // The tyre may rise until it nearly touches the arch.
          maxLift: Math.max(0.01, axle.arch - axle.radius - 0.008),
        });
      }
    }
    this.setDetail('full', true);
  }

  setDetail(d: Detail, force = false): void {
    if (d === this.#detail && !force) return;
    this.#detail = d;
    const full = d === 'full';
    if (this.#body0) this.#body0.visible = full || !this.#body1;
    if (this.#body1) this.#body1.visible = !full;
    for (const c of this.#corners) {
      for (const o of c.hi) o.visible = full;
      for (const o of c.lo) o.visible = !full;
    }
  }

  get detail(): Detail {
    return this.#detail;
  }

  /**
   * Pose wheels, lean the body and light the lamps for this frame. Set the root's transform
   * first; with a glow batch and the eye position, lit lamps add their halos.
   */
  update(dt: number, look: VehicleLook, glow?: LampGlow, eye?: THREE.Vector3): void {
    this.#time += dt;
    const corners = this.#corners;
    for (let i = 0; i < corners.length; i++) {
      const c = corners[i]!;
      const w = look.wheels[i];
      if (!w) continue;
      c.corner.position.y = c.restY + Math.min(c.maxLift, w.lift);
      c.steer.rotation.y = -w.steer;
      c.spinHi.rotation.x = -w.spin;
      c.spinLo.rotation.x = -w.spin;
    }

    // Cosmetic lean: a critically damped spring towards the target angles.
    const k = 9;
    const rollT = THREE.MathUtils.clamp(LEAN_ROLL * look.accelX, -LEAN_MAX, LEAN_MAX);
    const pitchT = THREE.MathUtils.clamp(-LEAN_PITCH * look.accelZ, -LEAN_MAX, LEAN_MAX);
    const h = Math.min(dt, 1 / 30);
    this.#rollV += (k * k * (rollT - this.#roll) - 2 * k * this.#rollV) * h;
    this.#roll += this.#rollV * h;
    this.#pitchV += (k * k * (pitchT - this.#pitch) - 2 * k * this.#pitchV) * h;
    this.#pitch += this.#pitchV * h;
    this.#lean.rotation.set(this.#pitch, 0, this.#roll);

    const head = look.headlights ? 2.4 : look.engine ? 0.8 : 0;
    const braking = look.brake > 0.05 ? 1 : 0;
    const tail = (look.headlights ? 0.35 : 0) + 0.75 * braking;
    let red = 0, blue = 0;
    if (look.siren) {
      // Double flashes, red then blue.
      const ph = (this.#time % 0.8) / 0.8;
      const on = (a: number) => (ph >= a && ph < a + 0.08) || (ph >= a + 0.14 && ph < a + 0.22);
      red = on(0) ? 4 : 0.1;
      blue = on(0.5) ? 4 : 0.1;
    }
    this.#uniforms?.lamps.value.set(head, tail, red, blue);
    const blink = (look.hazard || !!look.indicator) && blinkOn(this.#time) ? (look.hazard ? 2 : look.indicator!) : 0;
    if (glow && eye && (look.headlights || braking || look.siren || blink)) this.#addGlows(glow, eye, look.headlights, braking, red, blue, blink, look.night ?? 0);
  }

  #addGlows(glow: LampGlow, eye: THREE.Vector3, headOn: boolean, braking: number, red: number, blue: number, blink: number, night: number): void {
    this.#shell.updateWorldMatrix(true, false);
    const m = this.#shell.matrixWorld.elements;
    const q = this.root.quaternion;
    // Forward (-z) in the world.
    const fx = -2 * (q.x * q.z + q.w * q.y), fy = -2 * (q.y * q.z - q.w * q.x), fz = -(1 - 2 * (q.x * q.x + q.y * q.y));
    const lights = this.def.body.lights;
    const put = (p: readonly number[], dir: number, r: number, g: number, b: number, size: number) => {
      const x = m[0]! * p[0]! + m[4]! * p[1]! + m[8]! * p[2]! + m[12]! + fx * dir * 0.04;
      const y = m[1]! * p[0]! + m[5]! * p[1]! + m[9]! * p[2]! + m[13]! + fy * dir * 0.04;
      const z = m[2]! * p[0]! + m[6]! * p[1]! + m[10]! * p[2]! + m[14]! + fz * dir * 0.04;
      let f = 1;
      if (dir !== 0) {
        // Lamps shine where they point: the halo fades as the view turns side-on.
        const ex = eye.x - x, ey = eye.y - y, ez = eye.z - z;
        const d = (ex * fx + ey * fy + ez * fz) * dir / (Math.hypot(ex, ey, ez) || 1);
        f = Math.min(1, Math.max(0, (d - 0.3) / 0.6));
        f *= f;
        if (f <= 0.01) return;
      }
      glow.add(x, y, z, r * f, g * f, b * f, size);
    };
    if (headOn) for (const p of lights.head) put(p, 1, 0.9, 0.8, 0.66, 0.6 + 0.5 * night);
    const t = 0.25 * (headOn ? 1 : 0) + 0.45 * braking;
    if (t > 0) for (const p of lights.tail) put(p, -1, t, t * 0.02, t * 0.01, 0.5 + 0.2 * night);
    if (blink) {
      // Amber at the corners of the side that is turning (2 = both: hazard lights).
      const [r, g, b] = INDICATOR_COLOR;
      for (let i = 0; i < lights.head.length; i++) {
        const p = lights.head[i]!;
        if (blink !== 2 && Math.sign(p[0]) !== blink) continue;
        _lamp[0] = p[0] + Math.sign(p[0]) * 0.1; _lamp[1] = p[1] - 0.04; _lamp[2] = p[2] + 0.06;
        put(_lamp, 1, r, g, b, 0.34);
      }
      for (let i = 0; i < lights.tail.length; i++) {
        const p = lights.tail[i]!;
        if (blink !== 2 && Math.sign(p[0]) !== blink) continue;
        _lamp[0] = p[0] + Math.sign(p[0]) * 0.08; _lamp[1] = p[1] - 0.05; _lamp[2] = p[2] - 0.04;
        put(_lamp, -1, r, g, b, 0.34);
      }
    }
    const bar = lights.bar;
    if (bar && red + blue > 0.5) {
      // This model's bar is red on the left, blue on the right.
      put([bar.x - bar.width / 4, bar.y, bar.z], 0, red * 0.5, red * 0.015, red * 0.01, 1.1);
      put([bar.x + bar.width / 4, bar.y, bar.z], 0, blue * 0.05, blue * 0.13, blue * 0.55, 1.1);
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    // Geometries and the base materials are shared through the library and wheel caches.
    this.#material?.dispose();
  }
}

const _lamp = [0, 0, 0];
