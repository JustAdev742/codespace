// In-game HUD. Reads ClientState a few times a second; never owns game state.
import { h, clear, setText, toggle, show } from './dom.js';
import { ROLE_DEFS } from '../../../shared/roles.js';
import { PHASE, EGG, TEAM, DAYS, MOUNT, BTN } from '../../../shared/constants.js';
import { PF } from '../../../shared/protocol.js';
import { rgbToCss, mixRgb, CAMO_HIDDEN } from '../../../shared/colors.js';
import { GANGS, inNest } from '../../../shared/nests.js';
import { PLANE } from '../../../shared/physics/plane.js';
import * as THREE from 'three';

const PROMPTS = {
  mount: (l) => (l === 'drive' ? 'Take the reins' : 'Climb aboard'), stick: () => 'Take the stick', dismount: () => 'Step down', flip: () => 'Heave the buggy upright',
  deposit: () => 'Stow the egg in the crate', inspect: () => 'Lift the lid and count', pickup: () => 'Pick up the egg', golden: () => 'Lift the Golden Egg',
  handoff: (l) => `Hand the egg to ${l}`, take: (l) => `Take the egg from ${l}`, setdown: () => 'Set the egg down',
  load: () => 'Strap the Golden Egg into the plane', unload: () => 'Take the Golden Egg out of the plane',
  stash: () => 'Put the egg back with the gang', locked: () => 'The sitter is on the eggs — knock her off first',
  handsoff: (l) => `Hands off this one for ${l} s`,
  vote: () => 'Cast your vote', revive: (l) => `Help ${l} up`, photo: () => 'Take the photograph',
  horn: () => 'Lean on the horn — every bird in earshot will look',
};
const NO_HOLD = new Set(['locked', 'handsoff']);
const CAUSES = {
  jolt: 'shaken to bits', crash: 'the buggy hit something', rollover: 'the buggy rolled', fall: 'a hard landing', drop: 'dropped', hit: 'knocked loose',
  landing: 'a rough touchdown', planecrash: 'the plane went down', stomp: 'trampled', boss: 'Don Gallo', rout: 'the gang ran the posse off', peck: 'pecked', toss: 'a bad throw',
};
const BOSS_MOVES = {
  sleep: ['Asleep', 'Creep in close.'], idle: ['', ''], roar: ['ROAR', 'Back off: he shoves everything near him away.'], peck: ['PECK', 'Step out of the wedge.'],
  charge: ['CHARGE', 'Sidestep the lane. Make him hit a pillar.'], slam: ['SLAM', 'Get out of the circle.'], storm: ['FEATHER STORM', 'Find the gaps between the rings.'],
  glare: ['GLARE', 'Paint yourself to match the floor, or get behind a pillar.'], crow: ['CROW', 'He is calling the gang.'],
  stagger: ['STAGGERED', 'He is wide open. Hit him now!'], down: ['DOWN', 'Grab the Golden Egg.'],
};
const fmtTime = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const CHAT_KEEP = 30; // lines the chat holds: the newest show, and the open log scrolls back through the rest
const CAMP_OBJ = { tally: 'Counting the crate…', talk: 'Talk it over. Anyone can call a vote.', vote: 'A vote has been called.', verdict: 'The posse has spoken.', poll: 'Would you rather…', result: 'Tomorrow is settled.' };
const CAMP_ALTS = Object.values(CAMP_OBJ), NO_ALTS = [];
const _v = new THREE.Vector3(), _p = { x: 0, y: 0 }, _g = [0, 0, 0], _b = [0, 0, 0];

