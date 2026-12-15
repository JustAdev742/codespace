// Title screen and the lobby (party, chameleon pick, ready-up).
import { h, clear } from './dom.js';
import { ROLE_DEFS } from '../../../shared/roles.js';
import { ROLES, MIN_PLAYERS, MAX_PLAYERS, CUCKOO_MIN_PLAYERS } from '../../../shared/constants.js';
import { rgbToCss } from '../../../shared/colors.js';

export function buildMenu(ui) {
  const { settings, actions } = ui.ctx;
  const name = h('input.field', { type: 'text', maxLength: 16, placeholder: 'Your outlaw name', value: settings.name || '', autocomplete: 'off', spellcheck: false });
  const code = h('input.field.code', { type: 'text', maxLength: 4, placeholder: 'CODE', autocomplete: 'off', spellcheck: false, 'aria-describedby': 'cg-code-hint' });
  const err = h('p.error', { role: 'alert' });
  const who = () => { const n = name.value.trim() || 'Stranger'; settings.name = n; ui.ctx.saveSettings(); return n; };
  const pre = new URLSearchParams(location.search).get('room') || (location.pathname.length === 5 ? location.pathname.slice(1) : '');
  if (pre) code.value = pre.toUpperCase().slice(0, 4);
  code.addEventListener('input', () => { code.value = code.value.toUpperCase().replace(/[^A-Z]/g, ''); });
  const join = () => { if (code.value.length !== 4) { err.textContent = 'A posse code is four letters.'; code.focus(); return; } err.textContent = ''; actions.join(who(), code.value); };
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') (code.value ? join() : actions.create(who())); });
  const el = h('div.screen.menu.dim', { hidden: true },
    h('div.title', h('h1.logo', h('span.chroma', 'Chroma'), ' Gulch'), h('p.tagline', 'Steal the eggs. Mind the bumps. One of you is a bird.')),
    h('div.panel',
      h('label.lbl', { for: 'cg-name', text: 'Name' }), Object.assign(name, { id: 'cg-name' }),
      h('label.lbl', { for: 'cg-code', text: 'Join a posse' }), h('span.sr-only', { id: 'cg-code-hint', text: 'The four-letter code your host was given.' }),
      h('div.join', Object.assign(code, { id: 'cg-code' }), h('button.btn', { text: 'Join', onclick: join })),
      h('div.stack',
        h('button.btn.primary', { text: 'Start a new posse', onclick: () => { err.textContent = ''; actions.create(who()); } }),
        h('button.btn', { text: 'Ride solo with bots', onclick: () => { err.textContent = ''; actions.solo(who()); } }),
      ),
      err,
      h('div.links', h('button.btn.ghost.small', { text: 'How to play', onclick: () => ui.openHelp() }), h('button.btn.ghost.small', { text: 'Settings', onclick: () => ui.openSettings() })),
    ),
    h('div.foot', `${MIN_PLAYERS}–${MAX_PLAYERS} players · about 35 minutes · a traitor rides with ${CUCKOO_MIN_PLAYERS} or more · `,
      h('a', { href: 'licenses.txt', target: '_blank', rel: 'noopener', text: 'Licences' })),
  );
  return {
    el,
    setError(t) { err.textContent = t || ''; },
    /** Fill in a posse's code, so that riding back into it is one press of Join. */
    setCode(c) { if (c) code.value = String(c).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4); },
    focus() { (name.value ? code : name).focus(); },
  };
}

