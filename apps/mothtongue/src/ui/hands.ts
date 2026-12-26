// The page that says which button does what, and is where to go for anybody who would sooner it didn't.

import type { Patch } from '../input/glass.ts';
import { binds, keyName, padName, sayKey, type Act, type Board, type Press } from '../input/keys.ts';
import { sewable } from './font.ts';
import { capSize, type Cell, type Item } from './menu.ts';
import { page } from './page.ts';
import { button, patch } from './patches.ts';
import { INK, RED, sew, tape, wideOf } from './sewn.ts';

/** One thing that can be done; the things that have to be pressed to do it, one after another; and what each of those is asked for as. */
interface Row {
  label: string;
  acts: readonly Act[];
  asks: readonly string[];
}
export const ROWS: readonly Row[] = [
  { label: 'Walk', acts: ['forward', 'left', 'back', 'right'], asks: ['which for forwards?', 'which for left?', 'which for back?', 'which for right?'] },
  { label: 'Look about', acts: ['lookUp', 'lookLeft', 'lookDown', 'lookRight'], asks: ['which for up?', 'which for left?', 'which for down?', 'which for right?'] },
  { label: 'Jump, and climb', acts: ['jump'], asks: ['press it now'] },
  { label: 'Throw yourself aside', acts: ['dodge'], asks: ['press it now'] },
  { label: 'Swing the Tongue', acts: ['strike'], asks: ['press it now'] },
  { label: 'Ring the Tongue', acts: ['ring'], asks: ['press it now'] },
  { label: 'See what they see', acts: ['glimpse'], asks: ['press it now'] },
  { label: 'Stop a while', acts: ['pause'], asks: ['press it now'] },
];
/** For as long as there is nobody else. */
const FRIEND: Row = { label: 'A friend joins, by a fire', acts: [], asks: [] };
/** What there is to do things with: a column each. */
export type Column = Board | 'pad';
const HEADS: Record<Column, string> = { keys: 'keys and mouse', pad: 'gamepad', half: 'your friend’s keys' };

const WHOLE: Record<string, string> = { Mouse0: 'left button', Mouse1: 'the wheel', Mouse2: 'right button' };
const name = (c: string): string => WHOLE[c] ?? keyName(c, sewable);
const uniq = (l: readonly string[]): string[] => [...new Set(l)];

/** What does it, in words. `held` is whether seeing what they see has to be held on to, and `theirs` is what somebody else has got their hand on. */
function does(row: Row, on: Column, make: string, held: boolean, theirs: (code: string) => boolean): { text: string; fixed?: boolean } {
  const [act] = row.acts;
  const start = padName(make, 9) === 'Menu' ? 'Start' : padName(make, 9);
  if (!act) return { text: on === 'pad' ? `${start}, on a second gamepad` : 'Enter', fixed: true };
  const hold = act === 'glimpse' && held ? 'hold ' : '';
  if (on === 'pad') {
    if (act === 'forward' || act === 'lookUp') return { text: (act === 'forward') === binds.crossed ? 'right stick' : 'left stick' };
    if (act === 'pause') return { text: start, fixed: true };
    return { text: hold + uniq(binds.pad[act as Press].map((n) => padName(make, n))).join(', or ') };
  }
  const map = binds[on];
  const free = (a: Act): readonly string[] => (on === 'keys' ? map[a].filter((c) => !theirs(c)) : map[a]);
  if (row.acts.length > 1) {
    const each = row.acts.map((a) => free(a)[0]).filter((c) => c !== undefined);
    // There is still a mouse.
    if (!each.length && act === 'lookUp' && on === 'keys') return { text: 'mouse', fixed: true };
    // Nobody at that end has anything to look about with. It looks where they are going.
    if (!each.length) return { text: '—', fixed: true };
    return { text: (act === 'lookUp' && on === 'keys' ? 'mouse, or ' : '') + each.map(name).join(' ') };
  }
  if (act === 'pause') return on === 'half' ? { text: 'Esc', fixed: true } : { text: uniq(map.pause.map(name)).join(', or ') };
  // Two will do. There may be a third, for whoever finds it.
  return { text: hold + uniq(free(act).filter((c) => c !== 'NumpadEnter').map(name)).slice(0, 2).join(', or ') };
}

/** Which of them somebody is choosing, and how far through it they have got. */
export interface Asked {
  row: number;
  on: Column;
  n: number;
  /** They pressed something that nobody can have. */
  no?: boolean;
}

export interface Told {
  /** What there is to be told about. */
  on: readonly Column[];
  /** There is nobody else here yet, but there could be. */
  alone: boolean;
  /** Which of those somebody is looking at. */
  col: { at: number };
  /** What they are in the middle of changing, if they are. */
  asked: () => Asked | null;
  /** What sort of gamepad it is. */
  make: () => string;
  held: () => boolean;
  /** Which keys are somebody else's for now. */
  theirs: (code: string) => boolean;
  act: (row: number, on: Column) => void;
}

