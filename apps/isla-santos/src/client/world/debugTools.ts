/**
 * World inspection tools on window.__ISLA__ (see core/debug.ts):
 *
 *   flyCam(on?)               toggle (or set) the free-fly camera (also F4)
 *   flyTo(x, y, z)            move the fly camera (enables it); `teleport` is the player's
 *   teleportGround(x, z, eye?, heading?, pitch?)
 *                             fly camera `eye` m (default 1.7) above the walkable surface at (x, z);
 *                             heading in degrees clockwise from north (-z), pitch in degrees
 *   teleportTo(id)            fly camera to a POI, district, zone or water body id, looking at it
 *   lookAt(x, y, z)           point the fly camera
 *   cameraPose()              { x, y, z, yaw, pitch, location, street }
 *   worldInfo()               cells by LOD, colliders, queue, per-LOD build timings, generation timings, counts
 *   worldOverlay(on?)         district borders + road graph lines
 *   worldReady(x, z, r)       WorldQuery.isReady
 *   worldSettle(timeoutMs?)   resolves once nothing is queued, building or waiting to apply
 *   worldRayLine(x0, z0, x1, z1, samples?)
 *                             physics rays straight down along a segment vs WorldQuery.surfaceBelow:
 *                             { samples, misses, maxErr, meanErr, over (> 0.35 m) } — colliders check
 *   worldTint(layer, r, g, b) colour grade of a ground texture layer (live; see GROUND_LAYERS)
 *   worldNight(phase?, rooms?, signs?)
 *                             hold the city's lights at an evening phase (0 day, 1 evening, 2.3 dawn;
 *                             see materials/facadeNight.ts), with the daylight reaching rooms and the
 *                             sign glow; no argument hands them back to the clock
 *   groundHeight(x, z)        WorldQuery.groundHeight
 *   farCity(on?, distance?)   the far city's counters; `on` shows or hides it, `distance` (m) sets
 *                             how far buildings are drawn
 */
import * as THREE from 'three';
import { registerDebug } from '../core/debug';
import type { WorldQueryApi } from '../core/contracts';
import { districtCells } from '../../shared/world/districtCells';
import type { WorldData } from '../../shared/world/gen/world';
import { interactionGroups, Layer, type PhysicsWorld } from '../physics/physics';
import type { FlyCam } from './flycam';
import type { CityLights } from './cityLights';
import type { FacadeMaterial } from './materials/facadeMaterial';
import { litShare, ROOM_DAYLIGHT, SIGN_GLOW } from './materials/facadeNight';
import type { GroundTextures } from './materials/groundTextures';
import type { FarCity } from './streaming/farCity';
import type { WorldStreamer } from './streaming/streamer';

const DEG = Math.PI / 180;

export interface WorldDebugDeps {
  world: WorldData;
  streamer: WorldStreamer;
  farCity: FarCity;
  flycam: FlyCam;
  query: WorldQueryApi;
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  physics: PhysicsWorld | null;
  textures: GroundTextures;
  facade: FacadeMaterial;
  cityLights: CityLights;
  /** Timings measured at start-up (ms). */
  startup: Record<string, number>;
  workerGenerateMs: number[];
}

/** Where a named place is: POI, district seed, zone / water centroid. */
export function findPlace(world: WorldData, id: string): { x: number; z: number; name: string } | null {
  const s = world.spec;
  const poi = s.pois.find((p) => p.id === id);
  if (poi) return { x: poi.position[0], z: poi.position[1], name: poi.name };
  const d = s.districts.find((p) => p.id === id);
  if (d) return { x: d.seed[0], z: d.seed[1], name: d.name };
  const zn = s.zones.find((p) => p.id === id);
  if (zn) return { ...centroid(zn.polygon), name: zn.name };
  const w = s.waterBodies.find((p) => p.id === id);
  if (w) return { ...centroid(w.polygon), name: w.name };
  return null;
}

