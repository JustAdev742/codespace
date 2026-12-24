import { LOOKS, lookKey, readLife, readLook } from '../looks/looks.ts';
import type { Life, Look } from '../looks/looks.ts';
import type { Difficulty } from '../config/balance.ts';
import type { ACCENTS } from '../render/palette.ts';
import type { Quality } from '../render/view.ts';

/** Everything a player can bind, in the order the controls page lists it. */
export const ACTIONS = [
  ['forward', 'Move forward'], ['back', 'Move back'], ['left', 'Move left'], ['right', 'Move right'],
  ['jump', 'Jump, climb, open the plane'], ['sprint', 'Sprint'], ['crouch', 'Crouch and slide'],
  ['fire', 'Fire'], ['aim', 'Aim'], ['reload', 'Reload'], ['interact', 'Use'], ['shoulder', 'Swap shoulder'],
  ['next', 'Next weapon'], ['prev', 'Previous weapon'],
  ['slot1', 'Weapon 1'], ['slot2', 'Weapon 2'], ['slot3', 'Weapon 3'], ['slot4', 'Weapon 4, or laminate in a match'], ['slot5', 'Weapon 5, or paste in a match'],
  ['panel', 'Fold a panel'], ['slope', 'Fold a slope'], ['bridge', 'Fold a bridge'], ['dome', 'Fold a dome'],
  ['refold', 'Cut or refold a piece'], ['stock', 'Change paper stock'],
  ['gadget', 'Use a gadget'], ['gadgetNext', 'Swap gadgets'],
  ['map', 'Open the map'],
  ['debug', 'Performance overlay'],
] as const;

export type Action = (typeof ACTIONS)[number][0];
/** Two keyboard or mouse inputs and one gamepad button each. */
export type Binding = [key: string, alt: string, pad: string];
export type Bindings = Record<Action, Binding>;

export const DEFAULT_BINDINGS: Bindings = {
  forward: ['KeyW', 'ArrowUp', ''], back: ['KeyS', 'ArrowDown', ''], left: ['KeyA', 'ArrowLeft', ''], right: ['KeyD', 'ArrowRight', ''],
  jump: ['Space', '', 'Pad0'], sprint: ['ShiftLeft', '', 'Pad10'], crouch: ['KeyC', '', 'Pad1'],
  fire: ['Mouse0', '', 'Pad7'], aim: ['Mouse2', '', 'Pad6'], reload: ['KeyR', '', 'Pad2'], interact: ['KeyE', '', 'Pad3'],
  shoulder: ['KeyT', 'Mouse1', ''], next: ['WheelDown', '', 'Pad5'], prev: ['WheelUp', '', 'Pad4'],
  slot1: ['Digit1', '', ''], slot2: ['Digit2', '', ''], slot3: ['Digit3', '', ''], slot4: ['Digit4', '', ''], slot5: ['Digit5', '', ''],
  panel: ['KeyQ', 'Mouse3', 'Pad14'], slope: ['KeyV', 'Mouse4', 'Pad12'], bridge: ['KeyX', '', 'Pad15'], dome: ['KeyG', '', 'Pad13'],
  refold: ['KeyF', '', 'Pad8'], stock: ['KeyB', '', ''],
  gadget: ['KeyZ', '', 'Pad11'], gadgetNext: ['KeyH', '', ''], map: ['KeyM', 'Tab', ''],
  debug: ['F3', '', ''],
};

/** Defaults that have since moved. A saved copy of one of these was never the player's own choice. */
const MOVED: Partial<Record<Action, readonly Binding[]>> = { interact: [['KeyE', 'KeyF', 'Pad3']], shoulder: [['KeyQ', 'Mouse1', 'Pad11'], ['KeyT', 'Mouse1', 'Pad11']] };

