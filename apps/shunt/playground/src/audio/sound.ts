// Feeds the numbers the physics reports to the synthesiser in worklet.js.
import type { Vehicle } from 'shunt-physics';
import type * as THREE from 'three';
import workletUrl from './worklet.js?url';
import type { CarChoice } from '../game/places';

class Voice {
  node: AudioWorkletNode; private gain: GainNode; private pan: StereoPannerNode;
  constructor(ctx: AudioContext, out: AudioNode, choice: CarChoice, v: Vehicle) {
    this.node = new AudioWorkletNode(ctx, 'shunt-car', { numberOfInputs: 0, outputChannelCount: [2] }); this.gain = ctx.createGain(); this.pan = ctx.createStereoPanner(); this.node.connect(this.pan).connect(this.gain).connect(out);
    this.node.port.postMessage({ engine: { cylinders: v.info.engine === 'electric' ? 0 : choice.cylinders, exhaust: choice.exhaust } });
  }
  update(v: Vehicle, eye: THREE.Vector3, right: THREE.Vector3, inside: boolean, rate: number): void {
    const dx = v.position.x - eye.x, dy = v.position.y - eye.y, dz = v.position.z - eye.z, d = Math.hypot(dx, dy, dz); let kW = 0, slide = 0, load = 0, loose = 0, rough = 0, n = 0;
    for (const w of v.wheels) { if (!w.onGround) continue; ++n; load = Math.max(load, w.load); if (w.surface === 'asphalt' || w.surface === 'concrete' || w.surface === 'rumble') { kW += w.slidePower / 1000; slide = Math.max(slide, w.slideSpeed); } else if (w.surface !== 'ice' && w.surface !== 'asphalt-wet') loose += Math.min(1, w.slideSpeed / 7 + Math.abs(v.speed) / 45) * 0.25; if (w.surface === 'rumble') rough += 0.35; }
    const sp = Math.abs(v.speed), falling = Math.min(1, (7 / Math.max(7, d)) ** 1.15), slow = 0.5 + 0.5 * rate;        // slow motion drops the pitch too
    this.node.port.postMessage({ set: { rpm: Math.max(0, (v.engineSpeed * 60) / (2 * Math.PI)) * slow, load: v.throttle, running: v.engineRunning ? 1 : 0, speed: sp * (inside ? 0.7 : 1), squeal: Math.min(1, Math.max(0, kW - 0.8) / 13), squealPitch: Math.min(1, slide / 14) * 0.6 + Math.min(1, load / 8000) * 0.4, loose: Math.min(1, loose), road: n ? Math.min(1, sp / 42) * 0.55 + rough * Math.min(1, sp / 12) : 0, boost: v.boost, level: 1, inside: inside ? 1 : 0 } });
    this.gain.gain.value = falling; this.pan.pan.value = inside ? 0 : Math.max(-0.7, Math.min(0.7, ((dx * right.x + dy * right.y + dz * right.z) / Math.max(d, 4)) * 0.8));
  }
  hit(dv: number): void { this.node.port.postMessage({ hit: dv }); }
  stop(): void { this.node.disconnect(); this.gain.disconnect(); }
}

export class Sound {
  private ctx: AudioContext | null = null; private master!: GainNode; private voices = new Map<Vehicle, Voice>(); private ready = false; muted = false; volume = 0.7;
  /** How many vehicles can be heard. */
  get heard(): number { return this.ready && this.ctx?.state === 'running' ? this.voices.size : 0; }
  /** Browsers only allow sound after a click or key press. */
  async start(): Promise<void> {
    if (this.ctx) { void this.ctx.resume(); return; }
    const c = (this.ctx = new AudioContext({ latencyHint: 'interactive' })); this.master = c.createGain(); const limit = c.createDynamicsCompressor(); limit.threshold.value = -12; limit.ratio.value = 8; limit.attack.value = 0.003; limit.release.value = 0.18; this.master.connect(limit).connect(c.destination); this.master.gain.value = 0;
    await c.audioWorklet.addModule(workletUrl); this.ready = true;
  }
  /** Silence while the page is out of sight, where no frame is drawn that could turn it down. */
  sleep(on: boolean): void { if (this.ctx) void (on ? this.ctx.suspend() : this.ctx.resume()); }
  update(cars: { vehicle: Vehicle; choice: CarChoice }[], eye: THREE.Vector3, right: THREE.Vector3, inside: boolean, rate: number, paused: boolean): void {
    if (!this.ready || !this.ctx) return; for (const [v, o] of this.voices) if (!cars.some(c => c.vehicle === v)) { o.stop(); this.voices.delete(v); }
    cars.forEach((c, i) => { let o = this.voices.get(c.vehicle); if (!o) this.voices.set(c.vehicle, (o = new Voice(this.ctx!, this.master, c.choice, c.vehicle))); o.update(c.vehicle, eye, right, inside && i === 0, rate); });
    this.master.gain.setTargetAtTime(this.muted || paused ? 0 : this.volume, this.ctx.currentTime, 0.05);
  }
  hit(v: Vehicle, dv: number): void { this.voices.get(v)?.hit(dv); }
}
