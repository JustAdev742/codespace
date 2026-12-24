import type { PlaceId } from '../config/balance.ts';
import type { Vec3 } from '../core/math.ts';
import type { AudioEngine } from './audio.ts';
import type { SoundId } from './sounds.ts';

/** What a place has to say for itself: a sound, how often it comes, how loud, and by how much its pitch wanders. */
const VOICES: Record<PlaceId, ReadonlyArray<readonly [id: SoundId, share: number, gain: number, spread: number]>> = {
  harbor: [['buoy', 2, 0.8, 0.03], ['creak', 1, 0.5, 0.2], ['chirp', 1, 0.5, 0.1]],
  index: [['drawer', 3, 0.9, 0.18]],
  orchard: [['chirp', 3, 0.9, 0.22], ['petals', 2, 0.7, 0.15]],
  marsh: [['bubble', 3, 0.9, 0.3], ['chirp', 1, 0.4, 0.3]],
  lanterns: [['chime', 3, 0.8, 0]],
  quarry: [['ping', 3, 0.8, 0.12], ['creak', 1, 0.35, 0.1]],
  corrugate: [['press', 3, 0.9, 0.04]],
  roost: [['call', 2, 0.9, 0.08], ['chirp', 1, 0.4, 0.1]],
  wilds: [['chirp', 2, 0.7, 0.25], ['petals', 1, 0.6, 0.2]],
};
/** Notes the wind chimes are cut to: the ones the music is made of. */
const CHIMES = [1, 9 / 8, 4 / 3, 3 / 2, 5 / 3];

/**
 * The small sounds of a place, from somewhere around the ear. None of them sounds like a step, a fold or a shot, and
 * they keep to the ambience volume, so nobody mistakes the scenery for an opponent.
 */
export class PlaceSounds {
  private wait = 2;

  update(dt: number, place: PlaceId, ear: Vec3, audio: AudioEngine): void {
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = place === 'wilds' ? 3.5 + Math.random() * 6 : 1.6 + Math.random() * 3.6;
    const list = VOICES[place];
    let pick = Math.random() * list.reduce((n, v) => n + v[1], 0);
    const [id, , gain, spread] = list.find((v) => (pick -= v[1]) < 0) ?? list[0]!;
    const a = Math.random() * Math.PI * 2, r = 9 + Math.random() * 20;
    audio.play(id, {
      bus: 'ambience', gain, near: 8, at: { x: ear.x + Math.sin(a) * r, y: ear.y + (id === 'chirp' || id === 'call' ? 7 : 1), z: ear.z + Math.cos(a) * r },
      rate: id === 'chime' ? CHIMES[(Math.random() * CHIMES.length) | 0]! : 1 + (Math.random() * 2 - 1) * spread,
    });
  }
}
