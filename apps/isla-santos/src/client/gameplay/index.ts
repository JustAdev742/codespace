import type { BootOptions } from '../boot';
import { token } from '../core/context';
import { LocalPlayerToken, RemoteAvatarFactoryToken, WorldDataToken, WorldQueryToken } from '../core/contracts';
import { PhysicsToken } from '../physics/physics';
import { SceneToken } from '../render/renderer';
import { CharacterLibrary } from './character/library';
import { FiringRange } from './combat/range';
import { CombatSystem } from './combat/system';
import { CombatTargetsToken } from './combat/targets';
import { WeaponModels } from './combat/weaponModels';
import { GpsSystem } from './gps/system';
import { JOBS } from './missions/jobs';
import { MissionSystem } from './missions/system';
import { FollowCameraToken, ThirdPersonCamera } from './player/camera';
import { playerOptions, PlayerSystem } from './player/player';
import { RemoteAvatarSystem } from './player/remote';
import { TestRange } from './testRange';
import { TrafficSystem } from './traffic/system';
import { RANGE_FIXTURES } from './testRangeLayout';
import { showroomModels, VehicleCapture, VehiclesToken, VehicleSystem } from './vehicles/system';
import { nearestRespawn } from '../../shared/services/catalogSpawns';
import { vehicleDef } from '../../shared/content/vehicles';

/** Shared character templates (player, remote players, NPCs). */
export const CharacterLibraryToken = token<CharacterLibrary>('character-library');
/** On-foot combat: the player's loadout, the shot resolver NPC shooters share, the targets. */
export const CombatToken = token<CombatSystem>('combat');
/** Ambient traffic and parked cars (absent on the test range, with `traffic=off`, and online by default). */
export const TrafficToken = token<TrafficSystem>('traffic');

/**
 * `?traffic=off` switches ambient traffic and parked cars off, `?traffic=<number>` scales how
 * many cars are on the road. Online, traffic is off unless a number is given: each client would
 * run a population of its own that the other players could not see (docs/LIVING_WORLD.md).
 */
function trafficMultiplier(boot: BootOptions): number | null {
  const raw = boot.params.get('traffic');
  if (raw === 'off' || raw === '0' || raw === 'false') return null;
  const n = raw === null || raw === '' || raw === 'on' ? NaN : Number(raw);
  if (Number.isFinite(n) && n > 0) return Math.min(4, n);
  return boot.mode === 'online' ? null : 1;
}

/**
 * GAMEPLAY entry point. Registers vehicles, the player (controller, Meshy body, follow camera),
 * on-foot combat, remote player avatars, and, while no world system is registered, the test
 * range with a car park and a firing range. `?vehicle=<id>` puts a car beside the player's
 * spawn; `?weapons=all` (or a comma-separated list of weapon ids) arms the player on the island.
 * On the island, ambient traffic and parked cars (`?traffic=off` or a multiplier), the GPS line
 * to the waypoint, and in single-player the jobs (missions/). Pedestrians, police and interiors
 * register here too.
 */
export async function registerGameplay(boot: BootOptions): Promise<void> {
  const { engine } = boot;
  const ctx = engine.ctx;

  const opts = playerOptions(boot);
  const onRange = !ctx.has(WorldQueryToken);
  if (onRange) {
    // No world yet: play on the test range around the origin.
    const range = engine.add(new TestRange(ctx.get(PhysicsToken), ctx.get(SceneToken)));
    ctx.provide(WorldQueryToken, range);
    if (!boot.params.has('spawn')) opts.spawn = { x: 0, z: 0, yHint: 2, heading: 0 };
  }

  // Vehicles before the player: the player's frame reads the car as this frame draws it.
  const vehicles = ctx.provide(VehiclesToken, engine.add(new VehicleSystem()));
  engine.add(new VehicleCapture(vehicles));
  if (onRange) {
    const P = RANGE_FIXTURES.carPark;
    const models = showroomModels();
    models.forEach((id, i) => {
      const x = (i - (models.length - 1) / 2) * P.spacing;
      void vehicles.spawn(id, { x, z: P.z, heading: P.heading, y: 0 });
    });
  }
  // `?vehicle=a,b,c`: cars parked in a line beside the spawn, on the player's right, facing the
  // same way; the first is level with the player and the rest are parked ahead of it.
  const cars = (boot.params.get('vehicle') ?? '').split(',').filter((id) => !!vehicleDef(id));
  cars.forEach((id, i) => {
    const s = opts.spawn, side = 3.2, ahead = i * 11;
    // For a heading clockwise from north (−z): right is (cos h, sin h), forward (sin h, −cos h).
    const x = s.x + Math.cos(s.heading) * side + Math.sin(s.heading) * ahead;
    const z = s.z + Math.sin(s.heading) * side - Math.cos(s.heading) * ahead;
    void vehicles.spawn(id, { x, z, heading: s.heading });
  });

  // Traffic after the vehicles (it turns its cars into Vehicles when something disturbs them).
  const traffic = onRange || !ctx.has(WorldDataToken) ? null : trafficMultiplier(boot);
  const trafficSystem = traffic !== null ? ctx.provide(TrafficToken, engine.add(new TrafficSystem({ multiplier: traffic }))) : null;
  // The GPS line to the waypoint, along the roads (traffic's lane graph when it runs).
  if (!onRange && ctx.has(WorldDataToken)) engine.add(new GpsSystem(() => trafficSystem?.graph ?? null));

  const library = ctx.provide(CharacterLibraryToken, new CharacterLibrary());
  // Start loading the player's model while the rest of the game boots.
  boot.progress(0.08, 'Loading characters');
  await library.load(opts.modelId).catch((e: unknown) => console.error('[gameplay] player model failed to load', e));

  const camera = engine.add(new ThirdPersonCamera());
  ctx.provide(FollowCameraToken, camera);
  const player = engine.add(new PlayerSystem(library, camera, opts));
  ctx.provide(LocalPlayerToken, player);
  ctx.provide(RemoteAvatarFactoryToken, engine.add(new RemoteAvatarSystem(library)));

  // Combat. On the range the player has every weapon and comes back at the range's spawn; on
  // the island they start unarmed and wake up at the nearest hospital or clinic.
  const weaponModels = new WeaponModels();
  player.weapons = weaponModels;
  const asked = boot.params.get('weapons');
  const combat = engine.add(
    new CombatSystem(player, camera, weaponModels, {
      arsenal: onRange || asked === 'all' ? 'all' : asked ? asked.split(',').map((id) => (id.startsWith('weapon:') ? id : `weapon:${id}`)) : undefined,
      respawn: onRange
        ? () => ({ x: 0, z: 0, heading: 0, name: 'the firing line' })
        : (x, z) => {
            const r = nearestRespawn(x, z);
            return { x: r.position[0], z: r.position[1], heading: r.heading, name: r.name };
          },
    }),
  );
  ctx.provide(CombatToken, combat);
  ctx.provide(CombatTargetsToken, combat.targets);
  if (onRange) engine.add(new FiringRange(combat, library, weaponModels));

  // Jobs on the island, in single-player (online, the server runs the missions: not yet here).
  if (!onRange && boot.mode !== 'online') engine.add(new MissionSystem(JOBS));
}
