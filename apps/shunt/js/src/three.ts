/**
 * Draws a vehicle with three.js: the generated body, or your own model, bent and torn as the physics says.
 *
 * ```ts
 * const view = new CarView(car, { paint: '#1a5fb4' });
 * scene.add(view);
 * function frame(dt) { world.step(dt); view.update(); renderer.render(scene, camera); }
 * ```
 */
import { BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Vector3, type ColorRepresentation, type Material, type Object3D } from 'three';
import type { Belt, Deforming, DrawableVehicle, MeshData, MeshPart, PanelName } from './types';
import { byMaterial, carriesWheel, looks, sortAgain, type MaterialName, type Run } from './view';

export interface CarViewOptions {
  /** Colours of the generated body and wheels. */
  paint?: ColorRepresentation; rim?: ColorRepresentation;
  /** Your own materials for the generated body, by name. */
  materials?: Partial<Record<MaterialName, Material>>;
  /**
   * Your own car. Turn, scale and move it so that its nose points along +x, its wheels stand on y = 0 and the front axle is at
   * x = 0; the middle of the car is z = 0. All its meshes bend with the car. Leave the wheels out and give them separately.
   */
  model?: Object3D;
  /** Which part of the car a mesh of your model belongs to, if you know it from its name. Otherwise it is found by position. */
  panelOf?: (mesh: Mesh) => PanelName | null;
  /** Your own wheels, in the order of `vehicle.wheels` (front left, front right, rear left, rear right), each centred on its axle, which runs along z. */
  wheels?: Object3D[];
}

export class CarView extends Group {
  /** Everything that moves with the car. Add lights, smoke or a camera to it. */
  readonly body = new Group();
  readonly wheels: Object3D[] = [];
  private mounts: { wheel: number; object: Object3D }[] = []; private parts: { shape: Deforming; mesh: Mesh; runs: Run[] | null }[] = []; private belts: { belt: Belt; mesh: InstancedMesh }[] = []; private own: { dispose(): void }[] = [];

