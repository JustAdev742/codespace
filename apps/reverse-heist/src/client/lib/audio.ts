// Procedural sound: every effect is synthesized with WebAudio at runtime, so
// the game ships no audio files. The context starts on the first user gesture
// (browsers block audio before that).

import type { Settings } from "./store";

type AudioSettings = Pick<Settings, "master" | "sfx" | "ambience" | "music" | "muted">;

export type Sfx =
  | "click"
  | "key"
  | "relay"
  | "static"
  | "alert"
  | "critical"
  | "notice"
  | "deny"
  | "radio"
  | "tag"
  | "shutter"
  | "boot"
  | "win"
  | "lose";

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private ambBus: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private ambNodes: AudioNode[] = [];
  private sirenNodes: { osc: OscillatorNode; gain: GainNode; lfo: OscillatorNode } | null = null;
  private policeNodes: { osc: OscillatorNode; gain: GainNode; lfo: OscillatorNode } | null = null;
  private settings: AudioSettings = { master: 0.8, sfx: 0.8, ambience: 0.5, music: 0.5, muted: false };
  private lastPlay = new Map<Sfx, number>();
  private musicBus: GainNode | null = null;
  private score: Score | null = null;

  /** Must be called from a user gesture. Safe to call repeatedly. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.sfxBus = ctx.createGain();
    this.sfxBus.connect(this.master);
    this.ambBus = ctx.createGain();
    this.ambBus.connect(this.master);
    this.musicBus = ctx.createGain();
    this.musicBus.connect(this.master);
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.apply();
    if (new URLSearchParams(window.location.search).has("debug")) (window as unknown as { __heistAudio: unknown }).__heistAudio = this;
  }

  configure(s: AudioSettings) {
    this.settings = s;
    this.apply();
  }

  private apply() {
    if (!this.ctx || !this.master || !this.sfxBus || !this.ambBus || !this.musicBus) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.settings.muted ? 0 : this.settings.master, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(this.settings.sfx, t, 0.05);
    this.ambBus.gain.setTargetAtTime(this.settings.ambience * 0.6, t, 0.2);
    this.musicBus.gain.setTargetAtTime(this.settings.music * 0.55, t, 0.2);
  }

  private noiseSrc(): AudioBufferSourceNode | null {
    if (!this.ctx || !this.noise) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.loopStart = Math.random();
    return src;
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, at = 0, glideTo?: number) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + at;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.sfxBus!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private burst(dur: number, freq: number, q: number, vol: number, at = 0, sweepTo?: number) {
    const ctx = this.ctx!;
    const src = this.noiseSrc();
    if (!src) return;
    const t = ctx.currentTime + at;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.sfxBus!);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  play(name: Sfx) {
    if (!this.ctx || this.ctx.state !== "running") return;
    // de-duplicate bursts of identical sounds (e.g. many events in one tick)
    const now = performance.now();
    const minGap = name === "click" || name === "key" ? 25 : 90;
    if (now - (this.lastPlay.get(name) ?? 0) < minGap) return;
    this.lastPlay.set(name, now);
    switch (name) {
      case "click":
        this.burst(0.03, 3200, 2, 0.25);
        this.tone(1900, 0.025, "square", 0.03);
        break;
      case "key":
        this.burst(0.05, 1800, 1.5, 0.35);
        this.tone(140, 0.06, "sine", 0.12);
        break;
      case "relay":
        this.tone(95, 0.12, "sine", 0.35, 0, 60);
        this.burst(0.04, 2400, 3, 0.4);
        this.burst(0.05, 900, 2, 0.25, 0.07);
        break;
      case "static":
        this.burst(0.16, 5200, 0.6, 0.18, 0, 1800);
        break;
      case "notice":
        this.tone(880, 0.09, "sine", 0.08);
        break;
      case "alert":
        this.tone(1046, 0.11, "square", 0.05);
        this.tone(784, 0.14, "square", 0.05, 0.13);
        break;
      case "critical":
        for (let i = 0; i < 3; i++) this.tone(1320, 0.09, "square", 0.06, i * 0.14);
        break;
      case "deny":
        this.tone(220, 0.16, "sawtooth", 0.06);
        break;
      case "radio":
        this.burst(0.08, 1500, 1, 0.15);
        this.tone(2400, 0.04, "sine", 0.04, 0.06);
        break;
      case "tag":
        this.tone(660, 0.05, "triangle", 0.1);
        this.tone(990, 0.08, "triangle", 0.1, 0.06);
        break;
      case "shutter":
        this.burst(1.4, 300, 0.8, 0.25, 0, 180);
        this.tone(60, 1.3, "sawtooth", 0.05);
        break;
      case "boot":
        this.tone(50, 0.6, "sine", 0.2, 0, 120);
        this.burst(0.5, 6000, 0.5, 0.06, 0.1);
        break;
      case "win":
        [523, 659, 784].forEach((f, i) => this.tone(f, 0.5, "triangle", 0.08, i * 0.12));
        break;
      case "lose":
        [392, 330, 262].forEach((f, i) => this.tone(f, 0.55, "triangle", 0.08, i * 0.16));
        break;
    }
  }

  /** Control-room tone: fluorescent hum, HVAC hiss and a far-off city. */
  ambience(on: boolean) {
    if (!this.ctx || !this.ambBus) return;
    for (const n of this.ambNodes) {
      try {
        (n as AudioScheduledSourceNode).stop?.();
      } catch {
        /* already stopped */
      }
      n.disconnect();
    }
    this.ambNodes = [];
    if (!on) return;
    const ctx = this.ctx;
    const hum = ctx.createOscillator();
    hum.frequency.value = 60;
    const humG = ctx.createGain();
    humG.gain.value = 0.025;
    const hum2 = ctx.createOscillator();
    hum2.frequency.value = 120;
    hum2.type = "triangle";
    const hum2G = ctx.createGain();
    hum2G.gain.value = 0.01;
    hum.connect(humG).connect(this.ambBus);
    hum2.connect(hum2G).connect(this.ambBus);
    hum.start();
    hum2.start();
    const air = this.noiseSrc()!;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 420;
    const airG = ctx.createGain();
    airG.gain.value = 0.09;
    air.connect(lp).connect(airG).connect(this.ambBus);
    air.start();
    this.ambNodes.push(hum, humG, hum2, hum2G, air, lp, airG);
  }

  /** A building siren heard through the walls of the control room. */
  siren(on: boolean) {
    if (!this.ctx || !this.sfxBus) return;
    if (on && !this.sirenNodes) {
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      osc.type = "square";
      osc.frequency.value = 760;
      const lfo = ctx.createOscillator();
      lfo.type = "square";
      lfo.frequency.value = 2.2;
      const lfoG = ctx.createGain();
      lfoG.gain.value = 140;
      lfo.connect(lfoG).connect(osc.frequency);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 1100;
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      gain.gain.setTargetAtTime(0.035, ctx.currentTime, 0.2);
      osc.connect(lp).connect(gain).connect(this.sfxBus);
      osc.start();
      lfo.start();
      this.sirenNodes = { osc, gain, lfo };
    } else if (!on && this.sirenNodes) {
      const n = this.sirenNodes;
      this.sirenNodes = null;
      n.gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.15);
      setTimeout(() => {
        n.osc.stop();
        n.lfo.stop();
      }, 600);
    }
  }

  /** Police sirens approaching outside. */
  police(on: boolean) {
    if (!this.ctx || !this.ambBus) return;
    if (on && !this.policeNodes) {
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = 900;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.35;
      const lfoG = ctx.createGain();
      lfoG.gain.value = 280;
      lfo.connect(lfoG).connect(osc.frequency);
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      gain.gain.setTargetAtTime(0.05, ctx.currentTime, 3);
      osc.connect(gain).connect(this.ambBus);
      osc.start();
      lfo.start();
      this.policeNodes = { osc, gain, lfo };
    } else if (!on && this.policeNodes) {
      const n = this.policeNodes;
      this.policeNodes = null;
      n.gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.8);
      setTimeout(() => {
        n.osc.stop();
        n.lfo.stop();
      }, 3000);
    }
  }

  /**
   * The adaptive score. Pass the night's tension (0..1) as often as it
   * changes; null fades the music out. Layers come in as tension rises.
   */
  music(tension: number | null) {
    if (!this.ctx || !this.musicBus) return;
    if (tension === null) {
      this.score?.stop();
      this.score = null;
      return;
    }
    if (!this.score) this.score = new Score(this.ctx, this.musicBus, this.noise!);
    this.score.target = Math.max(0, Math.min(1, tension));
  }

  stopAll() {
    this.siren(false);
    this.police(false);
    this.ambience(false);
    this.music(null);
  }
}

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** One chord of the loop: sub bass, three pad voices, arpeggio tones. */
interface Chord {
  bass: number;
  pad: [number, number, number];
  arp: number[];
}

