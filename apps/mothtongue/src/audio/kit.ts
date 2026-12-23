// Fetches sounds from the back room as they are finished, and voices as they are needed.

import { RATE } from './dsp.ts';
import type { Name } from './sounds.ts';
import type { Manner } from './voice.ts';

export type Ask = { kind: 'bake'; name: Name; n: number } | { kind: 'speak'; id: number; who: number; text: string; how: Manner };
export type Reply = { kind: 'bake'; name: Name; n: number; x: Float32Array } | { kind: 'speak'; id: number; x: Float32Array };

const bufferOf = (ctx: BaseAudioContext, x: Float32Array): AudioBuffer => {
  const b = ctx.createBuffer(1, x.length, RATE);
  b.copyToChannel(x as Float32Array<ArrayBuffer>, 0);
  return b;
};

export class Kit {
  private readonly raw = new Map<string, Float32Array>();
  private readonly made = new Map<string, AudioBuffer>();
  private readonly voices = new Map<string, Promise<Float32Array>>();
  private readonly waiting = new Map<number, (x: Float32Array) => void>();
  private worker: Worker | null = null;
  private ids = 0;
  /** Sounds finished, out of how many. */
  done = 0;
  of = 1;

  /** Has everything made, in the order it is likely to be wanted. */
  async load(): Promise<void> {
    const { NAMES, RECIPES, bake } = await import('./sounds.ts');
    const jobs = NAMES.flatMap((name) => Array.from({ length: RECIPES[name].of }, (_, n) => ({ name, n })));
    this.of = jobs.length;
    try {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    } catch {
      this.worker = null;
    }
    const alone = async (): Promise<void> => {
      this.worker = null;
      for (const j of jobs) {
        if (this.raw.has(`${j.name}${j.n}`)) continue;
        this.raw.set(`${j.name}${j.n}`, bake(j.name, j.n));
        this.done++;
        if (this.done % 6 === 0) await new Promise((r) => setTimeout(r));
      }
    };
    const w = this.worker;
    if (!w) return alone();
    await new Promise<void>((resolve) => {
      w.onmessage = (e: MessageEvent<Reply>) => {
        const m = e.data;
        if (m.kind === 'speak') {
          this.waiting.get(m.id)?.(m.x);
          this.waiting.delete(m.id);
          return;
        }
        this.raw.set(`${m.name}${m.n}`, m.x);
        if (++this.done >= this.of) resolve();
      };
      w.onerror = () => {
        w.terminate();
        void alone().then(resolve);
      };
      for (const j of jobs) w.postMessage({ kind: 'bake', ...j } satisfies Ask);
    });
  }

  get(ctx: BaseAudioContext, name: Name, n = 0): AudioBuffer | null {
    const key = `${name}${n}`;
    let b = this.made.get(key);
    if (!b) {
      const x = this.raw.get(key);
      if (!x) return null;
      b = bufferOf(ctx, x);
      this.made.set(key, b);
      this.raw.delete(key);
    }
    return b;
  }

  /** Somebody saying something. Asking early means it is ready when it is wanted. */
  say(who: number, text: string, how: Manner): Promise<Float32Array> {
    const key = `${who}|${how}|${text}`;
    let p = this.voices.get(key);
    if (!p) {
      p = this.worker ? this.ask(this.worker, who, text, how) : import('./voice.ts').then((v) => v.speak(v.voiceOf(who), text, how, who + 3));
      this.voices.set(key, p);
      if (this.voices.size > 60) this.voices.delete(this.voices.keys().next().value as string);
    }
    return p;
  }

  private ask(w: Worker, who: number, text: string, how: Manner): Promise<Float32Array> {
    const id = ++this.ids;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      w.postMessage({ kind: 'speak', id, who, text, how } satisfies Ask);
    });
  }

  static wrap = bufferOf;
}