  constructor(readonly vehicle: DrawableVehicle, options: CarViewOptions = {}) {
    super(); this.add(this.body); const made = new Map<MaterialName, Material>();
    const material = (name: MaterialName, wheel = false): Material => {
      const given = options.materials?.[name]; if (given) return given; let m = made.get(name); if (m && !(wheel && name === 'chrome')) return m; const l = looks[name];
      const s = new MeshStandardMaterial({ color: new Color(name === 'paint' && options.paint !== undefined ? options.paint : wheel && options.rim !== undefined ? options.rim : l.colour), metalness: l.metal, roughness: l.rough, emissive: new Color(l.glow ?? 0) });
      if (l.opacity) { s.transparent = true; s.opacity = l.opacity; s.depthWrite = false; } if (/glass|structure|engine|cargo|suit/.test(name)) s.side = DoubleSide;
      m = s; if (!wheel) made.set(name, m); this.own.push(m); return m;
    };
    if (options.model) this.addModel(options.model, options.panelOf); else {
      const data = vehicle.bodyMesh(), shape = vehicle.deformBody(), order = byMaterial(data), g = this.geometry(shape.positions, shape.normals, order.index); g.setAttribute('uv', new BufferAttribute(data.uvs, 2));
      order.groups.forEach((x, i) => g.addGroup(x.start, x.count, i)); this.show(new Mesh(g, order.groups.map(x => material(x.material))), shape, order.runs);
    }
    const solid = (data: MeshData, keep?: (p: MeshPart) => boolean): [BufferGeometry, Material[]] => {
      const o = byMaterial(data, keep), g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(data.positions, 3)); g.setAttribute('normal', new BufferAttribute(data.normals, 3)); g.setAttribute('uv', new BufferAttribute(data.uvs, 2)); g.setIndex(new BufferAttribute(o.index, 1));
      o.groups.forEach((x, k) => g.addGroup(x.start, x.count, k)); this.own.push(g); return [g, o.groups.map(x => material(x.material, true))];
    };
    vehicle.wheels.forEach((_, i) => {
      const given = options.wheels?.[i]; if (given) { this.wheels.push(given); this.add(given); return; }
      const w = new Group(), data = vehicle.wheelMesh(i), draw = (keep: (p: MeshPart) => boolean): Mesh => { const [g, m] = solid(data, keep), o = new Mesh(g, m); o.castShadow = o.receiveShadow = true; return o; };
      const tire = draw(p => !carriesWheel(p)); if (vehicle.info.wheel[i].position.z > 0) tire.rotation.x = Math.PI;      // the outside of a right-hand wheel faces right
      w.add(tire); this.wheels.push(w); this.add(w); if (data.parts.some(carriesWheel)) { const k = draw(carriesWheel); this.mounts.push({ wheel: i, object: k }); this.add(k); }
    });
    const shoe = vehicle.shoeMesh(); if (shoe) {                                 // a tracked vehicle
      const [g, m] = solid(shoe); for (const belt of vehicle.belts()) { const o = new InstancedMesh(g, m, 0); o.instanceMatrix = new InstancedBufferAttribute(belt.matrices, 16).setUsage(DynamicDrawUsage); o.castShadow = o.receiveShadow = true; o.frustumCulled = false; this.body.add(o); this.belts.push({ belt, mesh: o }); this.own.push(belt, o); }
    }
    this.update();
  }

  private geometry(positions: Float32Array, normals: Float32Array, index: Uint32Array): BufferGeometry {
    const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage)); g.setAttribute('normal', new BufferAttribute(normals, 3).setUsage(DynamicDrawUsage)); g.setIndex(new BufferAttribute(index, 1)); this.own.push(g); return g;
  }
  private show(mesh: Mesh, shape: Deforming, runs: Run[] | null): void { mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; this.body.add(mesh); this.parts.push({ mesh, shape, runs }); this.own.push(shape); }      // torn-off parts may lie far from the car
  private addModel(model: Object3D, panelOf?: (mesh: Mesh) => PanelName | null): void {
    model.updateWorldMatrix(true, true); const base = new Matrix4(); if (model.parent) base.copy(model.parent.matrixWorld).invert();
    const v = new Vector3(), found: Mesh[] = []; model.traverse(o => { if ((o as Mesh).isMesh) found.push(o as Mesh); }); if (!found.length) throw new Error('CarView: the model has no meshes');
    for (const m of found) {
      const from = m.geometry, p = from.getAttribute('position'), n = p.count, to = new Matrix4().multiplyMatrices(base, m.matrixWorld), positions = new Float32Array(3 * n); for (let i = 0; i < n; ++i) v.fromBufferAttribute(p, i).applyMatrix4(to).toArray(positions, 3 * i);
      const indices = from.index ? Uint32Array.from(from.index.array) : Uint32Array.from({ length: n }, (_, i) => i); if (to.determinant() < 0) for (let i = 0; i + 2 < indices.length; i += 3) { const t = indices[i + 1]; indices[i + 1] = indices[i + 2]; indices[i + 2] = t; }
      const panel = panelOf?.(m) ?? null, shape = this.vehicle.deform({ positions, indices, panels: panel ? new Array<PanelName>(n).fill(panel) : undefined }), g = this.geometry(shape.positions, shape.normals, shape.indices);
      for (const name of Object.keys(from.attributes)) if (!/^(position|normal|tangent|skin.*)$/.test(name)) g.setAttribute(name, from.getAttribute(name)); for (const x of from.groups) g.addGroup(x.start, x.count, x.materialIndex);
      const copy = new Mesh(g, m.material); copy.name = m.name; this.show(copy, shape, null);
    }
  }

  /** Call once per frame, after world.step(). */
  update(): void {
    const v = this.vehicle, p = v.position, q = v.rotation; this.body.position.set(p.x, p.y, p.z); this.body.quaternion.set(q.x, q.y, q.z, q.w);
    v.wheels.forEach((w, i) => { const o = this.wheels[i]; o.position.set(w.position.x, w.position.y, w.position.z); o.quaternion.set(w.rotation.x, w.rotation.y, w.rotation.z, w.rotation.w); });
    for (const m of this.mounts) { const w = v.wheels[m.wheel]; m.object.position.set(w.position.x, w.position.y, w.position.z); m.object.quaternion.set(w.mount.x, w.mount.y, w.mount.z, w.mount.w); }
    for (const { belt, mesh } of this.belts) { mesh.count = belt.update(); mesh.instanceMatrix.needsUpdate = true; }
    for (const { mesh, shape, runs } of this.parts) {
      const what = shape.update(), g = mesh.geometry; if (what === 'same') continue; g.getAttribute('position').needsUpdate = g.getAttribute('normal').needsUpdate = true;
      if (what === 'torn') { if (runs) sortAgain(g.index!.array as Uint32Array, shape.indices, runs); g.index!.needsUpdate = true; }
    }
  }
  /** Takes it out of the scene and frees what it made. Your own model, wheels and materials stay. */
  dispose(): void { this.removeFromParent(); for (const o of this.own) o.dispose(); this.own.length = this.parts.length = this.belts.length = 0; }
}