export interface Settings {
  sensitivity: number;
  aimSensitivity: number;
  padSensitivity: number;
  touchSensitivity: number;
  /** Scale of the buttons on a touch screen. */
  touchSize: number;
  /** Touch only: fire while the crosshair covers somebody. */
  autoFire: boolean;
  invertY: boolean;
  aimSlowdown: boolean;
  swapSticks: boolean;
  toggleAim: boolean;
  toggleCrouch: boolean;
  toggleSprint: boolean;
  /** Fold the moment a piece key goes down. Off, the key only shows the ghost and Fire folds it. */
  instantFold: boolean;
  /** Take the weapon back as soon as the piece key is let go. */
  weaponBack: boolean;
  touchWeaponBack: boolean;
  master: number;
  effects: number;
  music: number;
  ambience: number;
  interfaceVolume: number;
  quality: 'auto' | Quality;
  dynamicResolution: boolean;
  fov: number;
  colours: keyof typeof ACCENTS;
  motion: 'system' | 'full' | 'reduced';
  shake: number;
  damageNumbers: boolean;
  /** The last five seconds again after every defeat. */
  replay: boolean;
  lessons: boolean;
  /** How clever the others are. Never how tough. */
  difficulty: Difficulty;
  bindings: Bindings;
}

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: 1, aimSensitivity: 1, padSensitivity: 1, touchSensitivity: 1, touchSize: 1, autoFire: false, invertY: false, aimSlowdown: true, swapSticks: false,
  toggleAim: false, toggleCrouch: false, toggleSprint: false, instantFold: true, weaponBack: false, touchWeaponBack: true,
  master: 0.8, effects: 1, music: 0.6, ambience: 0.7, interfaceVolume: 0.8,
  quality: 'auto', dynamicResolution: true, fov: 62,
  colours: 'standard', motion: 'system', shake: 1, damageNumbers: true, replay: true, lessons: true, difficulty: 'even',
  bindings: DEFAULT_BINDINGS,
};

export interface Records {
  drill: number;
  /** Seconds, or 0 when never finished. */
  course: number;
  /** Seconds to the high ring, or 0. */
  climb: number;
  matches: number;
  wins: number;
  /** Best place so far, or 0. */
  best: number;
  /** Most others unfolded in one match. */
  defeats: number;
  /** Lessons already completed. */
  lessons: string[];
  /** Counted over all matches, for the looks that are earned. */
  life: Life;
  /** Looks earned so far, and what is worn now. */
  album: string[];
  look: Look;
}

const SETTINGS_KEY = 'creasefall.settings.1';
const RECORDS_KEY = 'creasefall.records.1';

function read(key: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch { return {}; }
}

function write(key: string, value: unknown): void {
  // Private windows can refuse storage; the game then simply forgets.
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not stored */ }
}

/** Takes only known fields of the right type, so an old or damaged save cannot break the game. */
export function sanitize(saved: Record<string, unknown>): Settings {
  const out = structuredClone(DEFAULT_SETTINGS) as unknown as Record<string, unknown>;
  for (const [k, d] of Object.entries(DEFAULT_SETTINGS)) {
    if (k === 'bindings') continue;
    const v = saved[k];
    if (typeof v !== typeof d) continue;
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    out[k] = v;
  }
  const s = out as unknown as Settings;
  const range = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
  s.sensitivity = range(s.sensitivity, 0.1, 5); s.aimSensitivity = range(s.aimSensitivity, 0.1, 3); s.padSensitivity = range(s.padSensitivity, 0.2, 3);
  s.touchSensitivity = range(s.touchSensitivity, 0.2, 3); s.touchSize = range(s.touchSize, 0.75, 1.4);
  s.fov = range(s.fov, 50, 80); s.shake = range(s.shake, 0, 1);
  for (const k of ['master', 'effects', 'music', 'ambience', 'interfaceVolume'] as const) s[k] = range(s[k], 0, 1);
  if (!['auto', 'low', 'medium', 'high'].includes(s.quality)) s.quality = 'auto';
  if (!['standard', 'deutan', 'protan', 'tritan'].includes(s.colours)) s.colours = 'standard';
  if (!['system', 'full', 'reduced'].includes(s.motion)) s.motion = 'system';
  if (!['gentle', 'even', 'sharp'].includes(s.difficulty)) s.difficulty = 'even';
  const b = saved.bindings as Record<string, unknown> | undefined;
  const kept = new Set<Action>();
  for (const [a] of ACTIONS) {
    const v = b?.[a];
    if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => typeof x === 'string')) continue;
    if (MOVED[a]?.some((was) => was.every((c, n) => c === v[n]))) continue;
    s.bindings[a] = v as Binding;
    kept.add(a);
  }
  // An action newer than the save gives way to keys the player has chosen for something else.
  const taken = new Set([...kept].flatMap((a) => s.bindings[a]));
  if (kept.size) for (const [a] of ACTIONS) if (!kept.has(a)) s.bindings[a] = s.bindings[a].map((c) => (c && taken.has(c) ? '' : c)) as Binding;
  return s;
}

