// Tiny DOM helpers. The UI is plain elements and CSS - no framework to ship or to fight.
/**
 * h('button.big', { onclick, text, title, dataset: {x: 1}, hidden: bool }, ...children)
 * The tag may carry classes ("div.a.b") and an id ("div#x").
 */
export function h(spec, props, ...kids) {
  const m = /^([a-z0-9]+)?(#[\w-]+)?((?:\.[\w-]+)*)$/i.exec(spec) || [];
  const el = document.createElement(m[1] || 'div');
  if (m[2]) el.id = m[2].slice(1);
  if (m[3]) el.className = m[3].slice(1).replace(/\./g, ' ');
  if (props && (typeof props !== 'object' || props.nodeType || Array.isArray(props))) { kids.unshift(props); props = null; }
  if (props) {
    for (const k in props) {
      const v = props[k];
      if (v === undefined || v === null) continue;
      if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v; // only ever used with literals from this codebase
      else if (k === 'class') el.className += (el.className ? ' ' : '') + v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'style') Object.assign(el.style, v);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k in el && k !== 'list') el[k] = v;
      else el.setAttribute(k, v);
    }
  }
  add(el, kids);
  return el;
}
export function add(el, kids) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
  return el;
}
export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
/** Set text only when it changed, so the HUD can be refreshed freely without thrashing layout. */
export function setText(el, text) { if (el._t !== text) { el._t = text; el.textContent = text; } }
export function toggle(el, cls, on) { if (!!el._c?.[cls] !== !!on) { (el._c || (el._c = {}))[cls] = !!on; el.classList.toggle(cls, !!on); } }
export function show(el, on) { if (el._s !== !!on) { el._s = !!on; el.hidden = !on; } }
export const css = (c) => `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;
export const hexCss = (n) => '#' + (n >>> 0).toString(16).padStart(6, '0').slice(-6);
