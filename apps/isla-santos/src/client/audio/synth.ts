import type { SoundId, Surface } from '../core/contracts';

/**
 * Procedural sound recipes. Every sound in the game is synthesised from oscillators and a
 * shared noise buffer, so there are no sample licences to track and no download weight.
 * A recipe writes into `out` starting at time `t` and returns how long it rings (seconds).
 */

export interface SynthKit {
  ctx: BaseAudioContext;
  /** 2 s of white noise, mono. */
  noise: AudioBuffer;
  /** tanh soft-clip curve shared by shapers. */
  softClip: Float32Array<ArrayBuffer>;
}

export interface Resolved {
  volume: number;
  pitch: number;
  surface: Surface;
  intensity: number;
}

export function createKit(ctx: BaseAudioContext): SynthKit {
  return { ctx, noise: makeNoise(ctx, 2), softClip: makeSoftClip(2.2) };
}

export function makeNoise(ctx: BaseAudioContext, seconds: number, seed = 0x2545f491): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let x = seed >>> 0;
  for (let i = 0; i < len; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    d[i] = ((x >>> 0) / 4294967296) * 2 - 1;
  }
  return buf;
}

export function makeSoftClip(k: number): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(n);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) curve[i] = Math.tanh(k * ((i / (n - 1)) * 2 - 1)) / norm;
  return curve;
}

/**
 * Stereo impulse response: exponentially decaying noise whose high end dies faster than its
 * low end (air and wall absorption), with a few early reflections. Used by the convolution
 * reverbs for open streets, rooms and tunnels.
 */
export function makeImpulse(ctx: BaseAudioContext, seconds: number, opts: { decay: number; damping: number; early: number[]; seed: number }): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let x = (opts.seed + ch * 7919) >>> 0;
    let lp = 0;
    for (let i = 0; i < len; i++) {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      const r = ((x >>> 0) / 4294967296) * 2 - 1;
      const f = i / len;
      // One-pole low-pass whose coefficient rises over time: later reflections are darker.
      const a = Math.min(0.97, opts.damping * f);
      lp = lp * a + r * (1 - a);
      d[i] = lp * Math.pow(1 - f, opts.decay);
    }
    for (const e of opts.early) {
      const i = Math.floor(e * ctx.sampleRate) + ch * 23;
      if (i < len) d[i] = (d[i] ?? 0) + (ch ? -0.55 : 0.6);
    }
  }
  return buf;
}

// --- building blocks -----------------------------------------------------------------------

function noise(k: SynthKit, t: number, dur: number, rate = 1): AudioBufferSourceNode {
  const n = k.ctx.createBufferSource();
  n.buffer = k.noise;
  n.loop = true;
  n.playbackRate.value = rate;
  n.start(t, Math.random() * 1.5);
  n.stop(t + dur + 0.05);
  return n;
}

function osc(k: SynthKit, type: OscillatorType, freq: number, t: number, dur: number): OscillatorNode {
  const o = k.ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.start(t);
  o.stop(t + dur + 0.05);
  return o;
}