function centroid(poly: ReadonlyArray<readonly [number, number]>): { x: number; z: number } {
  let x = 0, z = 0;
  for (const p of poly) {
    x += p[0];
    z += p[1];
  }
  return { x: x / poly.length, z: z / poly.length };
}

export function registerWorldDebug(d: WorldDebugDeps): void {
  const { world, streamer, farCity, flycam, query, camera } = d;
  let overlay: THREE.Group | null = null;

  registerDebug('flyCam', (on?: boolean) => {
    flycam.setActive(on ?? !flycam.active);
    return flycam.active;
  });
  registerDebug('flyTo', (x: number, y: number, z: number) => {
    flycam.setActive(true);
    flycam.setPose(x, y, z);
    return { x, y, z };
  });
  registerDebug('teleportGround', (x: number, z: number, eye = 1.7, heading?: number, pitch = 0) => {
    const ground = query.surfaceBelow?.(x, 1e4, z) ?? query.groundHeight(x, z);
    const y = Math.max(ground, query.waterLevel?.(x, z) ?? -Infinity) + eye;
    flycam.setActive(true);
    flycam.setPose(x, y, z, heading === undefined ? undefined : -heading * DEG, pitch * DEG);
    return { x, y, z };
  });
  registerDebug('lookAt', (x: number, y: number, z: number) => {
    flycam.setActive(true);
    flycam.lookAt(x, y, z);
    return true;
  });
  registerDebug('teleportTo', (id: string, distance = 220, height = 110) => {
    const p = findPlace(world, id);
    if (!p) throw new Error(`[world] unknown place id: ${id}`);
    const g = Math.max(world.waterLevel(p.x, p.z) ?? -Infinity, world.groundHeight(p.x, p.z));
    flycam.setActive(true);
    flycam.setPose(p.x, g + height, p.z + distance);
    flycam.lookAt(p.x, g, p.z);
    return { ...p, y: g };
  });
  registerDebug('cameraPose', () => {
    const c = camera.position;
    const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    return {
      x: +c.x.toFixed(2), y: +c.y.toFixed(2), z: +c.z.toFixed(2), yaw: +e.y.toFixed(4), pitch: +e.x.toFixed(4),
      flycam: flycam.active, location: query.locationName(c.x, c.z), street: query.streetName?.(c.x, c.z) ?? null,
      ground: +query.groundHeight(c.x, c.z).toFixed(2),
    };
  });
  registerDebug('worldInfo', () => {
    const counts = streamer.planner.counts();
    const s = streamer.stats;
    return {
      seed: world.seed,
      cells: { visualByLod: counts.byLod, visual: s.cellsVisual, physics: s.cellsPhysics, tracked: counts.tracked, inFlight: s.inFlight, pending: s.pending },
      colliders: s.colliders,
      jobsDone: s.jobsDone,
      lodDistances: streamer.config.lodDistances,
      physicsRadius: streamer.config.physicsRadius,
      buildMsByLod: s.buildMs.map((b, i) => ({ lod: i < s.buildMs.length - 1 ? i : 'physics-only', count: b.count, avg: +b.avg.toFixed(2), max: +b.max.toFixed(2) })),
      applyMs: { last: +s.applyMsLastFrame.toFixed(3), max: +s.applyMsMax.toFixed(3) },
      farTerrainMs: +s.farReadyMs.toFixed(1),
      overlayMs: +s.overlayReadyMs.toFixed(1),
      startup: Object.fromEntries(Object.entries(d.startup).map(([k, v]) => [k, +v.toFixed(1)])),
      workerGenerateMs: d.workerGenerateMs.map((v) => +v.toFixed(0)),
      mainGenerateTimings: Object.fromEntries(Object.entries(world.timings).map(([k, v]) => [k, +v.toFixed(1)])),
      network: { nodes: world.roads.nodes.length, edges: world.roads.edges.length, rails: world.roads.rails.length },
      city: world.city ? { blocks: world.city.blocks.length, landmarks: world.city.landmarks.length } : null,
    };
  });
  registerDebug('worldOverlay', (on?: boolean) => {
    if (!overlay) overlay = buildOverlay(world);
    const show = on ?? !overlay.parent;
    if (show) d.scene.add(overlay);
    else overlay.removeFromParent();
    return show;
  });
  registerDebug('worldReady', (x: number, z: number, r: number) => query.isReady?.(x, z, r) ?? false);
  registerDebug('groundHeight', (x: number, z: number) => query.groundHeight(x, z));
  registerDebug('worldNight', (phase?: number | null, rooms?: number, signs?: number) => {
    const lights = d.cityLights;
    if (phase === undefined || phase === null) {
      lights.hold = null;
      return { held: false, ...lights.state };
    }
    const night = Math.min(1, Math.max(0, phase));
    lights.hold = { phase, rooms: rooms ?? ROOM_DAYLIGHT * (1 - night), signs: signs ?? SIGN_GLOW * night, share: litShare(phase) };
    return { held: true, ...lights.hold };
  });
  registerDebug('worldRayLine', (x0: number, z0: number, x1: number, z1: number, samples = 101) => {
    const P = d.physics;
    if (!P) throw new Error('[world] no physics world');
    const groups = interactionGroups(0xffff, Layer.Terrain | Layer.Static);
    const n = Math.max(2, Math.floor(samples));
    let misses = 0, maxErr = 0, sum = 0, over = 0;
    const worst: Array<{ x: number; z: number; want: number; hit: number | null; member: number }> = [];
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      const want = query.surfaceBelow?.(x, 1e4, z) ?? query.groundHeight(x, z);
      const hit = P.raycast({ x, y: want + 60, z }, { x: 0, y: -1, z: 0 }, 400, groups);
      if (!hit) {
        misses++;
        if (worst.length < 8) worst.push({ x, z, want, hit: null, member: 0 });
        continue;
      }
      const err = Math.abs(hit.point.y - want);
      sum += err;
      if (err > maxErr) maxErr = err;
      if (err > 0.35) {
        over++;
        if (worst.length < 8) worst.push({ x: +x.toFixed(2), z: +z.toFixed(2), want: +want.toFixed(2), hit: +hit.point.y.toFixed(2), member: hit.collider.collisionGroups() >>> 16 });
      }
    }
    return { samples: n, misses, maxErr, meanErr: sum / Math.max(1, n - misses), over, worst };
  });
  registerDebug('worldColliderAt', (x: number, z: number, fromY = 2000) => {
    const P = d.physics;
    if (!P) throw new Error('[world] no physics world');
    const hit = P.raycast({ x, y: fromY, z }, { x: 0, y: -1, z: 0 }, fromY + 500, interactionGroups(0xffff, Layer.Terrain | Layer.Static));
    if (!hit) return null;
    const c = hit.collider;
    const t = c.translation();
    const he = (c as unknown as { halfExtents?: () => { x: number; y: number; z: number } }).halfExtents?.();
    return { y: hit.point.y, member: c.collisionGroups() >>> 16, shape: c.shapeType(), at: [t.x, t.y, t.z].map((v) => +v.toFixed(2)), halfExtents: he ? [he.x, he.y, he.z] : null, surfaceBelow: query.surfaceBelow?.(x, 1e4, z), ground: query.groundHeight(x, z) };
  });
  registerDebug('worldTint', (layer: number, r: number, g: number, b: number) => {
    const v = d.textures.tint[layer];
    if (!v) throw new Error(`[world] no ground layer ${layer}`);
    v.set(r, g, b);
    return d.textures.tint.map((t) => [+t.x.toFixed(3), +t.y.toFixed(3), +t.z.toFixed(3)]);
  });
  registerDebug('farCity', (on?: boolean, distance?: number) => {
    if (typeof on === 'boolean') farCity.enabled = on;
    if (typeof distance === 'number' && distance > 0) farCity.distance = distance;
    return { enabled: farCity.enabled, distance: farCity.distance, ...farCity.stats };
  });
  // Resolves once every far chunk within the far distance of the camera is built.
  registerDebug('farCitySettle', (timeoutMs = 120_000) => {
    const t0 = performance.now();
    return new Promise((resolve) => {
      const poll = (): void => {
        const done = farCity.isLoaded(camera.position.x, camera.position.z, farCity.distance);
        const elapsed = performance.now() - t0;
        if (done || elapsed > timeoutMs) resolve({ settled: done, ms: Math.round(elapsed), ...farCity.stats });
        else setTimeout(poll, 100);
      };
      poll();
    });
  });
  registerDebug('worldSettle', (timeoutMs = 60_000) => {
    const t0 = performance.now();
    const jobs0 = streamer.stats.jobsDone;
    return new Promise((resolve) => {
      const poll = (): void => {
        const s = streamer.stats;
        const elapsed = performance.now() - t0;
        // Give the planner a few frames to see the new camera position before trusting "idle".
        const idle = s.pending === 0 && s.inFlight === 0 && elapsed > 500;
        if (idle || elapsed > timeoutMs) resolve({ settled: idle, ms: Math.round(elapsed), jobs: s.jobsDone - jobs0, visual: s.cellsVisual, physics: s.cellsPhysics });
        else setTimeout(poll, 100);
      };
      setTimeout(poll, 100);
    });
  });
}

