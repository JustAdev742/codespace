import type { CharacterAppearance } from '../../core/contracts';
import { ErrorCode, type CharacterInfo } from '../../../shared/net/protocol';
import type { CharacterState, MoneyResult } from '../../../shared/net/rpc';
import {
  ServiceError,
  type BusinessService, type BusinessStatus, type CharacterSummary, type EconomyService, type GarageService, type InventoryService,
  type ItemUseResult, type LedgerLine, type MissionPayoutRequest, type PaySource, type PayoutResult, type ProfileService,
  type ProgressionService, type ProgressionView, type PropertyService, type PurchaseRequest, type PurchaseResult, type SaveService,
  type SaveSlotInfo, type Unsubscribe, type VehicleChange,
} from '../../../shared/services/api';
import type { BusinessUpgradeId } from '../../../shared/services/catalog';
import type { VehicleMods } from '../../../shared/services/catalogMods';
import type { BalancesDto, BusinessDto, InventoryDto, PropertyDto, VehicleDto } from '../../../shared/services/dto';
import { levelForXp } from '../../../shared/services/rules';
import type { OnlineClient } from '../client';
import {
  Emitter, businessStatus, garageCapacity, ledgerFromStatement, progressionView, propertyOffers, repairQuote, spawnChoices, unlocksAt,
} from './common';
import type { GameServices } from './tokens';

/**
 * Online service implementations (online team): every change is an RPC to the
 * authoritative server, which prices it from its own catalogue, checks level, limits, slots
 * and funds inside one database transaction, and answers with the new balances. This side
 * only caches what the server said (CharacterState from `character.state`, patched with each
 * result) so synchronous getters are cheap. Money/ownership RPCs carry an idempotency key
 * (src/client/net/connection.ts), so a purchase interrupted by a dropped connection is
 * re-sent after reconnecting and still charged at most once.
 *
 * Nothing here can grant money or items: an RPC the server refuses rejects with its error
 * code (insufficient_funds, forbidden, limit_reached...) and the cache is left unchanged.
 */

const EMPTY_INVENTORY: InventoryDto = { weapons: [], ammo: {}, items: {} };

export class OnlineServices implements GameServices {
  readonly economy: EconomyService;
  readonly inventory: InventoryService;
  readonly garage: GarageService;
  readonly property: PropertyService;
  readonly business: BusinessService;
  readonly progression: ProgressionService;
  readonly profile: ProfileService;
  readonly save: SaveService;

  readonly changed = new Emitter<void>();
  readonly profileChanged = new Emitter<CharacterSummary | null>();

  #balances: BalancesDto = { cash: 0, bank: 0 };
  #xp = 0;
  #state: CharacterState | null = null;
  #character: CharacterInfo | null = null;
  #syncedAt: number | null = null;
  #refreshing: Promise<CharacterState> | null = null;
  #progressXp = -1;
  #progress: ProgressionView = progressionView(0);

  constructor(
    readonly client: OnlineClient,
    readonly now: () => number = Date.now,
  ) {
    this.economy = this.#economy();
    this.inventory = this.#inventory();
    this.garage = this.#garage();
    this.property = this.#property();
    this.business = this.#business();
    this.progression = this.#progression();
    this.profile = this.#profile();
    this.save = this.#saveService();
    client.character.subscribe((c) => this.#onCharacter(c));
  }

  /** Last full state from the server, or null before the first `character.state`. */
  get state(): CharacterState | null {
    return this.#state;
  }

  /** Reload everything from the server (coalesces concurrent calls). */
  refreshState(): Promise<CharacterState> {
    if (this.#refreshing) return this.#refreshing;
    const run = (async () => {
      const s = (await this.client.rpc('character.state')) as CharacterState;
      this.#state = s;
      this.#balances = s.balances;
      this.#xp = s.character.repXp;
      this.#syncedAt = this.now();
      this.changed.emit();
      return s;
    })();
    this.#refreshing = run;
    run.then(
      () => (this.#refreshing = null),
      () => (this.#refreshing = null),
    );
    return run;
  }

  // --- internals -------------------------------------------------------------------------------

  #onCharacter(c: CharacterInfo | null): void {
    const switched = c?.id !== this.#character?.id;
    this.#character = c;
    if (!c) {
      this.#state = null;
      this.#balances = { cash: 0, bank: 0 };
      this.#xp = 0;
    } else {
      // Welcome carries the balances: the HUD is right before the full state arrives
      this.#balances = { cash: c.cash, bank: c.bank };
      this.#xp = c.repXp;
      if (switched) this.#state = null;
      this.refreshState().catch((e: unknown) => console.warn('[services] character.state failed', e));
    }
    this.changed.emit();
    if (switched) this.profileChanged.emit(this.#summary());
  }

  #summary(): CharacterSummary | null {
    const c = this.#character;
    return c ? { id: c.id, name: c.name, appearance: c.appearance, repLevel: levelForXp(this.#xp), lastPlayedAtMs: this.#syncedAt } : null;
  }

  async #money<T>(m: Parameters<OnlineClient['rpc']>[0], p: Record<string, unknown>): Promise<MoneyResult<T>> {
    const r = (await this.client.rpc(m, p as never)) as MoneyResult<T>;
    this.#balances = r.balances;
    this.#syncedAt = this.now();
    return r;
  }

  #patch(fn: (s: CharacterState) => void): void {
    if (this.#state) {
      fn(this.#state);
      this.#state.balances = this.#balances;
    }
    this.changed.emit();
  }

  #later(): void {
    this.refreshState().catch(() => undefined);
  }

  #upsertVehicle(v: VehicleDto): void {
    this.#patch((s) => {
      const i = s.vehicles.findIndex((o) => o.id === v.id);
      if (i >= 0) s.vehicles[i] = v;
      else s.vehicles.push(v);
    });
  }

