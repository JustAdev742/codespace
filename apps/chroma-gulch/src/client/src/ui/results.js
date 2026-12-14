// How the ride ended.
import { h, show, clear } from './dom.js';

export function buildResults(ui) {
  const el = h('div.overlay.results', { hidden: true });
  return {
    el,
    get open() { return !el.hidden; },
    show(result) {
      clear(el);
      const r = result || {};
      el.append(h('div.panel', h('h2', r.title || 'The dust settles'), h('p', r.text || ''),
        h('div.row', h('button.btn.primary', { text: 'Ride again', onclick: () => ui.ctx.net.act('again') }), h('button.btn.ghost', { text: 'Leave', onclick: () => ui.ctx.actions.leave() }))));
      show(el, true);
    },
    hide() { show(el, false); },
  };
}
