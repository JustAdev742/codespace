import type { BootOptions } from '../boot';
import { AudioToken, type EngineProfile, type SoundId } from '../core/contracts';
import { registerDebug } from '../core/debug';
import { AudioSystem } from './audioSystem';
import type { AmbientEvent } from './synth';
import { createKit, RECIPES } from './synth';
import { EngineSynth } from './voices';

/**
 * Audio entry point (owner: principal). Provides AudioToken; gameplay calls
 * play()/loop()/engine()/setSpace(). Everything is synthesised (see synth.ts).
 */
export async function registerAudio(boot: BootOptions): Promise<void> {
  const audio = boot.engine.add(new AudioSystem());
  boot.engine.ctx.provide(AudioToken, audio);

  registerDebug('audioState', () => audio.state());
  registerDebug('audioPlay', (id: SoundId, x?: number, y?: number, z?: number) => audio.play(id, x === undefined ? {} : { position: { x, y: y ?? 0, z: z ?? 0 } }));
  registerDebug('audioAmbient', (id: AmbientEvent) => audio.fireAmbient(id));
  registerDebug('audioSpace', (space: 'outdoor' | 'interior' | 'tunnel' | 'underwater') => audio.setSpace(space));
  registerDebug('audioSelfTest', () => selfTest());
}

interface Stats {
  peak: number;
  rms: number;
  finite: boolean;
  seconds: number;
}

function stats(buf: AudioBuffer): Stats {
  let peak = 0, sum = 0, finite = true;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) {
      const v = d[i]!;
      if (!Number.isFinite(v)) finite = false;
      const a = Math.abs(v);
      if (a > peak) peak = a;
      sum += v * v;
    }
  }
  return { peak: Number(peak.toFixed(4)), rms: Number(Math.sqrt(sum / (buf.length * buf.numberOfChannels)).toFixed(5)), finite, seconds: Number(buf.duration.toFixed(2)) };
}

/**
 * Renders every recipe and a range of engine states offline and reports peak/RMS, so tests
 * can prove each sound produces finite, audible, non-clipping output without speakers.
 */
async function selfTest(): Promise<Record<string, Stats>> {
  const out: Record<string, Stats> = {};
  const rate = 22050;
  for (const id of Object.keys(RECIPES) as SoundId[]) {
    const ctx = new OfflineAudioContext(1, Math.ceil(rate * 3.2), rate);
    RECIPES[id](createKit(ctx), ctx.destination, 0.01, { volume: 1, pitch: 1, surface: 'concrete', intensity: 0.8 });
    out[id] = stats(await ctx.startRendering());
  }
  const engines: Array<[string, EngineProfile, number, number]> = [
    ['engine_sedan_idle', { kind: 'petrol', cylinders: 4, idleRpm: 800, redline: 6800 }, 800, 0],
    ['engine_sedan_wot', { kind: 'petrol', cylinders: 4, idleRpm: 800, redline: 6800 }, 6200, 1],
    ['engine_v8_wot', { kind: 'petrol', cylinders: 8, idleRpm: 700, redline: 7200 }, 6800, 1],
    ['engine_truck', { kind: 'diesel', cylinders: 6, idleRpm: 600, redline: 2600 }, 1800, 0.7],
    ['engine_bike', { kind: 'bike', cylinders: 2, idleRpm: 1200, redline: 11000 }, 9000, 1],
    ['engine_ev', { kind: 'electric', cylinders: 0, idleRpm: 0, redline: 12000 }, 6000, 0.8],
    ['engine_heli', { kind: 'turbine', cylinders: 4, idleRpm: 250, redline: 400 }, 380, 0.8],
  ];
  for (const [name, profile, rpm, throttle] of engines) {
    const ctx = new OfflineAudioContext(1, rate, rate);
    const synth = new EngineSynth(createKit(ctx), profile, ctx.destination);
    synth.update(rpm, throttle, 25, 0, 0);
    out[name] = stats(await ctx.startRendering());
  }
  return out;
}
