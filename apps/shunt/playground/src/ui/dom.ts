type Props = Record<string, string | number | boolean | EventListener>;
/** Small element builder: `h('button', { class: 'solid', onclick }, 'Drive')`. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (typeof v === 'function') e.addEventListener(k.slice(2), v); else if (v === true) e.setAttribute(k, ''); else if (v !== false) e.setAttribute(k, String(v)); }
  e.append(...children); return e;
}
/** Canvas sized for the display, with a context whose units are CSS pixels. */
export function sharp(width: number, height: number, label: string): { el: HTMLCanvasElement; c: CanvasRenderingContext2D } {
  const el = h('canvas', { role: 'img', 'aria-label': label }), d = Math.min(2, devicePixelRatio || 1); el.width = width * d; el.height = height * d; const c = el.getContext('2d')!; c.scale(d, d); return { el, c };
}
export const wheelNames = ['FL', 'FR', 'RL', 'RR'];
export const wheelColours = ['#338ced', '#e76624', '#00a888', '#d28e05'];
