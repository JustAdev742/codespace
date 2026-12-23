import { clamp01 } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Sim } from '../sim/sim.ts';
import type { SimEvent } from '../sim/types.ts';
import type { AudioEngine } from './audio.ts';
import { IMPACT, STEP } from './sounds.ts';
import type { SoundId } from './sounds.ts';

const SHOT: Record<string, SoundId> = { band: 'shotBand', stapler: 'shotStapler', punch: 'shotPunch', compass: 'shotCompass', wax: 'shotWax' };
const RACK_RATE: Record<string, number> = { band: 1, stapler: 1.25, punch: 0.85, compass: 0.92, wax: 0.7 };

/** Gives simulation events a sound. Your own body is heard up close, everyone else from where they are. */
export function soundFor(ev: SimEvent, sim: Sim, audio: AudioEngine, me: number, streak: number): void {
  const where = (id: number): Vec3 | undefined => {
    if (id === me) return undefined;
    const f = sim.fighters[id]!;
    return { x: f.pos.x, y: f.pos.y + 1, z: f.pos.z };
  };
  const by = (id: SoundId, who: number, o: Parameters<AudioEngine['play']>[1] = {}): void => {
    const at = where(who);
    audio.play(id, at ? { ...o, at } : o);
  };
  switch (ev.type) {
    case 'shot': {
      by(SHOT[ev.weapon]!, ev.fighter, { near: 9, important: true });
      if (ev.weapon === 'punch' && !ev.last) by('pumpPunch', ev.fighter, { delay: 0.2 });
      if (ev.weapon === 'compass' && !ev.last) by('boltCompass', ev.fighter, { delay: 0.3 });
      if (ev.fighter !== me) nearMiss(ev.origin, ev.dir, sim, audio, me);
      break;
    }
    case 'dry': by('dry', ev.fighter); break;
    case 'impact': audio.play(IMPACT[ev.surface], { at: ev.point, near: ev.weapon === 'punch' ? 2 : 3.4, gain: ev.weapon === 'punch' ? 0.5 : ev.weapon === 'compass' ? 1.5 : 1 }); break;
    case 'explosion': audio.play('explosion', { at: ev.point, near: 11, important: true }); break;
    case 'damage': {
      if (ev.cause === 'ink') { by('stepInk', ev.target, { gain: 0.8 }); if (ev.target === me) audio.play('hurt', { gain: 0.5, rate: 0.8 }); break; }
      const f = sim.fighters[ev.target]!;
      if (ev.target === me) audio.play(ev.toHealth > 0 ? 'hurt' : 'hurtLaminate', { important: true, gain: 0.7 + clamp01(ev.amount / 60) * 0.5 });
      if (ev.source === me && ev.target !== me) {
        audio.play(ev.headshot ? 'markHead' : ev.toHealth > 0 ? 'markBody' : 'markLaminate', { important: true });
        if (ev.brokeLaminate) audio.play('markBreak', { important: true });
        if (ev.defeated) audio.play('markDefeat', { important: true });
      }
      if (ev.brokeLaminate && ev.target === me) audio.play('markBreak', { important: true, rate: 0.82 });
      if (ev.defeated) audio.play('unfold', { at: { x: f.pos.x, y: f.pos.y + 0.5, z: f.pos.z }, near: 6, important: true });
      break;
    }
    case 'disc': audio.play('ringHit', { at: ev.point, near: 26, rate: Math.min(2, 1 + streak * 0.045) * (ev.bull ? 1.5 : 1), important: true }); break;
    case 'step': by(STEP[ev.surface], ev.fighter, { gain: ev.loud * (ev.fighter === me ? 0.75 : 1.5), near: 3.2 }); break;
    case 'jump': by('jump', ev.fighter); break;
    case 'land': if (ev.speed > 2.5) { by('land', ev.fighter, { gain: 0.3 + clamp01(ev.speed / 17) * 1, rate: 1.25 - clamp01(ev.speed / 20) * 0.4 }); by(STEP[ev.surface], ev.fighter, { gain: 0.9 }); } break;
    case 'slide': by('slide', ev.fighter); break;
    case 'mantle': by('mantle', ev.fighter); break;
    case 'glide': by(ev.open ? 'glideOpen' : 'glideClose', ev.fighter, { near: 6 }); break;
    case 'reload': {
      const o = { near: 3 }, rate = RACK_RATE[ev.weapon]!;
      if (ev.weapon === 'punch') {
        if (ev.phase === 'round' || ev.phase === 'end') by('magIn', ev.fighter, { ...o, rate: 1.2, gain: 0.8 });
        if (ev.phase === 'end') by('pumpPunch', ev.fighter, o);
      } else if (ev.phase === 'start') {
        by('magOut', ev.fighter, { ...o, rate, delay: ev.duration * 0.16 });
        by('magIn', ev.fighter, { ...o, rate, delay: ev.duration * 0.72 });
        by('rack', ev.fighter, { ...o, rate, delay: ev.duration * 0.86 });
      }
      break;
    }
    case 'equip': by('equip', ev.fighter, { near: 3 }); break;
    case 'refold': by('refold', ev.fighter, { near: 5 }); break;
    case 'splash': by('splash', ev.fighter, { near: 6 }); break;
    case 'interact': if (ev.target === 'drill') audio.play('bell'); else if (ev.target === 'stock') audio.play('shuffle'); else audio.play('uiPress'); break;
    case 'drill': if (ev.phase === 'end') { audio.play('bell', { delay: 0 }); audio.play('bell', { delay: 0.22 }); } break;
    case 'course': if (ev.phase === 'start') audio.play('bell', { rate: 1.12 }); else if (ev.phase === 'gate') audio.play('gate', { rate: 1 + ev.gate * 0.09, important: true }); else if (ev.phase === 'end') audio.play('finish', { important: true }); break;
  }
}

/** Shots that pass close to your head are heard passing. */
function nearMiss(o: Vec3, d: Vec3, sim: Sim, audio: AudioEngine, me: number): void {
  const f = sim.fighters[me]!;
  const x = f.pos.x - o.x, y = f.pos.y + f.eye - o.y, z = f.pos.z - o.z;
  const along = x * d.x + y * d.y + z * d.z;
  if (along < 2) return;
  const p = { x: o.x + d.x * along, y: o.y + d.y * along, z: o.z + d.z * along };
  const miss = Math.hypot(f.pos.x - p.x, f.pos.y + f.eye - p.y, f.pos.z - p.z);
  if (miss < 3) audio.play('whiz', { at: p, near: 2.4, gain: 1 - miss / 4 });
}
