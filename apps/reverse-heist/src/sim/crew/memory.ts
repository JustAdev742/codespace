// The crew's model of the security operator.
//
// Nothing here is read from the operator's real inputs. The crew only updates
// it from things its members could observe in the building: a door locking
// shortly after they crossed a camera, an alarm going off in their zone, a
// robot rolling up to block their corridor, lights changing over their heads.
// Each observation nudges a bounded score (exponential moving average), and
// the profile decays between nights so old habits fade.

export interface OperatorProfile {
  version: 1;
  /** 0..1 belief that a camera is actively watched */
  camWatch: Record<string, number>;
  /** 0..1 tendency of the operator to lock this door when intruders are near */
  doorLock: Record<string, number>;
  /** 0..1 tendency to block this room with a robot */
  robotBlock: Record<string, number>;
  /** alarms observed / alarms that turned out to be empty threats */
  alarmsSeen: number;
  alarmBluffs: number;
  /** seconds from exposure on camera to an observed response (EMA) */
  responseLatency: number;
  /** fraction of exposures that drew any response (EMA) */
  responsiveness: number;
  /** tendency to answer intrusions with lockdowns rather than alarms (0..1) */
  lockdownTendency: number;
  /** how often the operator restored power using the generator (0..1) */
  generatorUse: number;
  /** how quickly police were called after first exposure (s, EMA) */
  policeLatency: number;
  /** matches this profile has been trained on */
  nights: number;
  /** total observations folded in */
  samples: number;
}

export function emptyProfile(): OperatorProfile {
  return {
    version: 1,
    camWatch: {},
    doorLock: {},
    robotBlock: {},
    alarmsSeen: 0,
    alarmBluffs: 0,
    responseLatency: 12,
    responsiveness: 0.5,
    lockdownTendency: 0.5,
    generatorUse: 0.3,
    policeLatency: 60,
    nights: 0,
    samples: 0,
  };
}

const MAX_KEYS = 64;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function ema(prev: number, sample: number, rate: number): number {
  return prev + (sample - prev) * rate;
}

export function bump(rec: Record<string, number>, key: string, toward: number, rate: number, base = 0.3) {
  const prev = rec[key] ?? base;
  rec[key] = clamp01(ema(prev, toward, rate));
  const keys = Object.keys(rec);
  if (keys.length > MAX_KEYS) {
    // bounded memory: forget the weakest belief
    keys.sort((a, b) => Math.abs(rec[a] - base) - Math.abs(rec[b] - base));
    delete rec[keys[0]];
  }
}

export function alarmCredibility(p: OperatorProfile): number {
  if (p.alarmsSeen < 2) return 0.85;
  return clamp01(1 - p.alarmBluffs / Math.max(1, p.alarmsSeen)) * 0.9 + 0.1;
}

/** Between nights: decay toward neutral so the crew re-tests old assumptions. */
export function decayProfile(p: OperatorProfile, factor = 0.8): OperatorProfile {
  const out: OperatorProfile = JSON.parse(JSON.stringify(p));
  for (const rec of [out.camWatch, out.doorLock, out.robotBlock]) {
    for (const k of Object.keys(rec)) rec[k] = 0.3 + (rec[k] - 0.3) * factor;
  }
  out.alarmsSeen *= factor;
  out.alarmBluffs *= factor;
  out.responsiveness = 0.5 + (out.responsiveness - 0.5) * factor;
  out.lockdownTendency = 0.5 + (out.lockdownTendency - 0.5) * factor;
  out.generatorUse = 0.3 + (out.generatorUse - 0.3) * factor;
  return out;
}

export function sanitizeProfile(raw: unknown): OperatorProfile {
  const base = emptyProfile();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<OperatorProfile>;
  const num = (v: unknown, d: number) => (typeof v === "number" && isFinite(v) ? v : d);
  const rec = (v: unknown) => {
    const out: Record<string, number> = {};
    if (v && typeof v === "object") {
      for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, MAX_KEYS)) {
        if (typeof val === "number" && isFinite(val)) out[k] = clamp01(val);
      }
    }
    return out;
  };
  return {
    version: 1,
    camWatch: rec(r.camWatch),
    doorLock: rec(r.doorLock),
    robotBlock: rec(r.robotBlock),
    alarmsSeen: Math.max(0, num(r.alarmsSeen, 0)),
    alarmBluffs: Math.max(0, num(r.alarmBluffs, 0)),
    responseLatency: Math.max(0.5, num(r.responseLatency, base.responseLatency)),
    responsiveness: clamp01(num(r.responsiveness, base.responsiveness)),
    lockdownTendency: clamp01(num(r.lockdownTendency, base.lockdownTendency)),
    generatorUse: clamp01(num(r.generatorUse, base.generatorUse)),
    policeLatency: Math.max(1, num(r.policeLatency, base.policeLatency)),
    nights: Math.max(0, num(r.nights, 0)),
    samples: Math.max(0, num(r.samples, 0)),
  };
}

/** Short human-readable summary of what the crew believes (debrief screen). */
export function describeProfile(p: OperatorProfile, camName: (id: string) => string): string[] {
  const lines: string[] = [];
  const watched = Object.entries(p.camWatch)
    .filter(([, v]) => v > 0.55)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  if (watched.length) lines.push(`They believe you watch ${watched.map(([k]) => camName(k)).join(", ")}.`);
  const blind = Object.entries(p.camWatch)
    .filter(([, v]) => v < 0.2)
    .slice(0, 3);
  if (blind.length) lines.push(`They think ${blind.map(([k]) => camName(k)).join(", ")} go unwatched.`);
  if (p.responseLatency < 7) lines.push(`They expect a response within ${p.responseLatency.toFixed(0)} s of being seen.`);
  else if (p.responseLatency > 15) lines.push(`They think you react slowly (≈${p.responseLatency.toFixed(0)} s).`);
  if (p.alarmsSeen >= 2 && alarmCredibility(p) < 0.5) lines.push("They have stopped taking your alarms seriously.");
  if (p.lockdownTendency > 0.65) lines.push("They expect lockdowns and plan around mag-locks.");
  if (p.generatorUse > 0.6) lines.push("They know you fall back on the generator.");
  const blocked = Object.entries(p.robotBlock).filter(([, v]) => v > 0.55);
  if (blocked.length) lines.push(`They avoid rooms your robots guard (${blocked.length}).`);
  if (!lines.length) lines.push("They have little on you yet.");
  return lines;
}
