// Which key does what. Nobody has to like the ones that were chosen for them, so any of them can be made to do
// something else, and whatever that used to do is given what this one was done with before: nothing is ever left with
// nothing to do it with.

export type Act = 'forward' | 'back' | 'left' | 'right' | 'lookLeft' | 'lookRight' | 'lookUp' | 'lookDown' | 'jump' | 'dodge' | 'strike' | 'ring' | 'glimpse' | 'pause';
/** The keys and the mouse; or the end of the keyboard that nobody is using, for whoever sits down there. */
export type Board = 'keys' | 'half';
export type Keys = Record<Act, readonly string[]>;
/** Whatever is done with a button on a gamepad. Walking and looking are done with the sticks. */
export type Press = 'jump' | 'dodge' | 'strike' | 'ring' | 'glimpse';

export interface Binds {
  /** Physical keys, so that they sit under the same fingers on every layout. */
  keys: Keys;
  half: Keys;
  /** Standard gamepad buttons. */
  pad: Record<Press, readonly number[]>;
  /** Walk with the right stick, and look with the left. */
  crossed: boolean;
}

export const PLAIN: Binds = {
  keys: {
    forward: ['KeyW'],
    back: ['KeyS'],
    left: ['KeyA'],
    right: ['KeyD'],
    lookLeft: ['ArrowLeft'],
    lookRight: ['ArrowRight'],
    lookUp: ['ArrowUp'],
    lookDown: ['ArrowDown'],
    jump: ['Space'],
    dodge: ['ShiftLeft', 'ShiftRight'],
    strike: ['Mouse0', 'KeyJ'],
    ring: ['KeyE', 'KeyK', 'Mouse1'],
    glimpse: ['Mouse2', 'KeyQ', 'KeyL'],
    pause: ['Escape', 'KeyP'],
  },
  // Not Shift: press that five times and a window comes up to ask whether you meant it.
  half: {
    forward: ['ArrowUp'],
    back: ['ArrowDown'],
    left: ['ArrowLeft'],
    right: ['ArrowRight'],
    lookLeft: [],
    lookRight: [],
    lookUp: [],
    lookDown: [],
    jump: ['Slash'],
    strike: ['Period'],
    dodge: ['Comma'],
    glimpse: ['KeyM'],
    ring: ['Enter', 'NumpadEnter'],
    pause: [],
  },
  pad: { jump: [0], dodge: [1, 5], strike: [2], ring: [3, 7], glimpse: [6, 4] },
  crossed: false,
};
const ACTS = Object.keys(PLAIN.keys) as Act[];
const PRESSES = Object.keys(PLAIN.pad) as Press[];

/** What does what, now. */
export const binds: Binds = structuredClone(PLAIN);

export function asTheyWere(b: Binds = binds): void {
  Object.assign(b, structuredClone(PLAIN));
}
export const untouched = (b: Binds = binds): boolean => JSON.stringify(b) === JSON.stringify(PLAIN);

const mouse = (code: string): boolean => code.startsWith('Mouse');
/**
 * Whether that one can be asked to do anything else. Escape is how anybody gets their mouse back; Enter is for somebody
 * who would like to sit down; and there are some that a browser will do something with, whatever anybody else thinks.
 */
export function mayBe(code: string, on: Board = 'keys'): boolean {
  if (/^(Escape|Tab|CapsLock|ContextMenu|PrintScreen|ScrollLock|NumLock|Pause|F\d+|(Control|Alt|Meta|OS)(Left|Right)?|Fn\w*|Browser\w*|Launch\w*|Media\w*|Audio\w*|Power|Sleep|WakeUp|)$/.test(code)) return false;
  return on === 'half' ? !mouse(code) : !/Enter$/.test(code);
}
/** Whether anything is done with it. Then it isn't for the browser to do anything with. */
export const bound = (code: string): boolean => ACTS.some((a) => binds.keys[a].includes(code) || binds.half[a].includes(code));
/** The one that stops it all is painted on the middle of the thing, and the one in the very middle isn't ours. */
export const mayPress = (button: number): boolean => button !== 9 && button !== 16;

/** Has `act` done with that from now on. False if it can't be. */
export function rebind(on: Board, act: Act, code: string, b: Binds = binds): boolean {
  if (!mayBe(code, on)) return false;
  const kind = mouse(code);
  const mine = b[on][act];
  const old = mine.filter((c) => mouse(c) === kind && c !== 'Escape');
  if (mine.includes(code)) {
    // It does that already. Then it is the only one they want doing it.
    b[on][act] = mine.filter((c) => c === code || !old.includes(c));
    return true;
  }
  const theirs = (['keys', 'half'] as const).flatMap((m) => ACTS.filter((a) => b[m][a].includes(code)).map((a) => ({ m, a, left: b[m][a].filter((c) => c !== code), gets: old.filter((c) => mayBe(c, m)) })));
  const bare = (l: readonly string[]): boolean => !l.some((c) => !mouse(c));
  // It is the only one something has got, and there is nothing to give it instead.
  if (theirs.some((t) => bare(t.left) && bare(t.gets))) return false;
  // One side of a mouse for the other; and a key only if that was the last one it had.
  for (const { m, a, left, gets } of theirs) b[m][a] = kind ? [...gets, ...left] : bare(left) ? [...left, ...gets] : left;
  b[on][act] = [code, ...mine.filter((c) => !old.includes(c))];
  return true;
}

