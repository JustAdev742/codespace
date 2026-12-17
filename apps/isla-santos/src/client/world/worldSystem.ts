/**
 * The per-frame world system: builds the streaming foci and runs the streamer.
 *
 *   visual focus    the camera (position, height above ground, view direction)
 *   physics foci    the local player when one exists; the camera while the free-fly camera is
 *                   active or while there is no player; the spawn point until colliders exist
 *                   around it and a player has appeared (or 60 s have passed)
 *
 * Quality changes (viewDistance, lodBias) re-derive the LOD rings and the far city's distance.
 */
import * as THREE from 'three';
import type { Context } from '../core/context';
import { LocalPlayerToken, type LocalPlayerApi } from '../core/contracts';
import { Phase, type System } from '../core/engine';
import type { EventBus } from '../core/events';
import { SettingsToken, type Settings } from '../core/settings';
import { CameraToken } from '../render/renderer';
import type { WorldData } from '../../shared/world/gen/world';
import type { FlyCam } from './flycam';
import { ringsFor, type Focus, type StreamingConfig } from './streaming/planner';
import { farCityDistance, type FarCity } from './streaming/farCity';
import { CELL_RANGE, type WorldStreamer } from './streaming/streamer';

/** Plaza de los Santos (Downtown) — where a new game starts. */
export const SPAWN = { x: 0, z: 0 };
export const PHYSICS_RADIUS = 300;
/** The player is held until there are colliders this far around them (player.ts). */
const PLAYER_GROUND_RADIUS = 24;
/** The renderer's default near plane (m). */
const BASE_NEAR = 0.2;

export function streamingConfig(viewDistance: number, lodBias: number): StreamingConfig {
  return { lodDistances: ringsFor(viewDistance, lodBias), physicsRadius: PHYSICS_RADIUS, hysteresis: 48, ...CELL_RANGE };
}

export class WorldSystem implements System {
  readonly name = 'world-streaming';
  readonly phase = Phase.World;
  readonly #world: WorldData;
  readonly #streamer: WorldStreamer;
  readonly #flycam: FlyCam;
  readonly #farCity: FarCity | null;
  #camera!: THREE.PerspectiveCamera;
  #settings!: Settings;
  #ctx!: Context;
  #player: LocalPlayerApi | null = null;
  #builder: { pace: 'boot' | 'play' } | null = null;
  #spawnFocus = true;
  #since = 0;
  #viewKey = '';
  #nearAdjusted = false;
  readonly #foci: Focus[] = [];
  readonly #fCam: Focus = { x: 0, z: 0, height: 0, visual: true, physics: false, dirX: 0, dirZ: -1 };
  readonly #fPlayer: Focus = { x: 0, z: 0, height: 0, visual: false, physics: true };
  readonly #fSpawn: Focus = { x: SPAWN.x, z: SPAWN.z, height: 0, visual: false, physics: true };
  readonly #dir = new THREE.Vector3();

  constructor(world: WorldData, streamer: WorldStreamer, flycam: FlyCam, farCity: FarCity | null = null) {
    this.#world = world;
    this.#streamer = streamer;
    this.#flycam = flycam;
    this.#farCity = farCity;
  }

  init(ctx: Context): void {
    this.#ctx = ctx;
    this.#camera = ctx.get(CameraToken);
    this.#settings = ctx.get(SettingsToken);
  }

  bindEvents(events: EventBus): void {
    events.on('settings:changed', () => this.#syncConfig());
  }

  #syncConfig(): void {
    const q = this.#settings.quality;
    const key = `${q.viewDistance}:${q.lodBias}`;
    if (key === this.#viewKey) return;
    this.#viewKey = key;
    this.#streamer.setConfig(streamingConfig(q.viewDistance, q.lodBias));
    if (this.#farCity) this.#farCity.distance = farCityDistance(q.viewDistance);
  }

  /**
   * High above the ground (aerial / map views) a 0.2 m near plane leaves almost no depth
   * precision for the terrain and water kilometres away; push it out while the camera is high
   * and put it back once the camera returns near the ground (only if this system changed it).
   */
  #adaptNearPlane(): void {
    const c = this.#camera;
    const h = c.position.y - Math.max(0, this.#world.groundHeight(c.position.x, c.position.z));
    const want = Math.min(400, Math.max(BASE_NEAR, h * 0.02));
    if (want > BASE_NEAR * 1.5 || this.#nearAdjusted) {
      const next = want > BASE_NEAR * 1.5 ? want : BASE_NEAR;
      if (Math.abs(c.near - next) > next * 0.1) {
        c.near = next;
        c.updateProjectionMatrix();
      }
      this.#nearAdjusted = next !== BASE_NEAR;
    }
  }

  /** The foci for this frame (reused objects). */
  foci(): Focus[] {
    const c = this.#camera.position;
    const f = this.#fCam;
    f.x = c.x;
    f.z = c.z;
    f.height = Math.max(0, c.y - Math.max(0, this.#world.groundHeight(c.x, c.z)));
    this.#camera.getWorldDirection(this.#dir);
    const l = Math.hypot(this.#dir.x, this.#dir.z);
    f.dirX = l > 1e-3 ? this.#dir.x / l : 0;
    f.dirZ = l > 1e-3 ? this.#dir.z / l : 0;
    if (!this.#player) this.#player = this.#ctx.tryGet(LocalPlayerToken) ?? null;
    const out = this.#foci;
    out.length = 0;
    out.push(f);
    f.physics = !this.#player || this.#flycam.active;
    if (this.#player) {
      const p = this.#player.snapshot().position;
      this.#fPlayer.x = p.x;
      this.#fPlayer.z = p.z;
      out.push(this.#fPlayer);
    }
    if (this.#spawnFocus) out.push(this.#fSpawn);
    return out;
  }

  /**
   * Cells built on the page's own thread (phones): set its pace each frame. Job after job while
   * the player waits for the ground under them (player.ts holds them until it is there), else
   * at a pace that keeps the frame rate.
   */
  setLocalBuilder(builder: { pace: 'boot' | 'play' } | null): void {
    this.#builder = builder;
  }

  update(dt: number): void {
    this.#syncConfig();
    this.#adaptNearPlane();
    this.#since += dt;
    if (this.#spawnFocus && ((this.#player && this.#streamer.isReady(SPAWN.x, SPAWN.z, 80)) || this.#since > 60)) this.#spawnFocus = false;
    this.#streamer.update(this.foci());
    if (this.#builder) {
      const p = this.#fPlayer;
      this.#builder.pace = this.#player && !this.#flycam.active && !this.#streamer.isReady(p.x, p.z, PLAYER_GROUND_RADIUS) ? 'boot' : 'play';
    }
    // After the streamer, so cell jobs take the free worker slots first.
    this.#farCity?.update(this.#camera.position.x, this.#camera.position.z);
  }
}
