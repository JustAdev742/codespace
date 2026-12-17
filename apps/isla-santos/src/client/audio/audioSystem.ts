import * as THREE from 'three';
import type { Context } from '../core/context';
import { GameClockToken, WorldQueryToken, type AcousticSpace, type AudioApi, type EngineProfile, type EngineVoice, type LoopHandle, type LoopId, type PlayOptions, type SoundId, type Vec3Like } from '../core/contracts';
import { EventsToken, Phase, ProfilerToken, type System } from '../core/engine';
import type { Profiler } from '../core/profiler';
import { SettingsToken, type Settings } from '../core/settings';
import { CameraToken } from '../render/renderer';
import { islaSantosGeo } from '../../shared/world/mapData';
import { Ambience, type AmbienceInputs } from './ambience';
import { createKit, makeImpulse, RECIPES, SOUND_MIX, type Resolved, type SynthKit } from './synth';
import { createLoop, EngineSynth } from './voices';

const MAX_ONE_SHOTS = 48;

/** Air absorption: distant sounds lose their highs. */
export function airCutoff(distance: number): number {
  return Math.max(900, 20000 * Math.exp(-distance / 380));
}

interface SpaceSettings {
  ir: AudioBuffer;
  /** Wet level of the shared reverb. */
  wet: number;
  /** Low-pass on the world bus (muffling underwater, slight in interiors). */
  cutoff: number;
}

/**
 * Spatial chain for one voice: input → air-absorption low-pass → panner → bus, plus a
 * distance-scaled send into the shared reverb. Disposed when the voice ends.
 */
class Spatial {
  readonly input: GainNode;
  readonly #air: BiquadFilterNode;
  readonly #panner: PannerNode;
  readonly #send: GainNode;
  readonly #baseSend: number;

  constructor(readonly sys: AudioSystem, bus: AudioNode, reverb: AudioNode, ref: number, max: number, send: number) {
    const ctx = sys.ctx!;
    this.input = ctx.createGain();
    this.#air = ctx.createBiquadFilter();
    this.#air.type = 'lowpass';
    this.#air.frequency.value = 20000;
    this.#panner = new PannerNode(ctx, { panningModel: 'equalpower', distanceModel: 'inverse', refDistance: ref, maxDistance: max, rolloffFactor: 1 });
    this.#send = ctx.createGain();
    this.#baseSend = send;
    this.#send.gain.value = send;
    this.input.connect(this.#air).connect(this.#panner).connect(bus);
    this.#panner.connect(this.#send).connect(reverb);
  }

  place(p: Vec3Like, smoothS = 0): void {
    const ctx = this.sys.ctx!;
    const t = ctx.currentTime;
    if (smoothS > 0) {
      this.#panner.positionX.setTargetAtTime(p.x, t, smoothS);
      this.#panner.positionY.setTargetAtTime(p.y, t, smoothS);
      this.#panner.positionZ.setTargetAtTime(p.z, t, smoothS);
    } else {
      this.#panner.positionX.value = p.x;
      this.#panner.positionY.value = p.y;
      this.#panner.positionZ.value = p.z;
    }
    const d = this.sys.distanceTo(p);
    this.#air.frequency.setTargetAtTime(airCutoff(d), t, 0.05);
    // Far sounds are mostly reflections.
    this.#send.gain.setTargetAtTime(this.#baseSend + Math.min(0.5, d / 400), t, 0.05);
  }

  dispose(): void {
    this.input.disconnect();
    this.#air.disconnect();
    this.#panner.disconnect();
    this.#send.disconnect();
  }
}

/**
 * The audio system (owner: principal). One AudioContext, started on the first user gesture
 * (browser autoplay rules). Buses: world (effects, vehicles, ambience — ducked and filtered
 * while paused or underwater) and UI, into a master compressor. Listener follows the camera.
 */
export class AudioSystem implements System, AudioApi {
  readonly name = 'audio';
  readonly phase = Phase.Audio;

