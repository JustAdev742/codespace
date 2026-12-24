/**
 * Draws a vehicle with Babylon.js: the generated body, or your own model, bent and torn as the physics says. The world has to be
 * made with `axes: 'y-up-left'`.
 *
 * ```ts
 * const world = shunt.createWorld({ axes: 'y-up-left' });
 * const view = new CarView(car, scene, { paint: '#1a5fb4' });
 * scene.onBeforeRenderObservable.add(() => { world.step(engine.getDeltaTime() / 1000); view.update(); });
 * ```
 */
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import '@babylonjs/core/Meshes/thinInstanceMesh.js';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh.js';
import { SubMesh } from '@babylonjs/core/Meshes/subMesh.js';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer.js';
import { MultiMaterial } from '@babylonjs/core/Materials/multiMaterial.js';
import { PBRMetallicRoughnessMaterial } from '@babylonjs/core/Materials/PBR/pbrMetallicRoughnessMaterial.js';
import type { Material } from '@babylonjs/core/Materials/material.js';
import type { Scene } from '@babylonjs/core/scene.js';
import type { Belt, Deforming, DrawableVehicle, MeshPart, PanelName } from './types';
import { byMaterial, carriesWheel, looks, sortAgain, type MaterialName, type Run } from './view';

export interface CarViewOptions {
  /** Colours of the generated body and wheels, as '#rrggbb'. */
  paint?: string; rim?: string;
  /** Your own materials for the generated body, by name. */
  materials?: Partial<Record<MaterialName, Material>>;
  /**
   * Your own car. Turn, scale and move it so that its nose points along +x, its wheels stand on y = 0 and the front axle is at
   * x = 0; the middle of the car is z = 0. All its meshes bend with the car. Leave the wheels out and give them separately.
   */
  model?: TransformNode;
  /** Which part of the car a mesh of your model belongs to, if you know it from its name. Otherwise it is found by position. */
  panelOf?: (mesh: AbstractMesh) => PanelName | null;
  /** Your own wheels, in the order of `vehicle.wheels` (front left, front right, rear left, rear right), each centred on its axle, which runs along z. */
  wheels?: TransformNode[];
}

export class CarView {
  /** Parent of the whole car, at the middle of the world, and of everything that moves with the body. */
  readonly root: TransformNode; readonly body: TransformNode;
  readonly wheels: TransformNode[] = [];
  private mounts: { wheel: number; object: TransformNode }[] = []; private parts: { shape: Deforming; mesh: Mesh; runs: Run[] | null; index: Uint32Array }[] = []; private belts: { belt: Belt; mesh: Mesh }[] = []; private own: { dispose(): void }[] = [];

  constructor(readonly vehicle: DrawableVehicle, private readonly scene: Scene, options: CarViewOptions = {}) {
    this.root = new TransformNode(vehicle.info.name, scene); this.body = new TransformNode('body', scene); this.body.parent = this.root; this.body.rotationQuaternion = new Quaternion(); const made = new Map<MaterialName, Material>();
    const material = (name: MaterialName, wheel = false): Material => {
      const given = options.materials?.[name]; if (given) return given; const old = made.get(name); if (old && !(wheel && name === 'chrome')) return old; const l = looks[name], m = new PBRMetallicRoughnessMaterial(name, scene);
      m.baseColor = Color3.FromHexString(name === 'paint' && options.paint ? options.paint : wheel && options.rim ? options.rim : l.colour).toLinearSpace(); m.metallic = l.metal; m.roughness = l.rough; if (l.glow) m.emissiveColor = Color3.FromHexString(l.glow).toLinearSpace();
      if (l.opacity) m.alpha = l.opacity; if (/glass|structure|engine|cargo|suit/.test(name)) { m.doubleSided = true; m.backFaceCulling = false; } if (!wheel) made.set(name, m); this.own.push(m); return m;
    };
    const several = (mesh: Mesh, groups: { material: MaterialName; start: number; count: number }[], wheel: boolean): void => {
      const all = new MultiMaterial('car', scene), n = mesh.getTotalVertices(); all.subMaterials = groups.map(g => material(g.material, wheel)); mesh.material = all; mesh.releaseSubMeshes(); groups.forEach((g, i) => new SubMesh(i, 0, n, g.start, g.count, mesh)); this.own.push(all);
    };
    if (options.model) this.addModel(options.model, options.panelOf); else {
      const data = vehicle.bodyMesh(), shape = vehicle.deformBody(), order = byMaterial(data), mesh = this.mesh('shell', shape.positions, shape.normals, order.index, data.uvs); several(mesh, order.groups, false); mesh.parent = this.body; this.parts.push({ shape, mesh, runs: order.runs, index: order.index }); this.own.push(shape);
    }
    vehicle.wheels.forEach((_, i) => {
      const given = options.wheels?.[i]; if (given) { given.parent = this.root; given.rotationQuaternion ??= new Quaternion(); this.wheels.push(given); return; }
      const w = new TransformNode('wheel' + i, scene), data = vehicle.wheelMesh(i), draw = (keep: (p: MeshPart) => boolean): Mesh => { const o = byMaterial(data, keep), m = this.mesh('wheel' + i, data.positions, data.normals, o.index, data.uvs); several(m, o.groups, true); return m; };
      const tire = draw(p => !carriesWheel(p)); if (vehicle.info.wheel[i].position.z < 0) tire.rotation.x = Math.PI;      // the outside of a right-hand wheel faces right
      tire.parent = w; w.parent = this.root; w.rotationQuaternion = new Quaternion(); this.wheels.push(w); if (data.parts.some(carriesWheel)) { const k = draw(carriesWheel); k.parent = this.root; k.rotationQuaternion = new Quaternion(); this.mounts.push({ wheel: i, object: k }); }
    });
    const shoe = vehicle.shoeMesh(); if (shoe) for (const belt of vehicle.belts()) {                  // a tracked vehicle
      const o = byMaterial(shoe), m = this.mesh('belt', shoe.positions, shoe.normals, o.index, shoe.uvs); several(m, o.groups, true); m.parent = this.body; m.thinInstanceSetBuffer('matrix', belt.matrices, 16, false); this.belts.push({ belt, mesh: m }); this.own.push(belt);
    }
    this.update();
  }

