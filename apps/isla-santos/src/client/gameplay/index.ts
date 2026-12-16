import type { BootOptions } from '../boot';
import { token } from '../core/context';
import { LocalPlayerToken, RemoteAvatarFactoryToken, WorldQueryToken } from '../core/contracts';
import { PhysicsToken } from '../physics/physics';
import { SceneToken } from '../render/renderer';
import { CharacterLibrary } from './character/library';
import { FollowCameraToken, ThirdPersonCamera } from './player/camera';
import { playerOptions, PlayerSystem } from './player/player';
import { RemoteAvatarSystem } from './player/remote';
import { TestRange } from './testRange';

/** Shared character templates (player, remote players, NPCs). */
export const CharacterLibraryToken = token<CharacterLibrary>('character-library');

/**
 * GAMEPLAY entry point. Registers the player (controller, Meshy body, follow camera), remote
 * player avatars, and, while no world system is registered, the test range.
 * Vehicles, traffic, pedestrians, police, combat, missions and interiors register here too.
 */
export async function registerGameplay(boot: BootOptions): Promise<void> {
  const { engine } = boot;
  const ctx = engine.ctx;

  const opts = playerOptions(boot);
  if (!ctx.has(WorldQueryToken)) {
    // No world yet: play on the test range around the origin.
    const range = engine.add(new TestRange(ctx.get(PhysicsToken), ctx.get(SceneToken)));
    ctx.provide(WorldQueryToken, range);
    if (!boot.params.has('spawn')) opts.spawn = { x: 0, z: 0, yHint: 2, heading: 0 };
  }

  const library = ctx.provide(CharacterLibraryToken, new CharacterLibrary());
  // Start loading the player's model while the rest of the game boots.
  boot.progress(0.08, 'Loading characters');
  await library.load(opts.modelId).catch((e: unknown) => console.error('[gameplay] player model failed to load', e));

  const camera = engine.add(new ThirdPersonCamera());
  ctx.provide(FollowCameraToken, camera);
  const player = engine.add(new PlayerSystem(library, camera, opts));
  ctx.provide(LocalPlayerToken, player);
  ctx.provide(RemoteAvatarFactoryToken, engine.add(new RemoteAvatarSystem(library)));
}