// D minor: i - VI - iv - V, voiced so the pad moves by step
const PROGRESSION: Chord[] = [
  { bass: 38, pad: [50, 53, 57], arp: [62, 65, 69, 74] },
  { bass: 34, pad: [50, 53, 58], arp: [58, 62, 65, 70] },
  { bass: 31, pad: [50, 55, 58], arp: [62, 67, 70, 74] },
  { bass: 33, pad: [49, 52, 57], arp: [61, 64, 69, 73] },
];
const BELLS = [74, 77, 79, 81, 84, 86];
const ARP_ORDER = [0, 1, 2, 1, 3, 2, 1, 2];

/**
 * A generative cue built from a few always-on voices (pad and sub) and notes
 * scheduled a little ahead of the audio clock: a heartbeat pulse, ticking
 * hats, an arpeggio and, when the building is quiet, sparse bells.
 */
class Score {
  target = 0;
  private level = 0;
  private band = 0;
  private out: GainNode;
  private padFilter: BiquadFilterNode;
  private padGain: GainNode;
  private padOscs: OscillatorNode[] = [];
  private sub: OscillatorNode;
  private subGain: GainNode;
  private delay: DelayNode;
  private send: GainNode;
  private timer: number;
  private nextStep: number;
  private step = 0;
  private lastTick: number;
  private stopped = false;

