import type { BootOptions } from '../boot';
import { WorldDataToken, WorldQueryToken } from '../core/contracts';
import { SettingsToken } from '../core/settings';
import { PhysicsToken } from '../physics/physics';
import { registerAtmosphere } from '../render/atmosphere';
import { CameraToken, SceneToken } from '../render/renderer';
import { islaSantosGeo, islaSantosSpec } from '../../shared/world/mapData';
import { generateWorld } from '../../shared/world/gen/world';
import { CityLights } from './cityLights';
import { registerWorldDebug } from './debugTools';
import { FlyCam } from './flycam';
import { createFarFacadeMaterial } from './materials/facadeFar';
import { createFacadeMaterial } from './materials/facadeMaterial';
import { loadFacadeTextures } from './materials/facadeTextures';
import { createGroundMaterials } from './materials/groundMaterials';
import { createInteriorAtlas } from './materials/interiorAtlas';
import { loadGroundTextures } from './materials/groundTextures';
import { createSignAtlas } from './materials/signAtlas';
import { WorldQuery } from './query';
import { FarCity, farCityDistance } from './streaming/farCity';
import { createFarMask, createOverlay, WorldStreamer } from './streaming/streamer';
import type { LocalCellPool } from './streaming/localPool';
import { worldWorkers, type CellPool } from './streaming/pool';
import { CellWorkerPool } from './streaming/workerPool';
import { WaterSystem } from './water';
import { SPAWN, streamingConfig, WorldSystem } from './worldSystem';

/**
 * WORLD team entry point (owner: World & Gameplay agent).
 *
 * Start-up, in order (all measured; see `__ISLA__.worldInfo().startup`):
 *   1. the cell worker pool starts — each worker generates the world itself, in parallel (a
 *      phone has no world worker: it builds cells on its own thread from the page's island,
 *      streaming/localPool.ts, so it holds one copy of the island instead of two)
 *   2. the ground and facade textures download and decode (in parallel)
 *   3. the main thread generates the same world (synchronous queries need it: WorldQuery)
 *   4. materials, streamer, the atmosphere (render/atmosphere: sky, clock, light, fog), city
 *      lights, water, fly camera and WorldQuery are registered
 *   5. the far terrain and overlay are built by workers, then the cells around the spawn
 *      (Plaza de los Santos, Downtown) are streamed in — colliders first — before boot ends;
 *      the far city (every district's buildings beyond the streamed cells) fills in after that,
 *      nearest chunk first
 */
/** Radius (m) of the built-up area around the Plaza whose lights glow in the night sky. */
const CITY_GLOW_RADIUS = 2200;

