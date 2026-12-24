// Crates, cones, barrels and tire stacks. They live in Rapier, not in Shunt: this is
// the two-way coupling any host engine uses. Before each tick Shunt is told where the
// bodies are; after it, the impulses the cars gave them are handed to Rapier.
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Body, SurfaceName, World } from 'shunt-physics';
import { FIELD, type Ground } from './ground';
import { JUMP, SKIDPAD, STRIP } from './layout';
import { canvas, rng } from '../gfx/textures';

type Kind = 'crate' | 'cone' | 'barrel' | 'tyres';
interface KindDef { shape: 'box' | 'cylinder'; half: [number, number, number]; mass: number; friction: number; surface: SurfaceName; lift?: number }
const kinds: Record<Kind, KindDef> = {
  crate: { shape: 'box', half: [0.4, 0.4, 0.4], mass: 28, friction: 0.5, surface: 'concrete' },
  cone: { shape: 'cylinder', half: [0.17, 0.35, 0.17], mass: 3.5, friction: 0.7, surface: 'concrete' },
  barrel: { shape: 'cylinder', half: [0.29, 0.44, 0.29], mass: 22, friction: 0.4, surface: 'metal' },
  tyres: { shape: 'cylinder', half: [0.32, 0.45, 0.32], mass: 34, friction: 0.9, surface: 'concrete' },
};
interface Prop { kind: Kind; slot: number; rigid: RAPIER.RigidBody; body: Body; home: THREE.Vector3; turn: number; prev: THREE.Vector3; prevQ: THREE.Quaternion; cur: THREE.Vector3; curQ: THREE.Quaternion; moved: boolean }
/** One prop's state for one tick, as Shunt saw it: position, rotation, velocity, spin. */
export type PropFrame = Float32Array;

export class Props {
  readonly group = new THREE.Group();
  private world!: RAPIER.World;
  private list: Prop[] = [];
  private meshes = {} as Record<Kind, THREE.InstancedMesh>;

  static async create(shunt: World, ground: Ground, tick: number): Promise<Props> {
    await RAPIER.init();
    const p = new Props(); p.build(shunt, ground, tick); return p;
  }