  private mesh(name: string, positions: Float32Array, normals: Float32Array, index: Uint32Array, uvs?: Float32Array): Mesh {
    const m = new Mesh(name, this.scene); m.setVerticesData(VertexBuffer.PositionKind, positions, true); m.setVerticesData(VertexBuffer.NormalKind, normals, true); if (uvs) m.setVerticesData(VertexBuffer.UVKind, uvs); m.setIndices(index, null, true); m.alwaysSelectAsActiveMesh = true; this.own.push(m); return m;      // torn-off parts may lie far from the car
  }
  private addModel(model: TransformNode, panelOf?: (mesh: AbstractMesh) => PanelName | null): void {
    const all = model.getChildMeshes(false); if (model instanceof Mesh) all.unshift(model); const found = all.filter(m => m.getTotalVertices() > 0); if (!found.length) throw new Error('CarView: the model has no meshes');
    model.computeWorldMatrix(true); const base = model.parent ? Matrix.Invert(model.parent.computeWorldMatrix(true)) : Matrix.Identity(), v = new Vector3();
    for (const m of found) {
      const to = m.computeWorldMatrix(true).multiply(base), positions = Float32Array.from(m.getVerticesData(VertexBuffer.PositionKind)!), indices = Uint32Array.from(m.getIndices()!);
      for (let i = 0; i < positions.length; i += 3) Vector3.TransformCoordinatesFromFloatsToRef(positions[i], positions[i + 1], positions[i + 2], to, v).toArray(positions, i);
      if (to.determinant() < 0) for (let i = 0; i + 2 < indices.length; i += 3) { const t = indices[i + 1]; indices[i + 1] = indices[i + 2]; indices[i + 2] = t; }
      const panel = panelOf?.(m) ?? null, shape = this.vehicle.deform({ positions, indices, panels: panel ? new Array<PanelName>(positions.length / 3).fill(panel) : undefined }), uv = m.getVerticesData(VertexBuffer.UVKind), mesh = this.mesh(m.name, shape.positions, shape.normals, shape.indices, uv ? Float32Array.from(uv) : undefined);
      const colours = m.getVerticesData(VertexBuffer.ColorKind); if (colours) mesh.setVerticesData(VertexBuffer.ColorKind, colours); mesh.material = m.material; if (m.subMeshes?.length > 1) { mesh.releaseSubMeshes(); for (const s of m.subMeshes) new SubMesh(s.materialIndex, s.verticesStart, s.verticesCount, s.indexStart, s.indexCount, mesh); }
      mesh.parent = this.body; this.parts.push({ shape, mesh, runs: null, index: shape.indices }); this.own.push(shape);
    }
    model.setEnabled(false);
  }

  /** Call once per frame, after world.step(). */
  update(): void {
    const v = this.vehicle, p = v.position, q = v.rotation; this.body.position.set(p.x, p.y, p.z); this.body.rotationQuaternion!.set(q.x, q.y, q.z, q.w);
    v.wheels.forEach((w, i) => { const o = this.wheels[i]; o.position.set(w.position.x, w.position.y, w.position.z); o.rotationQuaternion!.set(w.rotation.x, w.rotation.y, w.rotation.z, w.rotation.w); });
    for (const m of this.mounts) { const w = v.wheels[m.wheel]; m.object.position.set(w.position.x, w.position.y, w.position.z); m.object.rotationQuaternion!.set(w.mount.x, w.mount.y, w.mount.z, w.mount.w); }
    for (const { belt, mesh } of this.belts) { const n = belt.update(); mesh.setEnabled(n > 0); if (n) { mesh.thinInstanceCount = n; mesh.thinInstanceBufferUpdated('matrix'); } }
    for (const { mesh, shape, runs, index } of this.parts) {
      const what = shape.update(); if (what === 'same') continue; mesh.updateVerticesData(VertexBuffer.PositionKind, shape.positions); mesh.updateVerticesData(VertexBuffer.NormalKind, shape.normals);
      if (what === 'torn') { if (runs) sortAgain(index, shape.indices, runs); mesh.updateIndices(index); }
    }
  }
  /** Frees what it made. Your own model, wheels and materials stay. */
  dispose(): void { for (const o of this.own) o.dispose(); this.own.length = this.parts.length = this.belts.length = 0; this.body.dispose(); this.root.dispose(); }
}
