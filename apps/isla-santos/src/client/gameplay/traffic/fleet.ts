/**
 * Fleet: every light-weight car (traffic moved along its lane, cars standing at the kerb) drawn
 * with instancing, so a street full of cars costs a handful of draw calls per model instead of a
 * scene graph of a dozen meshes per car.
 *
 * Per model there are three tiers of detail:
 *   near   the full body, arch liners, full wheels (tyre, rim, brake) per axle
 *   far    the low-poly body and plain wheels (these two as for single cars, VehicleVisual)
 *   hull   beyond about 120 m, where a car is a few dozen pixels: a 36-triangle shape built from
 *          the model's measurements (body, cabin with dark glass, a dark slab for the wheels) in
 *          the car's colour. It is what lets a street stay lined with cars into the distance.
 * The owner calls begin(), add() for every car and end() each frame; add() culls the car against
 * the view, picks its tier, and writes the instance matrices of its body and four wheels (the
 * body leans on the wheels; front wheels steer; all four roll). Paint and lamps are per-instance
 * attributes of the body material (vehicles/paint.ts).
 *
 * Lit lamps add their halos to a glow batch of the fleet's own, and at night every car with its
 * lights on lays a pool of light on the road ahead: one more instanced quad, additive, shaped
 * like dipped beams and tinted by the model's lamps (halogen or LED). That is the cheap stand-in
 * for headlights; only the car the player drives carries a real light.
 *
 * Nothing here allocates per frame. Geometry and base materials belong to the vehicle library
 * and the wheel caches; this class owns only its instanced meshes, attribute arrays and the
 * materials it clones.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { VehicleDef } from '../../../shared/content/vehicles';
import { blinkOn, INDICATOR_COLOR, LampGlow } from '../vehicles/glow';
import type { VehicleLibrary, VehicleTemplate } from '../vehicles/library';
import { bodyMaterial } from '../vehicles/paint';
import { brakeMaterial, linerMaterial, rimMaterial, tyreMaterial, wheelGeometries, wheelGeometriesLow } from '../vehicles/wheels';
import type { TrafficModel } from './cars';

/** Instances per model and tier (cars beyond this are not drawn; `dropped` counts them). */
const CAP_NEAR = 40;
const CAP_FAR = 160;
const CAP_HULL = 640;
/** Beyond this the low-poly tier is drawn (scaled by the quality profile's lodBias). */
const NEAR_RANGE = 36;
/** Beyond this the hull is drawn (scaled by the square root of lodBias). */
const FAR_RANGE = 120;
/** Sphere around a car for view culling: generous, so shadows of cars just out of view stay. */
const CULL_RADIUS = 7;
const POOL_CAP = 128;
/** Headlight pool: width and length of its quad (m), and its strength at the brightest point. */
const POOL_W = 9;
const POOL_L = 26;
/**
 * Scale of the radiance the pool adds (the shader's shape peaks at 0.67 of it). Under the night's
 * exposure (3.1) that lifts dark asphalt from about 25 to 90 of 255 a few metres ahead of the
 * bumper, as dipped beams do; 0.5 painted a white fan on the road.
 */
const POOL_STRENGTH = 0.038;
/** Pools are laid only for cars nearer than this (m); they fade out over the last 40 m. */
const POOL_RANGE = 150;

export interface FleetStats {
  near: number;
  far: number;
  hull: number;
  culled: number;
  dropped: number;
  triangles: number;
}

interface Layer {
  mesh: THREE.InstancedMesh;
  matrix: Float32Array;
  /** Local transform of the source mesh (decodes quantised geometry), or null for identity. */
  node: Float64Array | null;
  triangles: number;
}

interface BodyLayer extends Layer {
  paint: Float32Array;
  lamps: Float32Array;
  paintAttr: THREE.InstancedBufferAttribute;
  lampsAttr: THREE.InstancedBufferAttribute;
}

interface AxleSet {
  x: number;
  y: number;
  z: number;
  radius: number;
  tyre: Layer;
  rim: Layer;
  brake: Layer;
  tyreLo: Layer;
  rimLo: Layer;
}

interface Batch {
  def: VehicleDef;
  material: THREE.MeshStandardMaterial;
  body0: BodyLayer;
  body1: BodyLayer | null;
  liners: Layer;
  front: AxleSet;
  rear: AxleSet;
  nNear: number;
  nFar: number;
}

