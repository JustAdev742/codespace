import type { BootOptions } from '../boot';
import { GameClockToken, LocalPlayerToken, WalletToken, WorldQueryToken, type WalletApi } from '../core/contracts';
import type { Context } from '../core/context';
import { token } from '../core/context';
import { EngineToken, Phase, type Engine, type System } from '../core/engine';
import { OnlineClient } from './client';
import { resolveNetConfig } from './config';
import { registerNetDebug } from './debug';
import { registerServicesDebug } from './servicesDebug';
import { NetReplication } from './replication';
import { openKv } from './save/idb';
import { AUTOSAVE_SLOT, SaveStore } from './save/store';
import { LocalServices } from './services/local';
import { OnlineServices } from './services/online';
import {
  BusinessServiceToken, EconomyServiceToken, GameServicesToken, GarageServiceToken, InventoryServiceToken, ProfileServiceToken,
  ProgressionServiceToken, PropertyServiceToken, SaveServiceToken, type GameServices,
} from './services/tokens';
import { OnlineUiSystem, ServicesUiSystem } from './ui';

export * from './services/tokens';

/**
 * ONLINE team entry point (owner: Online & Infrastructure agent).
 *
 * Every mode: the game services (economy, inventory, garage, property, business,
 * progression, profile, save) as tokens, and WalletToken from the economy service (the HUD's
 * cash and bank).
 *   - story / free roam: single-player implementations over an IndexedDB save (slots,
 *     autosave, versioned format with migrations), plus LocalSaveSystem for play time,
 *     autosave and restoring the saved position in free roam;
 *   - online: RPC implementations against the authoritative server, the online client
 *     (sign-in, socket, sessions), replication (NetReplication) and the online UI.
 */

/** The online client, provided in online mode only. */
export const OnlineClientToken = token<OnlineClient>('online-client');
export const NetReplicationToken = token<NetReplication>('net-replication');

export async function registerServices(boot: BootOptions): Promise<void> {
  const { engine } = boot;
  const ctx = engine.ctx;
  let services: GameServices;
  if (boot.mode === 'online') {
    const client = new OnlineClient(resolveNetConfig(boot.params, location));
    const online = new OnlineServices(client);
    services = online;
    ctx.provide(OnlineClientToken, client);
    const rep = engine.add(new NetReplication(client));
    ctx.provide(NetReplicationToken, rep);
    engine.add(new OnlineUiSystem(client, rep, online, boot));
    registerNetDebug(client, rep, online);
    // a previous sign-in on this browser: reconnect straight away
    if (client.account.value) client.connect().catch((e: unknown) => console.info('[net] stored sign-in did not connect', e));
  } else {
    const local = await LocalServices.open(new SaveStore(await openKv()));
    services = local;
    // The address bar's time= (tests, screenshots) wins over the save's clock.
    engine.add(new LocalSaveSystem(local, boot.mode === 'freeroam', !boot.params.has('time')));
  }
  provideServices(ctx, services);
  registerServicesDebug(services);
  engine.add(new ServicesUiSystem(services, boot.mode === 'online'));
  const economy = services.economy;
  const wallet: WalletApi = { cash: () => economy.balances().cash, bank: () => economy.balances().bank };
  ctx.provide(WalletToken, wallet);
}

function provideServices(ctx: Context, s: GameServices): void {
  ctx.provide(GameServicesToken, s);
  ctx.provide(EconomyServiceToken, s.economy);
  ctx.provide(InventoryServiceToken, s.inventory);
  ctx.provide(GarageServiceToken, s.garage);
  ctx.provide(PropertyServiceToken, s.property);
  ctx.provide(BusinessServiceToken, s.business);
  ctx.provide(ProgressionServiceToken, s.progression);
  ctx.provide(ProfileServiceToken, s.profile);
  ctx.provide(SaveServiceToken, s.save);
}

/**
 * Single-player bookkeeping: play time (while not paused), the autosave timer, a save when
 * the tab is hidden, the clock as the save left it, and — in free roam — putting the player
 * back where the save left them once the world around that spot is ready.
 */
class LocalSaveSystem implements System {
  readonly name = 'local-save';
  readonly phase = Phase.UI + 10;
  #ctx!: Context;
  #engine!: Engine;
  #acc = 0;
  #restorePending: boolean;
  #restoreWaitS = 0;
  #clockPending: boolean;

  constructor(
    readonly services: LocalServices,
    restorePosition: boolean,
    private readonly restoreClock = true,
  ) {
    this.#restorePending = restorePosition && services.game.world.position !== null;
    this.#clockPending = restoreClock && services.game.world.clock !== undefined;
  }

  init(ctx: Context): void {
    this.#ctx = ctx;
    this.#engine = ctx.get(EngineToken);
    this.services.hooks = {
      capture: () => {
        const lp = ctx.tryGet(LocalPlayerToken);
        if (!lp) return null;
        const s = lp.snapshot();
        const clock = ctx.tryGet(GameClockToken);
        return {
          position: { x: s.position.x, y: s.position.y, z: s.position.z, heading: s.heading }, health: s.health, armor: s.armor,
          ...(clock ? { clock: { hours: clock.timeOfDay(), day: clock.day() } } : {}),
        };
      },
    };
    this.services.loaded.on((g) => {
      this.#restorePending = g.world.position !== null;
      this.#restoreWaitS = 0;
      this.#clockPending = this.restoreClock && g.world.clock !== undefined;
    });
    document.addEventListener('visibilitychange', this.#onHidden);
  }

  update(dt: number): void {
    if (!this.#engine.paused) this.services.addPlayTime(dt);
    if (this.#restorePending) this.#restore(dt);
    if (this.#clockPending) {
      this.#clockPending = false;
      const saved = this.services.game.world.clock;
      if (saved) this.#ctx.tryGet(GameClockToken)?.setClock?.(saved.hours, saved.day);
    }
    const interval = this.services.save.autosaveIntervalS;
    if (interval <= 0) return;
    this.#acc += dt;
    if (this.#acc >= interval) {
      this.#acc = 0;
      this.services.writeNow(AUTOSAVE_SLOT).catch((e: unknown) => console.warn('[save] autosave failed', e));
    }
  }

  dispose(): void {
    document.removeEventListener('visibilitychange', this.#onHidden);
  }

  #restore(dt: number): void {
    const lp = this.#ctx.tryGet(LocalPlayerToken);
    const pos = this.services.game.world.position;
    if (!lp || !pos) return;
    const world = this.#ctx.tryGet(WorldQueryToken);
    this.#restoreWaitS += dt;
    // wait (at most 15 s) for colliders under the saved spot, so the player cannot fall through
    if (world?.isReady && !world.isReady(pos.x, pos.z, 30) && this.#restoreWaitS < 15) return;
    this.#restorePending = false;
    lp.teleport({ x: pos.x, y: pos.y, z: pos.z }, pos.heading);
    lp.setHealth(this.services.game.world.health, this.services.game.world.armor);
  }

  readonly #onHidden = (): void => {
    if (document.visibilityState === 'hidden') this.services.writeNow(AUTOSAVE_SLOT).catch(() => undefined);
  };
}
