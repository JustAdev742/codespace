// In-game HUD. Reads ClientState a few times a second; never owns game state.
import { h, clear, setText, toggle, show } from './dom.js';
import { ROLE_DEFS } from '../../../shared/roles.js';
import { PHASE, EGG, TEAM, DAYS } from '../../../shared/constants.js';
import { PF } from '../../../shared/protocol.js';
import { rgbToCss, mixRgb } from '../../../shared/colors.js';
import { GANGS } from '../../../shared/nests.js';
import * as THREE from 'three';

const PROMPTS = {
  mount: (l) => (l === 'drive' ? 'Take the reins' : 'Climb aboard'), dismount: () => 'Step down', flip: () => 'Heave the buggy upright',
  deposit: () => 'Stow the egg in the crate', inspect: () => 'Lift the lid and count', pickup: () => 'Pick up the egg', golden: () => 'Lift the Golden Egg',
  handoff: (l) => `Hand the egg to ${l}`, setdown: () => 'Set the egg down', load: () => 'Strap the Golden Egg in', vote: () => 'Cast your vote',
  revive: (l) => `Help ${l} up`, photo: () => 'Take the photograph',
};
const CAUSES = { jolt: 'shaken to bits', crash: 'the buggy hit something', rollover: 'the buggy rolled', fall: 'a hard landing', drop: 'dropped', hit: 'knocked loose', landing: 'a rough touchdown', planecrash: 'the plane went down', stomp: 'trampled', boss: 'Don Gallo' };
const fmtTime = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const _v = new THREE.Vector3(), _p = { x: 0, y: 0 }, _g = [0, 0, 0], _b = [0, 0, 0];

