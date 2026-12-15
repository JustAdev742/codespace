import type { BusinessDef, BusinessUpgradeId } from './catalogBusinesses';
import type { MissionDef } from './catalogMissions';

/**
 * Pure economy and progression rules shared by server (authoritative) and client (display
 * and prediction only). Deterministic and side-effect free so both sides agree exactly.
 */

/** Total reputation XP needed to reach `level` (level 1 needs 0). */
export function xpForLevel(level: number): number {
  return level <= 1 ? 0 : 25 * (level - 1) * (level + 18);
}

export const MAX_LEVEL = 500;

export function levelForXp(xp: number): number {
  let lo = 1, hi = MAX_LEVEL;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (xpForLevel(mid) <= xp) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export interface BusinessState {
  supplies: number;
  stock: number;
  /** Time production was last advanced to (ms since epoch). */
  lastProductionMs: number;
  upgrades: readonly BusinessUpgradeId[];
}

export function businessRate(def: BusinessDef, upgrades: readonly BusinessUpgradeId[]): number {
  let rate = def.unitsPerHour;
  for (const u of def.upgrades) if (upgrades.includes(u.id)) rate *= u.rateMultiplier;
  return rate;
}

export function businessUnitValue(def: BusinessDef, upgrades: readonly BusinessUpgradeId[]): number {
  let v = def.unitValue;
  for (const u of def.upgrades) if (upgrades.includes(u.id)) v *= u.valueMultiplier;
  return Math.round(v);
}

/**
 * Advance production from state.lastProductionMs to nowMs. Whole units only: the clock
 * advances by exactly the time those units took, so partial progress is kept; while blocked
 * (no supplies or stock full) the clock jumps to now and idle time is lost.
 */
export function simulateBusiness(def: BusinessDef, state: BusinessState, nowMs: number): BusinessState & { produced: number } {
  const elapsedMs = Math.max(0, nowMs - state.lastProductionMs);
  const rate = businessRate(def, state.upgrades);
  const msPerUnit = 3_600_000 / rate;
  const byTime = Math.floor(elapsedMs / msPerUnit);
  const bySupplies = Math.floor(state.supplies / def.suppliesPerUnit);
  const bySpace = Math.max(0, def.stockCapacity - state.stock);
  const produced = Math.max(0, Math.min(byTime, bySupplies, bySpace));
  const blocked = produced < byTime;
  return {
    supplies: state.supplies - produced * def.suppliesPerUnit,
    stock: state.stock + produced,
    lastProductionMs: blocked ? nowMs : state.lastProductionMs + produced * msPerUnit,
    upgrades: state.upgrades,
    produced,
  };
}

/** Cash paid for selling all `stock` units now. */
export function businessSaleValue(def: BusinessDef, stock: number, upgrades: readonly BusinessUpgradeId[]): number {
  return stock * businessUnitValue(def, upgrades);
}

/**
 * Mission payout from the definition and the server-measured duration. Full speed bonus
 * (+25%) at or under par, falling linearly to nothing at the time limit.
 */
export function missionPayout(def: MissionDef, elapsedS: number): { cash: number; xp: number; bonus: number } {
  const span = Math.max(1, def.timeLimitS - def.parS);
  const t = Math.min(1, Math.max(0, (elapsedS - def.parS) / span));
  const bonusRate = 0.25 * (1 - t);
  const bonus = Math.round(def.basePayout * bonusRate);
  return { cash: def.basePayout + bonus, xp: def.xp, bonus };
}

/** Deductible to restore a destroyed insured vehicle. */
export function insuranceDeductible(price: number, rate: number): number {
  return Math.max(250, Math.round(price * rate));
}
