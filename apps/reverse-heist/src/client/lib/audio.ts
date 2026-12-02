// Procedural sound: every effect is synthesized with WebAudio at runtime, so
// the game ships no audio files. The context starts on the first user gesture
// (browsers block audio before that).

import type { Settings } from "./store";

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
  private settings: Pick<Settings, "master" | "sfx" | "ambience" | "muted"> = { master: 0.8, sfx: 0.8, ambience: 0.5, muted: false };
  private lastPlay = new Map<Sfx, number>();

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
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.apply();
  }

  configure(s: Pick<Settings, "master" | "sfx" | "ambience" | "muted">) {
    this.settings = s;
    this.apply();
  }

  private apply() {
    if (!this.ctx || !this.master || !this.sfxBus || !this.ambBus) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.settings.muted ? 0 : this.settings.master, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(this.settings.sfx, t, 0.05);
    this.ambBus.gain.setTargetAtTime(this.settings.ambience * 0.6, t, 0.2);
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

  stopAll() {
    this.siren(false);
    this.police(false);
    this.ambience(false);
  }
}

export const audio = new AudioEngine();
