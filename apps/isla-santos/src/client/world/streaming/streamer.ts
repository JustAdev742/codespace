/**
 * WorldStreamer — the main-thread half of world streaming.
 *
 * Every frame (after the camera moved) it asks the StreamingPlanner what to load around the
 * foci (camera for visual LODs; player, camera while free-flying, and the spawn point during
 * start-up for colliders), dispatches cell jobs to the worker pool while it has free slots,
 * and applies finished cells within a per-frame time budget: wraps the transferred typed arrays
 * in BufferGeometries (no copies), swaps meshes when a new LOD arrives (the old LOD stays until
 * then), and creates / destroys the cell's static Rapier colliders (terrain heightfield on
 * Layer.Terrain; building, deck, parapet, pier, barrier and tunnel boxes plus the sidewalk/deck
 * trimesh on Layer.Static).
 *
 * The far terrain (whole island) is one mesh whose shader discards fragments inside cells that
 * are drawn as near cells, driven by a one-texel-per-cell mask texture updated here. The same
 * mask tells the far city (farCity.ts) which cells draw their own buildings.
 *
 * Counters go to the profiler (world.*), so `__ISLA__.stats().custom` shows them.
 */
import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { Profiler } from '../../core/profiler';
import { interactionGroups, Layer, RAPIER, type PhysicsWorld } from '../../physics/physics';
import type { WorldData } from '../../../shared/world/gen/world';
import type { MeshData } from '../build/meshBuilder';
import { FAR_GRID, OVERLAY, terrainIndex, type FarTerrainData } from '../build/terrainBuild';
import { BUILDING_MAX_LOD } from '../build/buildingBuild';
import { MASK_BUILDINGS, MASK_GROUND } from '../materials/facadeFar';
import type { FarMask, GroundMaterials, OverlayInfo } from '../materials/groundMaterials';
import { cellKey, LOD_COUNT, lodResolution, StreamingPlanner, STREAM_CELL, type CellJob, type Focus, type StreamingConfig } from './planner';
import type { CellResult } from './protocol';
import type { CellPool } from './pool';

/** The cell range that holds world (far grid extent). */
export const CELL_RANGE = {
  minCx: Math.floor(FAR_GRID.x0 / STREAM_CELL),
  maxCx: Math.floor((FAR_GRID.x0 + (FAR_GRID.nx - 1) * FAR_GRID.spacing) / STREAM_CELL) - 1,
  minCz: Math.floor(FAR_GRID.z0 / STREAM_CELL),
  maxCz: Math.floor((FAR_GRID.z0 + (FAR_GRID.nz - 1) * FAR_GRID.spacing) / STREAM_CELL) - 1,
};

interface LiveCell {
  key: number;
  cx: number;
  cz: number;
  lod: number;
  group: THREE.Group | null;
  colliders: RAPIER_NS.Collider[] | null;
  /** Building and deck boxes (for surfaceBelow): world-space oriented boxes, 10 floats each. */
  boxes: Float32Array | null;
}

export interface StreamerStats {
  cellsVisual: number;
  cellsPhysics: number;
  colliders: number;
  jobsDone: number;
  pending: number;
  inFlight: number;
  /** Rolling per-cell worker build time (ms) by LOD (+ physics-only as index LOD_COUNT). */
  buildMs: Array<{ count: number; avg: number; max: number }>;
  applyMsLastFrame: number;
  applyMsMax: number;
  farReadyMs: number;
  overlayReadyMs: number;
}

/** Materials by mesh layer name produced by the cell builders. */
function layerMaterial(m: GroundMaterials, layer: string): THREE.Material {
  switch (layer) {
    case 'road':
    case 'pave':
      return m.road;
    case 'walk':
      return m.walk;
    case 'tube':
      return m.tube;
    case 'ballast':
      return m.ballast;
    case 'steel':
      return m.steel;
    case 'building':
      return m.building;
    default:
      return m.struct;
  }
}

export class WorldStreamer {
  readonly planner: StreamingPlanner;
  readonly root = new THREE.Group();
  readonly cells = new Map<number, LiveCell>();
  readonly stats: StreamerStats;
  readonly mask: FarMask;
  readonly overlay: OverlayInfo;
  far: THREE.Mesh | null = null;
  /** Applied per frame at most (ms); cells always apply at least one per frame. */
  budgetMs = 4;
  readonly #world: WorldData;
  readonly #pool: CellPool;
  readonly #materials: GroundMaterials;
  readonly #physics: PhysicsWorld | null;
  readonly #profiler: Profiler | null;
  readonly #indices = new Map<number, THREE.BufferAttribute>();
  readonly #done: CellResult[] = [];
  #maskDirty = false;
  #foci: readonly Focus[] = [];
  #pendingPlan = 0;
  #lastUpdate = 0;
  #config: StreamingConfig;
  #jobs = 0;
  /** Cell jobs in flight (the pool also runs far city jobs, which are not this streamer's). */
  #flying = 0;
  #t0 = performance.now();