const CLASS_COLORS: Record<string, number> = {
  freeway: 0xff5a36,
  ramp: 0xff9a66,
  highway: 0xffb020,
  arterial: 0xffe14d,
  mountain: 0xc58cff,
  collector: 0x6fe0ff,
  local: 0xe8e8e8,
  service: 0x9a9a9a,
};

/** District borders (power-diagram cells draped on the terrain) and the road graph. */
function buildOverlay(world: WorldData): THREE.Group {
  const g = new THREE.Group();
  g.name = 'world-debug-overlay';
  g.renderOrder = 1000;
  // Roads: one LineSegments, vertex colours by class, every other centreline point.
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  for (const e of world.roads.edges) {
    c.setHex(CLASS_COLORS[e.cls] ?? 0xffffff);
    const p = e.pts;
    const n = p.length / 3;
    let prev = 0;
    for (let i = 2; i < n + 1; i += 2) {
      const k = Math.min(i, n - 1);
      pos.push(p[prev * 3]!, p[prev * 3 + 1]! + 1.5, p[prev * 3 + 2]!, p[k * 3]!, p[k * 3 + 1]! + 1.5, p[k * 3 + 2]!);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      prev = k;
      if (k === n - 1) break;
    }
  }
  const rg = new THREE.BufferGeometry();
  rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  rg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const roads = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.85, fog: false }));
  roads.name = 'road-graph';
  roads.renderOrder = 1000;
  g.add(roads);
  // District borders, sampled every 30 m and lifted above the ground.
  const bp: number[] = [];
  for (const cell of districtCells(world.spec)) {
    const poly = cell.polygon;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.ceil(len / 30));
      for (let k = 0; k < steps; k++) {
        const t0 = k / steps, t1 = (k + 1) / steps;
        const x0 = a[0] + (b[0] - a[0]) * t0, z0 = a[1] + (b[1] - a[1]) * t0;
        const x1 = a[0] + (b[0] - a[0]) * t1, z1 = a[1] + (b[1] - a[1]) * t1;
        bp.push(x0, Math.max(0, world.groundHeight(x0, z0)) + 6, z0, x1, Math.max(0, world.groundHeight(x1, z1)) + 6, z1);
      }
    }
  }
  const dg = new THREE.BufferGeometry();
  dg.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
  const borders = new THREE.LineSegments(dg, new THREE.LineBasicMaterial({ color: 0xff3df5, depthTest: false, transparent: true, opacity: 0.9, fog: false }));
  borders.name = 'district-borders';
  borders.renderOrder = 1001;
  g.add(borders);
  return g;
}