export function buildLobby(ui) {
  const { actions, state } = ui.ctx;
  const roomEl = h('div.roomcode', '----');
  const roster = h('ul.roster');
  const cards = h('div.cards');
  const status = h('span.hint', { role: 'status' });
  const notice = h('p.notice', { hidden: true, role: 'status' });
  const readyBtn = h('button.btn.gold', { text: 'Ready', onclick: () => actions.ready(!mineReady) });
  const startBtn = h('button.btn.primary', { text: 'Ride out', onclick: () => actions.start() });
  const copyBtn = h('button.btn.small', { text: 'Copy invite link', onclick: async () => {
    const url = `${location.origin}/?room=${room}`;
    try { await navigator.clipboard.writeText(url); copyBtn.textContent = 'Copied'; } catch { copyBtn.textContent = url; }
    setTimeout(() => { copyBtn.textContent = 'Copy invite link'; }, 1600);
  } });
  // the host's stepper for bot riders: without it a small posse could never make five, and so never meet the Cuckoo
  const botCount = h('output', { 'aria-live': 'polite', text: '0' });
  const fewer = h('button.btn.small', { type: 'button', text: '−', 'aria-label': 'Send a bot rider home', onclick: () => actions.bots(bots - 1) });
  const more = h('button.btn.small', { type: 'button', text: '+', 'aria-label': 'Invite a bot rider', onclick: () => actions.bots(bots + 1) });
  const botHint = h('p.hint');
  const botRow = h('div.bots', { hidden: true }, h('div.row', h('span.name', 'Bot riders'), h('span.grow'), fewer, botCount, more), botHint);
  const heading = h('h2', { tabIndex: -1, text: 'Pick your chameleon' }); // takes the keyboard when the lobby opens: a button would answer a key still held down
  let room = '', mineReady = false, bots = 0;
  const cardEls = {};
  for (const role of ROLES) {
    const d = ROLE_DEFS[role];
    const c = h('button.card', { type: 'button', onclick: () => actions.role(role), 'aria-pressed': 'false' }, // named by what is written on it
      h('div.swatch', { style: { background: `linear-gradient(135deg, ${rgbToCss(d.skin)}, ${rgbToCss(d.accent)})` } }),
      h('strong.nm', d.name), h('div.sub', d.title),
      h('dl', h('dt', `Raid — ${d.raid.name}`), h('dd', d.raid.text), h('dt', `Showdown — ${d.fight.name}`), h('dd', d.fight.text), h('dt', `Super — ${d.super.name}`), h('dd', d.super.text)),
    );
    cardEls[role] = c;
    cards.append(c);
  }
  const el = h('div.screen.lobby.dim', { hidden: true },
    h('div.side',
      h('div.panel', h('h3', 'Posse code'), roomEl, h('div.row', copyBtn, h('button.btn.small.ghost', { text: 'Leave', onclick: () => actions.leave() }))),
      h('div.panel', h('h3', 'The posse'), roster, botRow),
    ),
    h('div.panel', notice, heading, cards,
      h('div.actions', readyBtn, startBtn, status),
      h('hr.rule'),
      h('p.hint', 'Eggs are fragile. Drive gently, paint yourself the colour of the ground to slip past the birds, and watch your friends: with five or more riders, one of you is secretly a bird.'),
    ),
  );
  let lastCount = -1, lastRoom = '';
  return {
    el,
    focus() { heading.focus({ preventScroll: true }); },
    /** The line dropped: say so until the server answers again (its next word replaces this). */
    connectionLost() { notice.hidden = false; notice.textContent = 'Connection lost — riding back…'; },
    update(msg) {
      room = msg.room;
      notice.hidden = !msg.notice;
      if (notice.textContent !== (msg.notice || '')) notice.textContent = msg.notice || '';
      roomEl.textContent = msg.room === 'SOLO' ? 'SOLO' : msg.room;
      copyBtn.hidden = msg.room === 'SOLO';
      clear(roster);
      const me = state.myId, host = msg.host === me;
      const counts = {};
      for (const p of msg.players) {
        counts[p.role] = (counts[p.role] || 0) + 1;
        if (p.id === me) mineReady = p.ready;
        const d = ROLE_DEFS[p.role];
        roster.append(h('li', { class: p.id === me ? 'me' : '' },
          h('span.dot', { style: { background: rgbToCss(d.skin) } }),
          h('span.who', p.name, p.host ? h('span', { 'aria-hidden': 'true', title: 'Host', text: ' ★' }) : null, p.host ? h('span.sr-only', ' (host)') : null),
          h('span.tagx', { class: p.ready ? 'ready' : '', text: p.bot ? `${d.name} · Bot` : p.ready ? `${d.name} · Ready` : d.name }),
        ));
      }
      for (let i = msg.players.length; i < MIN_PLAYERS; i++) roster.append(h('li.empty', h('span'), h('span.who', msg.fill ? 'A bot will fill this saddle' : 'Waiting for a rider…'), h('span')));
      const mine = msg.players.find((p) => p.id === me);
      for (const role of ROLES) {
        const c = cardEls[role];
        c.classList.toggle('sel', !!mine && mine.role === role);
        c.setAttribute('aria-pressed', String(!!mine && mine.role === role));
        let t = c.querySelector('.taken');
        const others = (counts[role] || 0) - (mine && mine.role === role ? 1 : 0);
        if (others > 0) { if (!t) c.append((t = h('span.taken'))); t.textContent = `×${others}`; } else if (t) t.remove();
      }
      readyBtn.textContent = mineReady ? 'Not ready' : 'Ready';
      readyBtn.classList.toggle('gold', !mineReady);
      startBtn.hidden = !host;
      const humans = msg.players.filter((p) => !p.bot);
      const allReady = humans.every((p) => p.ready || p.id === msg.host);
      startBtn.disabled = !msg.canStart;
      const n = msg.players.length;
      // The count shown is the bots that will ride: the ones invited, or the ones the game will
      // put in the empty saddles anyway, whichever is more. So every press changes the posse.
      const fillTo = msg.fill ? Math.max(0, MIN_PLAYERS - humans.length) : 0;
      bots = Math.max(n - humans.length, fillTo);
      const riders = humans.length + bots, short = CUCKOO_MIN_PLAYERS - riders;
      botRow.hidden = !host;
      botCount.textContent = String(bots);
      fewer.disabled = bots <= fillTo;
      more.disabled = riders >= MAX_PLAYERS;
      botHint.textContent = short <= 0 ? `${riders} riders: one of them will be the Cuckoo.`
        : `${riders} riders: no Cuckoo. ${short === 1 ? 'One more' : `${short} more`} and there will be.`;
      // a rider arriving or leaving is heard, not just listed
      if (lastCount >= 0 && room === lastRoom && n !== lastCount) ui.ctx.audio?.play(n > lastCount ? 'ui.join' : 'ui.leave');
      lastCount = n; lastRoom = room;
      status.textContent = host
        ? (n < MIN_PLAYERS ? `${n} of ${MIN_PLAYERS} riders — bots fill the empty saddles.` : allReady ? (n >= CUCKOO_MIN_PLAYERS ? 'Everyone is ready. A Cuckoo will be among you.' : 'Everyone is ready. No Cuckoo with four riders.') : 'Waiting for riders to ready up (you can ride out anyway).')
        : 'The host rides out when the posse is ready.';
    },
  };
}