export async function registerWorld(boot: BootOptions): Promise<void> {
  const { engine, params, progress } = boot;
  const ctx = engine.ctx;
  const settings = ctx.get(SettingsToken);
  const q = settings.quality;
  const startup: Record<string, number> = {};
  const t0 = performance.now();
  const seed = Number(params.get('seed') ?? 1) || 1;
  // Each worker generates its own copy of the island; a phone has none and builds cells on the
  // page's thread (settings.ts). `?workers=n` overrides, 0 included.
  const workers = worldWorkers(q.worldWorkers, params.get('workers'), navigator.hardwareConcurrency || 4);
  const workerPool = workers > 0 ? new CellWorkerPool(workers, seed) : null;
  // Texture layers decode one after another (ground first), so a phone never holds dozens of
  // decoded images at once.
  const textures = loadGroundTextures(import.meta.env.BASE_URL, q.anisotropy, q.groundTextureSize);
  const facadeTextures = textures.then(() => loadFacadeTextures(import.meta.env.BASE_URL, q.anisotropy, q.facadeTextureSize));

  progress(0.05, 'Generating Isla Santos: terrain, roads and city');
  await nextFrame();
  let t = performance.now();
  const world = generateWorld(islaSantosSpec(), islaSantosGeo(), seed);
  startup.generateMain = performance.now() - t;
  let local: LocalCellPool | null = null;
  if (!workerPool) local = new (await import('./streaming/localPool')).LocalCellPool(world);
  const pool: CellPool = workerPool ?? local!;
  startup.worldWorkers = workers;

  progress(0.06, 'Starting world streaming');
  t = performance.now();
  const [tex, facadeTex] = await Promise.all([textures, facadeTextures, pool.ready]);
  startup.waitWorkersAndTextures = performance.now() - t;
  startup.texturesLoad = tex.loadMs;
  startup.facadeTexturesLoad = facadeTex.loadMs;

  const scene = ctx.get(SceneToken);
  const camera = ctx.get(CameraToken);
  const physics = ctx.tryGet(PhysicsToken) ?? null;
  const mask = createFarMask();
  const overlay = createOverlay(q.anisotropy);
  const signs = createSignAtlas(q.signCell, q.anisotropy);
  // What shows behind shop and lobby glass; half size on the low profile and on phones.
  t = performance.now();
  const interior = createInteriorAtlas(q.interiorAtlasScale, q.anisotropy);
  startup.interiorAtlas = performance.now() - t;
  const facade = createFacadeMaterial(facadeTex, signs.texture, interior);
  const materials = createGroundMaterials(tex, mask, overlay, facade);
  const streamer = new WorldStreamer(world, pool, materials, mask, overlay, streamingConfig(q.viewDistance, q.lodBias), physics, engine.profiler);
  scene.add(streamer.root);
  // Every district's buildings beyond the streamed cells, out to five view distances.
  const farFacade = createFarFacadeMaterial(() => createFacadeMaterial(facadeTex, signs.texture, interior), facade, mask);
  const farCity = new FarCity(pool, farFacade, facade, mask, farCityDistance(q.viewDistance), engine.profiler);
  // A safe start after a crash (main.ts) keeps the skyline nearer: fewer chunks to build and hold.
  if (boot.start.safe) farCity.scale = 0.5;
  scene.add(farCity.root);

  // Sky, time of day, light, fog and reflections. The atmosphere knows nothing about the island:
  // it gets the ground under the camera (for the shadowed square) and the city whose lights
  // glow in the night sky.
  const atmosphere = registerAtmosphere(boot, {
    groundHeight: (x, z) => world.groundHeight(x, z),
    cityGlow: { x: SPAWN.x, z: SPAWN.z, radius: CITY_GLOW_RADIUS },
    seed: 20231 + seed,
  });
  const cityLights = new CityLights(facade, atmosphere);
  engine.add(cityLights);
  const flycam = new FlyCam();
  flycam.bindEvents(engine.events);
  engine.add(flycam);
  const system = new WorldSystem(world, streamer, flycam, farCity);
  system.setLocalBuilder(local);
  system.bindEvents(engine.events);
  engine.add(system);
  engine.add(new WaterSystem(world, atmosphere));
  const query = new WorldQuery(world, streamer);
  ctx.provide(WorldQueryToken, query);
  ctx.provide(WorldDataToken, world);
  registerWorldDebug({ world, streamer, farCity, flycam, query, camera, scene, physics, textures: tex, facade, cityLights, startup, workerGenerateMs: pool.generateMs });

  progress(0.07, 'Building the island');
  t = performance.now();
  await streamer.loadFar(scene);
  startup.farTerrain = performance.now() - t;

  // Stream the spawn area (colliders and the finest LODs first) before the first frame.
  progress(0.08, 'Streaming Downtown');
  t = performance.now();
  const focus = { x: SPAWN.x, z: SPAWN.z, height: 30, visual: true, physics: true, dirX: 0, dirZ: -1 };
  const deadline = performance.now() + 30000;
  while (performance.now() < deadline) {
    streamer.update([focus], 40);
    if (streamer.stats.pending === 0 && streamer.stats.inFlight === 0) break;
    await sleep(8);
  }
  startup.spawnStream = performance.now() - t;
  startup.total = performance.now() - t0;
  // From here the game is playing: cells built on the page's thread rest between jobs, unless
  // the player is waiting for the ground under them (WorldSystem sets the pace each frame).
  if (local) local.pace = 'play';
  engine.profiler.setCounter('world.startupMs', +startup.total.toFixed(0));
  console.info('[world] ready', Object.fromEntries(Object.entries(startup).map(([k, v]) => [k, Math.round(v)])));
}

function nextFrame(): Promise<void> {
  return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
