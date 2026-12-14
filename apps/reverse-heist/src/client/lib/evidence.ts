// The night as the cameras recorded it: a still taken at each turning point of
// a shift (an intruder tagged, someone in custody, the vault door open, police
// on site, the end), kept for the debrief, and the next morning's front page
// written from the result.
//
// The reel lives in memory for one shift and its debrief. It is never saved:
// a still is a few tens of kilobytes and a save has no use for it.

import type { MatchResult } from "../../sim/scoring";

export type StillKind = "tag" | "custody" | "vault" | "police" | "end";

export interface Still {
  kind: StillKind;
  /** the camera's clock when it was taken, as shown on the feed */
  clock: string;
  /** the camera it came from, as titled on the feed */
  camera: string;
  /** what happened, in a few words */
  caption: string;
  /** JPEG data URL */
  url: string;
}

export interface Reel {
  building: string;
  place: string;
  /** what the building keeps that a crew is after, e.g. "the vault" */
  target: string;
  stills: Still[];
  /** the result this reel belongs to, once the shift has ended */
  result: MatchResult | null;
}

const MAX_STILLS = 8;
const MAX_TAGS = 4;

let reel: Reel = { building: "", place: "", target: "", stills: [], result: null };

/** A new shift: the last one's stills are dropped. */
export function beginReel(building: string, place: string, target: string) {
  reel = { building, place, target, stills: [], result: null };
}

/**
 * Adds a still, keeping the reel short: a handful of tags, and when it is full the oldest tag
 * makes room for anything that is not another tag.
 */
export function addStill(s: Still) {
  if (reel.result) return;
  const tags = reel.stills.filter((x) => x.kind === "tag").length;
  if (s.kind === "tag" && tags >= MAX_TAGS) return;
  if (reel.stills.length >= MAX_STILLS) {
    if (s.kind === "tag") return;
    const drop = reel.stills.findIndex((x) => x.kind === "tag");
    if (drop < 0) return;
    reel.stills.splice(drop, 1);
  }
  reel.stills.push(s);
}

/** The shift is over: the reel now belongs to this result and takes no more stills. */
export function sealReel(result: MatchResult) {
  reel.result = result;
}

/** The reel for a result, or null when the debrief on screen is for some other night. */
export function reelFor(result: MatchResult): Reel | null {
  return reel.result === result ? reel : null;
}

/** The picture a front page leads with: an arrest if the night was won, the open vault if it was lost. */
export function leadStill(r: Reel, won: boolean): Still | null {
  const order: StillKind[] = won ? ["custody", "tag", "police", "end", "vault"] : ["vault", "tag", "end", "police", "custody"];
  for (const k of order) {
    // the latest of its kind: the last arrest, the last tag
    for (let i = r.stills.length - 1; i >= 0; i--) if (r.stills[i].kind === k) return r.stills[i];
  }
  return null;
}

// ------------------------------------------------------------------ the front page
export interface FrontPage {
  masthead: string;
  headline: string;
  deck: string;
  body: string[];
}

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const word = (n: number) => WORDS[n] ?? String(n);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const bags = (n: number) => `${word(n)} bag${n === 1 ? "" : "s"}`;
/** "two of the three intruders", "both intruders", "all four intruders", "the only intruder" */
const some = (n: number, of: number) => (of <= 1 ? "the only intruder" : n >= of ? (of === 2 ? "both intruders" : `all ${word(of)} intruders`) : `${word(n)} of the ${word(of)} intruders`);

/** The next morning's report of a night at the desk, from its result alone. */
export function frontPage(r: MatchResult, building: string, place: string, target: string): FrontPage {
  const name = building || r.title;
  const NAME = name.toUpperCase();
  const crew = r.crew.length;
  const held = r.apprehended;
  const out = r.crewOps.lootExtracted;
  const tagged = Math.min(r.detection.detections, crew);
  const where = place ? `${name}, ${place},` : name;

  let headline: string;
  let deck: string;
  let opening: string;
  if (!r.won) {
    headline = held > 0 ? `${NAME} RAIDED: ${bags(out).toUpperCase()} GONE, ${word(held).toUpperCase()} HELD` : `THIEVES WALK OUT OF ${NAME} WITH ${bags(Math.max(1, out)).toUpperCase()}`;
    deck = tagged > 0 ? `Cameras picked out ${some(tagged, crew)}, but the gang reached ${target || "its target"} and got clear.` : `Nobody was identified on camera before the gang reached ${target || "its target"} and got clear.`;
    opening = `Thieves raided ${where} in the early hours of this morning and escaped with ${bags(Math.max(1, out))} of valuables.`;
  } else if (held >= crew && crew > 0) {
    headline = `WHOLE GANG HELD IN FAILED ${NAME} RAID`;
    deck = `${cap(some(crew, crew))} ${crew <= 1 ? "was" : "were"} in custody before dawn, and nothing left the building.`;
    opening = `An attempted raid on ${where} ended with the whole gang in custody in the early hours of this morning.`;
  } else if (held > 0) {
    headline = `${word(held).toUpperCase()} HELD AS ${NAME} RAID FAILS`;
    deck = `${cap(some(held, crew))} ${held === 1 ? "was" : "were"} detained, and nothing left the building.`;
    opening = `An attempted raid on ${where} failed in the early hours of this morning, with ${word(held)} of the gang detained.`;
  } else {
    headline = `RAIDERS FLEE ${NAME} EMPTY-HANDED`;
    deck = r.outcome.reason === "held" ? `The building was still secure at dawn, and nothing left it.` : `The gang gave up the job and left with nothing.`;
    opening = `An attempted raid on ${where} failed in the early hours of this morning, and the gang left with nothing.`;
  }

  const body = [opening];
  const first = r.detection.unseenSeconds;
  if (tagged > 0) {
    const quick = first !== null && first < 90 ? `, the first within ${first < 20 ? "seconds" : first < 60 ? "a minute" : "ninety seconds"} of the break-in` : "";
    body.push(`The night operator on duty tagged ${some(tagged, crew)} on camera${quick}.`);
  } else body.push(`Nobody was identified on camera.`);

  if (r.security.policeCalledAt === null) body.push(held > 0 ? `No call was made to police.` : `Police were not called.`);
  else {
    const call = r.security.policeVerified ? "Police, acting on a verified call," : "Police";
    body.push(held > 0 ? `${call} detained ${word(held)} at the scene.` : `${call} attended but made no arrests.`);
  }
  if (r.won && r.escaped > 0) body.push(`${cap(word(r.escaped))} got away without the takings.`);
  if (!r.won && r.security.doorsLocked === 0) body.push(`No door in the building was locked against them.`);

  return { masthead: "The Morning Ledger", headline, deck, body };
}
