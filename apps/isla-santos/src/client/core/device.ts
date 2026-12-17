/**
 * What kind of device the game is running on, and how the game sits in its window.
 *
 * The whole game lives in the #stage element (index.html). Normally the stage is the window. A
 * phone held upright asks to be turned (UiSystem shows the turn screen); the page then rotates
 * with it. A phone whose screen will not rotate (rotation lock) can have the stage turned a
 * quarter turn instead, either way round, so it is played sideways on the long edge. Styles
 * measure against the stage (cqw, cqh, @container stage); code that reads a finger position goes
 * through localPoint() and stageDelta() below, so nothing else needs to know about the turn.
 */

/** True on a phone or tablet: the main pointer is a finger. A laptop with a touch screen is not one. */
export function touchFirstDevice(): boolean {
  if (typeof navigator === 'undefined' || typeof matchMedia !== 'function') return false;
  return (navigator.maxTouchPoints ?? 0) > 0 && matchMedia('(pointer: coarse)').matches;
}

/** Shorter screen edge below this (CSS px) is a phone; above it a tablet has room to play upright. */
export const PHONE_SHORT_EDGE = 600;

/** True on a phone (not a tablet): touch-first and a short screen edge under PHONE_SHORT_EDGE. */
export function phoneDevice(): boolean {
  if (!touchFirstDevice() || typeof screen === 'undefined') return false;
  return Math.min(screen.width, screen.height) < PHONE_SHORT_EDGE;
}

/**
 * The player's choice for a touch screen held upright (UserSettings.uprightPhone):
 * - 'auto': play sideways by turning the phone; a phone held upright is asked to turn.
 * - 'left' / 'right': the screen will not rotate (rotation lock), so the game turns instead,
 *   for a phone held with its top to the left or to the right.
 * - 'upright': play upright.
 */
export type UprightChoice = 'auto' | 'left' | 'right' | 'upright';

/** A quarter turn clockwise (1: the picture's top along the window's right edge), anticlockwise (-1) or none. */
export type StageTurn = 0 | 1 | -1;

export interface StagePlan {
  /** How the stage is turned. */
  turn: StageTurn;
  /** Show the turn screen: a phone held upright that has not chosen how to play. */
  ask: boolean;
  /** The choice to keep: a turned choice is dropped once the page has rotated by itself. */
  choice: UprightChoice;
}

/**
 * What the stage does for a window shape and a choice. `upright`: the window is taller than wide
 * on a touch-first device. A phone whose window has gone wide while the game was turned for it
 * evidently rotates its pages after all (rotation lock off), so the turn is forgotten and the
 * phone will be asked again next time it is held upright.
 */
export function planStage(choice: UprightChoice, upright: boolean, phone: boolean): StagePlan {
  if (!upright) return { turn: 0, ask: false, choice: phone && (choice === 'left' || choice === 'right') ? 'auto' : choice };
  if (choice === 'left') return { turn: 1, ask: false, choice };
  if (choice === 'right') return { turn: -1, ask: false, choice };
  return { turn: 0, ask: phone && choice === 'auto', choice };
}

/** True where turning the game is a choice at all: a touch-first device with an upright window. */
export function canTurnStage(): boolean {
  return typeof window !== 'undefined' && touchFirstDevice() && window.innerHeight > window.innerWidth;
}

/** The stage's turn now (index.html: #stage.sideways, plus .flip for anticlockwise). */
let turn: StageTurn = 0;

export function stageTurn(): StageTurn {
  return turn;
}

/** Whether the stage is turned either way. */
export function stageSideways(): boolean {
  return turn !== 0;
}

/** Turn the stage, or set it upright again. Returns true when that changed anything. */
export function setStageTurn(next: StageTurn): boolean {
  if (next === turn) return false;
  turn = next;
  const stage = typeof document !== 'undefined' ? document.getElementById('stage') : null;
  stage?.classList.toggle('sideways', next !== 0);
  stage?.classList.toggle('flip', next === -1);
  return true;
}

/** setStageTurn for the usual direction: a quarter turn clockwise, or none. */
export function setStageSideways(on: boolean): boolean {
  return setStageTurn(on ? 1 : 0);
}

export interface Point {
  x: number;
  y: number;
}

/**
 * A point in the window (clientX, clientY) as a point inside `el`, in the element's own CSS
 * pixels from its top left corner as the player sees it. Use instead of subtracting
 * getBoundingClientRect(): that is wrong while the stage is turned.
 */
export function localPoint(el: Element, clientX: number, clientY: number, out: Point = { x: 0, y: 0 }): Point {
  const r = el.getBoundingClientRect();
  if (turn === 1) {
    out.x = clientY - r.top;
    out.y = r.right - clientX;
  } else if (turn === -1) {
    out.x = r.bottom - clientY;
    out.y = clientX - r.left;
  } else {
    out.x = clientX - r.left;
    out.y = clientY - r.top;
  }
  return out;
}

/** A movement on the glass (window pixels) as the movement the player sees on the stage. */
export function stageDelta(dx: number, dy: number, out: Point = { x: 0, y: 0 }): Point {
  if (turn === 1) {
    out.x = dy;
    out.y = -dx;
  } else if (turn === -1) {
    out.x = -dy;
    out.y = dx;
  } else {
    out.x = dx;
    out.y = dy;
  }
  return out;
}

/**
 * Vertical field of view (degrees) that keeps at least `minHorizontal` degrees across on a narrow
 * (upright) view; on a wide view it is `vertical` unchanged.
 */
export function fovForAspect(vertical: number, aspect: number, minHorizontal = 58): number {
  if (!(aspect > 0)) return vertical;
  const rad = Math.PI / 180;
  const horizontal = 2 * Math.atan(Math.tan((vertical * rad) / 2) * aspect);
  if (horizontal >= minHorizontal * rad) return vertical;
  return Math.min(110, (2 * Math.atan(Math.tan((minHorizontal * rad) / 2) / aspect)) / rad);
}
