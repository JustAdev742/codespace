import { clamp01 } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Sim } from '../sim/sim.ts';
import type { SimEvent } from '../sim/types.ts';
import { YARD } from '../sim/yard.ts';
import type { AudioEngine } from './audio.ts';
import { IMPACT, STEP } from './sounds.ts';
import type { SoundId } from './sounds.ts';

const SHOT: Record<string, SoundId> = { band: 'shotBand', stapler: 'shotStapler', punch: 'shotPunch', compass: 'shotCompass', wax: 'shotWax' };
const FOLD: readonly SoundId[] = ['foldCard', 'foldFoil', 'foldVellum'];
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
      if (ev.cause === 'fire' && !ev.defeated) { if (ev.target === me) audio.play('hurt', { gain: 0.45, rate: 1.25 }); break; }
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
    case 'fold': audio.play(FOLD[ev.stock]!, ev.fighter === me ? { important: true } : { at: ev.at, near: 5 }); break;
    case 'sheet': if (ev.fighter === me) audio.play('shuffle', { gain: 0.6, rate: [1, 0.82, 1.3][ev.stock]! }); break;
    case 'stance': if (ev.fighter === me) audio.play('equip', { gain: 0.55, rate: ev.piece >= 0 ? 1.35 : 1 }); break;
    case 'nofold': if (ev.fighter === me) audio.play('refuse'); break;
    case 'cut': audio.play('snip', { at: ev.at, near: 5, important: ev.fighter === me }); break;
    case 'pieceHit': if (ev.fighter === me && ev.weapon !== 'wax') audio.play('hitPiece', { gain: 0.5, rate: 0.75 + 0.6 * (1 - ev.left / ev.max) }); break;
    case 'pieceGone': if (ev.why !== 'cleared') audio.play(ev.why === 'fell' ? 'tumble' : 'tear', { at: ev.at, near: 7 }); break;
    // One spreading blaze is a great many small catches, so only the near ones are heard.
    case 'ignite': audio.play('catch', { at: ev.at, near: ev.piece < 0 ? 1.6 : 4, gain: ev.piece < 0 ? 0.35 : 0.9 }); break;
    case 'douse': audio.play('hiss', { at: ev.at, near: ev.piece < 0 ? 1.4 : 4, gain: ev.piece < 0 ? 0.4 : 1 }); break;
    case 'soaked': audio.play('soak', { at: ev.at, near: 3.5, rate: 0.9 }); break;
    case 'match': audio.play('match', { at: ev.at, near: 6, important: true }); break;
    case 'alight': by(ev.on ? 'catch' : 'hiss', ev.fighter, { near: 5, important: ev.fighter === me, rate: ev.on ? 1.2 : 1 }); break;
    case 'gust': by('gust', ev.fighter, { near: 7, important: ev.fighter === me }); break;
    case 'blot': audio.play('stamp', { at: ev.at, near: 6, important: ev.fighter === me }); audio.play('soak', { at: ev.at, near: 5, delay: 0.12 }); break;
    case 'blotGone': audio.play('soak', { at: ev.at, near: 4, rate: 0.8 }); break;
    case 'gadget': if (ev.fighter === me) audio.play('equip', { gain: 0.6, rate: ev.gadget === 'fan' ? 1.4 : 1.15 }); break;
    case 'nogadget': if (ev.fighter === me) audio.play('refuse'); break;
    case 'wind': if (ev.phase === 'turn') audio.play('veer', { gain: 0.9 }); break;
    case 'tide': if (ev.phase === 'warn') audio.play('tideCall', { important: true }); break;
    case 'launch': by('glideOpen', ev.fighter, { near: 9, important: ev.fighter === me }); break;
    case 'spring': audio.play('spring', { at: ev.at, near: 7, important: ev.fighter === me }); break;
    case 'open': audio.play('envelope', { at: ev.at, near: 5, important: ev.fighter === me }); break;
    case 'pickup': if (ev.fighter === me) audio.play(ev.kind === 'weapon' ? 'equip' : 'pick', { gain: ev.kind === 'weapon' ? 1 : 0.8, rate: ev.kind === 'weapon' ? 1 + ev.rarity * 0.07 : ev.kind === 'sleeve' ? 1.2 : ev.kind === 'paste' ? 0.85 : 1, important: true }); break;
    case 'mend': if (ev.phase === 'start') by(ev.what === 'sleeve' ? 'sleeve' : 'paste', ev.fighter, { near: 3, important: ev.fighter === me }); else if (ev.phase === 'end') by('mended', ev.fighter, { near: 3, rate: ev.what === 'sleeve' ? 1.25 : 1, important: ev.fighter === me }); break;
    case 'ribbon': if (ev.phase === 'throw') by('ribbon', ev.fighter, { near: 6, important: ev.fighter === me }); else if (ev.phase === 'hold') audio.play('snip', { at: ev.at, near: 6, rate: 0.7 }); break;
    case 'decoy': by(ev.phase === 'out' ? 'refold' : 'unfold', ev.phase === 'out' ? ev.fighter : ev.decoy, { near: 5, rate: 1.3 }); break;
    case 'flood': if (ev.stage === 'rise') audio.play('horn', { important: true, gain: 1 }); else if (ev.stage === 'sink') audio.play('horn', { important: true, rate: 0.75 }); break;
    case 'out': if (ev.fighter !== me && ev.by === me && ev.left > 1) audio.play('gate', { rate: 1.2, delay: 0.12, important: true }); break;
    case 'over': if (ev.winner === me) { audio.play('finish', { important: true, delay: 0.2 }); audio.play('finish', { important: true, rate: 1.26, delay: 0.75, gain: 0.8 }); } break;
    case 'refold': by('refold', ev.fighter, { near: 5 }); break;
    case 'splash': by('splash', ev.fighter, { near: 6 }); break;
    case 'interact': if (ev.target === 'drill') audio.play('bell'); else if (ev.target === 'climb') audio.play('bell', { rate: 1.12 }); else if (ev.target === 'clear') audio.play('tumble'); else if (ev.target === 'stock') audio.play('shuffle'); else if (ev.target === 'tide') audio.play('bell', { rate: 0.7 }); else if (ev.target !== 'match') audio.play('uiPress'); break;
    case 'drill': if (ev.phase === 'end') { audio.play('bell', { delay: 0 }); audio.play('bell', { delay: 0.22 }); } break;
    case 'climb': if (ev.phase === 'end') audio.play('finish', { important: true }); break;
    case 'tower': if (ev.phase === 'back') audio.play('refold', { at: { x: YARD.ring.x - 6, y: 5, z: -30 }, near: 9 }); break;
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
