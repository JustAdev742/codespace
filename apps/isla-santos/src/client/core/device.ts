/**
 * What kind of device the game is running on, and how the game sits in its window.
 *
 * The whole game lives in the #stage element (index.html). Normally the stage is the window. On a
 * phone held upright it can be turned a quarter turn, so the player turns the phone and plays
 * sideways on the long edge even inside an app that never rotates its pages. Styles measure
 * against the stage (cqw, cqh, @container stage); code that reads a finger position goes through
 * localPoint() and stageDelta() below, so nothing else needs to know about the turn.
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

/** The player's choice for an upright touch screen (UserSettings.sideways). */
export type SidewaysChoice = 'auto' | 'on' | 'off';

/**
 * Whether the game should be turned sideways right now: only on a touch-first device whose
 * window is upright, and then on a phone by default (many apps never rotate their pages, and
 * upright leaves a phone a narrow strip), on a tablet only when asked.
 */
export function wantsSideways(choice: SidewaysChoice): boolean {
  if (typeof window === 'undefined' || !touchFirstDevice()) return false;
  if (!(window.innerHeight > window.innerWidth)) return false;
  return choice === 'on' || (choice === 'auto' && phoneDevice());
}

/** True where turning the game is a choice at all: a touch-first device with an upright window. */
export function canTurnStage(): boolean {
  return typeof window !== 'undefined' && touchFirstDevice() && window.innerHeight > window.innerWidth;
}

/** Whether the stage is turned a quarter turn clockwise (its top along the window's right edge). */
let sideways = false;

export function stageSideways(): boolean {
  return sideways;
}

/** Turn the stage or set it upright again. Returns true when that changed anything. */
export function setStageSideways(on: boolean): boolean {
  if (on === sideways) return false;
  sideways = on;
  if (typeof document !== 'undefined') document.getElementById('stage')?.classList.toggle('sideways', on);
  return true;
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
  if (sideways) {
    out.x = clientY - r.top;
    out.y = r.right - clientX;
  } else {
    out.x = clientX - r.left;
    out.y = clientY - r.top;
  }
  return out;
}

/** A movement on the glass (window pixels) as the movement the player sees on the stage. */
export function stageDelta(dx: number, dy: number, out: Point = { x: 0, y: 0 }): Point {
  if (sideways) {
    out.x = dy;
    out.y = -dx;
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