/** And the same for a button. */
export function repress(act: Press, button: number, b: Binds = binds): boolean {
  if (!mayPress(button)) return false;
  const old = b.pad[act];
  if (!old.includes(button))
    for (const a of PRESSES) {
      if (!b.pad[a].includes(button)) continue;
      const left = b.pad[a].filter((n) => n !== button);
      b.pad[a] = left.length ? left : old;
    }
  b.pad[act] = [button];
  return true;
}

/** Whatever somebody's browser has been keeping for them, if it still makes sense. */
export function understoodKeys(v: unknown): Binds {
  const b = structuredClone(PLAIN);
  const it = (typeof v === 'object' && v !== null ? v : {}) as { [K in keyof Binds]?: unknown };
  const list = <T>(x: unknown, is: (y: unknown) => y is T): x is T[] => Array.isArray(x) && x.length <= 4 && x.every(is);
  const code = (on: Board) => (y: unknown): y is string => typeof y === 'string' && (y === 'Escape' || mayBe(y, on));
  for (const on of ['keys', 'half'] as const) {
    const m = it[on] as Partial<Keys> | undefined;
    if (!m || !ACTS.every((a) => list(m[a], code(on)))) continue;
    const all = ACTS.flatMap((a) => m[a] as string[]);
    // Two things can't be done with the one key, and nothing can be done with none.
    if (new Set(all).size !== all.length || ACTS.some((a) => PLAIN[on][a].length > 0 && !(m[a] as string[]).some((c) => !mouse(c)))) continue;
    if (on === 'keys' && !m.pause?.includes('Escape')) continue;
    b[on] = structuredClone(m) as Keys;
  }
  const p = it.pad as Partial<Binds['pad']> | undefined;
  const button = (y: unknown): y is number => typeof y === 'number' && Number.isInteger(y) && y >= 0 && y < 32 && mayPress(y);
  if (p && PRESSES.every((a) => list(p[a], button) && p[a].length > 0)) {
    const all = PRESSES.flatMap((a) => p[a] as number[]);
    if (new Set(all).size === all.length) b.pad = structuredClone(p) as Binds['pad'];
  }
  b.crossed = it.crossed === true;
  return b;
}

// ---------------------------------------------------------------- what is written on them

const WORDS: Record<string, string> = {
  Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'Shift', Enter: 'Enter', NumpadEnter: 'Enter', Escape: 'Esc', Backspace: 'Back', Delete: 'Del', Insert: 'Ins', Home: 'Home', End: 'End', PageUp: 'Page up',
  PageDown: 'Page down', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Mouse0: 'Click', Mouse1: 'Wheel', Mouse2: 'Right click', Mouse3: 'Side button', Mouse4: 'Side button 2',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', IntlBackslash: '\\', Semicolon: ';', Quote: '’', Backquote: '`', Comma: ',', Period: '.', Slash: '/',
  NumpadAdd: 'Num +', NumpadSubtract: 'Num -', NumpadMultiply: 'Num ×', NumpadDivide: 'Num /', NumpadDecimal: 'Num .',
};
/** What the letters are on the keyboard somebody has got, if their browser will say. */
let layout: ReadonlyMap<string, string> | null = null;
export function laidOut(l: ReadonlyMap<string, string> | null): void {
  layout = l;
}

/** What is written on it, as near as anybody can sew it. `can` is whether there is a way of sewing that. */
export function keyName(code: string, can: (ch: string) => boolean = () => true): string {
  const own = layout?.get(code);
  if (own && own.trim() && !/^(Numpad|Arrow|Space)/.test(code)) {
    const up = own.toUpperCase().length === 1 ? own.toUpperCase() : own;
    if ([...up].every(can)) return up;
  }
  const m = /^(?:Key|Digit)(\w)$/.exec(code);
  if (m) return m[1] as string;
  const n = /^Numpad(\d)$/.exec(code);
  if (n) return `Num ${n[1]}`;
  return WORDS[code] ?? code.replace(/([a-z])([A-Z])/g, '$1 $2');
}
/** Said out loud, for anybody who can't see that it is an arrow. */
export const sayKey = (name: string): string => ({ '←': 'left arrow', '→': 'right arrow', '↑': 'up arrow', '↓': 'down arrow', '△': 'triangle', '□': 'square', '×': 'cross', '○': 'circle' })[name] ?? name;

const MAKERS = {
  xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', 'D ↑', 'D ↓', 'D ←', 'D →'],
  sony: ['×', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', 'D ↑', 'D ↓', 'D ←', 'D →'],
  nintendo: ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', '-', '+', 'LS', 'RS', 'D ↑', 'D ↓', 'D ←', 'D →'],
} as const;
/** What is painted on the buttons of one of those. The browser counts them by where they are. */
export function padName(id: string, button: number): string {
  const by = /054c|sony|dual|playstation/i.test(id) ? 'sony' : /057e|nintendo|pro controller|joy-?con/i.test(id) ? 'nintendo' : 'xbox';
  return MAKERS[by][button] ?? `${button + 1}`;
}