function biquad(k: SynthKit, type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode {
  const f = k.ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

/** Percussive envelope on a fresh gain node: silence → peak in `attack` → silence after `decay`. */
function envGain(k: SynthKit, t: number, peak: number, attack: number, decay: number): GainNode {
  const g = k.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  return g;
}

function chain(...nodes: AudioNode[]): void {
  for (let i = 0; i < nodes.length - 1; i++) nodes[i]!.connect(nodes[i + 1]!);
}

function shaper(k: SynthKit): WaveShaperNode {
  const s = k.ctx.createWaveShaper();
  s.curve = k.softClip;
  s.oversample = '2x';
  return s;
}

/** A pitched sine/triangle "thump" that drops in frequency (body of hits, guns, doors). */
function thump(k: SynthKit, out: AudioNode, t: number, from: number, to: number, dur: number, peak: number, type: OscillatorType = 'sine'): void {
  const o = osc(k, type, from, t, dur + 0.05);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
  chain(o, envGain(k, t, peak, 0.002, dur), out);
}

function noiseHit(k: SynthKit, out: AudioNode, t: number, type: BiquadFilterType, freq: number, q: number, peak: number, attack: number, decay: number, rate = 1): BiquadFilterNode {
  const f = biquad(k, type, freq, q);
  chain(noise(k, t, attack + decay, rate), f, envGain(k, t, peak, attack, decay), out);
  return f;
}

function tone(k: SynthKit, out: AudioNode, t: number, type: OscillatorType, freq: number, peak: number, attack: number, decay: number): OscillatorNode {
  const o = osc(k, type, freq, t, attack + decay);
  chain(o, envGain(k, t, peak, attack, decay), out);
  return o;
}

const jitter = (amount: number) => 1 + (Math.random() * 2 - 1) * amount;

// --- recipes -------------------------------------------------------------------------------

const STEP: Record<Surface, { f: number; q: number; decay: number; thump: number; lp?: number; ring?: number }> = {
  concrete: { f: 1900, q: 0.9, decay: 0.045, thump: 0.45 },
  asphalt: { f: 1500, q: 0.8, decay: 0.05, thump: 0.4 },
  tile: { f: 2800, q: 1.6, decay: 0.04, thump: 0.35 },
  grass: { f: 900, q: 0.5, decay: 0.09, thump: 0.12, lp: 2200 },
  dirt: { f: 700, q: 0.6, decay: 0.08, thump: 0.25, lp: 2600 },
  sand: { f: 620, q: 0.4, decay: 0.12, thump: 0.08, lp: 1800 },
  wood: { f: 450, q: 2.5, decay: 0.07, thump: 0.75 },
  metal: { f: 1250, q: 6, decay: 0.12, thump: 0.45, ring: 2350 },
  water: { f: 1100, q: 0.7, decay: 0.16, thump: 0.08 },
};

function footstep(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  const p = STEP[o.surface];
  const v = o.volume * (0.45 + 0.55 * o.intensity);
  const pitch = o.pitch * jitter(0.08);
  const f = biquad(k, 'bandpass', p.f * pitch, p.q);
  const g = envGain(k, t, 0.55 * v, 0.003, p.decay);
  const src = noise(k, t, p.decay + 0.05, pitch);
  if (p.lp) chain(src, f, biquad(k, 'lowpass', p.lp), g, out);
  else chain(src, f, g, out);
  if (o.surface === 'water') {
    f.frequency.setValueAtTime(600, t);
    f.frequency.exponentialRampToValueAtTime(1900, t + 0.14);
  }
  if (p.thump > 0) thump(k, out, t, 120 * pitch, 55, 0.05, p.thump * 0.55 * v);
  if (p.ring) tone(k, out, t, 'sine', p.ring * pitch, 0.07 * v, 0.002, 0.16);
  return p.decay + 0.15;
}

function land(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  footstep(k, out, t, { ...o, intensity: 1 });
  footstep(k, out, t + 0.035, { ...o, intensity: 0.8 });
  thump(k, out, t, 95, 42, 0.12, 0.7 * o.volume * (0.4 + 0.6 * o.intensity));
  return 0.35;
}

const GUN = {
  gunshot_pistol: { crack: 0.9, lp: 3600, body: 0.15, thumpF: 120, thumpD: 0.08, gain: 0.95 },
  gunshot_smg: { crack: 0.8, lp: 4200, body: 0.09, thumpF: 140, thumpD: 0.06, gain: 0.75 },
  gunshot_rifle: { crack: 1.2, lp: 4600, body: 0.22, thumpF: 95, thumpD: 0.1, gain: 1.05 },
  gunshot_shotgun: { crack: 1.0, lp: 2600, body: 0.3, thumpF: 72, thumpD: 0.14, gain: 1.15 },
} as const;

function gunshot(kind: keyof typeof GUN) {
  return (k: SynthKit, out: AudioNode, t: number, o: Resolved): number => {
    const p = GUN[kind];
    const v = o.volume * p.gain;
    const sh = shaper(k);
    const pre = k.ctx.createGain();
    pre.gain.value = 1.6;
    chain(pre, sh, out);
    noiseHit(k, pre, t, 'highpass', 2400, 0.7, p.crack * 0.6 * v, 0.0005, 0.022);
    const body = noiseHit(k, pre, t, 'lowpass', p.lp * o.pitch, 0.9, 0.75 * v, 0.001, p.body);
    body.frequency.exponentialRampToValueAtTime(500, t + p.body);
    thump(k, pre, t, p.thumpF * o.pitch, 38, p.thumpD, 0.85 * v);
    return p.body + 0.25;
  };
}

function explosion(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  const v = o.volume * (0.5 + 0.5 * o.intensity);
  const sh = shaper(k);
  chain(sh, out);
  thump(k, sh, t, 62, 26, 1.3, 1.0 * v);
  const rumble = noiseHit(k, sh, t, 'lowpass', 2400, 0.6, 0.9 * v, 0.006, 2.4, 0.7);
  rumble.frequency.exponentialRampToValueAtTime(150, t + 2.2);
  for (let i = 0; i < 16; i++) {
    const tt = t + 0.05 + Math.random() * 1.3;
    noiseHit(k, sh, tt, 'highpass', 1500 + Math.random() * 2500, 0.8, (0.08 + Math.random() * 0.12) * v, 0.001, 0.02 + Math.random() * 0.05);
  }
  return 3;
}

/**
 * Thunder; `intensity` is how close the strike is (1 overhead, 0 on the horizon). A close one
 * opens with a tearing crack and a deep blow; every strike then rolls for several seconds in a
 * few swells, as the sound arrives from the different lengths of the bolt, and darkens as it
 * goes. Far thunder is only the roll, deeper and softer.
 */
function thunder(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  const near = Math.min(1, Math.max(0, o.intensity));
  const v = o.volume;
  const sh = shaper(k);
  chain(sh, out);
  const dur = 5 + 3 * Math.random() + 2.5 * (1 - near);
  let start = t + 0.3 * Math.random() * (1 - near);
  if (near > 0.4) {
    const tears = 3 + Math.round(3 * near);
    let tt = t;
    for (let i = 0; i < tears; i++) {
      noiseHit(k, sh, tt, 'highpass', 700 + Math.random() * 1800, 0.6, (0.3 + 0.45 * near) * v * (1 - i / (tears + 1)), 0.002, 0.1 + Math.random() * 0.12);
      tt += 0.025 + Math.random() * 0.06;
    }
    thump(k, sh, t, 80, 24, 1.1, 0.95 * near * v);
    start = tt;
  }
  // The roll: dark noise (played slowly) through a low-pass that closes over its length.
  const open = 220 + 1400 * near;
  const lp = biquad(k, 'lowpass', open, 0.5);
  lp.frequency.setValueAtTime(open, start);
  lp.frequency.exponentialRampToValueAtTime(70 + 50 * near, t + dur);
  const g = k.ctx.createGain();
  g.gain.setValueAtTime(0.0001, start);
  const rolls = 3 + Math.floor(Math.random() * 3);
  let at = start;
  for (let i = 0; i < rolls && at < t + dur - 0.6; i++) {
    const peak = Math.max(0.0002, (1 - 0.55 * (i / rolls)) * (0.55 + 0.45 * Math.random()) * (0.45 + 0.55 * near) * v);
    at += 0.15 + Math.random() * 0.45;
    g.gain.exponentialRampToValueAtTime(peak, at);
    at += ((dur - (at - t)) / (rolls - i)) * (0.6 + Math.random() * 0.5);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * (0.2 + 0.2 * Math.random())), Math.min(t + dur - 0.3, at));
  }
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  chain(noise(k, start, t + dur - start, 0.45), lp, g, sh);
  thump(k, sh, start, 46, 28, Math.min(2.5, dur * 0.4), 0.5 * (0.4 + 0.6 * near) * v);
  return dur + 0.5;
}

