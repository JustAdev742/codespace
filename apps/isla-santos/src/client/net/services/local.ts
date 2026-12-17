import type { CharacterAppearance } from '../../core/contracts';
import { AppearanceSchema, CharacterName, ErrorCode } from '../../../shared/net/protocol';
import {
  ServiceError,
  type BusinessService, type BusinessStatus, type CharacterSummary, type EconomyService, type GarageService, type InventoryService,
  type ItemUseResult, type LedgerLine, type MissionPayoutRequest, type PaySource, type PayoutResult, type ProfileService,
  type ProgressionService, type ProgressionView, type PropertyService, type PurchaseRequest, type PurchaseResult, type SaveService,
  type SaveSlotInfo, type Unsubscribe, type VehicleChange,
} from '../../../shared/services/api';
import type { BusinessUpgradeId } from '../../../shared/services/catalog';
import type { VehicleMods } from '../../../shared/services/catalogMods';
import type { BalancesDto, InventoryDto, PropertyDto, VehicleDto } from '../../../shared/services/dto';
import { LocalEconomy } from '../../../shared/services/localEconomy';
import { levelForXp } from '../../../shared/services/rules';
import { newSave, type SaveGame } from '../../../shared/services/save';
import { AUTOSAVE_SLOT, MANUAL_SLOTS, SaveStore } from '../save/store';
import {
  Emitter, businessStatus, garageCapacity, progressionView, propertyOffers, repairQuote, spawnChoices, unlocksAt,
} from './common';
import type { GameServices } from './tokens';

/**
 * Single-player service implementations (online team): the shared rules engine
 * (LocalEconomy) over a SaveGame kept in IndexedDB save slots.
 *
 * - Every change goes through #commit: the rules validate first and mutate only when nothing
 *   can fail any more, then listeners are told and a save to the autosave slot follows within
 *   AUTOSAVE_DEBOUNCE_MS, so a purchase survives a reload.
 * - The autosave timer (LocalSaveSystem in ../index.ts) also writes every autosaveIntervalS
 *   seconds and when the tab is hidden.
 * - Single-player "characters" are save slots: ProfileService ids are slot ids.
 */

const AUTOSAVE_DEBOUNCE_MS = 1_500;
export const DEFAULT_SP_NAME = 'Player';

/** Hooks into the running game that the save layer needs (position, vitals). */
export interface LocalWorldHooks {
  /** Current position/heading and vitals to store, or null when there is no player yet. */
  capture(): {
    position: { x: number; y: number; z: number; heading: number } | null;
    health: number;
    armor: number;
    clock?: { hours: number; day: number };
  } | null;
}

export class LocalServices implements GameServices {
  readonly economy: EconomyService;
  readonly inventory: InventoryService;
  readonly garage: GarageService;
  readonly property: PropertyService;
  readonly business: BusinessService;
  readonly progression: ProgressionService;
  readonly profile: ProfileService;
  readonly save: SaveService;

  /** Fires after every committed change (any domain). */
  readonly changed = new Emitter<void>();
  /** Fires after a different save was loaded (new game, load, character switch). */
  readonly loaded = new Emitter<SaveGame>();
  hooks: LocalWorldHooks | null = null;

  #slot: string;
  #game: SaveGame;
  #econ: LocalEconomy;
  #lastSavedAt: number | null = null;
  #saveTimer: ReturnType<typeof setTimeout> | null = null;
  #saving: Promise<SaveSlotInfo> | null = null;

  private constructor(
    readonly store: SaveStore,
    slot: string,
    game: SaveGame,
    readonly now: () => number,
  ) {
    this.#slot = slot;
    this.#game = game;
    this.#econ = new LocalEconomy(game, now);
    this.economy = this.#economy();
    this.inventory = this.#inventory();
    this.garage = this.#garage();
    this.property = this.#property();
    this.business = this.#business();
    this.progression = this.#progression();
    this.profile = this.#profile();
    this.save = this.#saveService();
  }