/** The distant shape of a model: exists from the start (it needs no download). */
interface Hull {
  layer: Layer;
  color: Float32Array;
  colorAttr: THREE.InstancedBufferAttribute;
  n: number;
}

/**
 * A car as a few boxes, from its measurements: the body up to the belt line and the cabin above
 * it (both a little narrower at the top), and a dark slab between the axles that stands for the
 * wheels and the shade under the car. Vertex colours: 1 where the paint goes (multiplied by the
 * instance colour), dark for glass and underside.
 */
function hullGeometry(def: VehicleDef): THREE.BufferGeometry {
  const b = def.body;
  const parts: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, l: number, y: number, z: number, taperW: number, taperL: number, side: number, top: number) => {
    const g = new THREE.BoxGeometry(w, h, l);
    const pos = g.getAttribute('position'), nor = g.getAttribute('normal');
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const c = nor.getY(i) > 0.5 ? top : side;
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = c;
      if (pos.getY(i) > 0) {
        pos.setX(i, pos.getX(i) * taperW);
        pos.setZ(i, pos.getZ(i) * taperL);
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.deleteAttribute('uv');
    g.translate(0, y, z);
    g.computeVertexNormals();
    parts.push(g);
  };
  const y0 = b.clearance + 0.05, belt = b.hull.belt, roof = b.hull.roof;
  // A van's upper half is bodywork, a car's is glass.
  const glass = (roof - belt) / (roof - y0) > 0.45 || b.hull.cabinLength > b.length * 0.6 ? 0.8 : 0.05;
  box(b.width, belt - y0, b.length, (belt + y0) / 2, 0, 0.93, 0.97, 1, 1);
  box(b.hull.cabinWidth, roof - belt, b.hull.cabinLength, (roof + belt) / 2, b.hull.cabinZ, 0.86, 0.74, glass, 1);
  box(b.width - 0.08, y0 + 0.12, b.rear.z - b.front.z + 2 * b.front.radius + 0.1, (y0 + 0.12) / 2, (b.rear.z + b.front.z) / 2, 1, 1, 0.02, 0.02);
  const merged = mergeGeometries(parts, false)!;
  for (const g of parts) g.dispose();
  return merged;
}

const poolVertex = /* glsl */ `
attribute vec2 aPool;
varying vec2 vUv;
varying vec2 vPool;
void main() {
  vUv = uv;
  vPool = aPool;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4( position, 1.0 );
}`;