function impact(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  const i = Math.max(0.05, o.intensity);
  const v = o.volume;
  thump(k, out, t, 90 * o.pitch, 40, 0.13, 0.8 * i * v);
  noiseHit(k, out, t, 'bandpass', 700 * o.pitch, 0.8, 0.6 * i * v, 0.002, 0.08 + 0.2 * i);
  const metal = k.ctx.createGain();
  metal.gain.value = 1;
  const ring = envGain(k, t, 0.32 * i * v, 0.001, 0.3 + 0.35 * i);
  for (const f of [1310, 2150, 3420]) {
    const bp = biquad(k, 'bandpass', f * o.pitch * jitter(0.05), 14);
    chain(metal, bp, ring);
  }
  ring.connect(out);
  chain(noise(k, t, 0.05), envGain(k, t, 1, 0.001, 0.03), metal);
  return 0.8;
}

function glass(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  const i = Math.max(0.2, o.intensity);
  const v = o.volume;
  const shards = Math.round(10 + 12 * i);
  for (let s = 0; s < shards; s++) {
    const tt = t + Math.random() * 0.2;
    tone(k, out, tt, 'sine', 2800 + Math.random() * 5200, 0.05 * v, 0.001, 0.05 + Math.random() * 0.3);
  }
  noiseHit(k, out, t, 'highpass', 3500, 0.7, 0.5 * i * v, 0.001, 0.12);
  return 0.7;
}

