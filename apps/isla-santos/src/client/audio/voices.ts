import type { EngineProfile, LoopId } from '../core/contracts';
import type { SynthKit } from './synth';

/**
 * Continuous voices: sirens, horn, tyre squeal, alarms, fire, and the vehicle engine
 * synthesiser. Each writes into an output node the audio system routes through a spatial
 * chain; the owner keeps it alive with set()/update() and ends it with stop().
 */

export interface LoopVoice {
  setPitch(p: number, t: number): void;
  stop(t: number): void;
}

function loopNoise(k: SynthKit, rate = 1): AudioBufferSourceNode {
  const n = k.ctx.createBufferSource();
  n.buffer = k.noise;
  n.loop = true;
  n.playbackRate.value = rate;
  n.start(k.ctx.currentTime, Math.random() * 1.5);
  return n;
}

function o(k: SynthKit, type: OscillatorType, freq: number): OscillatorNode {
  const n = k.ctx.createOscillator();
  n.type = type;
  n.frequency.value = freq;
  n.start();
  return n;
}

function f(k: SynthKit, type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode {
  const n = k.ctx.createBiquadFilter();
  n.type = type;
  n.frequency.value = freq;
  n.Q.value = q;
  return n;
}

function g(k: SynthKit, v: number): GainNode {
  const n = k.ctx.createGain();
  n.gain.value = v;
  return n;
}

function shaper(k: SynthKit): WaveShaperNode {
  const s = k.ctx.createWaveShaper();
  s.curve = k.softClip;
  return s;
}

function link(...nodes: AudioNode[]): void {
  for (let i = 0; i < nodes.length - 1; i++) nodes[i]!.connect(nodes[i + 1]!);
}

type Source = OscillatorNode | AudioBufferSourceNode;

function stopAll(sources: Source[], t: number): void {
  for (const s of sources) {
    try {
      s.stop(t);
    } catch {
      /* already stopped */
    }
  }
}

export function createLoop(k: SynthKit, id: LoopId, out: AudioNode): LoopVoice {
  const sources: Source[] = [];
  let pitchTargets: Array<{ param: AudioParam; base: number }> = [];
  const add = <T extends Source>(s: T) => (sources.push(s), s);

  switch (id) {
    case 'siren_wail':
    case 'siren_yelp': {
      const wail = id === 'siren_wail';
      const carrier = add(o(k, 'square', wail ? 1050 : 1100));
      const lfo = add(o(k, wail ? 'sine' : 'triangle', wail ? 0.23 : 3.3));
      const depth = g(k, wail ? 400 : 420);
      link(lfo, depth);
      depth.connect(carrier.frequency);
      link(carrier, f(k, 'lowpass', 2600), shaper(k), g(k, 0.28), out);
      pitchTargets = [{ param: carrier.frequency, base: carrier.frequency.value }];
      break;
    }
    case 'horn': {
      const lp = f(k, 'lowpass', 2400);
      link(lp, shaper(k), g(k, 0.3), out);
      const a = add(o(k, 'square', 405));
      const b = add(o(k, 'square', 510));
      a.connect(lp);
      b.connect(lp);
      pitchTargets = [{ param: a.frequency, base: 405 }, { param: b.frequency, base: 510 }];
      break;
    }
    case 'tyre_squeal': {
      const n = add(loopNoise(k));
      const sum = g(k, 0.35);
      const b1 = f(k, 'bandpass', 1700, 7);
      const b2 = f(k, 'bandpass', 2600, 9);
      n.connect(b1);
      n.connect(b2);
      b1.connect(sum);
      b2.connect(sum);
      sum.connect(out);
      pitchTargets = [{ param: b1.frequency, base: 1700 }, { param: b2.frequency, base: 2600 }];
      break;
    }
    case 'car_alarm': {
      const carrier = add(o(k, 'square', 1000));
      const lfo = add(o(k, 'square', 2.2));
      const depth = g(k, 220);
      link(lfo, depth);
      depth.connect(carrier.frequency);
      link(carrier, f(k, 'lowpass', 3500), g(k, 0.22), out);
      pitchTargets = [{ param: carrier.frequency, base: 1000 }];
      break;
    }
    case 'fire': {
      const roar = add(loopNoise(k, 0.6));
      link(roar, f(k, 'lowpass', 700), g(k, 0.4), out);
      const crackle = add(loopNoise(k));
      const am = g(k, 0.4);
      for (const hz of [6.3, 9.7]) {
        const l = add(o(k, 'sine', hz));
        const d = g(k, 0.3);
        link(l, d);
        d.connect(am.gain);
      }
      link(crackle, f(k, 'bandpass', 2800, 1.5), am, g(k, 0.3), out);
      break;
    }
  }
  return {
    setPitch(p, t) {
      for (const pt of pitchTargets) pt.param.setTargetAtTime(pt.base * p, t, 0.05);
    },
    stop(t) {
      stopAll(sources, t);
    },
  };
}

/** Firing frequency of a four-stroke engine: rpm/60 revolutions × cylinders/2 ignitions. */
export function firingHz(rpm: number, cylinders: number): number {
  return Math.max(6, (rpm / 60) * Math.max(1, cylinders) * 0.5);
}

/**
 * Vehicle engine synthesiser. Combustion engines are a saw/square/sub stack at the firing
 * frequency, driven harder into a soft clipper with load and opened up by a low-pass that
 * tracks rpm and throttle, plus intake noise; diesels add an injector clatter, electrics a
 * motor whine, turbines a whine plus rotor thump. Road and wind noise follow speed; tyre
 * squeal follows slip.
 */
export class EngineSynth {
  readonly #k: SynthKit;
  readonly #p: EngineProfile;
  readonly #sources: Source[] = [];
  readonly #osc: Array<{ node: OscillatorNode; mult: number }> = [];
  #drive: GainNode | null = null;
  #lp: BiquadFilterNode | null = null;
  #body: GainNode | null = null;
  #intake: { bp: BiquadFilterNode; gain: GainNode } | null = null;
  #clatter: { lfo: OscillatorNode } | null = null;
  #whine: Array<{ node: OscillatorNode; mult: number }> = [];
  #whineGain: GainNode | null = null;
  #rotor: { lfo: OscillatorNode; gain: GainNode } | null = null;
  readonly #road: GainNode;
  readonly #wind: GainNode;
  readonly #squeal: GainNode;

  constructor(k: SynthKit, profile: EngineProfile, out: AudioNode) {
    this.#k = k;
    this.#p = profile;
    // Engines are continuous and close to the camera: sit them below one-shots in the mix.
    const vol = (profile.volume ?? 1) * 0.55;
    const master = g(k, vol);
    master.connect(out);

    if (profile.kind === 'electric') {
      const lp = f(k, 'lowpass', 4500);
      this.#whineGain = g(k, 0);
      link(lp, this.#whineGain, master);
      for (const [mult, type, level] of [[1, 'sine', 1], [3, 'sine', 0.35], [5.02, 'triangle', 0.12]] as const) {
        const n = this.#add(o(k, type, 150 * mult));
        const lv = g(k, level);
        link(n, lv, lp);
        this.#whine.push({ node: n, mult });
      }
    } else if (profile.kind === 'turbine') {
      const lp = f(k, 'lowpass', 7000);
      this.#whineGain = g(k, 0);
      link(lp, this.#whineGain, master);
      const w = this.#add(o(k, 'sine', 2600));
      link(w, g(k, 0.25), lp);
      this.#whine.push({ node: w, mult: 1 });
      const rush = this.#add(loopNoise(k, 0.8));
      link(rush, f(k, 'bandpass', 700, 0.7), lp);
      if (profile.cylinders > 0) {
        // Rotor blades: low noise chopped at the blade-pass frequency.
        const thumpSrc = this.#add(loopNoise(k, 0.5));
        const amp = g(k, 0.5);
        const lfo = this.#add(o(k, 'square', 18));
        const d = g(k, 0.5);
        link(lfo, d);
        d.connect(amp.gain);
        const rg = g(k, 0);
        link(thumpSrc, f(k, 'lowpass', 260), amp, rg, master);
        this.#rotor = { lfo, gain: rg };
      }
    } else {
      // Combustion: petrol, diesel, bike, outboard.
      const bike = profile.kind === 'bike' || profile.kind === 'outboard';
      const big = profile.cylinders >= 8;
      const mix = g(k, 1);
      this.#drive = g(k, 1);
      this.#lp = f(k, 'lowpass', 600, 0.9);
      this.#body = g(k, 0);
      link(mix, this.#drive, shaper(k), this.#lp, this.#body, master);
      const layers: Array<[number, OscillatorType, number]> = [
        [1, 'sawtooth', 0.55],
        [2, 'square', bike ? 0.4 : 0.22],
        [0.5, 'sine', big ? 0.7 : 0.35],
        [1.5, 'sawtooth', bike ? 0.18 : 0.1],
      ];
      for (const [mult, type, level] of layers) {
        const n = this.#add(o(k, type, 30 * mult));
        // Slight detune so the stack beats like a real engine rather than a chord.
        n.detune.value = (Math.random() * 2 - 1) * 6;
        link(n, g(k, level), mix);
        this.#osc.push({ node: n, mult });
      }
      const intakeSrc = this.#add(loopNoise(k));
      const bp = f(k, 'bandpass', 400, 1.2);
      const ig = g(k, 0);
      link(intakeSrc, bp, ig, master);
      this.#intake = { bp, gain: ig };
      if (profile.kind === 'diesel') {
        const cl = this.#add(loopNoise(k));
        const amp = g(k, 0.3);
        const lfo = this.#add(o(k, 'square', 20));
        const d = g(k, 0.3);
        link(lfo, d);
        d.connect(amp.gain);
        link(cl, f(k, 'highpass', 1800), amp, g(k, 0.35), master);
        this.#clatter = { lfo };
      }
    }

    const roadSrc = this.#add(loopNoise(k, 0.7));
    this.#road = g(k, 0);
    link(roadSrc, f(k, 'lowpass', 420), this.#road, master);
    const windSrc = this.#add(loopNoise(k, 0.9));
    this.#wind = g(k, 0);
    link(windSrc, f(k, 'bandpass', 700, 0.4), this.#wind, master);
    const sq = this.#add(loopNoise(k));
    this.#squeal = g(k, 0);
    link(sq, f(k, 'bandpass', 1800, 7), this.#squeal, master);
  }

  #add<T extends Source>(s: T): T {
    this.#sources.push(s);
    return s;
  }

  update(rpm: number, throttle: number, speed: number, slip: number, t: number): void {
    const p = this.#p;
    const tc = 0.03;
    const rpmN = Math.max(0, Math.min(1, (rpm - p.idleRpm) / Math.max(1, p.redline - p.idleRpm)));
    const thr = Math.max(0, Math.min(1, throttle));
    if (this.#osc.length) {
      const f0 = firingHz(rpm, p.cylinders);
      for (const { node, mult } of this.#osc) node.frequency.setTargetAtTime(f0 * mult, t, tc);
      this.#drive!.gain.setTargetAtTime(0.7 + 1.6 * thr + 0.4 * rpmN, t, tc);
      this.#lp!.frequency.setTargetAtTime(320 + rpmN * 2600 + thr * 1500, t, tc);
      this.#body!.gain.setTargetAtTime(0.2 + 0.22 * rpmN + 0.2 * thr, t, tc);
      this.#intake!.bp.frequency.setTargetAtTime(f0 * 4, t, tc);
      this.#intake!.gain.gain.setTargetAtTime(0.02 + 0.1 * thr * (0.4 + rpmN), t, tc);
      this.#clatter?.lfo.frequency.setTargetAtTime(f0 * 0.5, t, tc);
    }
    if (this.#whine.length) {
      const base = p.kind === 'electric' ? 120 + speed * 30 : 1800 + rpmN * 4200;
      for (const { node, mult } of this.#whine) node.frequency.setTargetAtTime(base * mult, t, tc);
      this.#whineGain!.gain.setTargetAtTime(p.kind === 'electric' ? 0.04 + 0.08 * thr + Math.min(0.06, speed / 600) : 0.12 + 0.3 * rpmN, t, tc);
    }
    if (this.#rotor) {
      // rpm here is rotor rpm; blades from profile.cylinders.
      this.#rotor.lfo.frequency.setTargetAtTime(Math.max(4, (rpm / 60) * p.cylinders), t, tc);
      this.#rotor.gain.gain.setTargetAtTime(0.25 + 0.5 * rpmN, t, tc);
    }
    const sp = Math.abs(speed);
    this.#road.gain.setTargetAtTime(Math.min(0.3, (sp / 35) ** 2 * 0.22), t, 0.08);
    this.#wind.gain.setTargetAtTime(Math.min(0.28, (sp / 55) ** 2 * 0.2), t, 0.08);
    this.#squeal.gain.setTargetAtTime(Math.min(0.4, Math.max(0, slip) * 0.4), t, 0.04);
  }

  stop(t: number): void {
    stopAll(this.#sources, t);
  }
}
