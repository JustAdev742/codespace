import type { AcousticSpace, Vec3Like } from '../core/contracts';
import type { Archetype } from '../../shared/world/spec';
import { AMBIENT_EVENTS, type AmbientEvent, type SynthKit } from './synth';

/**
 * The city's sound bed. Continuous layers (traffic, crowd, surf, wind, rain, insects,
 * industry, water, room tone) are crossfaded from what the listener's surroundings are —
 * district archetype and density, distance to the coast, altitude, hour and weather — and
 * an event director scatters positioned one-shots around the listener (horns, dogs, birds,
 * gulls, distant sirens, ship horns, jets, clanks, frogs, owls) at context-dependent rates.
 */

export interface AmbienceInputs {
  x: number;
  y: number;
  z: number;
  /** Ground height under the listener (m). */
  ground: number;
  archetype: Archetype | 'ocean';
  density: number;
  /** Signed distance to the coastline: positive on land. */
  coast: number;
  /** Inland water (lake, reservoir, harbor basin) within earshot. */
  waterNear: boolean;
  hour: number;
  weather: string;
  space: AcousticSpace;
}

export type LayerId = 'traffic' | 'crowd' | 'surf' | 'wind' | 'rain' | 'insects' | 'industry' | 'water' | 'room';

/** Creates a temporary positioned input for an event; release() frees it after the sound ends. */
export type PlaceFn = (pos: Vec3Like, ref: number, max: number, reverb: number) => { input: AudioNode; release(afterS: number): void };

