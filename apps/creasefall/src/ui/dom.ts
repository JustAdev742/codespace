type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** Builds an element. `on…` keys add listeners, known properties are set directly, the rest are attributes. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k in el && k !== 'list' && k !== 'role' && !k.startsWith('aria')) (el as unknown as Props)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

const NS = 'http://www.w3.org/2000/svg';
export function svg(tag: string, props: Record<string, string | number> = {}, ...children: SVGElement[]): SVGElement {
  const el = document.createElementNS(NS, tag) as SVGElement;
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, String(v));
  el.append(...children);
  return el;
}

/** Writes text only when it changed, so an idle HUD costs no layout. */
export class Slot {
  private last: string | null = null;
  readonly el: Element;
  constructor(el: Element) { this.el = el; }
  set(v: string): void { if (v !== this.last) { this.last = v; this.el.textContent = v; } }
}

export class Style {
  private readonly last = new Map<string, string>();
  readonly el: HTMLElement | SVGElement;
  constructor(el: HTMLElement | SVGElement) { this.el = el; }
  set(name: string, v: string): void {
    if (this.last.get(name) === v) return;
    this.last.set(name, v);
    this.el.style.setProperty(name, v);
  }
}

export class Flag {
  private last: boolean | null = null;
  private readonly el: Element;
  private readonly name: string;
  constructor(el: Element, name: string) { this.el = el; this.name = name; }
  set(on: boolean): void { if (on !== this.last) { this.last = on; this.el.classList.toggle(this.name, on); } }
}

/** Restarts a CSS animation that is attached to a class. */
export function replay(el: HTMLElement | SVGElement, name: string): void {
  el.classList.remove(name);
  void el.getBoundingClientRect();
  el.classList.add(name);
}
