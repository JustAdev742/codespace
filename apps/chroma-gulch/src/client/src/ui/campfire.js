// The campfire: the crate is counted out loud, the day's record goes round the fire, anyone
// may call a vote, and the night ends on a would-you-rather. Everything shown here is public
// state except the Cuckoo's card, which only ever arrives in the Cuckoo's own snapshot.
import { h, show, clear, setText, toggle } from './dom.js';
import { PHASE, TEAM, CUCKOO_MIN_PLAYERS } from '../../../shared/constants.js';
import { ROLE_DEFS } from '../../../shared/roles.js';
import { rgbToCss } from '../../../shared/colors.js';

const OUTCOME = {
  clean: 'The posse rode out with nobody the wiser.',
  sweep: 'Every egg lifted, and nobody the wiser.',
  dawn: 'The watch came back, and the posse cleared out in time.',
  won: 'Spotted — and the posse held the nest.',
  lost: 'Spotted — and the gang ran the posse off.',
};
const MIN_POSSE = 3; // mirrors the server: a vote can never thin the posse below this
const SPOTTER = { sentry: 'a sentry', patrol: 'a patrol', sitter: 'the sitter', pecker: 'a pecker', runner: 'a runner', spitter: 'a spitter', megaGull: 'the giant gull', miniEmu: 'one of the little emus', vultureEye: 'a lookout', boss: 'Don Gallo', turncoat: 'the turncoat' };
// [header, tooltip, column in a report row, flag the highest value]
const COLS = [
  ['Lifted', 'Eggs picked up', 1, false],
  ['Stowed', 'Eggs put in the crate', 2, false],
  ['Lid', 'Times they opened the crate', 7, true],
  ['Drove', 'Metres at the reins', 5, false],
  ['Cracked', 'Eggs cracked in the crate while they drove', 6, true],
  ['Seen', 'Times a bird spotted them', 3, true],
  ['Pecked', 'Hits taken', 8, false],
  ['Dazed', 'Times knocked silly', 4, false],
];
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const secs = (s) => `${Math.max(0, Math.ceil(s))}`;
/** Says which of a pair of buttons is the one chosen, to those who cannot see which is lit. */
const pressed = (el, on) => { if (el._p !== on) { el._p = on; el.setAttribute('aria-pressed', String(on)); } };
// A button that has just come up takes no click from a pointer for a moment: a pointer resting where the last one was
// would press what took its place (the vote's "Let them stay" lands where "I've said my piece" was). A key, or a screen
// reader, presses what has the focus, and a new button has to be reached first, so their clicks (detail 0) go through.
const SETTLE_MS = 1000;
const now = () => performance.now();
/** A line of text that keeps the height of the longest it can say, so what is under it never moves as it changes. */
function slot(cls, ...alts) {
  const live = h('span'), sizer = h('span.sizer', { 'aria-hidden': 'true' });
  const el = h(`p.slot${cls}`, live, sizer);
  el._live = live;
  el._alts = (texts) => { const k = texts.join('\n'); if (sizer._k !== k) { sizer._k = k; clear(sizer).append(...texts.map((t) => h('span', t))); } };
  el._alts(alts);
  return el;
}