const URBAN: ReadonlySet<string> = new Set(['cbd', 'premium_commercial', 'uptown', 'urban_mixed', 'urban_dense', 'civic_medical']);
const SUBURB: ReadonlySet<string> = new Set(['suburban', 'upscale_residential', 'hillside_estates', 'luxury_estates', 'park_neighbourhood']);
const WILD: ReadonlySet<string> = new Set(['mountain', 'highlands', 'rural_valley', 'wetlands']);
const INDUSTRY: ReadonlySet<string> = new Set(['industrial', 'port']);
const COASTAL: ReadonlySet<string> = new Set(['beachfront', 'marina']);

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (e0: number, e1: number, v: number) => {
  const t = clamp01((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/** 0 at night, 1 in full day, with dawn 5–7 and dusk 19–21. */
export function daylight(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  return smooth(5, 7, h) * (1 - smooth(19, 21, h));
}

export function rushHour(hour: number): number {
  const bump = (c: number) => Math.exp(-((hour - c) ** 2) / 1.2);
  return Math.max(bump(8.3), bump(17.6));
}

/** Target level of every layer for the given surroundings (pure; unit-tested). */
export function layerTargets(i: AmbienceInputs): Record<LayerId, number> {
  const day = daylight(i.hour);
  const night = 1 - day;
  const rush = rushHour(i.hour);
  const a = i.archetype;
  const urban = URBAN.has(a), suburb = SUBURB.has(a), wild = WILD.has(a), industry = INDUSTRY.has(a), coastal = COASTAL.has(a);
  const altitude = Math.max(0, i.y - i.ground);
  const altFade = 1 - smooth(40, 400, altitude);
  const raining = i.weather === 'rain' || i.weather === 'storm';
  const rain = i.weather === 'storm' ? 1 : i.weather === 'rain' ? 0.75 : 0;

  const trafficBase = urban ? 0.55 + 0.45 * i.density : suburb ? 0.12 + 0.3 * i.density : industry ? 0.35 : coastal ? 0.28 : a === 'airport' ? 0.3 : a === 'ocean' ? 0 : 0.05;
  const traffic = trafficBase * (0.3 + 0.55 * day + 0.3 * rush) * altFade;
  const crowd = (urban && i.density > 0.5 ? (i.density - 0.5) * 2 * (0.25 + 0.75 * daylight(i.hour - 2)) : coastal ? 0.25 * day : 0) * altFade * (raining ? 0.4 : 1);
  const surfNear = i.coast < 0 ? 1 - smooth(600, 2500, -i.coast) * 0.6 : 1 - smooth(20, 380, i.coast);
  const surf = clamp01(surfNear * (a === 'beachfront' ? 1 : a === 'marina' || a === 'port' ? 0.45 : 0.8));
  const wind = clamp01(smooth(60, 700, altitude) * 0.8 + (i.weather === 'storm' ? 0.6 : i.weather === 'rain' ? 0.25 : i.weather === 'overcast' ? 0.15 : 0.05) + (i.coast < 120 ? 0.12 : 0));
  const insects = night * (suburb || wild ? 0.7 : coastal ? 0.3 : urban ? 0.12 : 0.2) * (raining ? 0.15 : 1) * (i.weather === 'fog' ? 0.6 : 1);
  const industryHum = (industry ? 0.75 : a === 'airport' ? 0.35 : 0) * altFade;
  const water = i.waterNear ? 0.5 : 0;

  const out: Record<LayerId, number> = { traffic, crowd, surf, wind, rain, insects, industry: industryHum, water, room: 0 };
  if (i.space === 'interior') {
    for (const k of Object.keys(out) as LayerId[]) out[k] *= 0.2;
    out.room = 0.5;
  } else if (i.space === 'tunnel') {
    out.traffic = Math.max(out.traffic, 0.6);
    out.wind = out.rain = out.insects = out.surf = 0;
  } else if (i.space === 'underwater') {
    for (const k of Object.keys(out) as LayerId[]) out[k] = 0;
    out.water = 0.9;
  }
  return out;
}

/** Events per minute for each ambient one-shot (pure; unit-tested). */
export function eventRates(i: AmbienceInputs): Record<AmbientEvent, number> {
  const day = daylight(i.hour);
  const night = 1 - day;
  const a = i.archetype;
  const urban = URBAN.has(a), suburb = SUBURB.has(a), wild = WILD.has(a), industry = INDUSTRY.has(a), coastal = COASTAL.has(a);
  const raining = i.weather === 'rain' || i.weather === 'storm';
  const outdoors = i.space === 'outdoor' ? 1 : i.space === 'interior' ? 0.25 : 0;
  const nearCoast = i.coast < 280;
  return {
    carHorn: outdoors * (urban ? 0.5 + 2.5 * i.density : suburb ? 0.3 : industry ? 0.6 : 0.1) * (0.3 + 0.7 * day),
    distantSiren: outdoors * (urban ? 0.15 + 0.5 * i.density : 0.05) * (1 + 0.5 * night),
    dogBark: outdoors * (suburb ? 1 + 0.6 * night : wild ? 0.25 : urban ? 0.1 : 0),
    birdSong: outdoors * day * (suburb ? 3 : wild ? 4 : coastal ? 1 : urban ? 0.6 : 0.5) * (raining ? 0.2 : 1),
    gullCall: outdoors * (nearCoast ? 3 * (0.3 + 0.7 * day) : 0),
    shipHorn: outdoors * (a === 'port' || (industry && nearCoast) || a === 'marina' ? 0.5 : 0),
    jetPass: outdoors * (a === 'airport' ? 0.8 : 0),
    metalClank: outdoors * (industry ? 2.5 : 0) * (0.4 + 0.6 * day),
    frogCroak: outdoors * (a === 'wetlands' ? (night ? 6 * night + 1 : 1) : 0),
    owlHoot: outdoors * (wild || a === 'hillside_estates' ? 0.6 * night : 0),
  };
}

const EVENT_PLACE: Record<AmbientEvent, { near: number; far: number; up: [number, number]; ref: number; max: number; reverb: number; volume: number }> = {
  carHorn: { near: 50, far: 260, up: [0, 2], ref: 10, max: 600, reverb: 0.35, volume: 0.8 },
  distantSiren: { near: 300, far: 900, up: [0, 5], ref: 40, max: 2000, reverb: 0.5, volume: 0.9 },
  dogBark: { near: 30, far: 200, up: [0, 1], ref: 8, max: 400, reverb: 0.3, volume: 0.8 },
  birdSong: { near: 12, far: 60, up: [6, 18], ref: 5, max: 120, reverb: 0.12, volume: 0.9 },
  gullCall: { near: 25, far: 140, up: [10, 35], ref: 10, max: 300, reverb: 0.15, volume: 0.9 },
  shipHorn: { near: 500, far: 1500, up: [10, 20], ref: 120, max: 5000, reverb: 0.6, volume: 1 },
  jetPass: { near: 700, far: 2200, up: [150, 600], ref: 200, max: 6000, reverb: 0.3, volume: 1 },
  metalClank: { near: 40, far: 240, up: [0, 8], ref: 12, max: 500, reverb: 0.45, volume: 0.9 },
  frogCroak: { near: 8, far: 45, up: [0, 0.5], ref: 4, max: 90, reverb: 0.1, volume: 0.8 },
  owlHoot: { near: 30, far: 160, up: [6, 20], ref: 15, max: 400, reverb: 0.3, volume: 0.8 },
};

interface Layer {
  gain: GainNode;
  level: number;
}

export class Ambience {
  readonly layers: Record<LayerId, Layer>;
  readonly #k: SynthKit;
  readonly #place: PlaceFn;
  #surfGain!: GainNode;
  #gust!: { gain: GainNode; bp: BiquadFilterNode };
  #trafficSwell!: GainNode;
  #nextWave = 0;
  #nextGust = 0;
  #nextSwell = 0;
  /** Running count of fired events, for the debug readout. */
  readonly fired: Record<string, number> = {};

  constructor(k: SynthKit, out: AudioNode, place: PlaceFn) {
    this.#k = k;
    this.#place = place;
    const mk = (): Layer => {
      const gain = k.ctx.createGain();
      gain.gain.value = 0;
      gain.connect(out);
      return { gain, level: 0 };
    };
    this.layers = { traffic: mk(), crowd: mk(), surf: mk(), wind: mk(), rain: mk(), insects: mk(), industry: mk(), water: mk(), room: mk() };
    this.#build();
  }

  #noise(rate = 1): AudioBufferSourceNode {
    const n = this.#k.ctx.createBufferSource();
    n.buffer = this.#k.noise;
    n.loop = true;
    n.playbackRate.value = rate;
    n.start(this.#k.ctx.currentTime, Math.random() * 1.5);
    return n;
  }

  #filter(type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode {
    const f = this.#k.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  #gain(v: number): GainNode {
    const g = this.#k.ctx.createGain();
    g.gain.value = v;
    return g;
  }

  #osc(type: OscillatorType, freq: number): OscillatorNode {
    const o = this.#k.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.start();
    return o;
  }

  /** gain = offset + depth·lfo(hz) */
  #lfoGain(offset: number, depth: number, hz: number, type: OscillatorType = 'sine'): GainNode {
    const g = this.#gain(offset);
    const d = this.#gain(depth);
    this.#osc(type, hz).connect(d);
    d.connect(g.gain);
    return g;
  }

  #build(): void {
    const L = this.layers;
    // Traffic: low rumble plus tyre hiss, with slow swells as cars pass.
    this.#trafficSwell = this.#gain(1);
    this.#trafficSwell.connect(L.traffic.gain);
    this.#noise(0.6).connect(this.#filter('lowpass', 300)).connect(this.#trafficSwell);
    this.#noise().connect(this.#filter('bandpass', 1100, 0.6)).connect(this.#gain(0.15)).connect(this.#trafficSwell);
    // Crowd: two formant bands with a babble flutter.
    const babble = this.#lfoGain(0.7, 0.15, 4.1);
    const babble2 = this.#lfoGain(1, 0.15, 6.7);
    babble.connect(babble2).connect(L.crowd.gain);
    this.#noise().connect(this.#filter('bandpass', 550, 0.8)).connect(babble);
    this.#noise().connect(this.#filter('bandpass', 1400, 1.2)).connect(this.#gain(0.5)).connect(babble);
    // Surf: band-limited noise shaped into waves by a scheduled envelope.
    this.#surfGain = this.#gain(0.3);
    this.#surfGain.connect(L.surf.gain);
    this.#noise(0.8).connect(this.#filter('highpass', 150)).connect(this.#filter('lowpass', 1400)).connect(this.#surfGain);
    this.#noise().connect(this.#filter('highpass', 2500)).connect(this.#gain(0.18)).connect(this.#surfGain);
    // Wind: wandering band-pass with gusts.
    const bp = this.#filter('bandpass', 420, 0.9);
    const gust = this.#gain(0.8);
    this.#noise(0.5).connect(bp).connect(gust).connect(L.wind.gain);
    this.#gust = { gain: gust, bp };
    // Rain: hiss plus a droplet band.
    this.#noise().connect(this.#filter('highpass', 1000)).connect(this.#filter('lowpass', 7500)).connect(L.rain.gain);
    this.#noise().connect(this.#filter('bandpass', 3800, 2)).connect(this.#gain(0.3)).connect(L.rain.gain);
    // Insects: three crickets, pulse-gated in chirp groups, spread in stereo.
    [
      [4300, 2.1, -0.6],
      [4720, 1.7, 0.15],
      [5150, 2.6, 0.7],
    ].forEach(([hz, group, pan]) => {
      const pulse = this.#lfoGain(0.5, 0.5, 28 + Math.random() * 6, 'square');
      const chirps = this.#lfoGain(0.5, 0.5, group!, 'square');
      const panner = this.#k.ctx.createStereoPanner();
      panner.pan.value = pan!;
      this.#osc('sine', hz!).connect(pulse).connect(chirps).connect(this.#gain(0.12)).connect(panner).connect(L.insects.gain);
    });
    // Industry: mains hum and machinery rumble.
    this.#osc('sine', 50).connect(this.#gain(0.25)).connect(L.industry.gain);
    this.#osc('sine', 100).connect(this.#gain(0.12)).connect(L.industry.gain);
    this.#noise(0.5).connect(this.#filter('lowpass', 180)).connect(this.#gain(0.6)).connect(L.industry.gain);
    // Water lapping.
    this.#noise(0.7).connect(this.#filter('lowpass', 500)).connect(this.#lfoGain(0.5, 0.45, 0.55)).connect(L.water.gain);
    // Room tone for interiors.
    this.#noise(0.5).connect(this.#filter('lowpass', 220)).connect(this.#gain(0.4)).connect(L.room.gain);
  }

  update(dt: number, inputs: AmbienceInputs, listener: Vec3Like): void {
    const t = this.#k.ctx.currentTime;
    const targets = layerTargets(inputs);
    for (const id of Object.keys(targets) as LayerId[]) {
      const layer = this.layers[id];
      layer.level = targets[id];
      layer.gain.gain.setTargetAtTime(targets[id], t, 1.2);
    }
    if (t >= this.#nextWave) {
      const period = 6 + Math.random() * 5;
      this.#surfGain.gain.setTargetAtTime(0.9 + Math.random() * 0.3, t, 0.9);
      this.#surfGain.gain.setTargetAtTime(0.22, t + 2.4, 1.7);
      this.#nextWave = t + period;
    }
    if (t >= this.#nextGust) {
      this.#gust.gain.gain.setTargetAtTime(0.5 + Math.random() * 0.6, t, 0.8);
      this.#gust.bp.frequency.setTargetAtTime(250 + Math.random() * 450, t, 1.2);
      this.#nextGust = t + 2 + Math.random() * 3;
    }
    if (t >= this.#nextSwell) {
      this.#trafficSwell.gain.setTargetAtTime(0.75 + Math.random() * 0.45, t, 0.9);
      this.#nextSwell = t + 2.5 + Math.random() * 3.5;
    }
    // Poisson event director.
    const rates = eventRates(inputs);
    for (const id of Object.keys(rates) as AmbientEvent[]) {
      const p = (rates[id] / 60) * dt;
      if (p > 0 && Math.random() < p) this.fire(id, listener);
    }
  }

  /** Fire one ambient event somewhere plausible around the listener. */
  fire(id: AmbientEvent, listener: Vec3Like): void {
    const pl = EVENT_PLACE[id];
    const ang = Math.random() * Math.PI * 2;
    const dist = pl.near + Math.random() * (pl.far - pl.near);
    const pos = { x: listener.x + Math.cos(ang) * dist, y: listener.y + pl.up[0] + Math.random() * (pl.up[1] - pl.up[0]), z: listener.z + Math.sin(ang) * dist };
    const slot = this.#place(pos, pl.ref, pl.max, pl.reverb);
    const dur = AMBIENT_EVENTS[id](this.#k, slot.input, this.#k.ctx.currentTime + 0.02, pl.volume);
    slot.release(dur + 0.3);
    this.fired[id] = (this.fired[id] ?? 0) + 1;
  }
}
