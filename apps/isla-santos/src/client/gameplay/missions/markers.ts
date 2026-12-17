/**
 * Mission markers in the world: the glowing cylinder where a job is picked up, and the zone of
 * each stop (a ring on the ground with a low wall of light), each with a chevron bobbing above
 * it. One shared gradient texture and one material per colour; a marker is three meshes.
 *
 * Markers sit on the highest walkable surface (a pavement, a forecourt) once the ground under
 * them has streamed in, and on the terrain until then.
 */
import * as THREE from 'three';
import type { WorldQueryApi } from '../../core/contracts';

export type MarkerKind = 'start' | 'zone';

interface Marker {
  kind: MarkerKind;
  x: number;
  z: number;
  radius: number;
  root: THREE.Group;
  chevron: THREE.Mesh;
  /** True once the ground under it has streamed in and it stands on its real surface. */
  settled: boolean;
  phase: number;
}

const WALL_H = { start: 1.5, zone: 0.7 } as const;
const CHEVRON_Y = { start: 2.4, zone: 2.9 } as const;

/** Opaque at the foot, gone at the top: the alpha (green channel) of every wall. */
function wallFade(): THREE.DataTexture {
  const n = 64;
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const v = i / (n - 1);
    const a = Math.round(255 * Math.pow(1 - v, 1.6));
    data.set([a, a, a, 255], i * 4);
  }
  const t = new THREE.DataTexture(data, 1, n);
  t.needsUpdate = true;
  return t;
}

export class MissionMarkers {
  readonly group = new THREE.Group();
  readonly #items = new Map<string, Marker>();
  readonly #fade = wallFade();
  readonly #wall: THREE.MeshBasicMaterial;
  readonly #ring: THREE.MeshBasicMaterial;
  readonly #solid: THREE.MeshBasicMaterial;
  readonly #chevronGeo: THREE.BufferGeometry;
  #t = 0;
  #settleCheck = 0;

  constructor(private readonly world: WorldQueryApi | null, color = 0xffcf3f) {
    this.group.name = 'mission-markers';
    const common = { color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false } as const;
    this.#wall = new THREE.MeshBasicMaterial({ ...common, alphaMap: this.#fade, side: THREE.DoubleSide, opacity: 0.85 });
    this.#ring = new THREE.MeshBasicMaterial({ ...common, side: THREE.DoubleSide, opacity: 0.75 });
    this.#solid = new THREE.MeshBasicMaterial({ color, toneMapped: false });
    // A chevron pointing down: a flattened four-sided cone.
    this.#chevronGeo = new THREE.ConeGeometry(0.34, 0.62, 4, 1);
    this.#chevronGeo.rotateX(Math.PI);
    this.#chevronGeo.scale(1, 1, 0.35);
  }

  /** Places (or moves) a marker. */
  set(id: string, kind: MarkerKind, x: number, z: number, radius: number): void {
    const old = this.#items.get(id);
    if (old && old.kind === kind && old.x === x && old.z === z && old.radius === radius) return;
    if (old) this.remove(id);
    const root = new THREE.Group();
    root.name = `marker:${id}`;
    const h = WALL_H[kind];
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, h, 48, 1, true), this.#wall);
    wall.position.y = h / 2;
    wall.renderOrder = 2;
    const ring = new THREE.Mesh(new THREE.RingGeometry(radius - Math.min(0.22, radius * 0.12), radius, 64), this.#ring);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.04;
    ring.renderOrder = 2;
    const chevron = new THREE.Mesh(this.#chevronGeo, this.#solid);
    chevron.position.y = CHEVRON_Y[kind];
    root.add(wall, ring, chevron);
    const m: Marker = { kind, x, z, radius, root, chevron, settled: false, phase: this.#items.size * 1.7 };
    this.#place(m);
    this.group.add(root);
    this.#items.set(id, m);
  }

  remove(id: string): void {
    const m = this.#items.get(id);
    if (!m) return;
    this.group.remove(m.root);
    m.root.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry !== this.#chevronGeo) o.geometry.dispose();
    });
    this.#items.delete(id);
  }

  has(id: string): boolean {
    return this.#items.has(id);
  }

  ids(): string[] {
    return [...this.#items.keys()];
  }

  /** Animates the markers; `dt` in seconds of real time (they glow on while the game is paused). */
  update(dt: number): void {
    this.#t += dt;
    const pulse = 0.78 + 0.22 * Math.sin(this.#t * 3.2);
    this.#wall.opacity = 0.85 * pulse;
    this.#ring.opacity = 0.75 * (0.85 + 0.15 * Math.sin(this.#t * 3.2 + 1));
    for (const m of this.#items.values()) {
      m.chevron.position.y = CHEVRON_Y[m.kind] + Math.sin(this.#t * 2.2 + m.phase) * 0.14;
      m.chevron.rotation.y = this.#t * 1.4 + m.phase;
    }
    this.#settleCheck -= dt;
    if (this.#settleCheck <= 0) {
      this.#settleCheck = 0.5;
      for (const m of this.#items.values()) if (!m.settled) this.#place(m);
    }
  }

  dispose(): void {
    for (const id of [...this.#items.keys()]) this.remove(id);
    this.#chevronGeo.dispose();
    this.#wall.dispose();
    this.#ring.dispose();
    this.#solid.dispose();
    this.#fade.dispose();
  }

  #place(m: Marker): void {
    const w = this.world;
    let y = w ? w.groundHeight(m.x, m.z) : 0;
    const ready = !w?.isReady || w.isReady(m.x, m.z, m.radius + 2);
    if (w && ready) {
      // The highest walkable surface just above the terrain: a pavement or a forecourt.
      const top = w.surfaceBelow(m.x, y + 3, m.z);
      if (top !== null && top > y - 1) y = top;
      m.settled = true;
    }
    m.root.position.set(m.x, y + 0.02, m.z);
  }
}