function punch(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  thump(k, out, t, 125 * o.pitch, 58, 0.06, 0.75 * o.volume);
  noiseHit(k, out, t, 'bandpass', 900, 1, 0.45 * o.volume, 0.001, 0.05);
  return 0.2;
}

function splash(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  const i = Math.max(0.2, o.intensity);
  const f = noiseHit(k, out, t, 'bandpass', 500, 0.7, 0.7 * i * o.volume, 0.006, 0.45 + 0.3 * i);
  f.frequency.exponentialRampToValueAtTime(2200, t + 0.25);
  thump(k, out, t, 75, 40, 0.1, 0.4 * i * o.volume);
  return 0.9;
}

function door(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  noiseHit(k, out, t, 'highpass', 3000, 1, 0.35 * o.volume, 0.0005, 0.012);
  thump(k, out, t + 0.05, 85 * o.pitch, 55, 0.09, 0.6 * o.volume);
  noiseHit(k, out, t + 0.05, 'lowpass', 700, 0.7, 0.25 * o.volume, 0.002, 0.08);
  return 0.35;
}

function carDoor(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  thump(k, out, t, 68 * o.pitch, 44, 0.1, 0.9 * o.volume);
  noiseHit(k, out, t, 'lowpass', 900, 0.7, 0.45 * o.volume, 0.002, 0.08);
  noiseHit(k, out, t + 0.03, 'bandpass', 3400, 4, 0.4 * o.volume, 0.0005, 0.012);
  return 0.35;
}

function pickup(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  const tn = tone(k, out, t, 'triangle', 660 * o.pitch, 0.22 * o.volume, 0.004, 0.12);
  tn.frequency.exponentialRampToValueAtTime(990 * o.pitch, t + 0.08);
  return 0.2;
}

function reload(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  noiseHit(k, out, t, 'bandpass', 3200, 6, 0.5 * o.volume, 0.0005, 0.03);
  noiseHit(k, out, t + 0.18, 'bandpass', 1800, 2, 0.25 * o.volume, 0.01, 0.08);
  noiseHit(k, out, t + 0.42, 'bandpass', 2600, 8, 0.6 * o.volume, 0.0005, 0.03);
  return 0.6;
}

function emptyClick(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  noiseHit(k, out, t, 'bandpass', 3000, 9, 0.5 * o.volume, 0.0005, 0.02);
  return 0.1;
}

// Interface sounds: soft, short, tonal. They sit on the UI bus, never spatialised.
const note = (k: SynthKit, out: AudioNode, t: number, f: number, peak: number, decay: number, type: OscillatorType = 'triangle') => tone(k, out, t, type, f, peak, 0.004, decay);

