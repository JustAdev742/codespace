// The buildings the game can be played in. Shared contract between the
// simulation (which builds each map), the client (which lists and picks them)
// and the server (whose rooms carry a map id in their settings).
//
// Every map uses the same 52 x 31 grid per floor, the same two floors and the
// same power and alarm zone ids, so grid indexing and zone tables stay global.

import type { Difficulty } from "./types";

export interface MapInfo {
  id: string;
  /** the building's name, e.g. "Meridian Trust" */
  name: string;
  /** where it is, one line, e.g. "1180 Halverson Avenue" */
  place: string;
  /** what makes it different to play, one or two sentences */
  blurb: string;
  /** 1 (open, forgiving) to 5 (sprawling, many ways in) */
  complexity: 1 | 2 | 3 | 4 | 5;
  /** what the crew is after there, shown on cards: "the vault", "the gem room" ... */
  target: string;
}

/** The original bank. The map builder registers further maps alongside it. */
export const DEFAULT_MAP = "meridian";

/** Listed in the order players should meet them. Filled in by sim/map (see getMapInfo). */
export const MAP_LIST: MapInfo[] = [
  {
    id: "meridian",
    name: "Meridian Trust",
    place: "1180 Halverson Avenue",
    blurb: "A two-floor city bank: a public banking hall over a basement vault, with a car park, a server room and a service tunnel.",
    complexity: 3,
    target: "the vault",
  },
];

export function getMapInfo(id: string | undefined): MapInfo {
  return MAP_LIST.find((m) => m.id === (id ?? DEFAULT_MAP)) ?? MAP_LIST[0];
}

/** Quick Play: one night on any building with the rules the player picks. */
export interface SkirmishSettings {
  mapId: string;
  difficulty: Difficulty;
  /** 2 to 5 */
  crewSize: number;
  objective: "vault" | "datacore";
  /** shift length in seconds */
  duration: number;
  /** random night events (storms, faults, visitors) */
  events: boolean;
}

export const DEFAULT_SKIRMISH: SkirmishSettings = { mapId: DEFAULT_MAP, difficulty: "operator", crewSize: 3, objective: "vault", duration: 480, events: true };