  ctx: AudioContext | null = null;
  kit: SynthKit | null = null;
  #ctxRef: Context | null = null;
  #settings: Settings | null = null;
  #profiler: Profiler | null = null;
  #camera: THREE.PerspectiveCamera | null = null;
  #master!: GainNode;
  #world!: GainNode;
  #worldFilter!: BiquadFilterNode;
  #sfx!: GainNode;
  #amb!: GainNode;
  #ui!: GainNode;
  #reverbIn!: GainNode;
  #reverbs: Array<{ conv: ConvolverNode; out: GainNode }> = [];
  #activeReverb = 0;
  #spaces!: Record<AcousticSpace, SpaceSettings>;
  #space: AcousticSpace = 'outdoor';
  #paused = false;
  #ambience: Ambience | null = null;
  #ambAcc = 1;
  #oneShots = 0;
  readonly #listener = { x: 0, y: 0, z: 0 };
  readonly #dir = new THREE.Vector3();
  #unlockListeners: Array<() => void> = [];

  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  init(ctx: Context): void {
    this.#ctxRef = ctx;
    this.#settings = ctx.get(SettingsToken);
    this.#profiler = ctx.tryGet(ProfilerToken) ?? null;
    this.#camera = ctx.tryGet(CameraToken) ?? null;
    const events = ctx.get(EventsToken);
    events.on('engine:paused', ({ paused }) => {
      this.#paused = paused;
      this.#applyFilter();
    });
    events.on('settings:changed', () => this.#applyVolumes());
    try {
      this.#create();
    } catch (e) {
      // No Web Audio (very old browser, some test runners): the game runs silently.
      console.warn('[audio] unavailable:', e);
      this.ctx = null;
    }
  }

  #create(): void {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this.kit = createKit(ctx);
    const comp = new DynamicsCompressorNode(ctx, { threshold: -14, knee: 12, ratio: 4, attack: 0.004, release: 0.25 });
    this.#master = ctx.createGain();
    this.#master.connect(comp).connect(ctx.destination);
    this.#worldFilter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 20000, Q: 0.5 });
    this.#world = ctx.createGain();
    this.#world.connect(this.#worldFilter).connect(this.#master);
    this.#sfx = ctx.createGain();
    this.#sfx.connect(this.#world);
    this.#amb = ctx.createGain();
    this.#amb.connect(this.#world);
    this.#ui = ctx.createGain();
    this.#ui.connect(this.#master);

    // Two convolvers so acoustic spaces crossfade instead of clicking.
    this.#reverbIn = ctx.createGain();
    for (let i = 0; i < 2; i++) {
      const conv = ctx.createConvolver();
      const out = ctx.createGain();
      out.gain.value = 0;
      this.#reverbIn.connect(conv).connect(out).connect(this.#world);
      this.#reverbs.push({ conv, out });
    }
    this.#spaces = {
      outdoor: { ir: makeImpulse(ctx, 2.2, { decay: 3.2, damping: 1.4, early: [0.021, 0.047, 0.083, 0.131], seed: 11 }), wet: 0.32, cutoff: 20000 },
      interior: { ir: makeImpulse(ctx, 0.7, { decay: 2.2, damping: 0.9, early: [0.007, 0.013, 0.019], seed: 23 }), wet: 0.4, cutoff: 14000 },
      tunnel: { ir: makeImpulse(ctx, 3.4, { decay: 1.8, damping: 0.6, early: [0.011, 0.03, 0.06, 0.09, 0.12], seed: 37 }), wet: 0.6, cutoff: 16000 },
      underwater: { ir: makeImpulse(ctx, 1.2, { decay: 1.5, damping: 1.6, early: [], seed: 41 }), wet: 0.5, cutoff: 420 },
    };
    this.#reverbs[0]!.conv.buffer = this.#spaces.outdoor.ir;
    this.#reverbs[0]!.out.gain.value = this.#spaces.outdoor.wet;

    this.#ambience = new Ambience(this.kit, this.#amb, (pos, ref, max, reverb) => {
      const sp = new Spatial(this, this.#amb, this.#reverbIn, ref, max, reverb);
      sp.place(pos);
      return { input: sp.input, release: (s) => setTimeout(() => sp.dispose(), s * 1000) };
    });
    this.#applyVolumes();

