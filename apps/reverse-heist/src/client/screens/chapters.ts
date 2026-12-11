// The campaign grouped by building: a group is a run of nights played in one place.

import { DEFAULT_MAP } from "../../sim/maps";
import type { MissionDef } from "../../sim/missions";

export interface Chapter {
  mapId: string;
  /** the campaign chapter (sim/missions.ts CHAPTERS) these nights belong to */
  chapter: number;
  missions: MissionDef[];
}

/** Nights grouped by the building they are played in, in campaign order. */
export function chaptersOf(missions: MissionDef[]): Chapter[] {
  const out: Chapter[] = [];
  for (const m of missions) {
    const id = m.mapId ?? DEFAULT_MAP;
    const last = out[out.length - 1];
    if (last && last.mapId === id) last.missions.push(m);
    else out.push({ mapId: id, chapter: m.chapter ?? 1, missions: [m] });
  }
  return out;
}