export const loadSettings = (): Settings => sanitize(read(SETTINGS_KEY));
export const saveSettings = (s: Settings): void => write(SETTINGS_KEY, s);

export const loadRecords = (): Records => readRecords(read(RECORDS_KEY));
export function readRecords(r: Record<string, unknown>): Records {
  const n = (k: string): number => (typeof r[k] === 'number' && Number.isFinite(r[k]) ? (r[k] as number) : 0);
  const album = Array.isArray(r.album) ? LOOKS.filter((i) => i.goal && (r.album as unknown[]).includes(lookKey(i))).map(lookKey) : [];
  return {
    drill: n('drill'), course: n('course'), climb: n('climb'),
    matches: n('matches'), wins: n('wins'), best: n('best'), defeats: n('defeats'),
    lessons: Array.isArray(r.lessons) ? r.lessons.filter((x): x is string => typeof x === 'string') : [],
    life: readLife(r.life), album, look: readLook(r.look, album),
  };
}
export const saveRecords = (r: Records): void => write(RECORDS_KEY, r);

/** Binds an input and frees it from whatever else used it, so nothing does two things at once. */
export function rebind(b: Bindings, action: Action, column: 0 | 1 | 2, code: string): void {
  if (code) {
    for (const [a] of ACTIONS) for (let i = 0; i < 3; i++) if (b[a][i] === code) b[a][i] = '';
  }
  b[action][column] = code;
}

const NAMES: Record<string, string> = {
  Mouse0: 'Left mouse', Mouse1: 'Middle mouse', Mouse2: 'Right mouse', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5',
  WheelUp: 'Wheel up', WheelDown: 'Wheel down', Space: 'Space', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift',
  ControlLeft: 'Left Ctrl', ControlRight: 'Right Ctrl', AltLeft: 'Left Alt', AltRight: 'Right Alt', MetaLeft: 'Left Meta', MetaRight: 'Right Meta',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace',
  CapsLock: 'Caps Lock', Backquote: 'Backquote', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
  Pad0: 'A / Cross', Pad1: 'B / Circle', Pad2: 'X / Square', Pad3: 'Y / Triangle', Pad4: 'LB / L1', Pad5: 'RB / R1', Pad6: 'LT / L2', Pad7: 'RT / R2',
  Pad8: 'View / Share', Pad9: 'Menu / Options', Pad10: 'Left stick', Pad11: 'Right stick', Pad12: 'D-pad up', Pad13: 'D-pad down', Pad14: 'D-pad left', Pad15: 'D-pad right', Pad16: 'Home',
};

const SHORT: Record<string, string> = { Pad0: 'A', Pad1: 'B', Pad2: 'X', Pad3: 'Y', Pad4: 'LB', Pad5: 'RB', Pad6: 'LT', Pad7: 'RT', Pad8: 'View', Pad10: 'LS', Pad11: 'RS', Pad12: '^', Pad13: 'v', Pad14: '<', Pad15: '>' };

/** The same in a few letters, for labels the size of a key. The four d-pad directions come back as ^ v < and >. */
export const inputShort = (code: string): string => SHORT[code] ?? inputName(code);

export function inputName(code: string): string {
  if (!code) return '';
  const known = NAMES[code];
  if (known) return known;
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Numpad ${code.slice(6)}`;
  return code;
}
