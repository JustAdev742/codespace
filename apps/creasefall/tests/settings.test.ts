import { beforeEach, describe, expect, it } from 'vitest';
import { ACTIONS, DEFAULT_BINDINGS, DEFAULT_SETTINGS, inputName, loadRecords, loadSettings, rebind, sanitize, saveRecords, saveSettings } from '../src/game/settings.ts';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); },
  };
});

describe('settings', () => {
  it('survive a save and a load', () => {
    const s = sanitize({});
    s.sensitivity = 1.7; s.colours = 'tritan'; s.invertY = true;
    rebind(s.bindings, 'jump', 0, 'KeyJ');
    saveSettings(s);
    expect(loadSettings()).toEqual(s);
  });

  it('shrug off damaged or hostile saves', () => {
    for (const bad of ['', '{', 'null', '[]', '42', '"x"', '{"bindings":{"jump":"Space"}}', '{"bindings":7}']) {
      store.set('creasefall.settings.1', bad); store.set('creasefall.records.1', bad);
      expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
      expect(loadRecords()).toEqual({ drill: 0, course: 0, climb: 0, lessons: [] });
    }
    const s = sanitize({ sensitivity: 9999, fov: -3, master: 'loud', quality: 'ultra', colours: 'constructor', shake: Number.NaN, extra: 1 });
    expect(s.sensitivity).toBe(5);
    expect(s.fov).toBe(50);
    expect(s.master).toBe(DEFAULT_SETTINGS.master);
    expect(s.quality).toBe('auto');
    expect(s.colours).toBe('standard');
    expect(s.shake).toBe(1);
    expect('extra' in s).toBe(false);
  });

  it('never bind one input to two actions', () => {
    const { bindings } = sanitize({});
    bindings.interact = ['KeyE', 'KeyY', 'Pad3'];
    rebind(bindings, 'reload', 0, 'KeyE');
    expect(bindings.reload[0]).toBe('KeyE');
    expect(bindings.interact).toEqual(['', 'KeyY', 'Pad3']);
    const used = ACTIONS.flatMap(([a]) => bindings[a]).filter(Boolean);
    expect(new Set(used).size).toBe(used.length);
    // The defaults themselves are untouched by any of this.
    expect(DEFAULT_BINDINGS.interact[0]).toBe('KeyE');
  });

  it('name every default input in words', () => {
    for (const [a] of ACTIONS) for (const code of DEFAULT_BINDINGS[a]) if (code) expect(inputName(code)).toMatch(/\S/);
    expect(inputName('KeyW')).toBe('W');
    expect(inputName('Digit3')).toBe('3');
    expect(inputName('Pad7')).toBe('RT / R2');
  });

  it('keep records and finished lessons', () => {
    saveRecords({ drill: 420, course: 31.5, climb: 18.25, lessons: ['walk', 'shoot'] });
    expect(loadRecords()).toEqual({ drill: 420, course: 31.5, climb: 18.25, lessons: ['walk', 'shoot'] });
  });
});