/** The page itself: what is along the top of it, and a line for each thing there is to do. */
export function handsPage({ on, alone, col, asked, make, held, theirs, act }: Told): { top: () => HTMLElement; items: Item[] } {
  const rows = alone ? [...ROWS, FRIEND] : ROWS;
  const size = (): number => Math.min(capSize() * 0.8, page.w / 58);
  const cells = (r: Row, i: number): Cell[] =>
    on.map((c) => {
      const a = asked();
      const { text, fixed } = does(r, c, make(), held(), theirs);
      if (a?.row === i && a.on === c) return { text: a.no ? 'not that one' : (r.asks[a.n] as string), aloud: a.no ? 'Not that one.' : `${r.label}: ${r.asks[a.n]}`, asking: true };
      const aloud = `${HEADS[c]}, ${text.split(' ').map(sayKey).join(' ')}`;
      return { text, aloud: fixed ? aloud : `${aloud}. Press to change it.`, ...(fixed ? { fixed } : {}) };
    });
  /** As wide as the widest thing that could be in it, so that nothing moves over when somebody changes something. */
  const wide = (): number[] => {
    const s = size();
    return [Math.max(...rows.map((r) => wideOf(r.label, s))), ...on.map((c) => Math.max(wideOf(HEADS[c], s), wideOf('which for forwards?', s), ...rows.map((r) => wideOf(does(r, c, make(), held(), theirs).text, s))))];
  };
  const top = (): HTMLElement => {
    const s = size();
    const [first = 0, ...rest] = wide();
    const gap = s * 2.1;
    const strip = tape([''], { size: s, padX: s * 1.5, padY: s * 0.5, min: first + rest.reduce((n, w) => n + w + gap, 0) }, Math.min(2, devicePixelRatio), 17);
    strip.style.marginBottom = '-5px';
    const g = strip.getContext('2d') as CanvasRenderingContext2D;
    const y = s * 1.5;
    let x = s * 1.5 + first + gap;
    on.forEach((c, i) => {
      sew(g, `~${HEADS[c]}~`, x, y, s, INK, 3 + i);
      x += (rest[i] ?? 0) + gap;
    });
    return strip;
  };
  return { top, items: rows.map((r, i): Item => ({ kind: 'keys', label: r.label, size, wide, cells: () => cells(r, i), col, act: (c) => act(i, on[c] as Column) })) };
}

const FINGERS: readonly (readonly [Patch | 'walk' | 'look', string, string])[] = [
  ['walk', 'Walk', 'left thumb, anywhere'],
  ['ring', 'Ring the Tongue', 'then stand still'],
  ['look', 'Look about', 'right thumb, anywhere'],
  ['strike', 'Swing the Tongue', ''],
  ['glimpse', 'See what they see', 'hold it down'],
  ['jump', 'Jump, and climb', ''],
  ['pause', 'Stop a while', ''],
  ['dodge', 'Throw yourself aside', ''],
];

/** A thumb's worth of yarn, with a head on each end: this way, or that way. */
function slide(g: CanvasRenderingContext2D, r: number): void {
  g.lineCap = g.lineJoin = 'round';
  for (const [d, w, style] of [[1.4, 5, 'rgba(30,18,8,0.35)'], [0, 4.4, RED.color], [-0.6, 1.5, RED.shine]] as const) {
    g.strokeStyle = style;
    g.lineWidth = (w * r) / 22;
    g.beginPath();
    g.moveTo(-r * 0.86, d);
    g.quadraticCurveTo(0, -r * 0.34 + d, r * 0.86, d);
    for (const s of [-1, 1]) {
      g.moveTo(s * r * 0.5, -r * 0.46 + d);
      g.lineTo(s * r * 0.92, d);
      g.lineTo(s * r * 0.42, r * 0.28 + d);
    }
    g.stroke();
  }
}

/** The same page for somebody holding a pane of glass: the patches themselves, and what each is for. */
export function glassCard(): HTMLElement {
  const size = Math.min(capSize() * 0.8, page.w / 58);
  const small = size * 0.82;
  const row = Math.min(size * 4.6, (page.h * 0.94 - capSize() * 5) / 4.5);
  const r = row * 0.41;
  const gap = r * 2 + size * 1.1;
  const col = [0, 1].map((i) => Math.max(...FINGERS.filter((_, j) => j % 2 === i).map(([, a, b]) => Math.max(wideOf(a, size), wideOf(b, small)))));
  const [w0, w1] = col as [number, number];
  const pad = size * 1.6;
  const w = w0 + w1 + gap * 2 + size * 2.4;
  const high = row * 4 + size * 1.2;
  const px = Math.min(3, devicePixelRatio);
  const c = tape([''], { size, min: w, padX: pad, padY: (high - size * 1.12) / 2 }, px, 23);
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  FINGERS.forEach(([what, name, how], i) => {
    const x = pad + (i % 2 ? w0 + gap + size * 2.4 : 0);
    const y = size * 0.6 + row * (Math.floor(i / 2) + 0.5);
    g.save();
    g.translate(x + r, y);
    if (what === 'look') slide(g, r);
    else {
      const pic = what === 'walk' ? button(r * 0.86, px) : patch(what, r, px);
      const wide = parseFloat(pic.style.width);
      g.drawImage(pic, -wide / 2, -wide / 2, wide, wide);
    }
    g.restore();
    sew(g, name, x + gap, y + (how ? -size * 0.1 : size * 0.5), size, INK, 10 + i);
    if (how) sew(g, how, x + gap, y + size * 1.5, small, RED, 40 + i);
  });
  const f = document.createElement('figure');
  f.style.cssText = 'margin:0 0 calc(var(--h) * 1.6)';
  const cap = document.createElement('figcaption');
  cap.className = 'sr';
  cap.textContent = FINGERS.map(([, name, how]) => `${name}${how ? `: ${how}` : ''}.`).join(' ');
  f.append(c, cap);
  return f;
}