    // Browsers start audio only after a user gesture, and iOS stops it again ("interrupted") after
    // a phone call, Siri or a visit to the home screen. So the listeners stay for the life of the
    // system and resume the context on any later gesture while it is not running. Safari counts
    // touchend and click as gestures but not touchstart, so all of them are listened for.
    const unlock = (): void => {
      if (ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => undefined);
    };
    for (const type of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click', 'keydown'] as const) {
      window.addEventListener(type, unlock, { capture: true, passive: true });
      this.#unlockListeners.push(() => window.removeEventListener(type, unlock, { capture: true }));
    }
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') unlock();
    };
    document.addEventListener('visibilitychange', onVisible);
    this.#unlockListeners.push(() => document.removeEventListener('visibilitychange', onVisible));
  }

  #applyVolumes(): void {
    if (!this.ctx || !this.#settings) return;
    const v = this.#settings.values;
    const t = this.ctx.currentTime;
    this.#master.gain.setTargetAtTime(v.masterVolume, t, 0.05);
    this.#sfx.gain.setTargetAtTime(v.sfxVolume, t, 0.05);
    this.#amb.gain.setTargetAtTime(v.sfxVolume * 0.75, t, 0.05);
    this.#ui.gain.setTargetAtTime(Math.min(1, v.sfxVolume * 1.1), t, 0.05);
  }

  #applyFilter(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const space = this.#spaces[this.#space];
    const cutoff = this.#paused ? Math.min(space.cutoff, 750) : space.cutoff;
    this.#worldFilter.frequency.setTargetAtTime(cutoff, t, 0.12);
    this.#world.gain.setTargetAtTime(this.#paused ? 0.45 : this.#space === 'underwater' ? 0.7 : 1, t, 0.12);
  }

  distanceTo(p: Vec3Like): number {
    const l = this.#listener;
    return Math.hypot(p.x - l.x, p.y - l.y, p.z - l.z);
  }

  // --- AudioApi --------------------------------------------------------------------------

  play(sound: SoundId, opts: PlayOptions = {}): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.kit) return;
    const mix = SOUND_MIX[sound];
    if (opts.position && this.distanceTo(opts.position) > mix.max) return;
    if (this.#oneShots >= MAX_ONE_SHOTS && mix.bus === 'world') return;
    const o: Resolved = {
      volume: opts.volume ?? 1,
      pitch: (opts.pitch ?? 1) * (1 + (Math.random() * 2 - 1) * 0.03),
      surface: opts.surface ?? 'concrete',
      intensity: opts.intensity ?? 0.6,
    };
    const t = ctx.currentTime + 0.005;
    if (mix.bus === 'ui' || !opts.position) {
      const g = ctx.createGain();
      g.connect(mix.bus === 'ui' ? this.#ui : this.#sfx);
      const dur = RECIPES[sound](this.kit, g, t, o);
      this.#track(dur, () => g.disconnect());
      return;
    }
    const sp = new Spatial(this, this.#sfx, this.#reverbIn, mix.ref, mix.max, mix.reverb);
    sp.place(opts.position);
    const dur = RECIPES[sound](this.kit, sp.input, t, o);
    this.#track(dur, () => sp.dispose());
  }

  #track(durS: number, done: () => void): void {
    this.#oneShots++;
    setTimeout(() => {
      this.#oneShots--;
      done();
    }, (durS + 0.25) * 1000);
  }

  loop(id: LoopId, opts: PlayOptions = {}): LoopHandle {
    const ctx = this.ctx;
    if (!ctx || !this.kit) return { set: () => undefined, stop: () => undefined };
    const ref = id.startsWith('siren') ? 25 : id === 'horn' ? 12 : 8;
    const sp = new Spatial(this, this.#sfx, this.#reverbIn, ref, id.startsWith('siren') ? 1500 : 500, 0.25);
    const level = ctx.createGain();
    level.gain.value = opts.volume ?? 1;
    level.connect(sp.input);
    const voice = createLoop(this.kit, id, level);
    if (opts.position) sp.place(opts.position);
    let stopped = false;
    return {
      set: (p) => {
        if (stopped) return;
        const t = ctx.currentTime;
        if (p.position) sp.place(p.position, 0.03);
        if (p.volume !== undefined) level.gain.setTargetAtTime(p.volume, t, 0.05);
        if (p.pitch !== undefined) voice.setPitch(p.pitch, t);
      },
      stop: (fadeS = 0.15) => {
        if (stopped) return;
        stopped = true;
        const t = ctx.currentTime;
        level.gain.setTargetAtTime(0, t, fadeS / 3);
        voice.stop(t + fadeS + 0.1);
        setTimeout(() => {
          level.disconnect();
          sp.dispose();
        }, (fadeS + 0.3) * 1000);
      },
    };
  }

  engine(profile: EngineProfile): EngineVoice {
    const ctx = this.ctx;
    if (!ctx || !this.kit) return { update: () => undefined, stop: () => undefined };
    const sp = new Spatial(this, this.#sfx, this.#reverbIn, profile.kind === 'turbine' ? 30 : 6, profile.kind === 'turbine' ? 3000 : 600, 0.12);
    const synth = new EngineSynth(this.kit, profile, sp.input);
    let stopped = false;
    return {
      update: (s) => {
        if (stopped) return;
        sp.place(s.position, 0.03);
        synth.update(s.rpm, s.throttle, s.speed, s.slip ?? 0, ctx.currentTime);
      },
      stop: () => {
        if (stopped) return;
        stopped = true;
        const t = ctx.currentTime;
        sp.input.gain.setTargetAtTime(0, t, 0.08);
        synth.stop(t + 0.5);
        setTimeout(() => sp.dispose(), 700);
      },
    };
  }

  setSpace(space: AcousticSpace): void {
    if (!this.ctx || space === this.#space) return;
    this.#space = space;
    const t = this.ctx.currentTime;
    const cur = this.#reverbs[this.#activeReverb]!;
    const next = this.#reverbs[1 - this.#activeReverb]!;
    next.conv.buffer = this.#spaces[space].ir;
    cur.out.gain.setTargetAtTime(0, t, 0.15);
    next.out.gain.setTargetAtTime(this.#spaces[space].wet, t, 0.15);
    this.#activeReverb = 1 - this.#activeReverb;
    this.#applyFilter();
  }

  // --- System ------------------------------------------------------------------------------

  update(dt: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const cam = this.#camera;
    const t = ctx.currentTime;
    if (cam) {
      cam.getWorldDirection(this.#dir);
      const l = ctx.listener;
      const p = cam.position;
      this.#listener.x = p.x;
      this.#listener.y = p.y;
      this.#listener.z = p.z;
      l.positionX.setTargetAtTime(p.x, t, 0.01);
      l.positionY.setTargetAtTime(p.y, t, 0.01);
      l.positionZ.setTargetAtTime(p.z, t, 0.01);
      l.forwardX.setTargetAtTime(this.#dir.x, t, 0.01);
      l.forwardY.setTargetAtTime(this.#dir.y, t, 0.01);
      l.forwardZ.setTargetAtTime(this.#dir.z, t, 0.01);
      l.upX.value = 0;
      l.upY.value = 1;
      l.upZ.value = 0;
    }
    // Ambience runs on real time so it keeps breathing under the pause menu.
    this.#ambAcc += this.#paused ? 1 / 60 : dt;
    if (this.#ambAcc >= 0.25 && this.#ambience) {
      this.#ambience.update(this.#ambAcc, this.ambienceInputs(), this.#listener);
      this.#ambAcc = 0;
    }
    this.#profiler?.setCounter('audioVoices', this.#oneShots);
  }

  /** What the ambience director hears from: district, coast, altitude, time, weather. */
  ambienceInputs(): AmbienceInputs {
    const geo = islaSantosGeo();
    const { x, y, z } = this.#listener;
    const land = geo.isLand(x, z);
    const d = geo.districtAt(x, z);
    const world = this.#ctxRef?.tryGet(WorldQueryToken);
    const clock = this.#ctxRef?.tryGet(GameClockToken);
    const water = geo.waterBodyAt(x, z) ?? geo.waterBodyAt(x + 120, z) ?? geo.waterBodyAt(x - 120, z) ?? geo.waterBodyAt(x, z + 120) ?? geo.waterBodyAt(x, z - 120);
    return {
      x,
      y,
      z,
      ground: world && land ? world.groundHeight(x, z) : 0,
      archetype: land ? d.archetype : 'ocean',
      density: land ? d.density : 0,
      coast: geo.signedCoastDistance(x, z),
      waterNear: !!water && water.surface > 0.5,
      hour: clock ? clock.timeOfDay() : 13,
      weather: clock ? clock.weather() : 'clear',
      space: this.#space,
    };
  }

  /** Debug snapshot. */
  state(): Record<string, unknown> {
    const amb = this.#ambience;
    return {
      context: this.ctx?.state ?? 'unavailable',
      sampleRate: this.ctx?.sampleRate ?? 0,
      space: this.#space,
      paused: this.#paused,
      oneShots: this.#oneShots,
      listener: { ...this.#listener },
      layers: amb ? Object.fromEntries(Object.entries(amb.layers).map(([k, l]) => [k, Number(l.level.toFixed(3))])) : {},
      eventsFired: amb ? { ...amb.fired } : {},
    };
  }

  /** Debug: fire an ambient event now (for listening tests). */
  fireAmbient(id: Parameters<Ambience['fire']>[0]): void {
    this.#ambience?.fire(id, this.#listener);
  }

  dispose(): void {
    for (const off of this.#unlockListeners.splice(0)) off();
    void this.ctx?.close();
    this.ctx = null;
  }
}
