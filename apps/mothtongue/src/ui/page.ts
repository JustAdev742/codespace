// How big the page is, and which way up. A phone that is being held upright, or that has been told never to
// turn round, has the whole thing laid on its side for it: whoever is holding it will do the rest.

export interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const page = {
  /** Wide and high for whoever is looking at it, whichever way the glass is. */
  w: innerWidth,
  h: innerHeight,
  turned: false,
  /** How far in the glass is really glass, past the notch and the rounded corners. */
  safe: { left: 0, top: 0, right: 0, bottom: 0 } as Edges,
};

/** Fingers, and nothing better. */
export const fingers = (): boolean => matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && !matchMedia('(any-pointer: fine)').matches);

const probe = document.createElement('i');
probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;width:0;height:0;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';

let sheet: HTMLElement | null = null;
const listeners: (() => void)[] = [];

function measure(): void {
  const [w, h] = [innerWidth, innerHeight];
  // Something held in two hands is wide enough either way up. Something held in one isn't.
  page.turned = fingers() && h > w * 1.25 && w < 600;
  page.w = page.turned ? h : w;
  page.h = page.turned ? w : h;
  const s = getComputedStyle(probe);
  const [t, r, b, l] = [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map((v) => parseFloat(v) || 0) as [number, number, number, number];
  page.safe = page.turned ? { left: t, top: r, right: b, bottom: l } : { left: l, top: t, right: r, bottom: b };
  if (!sheet) return;
  sheet.style.width = `${page.w}px`;
  sheet.style.height = `${page.h}px`;
  sheet.style.transform = page.turned ? `translate(${w}px,0) rotate(90deg)` : '';
  sheet.style.setProperty('--w', `${page.w / 100}px`);
  sheet.style.setProperty('--h', `${page.h / 100}px`);
  sheet.classList.toggle('wide', page.w / page.h > 1.25);
}

/** Something to put everything on. */
export function lay(root: HTMLElement): HTMLElement {
  if (sheet) return sheet;
  sheet = document.createElement('div');
  sheet.style.cssText = 'position:fixed;left:0;top:0;transform-origin:0 0;overflow:hidden';
  root.append(probe, sheet);
  measure();
  return sheet;
}

/** Whenever it is a different size, or the other way up. */
export function onTurn(f: () => void): void {
  listeners.push(f);
}

const changed = (): void => {
  const was = [page.w, page.h, page.turned, ...Object.values(page.safe)].join();
  measure();
  if ([page.w, page.h, page.turned, ...Object.values(page.safe)].join() !== was) for (const f of listeners) f();
};
window.addEventListener('resize', changed);
// Some phones say they have been turned before they know what size that makes them.
for (const wait of [60, 350, 900]) window.addEventListener('orientationchange', () => setTimeout(changed, wait));

/** Where somebody touched, as they see it. */
export function spot(e: { clientX: number; clientY: number }): { x: number; y: number } {
  return page.turned ? { x: e.clientY, y: innerWidth - e.clientX } : { x: e.clientX, y: e.clientY };
}

/** Where something is, as they see it. */
export function place(el: Element): Edges {
  const r = el.getBoundingClientRect();
  return page.turned ? { left: r.top, right: r.bottom, top: innerWidth - r.right, bottom: innerWidth - r.left } : { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
}
