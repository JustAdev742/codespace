// How tense the night is, 0 (quiet building) to 1 (the money is walking out
// with the police on the way). Drives the adaptive score. Each side hears only
// what its own view tells it: the operator's tension comes from what the
// cameras and sensors picked up, the crew's from exposure, heat and sirens.

import type { CrewView, OpView } from "../../sim/views";

export function opTension(v: OpView): number {
  if (v.outcome) return 0;
  let k = 0.05;
  const recentMotion = v.contacts.some((c) => v.t - c.at < 15);
  if (recentMotion) k = Math.max(k, 0.25);
  const seenRecently = v.tracks.some((tr) => v.t - tr.at < 30);
  if (seenRecently) k = Math.max(k, 0.38);
  if (v.tracks.some((tr) => tr.live)) k = Math.max(k, 0.52);
  if (v.alarms.some((a) => a.active) || v.fire.active) k = Math.max(k, 0.62);
  if (v.police.called && (v.police.arrived || v.police.arrivesIn < 45)) k = Math.max(k, 0.72);
  // somebody on camera is carrying the take
  if (v.actors.some((a) => a.loot > 0 && a.kind === "person")) k = Math.max(k, 0.85);
  const loose = v.tracks.length > v.detainedCount;
  if (loose && v.timeLeft < 90) k = Math.min(1, k + 0.1);
  return k;
}

export function crewTension(v: CrewView): number {
  if (v.outcome) return 0;
  let k = 0.18 + Math.min(0.3, v.heat / 300);
  if (v.exposure.cams.length > 0) k = Math.max(k, 0.42);
  if (v.exposure.exposed) k = Math.max(k, 0.56);
  if (v.objective.carried > 0) k += 0.12;
  if (v.alarms.length > 0 || v.fire) k = Math.max(k, 0.66);
  if (v.sirens || (v.policeEta !== null && v.policeEta < 45)) k = Math.max(k, 0.76);
  if (v.policeOnSite) k = Math.max(k, 0.86);
  if (v.timeLeft < 90) k += 0.08;
  return Math.max(0, Math.min(1, k));
}
