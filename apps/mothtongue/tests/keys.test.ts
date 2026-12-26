// Any key can be made to do anything, and nothing can ever be left with no key to do it.

import { afterEach, describe, expect, it } from 'vitest';
import { PLAIN, asTheyWere, binds, keyName, laidOut, mayBe, mayPress, padName, rebind, repress, understoodKeys, untouched, type Act, type Binds, type Board, type Press } from '../src/input/keys.ts';
import { Latch, tagOf, waysOf } from '../src/input/input.ts';
import { Seat } from '../src/input/seat.ts';
import { glyph, sewable } from '../src/ui/font.ts';
import { understoodSettings, wordsAt } from '../src/ui/settings.ts';

const ACTS = Object.keys(PLAIN.keys) as Act[];
const PRESSES = Object.keys(PLAIN.pad) as Press[];
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c) => `Key${c}`);
const CODES = [
  ...LETTERS, ...'0123456789'.split('').flatMap((c) => [`Digit${c}`, `Numpad${c}`]), 'Space', 'ShiftLeft', 'ShiftRight', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowLeft', 'ArrowRight',
  'ArrowUp', 'ArrowDown', 'Mouse0', 'Mouse1', 'Mouse2', 'Mouse3', 'Mouse4', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'IntlBackslash', 'Semicolon', 'Quote', 'Backquote', 'Comma', 'Period', 'Slash', 'NumpadAdd',
  'NumpadSubtract', 'NumpadMultiply', 'NumpadDivide', 'NumpadDecimal', 'Enter', 'NumpadEnter', 'Escape', 'Tab', 'F5', 'ControlLeft', 'AltRight', 'MetaLeft', 'CapsLock',
];

/** Whatever has been done to them, this much is so. */
function sound(b: Binds): void {
  for (const on of ['keys', 'half'] as const) {
    const all = ACTS.flatMap((a) => b[on][a]);
    expect(new Set(all).size, `${on}: ${all.join(' ')}`).toBe(all.length);
    for (const a of ACTS) if (PLAIN[on][a].length > 0) expect(b[on][a].some((c) => !c.startsWith('Mouse')), `${on} ${a}: ${b[on][a].join(' ')}`).toBe(true);
    for (const c of all) expect(c === 'Escape' || mayBe(c, on), c).toBe(true);
  }
  expect(b.keys.pause).toContain('Escape');
  const pads = PRESSES.flatMap((a) => b.pad[a]);
  expect(new Set(pads).size).toBe(pads.length);
  for (const a of PRESSES) expect(b.pad[a].length).toBeGreaterThan(0);
}

afterEach(() => {
  asTheyWere();
  laidOut(null);
});

