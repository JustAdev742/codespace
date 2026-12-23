// What a player has asked for, remembered between visits if the browser is willing.

export interface Settings {
  /** Each 0 to 10. */
  sound: number;
  music: number;
  look: number;
  flip: boolean;
}

const NAME = 'mothtongue-settings';
const PLAIN: Settings = { sound: 8, music: 7, look: 5, flip: false };

export function readSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(NAME) ?? '{}') as Partial<Settings>;
    const n = (v: unknown, or: number): number => (typeof v === 'number' && v >= 0 && v <= 10 ? Math.round(v) : or);
    return { sound: n(s.sound, PLAIN.sound), music: n(s.music, PLAIN.music), look: n(s.look, PLAIN.look), flip: s.flip === true };
  } catch {
    return { ...PLAIN };
  }
}

export function keepSettings(s: Settings): void {
  try {
    localStorage.setItem(NAME, JSON.stringify(s));
  } catch {
    // Then it is for tonight only.
  }
}