  constructor(
    private ctx: AudioContext,
    bus: GainNode,
    private noise: AudioBuffer,
  ) {
    const t = ctx.currentTime;
    this.out = ctx.createGain();
    this.out.gain.setValueAtTime(0.0001, t);
    this.out.gain.setTargetAtTime(1, t, 1.5);
    this.out.connect(bus);

    // echo for the plucked layers
    this.send = ctx.createGain();
    this.delay = ctx.createDelay(1);
    this.delay.delayTime.value = 0.43;
    const fb = ctx.createGain();
    fb.gain.value = 0.38;
    const damp = ctx.createBiquadFilter();
    damp.type = "lowpass";
    damp.frequency.value = 2000;
    this.send.connect(this.delay);
    this.delay.connect(damp).connect(fb).connect(this.delay);
    damp.connect(this.out);

    // pad: three voices, two slightly detuned saws each, through a lowpass
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = "lowpass";
    this.padFilter.frequency.value = 320;
    this.padFilter.Q.value = 0.7;
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0.05;
    this.padFilter.connect(this.padGain).connect(this.out);
    const first = PROGRESSION[0];
    for (const m of first.pad) {
      for (const cents of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = mtof(m);
        o.detune.value = cents;
        o.connect(this.padFilter);
        o.start(t);
        this.padOscs.push(o);
      }
    }
    this.sub = ctx.createOscillator();
    this.sub.type = "sine";
    this.sub.frequency.value = mtof(first.bass);
    this.subGain = ctx.createGain();
    this.subGain.gain.value = 0.05;
    this.sub.connect(this.subGain).connect(this.out);
    this.sub.start(t);

    this.nextStep = t + 0.1;
    this.lastTick = performance.now();
    this.timer = window.setInterval(() => this.tick(), 50);
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    window.clearInterval(this.timer);
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(0.0001, t, 0.6);
    window.setTimeout(() => {
      for (const o of this.padOscs) o.stop();
      this.sub.stop();
      this.out.disconnect();
    }, 3000);
  }

  private tick() {
    const now = performance.now();
    const dt = Math.min(1, (now - this.lastTick) / 1000);
    this.lastTick = now;
    // rise quickly, let the dread linger on the way down
    const tau = this.target > this.level ? 2.2 : 7;
    this.level += (this.target - this.level) * Math.min(1, dt / tau);
    const band = Math.floor(this.target * 4);
    if (band > this.band && this.target - this.level > 0.15) this.swell();
    this.band = band;

    const ctx = this.ctx;
    const k = this.level;
    const t = ctx.currentTime;
    this.padFilter.frequency.setTargetAtTime(300 + k * k * 1700, t, 0.8);
    this.padGain.gain.setTargetAtTime(0.045 + k * 0.035, t, 0.8);
    this.subGain.gain.setTargetAtTime(0.04 + k * 0.05, t, 0.8);

    // after a stall (background tab) skip ahead rather than play a burst
    if (this.nextStep < t) this.nextStep = t + 0.05;
    while (this.nextStep < t + 0.2) {
      this.playStep(this.step, this.nextStep, k);
      const bpm = 68 + k * 44;
      this.nextStep += 60 / bpm / 4;
      this.step++;
    }
  }