describe('changing the keys', () => {
  it('starts out in order', () => {
    sound(PLAIN);
    expect(untouched()).toBe(true);
  });

  it('gives whatever had it what this one had before', () => {
    expect(rebind('keys', 'jump', 'KeyE')).toBe(true);
    expect(binds.keys.jump).toEqual(['KeyE']);
    // The Tongue had another key, and doesn't need the space bar.
    expect(binds.keys.ring).toEqual(['KeyK', 'Mouse1']);
    rebind('keys', 'jump', 'ShiftLeft');
    expect(binds.keys.dodge).toEqual(['ShiftRight']);
    rebind('keys', 'jump', 'KeyW');
    expect(binds.keys.forward).toEqual(['ShiftLeft']);
    sound(binds);
  });

  it('swaps the two sides of a mouse over', () => {
    rebind('keys', 'strike', 'Mouse2');
    expect(binds.keys.strike).toEqual(['Mouse2', 'KeyJ']);
    expect(binds.keys.glimpse).toEqual(['Mouse0', 'KeyQ', 'KeyL']);
    sound(binds);
  });

  it('can be walked with four other keys, asked for one after another', () => {
    for (const [a, c] of [['forward', 'KeyE'], ['left', 'KeyS'], ['back', 'KeyD'], ['right', 'KeyF']] as const) rebind('keys', a, c);
    expect((['forward', 'left', 'back', 'right'] as const).map((a) => binds.keys[a][0])).toEqual(['KeyE', 'KeyS', 'KeyD', 'KeyF']);
    sound(binds);
    asTheyWere();
    for (const [a, c] of [['forward', 'ArrowUp'], ['left', 'ArrowLeft'], ['back', 'ArrowDown'], ['right', 'ArrowRight']] as const) rebind('keys', a, c);
    expect((['forward', 'left', 'back', 'right'] as const).map((a) => binds.keys[a][0])).toEqual(['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']);
    // Whoever sits down at the other end can still walk, and she can still look about.
    expect(binds.half.forward).toEqual(['KeyW']);
    expect(binds.keys.lookUp).toEqual(['KeyW']);
    sound(binds);
  });

  it('is only ever done with the one they pressed, when they press the one it was already', () => {
    rebind('keys', 'dodge', 'ShiftRight');
    expect(binds.keys.dodge).toEqual(['ShiftRight']);
    expect(rebind('keys', 'pause', 'Escape')).toBe(false);
    rebind('keys', 'pause', 'KeyO');
    expect(binds.keys.pause).toEqual(['KeyO', 'Escape']);
    rebind('keys', 'glimpse', 'KeyO');
    expect(binds.keys.pause).toEqual(['Escape']);
    // It has nothing to give for that, and she would never jump again.
    expect(rebind('keys', 'pause', 'Space')).toBe(false);
    expect(rebind('keys', 'pause', 'KeyU')).toBe(true);
    sound(binds);
  });

  it('refuses whatever belongs to the browser, or to somebody who might like to sit down', () => {
    for (const c of ['Escape', 'Tab', 'F5', 'F11', 'ControlLeft', 'AltRight', 'MetaLeft', 'OSLeft', 'CapsLock', 'Enter', 'NumpadEnter', '']) expect(rebind('keys', 'jump', c), c).toBe(false);
    expect(rebind('half', 'jump', 'Mouse0')).toBe(false);
    expect(rebind('half', 'jump', 'Enter')).toBe(true);
    expect(mayPress(9)).toBe(false);
    expect(repress('jump', 9)).toBe(false);
  });

  it('does the same for the buttons of a gamepad', () => {
    repress('ring', 0);
    expect([binds.pad.ring, binds.pad.jump]).toEqual([[0], [3, 7]]);
    repress('dodge', 4);
    expect([binds.pad.dodge, binds.pad.glimpse]).toEqual([[4], [6]]);
    sound(binds);
  });

  it('is never left with nothing, whatever anybody presses, and is remembered as it was', () => {
    let n = 7;
    const pick = <T>(l: readonly T[]): T => l[(n = (n * 48271) % 2147483647) % l.length] as T;
    for (let i = 0; i < 3000; i++) {
      const on = pick<Board>(['keys', 'keys', 'half']);
      const act = pick(ACTS);
      if (PLAIN[on][act].length > 0) {
        const code = pick(CODES);
        const was = JSON.stringify(binds);
        if (rebind(on, act, code)) expect(binds[on][act]).toContain(code);
        else expect(JSON.stringify(binds)).toBe(was);
      }
      if (i % 3 === 0) repress(pick(PRESSES), pick([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 16, 17]));
      if (i % 25 === 0) sound(binds);
      if (i % 25 === 0) expect(understoodKeys(JSON.parse(JSON.stringify(binds)))).toEqual(binds);
    }
    sound(binds);
  });

  it('makes nothing of nonsense', () => {
    const bad = structuredClone(PLAIN) as unknown as { keys: Record<string, unknown>; pad: Record<string, unknown> };
    bad.keys.jump = ['KeyW'];
    bad.pad.jump = [3];
    for (const v of [null, 3, 'keys', [], {}, { keys: 4, half: null, pad: [] }, { keys: { forward: ['KeyW'] } }, bad, { ...PLAIN, keys: { ...PLAIN.keys, jump: [] } }, { ...PLAIN, keys: { ...PLAIN.keys, pause: ['KeyP'] } }]) expect(understoodKeys(v)).toEqual(PLAIN);
    const s = understoodSettings({ sound: 90, words: 7, once: 'yes', flip: true, keys: bad });
    expect([s.sound, s.words, s.once, s.flip, s.still]).toEqual([8, 7, false, true, false]);
    expect(s.keys).toEqual(PLAIN);
    // Whoever has been here before there was anything to say about words had them as big as they are.
    expect(wordsAt(understoodSettings({ sound: 4, music: 4, look: 4, flip: false }).words)).toBe(1);
  });
});

