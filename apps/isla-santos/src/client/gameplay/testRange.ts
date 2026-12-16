/**
 * Test range: a small flat level used when no world system is registered (the world team's
 * streets and buildings live in their own branch until merged), and by automated tests of
 * the player controller. It provides the WorldQueryApi, colliders, lighting and a few
 * fixtures that exercise movement: stairs, a walkable ramp, a too-steep ramp, a kerb,
 * crates, a tall wall for camera collision, a high ledge and a deep pool.
 *
 * It is a development fixture, not part of Isla Santos: nothing here is placed on the map.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Context } from '../core/context';
import { LocalPlayerToken, type Surface, type WorldQueryApi } from '../core/contracts';
import { Phase, type System } from '../core/engine';
import { interactionGroups, Layer, type PhysicsWorld } from '../physics/physics';
import { RendererToken } from '../render/renderer';
import { addRangeColliders, boxRotation, inPool, RANGE_POOL, rangeBoxes } from './testRangeLayout';

export { RANGE_POOL };

function concreteTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#9a958d';
  g.fillRect(0, 0, 256, 256);
  // Deterministic speckle (no Math.random: the range looks the same every run).
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 3000; i++) {
    const v = 130 + Math.floor(rnd() * 40);
    g.fillStyle = `rgba(${v},${v - 4},${v - 10},0.35)`;
    g.fillRect(rnd() * 256, rnd() * 256, 2, 2);
  }
  g.strokeStyle = 'rgba(55,52,48,0.5)';
  g.lineWidth = 2;
  g.strokeRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

export class TestRange implements System, WorldQueryApi {
  readonly name = 'test-range';
  readonly phase = Phase.World;
  readonly group = new THREE.Group();
  readonly #boxes = rangeBoxes();
  #sun!: THREE.DirectionalLight;
  #ctx!: Context;

  constructor(
    readonly physics: PhysicsWorld,
    readonly scene: THREE.Scene,
  ) {
    this.group.name = 'test-range';
    const tex = concreteTexture();
    addRangeColliders(physics, this.#boxes);
    for (const b of this.#boxes) {
      const r = boxRotation(b);
      const rot = new THREE.Quaternion(r.x, r.y, r.z, r.w);
      const t = tex.clone();
      t.needsUpdate = true;
      t.repeat.set(Math.max(1, b.h[0]), Math.max(1, Math.max(b.h[1], b.h[2])));
      const mat = new THREE.MeshStandardMaterial({ color: b.color ?? 0x999999, map: t, roughness: 0.9, metalness: 0 });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.h[0] * 2, b.h[1] * 2, b.h[2] * 2), mat);
      mesh.position.set(b.c[0], b.c[1], b.c[2]);
      mesh.quaternion.copy(rot);
      mesh.castShadow = b.h[1] > 0.2;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    // Ground texture repeats every 2 m.
    for (const m of this.group.children.slice(0, 4) as THREE.Mesh[]) {
      const map = (m.material as THREE.MeshStandardMaterial).map!;
      const g = m.geometry as THREE.BoxGeometry;
      map.repeat.set(g.parameters.width / 2, g.parameters.depth / 2);
    }
    // Water surface.
    const P = RANGE_POOL;
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(P.x1 - P.x0, P.z1 - P.z0),
      new THREE.MeshStandardMaterial({ color: 0x2e6f86, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.72 }),
    );
    water.rotation.x = -Math.PI / 2;
    water.position.set((P.x0 + P.x1) / 2, P.water, (P.z0 + P.z1) / 2);
    this.group.add(water);

    // Light: a clear afternoon.
    scene.background = new THREE.Color(0x9fb6cc);
    scene.fog = new THREE.Fog(0x9fb6cc, 60, 260);
    this.group.add(new THREE.HemisphereLight(0xcfe0ff, 0x6f6250, 0.85));
    const sun = new THREE.DirectionalLight(0xfff0dc, 2.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -25;
    sc.right = sc.top = 25;
    sc.near = 1;
    sc.far = 120;
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.03;
    this.#sun = sun;
    this.group.add(sun, sun.target);
    scene.add(this.group);
  }

  init(ctx: Context): void {
    this.#ctx = ctx;
    const renderer = ctx.tryGet(RendererToken);
    if (renderer) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      this.scene.environmentIntensity = 0.5;
      pmrem.dispose();
    }
  }

  lateUpdate(): void {
    // Keep the shadow frustum around the player.
    const p = this.#ctx.tryGet(LocalPlayerToken)?.snapshot().position;
    const x = p?.x ?? 0, z = p?.z ?? 0;
    this.#sun.target.position.set(x, 0, z);
    this.#sun.position.set(x - 30, 50, z + 22);
  }

  // --- WorldQueryApi -----------------------------------------------------------------------

  groundHeight(x: number, z: number): number {
    return inPool(x, z) ? RANGE_POOL.floor : 0;
  }

  surfaceBelow(x: number, y: number, z: number): number | null {
    const hit = this.physics.raycast({ x, y, z }, { x: 0, y: -1, z: 0 }, 500, interactionGroups(Layer.Character, Layer.Static | Layer.Terrain));
    return hit ? hit.point.y : null;
  }

  waterLevel(x: number, z: number): number | null {
    return inPool(x, z) ? RANGE_POOL.water : null;
  }

  locationName(): string {
    return 'Test Range';
  }

  streetName(): string | null {
    return null;
  }

  surfaceType(x: number, z: number): Surface {
    if (inPool(x, z)) return 'water';
    for (const b of this.#boxes) {
      if (b.surface && Math.abs(x - b.c[0]) < b.h[0] && Math.abs(z - b.c[2]) < b.h[2] && b.c[1] > 0) return b.surface;
    }
    return 'concrete';
  }

  isReady(): boolean {
    return true;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.map?.dispose();
      mat.dispose();
    });
  }
}