function uiMove(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  note(k, out, t, 1900, 0.06 * o.volume, 0.035, 'sine');
  return 0.08;
}
function uiSelect(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  note(k, out, t, 880, 0.1 * o.volume, 0.06);
  note(k, out, t + 0.055, 1320, 0.1 * o.volume, 0.09);
  return 0.2;
}
function uiBack(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  note(k, out, t, 1320, 0.09 * o.volume, 0.06);
  note(k, out, t + 0.055, 880, 0.09 * o.volume, 0.09);
  return 0.2;
}
function notify(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  note(k, out, t, 1318.5, 0.09 * o.volume, 0.22);
  note(k, out, t + 0.07, 1975.5, 0.07 * o.volume, 0.3);
  return 0.45;
}
function money(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  noiseHit(k, out, t, 'highpass', 4200, 1, 0.2 * o.volume, 0.0005, 0.02);
  note(k, out, t + 0.03, 2093, 0.1 * o.volume, 0.35, 'sine');
  note(k, out, t + 0.03, 2637, 0.08 * o.volume, 0.35, 'sine');
  note(k, out, t + 0.09, 3136, 0.06 * o.volume, 0.3, 'sine');
  return 0.5;
}
function checkpoint(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  note(k, out, t, 1568, 0.14 * o.volume, 0.25, 'sine');
  note(k, out, t, 2349, 0.06 * o.volume, 0.2, 'sine');
  return 0.35;
}
function missionPassed(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  const lp = biquad(k, 'lowpass', 3200);
  lp.connect(out);
  [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => note(k, lp, t + i * 0.09, f, 0.14 * o.volume, 0.25));
  for (const f of [261.63, 523.25, 659.25, 783.99, 1046.5]) tone(k, lp, t + 0.4, 'triangle', f, 0.06 * o.volume, 0.02, 1.5);
  return 2.1;
}
function missionFailed(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  const lp = biquad(k, 'lowpass', 1200);
  lp.connect(out);
  [392, 329.63, 261.63].forEach((f, i) => tone(k, lp, t + i * 0.22, 'sawtooth', f, 0.1 * o.volume, 0.01, 0.5));
  tone(k, lp, t + 0.66, 'sawtooth', 130.81, 0.08 * o.volume, 0.02, 1.0);
  return 1.8;
}
function wantedUp(k: SynthKit, out: AudioNode, t: number, o: Resolved): number {
  for (const [dt, base] of [[0, 220], [0.18, 246.94]] as const) {
    const lp = biquad(k, 'lowpass', 600, 2);
    lp.frequency.setValueAtTime(600, t + dt);
    lp.frequency.exponentialRampToValueAtTime(2400, t + dt + 0.25);
    lp.connect(out);
    tone(k, lp, t + dt, 'sawtooth', base, 0.09 * o.volume, 0.008, 0.32);
    tone(k, lp, t + dt, 'sawtooth', base * Math.SQRT2, 0.07 * o.volume, 0.008, 0.32);
  }
  return 0.7;
}

export type Recipe = (k: SynthKit, out: AudioNode, t: number, o: Resolved) => number;

export const RECIPES: Record<SoundId, Recipe> = {
  footstep, land, punch, splash, door, car_door: carDoor, impact, glass, pickup,
  gunshot_pistol: gunshot('gunshot_pistol'), gunshot_smg: gunshot('gunshot_smg'), gunshot_rifle: gunshot('gunshot_rifle'), gunshot_shotgun: gunshot('gunshot_shotgun'),
  reload, empty_click: emptyClick, explosion, thunder,
  ui_move: uiMove, ui_select: uiSelect, ui_back: uiBack, notify, money, checkpoint, mission_passed: missionPassed, mission_failed: missionFailed, wanted_up: wantedUp,
};

