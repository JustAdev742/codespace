import type { Vec3 } from '../core/math.ts';
import { clamp, clamp01, hypot } from '../core/math.ts';
import type { Settings } from '../game/settings.ts';
import { RATE } from './dsp.ts';
import { Music } from './music.ts';
import type { StingId } from './music.ts';
import { SOUNDS, render } from './sounds.ts';
import type { SoundId, SoundSpec } from './sounds.ts';
import { ROLLOFF, Voices } from './voices.ts';

export type Bus = 'effects' | 'music' | 'ambience' | 'interface';

export interface PlayOptions {
  bus?: Bus;
  gain?: number;
  rate?: number;
  /** Seconds from now. */
  delay?: number;
  at?: Vec3;
  /** Distance at which the sound is at full level. */
  near?: number;
  /** Keep this sound when many play at once. */
  important?: boolean;
}

/** Web Audio graph: voices, a short outdoor echo, four buses and a limiter. */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private readonly buffers = new Map<SoundId, AudioBuffer[]>();
  private readonly buses = {} as Record<Bus, GainNode>;
  private master!: GainNode;
  private echo!: GainNode;
  private readonly voices = new Voices();
  private music: Music | null = null;
  private wind: { gain: GainNode; source: AudioBufferSourceNode } | null = null;
  private sea: GainNode | null = null;
  private rush: { gain: GainNode; source: AudioBufferSourceNode } | null = null;
  private blaze: { gain: GainNode; source: AudioBufferSourceNode; from: PannerNode } | null = null;
  private readonly settings: Settings;
  private readonly ear: Vec3 = { x: 0, y: 0, z: 0 };
  private paused = false;
  /** Slows every new sound down with a slowed picture. */
  tempo = 1;

  constructor(settings: Settings) { this.settings = settings; }

  get ready(): boolean { return this.ctx !== null && this.buffers.size === Object.keys(SOUNDS).length; }

  /** Browsers only allow sound after a click or key press; call this from one. */
  unlock(): void {
    if (this.ctx) { if (this.ctx.state === 'suspended' && !this.paused) void this.ctx.resume(); return; }
    const Ctx = globalThis.AudioContext;
    if (!Ctx) return;
    const ctx = new Ctx({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -9; limiter.ratio.value = 9; limiter.attack.value = 0.002; limiter.release.value = 0.16; limiter.knee.value = 6;
    this.master = ctx.createGain();
    this.master.connect(limiter).connect(ctx.destination);
    for (const b of ['effects', 'music', 'ambience', 'interface'] as const) {
      this.buses[b] = ctx.createGain();
      this.buses[b].connect(this.master);
    }
    this.echo = ctx.createGain();
    this.echo.gain.value = 0.22;
    const room = ctx.createConvolver();
    room.buffer = this.yardEcho(ctx);
    this.echo.connect(room).connect(this.buses.effects);
    this.applyVolumes();
    void this.fill(ctx);
  }

  /** A few late, dull reflections off hills and card walls. */
  private yardEcho(ctx: AudioContext): AudioBuffer {
    const n = Math.floor(ctx.sampleRate * 1.1), b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / ctx.sampleRate;
        lp += (Math.random() * 2 - 1 - lp) * (0.45 * Math.exp(-t * 3) + 0.05);
        d[i] = lp * Math.exp(-t * 6.5) * (t < 0.018 ? t / 0.018 : 1);
      }
      for (const [at, g] of [[0.061 + c * 0.013, 0.5], [0.127 - c * 0.017, 0.34], [0.231 + c * 0.02, 0.2]] as const) d[Math.floor(at * ctx.sampleRate)]! += g;
    }
    return b;
  }

  /** Draws the library a little at a time so the menu stays smooth. Interface sounds come first. */
  private async fill(ctx: AudioContext): Promise<void> {
    const ids = Object.keys(SOUNDS) as SoundId[];
    ids.sort((a, b) => (b.startsWith('ui') ? 1 : 0) - (a.startsWith('ui') ? 1 : 0));
    for (const id of ids) {
      const list: AudioBuffer[] = [];
      for (let v = 0; v < SOUNDS[id].variants; v++) {
        const data = render(id, v);
        const b = ctx.createBuffer(1, data.length, RATE);
        b.copyToChannel(data, 0);
        list.push(b);
        await new Promise((r) => setTimeout(r, 0));
      }
      this.buffers.set(id, list);
    }
    this.startBeds(ctx);
  }

  private bed(ctx: AudioContext, id: SoundId, bus: Bus): { gain: GainNode; source: AudioBufferSourceNode } {
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = this.buffers.get(id)![0]!;
    source.loop = true;
    gain.gain.value = 0;
    source.connect(gain).connect(this.buses[bus]);
    source.start();
    return { gain, source };
  }

  private startBeds(ctx: AudioContext): void {
    // All the fire there is, as one crackle coming from the middle of it.
    const from = ctx.createPanner();
    from.panningModel = 'HRTF'; from.distanceModel = 'inverse'; from.refDistance = 400; from.maxDistance = 500;
    const fire = this.bed(ctx, 'fire', 'effects');
    fire.gain.disconnect();
    fire.gain.connect(from).connect(this.buses.effects);
    this.blaze = { ...fire, from };
    this.wind = this.bed(ctx, 'wind', 'ambience');
    this.sea = this.bed(ctx, 'sea', 'ambience').gain;
    this.rush = this.bed(ctx, 'rush', 'effects');
    this.music = new Music(ctx, this.buses.music, { key: this.buffers.get('key')![0]!, pad: this.buffers.get('pad')![0]!, comb: this.buffers.get('comb')![0]!, tick: this.buffers.get('tick')!, brush: this.buffers.get('brush')!, drum: this.buffers.get('drum')! });
  }

  applyVolumes(): void {
    if (!this.ctx) return;
    const s = this.settings, t = this.ctx.currentTime;
    // Squared, so the slider feels even.
    const set = (g: GainNode, v: number): void => { g.gain.setTargetAtTime(v * v, t, 0.03); };
    set(this.master, s.master); set(this.buses.effects, s.effects); set(this.buses.music, s.music);
    set(this.buses.ambience, s.ambience); set(this.buses.interface, s.interfaceVolume);
  }

  /** Holds everything while the tab is hidden. */
  hold(on: boolean): void {
    this.paused = on;
    if (!this.ctx) return;
    if (on) void this.ctx.suspend(); else void this.ctx.resume();
  }

  play(id: SoundId, o: PlayOptions = {}): void {
    const ctx = this.ctx, list = this.buffers.get(id);
    if (!ctx || !list || ctx.state !== 'running') return;
    const spec: SoundSpec = SOUNDS[id];
    const far = o.at ? hypot(o.at.x - this.ear.x, o.at.y - this.ear.y, o.at.z - this.ear.z) : 0;
    const place = this.voices.take(far, o.near ?? 4, spec.gain * (o.gain ?? 1), o.important ?? false);
    if (!place) return;
    const src = ctx.createBufferSource(), gain = ctx.createGain();
    src.buffer = list[(Math.random() * list.length) | 0]!;
    src.playbackRate.value = (o.rate ?? 1) * (o.bus === 'interface' ? 1 : (0.97 + Math.random() * 0.06) * this.tempo);
    gain.gain.value = spec.gain * (o.gain ?? 1);
    let tail: AudioNode = src.connect(gain);
    if (o.at) {
      if (far > 12) {
        // Air takes the edge off distant sounds.
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass'; f.frequency.value = clamp(17000 * Math.exp(-far / 62), 700, 17000);
        tail = tail.connect(f);
      }
      const p = ctx.createPanner();
      // Working out what each ear hears is dear, and only pays off up close.
      p.panningModel = place === 'near' ? 'HRTF' : 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = o.near ?? 4; p.rolloffFactor = ROLLOFF; p.maxDistance = 500;
      p.positionX.value = o.at.x; p.positionY.value = o.at.y; p.positionZ.value = o.at.z;
      tail = tail.connect(p);
    }
    const bus = o.bus ?? 'effects';
    tail.connect(this.buses[bus]);
    if (bus === 'effects') {
      const send = ctx.createGain();
      send.gain.value = 0.35 + clamp01(far / 60) * 0.65;
      tail.connect(send).connect(this.echo);
    }
    src.onended = () => { this.voices.free(place); tail.disconnect(); };
    src.start(ctx.currentTime + (o.delay ?? 0));
  }

  /** Moves the ears to the camera. */
  listen(pos: Vec3, forward: Vec3): void {
    const ctx = this.ctx;
    this.ear.x = pos.x; this.ear.y = pos.y; this.ear.z = pos.z;
    if (!ctx) return;
    const l = ctx.listener;
    if (l.positionX) {
      l.positionX.value = pos.x; l.positionY.value = pos.y; l.positionZ.value = pos.z;
      l.forwardX.value = forward.x; l.forwardY.value = forward.y; l.forwardZ.value = forward.z;
      l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(forward.x, forward.y, forward.z, 0, 1, 0);
    }
  }

  /** Continuous sounds follow the state of the world. */
  update(o: { wind: number; shore: number; speed: number; gliding: boolean; intensity: number; hour: number; playing: boolean; fire: { loud: number; at: Vec3 } }): void {
    const ctx = this.ctx;
    if (!ctx || !this.wind || !this.rush || !this.sea) return;
    const t = ctx.currentTime;
    const w = clamp01((o.wind - 1.4) / 4);
    this.wind.gain.gain.setTargetAtTime(SOUNDS.wind.gain * (0.16 + w * 0.4), t, 0.4);
    this.wind.source.playbackRate.setTargetAtTime(0.85 + w * 0.3, t, 0.5);
    this.sea.gain.setTargetAtTime(SOUNDS.sea.gain * o.shore * 0.6, t, 0.5);
    const rush = o.playing ? (o.gliding ? 0.35 : 0) + clamp01((o.speed - 9) / 16) * 0.65 : 0;
    this.rush.gain.gain.setTargetAtTime(SOUNDS.rush.gain * rush, t, 0.08);
    this.rush.source.playbackRate.setTargetAtTime(0.75 + clamp01(o.speed / 26) * 0.6, t, 0.12);
    if (this.blaze) {
      this.blaze.gain.gain.setTargetAtTime(SOUNDS.fire.gain * o.fire.loud, t, 0.18);
      if (o.fire.loud > 0.001) { const p = this.blaze.from; p.positionX.setTargetAtTime(o.fire.at.x, t, 0.1); p.positionY.setTargetAtTime(o.fire.at.y, t, 0.1); p.positionZ.setTargetAtTime(o.fire.at.z, t, 0.1); }
    }
    this.music?.update(o.intensity, o.hour);
  }

  /** A short piece of music for a moment that matters. */
  sting(id: StingId): void { if (this.ctx?.state === 'running') this.music?.sting(id); }

  /** For tests and the overlay. */
  get state(): { voices: number; running: boolean; loaded: number } {
    return { voices: this.voices.count, running: this.ctx?.state === 'running', loaded: this.buffers.size };
  }
}
