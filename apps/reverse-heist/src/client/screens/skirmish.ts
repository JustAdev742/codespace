// Quick Play and the title screen build a night from the player's rules with
// skirmishConfig (sim/missions.ts). Kept behind two small helpers so the screens
// do not care how the night is made.

import { skirmishConfig } from "../../sim/missions";
import type { MatchConfig } from "../../sim/config";
import type { SkirmishSettings } from "../../sim/maps";

export function skirmishReady(): boolean {
  return typeof skirmishConfig === "function";
}

/** A Quick Play night for these rules. */
export function buildSkirmish(s: SkirmishSettings, seed: number): MatchConfig | null {
  return skirmishReady() ? skirmishConfig(s, seed) : null;
}
