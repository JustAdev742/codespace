/**
 * Vehicle customisation catalogue (online team): cosmetic modifications sold by the garage
 * service. Every option is visual only (paint, wheels, window tint, plate style), so nothing
 * here changes handling or the movement envelope the server validates: no performance for
 * sale, and nothing that real money could buy.
 *
 * A vehicle's customisation is stored in its `tuning` blob (VehicleDto.tuning, replicated in
 * snapshots as VehicleSnapshot.tuning) under the slot keys below, for example
 * { paint: 'paint:sunset_amber', wheels: 'wheels:split_5', tint: 'tint:limo' }. Renderers
 * resolve the option ids through modOption() (paint options carry their colour).
 */

export type ModSlot = 'paint' | 'wheels' | 'tint' | 'plate';

export interface ModOption {
  /** Namespaced id, `<slot>:<name>`. */
  id: string;
  slot: ModSlot;
  name: string;
  price: number;
  minLevel: number;
  /** Paint and tint colour (CSS hex). */
  color?: string;
}

export const MOD_SLOTS: readonly { slot: ModSlot; label: string }[] = [
  { slot: 'paint', label: 'Paint' },
  { slot: 'wheels', label: 'Wheels' },
  { slot: 'tint', label: 'Window tint' },
  { slot: 'plate', label: 'Plate' },
];

export const MOD_OPTIONS: readonly ModOption[] = [
  { id: 'paint:factory', slot: 'paint', name: 'Factory finish', price: 0, minLevel: 1 },
  { id: 'paint:harbour_blue', slot: 'paint', name: 'Harbour Blue', price: 750, minLevel: 1, color: '#1f4e79' },
  { id: 'paint:sunset_amber', slot: 'paint', name: 'Sunset Amber', price: 900, minLevel: 1, color: '#ff9f43' },
  { id: 'paint:palm_green', slot: 'paint', name: 'Palm Green', price: 900, minLevel: 1, color: '#2e7d4f' },
  { id: 'paint:coral_red', slot: 'paint', name: 'Coral Red', price: 900, minLevel: 1, color: '#d64541' },
  { id: 'paint:storm_grey', slot: 'paint', name: 'Storm Grey', price: 650, minLevel: 1, color: '#4b5563' },
  { id: 'paint:pearl_white', slot: 'paint', name: 'Pearl White', price: 1_400, minLevel: 3, color: '#f1efe9' },
  { id: 'paint:midnight_chrome', slot: 'paint', name: 'Midnight Chrome', price: 6_500, minLevel: 8, color: '#1b2430' },
  { id: 'wheels:stock', slot: 'wheels', name: 'Stock wheels', price: 0, minLevel: 1 },
  { id: 'wheels:split_5', slot: 'wheels', name: 'Split Five', price: 1_100, minLevel: 1 },
  { id: 'wheels:mesh_classic', slot: 'wheels', name: 'Classic Mesh', price: 1_600, minLevel: 2 },
  { id: 'wheels:deep_dish', slot: 'wheels', name: 'Deep Dish', price: 2_400, minLevel: 4 },
  { id: 'tint:none', slot: 'tint', name: 'No tint', price: 0, minLevel: 1 },
  { id: 'tint:light', slot: 'tint', name: 'Light smoke', price: 300, minLevel: 1, color: '#2b3340' },
  { id: 'tint:limo', slot: 'tint', name: 'Limo black', price: 650, minLevel: 2, color: '#0b0f14' },
  { id: 'plate:standard', slot: 'plate', name: 'Isla Santos standard', price: 0, minLevel: 1 },
  { id: 'plate:heritage', slot: 'plate', name: 'Heritage blue', price: 450, minLevel: 1 },
  { id: 'plate:marina', slot: 'plate', name: 'Marina yacht club', price: 1_200, minLevel: 5 },
];

const byId = new Map<string, ModOption>();
for (const o of MOD_OPTIONS) {
  if (byId.has(o.id)) throw new Error(`[catalogMods] duplicate id ${o.id}`);
  if (!o.id.startsWith(`${o.slot}:`)) throw new Error(`[catalogMods] ${o.id} is not in slot ${o.slot}`);
  byId.set(o.id, o);
}

export function modOption(id: string): ModOption | undefined {
  return byId.get(id);
}

export function modsForSlot(slot: ModSlot): ModOption[] {
  return MOD_OPTIONS.filter((o) => o.slot === slot);
}

/** Labour charged once per customisation order that changes anything (so no order is free). */
export const MOD_LABOUR_FEE = 100;

/** A customisation order: slot -> option id. Missing slots are left as they are. */
export type VehicleMods = Partial<Record<ModSlot, string>>;

/**
 * Validate a customisation order against the catalogue and the vehicle's current tuning.
 * Returns the options that actually change (already fitted options are skipped) and the
 * total price (their prices plus MOD_LABOUR_FEE), or an error message.
 */
export function priceMods(
  current: Record<string, unknown> | null,
  order: VehicleMods,
  level: number,
): { ok: true; changes: ModOption[]; price: number } | { ok: false; error: 'not_found' | 'forbidden' | 'bad_request'; message: string } {
  const changes: ModOption[] = [];
  let price = 0;
  const slots = Object.keys(order);
  if (slots.length === 0) return { ok: false, error: 'bad_request', message: 'no modifications requested' };
  for (const slot of slots) {
    const id = order[slot as ModSlot];
    if (!MOD_SLOTS.some((s) => s.slot === slot) || typeof id !== 'string') return { ok: false, error: 'bad_request', message: `unknown slot ${slot}` };
    const opt = byId.get(id);
    if (!opt || opt.slot !== slot) return { ok: false, error: 'not_found', message: `no such ${slot} option` };
    if (opt.minLevel > level) return { ok: false, error: 'forbidden', message: `requires reputation level ${opt.minLevel}` };
    if (current?.[slot] === id) continue;
    changes.push(opt);
    price += opt.price;
  }
  return { ok: true, changes, price: changes.length ? price + MOD_LABOUR_FEE : 0 };
}