  private build(shunt: World, ground: Ground, tick: number): void {
    const w = (this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })); w.timestep = tick;
    for (const s of [ground.road, ground.block, ground.kerb, ground.solid]) w.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(s.pos), new Uint32Array(s.idx)).setFriction(0.8));
    const { nx, nz, cell, x0, z0 } = FIELD, columns = new Float32Array(nx * nz);       // Rapier wants column-major heights, centred
    for (let i = 0; i < nx; ++i) for (let j = 0; j < nz; ++j) columns[i * nz + j] = ground.heights[j * nx + i];
    const sx = (nx - 1) * cell, sz = (nz - 1) * cell;
    w.createCollider(RAPIER.ColliderDesc.heightfield(nz - 1, nx - 1, columns, { x: sx, y: 1, z: sz }).setTranslation(x0 + sx / 2, 0, z0 + sz / 2).setFriction(0.9));

    const spots: [Kind, number, number, number, number][] = [];
    for (let i = 0; i < 9; ++i) spots.push(['cone', -350 + i * 18, 0, 6, 0]);                                                  // slalom beside the launch lane
    for (let row = 0; row < 5; ++row) for (let k = 0; k < 5 - row; ++k) for (const d of [0, 1]) spots.push(['crate', JUMP.x1 - 34 + d * 0.95, row * 0.8, JUMP.z + (k - (4 - row) / 2) * 0.86, 0]);   // pyramid after the jump
    for (let k = -3; k <= 3; ++k) spots.push(['barrel', JUMP.x1 - 24, 0, JUMP.z + k * 0.9, 0.3 * k]);
    for (let k = 0; k < 12; ++k) { const a = (k / 12) * 2 * Math.PI; spots.push(['cone', SKIDPAD.x + 26.8 * Math.cos(a), 0, SKIDPAD.z + 26.8 * Math.sin(a), 0]); }
    for (const s of [-1, 1]) for (let k = 0; k < 4; ++k) spots.push(['tyres', STRIP.x1 - 2.5 - k * 0.7, 0, s * 11.4, k]);
    for (const [kind, x, y, z, turn] of spots) {
      const d = kinds[kind], home = new THREE.Vector3(x, y + d.half[1] + 0.01, z);
      const rigid = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(home.x, home.y, home.z).setAngularDamping(0.25).setLinearDamping(0.05).setCcdEnabled(kind === 'cone'));
      const shape = d.shape === 'box' ? RAPIER.ColliderDesc.cuboid(...d.half) : RAPIER.ColliderDesc.cylinder(d.half[1], d.half[0]);
      w.createCollider(shape.setMass(d.mass).setFriction(d.friction).setRestitution(kind === 'tyres' ? 0.45 : 0.12), rigid);
      const body = shunt.addBody(d.shape === 'box' ? { shape: 'box', halfExtents: { x: d.half[0], y: d.half[1], z: d.half[2] }, mass: d.mass, friction: d.friction, surface: d.surface } : { shape: 'cylinder', radius: d.half[0], halfHeight: d.half[1], mass: d.mass, friction: d.friction, surface: d.surface });
      this.list.push({ kind, slot: 0, rigid, body, home, turn, prev: home.clone(), prevQ: new THREE.Quaternion(), cur: home.clone(), curQ: new THREE.Quaternion(), moved: true });
    }
    this.draw(); this.reset();
  }

  /** Stands everything back up. */
  reset(): void {
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), zero = { x: 0, y: 0, z: 0 };
    for (const p of this.list) {
      q.setFromAxisAngle(up, p.turn); p.rigid.setTranslation(p.home, false); p.rigid.setRotation(q, false); p.rigid.setLinvel(zero, false); p.rigid.setAngvel(zero, false); p.rigid.sleep();
      p.prev.copy(p.home); p.cur.copy(p.home); p.prevQ.copy(q); p.curQ.copy(q); p.moved = true; p.body.set(p.home, q, zero, zero); p.body.takeImpulse();
    }
  }

  /** Tells Shunt where the moving props are. Returns the same numbers for the replay log. */
  push(): PropFrame | null {
    const awake: number[] = [];
    this.list.forEach((p, i) => {
      if (p.rigid.isSleeping()) return;
      const t = p.rigid.translation(), r = p.rigid.rotation(), v = p.rigid.linvel(), a = p.rigid.angvel();
      p.body.set(t, r, v, a); awake.push(i, t.x, t.y, t.z, r.x, r.y, r.z, r.w, v.x, v.y, v.z, a.x, a.y, a.z);
    });
    return awake.length ? new Float32Array(awake) : null;
  }
  /** Hands the cars' impulses to Rapier and advances it by one tick. */
  step(): void {
    let any = false;
    for (const p of this.list) {
      const { impulse: j, angularImpulse: h } = p.body.takeImpulse();
      if (j.x || j.y || j.z || h.x || h.y || h.z) { p.rigid.applyImpulse(j, true); p.rigid.applyTorqueImpulse(h, true); }
      any ||= !p.rigid.isSleeping();
    }
    if (any) this.world.step();
    for (const p of this.list) { p.prev.copy(p.cur); p.prevQ.copy(p.curQ); if (p.rigid.isSleeping()) continue; p.cur.copy(p.rigid.translation() as THREE.Vector3); p.curQ.copy(p.rigid.rotation() as THREE.Quaternion); p.moved = true; }
  }
  /** Replays one logged tick instead of running Rapier. */
  replay(f: PropFrame | null): void {
    for (const p of this.list) { p.prev.copy(p.cur); p.prevQ.copy(p.curQ); p.body.takeImpulse(); }
    if (!f) return;
    for (let k = 0; k < f.length; k += 14) {
      const p = this.list[f[k]]; p.cur.set(f[k + 1], f[k + 2], f[k + 3]); p.curQ.set(f[k + 4], f[k + 5], f[k + 6], f[k + 7]); p.moved = true;
      p.body.set(p.cur, p.curQ, { x: f[k + 8], y: f[k + 9], z: f[k + 10] }, { x: f[k + 11], y: f[k + 12], z: f[k + 13] });
    }
  }
  /** Poses of every prop, so a replay can start from the right picture. */
  savePoses(): Float32Array { const o = new Float32Array(this.list.length * 7); this.list.forEach((p, i) => { p.cur.toArray(o, i * 7); p.curQ.toArray(o, i * 7 + 3); }); return o; }
  loadPoses(o: Float32Array): void { this.list.forEach((p, i) => { p.cur.fromArray(o, i * 7); p.curQ.fromArray(o, i * 7 + 3); p.prev.copy(p.cur); p.prevQ.copy(p.curQ); p.moved = true; }); }
  /** Back to where Rapier has them, after a replay. */
  resync(): void { for (const p of this.list) { p.cur.copy(p.rigid.translation() as THREE.Vector3); p.curQ.copy(p.rigid.rotation() as THREE.Quaternion); p.prev.copy(p.cur); p.prevQ.copy(p.curQ); p.moved = true; p.body.set(p.cur, p.curQ, p.rigid.linvel(), p.rigid.angvel()); p.body.takeImpulse(); } }

  render(alpha: number): void {
    const m = new THREE.Matrix4(), v = new THREE.Vector3(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
    for (const p of this.list) { if (!p.moved) continue; p.moved = p.cur.distanceToSquared(p.prev) > 0 || p.curQ.dot(p.prevQ) < 1; this.meshes[p.kind].setMatrixAt(p.slot, m.compose(v.lerpVectors(p.prev, p.cur, alpha), q.slerpQuaternions(p.prevQ, p.curQ, alpha), one)); this.meshes[p.kind].instanceMatrix.needsUpdate = true; }
  }

  private draw(): void {
    const wood = canvas(256, 256, c => { const r = rng(3); c.fillStyle = '#a87c4b'; c.fillRect(0, 0, 256, 256); for (let i = 0; i < 6; ++i) { c.fillStyle = `rgba(${90 + 50 * r()},${60 + 30 * r()},${30 + 20 * r()},.35)`; c.fillRect(0, i * 43, 256, 41); c.fillStyle = '#4a3219'; c.fillRect(0, i * 43 + 41, 256, 2); } for (let i = 0; i < 160; ++i) { c.fillStyle = `rgba(60,38,18,${0.12 * r()})`; c.fillRect(256 * r(), 256 * r(), 90 * r(), 1.5); } c.strokeStyle = '#86602f'; c.lineWidth = 30; c.strokeRect(15, 15, 226, 226); c.beginPath(); c.moveTo(20, 236); c.lineTo(236, 20); c.stroke(); c.fillStyle = '#3b2814'; for (const x of [14, 242]) for (const y of [14, 242]) { c.beginPath(); c.arc(x, y, 4, 0, 7); c.fill(); } });
    const cone = canvas(16, 128, c => { c.fillStyle = '#e4510f'; c.fillRect(0, 0, 16, 128); c.fillStyle = '#f2efe8'; c.fillRect(0, 34, 16, 20); c.fillRect(0, 68, 16, 14); });
    const drum = canvas(64, 128, c => { c.fillStyle = '#b3261a'; c.fillRect(0, 0, 64, 128); c.fillStyle = '#f0ece2'; c.fillRect(0, 46, 64, 36); c.fillStyle = 'rgba(0,0,0,.35)'; for (const y of [2, 40, 86, 122]) c.fillRect(0, y, 64, 4); });
    const pile = canvas(64, 128, c => { c.fillStyle = '#1b1c1f'; c.fillRect(0, 0, 64, 128); c.fillStyle = '#060607'; for (let i = 1; i < 4; ++i) c.fillRect(0, i * 32 - 3, 64, 6); c.fillStyle = '#d8d4ca'; c.fillRect(0, 100, 64, 22); });
    const M = (map: THREE.Texture, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ map, roughness, metalness });
    const coneShape = new THREE.LatheGeometry([[0.19, -0.35], [0.19, -0.31], [0.125, -0.31], [0.03, 0.35], [0, 0.35]].map(([r, y]) => new THREE.Vector2(r, y)), 14);
    const make: Record<Kind, [THREE.BufferGeometry, THREE.Material]> = { crate: [new THREE.BoxGeometry(0.8, 0.8, 0.8), M(wood, 0.85)], cone: [coneShape, M(cone, 0.55)], barrel: [new THREE.CylinderGeometry(0.29, 0.29, 0.88, 20), M(drum, 0.4, 0.3)], tyres: [new THREE.CylinderGeometry(0.32, 0.32, 0.9, 18), M(pile, 0.95)] };
    for (const kind of Object.keys(kinds) as Kind[]) {
      const own = this.list.filter(p => p.kind === kind), o = new THREE.InstancedMesh(make[kind][0], make[kind][1], own.length);
      own.forEach((p, i) => (p.slot = i)); o.castShadow = o.receiveShadow = true; o.frustumCulled = false; this.meshes[kind] = o; this.group.add(o);
    }
  }
}