  /** Continue the last played slot, or start a new game in slot 1. */
  static async open(store: SaveStore, now: () => number = Date.now): Promise<LocalServices> {
    let slot = await store.continueSlot().catch(() => null);
    let game: SaveGame | null = null;
    if (slot) {
      try {
        game = (await store.read(slot))?.save ?? null;
      } catch (e) {
        console.warn(`[save] cannot load ${slot}; starting a new game`, e);
      }
    }
    if (!game) {
      slot = MANUAL_SLOTS[0];
      game = newSave({ name: DEFAULT_SP_NAME, nowMs: now() });
    }
    return new LocalServices(store, slot!, game, now);
  }

  get game(): SaveGame {
    return this.#game;
  }

  get slot(): string {
    return this.#slot;
  }

  /** Count play time (called by the autosave system while the game is not paused). */
  addPlayTime(dtS: number): void {
    this.#game.playTimeS += dtS;
  }

  /** Write the game now (to `slot`, default the autosave slot). */
  async writeNow(slot = AUTOSAVE_SLOT): Promise<SaveSlotInfo> {
    if (this.#saveTimer) clearTimeout(this.#saveTimer);
    this.#saveTimer = null;
    // serialise writes: a second save waits for the first
    const prev = this.#saving;
    const run = (async () => {
      if (prev) await prev.catch(() => undefined);
      const g = this.#game;
      const cap = this.hooks?.capture();
      if (cap) {
        if (cap.position) g.world.position = cap.position;
        g.world.health = Math.max(0, Math.min(100, cap.health));
        g.world.armor = Math.max(0, Math.min(100, cap.armor));
        if (cap.clock) g.world.clock = { hours: Math.max(0, Math.min(24, cap.clock.hours)), day: Math.max(1, Math.floor(cap.clock.day)) };
      }
      this.#econ.businesses(); // persist production up to now
      g.savedAtMs = this.now();
      const info = await this.store.write(slot, g);
      this.#slot = slot;
      this.#lastSavedAt = g.savedAtMs;
      return info;
    })();
    this.#saving = run;
    try {
      return await run;
    } finally {
      if (this.#saving === run) this.#saving = null;
    }
  }

  // --- internals -------------------------------------------------------------------------------

  #commit<T>(fn: (econ: LocalEconomy) => T, persist = true): T {
    const r = fn(this.#econ);
    this.changed.emit();
    if (persist) this.#scheduleSave();
    return r;
  }

  #scheduleSave(): void {
    if (this.#saveTimer) return;
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = null;
      this.writeNow(AUTOSAVE_SLOT).catch((e: unknown) => console.warn('[save] autosave failed', e));
    }, AUTOSAVE_DEBOUNCE_MS);
  }

