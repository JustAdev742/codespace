// How the ride ended: who won and why, who the Cuckoo was, what became of the eggs, and the
// whole story of the three days, including everything that was hidden while it happened.
import { h, show, clear, setText } from './dom.js';
import { TEAM } from '../../../shared/constants.js';
import { ROLE_DEFS } from '../../../shared/roles.js';
import { rgbToCss } from '../../../shared/colors.js';

const WINNER = { posse: 'The posse wins', cuckoo: 'The Cuckoo wins', birds: 'The gangs keep their valley' };
const GOLDEN = ['', 'in pieces held together by hope', 'cracked, but whole', 'without a scratch'];
const COLS = [
  ['Lifted', 'Eggs picked up', 'carried'], ['Stowed', 'Eggs put in the crate', 'banked'], ['Dropped', 'Eggs dropped or knocked loose', 'dropped'],
  ['Pecked', 'Hits taken', 'hits'], ['Dazed', 'Times knocked silly', 'dazes'], ['Seen', 'Times a bird spotted them', 'spotted'],
  ['Photos', 'Landmarks photographed', 'photos'], ['Drove', 'Metres at the reins', 'drove'],
];
const clockText = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function buildResults(ui) {
  const el = h('div.overlay.results', { hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'How the ride ended' });
  let againBtn = null, waitEl = null, asked = false, shownFor = null;

  function tile(value, label, cls = '') { return h('div.tile', { class: cls }, h('b', String(value)), h('span', label)); }

  function build(r) {
    const { state } = ui.ctx;
    const ck = r.cuckoo;
    const iAmCuckoo = !!ck && ck.id === state.myId;
    const won = iAmCuckoo ? r.winner === 'cuckoo' : r.winner === 'posse';
    const eggs = r.eggs || { good: 0, cracked: 0, fake: 0, fakesFound: 0, golden: 0, delivered: 0 };
    asked = false;

    const banner = h('header.banner', { class: r.winner },
      h('small', WINNER[r.winner] || ''),
      h('h2', r.title || 'The dust settles'),
      h('p', r.text || ''),
      r.winner === 'posse' ? h('div.stars', { 'aria-label': `${r.stars} of 3 stars` }, [1, 2, 3].map((i) => h('span', { class: i <= r.stars ? 'on' : '', text: '★' }))) : null,
      h('p.you', { class: won ? 'won' : 'lost', text: iAmCuckoo ? (won ? 'You were the Cuckoo, and it worked.' : 'You were the Cuckoo. The posse got its egg out anyway.') : won ? 'You rode with the winners.' : r.winner === 'cuckoo' ? 'The Cuckoo beat you this time.' : 'The valley beat you this time.' }));

    const reveal = ck
      ? h('section.reveal.secret-card',
        h('small', 'The Cuckoo'),
        h('div.who', h('span.dot', { style: { background: rgbToCss(ROLE_DEFS[ck.role].skin) } }), h('b', ck.name + (iAmCuckoo ? ' (you)' : '')), h('span', ` — ${ROLE_DEFS[ck.role].name}`)),
        h('p', `${ck.swaps ? `Swapped ${plural(ck.swaps, 'egg')} for painted stones` : 'Never managed a single swap'}${ck.whistles ? `, whistled for the gang ${ck.whistles === 1 ? 'once' : `${ck.whistles} times`}` : ''}. ${ck.out ? 'The posse found it out and it finished the ride with the birds.' : 'Nobody ever threw it out.'}`))
      : h('section.reveal', h('small', 'The Cuckoo'), h('p', 'There was no Cuckoo on this ride. Whatever went wrong, the posse did it to itself.'));

    const tally = h('section.tiles',
      tile(eggs.good, 'good eggs', 'good'), tile(eggs.cracked, 'cracked'),
      tile(eggs.fakesFound, 'fakes found at the fire'), tile(eggs.fake, 'fakes never found', eggs.fake ? 'bad' : ''),
      tile(r.cleanRaids, r.cleanRaids === 1 ? 'clean raid' : 'clean raids'),
      tile(eggs.golden ? GOLDEN[eggs.golden] : r.winner === 'posse' ? 'out' : 'lost', 'the Golden Egg', eggs.golden ? 'gold' : 'bad wide'),
      tile(r.score, 'score', 'score'));
    if (eggs.golden) tally.children[5].classList.add('wide');

    const players = r.players || [];
    const table = h('table.evidence',
      h('thead', h('tr', h('th', { scope: 'col', text: 'Rider' }), COLS.map(([hd, tip]) => h('th', { scope: 'col', title: tip, text: hd })))),
      h('tbody', players.map((p) => h('tr', { class: p.cuckoo ? 'cuckoo' : p.team === TEAM.RANGER ? 'ranger' : '' },
        h('th', { scope: 'row' }, h('span.dot', { style: { background: rgbToCss(ROLE_DEFS[p.role].skin) } }), h('span', p.name + (p.id === state.myId ? ' (you)' : '')),
          h('em', [ROLE_DEFS[p.role].name, p.cuckoo ? 'the Cuckoo' : p.team === TEAM.RANGER ? 'lone ranger' : '', p.bot ? 'bot' : ''].filter(Boolean).join(' · '))),
        COLS.map(([, tip, key]) => h('td', { title: tip, text: String(p[key] ?? 0) }))))));

    // the story, a day at a time, with the hidden parts shown at last
    const days = new Map();
    for (const entry of r.log || []) { if (!days.has(entry.day)) days.set(entry.day, []); days.get(entry.day).push(entry); }
    const story = h('details.story', h('summary', 'The whole story'),
      [...days].map(([day, list]) => h('div.day', h('h4', day ? `Day ${day}` : 'Dusty Fork'),
        h('ul', list.map((x) => h('li', { class: x.kind }, h('time', clockText(x.t)), h('span', x.text)))))));

    againBtn = h('button.btn.primary', { type: 'button', text: 'Ride again', onclick: () => { if (asked) return; asked = true; ui.ctx.net.act('again'); againBtn.disabled = true; setText(waitEl, 'Waiting for the rest of the posse…'); } });
    waitEl = h('span.hint');
    const leave = h('button.btn.ghost', { type: 'button', text: 'Leave', onclick: () => ui.ctx.actions.leave() });

    clear(el).append(h('div.panel', banner, reveal, tally, h('h3', 'The posse'), h('div.scroll', table), story, h('div.row.actions', againBtn, leave, waitEl)));
    return againBtn;
  }

  return {
    el,
    get open() { return !el.hidden; },
    show(result) {
      const r = result || {};
      if (shownFor === r && !el.hidden) return;
      shownFor = r;
      const focus = build(r);
      show(el, true);
      ui.hud.el.classList.add('away'); // the sheet says it all: nothing of the HUD is left peering round its edges
      ui.syncInert();
      focus.focus({ preventScroll: true });
      el.firstChild.scrollTop = 0;
    },
    hide() { show(el, false); shownFor = null; ui.hud.el.classList.remove('away'); },
    /** Counts down to the ride back to Dusty Fork. */
    update() {
      if (el.hidden || asked || !waitEl) return;
      const g = ui.ctx.state.g, hold = (g.s && g.s.hold) || 0;
      if (hold) setText(waitEl, `Back to Dusty Fork in ${Math.max(0, Math.ceil(hold - g.t))} s`);
    },
  };
}