export function buildHud(ui) {
  const { state, world, engine, input } = ui.ctx;
  const phaseEl = h('span.phase'), pips = h('span.pips'), objEl = h('div.obj');
  const top = h('div.hud-top.plate', h('div', pips, phaseEl), objEl);
  const posse = h('div.hud-posse');
  const countEl = h('span.count', '0'), eggsEl = h('div.eggs'), loadEl = h('i'), stressEl = h('i'), noteEl = h('div.note');
  const crate = h('div.hud-crate.plate', h('div.head', h('span.lab', 'The crate'), countEl), eggsEl,
    h('div.gauge', { title: 'How hard the crate is being shaken' }, loadEl, h('span.safe', { style: { left: '33.3%' } })), h('div.stress', stressEl), noteEl);
  const ring = h('span.ring'), promptText = h('span'), prompt = h('div.prompt.plate', { hidden: true }, h('kbd', 'E'), ring, promptText);
  const swBody = h('span.sw', h('small', 'you')), swGround = h('span.sw', h('small', 'ground')), camoState = h('span.state'), camoMeter = h('i');
  const camo = h('div.camo.plate', { hidden: true }, swBody, swGround, camoState, h('div.meter', camoMeter));
  const bottom = h('div.hud-bottom', prompt, camo);
  const eye = h('div.hud-eye', { hidden: true }, h('div.lid', h('i')), h('small', 'unseen'));
  const abil = h('div.hud-abil');
  const toasts = h('div.hud-toasts', { role: 'log', 'aria-live': 'polite' });
  const center = h('div.hud-center');
  const chatLog = h('div.log'), chatInput = h('input', { type: 'text', maxLength: 140, hidden: true, placeholder: 'Say something to the posse…', 'aria-label': 'Chat' });
  const chat = h('div.hud-chat', chatLog, chatInput);
  const tags = h('div.tags');
  const marks = h('div.tags');
  const vignette = h('div.vignette');
  const crosshair = h('div.crosshair', { hidden: true });
  const dbg = h('div.dbg', { hidden: true });
  const netwarn = h('div.netwarn', { hidden: true });
  const finderText = h('span');
  const finder = h('div.finder', { hidden: true }, h('i.c1'), h('i.c2'), h('i.c3'), h('i.c4'), h('div.plate', finderText));
  const flashEl = h('div.flash');
  const el = h('div.hud', { hidden: true }, vignette, marks, tags, crosshair, top, posse, crate, eye, bottom, abil, toasts, chat, center, finder, flashEl, dbg, netwarn);

  for (let i = 1; i <= DAYS; i++) pips.append(h('span.pip'));
  const slots = {};
  const slot = (key, kbd, cls = '') => { const nm = h('div.nm'); const s = h(`div.abil.plate${cls}`, h('div.fill'), h('div.key', h('kbd', kbd)), nm, h('div.cool')); s._nm = nm; slots[key] = s; abil.append(s); return s; };
  slot('paint', 'RMB'); slot('ability', 'Q'); slot('pebble', 'G'); slot('super', 'R', '.super');

  const plRows = new Map();
  const tagEls = new Map();
  const markEls = new Map();
  let slow = 0, lastCount = -1, hurtT = 0, chatOpen = false;

  function refreshPosse() {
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
      const p = state.players.get(id), s = p && p.last;
      let st = '';
      if (!r.on && !r.bot) st = 'away';
      else if (r.team === TEAM.BIRD) st = 'with the birds';
      else if (r.team === TEAM.RANGER) st = 'lone ranger';
      else if (s && s.flags & PF.DAZED) st = 'dazed';
      else if (s && s.mountKind) st = s.seat === 0 ? 'driving' : 'riding';
      let carrying = 0;
      for (const e of state.eggs.values()) if (e.state === EGG.CARRIED && !e.holderBird && e.holder === id) carrying++;
      if (carrying) st = carrying > 1 ? 'two eggs' : 'has an egg';
      setText(row.st, st);
      toggle(row.el, 'off', !r.on && !r.bot);
      row.bar.style.width = `${s ? s.hp : 100}%`;
      row.bar.style.background = s && s.hp < 35 ? 'var(--bad)' : 'var(--good)';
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
    setText(noteEl, c[1] > 0 ? `Straw padding: ${c[1]}` : state.rules.fakeCount && state.g.s.fakes !== undefined ? `Fakes inside: ${state.g.s.fakes}` : '');
  }
  function banner() {
    const g = state.g, s = g.s || {}, nest = g.nest ? world.nests.find((n) => n.id === g.nest) : null;
    let ph = '', obj = '';
    switch (g.ph) {
      case PHASE.INTRO: ph = 'Dusty Fork'; obj = 'The posse gathers. Read your card.'; break;
      case PHASE.TRAIL:
        ph = `Day ${g.day} · The Trail`;
        if (g.sub === 'plan') obj = s.final ? 'Last day. The Roost is waiting.' : 'Choose which nest to hit today.';
        else if (g.sub === 'gather') obj = `Gather at the buggy — ${s.near ?? 0} of ${s.need ?? 0} here`;
        else obj = nest ? `Bring the crate to ${nest.name} — ${s.dist ?? '?'} m` : '';
        break;
      case PHASE.RAID: ph = `The Raid · ${nest ? nest.name : ''}`; obj = s.obj || `Steal eggs without being seen — ${fmtTime((s.limit || 0) - g.t)}`; break;
      case PHASE.SHOWDOWN: ph = 'Showdown!'; obj = s.obj || `Hold ${s.need ?? 10} eggs for ${state.rules.holdTime ?? 15} seconds — ${fmtTime((s.limit || 0) - g.t)}`; break;
      case PHASE.CAMPFIRE: ph = `Campfire · Night ${g.day}`; obj = s.obj || ''; break;
      case PHASE.BOSS: ph = 'Don Gallo'; obj = s.obj || 'Bring the old rooster down.'; break;
      case PHASE.GETAWAY: ph = 'The Getaway'; obj = s.obj || 'Fly the Golden Egg out through Sundown Pass.'; break;
      case PHASE.ENDING: ph = 'The dust settles'; obj = ''; break;
      default: break;
    }
    setText(phaseEl, ph); setText(objEl, obj);
    [...pips.children].forEach((p, i) => toggle(p, 'on', i < g.day));
  }
  function abilities() {
    const role = ROLE_DEFS[state.you.role] || ROLE_DEFS.tongue, me = state.me, g = state.g;
    const fight = g.ph === PHASE.SHOWDOWN || g.ph === PHASE.BOSS;
    const active = (g.ph === PHASE.RAID || fight) && state.you.team !== TEAM.BIRD;
    show(abil, active && !!me);
    if (!active || !me) return;
    setText(slots.paint._nm, me.pt > 0 ? `Paint ${Math.ceil(me.pt)}s` : 'Paint'); toggle(slots.paint, 'ready', me.pt > 0);
    setText(slots.ability._nm, fight ? role.fight.name : role.raid.name);
    const acd = role.ability.cd || 1;
    slots.ability.style.setProperty('--c', Math.min(1, me.cd[1] / acd));
    toggle(slots.ability, 'ready', me.cd[1] <= 0);
    setText(slots.pebble._nm, 'Pebble'); slots.pebble.style.setProperty('--c', Math.min(1, me.cd[2] / 4));
    show(slots.pebble, g.ph === PHASE.RAID);
    setText(slots.super._nm, role.super.name); slots.super.style.setProperty('--f', me.su);
    toggle(slots.super, 'ready', me.su >= 1);
  }
  function camouflage(local) {
    const me = state.me, g = state.g;
    const on = !!me && (g.ph === PHASE.RAID || g.ph === PHASE.TRAIL || g.ph === PHASE.SHOWDOWN) && state.you.team !== TEAM.BIRD && !state.mounted && (g.ph !== PHASE.TRAIL || me.pt > 0 || input.mouse.right);
    show(camo, on);
    show(eye, !!me && g.ph === PHASE.RAID && state.you.team !== TEAM.BIRD);
    if (!me) return;
    if (on) {
      const skin = ROLE_DEFS[state.you.role].skin;
      const mine = state.players.get(state.myId), s = mine && mine.last;
      let body = skin;
      if (s && s.paint >= 0) { _b[0] = ((s.paint >> 16) & 255) / 255; _b[1] = ((s.paint >> 8) & 255) / 255; _b[2] = (s.paint & 255) / 255; body = mixRgb(skin, _b, s.cover, _b); }
      world.groundColorAt(local.x, local.z, _g);
      swBody.style.background = rgbToCss(body); swGround.style.background = rgbToCss(_g);
      let label, cls;
      if (me.ex) { label = 'Carrying an egg — the birds can see you'; cls = 'bad'; }
      else if (me.pt <= 0) { label = 'Unpainted — hold right mouse to paint'; cls = 'warn'; }
      else if (me.cm > 0.8) { label = 'Hidden'; cls = 'good'; }
      else if (me.cm > 0.3) { label = 'Half hidden — wrong shade'; cls = 'warn'; }
      else { label = 'Wrong colour — repaint'; cls = 'bad'; }
      setText(camoState, ui.ctx.settings.camoAssist === false ? '' : label);
      toggle(camo, 'good', cls === 'good'); toggle(camo, 'bad', cls === 'bad'); toggle(camo, 'warn', cls === 'warn');
      camoMeter.style.width = `${Math.min(100, (me.pt / (state.rules.paintDuration || 50)) * 100)}%`;
    }
    const sn = me.sn || 0;
    eye.style.setProperty('--s', 0.25 + sn * 1.6);
    toggle(eye, 'seen', sn > 0.6);
    setText(eye.lastChild, sn > 0.6 ? 'spotted!' : sn > 0.05 ? 'noticed' : 'unseen');
    toggle(vignette, 'seen', sn > 0.35 && sn < 1);
  }

  const api = {
    el,
    update(dt, local) {
      const me = state.me, g = state.g;
      // prompt + hold ring: every frame, it is feedback for a held key
      const pr = me && me.pr;
      show(prompt, !!pr);
      if (pr) { setText(promptText, (PROMPTS[pr[0]] || (() => pr[0]))(pr[3])); ring.style.setProperty('--p', pr[2]); }
      const c = g.crate;
      loadEl.style.width = `${Math.min(100, (c[2] / 3) * 100)}%`;
      stressEl.style.width = `${Math.min(100, c[3] * 100)}%`;
      hurtT = Math.max(0, hurtT - dt);
      toggle(vignette, 'hurt', hurtT > 0);
      show(crosshair, input.locked && (g.ph === PHASE.RAID || g.ph === PHASE.TRAIL));
      api.tags();
      slow -= dt;
      if (slow > 0) return;
      slow = 0.12;
      banner(); refreshPosse(); refreshCrate(); abilities(); camouflage(local);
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
      const ents = ui.ctx.entities;
      for (const [id, t] of tagEls) if (!state.roster.has(id)) { t.el.remove(); tagEls.delete(id); }
      const now = performance.now();
      for (const [id, r] of state.roster) {
        let t = tagEls.get(id);
        if (!t) { const say = h('span.say', { hidden: true }), chip = h('span.chip'); t = { el: h('div.tag', say, chip), say, chip, until: 0 }; tagEls.set(id, t); tags.append(t.el); }
        const pos = ents.tagPos(id, _v);
        const mine = id === state.myId;
        const talking = t.until > now;
        const dist = pos ? pos.distanceTo(engine.camera.position) : 1e9;
        const visible = !!pos && (talking || (!mine && dist < 70)) && engine.project(pos, _p);
        show(t.el, visible);
        if (!visible) continue;
        t.el.style.transform = `translate(${_p.x.toFixed(1)}px, ${_p.y.toFixed(1)}px) translate(-50%, -100%)`;
        setText(t.chip, r.name); show(t.chip, !mine);
        show(t.say, talking);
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
        let off = behind || Math.abs(x) > 0.9 || Math.abs(y) > 0.8;
        if (off) {
          if (behind && Math.abs(x) < 0.9 && Math.abs(y) < 0.8) { const l = Math.hypot(x, y) || 1; x /= l; y /= l; }
          const k = Math.max(Math.abs(x) / 0.9, Math.abs(y) / 0.8, 1e-4);
          x /= k; y /= k;
        }
        toggle(m.el, 'edge', off);
        m.el.style.transform = `translate(${((x * 0.5 + 0.5) * engine.width).toFixed(1)}px, ${((-y * 0.5 + 0.5) * engine.height).toFixed(1)}px) translate(-50%, -50%)`;
        if (m.dist) setText(m.lab, `${m.label} \u00b7 ${Math.round(d)} m`);
      }
    },
    /** Pin a label to a place in the world. opts: { x, y, z, label, cls, ttl (s), dist (show metres) } */
    mark(key, o) {
      api.unmark(key);
      const lab = h('span', o.label || '');
      const el2 = h('div.marker', { class: o.cls || '' }, h('div.pin'), lab);
      marks.append(el2);
      markEls.set(key, { el: el2, lab, x: o.x, y: o.y, z: o.z, label: o.label || '', dist: !!o.dist, until: o.ttl ? performance.now() + o.ttl * 1000 : 0 });
    },
    unmark(key) { const m = markEls.get(key); if (m) { m.el.remove(); markEls.delete(key); } },
    reset() {
      for (const key of [...markEls.keys()]) api.unmark(key);
      clear(toasts); clear(center); clear(chatLog); lastCount = -1;
      if (chatOpen) api.closeChat(false);
    },
    get chatOpen() { return chatOpen; },
    crateBump() { lastCount = -1; },
    onEvent(ev) { if (ev.e === 'eggCrack' || ev.e === 'eggSmash' || ev.e === 'synced' || ev.e === 'pickup') lastCount = -1; },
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
    viewfinder(on, text) { show(finder, on); setText(finderText, text || ''); },
    flash() { flashEl.classList.remove('go'); void flashEl.offsetWidth; flashEl.classList.add('go'); },
    crateHit() { crate.classList.remove('hit'); void crate.offsetWidth; crate.classList.add('hit'); lastCount = -1; },
    hurt() { hurtT = 0.25; },
    chatLine(name, text, color) {
      const line = h('div.line', h('b', { style: { color: color || '#ffd98a' }, text: `${name}: ` }), text);
      chatLog.append(line);
      while (chatLog.children.length > 7) chatLog.firstChild.remove();
      setTimeout(() => line.classList.add('old'), 9000);
    },
    openChat() {
      if (chatOpen) return;
      chatOpen = true;
      chatInput.hidden = false; chat.classList.add('open'); input.releaseLock(); input.keys.clear();
      chatInput.value = ''; chatInput.focus();
    },
    closeChat(send) {
      if (!chatOpen) return;
      chatOpen = false;
      const text = chatInput.value.trim();
      chatInput.hidden = true; chat.classList.remove('open'); chatInput.blur();
      if (send && text) ui.ctx.net.act('chat', { text });
    },
    causeText: (c) => CAUSES[c] || c,
    gangName: (id) => (GANGS[id] ? GANGS[id].name : ''),
  };
  chatInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') api.closeChat(true); else if (e.key === 'Escape') api.closeChat(false);
  });
  return api;
}