  #install(slot: string, game: SaveGame): void {
    this.#slot = slot;
    this.#game = game;
    this.#econ = new LocalEconomy(game, this.now);
    this.#lastSavedAt = game.savedAtMs;
    this.loaded.emit(game);
    this.changed.emit();
  }

  #summary(slot: string, g: SaveGame): CharacterSummary {
    return { id: slot, name: g.character.name, appearance: g.character.appearance, repLevel: levelForXp(g.character.repXp), lastPlayedAtMs: g.savedAtMs };
  }

  #on<T>(get: () => T, fn: (v: T) => void): Unsubscribe {
    return this.changed.on(() => fn(get()));
  }

  // --- services --------------------------------------------------------------------------------

  #economy(): EconomyService {
    const self = this;
    return {
      backend: 'local',
      balances: () => self.#game.balances,
      subscribe: (fn: (b: BalancesDto) => void) => self.#on(() => self.#game.balances, fn),
      refresh: async () => self.#game.balances,
      async history(limit = 50): Promise<LedgerLine[]> {
        return self.#game.ledger.slice(-limit).reverse();
      },
      deposit: async (amount: number) => self.#commit((e) => e.transfer('cash', amount)),
      withdraw: async (amount: number) => self.#commit((e) => e.transfer('bank', amount)),
      async purchase(req: PurchaseRequest): Promise<PurchaseResult> {
        return self.#commit((e) => {
          switch (req.kind) {
            case 'vehicle':
              return e.buyVehicle(req.id, req.pay);
            case 'property':
              return e.buyProperty(req.id, req.pay);
            case 'weapon':
              return e.buyWeapon(req.id, req.pay);
            case 'ammo':
              return e.buyAmmo(req.id, req.packs, req.pay);
            case 'item':
              return e.buyItem(req.id, req.quantity, req.pay);
          }
        });
      },
      async payout(req: MissionPayoutRequest): Promise<PayoutResult> {
        if (req.elapsedS === undefined) throw new ServiceError(ErrorCode.BadRequest, 'elapsedS is required in single-player');
        return self.#commit((e) => e.completeMission(req.missionId, req.elapsedS!));
      },
    };
  }

  #inventory(): InventoryService {
    const self = this;
    return {
      inventory: () => self.#game.inventory,
      subscribe: (fn: (inv: InventoryDto) => void) => self.#on(() => self.#game.inventory, fn),
      refresh: async () => self.#game.inventory,
      hasWeapon: (id: string) => self.#game.inventory.weapons.includes(id),
      ammo: (id: string) => self.#game.inventory.ammo[id] ?? 0,
      count: (id: string) => self.#game.inventory.items[id] ?? 0,
      async use(itemId: string, vitals?: { health: number; armor: number }): Promise<ItemUseResult> {
        const v = vitals ?? { health: self.#game.world.health, armor: self.#game.world.armor };
        return self.#commit((e) => e.useItem(itemId, v));
      },
    };
  }

  #garage(): GarageService {
    const self = this;
    const change = (r: { vehicle: VehicleDto; price: number; balances: BalancesDto }): VehicleChange => r;
    return {
      vehicles: () => self.#game.vehicles,
      subscribe: (fn: (v: VehicleDto[]) => void) => self.#on(() => self.#game.vehicles, fn),
      refresh: async () => self.#game.vehicles,
      capacity: () => garageCapacity(self.#game.vehicles, self.#game.properties),
      retrieve: async (id: string) => ({ vehicle: self.#commit((e) => e.retrieveVehicle(id), false), netId: null }),
      store: async (id?: string, condition?: number) => self.#commit((e) => e.storeVehicle(id, condition)),
      customise: async (id: string, mods: VehicleMods, pay?: PaySource) => change(self.#commit((e) => e.customiseVehicle(id, mods, pay))),
      repairQuote: (id: string) => repairQuote(self.#game.vehicles.find((v) => v.id === id)),
      repair: async (id: string, pay?: PaySource) => change(self.#commit((e) => e.repairVehicle(id, pay))),
      insure: async (id: string, pay?: PaySource) => change(self.#commit((e) => e.insureVehicle(id, pay))),
      claim: async (id: string, pay?: PaySource) => change(self.#commit((e) => e.claimInsurance(id, pay))),
    };
  }

  #property(): PropertyService {
    const self = this;
    return {
      owned: () => self.#game.properties,
      subscribe: (fn: (p: PropertyDto[]) => void) => self.#on(() => self.#game.properties, fn),
      refresh: async () => self.#game.properties,
      offers: () => propertyOffers(self.#game.properties, self.#econ.level, self.#game.balances),
      buy: async (propertyId: string, pay?: PaySource) => self.#commit((e) => e.buyProperty(propertyId, pay)),
      sell: async (ownedPropertyId: string) => self.#commit((e) => e.sellProperty(ownedPropertyId)),
      spawnPoints: () => spawnChoices(self.#game.properties),
      garageCapacity: () => self.#econ.garageCapacity(),
    };
  }

  #business(): BusinessService {
    const self = this;
    const list = (): BusinessStatus[] => {
      const now = self.now();
      const out: BusinessStatus[] = [];
      for (const b of self.#econ.businesses()) {
        const s = businessStatus(b, now);
        if (s) out.push(s);
      }
      return out;
    };
    return {
      list,
      subscribe: (fn: (b: BusinessStatus[]) => void) => self.#on(list, fn),
      refresh: async () => list(),
      status: (id: string) => list().find((b) => b.id === id) ?? null,
      buySupplies: async (id: string, units: number, pay?: PaySource) => self.#commit((e) => e.buySupplies(id, units, pay)),
      upgrade: async (id: string, upgradeId: BusinessUpgradeId, pay?: PaySource) => self.#commit((e) => e.buyUpgrade(id, upgradeId, pay)),
      sellStock: async (id: string) => self.#commit((e) => e.sellStock(id)),
    };
  }

  #progression(): ProgressionService {
    const self = this;
    let cachedXp = -1;
    let cached: ProgressionView = progressionView(0);
    const view = (): ProgressionView => {
      const xp = self.#game.character.repXp;
      if (xp !== cachedXp) {
        cachedXp = xp;
        cached = progressionView(xp);
      }
      return cached;
    };
    return {
      view,
      subscribe: (fn: (v: ProgressionView) => void) => self.#on(view, fn),
      refresh: async () => view(),
      unlocksAt: (level?: number) => unlocksAt(level ?? view().level + 1),
      stats: () => self.#game.stats,
      recordStat(key: string, delta = 1): void {
        if (!Number.isFinite(delta)) return;
        self.#game.stats[key] = (self.#game.stats[key] ?? 0) + delta;
      },
    };
  }

  #profile(): ProfileService {
    const self = this;
    return {
      active: () => self.#summary(self.#slot, self.#game),
      subscribe: (fn: (c: CharacterSummary | null) => void) => self.loaded.on(() => fn(self.#summary(self.#slot, self.#game))),
      async characters(): Promise<CharacterSummary[]> {
        const out: CharacterSummary[] = [];
        for (const info of await self.store.list()) {
          if (info.slot === self.#slot) out.push(self.#summary(self.#slot, self.#game));
          else {
            const r = await self.store.read(info.slot);
            if (r) out.push(self.#summary(info.slot, r.save));
          }
        }
        if (!out.some((c) => c.id === self.#slot)) out.unshift(self.#summary(self.#slot, self.#game));
        return out;
      },
      async create(name: string, appearance: CharacterAppearance): Promise<CharacterSummary> {
        const n = CharacterName.safeParse(name);
        if (!n.success) throw new ServiceError(ErrorCode.BadRequest, n.error.issues[0]?.message ?? 'invalid name');
        const a = AppearanceSchema.safeParse(appearance);
        if (!a.success) throw new ServiceError(ErrorCode.BadRequest, 'invalid appearance');
        const used = new Set((await self.store.list()).map((s) => s.slot));
        used.add(self.#slot);
        const slot = MANUAL_SLOTS.find((s) => !used.has(s));
        if (!slot) throw new ServiceError(ErrorCode.LimitReached, `all ${MANUAL_SLOTS.length} save slots are in use: delete one first`);
        const game = newSave({ name: n.data, appearance: a.data, nowMs: self.now() });
        await self.store.write(slot, game);
        self.#install(slot, game);
        return self.#summary(slot, game);
      },
      async select(id: string): Promise<CharacterSummary> {
        await self.save.load(id);
        return self.#summary(self.#slot, self.#game);
      },
      async setAppearance(appearance: CharacterAppearance): Promise<CharacterSummary> {
        const a = AppearanceSchema.safeParse(appearance);
        if (!a.success) throw new ServiceError(ErrorCode.BadRequest, 'invalid appearance');
        self.#commit(() => {
          self.#game.character.appearance = a.data;
        });
        const s = self.#summary(self.#slot, self.#game);
        self.loaded.emit(self.#game);
        return s;
      },
    };
  }

  #saveService(): SaveService {
    const self = this;
    return {
      backend: 'local',
      autosaveIntervalS: 120,
      current: () => self.#slot,
      slots: () => self.store.list(),
      save: (slot?: string) => self.writeNow(slot ?? self.#slot),
      async load(slot: string): Promise<void> {
        const r = await self.store.read(slot);
        if (!r) throw new ServiceError(ErrorCode.NotFound, `${slot} is empty`);
        self.#install(slot, r.save);
      },
      async remove(slot: string): Promise<void> {
        if (slot === self.#slot) throw new ServiceError(ErrorCode.InvalidState, 'that save is being played: load another one first');
        await self.store.remove(slot);
      },
      lastSavedAtMs: () => self.#lastSavedAt,
    };
  }
}