describe('what is written on them', () => {
  it('can all be sewn', () => {
    const all = [...CODES.map((c) => keyName(c, sewable)), ...['', 'Sony DualSense 054c', 'Nintendo 057e'].flatMap((id) => Array.from({ length: 18 }, (_, i) => padName(id, i)))];
    for (const n of all) for (const ch of n) expect(sewable(ch), `${n}: ${ch}`).toBe(true);
    for (const ch of 'éèàçùßñöäüâêîôûÅØ¿') if (sewable(ch)) expect(glyph(ch).strokes.flat().every((p) => p.every(Number.isFinite))).toBe(true);
    for (const ch of 'éèàçùñöäüâêîôûÉÄÖÜÅčšž') expect(sewable(ch), ch).toBe(true);
  });

  it('is what is on the keyboard they have got', () => {
    expect(keyName('KeyQ')).toBe('Q');
    laidOut(new Map([['KeyQ', 'a'], ['Digit2', 'é'], ['KeyZ', 'ш'], ['Semicolon', 'm']]));
    expect([keyName('KeyQ', sewable), keyName('Digit2', sewable), keyName('Semicolon', sewable), keyName('Space', sewable)]).toEqual(['A', 'É', 'M', 'Space']);
    // Nobody here can sew that, so it is called by where it is.
    expect(keyName('KeyZ', sewable)).toBe('Z');
  });

  it('is on the tags as well', () => {
    expect([tagOf('ring', 'keys'), tagOf('strike', 'keys'), tagOf('glimpse', 'keys'), tagOf('jump', 'half'), tagOf('ring', { pad: 'DualShock 054c' })]).toEqual(['E', 'Click', 'Q', '/', '△']);
    rebind('keys', 'ring', 'KeyR');
    rebind('keys', 'strike', 'KeyF');
    rebind('half', 'jump', 'KeyN');
    repress('ring', 5);
    // The one they chose, even where there is a mouse that will still do.
    expect([tagOf('ring', 'keys'), tagOf('strike', 'keys'), tagOf('jump', 'half'), tagOf('ring', { pad: '' })]).toEqual(['R', 'F', 'N', 'RB']);
  });

  it('is on whatever there is to be leant towards at a fire, too', () => {
    expect([waysOf('keys'), waysOf('half')]).toEqual([{ up: 'W', down: 'S', left: 'A', right: 'D' }, { up: '↑', down: '↓', left: '←', right: '→' }]);
    laidOut(new Map([['KeyW', 'z'], ['KeyA', 'q']]));
    expect(waysOf('keys')).toEqual({ up: 'Z', down: 'S', left: 'Q', right: 'D' });
    rebind('keys', 'forward', 'KeyT');
    rebind('half', 'back', 'KeyG');
    expect([waysOf('keys').up, waysOf('half').down]).toEqual(['T', 'G']);
  });
});

describe('doing it with them', () => {
  it('is done with whatever it has been changed to, at the other end of the keyboard', () => {
    const seat = new Seat('half');
    rebind('half', 'jump', 'KeyN');
    expect([seat.takes('KeyN'), seat.takes('Slash')]).toEqual([true, false]);
    seat.press('KeyN');
    expect(seat.intent(0).jump).toBe(true);
    seat.spent();
    seat.lift('KeyN');
    expect(seat.intent(0).jump).toBe(false);
  });

  it('can be pressed once, and once more, instead of held', () => {
    const l = new Latch();
    expect([true, true, false, false].map((d) => l.now(d))).toEqual([true, true, false, false]);
    l.wanted = true;
    expect([true, true, false, false, true, false].map((d) => l.now(d))).toEqual([true, true, true, true, false, false]);
    l.now(true);
    l.off();
    expect(l.now(false)).toBe(false);
  });
});
