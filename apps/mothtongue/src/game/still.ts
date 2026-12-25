// For anybody whom it makes ill when everything moves. Nothing that anybody does goes any slower: it is the picture that
// keeps still while they do it.

/** `on` is whether they would like that. */
export const still = { on: false };

/** The same for whatever is only a page. */
export function keepStill(on: boolean): void {
  still.on = on;
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('still', on);
}

/** How far something that would have crept closer has got, by `t`: as far as it does in its first second and a bit, and it stays there. */
export const creep = (t: number): number => (still.on ? 1.2 : t);

/** Whether their computer has been told so already. */
export const askedFor = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
