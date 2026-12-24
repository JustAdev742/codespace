import { hypot } from '../core/math.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { Sim } from '../sim/sim.ts';
import type { ViewStats } from '../render/view.ts';
import { h } from '../ui/dom.ts';

export interface FrameTimes { interval: number; cpu: number; sim: number; ticks: number }

/** Live numbers for judging performance and feel. Costs nothing while hidden. */
export class DebugOverlay {
  readonly root = h('div', { class: 'debug', hidden: true });
  private readonly text = h('div');
  private readonly canvas = h('canvas', { width: 240, height: 48 });
  private readonly g = this.canvas.getContext('2d')!;
  private readonly history = new Float32Array(240);
  private at = 0;
  private wait = 0;
  /** Milliseconds from a press to the frame that shows it. */
  readonly latency: number[] = [];

  constructor() { this.root.append(this.canvas, this.text); }

  toggle(): void { this.root.hidden = !this.root.hidden; this.wait = 0; }

  press(ms: number): void { this.latency.push(ms); if (this.latency.length > 60) this.latency.shift(); }

  update(t: FrameTimes, view: ViewStats, quality: string, sim: Sim, f: Fighter, voices: number): void {
    this.history[this.at = (this.at + 1) % this.history.length] = t.interval * 1000;
    if (this.root.hidden) return;
    this.wait -= t.interval;
    if (this.wait > 0) return;
    this.wait = 0.2;
    const recent = [...this.history].filter((x) => x > 0).sort((a, b) => a - b);
    const mean = recent.reduce((a, b) => a + b, 0) / Math.max(1, recent.length);
    const p99 = recent[Math.floor(recent.length * 0.99)] ?? 0;
    const lat = this.latency.length ? this.latency.reduce((a, b) => a + b, 0) / this.latency.length : 0;
    const n = (v: number, d = 1): string => v.toFixed(d);
    this.text.textContent = [
      `${n(1000 / mean, 0).padStart(4)} fps   ${n(mean)} ms   1% low ${n(1000 / Math.max(p99, 0.01), 0)}`,
      `frame cpu ${n(t.cpu, 2)} ms   sim ${n(t.sim, 2)} ms (${t.ticks})`,
      `${view.backend}   ${quality}   ${view.width}x${view.height} (${n(view.scale, 2)})`,
      `draws ${view.calls}   triangles ${Math.round(view.triangles / 1000)}k`,
      `press to frame ${n(lat)} ms   voices ${voices}`,
      '',
      `tick ${sim.tick}   seed ${sim.seed}   fighters ${sim.fighters.length}`,
      `pos ${n(f.pos.x)} ${n(f.pos.y)} ${n(f.pos.z)}   ${f.surface}`,
      `speed ${n(hypot(f.vel.x, f.vel.z), 2)}   rise ${n(f.vel.y, 2)}   ${f.motion}${f.sprinting ? ' sprint' : ''}${f.crouched ? ' crouch' : ''}`,
      `wind ${n(hypot(sim.wind.x, sim.wind.z))} m/s   plane ${n(f.glideLeft)} s`,
    ].join('\n');
    const g = this.g, w = 240, hgt = 48;
    g.fillStyle = '#e6d2b2'; g.fillRect(0, 0, w, hgt);
    g.fillStyle = '#14202f';
    for (let i = 0; i < w; i++) { const v = Math.min(hgt, this.history[(this.at + 1 + i) % w]! * 1.44); g.fillRect(i, hgt - v, 1, v); }
    g.fillStyle = '#b04a36'; g.fillRect(0, hgt - 16.7 * 1.44, w, 1);
  }
}