  constructor(world: WorldData, pool: CellPool, materials: GroundMaterials, mask: FarMask, overlay: OverlayInfo, config: StreamingConfig, physics: PhysicsWorld | null, profiler: Profiler | null) {
    this.#world = world;
    this.#pool = pool;
    this.#materials = materials;
    this.#physics = physics;
    this.#profiler = profiler;
    this.mask = mask;
    this.overlay = overlay;
    this.#config = config;
    this.planner = new StreamingPlanner(config);
    this.root.name = 'world-cells';
    this.stats = {
      cellsVisual: 0,
      cellsPhysics: 0,
      colliders: 0,
      jobsDone: 0,
      pending: 0,
      inFlight: 0,
      buildMs: Array.from({ length: LOD_COUNT + 1 }, () => ({ count: 0, avg: 0, max: 0 })),
      applyMsLastFrame: 0,
      applyMsMax: 0,
      farReadyMs: 0,
      overlayReadyMs: 0,
    };
  }

  get config(): StreamingConfig {
    return this.#config;
  }

  /** New LOD rings (quality change): keep what is loaded, re-plan from here. */
  setConfig(config: StreamingConfig): void {
    this.#config = config;
    this.planner.config = config;
  }

  /** Start the far terrain and overlay jobs (call once the pool is ready). */
  async loadFar(scene: THREE.Scene): Promise<void> {
    const t = performance.now();
    const ov = this.#pool.overlay().then(({ result }) => {
      const tex = this.overlay.texture;
      const image = tex.image as { data: Uint8Array | null };
      image.data = result;
      // The pixels live on the GPU after the upload; drop the CPU copy (17 MB). Nothing uploads
      // the overlay again, and a lost graphics context reloads the page (render/renderer.ts).
      tex.onUpdate = () => {
        image.data = null;
        tex.onUpdate = null;
      };
      tex.needsUpdate = true;
      this.stats.overlayReadyMs = performance.now() - t;
    });
    const far = this.#pool.far().then(({ result }) => {
      this.far = makeFarMesh(result, this.#materials.far);
      scene.add(this.far);
      this.stats.farReadyMs = performance.now() - t;
    });
    await Promise.all([ov, far]);
  }

  /**
   * Plan, dispatch and apply. Call once per frame with the current foci (the array and its
   * objects may be reused between frames: the streamer keeps the reference and re-plans from it
   * whenever a worker finishes a job, so workers do not idle until the next frame).
   *
   * Finished cells are applied within `budgetMs`; when frames are already very slow (software
   * rendering, a stalled tab) the budget grows to 10 % of the last frame time, up to 30 ms, so
   * the queue cannot fall arbitrarily far behind.
   */
  update(foci: readonly Focus[], budgetMs = this.budgetMs): void {
    this.#foci = foci;
    this.#plan();
    const now = performance.now();
    const frameMs = this.#lastUpdate > 0 ? now - this.#lastUpdate : 16;
    this.#lastUpdate = now;
    const budget = Math.max(budgetMs, Math.min(30, frameMs * 0.1));
    const t0 = performance.now();
    let applied = 0;
    while (this.#done.length && (applied === 0 || performance.now() - t0 < budget)) {
      this.#apply(this.#done.shift()!);
      applied++;
    }
    const ms = performance.now() - t0;
    this.stats.applyMsLastFrame = ms;
    if (ms > this.stats.applyMsMax) this.stats.applyMsMax = ms;
    if (this.#maskDirty) {
      this.mask.texture.needsUpdate = true;
      this.#maskDirty = false;
    }
    this.stats.pending = this.#pendingPlan + this.#done.length;
    this.stats.inFlight = this.#flying;
    this.#publish();
  }

  /** Ask the planner for work that fits the free worker slots; apply its drops. */
  #plan(): void {
    const plan = this.planner.update(this.#foci, this.#pool.freeSlots());
    for (const d of plan.drops) {
      const c = this.cells.get(d.key);
      if (!c) continue;
      if (d.visual) this.#removeVisual(c);
      if (d.physics) this.#removePhysics(c);
      if (!c.group && !c.colliders) this.cells.delete(d.key);
    }
    for (const job of plan.jobs) this.#dispatch(job);
    this.#pendingPlan = plan.pendingCount;
  }

  /** True when colliders exist for every cell within `radius` of (x, z). */
  isReady(x: number, z: number, radius: number): boolean {
    return this.planner.isReady(x, z, radius);
  }

  /** Highest building / deck box top at or below y + 0.5 over (x, z) among streamed cells, or null. */
  boxTopBelow(x: number, y: number, z: number): number | null {
    let best: number | null = null;
    const cx0 = Math.floor((x - 40) / STREAM_CELL), cx1 = Math.floor((x + 40) / STREAM_CELL);
    const cz0 = Math.floor((z - 40) / STREAM_CELL), cz1 = Math.floor((z + 40) / STREAM_CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const c = this.cells.get(cellKey(cx, cz));
        const b = c?.boxes;
        if (!b) continue;
        for (let o = 0; o < b.length; o += 10) {
          // Only yaw-rotated boxes (buildings): quaternion (0, qy, 0, qw).
          const qy = b[o + 7]!, qw = b[o + 9]!;
          const ang = 2 * Math.atan2(qy, qw);
          const c0 = Math.cos(ang), s0 = Math.sin(ang);
          const dx = x - b[o]!, dz = z - b[o + 2]!;
          // World → local (inverse yaw).
          const lx = dx * c0 - dz * s0, lz = dx * s0 + dz * c0;
          if (Math.abs(lx) > b[o + 3]! || Math.abs(lz) > b[o + 5]!) continue;
          const top = b[o + 1]! + b[o + 4]!;
          if (top <= y + 0.5 && (best === null || top > best)) best = top;
        }
      }
    }
    return best;
  }

  /** Forget everything (meshes, colliders, plans). */
  clear(): void {
    for (const c of this.cells.values()) {
      this.#removeVisual(c);
      this.#removePhysics(c);
    }
    this.cells.clear();
    this.planner.reset();
    this.#done.length = 0;
  }

  dispose(): void {
    this.clear();
    if (this.far) {
      this.far.removeFromParent();
      this.far.geometry.dispose();
    }
    for (const a of this.#indices.values()) void a;
  }

  // -------------------------------------------------------------------------------------------

  #dispatch(job: CellJob): void {
    this.#jobs++;
    this.#flying++;
    this.#pool
      .buildCell(job.cx, job.cz, job.lod, job.physics)
      .then((r) => {
        this.#flying--;
        this.#done.push(r);
        // Keep the workers busy between frames (planning is cheap: a few hundred cells).
        if (this.#foci.length) this.#plan();
      })
      .catch((err: unknown) => {
        this.#flying--;
        console.error('[world] cell build failed', job.cx, job.cz, err);
        this.planner.fail(job.key);
      });
  }

  #apply(r: CellResult): void {
    const key = cellKey(r.cx, r.cz);
    const keep = this.planner.complete(key, r.lod, r.physics);
    const bucket = this.stats.buildMs[r.lod >= 0 ? r.lod : LOD_COUNT]!;
    bucket.count++;
    bucket.avg += (r.timings.total - bucket.avg) / Math.min(bucket.count, 50);
    if (r.timings.total > bucket.max) bucket.max = r.timings.total;
    this.stats.jobsDone++;
    let c = this.cells.get(key);
    if (!c) {
      c = { key, cx: r.cx, cz: r.cz, lod: -1, group: null, colliders: null, boxes: null };
      this.cells.set(key, c);
    }
    if (keep.visual && r.lod >= 0) {
      this.#removeVisual(c);
      c.group = this.#buildGroup(r);
      c.lod = r.lod;
      this.root.add(c.group);
      this.#setMask(r.cx, r.cz, r.lod);
    }
    if (keep.physics && r.colliders) {
      this.#removePhysics(c);
      this.#addPhysics(c, r);
    }
    if (!c.group && !c.colliders) this.cells.delete(key);
  }

  #buildGroup(r: CellResult): THREE.Group {
    const g = new THREE.Group();
    g.name = `cell ${r.cx},${r.cz} L${r.lod}`;
    g.position.set(r.cx * STREAM_CELL, 0, r.cz * STREAM_CELL);
    const t = r.terrain;
    if (t) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(t.position, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(t.normal, 3, true));
      geo.setAttribute('splatA', new THREE.BufferAttribute(t.splatA, 4, true));
      geo.setAttribute('splatB', new THREE.BufferAttribute(t.splatB, 4, true));
      geo.setIndex(t.index ? new THREE.BufferAttribute(t.index, 1) : this.#terrainIndex(t.n));
      const half = STREAM_CELL / 2;
      const midY = (t.minY + t.maxY) / 2;
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(half, midY, half), Math.hypot(half, half, (t.maxY - t.minY) / 2));
      geo.boundingBox = new THREE.Box3(new THREE.Vector3(0, t.minY, 0), new THREE.Vector3(STREAM_CELL, t.maxY, STREAM_CELL));
      const mesh = new THREE.Mesh(geo, r.lod >= 3 ? this.#materials.terrainOverlay : this.#materials.terrain);
      mesh.name = 'terrain';
      mesh.receiveShadow = true;
      // Every streamed level casts: a hill or a tower far towards a low sun must still shade
      // the street the camera is in (the shadow pass only draws what lies in the light's box).
      mesh.castShadow = true;
      mesh.userData.sharedIndex = !t.index;
      g.add(mesh);
    }
    for (const [layer, m] of Object.entries(r.meshes)) {
      const mesh = new THREE.Mesh(toGeometry(m), layerMaterial(this.#materials, layer));
      mesh.name = layer;
      mesh.receiveShadow = true;
      mesh.castShadow = layer === 'struct' || layer === 'railStruct' || layer === 'walk' || layer === 'building';
      g.add(mesh);
    }
    g.updateMatrixWorld(true);
    return g;
  }

  #terrainIndex(n: number): THREE.BufferAttribute {
    let a = this.#indices.get(n);
    if (!a) {
      a = new THREE.BufferAttribute(terrainIndex(n), 1);
      this.#indices.set(n, a);
    }
    return a;
  }

  #removeVisual(c: LiveCell): void {
    if (!c.group) return;
    for (const child of c.group.children) {
      const mesh = child as THREE.Mesh;
      // Do not let dispose() delete the GPU buffer of the shared terrain index.
      if (mesh.userData.sharedIndex) mesh.geometry.setIndex(null);
      mesh.geometry.dispose();
    }
    c.group.removeFromParent();
    c.group = null;
    c.lod = -1;
    this.#setMask(c.cx, c.cz, -1);
  }

  #addPhysics(c: LiveCell, r: CellResult): void {
    const P = this.#physics;
    const col = r.colliders!;
    const x0 = r.cx * STREAM_CELL, z0 = r.cz * STREAM_CELL;
    const list: RAPIER_NS.Collider[] = [];
    if (P) {
      const terrainGroups = interactionGroups(Layer.Terrain);
      const staticGroups = interactionGroups(Layer.Static);
      if (col.field) {
        const n = col.field.n;
        const desc = RAPIER.ColliderDesc.heightfield(n - 1, n - 1, col.field.heights, { x: STREAM_CELL, y: 1, z: STREAM_CELL })
          .setTranslation(x0 + STREAM_CELL / 2, 0, z0 + STREAM_CELL / 2)
          .setCollisionGroups(terrainGroups)
          .setFriction(0.9);
        list.push(P.world.createCollider(desc));
      }
      if (col.terrainMesh) {
        const desc = RAPIER.ColliderDesc.trimesh(col.terrainMesh.vertices, col.terrainMesh.indices).setTranslation(x0, 0, z0).setCollisionGroups(terrainGroups).setFriction(0.9);
        list.push(P.world.createCollider(desc));
      }
      if (col.surfaces) {
        const desc = RAPIER.ColliderDesc.trimesh(col.surfaces.vertices, col.surfaces.indices).setTranslation(x0, 0, z0).setCollisionGroups(staticGroups).setFriction(0.9);
        list.push(P.world.createCollider(desc));
      }
      for (const boxes of [col.buildings, col.structures]) {
        for (let o = 0; o < boxes.length; o += 10) {
          const desc = RAPIER.ColliderDesc.cuboid(boxes[o + 3]!, boxes[o + 4]!, boxes[o + 5]!)
            .setTranslation(x0 + boxes[o]!, boxes[o + 1]!, z0 + boxes[o + 2]!)
            .setRotation({ x: boxes[o + 6]!, y: boxes[o + 7]!, z: boxes[o + 8]!, w: boxes[o + 9]! })
            .setCollisionGroups(staticGroups)
            .setFriction(0.8);
          list.push(P.world.createCollider(desc));
        }
      }
    }
    // Keep building boxes in world space for surfaceBelow (roof tops).
    const b = new Float32Array(col.buildings);
    for (let o = 0; o < b.length; o += 10) {
      b[o] = b[o]! + x0;
      b[o + 2] = b[o + 2]! + z0;
    }
    c.boxes = b;
    c.colliders = list;
    this.stats.colliders += list.length;
  }

  #removePhysics(c: LiveCell): void {
    if (!c.colliders) return;
    const P = this.#physics;
    if (P) for (const col of c.colliders) P.world.removeCollider(col, false);
    this.stats.colliders -= c.colliders.length;
    c.colliders = null;
    c.boxes = null;
  }

  /**
   * The mask texel of a cell: 0 not drawn (the far terrain shows), MASK_GROUND drawn without
   * buildings (the far city shows them), MASK_BUILDINGS drawn with its own buildings.
   */
  #setMask(cx: number, cz: number, lod: number): void {
    const m = this.mask;
    const i = cx - m.originCx, j = cz - m.originCz;
    if (i < 0 || j < 0 || i >= m.width || j >= m.height) return;
    const data = m.texture.image.data as Uint8Array;
    const v = lod < 0 ? 0 : lod <= BUILDING_MAX_LOD ? MASK_BUILDINGS : MASK_GROUND;
    if (data[j * m.width + i] !== v) {
      data[j * m.width + i] = v;
      this.#maskDirty = true;
    }
  }

  #publish(): void {
    let vis = 0, phys = 0;
    for (const c of this.cells.values()) {
      if (c.group) vis++;
      if (c.colliders) phys++;
    }
    this.stats.cellsVisual = vis;
    this.stats.cellsPhysics = phys;
    const p = this.#profiler;
    if (!p) return;
    p.setCounter('world.cellsVisual', vis);
    p.setCounter('world.cellsPhysics', phys);
    p.setCounter('world.colliders', this.stats.colliders);
    p.setCounter('world.pending', this.stats.pending);
    p.setCounter('world.inFlight', this.stats.inFlight);
    p.setCounter('world.jobsDone', this.stats.jobsDone);
    p.setCounter('world.applyMs', +this.stats.applyMsLastFrame.toFixed(3));
    p.setCounter('world.applyMsMax', +this.stats.applyMsMax.toFixed(3));
    for (let l = 0; l <= LOD_COUNT; l++) {
      const b = this.stats.buildMs[l]!;
      if (b.count) p.setCounter(`world.buildMs.${l < LOD_COUNT ? `lod${l}` : 'physics'}`, +b.avg.toFixed(2));
    }
    void this.#t0;
    void this.#world;
  }
}