/** How each sound is mixed: bus, audible range and how much it excites the reverb. */
export const SOUND_MIX: Record<SoundId, { bus: 'world' | 'ui'; ref: number; max: number; reverb: number }> = {
  footstep: { bus: 'world', ref: 2, max: 45, reverb: 0.05 },
  land: { bus: 'world', ref: 3, max: 60, reverb: 0.08 },
  punch: { bus: 'world', ref: 3, max: 60, reverb: 0.08 },
  splash: { bus: 'world', ref: 5, max: 120, reverb: 0.1 },
  door: { bus: 'world', ref: 3, max: 60, reverb: 0.15 },
  car_door: { bus: 'world', ref: 4, max: 80, reverb: 0.12 },
  impact: { bus: 'world', ref: 8, max: 260, reverb: 0.2 },
  glass: { bus: 'world', ref: 6, max: 160, reverb: 0.2 },
  pickup: { bus: 'world', ref: 2, max: 30, reverb: 0.02 },
  gunshot_pistol: { bus: 'world', ref: 14, max: 700, reverb: 0.45 },
  gunshot_smg: { bus: 'world', ref: 12, max: 600, reverb: 0.4 },
  gunshot_rifle: { bus: 'world', ref: 18, max: 1100, reverb: 0.5 },
  gunshot_shotgun: { bus: 'world', ref: 16, max: 800, reverb: 0.5 },
  reload: { bus: 'world', ref: 1.5, max: 25, reverb: 0.03 },
  empty_click: { bus: 'world', ref: 1.5, max: 20, reverb: 0.02 },
  explosion: { bus: 'world', ref: 40, max: 2500, reverb: 0.7 },
  // Thunder carries across the island: placed at a strike, it falls off as 1100 / distance,
  // the same curve the weather uses for strikes too far away to place.
  thunder: { bus: 'world', ref: 1100, max: 30000, reverb: 0.8 },
  ui_move: { bus: 'ui', ref: 1, max: 1, reverb: 0 },
  ui_select: { bus: 'ui', ref: 1, max: 1, reverb: 0 },
  ui_back: { bus: 'ui', ref: 1, max: 1, reverb: 0 },
  notify: { bus: 'ui', ref: 1, max: 1, reverb: 0 },
  money: { bus: 'ui', ref: 1, max: 1, reverb: 0 },
  checkpoint: { bus: 'ui', ref: 1, max: 1, reverb: 0 },
  mission_passed: { bus: 'ui', ref: 1, max: 1, reverb: 0 },
  mission_failed: { bus: 'ui', ref: 1, max: 1, reverb: 0 },
  wanted_up: { bus: 'ui', ref: 1, max: 1, reverb: 0 },
};

// --- ambient one-shots (placed in 3D by the ambience director) -------------------------------

export function carHorn(k: SynthKit, out: AudioNode, t: number, v: number): number {
  const dur = 0.25 + Math.random() * 0.45;
  const lp = biquad(k, 'lowpass', 2200);
  const sh = shaper(k);
  const g = k.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.25 * v, t + 0.015);
  g.gain.setValueAtTime(0.25 * v, t + dur);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.06);
  chain(lp, sh, g, out);
  const base = 380 + Math.random() * 120;
  osc(k, 'square', base, t, dur + 0.1).connect(lp);
  osc(k, 'square', base * 1.26, t, dur + 0.1).connect(lp);
  return dur + 0.2;
}

export function dogBark(k: SynthKit, out: AudioNode, t: number, v: number): number {
  const barks = 1 + Math.floor(Math.random() * 3);
  const base = 330 + Math.random() * 220;
  for (let i = 0; i < barks; i++) {
    const tt = t + i * (0.28 + Math.random() * 0.12);
    const bp = biquad(k, 'bandpass', 900, 2.2);
    const g = envGain(k, tt, 0.3 * v, 0.008, 0.11);
    chain(bp, g, out);
    const o = osc(k, 'sawtooth', base, tt, 0.14);
    o.frequency.exponentialRampToValueAtTime(base * 0.62, tt + 0.12);
    o.connect(bp);
    chain(noise(k, tt, 0.1), envGain(k, tt, 0.12 * v, 0.004, 0.06), bp);
  }
  return barks * 0.4 + 0.2;
}

export function birdSong(k: SynthKit, out: AudioNode, t: number, v: number): number {
  const notes = 3 + Math.floor(Math.random() * 5);
  const base = 2300 + Math.random() * 1800;
  let tt = t;
  for (let i = 0; i < notes; i++) {
    const d = 0.05 + Math.random() * 0.08;
    const o = osc(k, 'sine', base * jitter(0.15), tt, d);
    o.frequency.exponentialRampToValueAtTime(base * jitter(0.35), tt + d);
    chain(o, envGain(k, tt, 0.06 * v, 0.006, d), out);
    tt += d + 0.03 + Math.random() * 0.07;
  }
  return tt - t + 0.1;
}