export function buildCampfire(ui) {
  const { state, net } = ui.ctx;
  const audio = () => ui.ctx.audio;
  const name = (id) => (id === state.myId ? 'You' : state.name(id));
  const they = (id) => state.name(id);
  const dot = (id) => { const r = state.roster.get(id); return h('span.dot', { style: { background: r && r.team !== TEAM.BIRD ? rgbToCss(ROLE_DEFS[r.role].skin) : '#23262e' } }); };
  const posseSize = () => { let n = 0; for (const r of state.roster.values()) if (r.team === TEAM.POSSE) n++; return n; };
  const iVote = () => state.you.team === TEAM.POSSE;

  const sheetTitle = h('h3'), sheetOutcome = h('p.outcome'), sheetLines = h('ul.lines'), table = h('table.evidence'), sheetCrate = h('p.incrate');
  const whoHead = h('h4', 'Who did what today');
  const sheetBody = h('div.body', sheetOutcome, sheetLines, sheetCrate, whoHead, table);
  const fold = h('button.fold', { type: 'button', 'aria-expanded': 'true', title: 'Fold the sheet away', text: '–', onclick: () => foldSheet(sheetBody.hidden) });
  const sheet = h('div.camp-sheet.panel', h('div.head', sheetTitle, fold), sheetBody);
  const stage = h('div.camp-stage.panel', { 'aria-live': 'polite' });
  const secret = h('div.camp-secret.secret-card', { hidden: true });
  const talk = h('div.camp-talk');
  const pad = h('div.camp-pad', { 'aria-hidden': 'true', hidden: true });
  const el = h('div.campui', { hidden: true }, sheet, secret, h('div.camp-bottom', talk, stage), pad);
  // A window held upright scrolls the whole column (app.css), the sheet at its foot. Folding the sheet there takes away
  // what was below the fold, and a column scrolled down would be pulled down to its new end, the fold with it, and a
  // second click would land on whatever came up under the pointer. So the room the fold took away stays, as a blank at the
  // foot of the column, until the column is scrolled back up past it or the sheet unfolds.
  let padPx = 0;
  const setPad = (px) => {
    padPx = Math.max(0, Math.ceil(px)); pad.style.height = `${padPx}px`;
    // the column's gap before it is taken back, so the blank adds exactly its own height to how far the column scrolls
    if (padPx && !pad.style.marginTop) pad.style.marginTop = `-${parseFloat(getComputedStyle(el).rowGap) || 0}px`;
    show(pad, padPx > 0);
  };
  function foldSheet(open) {
    const col = upright.matches ? el : null, y0 = fold.getBoundingClientRect().top, s0 = col ? col.scrollTop : 0;
    // the browser's own scroll anchoring would answer the column being pulled down too, and the two together overshoot
    if (col) { col.style.overflowAnchor = 'none'; requestAnimationFrame(() => { col.style.overflowAnchor = ''; }); }
    show(sheetBody, open); fold.textContent = open ? '–' : '+'; fold.setAttribute('aria-expanded', String(open));
    if (open || !col) { setPad(0); return; }
    if (fold.getBoundingClientRect().top - y0 <= 0.5) return; // the column still reaches as far as it was scrolled
    // It was pulled back to its new end. A blank at the foot just tall enough lets it scroll back to where it was: given
    // ample room first, then trimmed by what it can scroll past that (the column may now be shorter than the screen).
    setPad(s0 + col.clientHeight);
    setPad(padPx - (col.scrollHeight - col.clientHeight - s0));
    col.scrollTop = s0;
  }
  el.addEventListener('scroll', () => {
    if (!padPx) return;
    // as much of the blank as keeps the column scrolling this far; at the top none is (and then this sum would not hold)
    const need = el.scrollTop < 1 ? 0 : el.scrollTop + el.clientHeight - (el.scrollHeight - padPx);
    if (need < padPx) setPad(need); // scrolled up: the blank goes as it leaves the screen, so nothing in sight moves
  }, { passive: true });

  let active = false, day = 0, sub = '', clock = 0, iAccused = false, cardWon = null, settleAt = 0;
  let voteButtons = [];
  /** A click that may press el: not a pointer's on a button that came up a moment ago (SETTLE_MS) */
  const settled = (e, el) => !e || e.detail === 0 || now() >= Math.max(settleAt, (el && el._settleAt) || 0);
  // tally
  let eggEls = [], revealed = 0, counts = [0, 0, 0], tallyNote = null, tallyNums = null, tallyDone = false;
  // talk / vote / poll
  let timeEl = null, readyBtn = null, talkNote = null, chips = new Map(), cardA = null, cardB = null, pollNote = null, yesBtn = null, noBtn = null;
  let seat = new Map(); // a rider's place in the roster: chips keep that order, so a card's row of them only ever fills in

  function fillSheet(s) {
    const r = s.report || {};
    setText(sheetTitle, `${r.nest || 'The day'} · the tally sheet`);
    setText(sheetOutcome, OUTCOME[r.outcome] || '');
    clear(sheetLines);
    const add = (text, cls = '') => sheetLines.append(h('li', { class: cls, text }));
    add(`Started the day with ${r.start}. Took ${r.haul} of ${r.clutch} from the nest.`);
    const a = r.alarm;
    if (a) add(a.how === 'seen' ? `The alarm: ${they(a.by)} was spotted${SPOTTER[a.bird] ? ` by ${SPOTTER[a.bird]}` : ''}.` : a.how === 'whistle' ? 'The alarm: somebody whistled for the gang. Nobody saw who.' : 'The alarm: the watch came back before the posse was clear.', 'warn');
    for (const [id, n] of r.horns || []) add(`${they(id)} leaned on the buggy’s horn${n > 1 ? ` ${n} times` : ''} at the nest.`, 'warn');
    if (r.lost) add(`The gang took back ${plural(r.lost, 'egg')}.`, 'warn');
    if (r.clean) add(`A clean raid: +${r.clean} to the posse’s score.`, 'good');
    if (r.heat) add(`Word travels. ${r.heat}`, 'warn');
    // the evidence
    clear(table);
    voteButtons = [];
    const rows = r.rows || [];
    const tops = COLS.map(([, , c, flag]) => (flag ? Math.max(0, ...rows.map((x) => x[c])) : 0));
    table.append(h('thead', h('tr', h('th', { scope: 'col', text: 'Rider' }), COLS.map(([hd, tip]) => h('th', { scope: 'col', title: tip, text: hd })), h('th', { scope: 'col' }, h('span.sr-only', 'Vote')))));
    const body = h('tbody');
    for (const row of rows) {
      const id = row[0], ro = state.roster.get(id);
      if (!ro) continue;
      const btn = h('button.btn.small', { type: 'button', text: 'Vote', 'aria-label': `Call a vote on ${ro.name}`, hidden: true, onclick: (e) => { if (settled(e, e.currentTarget)) net.act('accuse', { target: id }); } });
      voteButtons.push({ id, btn });
      body.append(h('tr', { class: ro.team === TEAM.BIRD ? 'bird' : ro.team === TEAM.RANGER ? 'ranger' : '' },
        h('th', { scope: 'row' }, h('span.who', dot(id), h('span', ro.name + (id === state.myId ? ' (you)' : '')), ro.team === TEAM.BIRD ? h('em', 'with the birds') : ro.team === TEAM.RANGER ? h('em', 'lone ranger') : null)),
        COLS.map(([, tip, c], i) => h('td', { title: tip, class: tops[i] > 0 && row[c] === tops[i] ? 'top' : '', text: String(row[c]) })),
        h('td.act', btn)));
    }
    table.append(body);
    setText(sheetCrate, 'The crate: counting…');
  }
  function crateLine(s) {
    const t = s.tally, n = t.eggs.length, r = s.report || {};
    const missing = Math.max(0, (r.start || 0) + (r.haul || 0) - n);
    let text = `The crate tonight: ${t.good} good`;
    if (t.cracked) text += `, ${t.cracked} cracked`;
    if (t.fake) text += `, ${plural(t.fake, 'painted stone')} (on the fire now)`;
    if (missing) text += `. ${plural(missing, 'egg')} never made it to the fire`;
    setText(sheetCrate, text + '.');
    return missing;
  }
  function refreshVoteButtons(s) {
    const can = sub === 'talk' && iVote() && !iAccused && s.votesLeft > 0 && posseSize() > MIN_POSSE;
    for (const { id, btn } of voteButtons) {
      const r = state.roster.get(id), on = can && id !== state.myId && !!r && r.team === TEAM.POSSE;
      if (on && btn.hidden) btn._settleAt = now() + SETTLE_MS; // it comes up where the pointer may already be
      show(btn, on);
    }
  }
  /** The Cuckoo's card, on screen only for the Cuckoo, from the moment the fire is lit until it goes out: it comes and goes
   *  with the fire, not with the talk, so the tally sheet under it never jumps. The room takes the card back as the poll is
   *  settled; it stays up through the result all the same. */
  function refreshSecret(s) {
    const card = state.me && state.me.ck && state.me.ck.card;
    const on = !!card && !!s.poll && card.poll === s.poll.id;
    if (!on && sub === 'result' && secret._w) return;
    show(secret, on);
    if (!on) { secret._w = null; return; }
    const want = s.poll[card.want];
    if (secret._w !== want.label) {
      secret._w = want.label;
      clear(secret).append(h('small', 'Your card — nobody else sees this'), h('p.q', 'Tonight’s question will be: ', h('em', s.poll.q)), h('p', 'Get ', h('b', `“${want.label}”`), ' chosen and you earn one more swap tomorrow. Votes are public: argue for it carefully.'));
    }
  }
  const chipEl = (id) => h('span.vote-chip', dot(id), h('span', they(id)));
  const chip = (id) => { const c = chipEl(id); c._id = id; chips.set(id, c); return c; };

  // --- the count ---------------------------------------------------------------
  function buildTally(s) {
    const t = s.tally, n = t.eggs.length;
    eggEls = t.eggs.map(() => h('span.cegg'));
    revealed = 0; counts = [0, 0, 0]; tallyDone = false;
    tallyNote = h('p.cnote', n ? `${plural(n, 'egg')} in the crate. Tip them out by the fire…` : 'The lid comes off…');
    tallyNums = [h('b', '0'), h('b', '0'), h('b', '0')];
    clear(stage).append(h('h2', 'Counting the crate'), h('div.cstrip', eggEls),
      h('div.ctotals', h('span.good', tallyNums[0], ' good'), h('span.cracked', tallyNums[1], ' cracked'), h('span.fake', tallyNums[2], ' painted stones')), tallyNote);
  }
  function updateTally(s) {
    const t = s.tally, n = t.eggs.length;
    const shown = Math.max(0, Math.min(n, Math.floor((clock - t.lead) / t.per) + 1));
    const quiet = shown - revealed > 2; // arrived mid-count: catch up without the fanfare
    while (revealed < shown) {
      const kind = t.eggs[revealed][1];
      eggEls[revealed].classList.add('on', kind === 0 ? 'good' : kind === 1 ? 'cracked' : 'fake');
      if (!quiet) {
        if (kind === 0) audio()?.play('crate.count', { pitch: 1 + 0.03 * counts[0] });
        else audio()?.play(kind === 1 ? 'crate.cracked' : 'crate.fake');
      }
      counts[kind]++; revealed++;
      setText(tallyNums[kind], String(counts[kind]));
      if (kind === 2) setText(tallyNote, 'A painted stone. Somebody at this fire put it there.');
      else if (kind === 1 && counts[2] === 0) setText(tallyNote, 'Cracked. It still counts, for half.');
    }
    if (!tallyDone && revealed >= n && clock > t.lead + n * t.per + 0.5) {
      tallyDone = true;
      const missing = crateLine(s);
      if (n === 0) { setText(tallyNote, 'Empty. There is nothing in the crate at all.'); audio()?.play('crate.missing'); return; }
      let text = t.fake ? `${plural(t.fake, 'painted stone')} in the crate. Somebody at this fire put ${t.fake === 1 ? 'it' : 'them'} there.` : t.cracked ? `${t.good} good and ${t.cracked} cracked. No stones tonight.` : `All ${t.good} good. No stones tonight.`;
      if (missing) { text += ` And ${plural(missing, 'egg')} never made it to the fire.`; audio()?.play('crate.missing'); }
      setText(tallyNote, text);
    }
  }

  // --- talk --------------------------------------------------------------------
  function buildTalk(s) {
    timeEl = h('span.countdown');
    // both its labels are in it, one hidden, so it keeps the width of the longer: pressing it moves nothing beside or below it
    readyBtn = h('button.btn.primary.swap', { type: 'button', onclick: (e) => { if (!settled(e)) return; const on = !((state.g.s && state.g.s.ready) || []).includes(state.myId); net.act('campReady', { on }); } },
      h('span', 'I’ve said my piece'), h('span.off', 'Wait, one more thing'));
    // who is ready, in a line as tall as the whole roster's names would make it: the Vote buttons below it never move
    talkNote = slot('.hint', 'Ready to move on: nobody yet', `Ready to move on: ${[...state.roster.values()].map((r) => r.name).join(', ')}`);
    const lines = [];
    if (state.you.team === TEAM.RANGER) lines.push(h('p', 'You ride alone now: you can talk, but you have no vote at this fire.'));
    else if (state.you.team === TEAM.BIRD) lines.push(h('p', 'You are with the gang now. Listen in. They cannot stop you.'));
    else if (posseSize() <= MIN_POSSE) lines.push(h('p', 'The posse is too thin to throw anyone else out.'));
    else if (s.votesLeft > 0) lines.push(h('p', `Anyone may call a vote to throw a rider out of the posse: use the sheet. ${s.votesLeft > 1 ? `${s.votesLeft} votes` : 'One vote'} left tonight.`));
    else lines.push(h('p', 'No more votes tonight.'));
    if (s.poll) lines.push(h('p.next', 'Then the posse decides: ', h('em', s.poll.q)));
    clear(stage).append(h('div.head', h('h2', 'Talk it over'), timeEl), ...lines, h('div.row', readyBtn, h('span.hint.keyonly', h('kbd', 'Enter'), ' to talk'), h('span.hint.touchonly', 'Chat, top right, to talk')), talkNote);
  }
  function updateTalk(s) {
    setText(timeEl, secs(s.talk));
    const ready = s.ready || [], mine = ready.includes(state.myId);
    toggle(readyBtn, 'down', mine);
    toggle(readyBtn.firstChild, 'off', mine); toggle(readyBtn.lastChild, 'off', !mine);
    setText(talkNote._live, `Ready to move on: ${ready.length ? ready.map(they).join(', ') : 'nobody yet'}`);
  }

  // --- the vote ----------------------------------------------------------------
  function buildVote(s) {
    const v = s.vote;
    if (!v) return;
    timeEl = h('span.countdown');
    chips = new Map();
    const voters = [...state.roster.values()].filter((r) => r.team === TEAM.POSSE);
    yesBtn = h('button.btn.primary', { type: 'button', onclick: (e) => { if (settled(e)) cast(true); } }, 'Throw them out ', h('kbd.keyonly', 'Y'));
    noBtn = h('button.btn', { type: 'button', onclick: (e) => { if (settled(e)) cast(false); } }, 'Let them stay ', h('kbd.keyonly', 'N'));
    const mineTarget = v.target === state.myId;
    clear(stage).append(
      h('div.head', h('h2', `${name(v.by)} call${v.by === state.myId ? '' : 's'} a vote`), timeEl),
      h('p.q', 'Throw ', h('b', mineTarget ? 'you' : they(v.target)), ' out of the posse?'),
      iVote() ? h('div.row', yesBtn, noBtn) : h('p.hint', 'You have no vote at this fire.'),
      h('div.chips', voters.map((r) => chip(r.id))),
      h('p.hint', 'More for than against, and at least two for. Nobody leaves the game: a Cuckoo joins the birds, a loyal rider rides alone.'));
  }
  function cast(yes, key = false) { if (sub === 'vote' && iVote()) { net.act('vote', { yes: yes ? 1 : 0 }); if (key) audio()?.play('ui.click'); } }
  function updateVote(s) {
    const v = s.vote;
    if (!v) return;
    setText(timeEl, secs((state.rules.voteTime || 22) - clock));
    for (const [id, c] of chips) { const x = v.votes[id]; toggle(c, 'yes', x === 1); toggle(c, 'no', x === 0); toggle(c, 'wait', x === undefined); }
    const mine = v.votes[state.myId];
    if (yesBtn) { toggle(yesBtn, 'down', mine === 1); toggle(noBtn, 'down', mine === 0); pressed(yesBtn, mine === 1); pressed(noBtn, mine === 0); }
  }
  function buildVerdict(s) {
    const v = s.verdict;
    if (!v) return;
    const who = they(v.target), me = v.target === state.myId;
    let big, text, cls;
    if (!v.out) { big = 'The vote fails'; text = `${v.yes} for, ${v.no} against. ${me ? 'You stay' : `${who} stays`} with the posse.`; cls = 'safe'; }
    else if (v.was === 'cuckoo') {
      big = me ? 'You are found out' : `${who} was the Cuckoo`;
      text = me ? 'The paint comes off. You fly with the gang now: be waiting at the next nest.' : 'The paint comes off and it flies back to the gang. It will be waiting at the next nest.';
      cls = 'cuckoo';
    } else {
      big = me ? 'You were loyal' : `${who} was loyal`;
      const more = state.roster.size >= CUCKOO_MIN_PLAYERS ? ' The Cuckoo is still at this fire.' : '';
      text = me ? `Thrown out by your own posse. You ride alone now: scout, fight, but the crate is theirs.${more}` : `The posse threw out one of its own. ${who} rides alone now.${more}`;
      cls = 'loyal';
    }
    clear(stage).append(h('div.verdict', { class: cls }, h('div.big', big), h('p', text), v.out ? h('p.hint', `${v.yes} for, ${v.no} against.`) : null));
  }

  // --- would you rather --------------------------------------------------------
  function buildPoll(s) {
    const p = s.poll;
    timeEl = h('span.countdown');
    chips = new Map();
    const voters = [...state.roster.values()].filter((r) => r.team === TEAM.POSSE);
    seat = new Map(voters.map((r, i) => [r.id, i]));
    const card = (side, key) => {
      // the chips of those who pick it, over a hidden row of every voter's: the card is as tall as it can ever get from
      // the start, so a pick landing in A never pushes B (under A, held upright) out from under the pointer
      const row = h('span.chips'), tray = h('span.tray', row, h('span.chips.sizer', { 'aria-hidden': 'true' }, voters.map((r) => chipEl(r.id))));
      const c = h('button.choice', { type: 'button', disabled: !iVote(), 'aria-pressed': 'false', onclick: (e) => { if (sub === 'poll' && settled(e)) net.act('poll', { side }); } },
        h('span.key.keyonly', h('kbd', key)), h('span.lab', p[side].label), h('span.detail', p[side].detail), tray);
      c._row = row;
      return c;
    };
    cardA = card('a', '1'); cardB = card('b', '2');
    pollNote = slot('.hint', 'You have no vote at this fire.', 'Votes are public. You can change yours until the time runs out.', 'Votes are public. A tie goes to whoever carried the most eggs today.');
    clear(stage).append(h('div.head', h('h2', 'Would you rather…'), timeEl), h('p.q', p.q), h('div.choices', cardA, h('span.or', 'or'), cardB), pollNote);
    audio()?.play('camp.poll_open');
  }
  function updatePoll(s) {
    setText(timeEl, secs((state.rules.pollTime || 22) - clock));
    const votes = s.pollVotes || {};
    for (const [id, side] of Object.entries(votes)) {
      let c = chips.get(id);
      if (!c) c = chip(id);
      const row = side === 'a' ? cardA._row : cardB._row;
      if (c.parentNode === row) continue;
      const at = seat.has(id) ? seat.get(id) : Infinity; // in roster order, as in the hidden row that sizes the card
      row.insertBefore(c, [...row.children].find((k) => (seat.has(k._id) ? seat.get(k._id) : Infinity) > at) || null);
    }
    const mine = votes[state.myId];
    toggle(cardA, 'picked', mine === 'a'); toggle(cardB, 'picked', mine === 'b');
    pressed(cardA, mine === 'a'); pressed(cardB, mine === 'b');
    setText(pollNote._live, !iVote() ? 'You have no vote at this fire.' : mine ? 'Votes are public. You can change yours until the time runs out.' : 'Votes are public. A tie goes to whoever carried the most eggs today.');
  }
  function buildResult(s) {
    const r = s.result;
    if (!r) return;
    const lines = [h('p', r.detail)];
    lines.push(h('p.hint', `${r.a} to ${r.b}.${r.tied ? (r.by ? ` A tie: ${name(r.by)} carried the most eggs today, so ${r.by === state.myId ? 'your' : 'their'} pick stands.` : ' A tie, settled on the toss of a coin.') : ''}`));
    if (s.report && s.report.heat) lines.push(h('p.warn', `And the Gulch is on edge. ${s.report.heat}`));
    if (s.last) lines.push(h('p', 'Tomorrow is the last day. The Roost. Don Gallo. The Golden Egg.'));
    if (cardWon !== null) lines.push(h('p.secret-card', cardWon ? 'Your card came in: one more swap tomorrow.' : 'Your card lost. No extra swap.'));
    clear(stage).append(h('div.verdict.tomorrow', h('small', 'Tomorrow'), h('div.big', r.label), lines));
  }

  function enterSub(s) {
    settleAt = now() + SETTLE_MS;
    switch (sub) {
      case 'tally': buildTally(s); break;
      case 'talk': buildTalk(s); break;
      case 'vote': buildVote(s); break;
      case 'verdict': buildVerdict(s); break;
      case 'poll': buildPoll(s); break;
      case 'result': buildResult(s); break;
      default: clear(stage); break;
    }
    if (sub !== 'tally' && !tallyDone) { tallyDone = true; crateLine(s); }
    refreshVoteButtons(s);
    refreshSecret(s); // before the sheet is measured: the Cuckoo's card takes some of its height
    // a sheet too short to hold it all (a phone) turns to the table once the talk begins: that is where a vote is called
    if (sub === 'talk' && sheet.scrollHeight > sheet.clientHeight + 4) {
      const top = sheet.scrollTop + whoHead.getBoundingClientRect().top - sheet.getBoundingClientRect().top - 8;
      sheet.scrollTo({ top, behavior: document.documentElement.classList.contains('calm') ? 'auto' : 'smooth' });
    }
  }

  // Y, N, 1 and 2 work with the chat open too, once its field has let go of the keyboard (a click on the fire's buttons);
  // a number the open emote menu has taken (ui.js) is not a vote as well
  window.addEventListener('keydown', (e) => {
    if (!active || ui.modal || e.repeat || e.defaultPrevented || e.target.tagName === 'INPUT') return;
    if (sub === 'vote') { if (e.code === 'KeyY') cast(true, true); else if (e.code === 'KeyN') cast(false, true); }
    else if (sub === 'poll' && iVote() && ui.emoteEl.hidden && (e.code === 'Digit1' || e.code === 'Digit2')) { net.act('poll', { side: e.code === 'Digit1' ? 'a' : 'b' }); audio()?.play('ui.click'); }
  });

  // At the fire the chat is the talk. On a computer it moves into the room the layout leaves it above the stage;
  // a touch screen's layout leaves none, and there the chat keeps its own place by the thumbs.
  // A window held upright (app.css) draws the night's business first and the tally sheet under it; every other layout
  // draws the sheet first. The page follows the drawing, so Tab and a screen reader take them in the order they are seen.
  const upright = window.matchMedia ? window.matchMedia('(orientation: portrait) and (max-width: 900px)') : { matches: false };
  function place() {
    ui.hud.placeChat(active && !ui.touch ? talk : null);
    if (padPx && !upright.matches) setPad(0);
    const last = upright.matches && !ui.touch;
    if ((pad.previousSibling === sheet) === last) return;
    const had = sheet.contains(document.activeElement) ? document.activeElement : null, { scrollTop, scrollLeft } = sheet;
    if (last) el.insertBefore(sheet, pad); else el.prepend(sheet);
    sheet.scrollTop = scrollTop; sheet.scrollLeft = scrollLeft;
    if (had) had.focus({ preventScroll: true });
  }
  function setActive(on) {
    if (on === active) return;
    active = on; show(el, on);
    sub = ''; iAccused = false; cardWon = null; tallyDone = false; secret._w = null; setPad(0);
    if (on) { day = state.g.day; foldSheet(true); }
    else place(); // lit, the chat moves in at the end of update, once the stage is drawn and the chat's room has its size
  }

  return {
    el,
    get wantsMouse() { return active; },
    setActive,
    /** Into the layout of the moment: ui.js calls it as touch comes on or goes off, before that layout hides the field being typed in. */
    place,
    hide() { active = false; sub = ''; show(el, false); place(); },
    update(dt) {
      const g = state.g, s = g.s;
      // the snapshot's phase has the last word: a line that drops as the fire is lit or put out comes back to no 'phase'
      // event, and one down for a whole day comes back to the next night's fire
      const lit = g.ph === PHASE.CAMPFIRE;
      if (lit !== active || (lit && g.day !== day)) { setActive(false); setActive(lit); }
      if (!active || !s || !s.tally) { if (active) place(); return; }
      if (g.sub !== sub) {
        if (!sub) fillSheet(s);
        sub = g.sub; clock = g.st;
        enterSub(s);
      }
      // a local clock between snapshots, so the count keeps an even beat
      clock += dt;
      if (Math.abs(clock - g.st) > 0.35) clock = g.st;
      switch (sub) {
        case 'tally': updateTally(s); break;
        case 'talk': updateTalk(s); refreshVoteButtons(s); break;
        case 'vote': updateVote(s); break;
        case 'poll': updatePoll(s); break;
        default: break;
      }
      refreshSecret(s);
      place(); // last, with the stage drawn; a finger or a mouse can take over mid-fire, and a window can be stood upright
    },
    onEvent(ev) {
      if (!active) return;
      if (ev.e === 'accuse' && ev.by === state.myId) iAccused = true;
      else if (ev.e === 'card') { cardWon = !!ev.won; if (sub === 'result') buildResult(state.g.s); }
    },
  };
}