const poolFragment = /* glsl */ `
varying vec2 vUv;
varying vec2 vPool; // strength, lamp colour (0 halogen .. 1 LED)
void main() {
  // v runs from the bumper (0) down the road (1), u across it (0.5 on the car's axis). Dipped
  // beams leave the first metre or two under the bonnet dark, are brightest a few metres ahead
  // and fade towards their cut-off; they fan out from the width of the car to most of the road,
  // with soft sides, and the kerb side (right) carries a little further.
  float along = vUv.y;
  float x = vUv.x - 0.5 - 0.04 * along;
  float spread = mix( 0.1, 0.46, sqrt( along ) );
  float across = x / spread;
  float side = exp( -2.6 * across * across );
  float reach = smoothstep( 0.02, 0.2, along ) * pow( 1.0 - along, 1.8 );
  float a = side * reach * vPool.x;
  vec3 tint = mix( vec3( 1.0, 0.85, 0.66 ), vec3( 0.9, 0.95, 1.0 ), vPool.y );
  gl_FragColor = vec4( tint * a, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Fleet {
  readonly glow = new LampGlow(2048);
  readonly stats: FleetStats = { near: 0, far: 0, hull: 0, culled: 0, dropped: 0, triangles: 0 };
  /** Scales the near range (quality profile lodBias). */
  lodBias = 1;

  readonly #scene: THREE.Scene;
  readonly #group = new THREE.Group();
  readonly #batches: (Batch | null)[];
  readonly #hulls: Hull[];
  readonly #hullMaterial = new THREE.MeshStandardMaterial({ name: 'car-hull', vertexColors: true, roughness: 0.42, metalness: 0.2 });
  readonly #planes = new Float64Array(24);
  /** Origin and the three axes (right, up, back) of the car whose lamps are being added. */
  readonly #basis = new Float64Array(12);
  readonly #eye = new THREE.Vector3();
  readonly #pool: THREE.InstancedMesh;
  /** Per pool: strength and lamp colour. */
  readonly #poolData: Float32Array;
  readonly #poolAttr: THREE.InstancedBufferAttribute;
  #nPool = 0;
  #time = 0;
  #night = 0;
  #disposed = false;

  constructor(scene: THREE.Scene, library: VehicleLibrary, readonly models: readonly TrafficModel[]) {
    this.#scene = scene;
    this.#group.name = 'traffic-fleet';
    scene.add(this.#group, this.glow.points);
    this.#batches = models.map(() => null);
    this.#hulls = models.map((m) => {
      const layer = this.#layer(hullGeometry(m.def), this.#hullMaterial, CAP_HULL, `${m.id}:hull`, false);
      const color = new Float32Array(CAP_HULL * 3);
      const colorAttr = new THREE.InstancedBufferAttribute(color, 3).setUsage(THREE.DynamicDrawUsage);
      layer.mesh.instanceColor = colorAttr;
      return { layer, color, colorAttr, n: 0 };
    });
    models.forEach((m, i) => {
      library.load(m.def).then((t) => {
        if (!this.#disposed) this.#batches[i] = this.#build(m.def, t);
      }).catch((e: unknown) => console.error(`[traffic] ${m.def.body.file} failed to load`, e));
    });

    // Headlight pools: a quad on the road ahead of each lit car.
    const quad = new THREE.PlaneGeometry(1, 1);
    quad.rotateX(-Math.PI / 2); // flat, +v towards -z (ahead of the car)
    quad.translate(0, 0, -0.5);
    this.#poolData = new Float32Array(POOL_CAP * 2);
    this.#poolAttr = new THREE.InstancedBufferAttribute(this.#poolData, 2).setUsage(THREE.DynamicDrawUsage);
    quad.setAttribute('aPool', this.#poolAttr);
    const mat = new THREE.ShaderMaterial({
      name: 'headlight-pool', vertexShader: poolVertex, fragmentShader: poolFragment,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    this.#pool = new THREE.InstancedMesh(quad, mat, POOL_CAP);
    this.#pool.name = 'headlight-pools';
    this.#pool.frustumCulled = false;
    this.#pool.count = 0;
    this.#pool.renderOrder = 4;
    this.#pool.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.#group.add(this.#pool);
  }

  /** True once the model's body has loaded (cars of a model are spawned only then). */
  ready(model: number): boolean {
    return this.#batches[model] !== null;
  }

  #layer(geometry: THREE.BufferGeometry, material: THREE.Material, cap: number, name: string, cast: boolean, node: THREE.Object3D | null = null): Layer {
    const mesh = new THREE.InstancedMesh(geometry, material, cap);
    mesh.name = name;
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.#group.add(mesh);
    let m: Float64Array | null = null;
    if (node) {
      node.updateMatrix();
      m = Float64Array.from(node.matrix.elements);
    }
    const index = geometry.index;
    const triangles = (index ? index.count : geometry.getAttribute('position')?.count ?? 0) / 3;
    return { mesh, matrix: mesh.instanceMatrix.array as Float32Array, node: m, triangles };
  }

  #bodyLayer(src: THREE.Mesh, material: THREE.Material, cap: number, name: string): BodyLayer {
    // A shallow copy of the geometry: the vertex buffers are shared with the library's, the
    // per-instance attributes are this layer's own.
    const g = new THREE.BufferGeometry();
    g.setIndex(src.geometry.index);
    for (const key of Object.keys(src.geometry.attributes)) g.setAttribute(key, src.geometry.getAttribute(key));
    g.boundingSphere = src.geometry.boundingSphere;
    g.boundingBox = src.geometry.boundingBox;
    const paint = new Float32Array(cap * 4), lamps = new Float32Array(cap * 4);
    const paintAttr = new THREE.InstancedBufferAttribute(paint, 4).setUsage(THREE.DynamicDrawUsage);
    const lampsAttr = new THREE.InstancedBufferAttribute(lamps, 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aPaint', paintAttr);
    g.setAttribute('aLamps', lampsAttr);
    const layer = this.#layer(g, material, cap, name, true, src);
    return { ...layer, paint, lamps, paintAttr, lampsAttr };
  }

  #build(def: VehicleDef, t: VehicleTemplate): Batch {
    const { material } = bodyMaterial(t.material, t.file, true);
    const id = def.id;
    const axle = (front: boolean): AxleSet => {
      const a = front ? def.body.front : def.body.rear, h = front ? def.front : def.rear;
      const spec = { radius: a.radius, rimRadius: def.wheels.rimRadius, width: h.tyreWidth, rim: def.wheels.rim };
      const hi = wheelGeometries(spec, def.wheels.caliperColor), lo = wheelGeometriesLow(spec);
      const rim = rimMaterial(def.wheels.rimColor, def.wheels.rim);
      const tag = `${id}:${front ? 'front' : 'rear'}`;
      return {
        x: a.halfTrack, y: a.y, z: a.z, radius: a.radius,
        tyre: this.#layer(hi.tyre, tyreMaterial(), CAP_NEAR * 2, `${tag}:tyre`, true),
        rim: this.#layer(hi.rim, rim, CAP_NEAR * 2, `${tag}:rim`, false),
        brake: this.#layer(hi.brake, brakeMaterial(), CAP_NEAR * 2, `${tag}:brake`, false),
        tyreLo: this.#layer(lo.tyre, tyreMaterial(), CAP_FAR * 2, `${tag}:tyre-far`, false),
        rimLo: this.#layer(lo.rim, rim, CAP_FAR * 2, `${tag}:rim-far`, false),
      };
    };
    return {
      def, material,
      body0: this.#bodyLayer(t.lod0, material, t.lod1 ? CAP_NEAR : CAP_FAR, `${id}:body`),
      body1: t.lod1 ? this.#bodyLayer(t.lod1, material, CAP_FAR, `${id}:body-far`) : null,
      liners: this.#layer(t.liners, linerMaterial(), CAP_NEAR, `${id}:liners`, false),
      front: axle(true), rear: axle(false),
      nNear: 0, nFar: 0,
    };
  }

  /** Start a frame: the view to cull against, and how dark it is (0 day .. 1 night). */
  begin(camera: THREE.PerspectiveCamera, viewHeightPx: number, dt: number, night: number): void {
    this.#time += dt;
    this.#night = night;
    this.#eye.copy(camera.position);
    _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const e = _m.elements, p = this.#planes;
    // Gribb-Hartmann: left, right, bottom, top, near, far (inward normals, normalised).
    for (let i = 0; i < 6; i++) {
      const row = i >> 1, sign = i & 1 ? -1 : 1;
      const a = e[3]! + sign * e[row]!, b = e[7]! + sign * e[4 + row]!, c = e[11]! + sign * e[8 + row]!, d = e[15]! + sign * e[12 + row]!;
      const l = Math.hypot(a, b, c) || 1;
      p[i * 4] = a / l; p[i * 4 + 1] = b / l; p[i * 4 + 2] = c / l; p[i * 4 + 3] = d / l;
    }
    for (const b of this.#batches) if (b) b.nNear = b.nFar = 0;
    for (const h of this.#hulls) h.n = 0;
    this.#nPool = 0;
    const s = this.stats;
    s.near = s.far = s.hull = s.culled = s.dropped = s.triangles = 0;
    this.glow.setView(viewHeightPx, camera.fov);
    this.glow.begin();
  }

  /** Is a sphere at least partly inside the view of the frame begun? */
  inView(x: number, y: number, z: number, radius: number): boolean {
    const p = this.#planes;
    for (let i = 0; i < 24; i += 4) if (p[i]! * x + p[i + 1]! * y + p[i + 2]! * z + p[i + 3]! < -radius) return false;
    return true;
  }

  /**
   * Draw one car this frame.
   * @param x,y,z      body origin (on the road under the middle of the car)
   * @param heading    0 = north, clockwise
   * @param pitch      slope of the road under the car (rad, nose up)
   * @param leanPitch,leanRoll  the body's cosmetic lean on its wheels (rad)
   * @param steer      front wheel angle (rad, + right); spin: rolling angle of the wheels (rad)
   * @param paint      four floats at paint[po..]: linear rgb and 1, or zeros for factory paint
   * @param head       headlamp level (0 off, about 0.8 running lights, 2.4 headlights)
   * @param brake      0..1
   * @param blink      -1 left, 1 right, 2 both (hazard), 0 none
   */
  add(
    model: number, x: number, y: number, z: number, heading: number, pitch: number, leanPitch: number, leanRoll: number,
    steer: number, spin: number, paint: Float32Array, po: number, head: number, brake: number, blink: number,
  ): void {
    const s = this.stats;
    if (!this.inView(x, y + 0.8, z, CULL_RADIUS)) {
      s.culled++;
      return;
    }
    const eye = this.#eye;
    const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    const b = this.#batches[model];
    const farR = FAR_RANGE * Math.sqrt(this.lodBias);

    // Base frame of the car: yaw, then the road's slope. Columns: right, up, back.
    const sh = Math.sin(heading), ch = Math.cos(heading);
    const sp = Math.sin(pitch), cp = Math.cos(pitch);
    const r0x = ch, r0y = 0, r0z = sh;
    const r1x = -sh * sp, r1y = cp, r1z = ch * sp;
    const r2x = -sh * cp, r2y = -sp, r2z = ch * cp;
    const lit = head > 1.5;

    if (d2 > farR * farR || !b) {
      // The hull: one small shape in the car's colour.
      const h = this.#hulls[model]!;
      if (h.n >= CAP_HULL) {
        s.dropped++;
        return;
      }
      const i = h.n++;
      s.hull++;
      s.triangles += h.layer.triangles;
      write(h.layer.matrix, i * 16, r0x, r0y, r0z, r1x, r1y, r1z, r2x, r2y, r2z, x, y, z);
      const stock = this.models[model]!.stock, on = paint[po + 3]! > 0;
      h.color[i * 3] = on ? paint[po]! : stock[0];
      h.color[i * 3 + 1] = on ? paint[po + 1]! : stock[1];
      h.color[i * 3 + 2] = on ? paint[po + 2]! : stock[2];
      if ((lit || brake > 0.05) && d2 < 300 * 300) {
        this.#glows(this.models[model]!, x, y, z, r0x, r0y, r0z, r1x, r1y, r1z, r2x, r2y, r2z, lit, brake > 0.05 ? 1 : 0, 0);
      }
      return;
    }

    const nearR = NEAR_RANGE * this.lodBias;
    const near = d2 < nearR * nearR || !b.body1;
    const body = near ? b.body0 : b.body1!;
    const i = near ? b.nNear : b.nFar;
    if (i >= body.mesh.instanceMatrix.count) {
      s.dropped++;
      return;
    }
    if (near) b.nNear++;
    else b.nFar++;
    if (near) s.near++;
    else s.far++;
    s.triangles += body.triangles;

    // The body leans on its wheels: extra pitch, then roll.
    const slp = Math.sin(leanPitch), clp = Math.cos(leanPitch), slr = Math.sin(leanRoll), clr = Math.cos(leanRoll);
    // Rx(leanPitch): up' = up cos + back sin; back' = -up sin + back cos.
    const u1x = r1x * clp + r2x * slp, u1y = r1y * clp + r2y * slp, u1z = r1z * clp + r2z * slp;
    const b2x = -r1x * slp + r2x * clp, b2y = -r1y * slp + r2y * clp, b2z = -r1z * slp + r2z * clp;
    // Rz(leanRoll): right' = right cos + up' sin; up'' = -right sin + up' cos.
    const b0x = r0x * clr + u1x * slr, b0y = r0y * clr + u1y * slr, b0z = r0z * clr + u1z * slr;
    const b1x = -r0x * slr + u1x * clr, b1y = -r0y * slr + u1y * clr, b1z = -r0z * slr + u1z * clr;

    writeNode(body.matrix, i * 16, b0x, b0y, b0z, b1x, b1y, b1z, b2x, b2y, b2z, x, y, z, body.node);
    const k = i * 4;
    body.paint[k] = paint[po]!; body.paint[k + 1] = paint[po + 1]!; body.paint[k + 2] = paint[po + 2]!; body.paint[k + 3] = paint[po + 3]!;
    body.lamps[k] = head;
    body.lamps[k + 1] = (lit ? 0.35 : 0) + 0.75 * brake;
    body.lamps[k + 2] = 0;
    body.lamps[k + 3] = 0;
    if (near) write(b.liners.matrix, i * 16, b0x, b0y, b0z, b1x, b1y, b1z, b2x, b2y, b2z, x, y, z);

    // Wheels: on the road (no lean), steered at the front, all rolling.
    {
      const wi = i * 2;
      const ss = Math.sin(spin), cs = Math.cos(spin);
      for (let ax = 0; ax < 2; ax++) {
        const A = ax === 0 ? b.front : b.rear;
        const st = ax === 0 ? steer : 0;
        const sst = Math.sin(st), cst = Math.cos(st);
        // Steer frame S = Ry(-steer): columns (cos, 0, sin), (0, 1, 0), (-sin, 0, cos), in the car's frame.
        const s0x = r0x * cst + r2x * sst, s0y = r0y * cst + r2y * sst, s0z = r0z * cst + r2z * sst;
        const s2x = -r0x * sst + r2x * cst, s2y = -r0y * sst + r2y * cst, s2z = -r0z * sst + r2z * cst;
        // Rolling Rx(-spin): up' = up cos - back sin; back' = up sin + back cos.
        const w1x = r1x * cs - s2x * ss, w1y = r1y * cs - s2y * ss, w1z = r1z * cs - s2z * ss;
        const w2x = r1x * ss + s2x * cs, w2y = r1y * ss + s2y * cs, w2z = r1z * ss + s2z * cs;
        for (let side = 0; side < 2; side++) {
          const lx = side === 0 ? -A.x : A.x;
          const px = x + r0x * lx + r1x * A.y + r2x * A.z, py = y + r0y * lx + r1y * A.y + r2y * A.z, pz = z + r0z * lx + r1z * A.y + r2z * A.z;
          const o = (wi + side) * 16;
          // Left wheels are the right-hand wheel turned half round (its face outward), which
          // negates the first and third columns.
          const f = side === 0 ? -1 : 1;
          if (near) {
            write(A.tyre.matrix, o, f * s0x, f * s0y, f * s0z, w1x, w1y, w1z, f * w2x, f * w2y, f * w2z, px, py, pz);
            write(A.rim.matrix, o, f * s0x, f * s0y, f * s0z, w1x, w1y, w1z, f * w2x, f * w2y, f * w2z, px, py, pz);
            write(A.brake.matrix, o, f * s0x, f * s0y, f * s0z, r1x, r1y, r1z, f * s2x, f * s2y, f * s2z, px, py, pz);
          } else {
            write(A.tyreLo.matrix, o, f * s0x, f * s0y, f * s0z, w1x, w1y, w1z, f * w2x, f * w2y, f * w2z, px, py, pz);
            write(A.rimLo.matrix, o, f * s0x, f * s0y, f * s0z, w1x, w1y, w1z, f * w2x, f * w2y, f * w2z, px, py, pz);
          }
        }
      }
    }

    // Lamps: halos (the pool of light on the road is pool()'s).
    const blinking = blink !== 0 && blinkOn(this.#time + model * 0.37);
    if (lit || brake > 0.05 || blinking) {
      this.#glows(this.models[model]!, x, y, z, b0x, b0y, b0z, b1x, b1y, b1z, b2x, b2y, b2z, lit, brake > 0.05 ? 1 : 0, blinking ? blink : 0);
    }
  }

  /**
   * At night, a lit car's pool of light on the road ahead: cars on rails and traffic under
   * physics alike, so a car that is promoted keeps its beam. Culled on its own, not with the
   * body: the beam of a car just behind the camera lies in view ahead of it.
   * @param x,y,z    body origin; heading 0 = north, clockwise; pitch: nose up (rad)
   */
  pool(model: number, x: number, y: number, z: number, heading: number, pitch: number): void {
    if (this.#night <= 0.2 || this.#nPool >= POOL_CAP) return;
    const eye = this.#eye;
    const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > POOL_RANGE * POOL_RANGE) return;
    // Columns of the car's frame as in add(): right, up, back.
    const sh = Math.sin(heading), ch = Math.cos(heading), sp = Math.sin(pitch), cp = Math.cos(pitch);
    const r0x = ch, r0y = 0, r0z = sh;
    const r1x = -sh * sp, r1y = cp, r1z = ch * sp;
    const r2x = -sh * cp, r2y = -sp, r2z = ch * cp;
    const W = POOL_W, L = POOL_L;
    const front = this.models[model]!.def.body.length / 2 - 0.2;
    // Lifted a little off the road; the quad reaches from 0 to -1 along the back axis (ahead).
    const ox = x - r2x * front + r1x * 0.07, oy = y - r2y * front + r1y * 0.07, oz = z - r2z * front + r1z * 0.07;
    if (!this.inView(ox - r2x * L * 0.5, oy - r2y * L * 0.5, oz - r2z * L * 0.5, L * 0.5 + W * 0.5)) return;
    const n = this.#nPool++;
    const m = this.#pool.instanceMatrix.array as Float32Array, o = n * 16;
    m[o] = r0x * W; m[o + 1] = r0y * W; m[o + 2] = r0z * W; m[o + 3] = 0;
    m[o + 4] = r1x; m[o + 5] = r1y; m[o + 6] = r1z; m[o + 7] = 0;
    m[o + 8] = r2x * L; m[o + 9] = r2y * L; m[o + 10] = r2z * L; m[o + 11] = 0;
    m[o + 12] = ox; m[o + 13] = oy; m[o + 14] = oz; m[o + 15] = 1;
    // Fades in with the dark and out with distance.
    const d = Math.sqrt(d2);
    this.#poolData[n * 2] = POOL_STRENGTH * Math.min(1, (this.#night - 0.2) / 0.5) * Math.min(1, (POOL_RANGE - d) / 40);
    this.#poolData[n * 2 + 1] = this.models[model]!.beam;
  }

  #glows(
    model: TrafficModel, x: number, y: number, z: number,
    b0x: number, b0y: number, b0z: number, b1x: number, b1y: number, b1z: number, b2x: number, b2y: number, b2z: number,
    headOn: boolean, braking: number, blink: number,
  ): void {
    const B = this.#basis;
    B[0] = x; B[1] = y; B[2] = z;
    B[3] = b0x; B[4] = b0y; B[5] = b0z; B[6] = b1x; B[7] = b1y; B[8] = b1z; B[9] = b2x; B[10] = b2y; B[11] = b2z;
    const night = this.#night;
    const lights = model.def.body.lights;
    if (headOn) {
      // Halogen warm, LED cold (TrafficModel.beam).
      const k = model.beam, hr = 0.9 - 0.1 * k, hg = 0.8 + 0.06 * k, hb = 0.62 + 0.3 * k;
      for (const p of lights.head) this.#lamp(p[0], p[1], p[2], 1, hr, hg, hb, 0.6 + 0.5 * night);
    }
    const t = 0.25 * (headOn ? 1 : 0) + 0.45 * braking;
    if (t > 0) for (const p of lights.tail) this.#lamp(p[0], p[1], p[2], -1, t, t * 0.02, t * 0.01, 0.5 + 0.2 * night);
    if (blink) {
      const r = INDICATOR_COLOR[0], g = INDICATOR_COLOR[1], bl = INDICATOR_COLOR[2];
      for (const p of lights.head) if (blink === 2 || Math.sign(p[0]) === blink) this.#lamp(p[0] + Math.sign(p[0]) * 0.1, p[1] - 0.04, p[2] + 0.06, 1, r, g, bl, 0.34);
      for (const p of lights.tail) if (blink === 2 || Math.sign(p[0]) === blink) this.#lamp(p[0] + Math.sign(p[0]) * 0.08, p[1] - 0.05, p[2] - 0.04, -1, r, g, bl, 0.34);
    }
  }

  /** One lamp's halo at a body-frame point of the car in #basis; dir 1 shines ahead, -1 behind. */
  #lamp(lx: number, ly: number, lz: number, dir: number, r: number, g: number, b: number, size: number): void {
    const B = this.#basis, eye = this.#eye;
    // Forward is -back.
    const fx = -B[9]!, fy = -B[10]!, fz = -B[11]!;
    const px = B[0]! + B[3]! * lx + B[6]! * ly + B[9]! * lz + fx * dir * 0.04;
    const py = B[1]! + B[4]! * lx + B[7]! * ly + B[10]! * lz + fy * dir * 0.04;
    const pz = B[2]! + B[5]! * lx + B[8]! * ly + B[11]! * lz + fz * dir * 0.04;
    // Lamps shine where they point: the halo fades as the view turns side-on.
    const ex = eye.x - px, ey = eye.y - py, ez = eye.z - pz;
    const d = ((ex * fx + ey * fy + ez * fz) * dir) / (Math.hypot(ex, ey, ez) || 1);
    let f = Math.min(1, Math.max(0, (d - 0.3) / 0.6));
    f *= f;
    if (f > 0.01) this.glow.add(px, py, pz, r * f, g * f, b * f, size);
  }

  /** Finish the frame: hand the instance counts and the changed ranges to the renderer. */
  end(): void {
    for (const b of this.#batches) {
      if (!b) continue;
      flushBody(b.body0, b.nNear);
      if (b.body1) flushBody(b.body1, b.nFar);
      flush(b.liners, b.nNear);
      flushAxle(b.front, b.nNear * 2, b.nFar * 2);
      flushAxle(b.rear, b.nNear * 2, b.nFar * 2);
    }
    for (const h of this.#hulls) {
      flush(h.layer, h.n);
      if (h.n > 0) touch(h.colorAttr, h.n * 3);
    }
    this.#pool.count = this.#nPool;
    if (this.#nPool > 0) {
      touch(this.#pool.instanceMatrix, this.#nPool * 16);
      touch(this.#poolAttr, this.#nPool * 2);
    }
    this.glow.end();
  }

  dispose(): void {
    this.#disposed = true;
    this.#group.removeFromParent();
    for (const b of this.#batches) {
      if (!b) continue;
      const layers: Layer[] = [b.body0, b.liners, b.front.tyre, b.front.rim, b.front.brake, b.front.tyreLo, b.front.rimLo, b.rear.tyre, b.rear.rim, b.rear.brake, b.rear.tyreLo, b.rear.rimLo];
      if (b.body1) layers.push(b.body1);
      // Instance buffers only: the geometry and the base materials are shared.
      for (const l of layers) l.mesh.dispose();
      b.material.dispose();
    }
    for (const h of this.#hulls) {
      h.layer.mesh.geometry.dispose();
      h.layer.mesh.dispose();
    }
    this.#hullMaterial.dispose();
    this.#pool.geometry.dispose();
    (this.#pool.material as THREE.Material).dispose();
    this.#pool.dispose();
    this.glow.points.removeFromParent();
    this.glow.dispose();
  }
}

const _m = new THREE.Matrix4();

/** Mark the first n numbers of a buffer for upload. */
function touch(a: THREE.BufferAttribute, n: number): void {
  a.clearUpdateRanges();
  a.addUpdateRange(0, n);
  a.needsUpdate = true;
}

function flush(l: Layer, n: number): void {
  l.mesh.count = n;
  if (n > 0) touch(l.mesh.instanceMatrix, n * 16);
}

function flushBody(l: BodyLayer, n: number): void {
  flush(l, n);
  if (n === 0) return;
  touch(l.paintAttr, n * 4);
  touch(l.lampsAttr, n * 4);
}

function flushAxle(a: AxleSet, near: number, far: number): void {
  flush(a.tyre, near);
  flush(a.rim, near);
  flush(a.brake, near);
  flush(a.tyreLo, far);
  flush(a.rimLo, far);
}

/** Write a rotation (columns c0, c1, c2) and translation into a column-major 4x4. */
function write(
  m: Float32Array, o: number,
  c0x: number, c0y: number, c0z: number, c1x: number, c1y: number, c1z: number, c2x: number, c2y: number, c2z: number,
  tx: number, ty: number, tz: number,
): void {
  m[o] = c0x; m[o + 1] = c0y; m[o + 2] = c0z; m[o + 3] = 0;
  m[o + 4] = c1x; m[o + 5] = c1y; m[o + 6] = c1z; m[o + 7] = 0;
  m[o + 8] = c2x; m[o + 9] = c2y; m[o + 10] = c2z; m[o + 11] = 0;
  m[o + 12] = tx; m[o + 13] = ty; m[o + 14] = tz; m[o + 15] = 1;
}

/** As write(), multiplied on the right by an affine node transform n (column-major 4x4). */
function writeNode(
  m: Float32Array, o: number,
  c0x: number, c0y: number, c0z: number, c1x: number, c1y: number, c1z: number, c2x: number, c2y: number, c2z: number,
  tx: number, ty: number, tz: number, n: Float64Array | null,
): void {
  if (!n) {
    write(m, o, c0x, c0y, c0z, c1x, c1y, c1z, c2x, c2y, c2z, tx, ty, tz);
    return;
  }
  for (let c = 0; c < 4; c++) {
    const a = n[c * 4]!, b = n[c * 4 + 1]!, d = n[c * 4 + 2]!, w = n[c * 4 + 3]!;
    m[o + c * 4] = c0x * a + c1x * b + c2x * d + tx * w;
    m[o + c * 4 + 1] = c0y * a + c1y * b + c2y * d + ty * w;
    m[o + c * 4 + 2] = c0z * a + c1z * b + c2z * d + tz * w;
    m[o + c * 4 + 3] = w;
  }
}