  private playStep(step: number, at: number, k: number) {
    const s = step % 16;
    const bar = Math.floor(step / 16);
    const barsPerChord = k > 0.6 ? 1 : 2;
    const chord = PROGRESSION[Math.floor(bar / barsPerChord) % PROGRESSION.length];
    if (s === 0 && bar % barsPerChord === 0) {
      chord.pad.forEach((m, i) => {
        for (const o of [this.padOscs[i * 2], this.padOscs[i * 2 + 1]]) o.frequency.setTargetAtTime(mtof(m), at, 0.35);
      });
      this.sub.frequency.setTargetAtTime(mtof(chord.bass), at, 0.2);
      if (k > 0.72) this.stab(chord, at);
    }
    // heartbeat: lub-dub, doubling up when it gets bad
    if (k > 0.26) {
      const pulse = Math.min(1, (k - 0.26) / 0.3);
      if (s === 0 || (k > 0.7 && s === 8)) this.thump(chord.bass, at, 0.5 * pulse);
      if (s === 3 || (k > 0.7 && s === 11)) this.thump(chord.bass, at, 0.3 * pulse);
    }
    if (k > 0.44) {
      const busy = k > 0.78;
      if (busy || s % 2 === 0) this.hat(at, (s % 4 === 2 ? 0.05 : 0.028) * Math.min(1, (k - 0.44) / 0.2));
    }
    if (k > 0.5) {
      const every = k > 0.8 ? 1 : 2;
      if (s % every === 0) {
        const i = ARP_ORDER[(step / every) % ARP_ORDER.length | 0];
        this.pluck(mtof(chord.arp[i]), at, 0.045 * Math.min(1, (k - 0.5) / 0.15), 0.22);
      }
    }
    // the quiet hours: a stray bell now and then
    if (k < 0.55 && s % 4 === 0 && Math.random() < 0.16 * (1 - k)) {
      const m = BELLS[Math.floor(Math.random() * BELLS.length)];
      this.bell(mtof(m), at, 0.035 * (1 - k * 0.8));
    }
  }

  private env(at: number, vol: number, attack: number, decay: number) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    return g;
  }

  private thump(bass: number, at: number, vol: number) {
    if (vol < 0.01) return;
    const o = this.ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(mtof(bass + 12) * 1.5, at);
    o.frequency.exponentialRampToValueAtTime(mtof(bass), at + 0.11);
    const g = this.env(at, vol, 0.006, 0.34);
    o.connect(g).connect(this.out);
    o.start(at);
    o.stop(at + 0.4);
  }

  private hat(at: number, vol: number) {
    if (vol < 0.005) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = "highpass";
    f.frequency.value = 7000;
    const g = this.env(at, vol, 0.002, 0.045);
    src.connect(f).connect(g).connect(this.out);
    src.start(at, Math.random() * 1.5);
    src.stop(at + 0.06);
  }

  private pluck(freq: number, at: number, vol: number, decay: number) {
    if (vol < 0.004) return;
    const o = this.ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = freq;
    const g = this.env(at, vol, 0.004, decay);
    o.connect(g);
    g.connect(this.out);
    g.connect(this.send);
    o.start(at);
    o.stop(at + decay + 0.02);
  }

  private bell(freq: number, at: number, vol: number) {
    const ctx = this.ctx;
    const g = this.env(at, vol, 0.01, 2.2);
    g.connect(this.out);
    g.connect(this.send);
    // a sine and an inharmonic partial make a soft struck-metal tone
    for (const [mult, v] of [
      [1, 1],
      [2.76, 0.25],
    ] as const) {
      const o = ctx.createOscillator();
      o.frequency.value = freq * mult;
      const pg = ctx.createGain();
      pg.gain.value = v;
      o.connect(pg).connect(g);
      o.start(at);
      o.stop(at + 2.3);
    }
  }

  private stab(chord: Chord, at: number) {
    const ctx = this.ctx;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(2400, at);
    f.frequency.exponentialRampToValueAtTime(400, at + 0.5);
    const g = this.env(at, 0.05, 0.01, 0.6);
    f.connect(g).connect(this.out);
    for (const m of chord.pad) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = mtof(m + 12);
      o.connect(f);
      o.start(at);
      o.stop(at + 0.65);
    }
  }

  /** A rising swell of filtered noise when the night takes a turn. */
  private swell() {
    const ctx = this.ctx;
    const at = ctx.currentTime + 0.02;
    const dur = 1.6;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(400, at);
    f.frequency.exponentialRampToValueAtTime(5200, at + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.06, at + dur * 0.9);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur + 0.08);
    src.connect(f).connect(g).connect(this.out);
    src.start(at, Math.random());
    src.stop(at + dur + 0.1);
  }
}

export const audio = new AudioEngine();