export function buildHud(ui) {
  const { state, world, engine, input } = ui.ctx;
  const touchOn = () => !!input.touch.on;
  const phaseEl = h('span.phase'), pips = h('span.pips'), objEl = h('div.obj'), subEl = h('div.subobj'), modsEl = h('div.mods', { hidden: true });
  // under the line, hidden, every line the phase can show: the banner keeps the height of the longest through the phase,
  // and the campfire's column, which starts below it (app.css --sheet-top), does not move as the night goes on
  const objSizer = h('div.obj.sizer', { 'aria-hidden': 'true' });
  const top = h('div.hud-top.plate', h('div', pips, phaseEl), h('div.objwrap', objEl, objSizer), subEl, modsEl);

  // the showdown: two piles and a clock
  const scP = h('b', '0'), scB = h('b', '0'), scNeed = h('span.need'), scTime = h('span.time'), scField = h('span.field2');
  const scBarP = h('i'), scBarB = h('i'), scHoldP = h('i'), scHoldB = h('i'), scNote = h('div.note');
  const score = h('div.hud-score.plate', { hidden: true },
    h('div.side.posse', h('span.lab', 'Posse'), scP, h('div.track', scBarP), h('div.hold', scHoldP)),
    h('div.mid', scTime, scNeed, scField),
    h('div.side.birds', h('span.lab', 'Gang'), scB, h('div.track', scBarB), h('div.hold', scHoldB)),
    scNote);
  // Don Gallo
  const bossFill = h('i'), bossName = h('span.nm', 'Don Gallo'), bossMove = h('span.move'), bossTip = h('div.tipline');
  const boss = h('div.hud-boss.plate', { hidden: true }, h('div.head', bossName, bossMove), h('div.track', bossFill, h('span.tick', { style: { left: '33%' } }), h('span.tick', { style: { left: '66%' } })), bossTip);
  // the Golden Egg on the run
  const goldPips = h('span.gpips'), goldState = h('span'), goldNote = h('div.note');
  const gold = h('div.hud-gold.plate', { hidden: true }, h('div.head', h('span.lab', 'The Golden Egg'), goldPips), goldState, goldNote);
  for (let i = 0; i < 3; i++) goldPips.append(h('span.gp'));

  const posse = h('div.hud-posse');
  const countEl = h('span.count', '0'), eggsEl = h('div.eggs'), loadEl = h('i'), stressEl = h('i'), noteEl = h('div.note');
  const crate = h('div.hud-crate.plate', h('div.head', h('span.lab', 'The crate'), countEl), eggsEl,
    h('div.gauge', { title: 'How hard the crate is being shaken' }, loadEl, h('span.safe', { style: { left: '33.3%' } })), h('div.stress', stressEl), noteEl);
  const ring = h('span.ring'), promptText = h('span'), promptKey = h('kbd', 'E'), prompt = h('div.prompt.plate', { hidden: true }, promptKey, ring, promptText);
  const swBody = h('span.sw', h('small', 'you')), swGround = h('span.sw', h('small', 'ground')), camoState = h('span.state'), camoMeter = h('i');
  const camo = h('div.camo.plate', { hidden: true }, swBody, swGround, camoState, h('div.meter', camoMeter));
  const bottom = h('div.hud-bottom', prompt, camo);
  const eye = h('div.hud-eye', { hidden: true }, h('div.lid', h('i')), h('small', 'unseen'));
  const hpFill = h('i'), hpShield = h('i.sh'), hpText = h('span');
  const hp = h('div.hud-hp.plate', { hidden: true }, h('div.track', hpFill, hpShield), hpText);
  const abil = h('div.hud-abil');
  const keys = h('div.hud-keys', { hidden: true });
  const ckSwap = h('span'), ckWhistle = h('span'), ckExtra = h('span.extra');
  const cuckoo = h('div.hud-cuckoo.plate', { hidden: true }, h('div.lab', 'Cuckoo'), ckSwap, ckWhistle, ckExtra);
  const insSpeed = h('b'), insAlt = h('b'), insThr = h('i'), insNote = h('div.note');
  const instruments = h('div.hud-plane.plate', { hidden: true },
    h('div.cell', h('small', 'Airspeed'), insSpeed), h('div.cell', h('small', 'Height'), insAlt), h('div.cell', h('small', 'Throttle'), h('div.track', insThr)), insNote);
  const side = h('div.hud-side', instruments, cuckoo, keys);
  const toasts = h('div.hud-toasts', { role: 'log', 'aria-live': 'polite' });
  const center = h('div.hud-center');
  const chatLog = h('div.log'), chatInput = h('input', { type: 'text', maxLength: 140, hidden: true, placeholder: 'Say something to the posse…', 'aria-label': 'Chat', enterKeyHint: 'send' });
  // a thumb has no Enter key in sight: Send keeps the field's focus (so the keyboard stays up) and sends
  const chatSend = h('button.btn.small.touchonly', { type: 'button', hidden: true, text: 'Send', onpointerdown: (e) => e.preventDefault(), onclick: () => api.closeChat(true) });
  const chat = h('div.hud-chat', chatLog, h('div.chatrow', chatInput, chatSend));
  const tags = h('div.tags');
  const marks = h('div.tags');
  const dmg = h('div.tags');
  const vignette = h('div.vignette');
  const crosshair = h('div.crosshair', { hidden: true });
  const dbg = h('div.dbg', { hidden: true });
  const netwarn = h('div.netwarn', { hidden: true });
  const finderText = h('span');
  const finder = h('div.finder', { hidden: true }, h('i.c1'), h('i.c2'), h('i.c3'), h('i.c4'), h('div.plate', finderText));
  const flashEl = h('div.flash');
  const topwrap = h('div.hud-topwrap', top, score, boss, gold, eye);
  const left = h('div.hud-left', hp, abil);
  const el = h('div.hud', { hidden: true }, vignette, marks, tags, dmg, crosshair, topwrap, posse, crate, bottom, left, side, toasts, chat, center, finder, flashEl, dbg, netwarn);

  for (let i = 1; i <= DAYS; i++) pips.append(h('span.pip'));
  const slots = {};
  const slot = (key, kbd, cls = '') => { const nm = h('div.nm'); const s = h(`div.abil.plate${cls}`, h('div.fill'), h('div.key', h('kbd', kbd)), nm, h('div.cool')); s._nm = nm; slots[key] = s; abil.append(s); return s; };
  slot('attack', 'LMB'); slot('paint', 'RMB'); slot('ability', 'Q'); slot('pebble', 'G'); slot('super', 'R', '.super');

  const plRows = new Map();
  const tagEls = new Map();
  const markEls = new Map();
  let slow = 0, lastCount = -1, hurtT = 0, chatOpen = false, keyText = '', tmode = '', draft = '', phaseKey = '';

  const fightPhase = (g) => g.ph === PHASE.SHOWDOWN || g.ph === PHASE.GETAWAY || (g.ph === PHASE.BOSS && g.sub !== 'sneak');
  const sneakPhase = (g) => g.ph === PHASE.RAID || (g.ph === PHASE.BOSS && g.sub === 'sneak');

  function refreshPosse() {
    const g = state.g, s = g.s || {};
    for (const [id, row] of plRows) if (!state.roster.has(id)) { row.el.remove(); plRows.delete(id); }
    for (const [id, r] of state.roster) {
      let row = plRows.get(id);
      if (!row) {
        const dot = h('span.dot'), nm = h('span.nm'), st = h('span.st'), bar = h('i');
        row = { el: h('div.pl.plate', dot, nm, st, h('div.bar', bar)), dot, nm, st, bar };
        plRows.set(id, row); posse.append(row.el);
      }
      const d = ROLE_DEFS[r.role];
      row.dot.style.background = r.team === TEAM.BIRD ? '#23262e' : rgbToCss(d.skin);
      setText(row.nm, r.name + (id === state.myId ? ' (you)' : ''));
      const p = state.players.get(id), last = p && p.last;
      let st = '';
      if (!r.on && !r.bot) st = 'away';
      else if (r.team === TEAM.BIRD) st = 'with the birds';
      else if (last && last.flags & PF.DAZED) st = 'dazed';
      else if (g.ph === PHASE.RAID && s.ready && s.ready.includes(id)) st = 'ready to ride';
      else if (g.ph === PHASE.CAMPFIRE && s.ready && s.ready.includes(id)) st = 'said their piece';
      else if (r.team === TEAM.RANGER) st = 'lone ranger';
      else if (last && last.mountKind) st = last.seat === 0 ? (last.mountKind === MOUNT.PLANE ? 'flying' : last.mountKind === MOUNT.HORSE ? 'riding' : 'driving') : 'aboard';
      let carrying = 0, golden = false;
      for (const e of state.eggs.values()) if (e.state === EGG.CARRIED && !e.holderBird && e.holder === id) { carrying++; if (e.kind === 1) golden = true; }
      if (carrying && !(last && last.flags & PF.DAZED)) st = golden ? 'the Golden Egg' : carrying > 1 ? 'two eggs' : 'has an egg';
      setText(row.st, st);
      toggle(row.el, 'off', !r.on && !r.bot);
      toggle(row.el, 'bird', r.team === TEAM.BIRD);
      toggle(row.el, 'ranger', r.team === TEAM.RANGER);
      row.bar.style.width = `${last ? last.hp : 100}%`;
      row.bar.style.background = last && last.hp < 35 ? 'var(--bad)' : 'var(--good)';
    }
  }
  function refreshCrate() {
    const c = state.g.crate;
    setText(countEl, String(c[0]));
    if (c[0] !== lastCount) {
      lastCount = c[0];
      clear(eggsEl);
      const list = [...state.eggs.values()].filter((e) => e.state === EGG.CRATE).sort((a, b) => a.slot - b.slot);
      for (const e of list) eggsEl.append(h('span.egg', { class: e.hp < 2 ? 'cracked' : '' }));
      if (c[1] > 0) eggsEl.append(h('span.lab', ` +${c[1]} straw`));
    }
    const s = state.g.s || {};
    setText(noteEl, state.rules.fakeCount && s.fakes !== undefined ? `Fakes at the last check: ${s.fakes}` : c[1] > 0 ? `Straw padding: ${c[1]}` : '');
  }
  function banner() {
    const g = state.g, s = g.s || {}, nest = g.nest ? world.nests.find((n) => n.id === g.nest) : null;
    const bird = state.you.team === TEAM.BIRD, ranger = state.you.team === TEAM.RANGER;
    let ph = '', obj = '', sub = '', alts = NO_ALTS;
    switch (g.ph) {
      case PHASE.INTRO: ph = 'Dusty Fork'; obj = state.introRead ? 'Waiting for the rest of the posse to read their cards.' : 'The posse gathers. Read your card.'; break;
      case PHASE.TRAIL:
        ph = `Day ${g.day} · The Trail`;
        if (bird) {
          obj = g.sub === 'plan' ? (s.final ? 'Last day. They are coming for the Roost.' : 'The posse is choosing its nest.') : nest ? `The posse rides for ${nest.name} — ${s.dist ?? '?'} m out` : '';
          sub = 'You fly with the gang now. Borrow a horse, or wait: you will be in the nest when they arrive.';
          break;
        }
        if (g.sub === 'plan') obj = s.final ? 'Last day. The Roost is waiting.' : ranger ? 'The posse is choosing its nest.' : 'Choose which nest to hit today.';
        else if (g.sub === 'gather') obj = `Gather at the buggy — ${s.near ?? 0} of ${s.need ?? 0} here`;
        else obj = nest ? (ranger ? `Ride with the crate to ${nest.name} — ${s.dist ?? '?'} m` : `Bring the crate to ${nest.name} — ${s.dist ?? '?'} m`) : '';
        if (g.sub !== 'plan') sub = s.warn ? 'The light is going. Night will walk the buggy in for you.' : ranger ? 'Scout ahead. The crate is theirs to touch.' : 'No hurry. Bumps break eggs.';
        break;
      case PHASE.RAID:
        ph = `The Raid · ${nest ? nest.name : ''}`;
        if (g.sub === 'busted') { obj = 'Spotted! The gang is coming.'; break; }
        if (g.sub === 'leaving') { obj = s.end === 'sweep' ? 'Every egg lifted. The posse slips away.' : 'The posse slips away.'; break; }
        obj = bird ? `Catch them at it — ${fmtTime((s.limit || 0) - g.st)}` : `Steal eggs without being seen — ${fmtTime((s.limit || 0) - g.st)}`;
        sub = `${s.banked ?? 0} in the crate · ${s.out ?? 0} in hand · ${s.left ?? 0} still in the nest`;
        if (!bird && (s.banked || s.ready?.length)) sub += ` · ready to ride ${s.ready ? s.ready.length : 0}/${s.need || 0}`;
        break;
      case PHASE.SHOWDOWN:
        ph = 'Showdown!';
        if (g.sub === 'won') obj = 'The nest is yours.';
        else if (g.sub === 'lost') obj = `Run off the nest${s.lost ? ` — the gang took back ${plural(s.lost, 'egg')}` : ''}.`;
        else obj = bird ? `Get ${s.target ?? 10} eggs back on the hoard and keep them there` : `Get ${s.target ?? 10} eggs into the crate and hold them ${state.rules.holdTime ?? 15} seconds`;
        break;
      case PHASE.CAMPFIRE: ph = `Campfire · Night ${g.day}`; obj = CAMP_OBJ[g.sub] || ''; alts = CAMP_ALTS; break;
      case PHASE.BOSS:
        ph = 'The Roost';
        if (g.sub === 'sneak') { obj = bird ? 'Wake him before they get close.' : `Creep up on Don Gallo — ${fmtTime((s.limit || 0) - g.st)}`; sub = 'Reach him unseen and the posse strikes first.'; }
        else if (g.sub === 'down') obj = 'Don Gallo is down. Take the Golden Egg!';
        else { obj = bird ? 'Keep the old rooster on his feet.' : 'Bring the old rooster down.'; const left = (s.time || 0) - g.st; sub = left > 0 ? `He loses his temper in ${fmtTime(left)}` : 'He has lost his temper.'; }
        break;
      case PHASE.GETAWAY:
        ph = 'The Getaway';
        obj = bird ? 'Keep the Golden Egg on the mesa.' : s.egg && s.egg[5] ? 'Fly it out through Sundown Pass — gently.' : 'Get the Golden Egg to the plane.';
        sub = `${fmtTime((s.limit || 0) - g.st)} before the whole Roost is on you`;
        break;
      case PHASE.ENDING: ph = 'The dust settles'; obj = ''; break;
      default: break;
    }
    setText(phaseEl, ph); setText(objEl, obj); setText(subEl, sub); show(subEl, !!sub);
    if (objSizer._k !== alts) { objSizer._k = alts; clear(objSizer).append(...alts.map((t) => h('span', t))); }
    fitBanner(); // now, not when the resize observer next reports: the campfire's column is laid out below it this frame
    [...pips.children].forEach((p, i) => toggle(p, 'on', i < g.day));
    const mods = (state.modLabels || []).join(' · ');
    show(modsEl, !!mods && g.ph !== PHASE.CAMPFIRE && g.ph !== PHASE.INTRO && g.ph !== PHASE.ENDING);
    setText(modsEl, mods ? `Today's rule: ${mods}` : '');
  }
  function scoreboard() {
    const g = state.g, s = g.s || {};
    const on = g.ph === PHASE.SHOWDOWN && g.sub === 'fight';
    show(score, on);
    if (!on) return;
    const need = s.target || 1;
    setText(scP, String(s.p ?? 0)); setText(scB, String(s.b ?? 0));
    setText(scNeed, `first to ${need}`);
    setText(scTime, fmtTime((s.limit || 0) - g.st));
    setText(scField, s.f ? `${s.f} loose` : 'none loose');
    scBarP.style.width = `${Math.min(100, ((s.p || 0) / need) * 100)}%`;
    scBarB.style.width = `${Math.min(100, ((s.b || 0) / need) * 100)}%`;
    scHoldP.style.width = `${Math.min(100, (s.hp || 0) * 100)}%`;
    scHoldB.style.width = `${Math.min(100, (s.hb || 0) * 100)}%`;
    toggle(score, 'p-hold', (s.hp || 0) > 0.01); toggle(score, 'b-hold', (s.hb || 0) > 0.01);
    let note = '';
    if (g.st < (s.muster || 0)) note = 'The gang is mustering at the hoard…';
    else if (g.st < (s.grace || 0)) note = `Grab what you can — holding counts in ${Math.ceil((s.grace || 0) - g.st)} s`;
    else if ((s.hp || 0) > 0.01) note = `Holding! ${Math.ceil((1 - s.hp) * (s.hold || 15))} s to go`;
    else if ((s.hb || 0) > 0.01) note = `The gang is holding — ${Math.ceil((1 - s.hb) * (s.hold || 15))} s to break it`;
    else if (s.rush) note = 'They are all coming for the crate!';
    else if (s.sat) note = 'The sitter is on the hoard: knock her off to get at it.';
    setText(scNote, note);
  }
  function bossBar() {
    const g = state.g, s = g.s || {}, b = s.boss;
    const on = !!b && (g.ph === PHASE.BOSS ? g.sub !== 'sneak' : g.ph === PHASE.GETAWAY && b[0] !== 'down');
    show(boss, on);
    if (!on) return;
    bossFill.style.width = `${Math.max(0, Math.min(100, b[6] * 100))}%`;
    toggle(boss, 'rage', !!b[7]);
    const mv = BOSS_MOVES[b[0]] || ['', ''];
    setText(bossName, `Don Gallo${b[5] > 1 ? ` · round ${b[5]}` : ''}`);
    setText(bossMove, mv[0]); setText(bossTip, mv[1]);
    toggle(boss, 'open', b[0] === 'stagger');
  }
  function goldPanel() {
    const g = state.g, s = g.s || {}, e = s.egg;
    const on = g.ph === PHASE.GETAWAY && !!e;
    show(gold, on);
    if (!on) return;
    [...goldPips.children].forEach((p, i) => toggle(p, 'on', i < e[3]));
    const holder = e[4];
    setText(goldState, e[5] ? 'Aboard the plane' : holder ? `${holder === state.myId ? 'You have' : `${state.name(holder)} has`} it` : e[0] === EGG.CARRIED ? 'A bird has it!' : e[0] === EGG.NEST ? 'Back on its perch!' : 'On the ground');
    const b = s.boss;
    setText(goldNote, b && b[0] !== 'down' ? 'Don Gallo is back on his feet.' : s.nap > 0 ? `Don Gallo stirs in ${s.nap} s` : '');
    toggle(gold, 'hurt', e[3] < 3);
  }
  function abilities() {
    const role = ROLE_DEFS[state.you.role] || ROLE_DEFS.tongue, me = state.me, g = state.g;
    const fight = fightPhase(g), sneak = sneakPhase(g);
    const bird = state.you.team === TEAM.BIRD;
    const active = (sneak || fight) && !!me;
    show(abil, active);
    show(hp, fight && !!me);
    toggle(el, 'fighting', fight && !!me);
    if (!active) return;
    if (fight) {
      hpFill.style.width = `${Math.max(0, Math.min(100, (me.hp / (me.mh || 100)) * 100))}%`;
      hpShield.style.width = `${Math.max(0, Math.min(100, ((me.sh || 0) / (me.mh || 100)) * 100))}%`;
      toggle(hp, 'low', me.hp / (me.mh || 100) < 0.3);
      setText(hpText, `${Math.max(0, Math.round(me.hp))}${me.sh > 0 ? ` +${Math.round(me.sh)}` : ''}`);
    }
    show(slots.attack, fight);
    setText(slots.attack._nm, bird ? 'Peck' : state.me.c && state.me.c.length ? 'Hands full' : 'Attack');
    slots.attack.style.setProperty('--c', Math.min(1, me.cd[0] / ((bird ? 0.6 : role.attack.cd) || 0.5)));
    toggle(slots.attack, 'off', !bird && !!(state.me.c && state.me.c.length));
    show(slots.paint, !bird);
    setText(slots.paint._nm, me.pt > 0 ? `Paint ${Math.ceil(me.pt)}s` : 'Paint'); toggle(slots.paint, 'ready', me.pt > 0);
    setText(slots.ability._nm, bird ? 'Squawk' : fight ? role.fight.name : role.raid.name);
    const acd = bird ? 10 : role.ability.cd || 1;
    slots.ability.style.setProperty('--c', Math.min(1, me.cd[1] / acd));
    toggle(slots.ability, 'ready', me.cd[1] <= 0);
    setText(slots.pebble._nm, 'Pebble'); slots.pebble.style.setProperty('--c', Math.min(1, me.cd[2] / 8));
    show(slots.pebble, sneak && !bird);
    show(slots.super, !bird);
    setText(slots.super._nm, role.super.name); slots.super.style.setProperty('--f', me.su);
    toggle(slots.super, 'ready', me.su >= 1);
  }
  function camouflage(local) {
    const me = state.me, g = state.g;
    const stealth = sneakPhase(g), bossFight = g.ph === PHASE.BOSS && g.sub === 'fight';
    const brushing = input.mouse.right || (input.touch.held & BTN.PAINT) !== 0;
    const on = !!me && (stealth || g.ph === PHASE.TRAIL || g.ph === PHASE.SHOWDOWN || bossFight) && state.you.team !== TEAM.BIRD && !state.mounted && (stealth || me.pt > 0 || brushing);
    show(camo, on);
    show(eye, !!me && stealth && g.sub === 'sneak' && state.you.team !== TEAM.BIRD);
    if (!me) return;
    if (on) {
      const skin = ROLE_DEFS[state.you.role].skin;
      const mine = state.players.get(state.myId), s = mine && mine.last;
      let body = skin;
      if (s && s.paint >= 0) { _b[0] = ((s.paint >> 16) & 255) / 255; _b[1] = ((s.paint >> 8) & 255) / 255; _b[2] = (s.paint & 255) / 255; body = mixRgb(skin, _b, s.cover, _b); }
      world.groundColorAt(local.x, local.z, _g);
      swBody.style.background = rgbToCss(body); swGround.style.background = rgbToCss(_g);
      // What it says is the reason first: an egg in the hands beats any coat, then the coat
      // itself. `seen` (a bird has a clear look at you this instant) turns the reason into a warning.
      const seen = !!me.ex, carrying = stealth && !!(me.c && me.c.length), hold = ui.hold.toLowerCase();
      const brush = touchOn() ? `${hold} Paint` : `${hold} right mouse to paint`;
      // a gang guards its nest, not the road: off the painted floor nobody is looking, egg or no egg
      const nest = stealth && g.nest ? world.nests.find((n) => n.id === g.nest) : null;
      const outside = !!nest && !inNest(nest, local.x, local.z);
      let label, cls;
      if (outside) { label = 'Outside the nest — nobody is watching out here'; cls = 'good'; }
      else if (carrying) { label = seen ? 'Carrying an egg — the birds can see you' : 'Carrying an egg — paint cannot hide it'; cls = 'bad'; }
      else if (me.pt <= 0) { label = seen ? `A bird can see you — ${brush}` : `Unpainted — ${brush}`; cls = seen ? 'bad' : 'warn'; }
      else if (me.cm >= CAMO_HIDDEN) {
        // the coat is right, and held still that is the end of it; what shows now is movement
        // (`vs`: how much of you there is to see this instant, as the birds have it)
        const shows = stealth ? me.vs || 0 : 0;
        if (seen) { label = 'A bird can see you — running gives you away'; cls = 'bad'; }
        else if (shows > 0.3) { label = 'Running shows through any coat'; cls = 'warn'; }
        else if (shows > 0.1) { label = touchOn() ? 'Walking shows a little — push gently to creep, or keep still' : 'Walking shows a little — creep, or keep still'; cls = 'warn'; }
        else { label = bossFight ? 'Hidden from the glare' : shows > 0.02 ? 'Hidden — creeping' : 'Hidden'; cls = 'good'; }
      }
      else if (me.cm > 0.3) { label = seen ? 'A bird can see you — wrong shade' : 'Half hidden — wrong shade'; cls = seen ? 'bad' : 'warn'; }
      else { label = seen ? 'A bird can see you — wrong colour, repaint' : 'Wrong colour — repaint'; cls = 'bad'; }
      // shade forgives a rough match: say so, so that standing in it is a choice and not luck
      if (!seen && !carrying && !outside && me.pt > 0 && (me.li ?? 1) < 0.75) label += ' · in shade';
      setText(camoState, ui.ctx.settings.camoAssist === false ? '' : label);
      toggle(camo, 'good', cls === 'good'); toggle(camo, 'bad', cls === 'bad'); toggle(camo, 'warn', cls === 'warn');
      camoMeter.style.width = `${Math.min(100, (me.pt / (state.rules.paintDuration || 50)) * 100)}%`;
    }
    const sn = me.sn || 0;
    eye.style.setProperty('--s', 0.25 + sn * 1.6);
    toggle(eye, 'seen', sn > 0.6);
    setText(eye.lastChild, sn > 0.6 ? 'spotted!' : sn > 0.05 ? 'noticed' : 'unseen');
    toggle(vignette, 'seen', stealth && sn > 0.35 && sn < 1);
  }
  /** What only the Cuckoo sees: its tools, and whether the moment is right. */
  function cuckooPanel() {
    const me = state.me, ck = me && me.ck, g = state.g;
    const on = !!ck && state.you.team === TEAM.POSSE && g.ph !== PHASE.CAMPFIRE && g.ph !== PHASE.INTRO && g.ph !== PHASE.ENDING;
    show(cuckoo, on);
    if (!on) return;
    const t = touchOn();
    setText(ckSwap, ck.sw > 0 ? (ck.can ? `Swap: ${ui.hold.toLowerCase()} ${t ? 'Swap' : 'X'} now (${ck.sw} left)` : `Swap ×${ck.sw} — ${t ? 'at' : 'X at'} the crate lid, alone`) : 'No swaps left today');
    toggle(ckSwap, 'go', ck.sw > 0 && !!ck.can);
    const sneak = sneakPhase(g) && g.sub === 'sneak';
    show(ckWhistle, sneak);
    setText(ckWhistle, ck.wh ? 'Whistle: used' : t ? 'Whistle: ready' : 'Whistle: Z');
    const fight = fightPhase(g);
    show(ckExtra, fight);
    setText(ckExtra, t ? 'Flinch · Play dead' : 'V flinch · N play dead');
  }
  function keyHints(local) {
    const g = state.g, s = g.s || {};
    let t = '';
    if (touchOn()) {
      // the buttons say what they do; the stick does not
      if (state.steering === MOUNT.PLANE) t = 'Stick down: nose up · sideways: bank';
      else if (state.steering === MOUNT.HORSE) t = 'Push past the ring to gallop';
      else if (state.steering === MOUNT.BUGGY) t = 'Stick up: go · down: back · sideways: steer';
    } else if (state.steering === MOUNT.PLANE) t = 'Shift / Ctrl throttle · S nose up · W nose down · A D bank · Space brakes';
    else if (state.steering === MOUNT.HORSE) t = 'Shift gallop · Ctrl walk · E step down';
    else if (state.steering === MOUNT.BUGGY) t = 'W S throttle · A D steer · Space handbrake · Q horn · E step down';
    else if (state.mounted) t = 'E step down';
    else if (g.ph === PHASE.RAID && g.sub === 'sneak' && state.you.team !== TEAM.BIRD) {
      const bug = ui.ctx.entities.vehicles.get(1);
      if (bug && local.ok && Math.hypot(bug.pos.x - local.x, bug.pos.z - local.z) < 12) t = s.ready && s.ready.includes(state.myId) ? 'L not ready after all' : 'L ready to ride out';
    } else if (g.ph === PHASE.TRAIL && g.sub === 'travel' && !state.mounted) t = 'T camera · M map';
    if (t !== keyText) { keyText = t; setText(keys, t); show(keys, !!t); }
    // the pilot's panel
    const plane = state.mounted === MOUNT.PLANE ? [...ui.ctx.entities.vehicles.values()].find((v) => v.kind === MOUNT.PLANE) : null;
    show(instruments, !!plane);
    if (plane) {
      const sp = plane.airspeed || 0, alt = Math.max(0, plane.pos.y - PLANE.GEAR - Math.max(world.heightAt(plane.pos.x, plane.pos.z), 0));
      setText(insSpeed, `${Math.round(sp * 3.6)} km/h`); setText(insAlt, `${Math.round(alt)} m`);
      insThr.style.width = `${Math.round((plane.thr || 0) * 100)}%`;
      let note = '';
      if (!plane.air && g.ph === PHASE.GETAWAY && s.egg && !s.egg[5]) note = 'Wheels chocked until the Golden Egg is aboard';
      else if (!plane.air) note = sp < PLANE.V_ROTATE ? `Lift off at ${Math.round(PLANE.V_ROTATE * 3.6)} km/h: full throttle, then ${touchOn() ? 'stick down' : 'S'}` : `Pull up — ${touchOn() ? 'stick down' : 'S'}`;
      else if ((plane.stall || 0) > 0.3) note = 'STALLING — nose down, throttle up';
      else if (alt < 14 && sp > 0) note = 'Landing: throttle down, wings level, ease it on';
      setText(insNote, note);
      toggle(instruments, 'warn', plane.air && (plane.stall || 0) > 0.3);
    }
  }

  const api = {
    el,
    update(dt, local) {
      const me = state.me, g = state.g;
      // prompt + hold ring: every frame, it is feedback for a held key
      const pr = me && me.pr;
      show(prompt, !!pr);
      if (pr) {
        // the plane has a stick where the buggy and the horses have reins
        const kind = pr[0] === 'mount' && pr[3] === 'drive' && state.vehicles.get(pr[1])?.kind === MOUNT.PLANE ? 'stick' : pr[0];
        setText(promptText, (PROMPTS[kind] || (() => kind))(pr[3]));
        ring.style.setProperty('--p', pr[2]);
        const locked = NO_HOLD.has(pr[0]);
        show(promptKey, !locked && !touchOn()); show(ring, !locked); toggle(prompt, 'locked', locked);
      }
      const c = g.crate;
      loadEl.style.width = `${Math.min(100, (c[2] / 3) * 100)}%`;
      stressEl.style.width = `${Math.min(100, c[3] * 100)}%`;
      hurtT = Math.max(0, hurtT - dt);
      toggle(vignette, 'hurt', hurtT > 0);
      const aimable = input.locked || (touchOn() && (tmode === 'sneak' || tmode === 'walk' || tmode === 'brawl'));
      show(crosshair, aimable && (g.ph === PHASE.RAID || g.ph === PHASE.TRAIL || g.ph === PHASE.GETAWAY || g.ph === PHASE.BOSS));
      api.tags();
      // the banner at once when the phase or its part changes, in the frame the campfire redraws its stage: what starts
      // below it moves with the rest, not a few frames later on its own
      const pk = `${g.ph}/${g.sub}`;
      if (pk !== phaseKey) { phaseKey = pk; slow = 0; }
      slow -= dt;
      if (slow > 0) return;
      slow = 0.12;
      banner(); scoreboard(); bossBar(); goldPanel(); refreshPosse(); refreshCrate(); abilities(); camouflage(local); cuckooPanel(); keyHints(local);
      show(crate, g.ph !== PHASE.CAMPFIRE && g.ph !== PHASE.ENDING);
      toggle(el, 'camp', g.ph === PHASE.CAMPFIRE);
      const net = ui.ctx.net;
      show(netwarn, net.status === 'reconnecting');
      if (net.status === 'reconnecting') setText(netwarn, 'Connection lost — riding back…');
      show(dbg, !!ui.ctx.settings.showFps);
      if (ui.ctx.settings.showFps) {
        const f = engine.frame;
        setText(dbg, `${f.fps.toFixed(0)} fps  ${f.ms.toFixed(1)} ms (worst ${f.worst.toFixed(0)})  ${f.calls} calls  ${(f.tris / 1000).toFixed(0)}k tris  res ${engine.scale.toFixed(1)}  rtt ${net.rtt.toFixed(0)} ms  pend ${state.pending.length}`);
      }
    },
    /** Name plates and speech bubbles above other players. */
    tags() {
      const ents = ui.ctx.entities, g = state.g;
      const fight = fightPhase(g);
      for (const [id, t] of tagEls) if (!state.roster.has(id)) { t.el.remove(); tagEls.delete(id); }
      const now = performance.now();
      for (const [id, r] of state.roster) {
        let t = tagEls.get(id);
        if (!t) { const say = h('span.say', { hidden: true }), chip = h('span.chip'), bar = h('i'), hpb = h('span.hpb', { hidden: true }, bar); t = { el: h('div.tag', say, chip, hpb), say, chip, hpb, bar, until: 0 }; tagEls.set(id, t); tags.append(t.el); }
        const pos = ents.tagPos(id, _v);
        const mine = id === state.myId;
        const talking = t.until > now;
        const dist = pos ? pos.distanceTo(engine.camera.position) : 1e9;
        const visible = !!pos && (talking || (!mine && dist < 70) || (mine && fight)) && engine.project(pos, _p);
        show(t.el, visible);
        if (!visible) continue;
        t.el.style.transform = `translate(${_p.x.toFixed(1)}px, ${_p.y.toFixed(1)}px) translate(-50%, -100%)`;
        setText(t.chip, r.name); show(t.chip, !mine);
        toggle(t.chip, 'bird', r.team === TEAM.BIRD);
        show(t.say, talking);
        const v = ents.players.get(id);
        const showHp = fight && !!v && v.hp < 100;
        show(t.hpb, showHp);
        if (showHp) { t.bar.style.width = `${v.hp}%`; toggle(t.hpb, 'low', v.hp < 35); }
      }
      // objective and ping markers: pinned to the world, clamped to the screen edge when out of view
      for (const [key, m] of markEls) {
        if (m.until && m.until < now) { m.el.remove(); markEls.delete(key); continue; }
        _v.set(m.x, m.y, m.z);
        const d = ui.ctx.entities.local.ok ? Math.hypot(m.x - ui.ctx.entities.local.x, m.z - ui.ctx.entities.local.z) : 0;
        if (m.dist && d < 9) { show(m.el, false); continue; }
        show(m.el, true);
        _v.project(engine.camera);
        let x = _v.x, y = _v.y;
        const behind = _v.z > 1;
        if (behind) { x = -x; y = -y; }
        const off = behind || Math.abs(x) > 0.9 || Math.abs(y) > 0.8;
        if (off) {
          if (behind && Math.abs(x) < 0.9 && Math.abs(y) < 0.8) { const l = Math.hypot(x, y) || 1; x /= l; y /= l; }
          const k = Math.max(Math.abs(x) / 0.9, Math.abs(y) / 0.8, 1e-4);
          x /= k; y /= k;
        }
        toggle(m.el, 'edge', off);
        m.el.style.transform = `translate(${((x * 0.5 + 0.5) * engine.width).toFixed(1)}px, ${((-y * 0.5 + 0.5) * engine.height).toFixed(1)}px) translate(-50%, -50%)`;
        if (m.dist) setText(m.lab, `${m.label} · ${Math.round(d)} m`);
      }
    },
    /** Pin a label to a place in the world. opts: { x, y, z, label, cls, ttl (s), dist (show metres) } */
    mark(key, o) {
      const old = markEls.get(key);
      if (old && old.cls === (o.cls || '')) { old.x = o.x; old.y = o.y; old.z = o.z; old.label = o.label || ''; if (!old.dist) setText(old.lab, old.label); return; }
      api.unmark(key);
      const lab = h('span', o.label || '');
      const el2 = h('div.marker', { class: o.cls || '' }, h('div.pin'), lab);
      marks.append(el2);
      markEls.set(key, { el: el2, lab, x: o.x, y: o.y, z: o.z, label: o.label || '', cls: o.cls || '', dist: !!o.dist, until: o.ttl ? performance.now() + o.ttl * 1000 : 0 });
    },
    unmark(key) { const m = markEls.get(key); if (m) { m.el.remove(); markEls.delete(key); } },
    reset() {
      for (const key of [...markEls.keys()]) api.unmark(key);
      clear(toasts); clear(center); clear(chatLog); clear(dmg); lastCount = -1;
      if (chatOpen) api.closeChat(false);
      api.slowmo(false);
    },
    get chatOpen() { return chatOpen; },
    /** What the touch controls are for (touch.js): the HUD keeps their part of the screen clear. */
    touchMode(mode) { tmode = mode; el.dataset.tmode = mode; },
    /** A phone: the toasts and the Cuckoo's panel read better under the banner than down the side, where the buttons are,
     *  and the onboarding tip goes under the banner too, where it cannot cover the score, the boss bar or the eye. */
    layout(phone, tip) {
      if (phone && toasts.parentNode !== topwrap) { topwrap.insertBefore(cuckoo, eye); topwrap.append(toasts); }
      else if (!phone && toasts.parentNode !== el) { side.insertBefore(cuckoo, keys); el.insertBefore(toasts, chat.parentNode === el ? chat : center); }
      if (tip && phone && tip.parentNode !== topwrap) topwrap.insertBefore(tip, toasts);
      else if (tip && !phone && tip.parentNode !== el) el.append(tip);
    },
    crateBump() { lastCount = -1; },
    onEvent(ev) { if (ev.e === 'eggCrack' || ev.e === 'eggSmash' || ev.e === 'synced' || ev.e === 'pickup' || ev.e === 'crateStolen') lastCount = -1; },
    say(id, text, ms = 5000) {
      const t = tagEls.get(id);
      if (t) { t.say.textContent = text; t.until = performance.now() + ms; }
    },
    toast(text, kind = '', ms = 5200) {
      const el2 = h('div.toast.plate', { class: kind, text });
      toasts.append(el2);
      while (toasts.children.length > 6) toasts.firstChild.remove();
      setTimeout(() => { el2.classList.add('out'); setTimeout(() => el2.remove(), 450); }, ms);
    },
    title(big, small = '', sub = '', ms = 3200) {
      clear(center);
      const card = h('div.titlecard', small ? h('div.small', small) : null, h('div.big', big), sub ? h('div.sub', sub) : null);
      center.append(card);
      setTimeout(() => { card.classList.add('out'); setTimeout(() => card.remove(), 700); }, ms);
    },
    /** A number that pops out of whatever was hit. kind: 'mine' | 'bird' | 'me' | 'ally' */
    damage(x, y, z, amount, kind) {
      if (!amount || ui.ctx.settings.damageNumbers === false) return;
      if (kind === 'bird' && dmg.children.length > 10) return; // other people's hits are the first to go
      _v.set(x, y, z);
      if (!engine.project(_v, _p)) return;
      const el2 = h('span.dmg', { class: kind, text: String(Math.round(amount)) });
      el2.style.left = `${(_p.x + (Math.random() - 0.5) * 26).toFixed(0)}px`; el2.style.top = `${_p.y.toFixed(0)}px`;
      dmg.append(el2);
      while (dmg.children.length > 18) dmg.firstChild.remove();
      setTimeout(() => el2.remove(), 700);
    },
    slowmo(on) { toggle(vignette, 'slow', on); },
    viewfinder(on, text) { show(finder, on); setText(finderText, text || ''); },
    flash() { flashEl.classList.remove('go'); void flashEl.offsetWidth; flashEl.classList.add('go'); },
    crateHit() { crate.classList.remove('hit'); void crate.offsetWidth; crate.classList.add('hit'); lastCount = -1; },
    hurt() { hurtT = 0.25; },
    chatLine(name, text, color) {
      pinned = chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight < 6;
      const line = h('div.line', h('b', { style: { color: color || '#ffd98a' }, text: `${name}: ` }), text);
      chatLog.append(line);
      while (chatLog.children.length > CHAT_KEEP) chatLog.firstChild.remove();
      fitChat();
      setTimeout(() => line.classList.add('old'), 9000);
    },
    openChat() {
      if (chatOpen) return;
      chatOpen = true;
      chatInput.hidden = false; chatSend.hidden = false; chat.classList.add('open'); input.releaseLock(); input.keys.clear();
      const sc = scrollerOf(chat), was = sc ? sc.scrollTop : 0;
      chatInput.value = draft; draft = ''; chatInput.focus();
      // the focus scrolled a column (the campfire's, held upright) to bring the field into sight: where it was, to go back
      // to when the chat closes, so the pointer is over what it was over before Enter was pressed
      lift = sc && Math.abs(sc.scrollTop - was) > 1 ? { sc, was, at: sc.scrollTop } : null;
      pinned = true; fitChat();
    },
    /** keep: put away (a tap on the valley), not thrown away: what was typed comes back when the chat opens again */
    closeChat(send, keep = false) {
      if (!chatOpen) return;
      chatOpen = false;
      const text = chatInput.value.trim();
      draft = keep && !send ? chatInput.value : '';
      chatInput.hidden = true; chatSend.hidden = true; chat.classList.remove('open'); chatInput.blur();
      if (lift && lift.sc.isConnected && Math.abs(lift.sc.scrollTop - lift.at) <= 1) lift.sc.scrollTop = lift.was; // unless scrolled since
      lift = null;
      pinned = true; fitChat();
      if (send && text) ui.ctx.net.act('chat', { text });
    },
    /** At the fire on a computer the chat moves into the room the campfire leaves it (campfire.js), and grows, shrinks
     *  and scrolls with the panels there; null brings it home. Moving a node drops its focus and its scroll, so an open
     *  chat keeps the one, and a reader scrolled back keeps their distance from the newest line. */
    placeChat(slot) {
      if (chat.parentNode === (slot || el)) return;
      const typing = document.activeElement === chatInput;
      if (chatLog.clientHeight) back = chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight; // a room already hidden: as last seen
      moving = true; // the blur a move makes is not the player putting the keyboard away
      if (slot) slot.append(chat); else el.insertBefore(chat, center);
      moving = false;
      chatLog.scrollTop = chatLog.scrollHeight - chatLog.clientHeight - back; fitChat();
      if (typing) chatInput.focus({ preventScroll: true });
    },
    /** The chat is open and its field has the keyboard: what is typed goes there, not to the game or the fire. */
    get typing() { return chatOpen && document.activeElement === chatInput; },
    /** node is part of the chat: its lines, its field or its Send button */
    inChat: (node) => chat.contains(node),
    causeText: (c) => CAUSES[c] || c,
    gangName: (id) => (GANGS[id] ? GANGS[id].name : ''),
  };
  // The log sits on its newest line unless the player has scrolled back to read, through new lines, a resize and a
  // move into the campfire's column and out of it; when it holds more than it shows, its oldest line fades out at the top.
  let pinned = true, back = 0, moving = false; // back: how far the reader is from the newest line, as last seen on screen
  let lift = null; // the column the field's focus scrolled when the chat opened: { sc, was, at }
  /** the nearest box around n that scrolls, and has more than it shows */
  function scrollerOf(n) {
    for (let p = n.parentElement; p; p = p.parentElement) {
      const o = getComputedStyle(p).overflowY;
      if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p;
    }
    return null;
  }
  function fitChat() {
    if (pinned || !chatOpen) chatLog.scrollTop = chatLog.scrollHeight;
    toggle(chatLog, 'more', chatLog.scrollHeight > chatLog.clientHeight + 1);
    if (chatLog.clientHeight) back = chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight;
  }
  chatLog.addEventListener('scroll', () => {
    if (!chatLog.clientHeight) return;
    back = chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight; pinned = back < 6;
  }, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(fitChat).observe(chatLog);
  chatInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') api.closeChat(true); else if (e.key === 'Escape') api.closeChat(false);
  });
  // on a touch screen, putting the keyboard away (or a tap anywhere else) puts the chat away, and what was typed waits for it
  // to open again; the chat changing places does not
  chatInput.addEventListener('blur', () => { if (chatOpen && touchOn() && !moving) api.closeChat(false, true); });
  // the banner's height, for what must start below it (app.css --sheet-top): a narrow window wraps it to more lines.
  // Set only when it changes: a clock in the banner changes its width every second, and a change at the root restyles the page
  let bannerH = -1;
  function fitBanner() {
    const px = Math.ceil(top.offsetHeight);
    if (px !== bannerH) { bannerH = px; document.documentElement.style.setProperty('--banner-h', `${px}px`); }
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(fitBanner).observe(top); // a window resized, the text made larger
  return api;
}
