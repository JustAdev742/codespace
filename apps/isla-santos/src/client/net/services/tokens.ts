import { token } from '../../core/context';
import type {
  BusinessService, EconomyService, GarageService, InventoryService, ProfileService, ProgressionService, PropertyService, SaveService,
} from '../../../shared/services/api';

/**
 * Service tokens (online team). registerServices() (src/client/net/index.ts) provides every
 * one of them in every game mode: single-player implementations backed by an IndexedDB save
 * in story/free roam, RPC implementations backed by the authoritative server online.
 * Gameplay and UI code resolve them from the context and never care which backend answers:
 *
 *   const economy = ctx.get(EconomyServiceToken);
 *   await economy.purchase({ kind: 'vehicle', id: 'vehicle:halden_civica' });
 *
 * WalletToken (src/client/core/contracts.ts) is provided from the economy service too.
 */

export interface GameServices {
  readonly economy: EconomyService;
  readonly inventory: InventoryService;
  readonly garage: GarageService;
  readonly property: PropertyService;
  readonly business: BusinessService;
  readonly progression: ProgressionService;
  readonly profile: ProfileService;
  readonly save: SaveService;
}

export const EconomyServiceToken = token<EconomyService>('service:economy');
export const InventoryServiceToken = token<InventoryService>('service:inventory');
export const GarageServiceToken = token<GarageService>('service:garage');
export const PropertyServiceToken = token<PropertyService>('service:property');
export const BusinessServiceToken = token<BusinessService>('service:business');
export const ProgressionServiceToken = token<ProgressionService>('service:progression');
export const ProfileServiceToken = token<ProfileService>('service:profile');
export const SaveServiceToken = token<SaveService>('service:save');
/** All of the above in one object. */
export const GameServicesToken = token<GameServices>('service:all');