export function gullCall(k: SynthKit, out: AudioNode, t: number, v: number): number {
  const calls = 1 + Math.floor(Math.random() * 3);
  for (let i = 0; i < calls; i++) {
    const tt = t + i * 0.32;
    const bp = biquad(k, 'bandpass', 1700, 1.4);
    chain(bp, envGain(k, tt, 0.14 * v, 0.03, 0.22), out);
    const o = osc(k, 'sawtooth', 1150 * jitter(0.06), tt, 0.28);
    o.frequency.exponentialRampToValueAtTime(760, tt + 0.25);
    o.connect(bp);
  }
  return calls * 0.32 + 0.3;
}

export function distantSiren(k: SynthKit, out: AudioNode, t: number, v: number): number {
  const dur = 5 + Math.random() * 5;
  const o = osc(k, 'square', 1000, t, dur);
  const lfo = osc(k, 'sine', 0.2 + Math.random() * 0.08, t, dur);
  const depth = k.ctx.createGain();
  depth.gain.value = 380;
  chain(lfo, depth);
  depth.connect(o.frequency);
  const g = k.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.12 * v, t + 1.5);
  g.gain.setValueAtTime(0.12 * v, t + dur - 2);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  chain(o, biquad(k, 'lowpass', 1300), g, out);
  return dur + 0.2;
}

export function shipHorn(k: SynthKit, out: AudioNode, t: number, v: number): number {
  const dur = 2 + Math.random() * 1.5;
  const lp = biquad(k, 'lowpass', 420);
  const g = k.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.35 * v, t + 0.25);
  g.gain.setValueAtTime(0.35 * v, t + dur);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.8);
  chain(lp, g, out);
  osc(k, 'sawtooth', 72, t, dur + 1).connect(lp);
  osc(k, 'sawtooth', 108.5, t, dur + 1).connect(lp);
  return dur + 1;
}

export function jetPass(k: SynthKit, out: AudioNode, t: number, v: number): number {
  const dur = 9;
  const bp = biquad(k, 'bandpass', 900, 0.6);
  bp.frequency.setValueAtTime(900, t);
  bp.frequency.exponentialRampToValueAtTime(220, t + dur);
  const g = k.ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.4 * v, t + dur * 0.45);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  chain(noise(k, t, dur, 0.8), bp, g, out);
  return dur + 0.2;
}

export function metalClank(k: SynthKit, out: AudioNode, t: number, v: number): number {
  const ring = envGain(k, t, 0.25 * v, 0.001, 0.5);
  for (const f of [420, 1130, 1870, 2990]) {
    const bp = biquad(k, 'bandpass', f * jitter(0.1), 18);
    chain(noise(k, t, 0.04), envGain(k, t, 1, 0.0005, 0.03), bp, ring);
  }
  ring.connect(out);
  return 0.7;
}

export function frogCroak(k: SynthKit, out: AudioNode, t: number, v: number): number {
  const n = 2 + Math.floor(Math.random() * 4);
  for (let i = 0; i < n; i++) {
    const tt = t + i * 0.16;
    const o = osc(k, 'square', 140 + Math.random() * 60, tt, 0.1);
    const am = osc(k, 'square', 38, tt, 0.1);
    const g = envGain(k, tt, 0.1 * v, 0.01, 0.08);
    const amg = k.ctx.createGain();
    amg.gain.value = 0.5;
    am.connect(amg.gain);
    chain(o, biquad(k, 'bandpass', 600, 3), amg, g, out);
  }
  return n * 0.16 + 0.2;
}

export function owlHoot(k: SynthKit, out: AudioNode, t: number, v: number): number {
  for (const [dt, d] of [[0, 0.35], [0.55, 0.18], [0.8, 0.5]] as const) {
    const o = osc(k, 'sine', 390, t + dt, d);
    o.frequency.exponentialRampToValueAtTime(350, t + dt + d);
    chain(o, envGain(k, t + dt, 0.1 * v, 0.06, d), out);
  }
  return 1.5;
}

export const AMBIENT_EVENTS = { carHorn, dogBark, birdSong, gullCall, distantSiren, shipHorn, jetPass, metalClank, frogCroak, owlHoot };
export type AmbientEvent = keyof typeof AMBIENT_EVENTS;