/** Wrap builder output in a BufferGeometry (no copies). */
export function toGeometry(m: MeshData): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(m.attributes)) geo.setAttribute(name, new THREE.BufferAttribute(a.array, a.itemSize));
  geo.setIndex(new THREE.BufferAttribute(m.index, 1));
  geo.computeBoundingSphere();
  return geo;
}

function makeFarMesh(d: FarTerrainData, material: THREE.Material): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(d.position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(d.normal, 3, true));
  geo.setAttribute('splatA', new THREE.BufferAttribute(d.splatA, 4, true));
  geo.setAttribute('splatB', new THREE.BufferAttribute(d.splatB, 4, true));
  geo.setIndex(new THREE.BufferAttribute(d.index, 1));
  geo.computeBoundingSphere();
  const m = new THREE.Mesh(geo, material);
  m.name = 'far-terrain';
  m.receiveShadow = true;
  m.castShadow = false;
  return m;
}

/** The far-cell mask texture (one texel per cell of CELL_RANGE). */
export function createFarMask(): FarMask {
  const width = CELL_RANGE.maxCx - CELL_RANGE.minCx + 1;
  const height = CELL_RANGE.maxCz - CELL_RANGE.minCz + 1;
  const texture = new THREE.DataTexture(new Uint8Array(width * height), width, height, THREE.RedFormat, THREE.UnsignedByteType);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return { texture, originCx: CELL_RANGE.minCx, originCz: CELL_RANGE.minCz, width, height };
}

/**
 * The far overlay texture, without pixels until they are built (loadFar, before the first
 * frame): an empty 17 MB array would only be thrown away.
 */
export function createOverlay(anisotropy: number): OverlayInfo {
  const texture = new THREE.DataTexture(null, OVERLAY.w, OVERLAY.h, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  return { texture, x0: OVERLAY.x0, z0: OVERLAY.z0, sizeX: OVERLAY.w * OVERLAY.texel, sizeZ: OVERLAY.h * OVERLAY.texel };
}

export { lodResolution };