  #upsertBusiness(b: BusinessDto): void {
    this.#patch((s) => {
      const i = s.businesses.findIndex((o) => o.id === b.id);
      if (i >= 0) s.businesses[i] = b;
      else s.businesses.push(b);
    });
  }

  #requireCharacter(): CharacterInfo {
    if (!this.#character) throw new ServiceError(ErrorCode.NoCharacter, 'sign in and choose a character first');
    return this.#character;
  }

  #on<T>(get: () => T, fn: (v: T) => void): Unsubscribe {
    return this.changed.on(() => fn(get()));
  }

  #businesses(): BusinessStatus[] {
    const now = this.now();
    const out: BusinessStatus[] = [];
    for (const b of this.#state?.businesses ?? []) {
      const s = businessStatus(b, now);
      if (s) out.push(s);
    }
    return out;
  }

  // --- services --------------------------------------------------------------------------------

  #economy(): EconomyService {
    const self = this;
    return {
      backend: 'online',
      balances: () => self.#balances,
      subscribe: (fn: (b: BalancesDto) => void) => self.#on(() => self.#balances, fn),
      refresh: async () => (await self.refreshState()).balances,
      async history(limit = 50): Promise<LedgerLine[]> {
        const c = self.#requireCharacter();
        return ledgerFromStatement(await self.client.http.statement(c.id, limit));
      },
      async deposit(amount: number): Promise<BalancesDto> {
        const r = await self.#money('wallet.deposit', { amount });
        self.#patch(() => undefined);
        return r.balances;
      },
      async withdraw(amount: number): Promise<BalancesDto> {
        const r = await self.#money('wallet.withdraw', { amount });
        self.#patch(() => undefined);
        return r.balances;
      },
      async purchase(req: PurchaseRequest): Promise<PurchaseResult> {
        const pay = req.pay ?? 'auto';
        switch (req.kind) {
          case 'vehicle': {
            const r = await self.#money<{ vehicle: VehicleDto; price: number }>('shop.buyVehicle', { vehicleId: req.id, pay });
            self.#upsertVehicle(r.result.vehicle);
            return { kind: 'vehicle', id: req.id, price: r.result.price, balances: r.balances, replayed: r.replayed, vehicle: r.result.vehicle };
          }
          case 'property': {
            const r = await self.#money<{ property: PropertyDto; business: BusinessDto | null; price: number }>('shop.buyProperty', { propertyId: req.id, pay });
            self.#patch((s) => {
              if (!s.properties.some((p) => p.id === r.result.property.id)) s.properties.push(r.result.property);
            });
            if (r.result.business) self.#upsertBusiness(r.result.business);
            return { kind: 'property', id: req.id, price: r.result.price, balances: r.balances, replayed: r.replayed, property: r.result.property, business: r.result.business };
          }
          case 'weapon': {
            const r = await self.#money<{ weaponId: string; price: number; ammo: number | null }>('shop.buyWeapon', { weaponId: req.id, pay });
            self.#patch((s) => {
              if (!s.inventory.weapons.includes(req.id)) s.inventory.weapons.push(req.id);
            });
            self.#later();
            return { kind: 'weapon', id: req.id, price: r.result.price, balances: r.balances, replayed: r.replayed, quantity: r.result.ammo ?? undefined };
          }
          case 'ammo': {
            const r = await self.#money<{ ammoId: string; quantity: number; price: number }>('shop.buyAmmo', { ammoId: req.id, packs: req.packs, pay });
            self.#patch((s) => {
              s.inventory.ammo[req.id] = r.result.quantity;
            });
            return { kind: 'ammo', id: req.id, price: r.result.price, balances: r.balances, replayed: r.replayed, quantity: r.result.quantity };
          }
          case 'item': {
            const r = await self.#money<{ itemId: string; quantity: number; price: number }>('shop.buyItem', { itemId: req.id, quantity: req.quantity, pay });
            self.#patch((s) => {
              s.inventory.items[req.id] = r.result.quantity;
            });
            return { kind: 'item', id: req.id, price: r.result.price, balances: r.balances, replayed: r.replayed, quantity: r.result.quantity };
          }
        }
      },
      async payout(req: MissionPayoutRequest): Promise<PayoutResult> {
        if (!req.attemptId) throw new ServiceError(ErrorCode.BadRequest, 'online payouts need the attemptId from mission.start');
        const r = (await self.client.rpc('mission.complete', { attemptId: req.attemptId })) as Omit<PayoutResult, 'balances'> & { attemptId: string; elapsedS: number };
        const s = await self.refreshState();
        return { missionId: r.missionId, cash: r.cash, bonus: r.bonus, xp: r.xp, repLevel: r.repLevel, levelsGained: r.levelsGained, balances: s.balances };
      },
    };
  }

  #inventory(): InventoryService {
    const self = this;
    const inv = (): InventoryDto => self.#state?.inventory ?? EMPTY_INVENTORY;
    return {
      inventory: inv,
      subscribe: (fn: (i: InventoryDto) => void) => self.#on(inv, fn),
      refresh: async () => (await self.refreshState()).inventory,
      hasWeapon: (id: string) => inv().weapons.includes(id),
      ammo: (id: string) => inv().ammo[id] ?? 0,
      count: (id: string) => inv().items[id] ?? 0,
      async use(itemId: string): Promise<ItemUseResult> {
        const r = (await self.client.rpc('item.use', { itemId })) as ItemUseResult;
        self.#patch((s) => {
          if (r.left > 0) s.inventory.items[itemId] = r.left;
          else delete s.inventory.items[itemId];
          s.health = r.health;
          s.armor = r.armor;
        });
        return r;
      },
    };
  }

  #garage(): GarageService {
    const self = this;
    const vehicles = (): VehicleDto[] => self.#state?.vehicles ?? [];
    const change = async (m: 'garage.customise' | 'garage.repair' | 'garage.insure' | 'garage.claim', p: Record<string, unknown>): Promise<VehicleChange> => {
      const r = await self.#money<{ vehicle: VehicleDto; price?: number; premium?: number; deductible?: number }>(m, p);
      self.#upsertVehicle(r.result.vehicle);
      return { vehicle: r.result.vehicle, price: r.result.price ?? r.result.premium ?? r.result.deductible ?? 0, balances: r.balances };
    };
    return {
      vehicles,
      subscribe: (fn: (v: VehicleDto[]) => void) => self.#on(vehicles, fn),
      refresh: async () => (await self.refreshState()).vehicles,
      capacity: () => garageCapacity(vehicles(), self.#state?.properties ?? []),
      async retrieve(vehicleId: string): Promise<{ vehicle: VehicleDto; netId: string | null }> {
        const r = (await self.client.rpc('garage.retrieve', { vehicleId })) as { netId: string; vehicle: VehicleDto };
        self.#upsertVehicle(r.vehicle);
        return { vehicle: r.vehicle, netId: r.netId };
      },
      async store(): Promise<VehicleDto> {
        const r = (await self.client.rpc('garage.store')) as { vehicle: VehicleDto };
        self.#upsertVehicle(r.vehicle);
        return r.vehicle;
      },
      customise: (vehicleId: string, mods: VehicleMods, pay?: PaySource) => change('garage.customise', { vehicleId, mods, pay: pay ?? 'auto' }),
      repairQuote: (id: string) => repairQuote(vehicles().find((v) => v.id === id)),
      repair: (vehicleId: string, pay?: PaySource) => change('garage.repair', { vehicleId, pay: pay ?? 'auto' }),
      insure: (vehicleId: string, pay?: PaySource) => change('garage.insure', { vehicleId, pay: pay ?? 'auto' }),
      claim: (vehicleId: string, pay?: PaySource) => change('garage.claim', { vehicleId, pay: pay ?? 'auto' }),
    };
  }

  #property(): PropertyService {
    const self = this;
    const owned = (): PropertyDto[] => self.#state?.properties ?? [];
    return {
      owned,
      subscribe: (fn: (p: PropertyDto[]) => void) => self.#on(owned, fn),
      refresh: async () => (await self.refreshState()).properties,
      offers: () => propertyOffers(owned(), levelForXp(self.#xp), self.#balances),
      buy: (propertyId: string, pay?: PaySource) => self.economy.purchase({ kind: 'property', id: propertyId, pay }),
      async sell(ownedPropertyId: string) {
        const r = await self.#money<{ propertyId: string; refund: number }>('shop.sellProperty', { ownedPropertyId });
        self.#patch((s) => {
          s.properties = s.properties.filter((p) => p.id !== ownedPropertyId);
          s.businesses = s.businesses.filter((b) => b.ownedPropertyId !== ownedPropertyId);
        });
        return { propertyId: r.result.propertyId, refund: r.result.refund, balances: r.balances };
      },
      spawnPoints: () => spawnChoices(owned()),
      garageCapacity: () => garageCapacity([], owned()).total,
    };
  }

  #business(): BusinessService {
    const self = this;
    const list = () => self.#businesses();
    return {
      list,
      subscribe: (fn: (b: BusinessStatus[]) => void) => self.#on(list, fn),
      async refresh() {
        await self.refreshState();
        return list();
      },
      status: (id: string) => list().find((b) => b.id === id) ?? null,
      async buySupplies(businessId: string, units: number, pay?: PaySource) {
        const r = await self.#money<{ business: BusinessDto; price: number }>('business.buySupplies', { businessId, units, pay: pay ?? 'auto' });
        self.#upsertBusiness(r.result.business);
        return { business: r.result.business, price: r.result.price, balances: r.balances };
      },
      async upgrade(businessId: string, upgradeId: BusinessUpgradeId, pay?: PaySource) {
        const r = await self.#money<{ business: BusinessDto; price: number }>('business.upgrade', { businessId, upgradeId, pay: pay ?? 'auto' });
        self.#upsertBusiness(r.result.business);
        return { business: r.result.business, price: r.result.price, balances: r.balances };
      },
      async sellStock(businessId: string) {
        const r = await self.#money<{ business: BusinessDto; units: number; payout: number; xp: number; repLevel: number }>('business.sell', { businessId });
        self.#upsertBusiness(r.result.business);
        self.#later(); // reputation changed
        return { ...r.result, balances: r.balances };
      },
    };
  }

  #progression(): ProgressionService {
    const self = this;
    const view = (): ProgressionView => {
      if (self.#xp !== self.#progressXp) {
        self.#progressXp = self.#xp;
        self.#progress = progressionView(self.#xp);
      }
      return self.#progress;
    };
    return {
      view,
      subscribe: (fn: (v: ProgressionView) => void) => self.#on(view, fn),
      refresh: async () => {
        await self.refreshState();
        return view();
      },
      unlocksAt: (level?: number) => unlocksAt(level ?? view().level + 1),
      stats: () => self.#state?.stats ?? {},
      // the server records its own stats online; client-side counts are not trusted
      recordStat: () => undefined,
    };
  }

  #profile(): ProfileService {
    const self = this;
    const toSummary = (c: CharacterInfo): CharacterSummary => ({ id: c.id, name: c.name, appearance: c.appearance, repLevel: c.repLevel, lastPlayedAtMs: null });
    return {
      active: () => self.#summary(),
      subscribe: (fn: (c: CharacterSummary | null) => void) => self.profileChanged.on(fn),
      characters: async () => (await self.client.http.characters()).map(toSummary),
      async create(name: string, appearance: CharacterAppearance): Promise<CharacterSummary> {
        return toSummary(await self.client.createCharacter(name, appearance));
      },
      async select(characterId: string): Promise<CharacterSummary> {
        const list = await self.client.http.characters();
        const c = list.find((o) => o.id === characterId);
        if (!c) throw new ServiceError(ErrorCode.NotFound, 'no such character');
        await self.client.playCharacter(c.id);
        return toSummary(c);
      },
      async setAppearance(appearance: CharacterAppearance): Promise<CharacterSummary> {
        const c = self.#requireCharacter();
        const updated = await self.client.http.setAppearance(c.id, appearance);
        self.client.character.value = { ...c, appearance: updated.appearance };
        return toSummary(updated);
      },
    };
  }

  #saveService(): SaveService {
    const self = this;
    const info = (c: CharacterInfo): SaveSlotInfo => ({
      slot: c.id, label: c.name, savedAtMs: self.#syncedAt ?? 0, characterName: c.name, repLevel: c.repLevel, cash: c.cash, bank: c.bank, playTimeS: 0, auto: true,
    });
    return {
      backend: 'online',
      // the server writes every change in its own transaction and checkpoints position and
      // vitals itself: there is nothing for the client to autosave
      autosaveIntervalS: 0,
      current: () => self.#character?.id ?? null,
      slots: async () => (await self.client.http.characters()).map(info),
      async save(): Promise<SaveSlotInfo> {
        const c = self.#requireCharacter();
        const s = await self.refreshState();
        return { ...info(c), cash: s.balances.cash, bank: s.balances.bank, repLevel: s.character.repLevel };
      },
      async load(slot: string): Promise<void> {
        await self.profile.select(slot);
      },
      async remove(): Promise<void> {
        throw new ServiceError(ErrorCode.Forbidden, 'online characters cannot be deleted from the game client');
      },
      lastSavedAtMs: () => self.#syncedAt,
    };
  }
}
