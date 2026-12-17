// The UI shell: which screen is up, which card is open, and how game events become words.
import { h, show } from './dom.js';
import { buildMenu, buildLobby } from './menu.js';
import { buildHud } from './hud.js';
import { buildMap } from './map.js';
import { roleCard, helpPanel, settingsPanel, pausePanel } from './overlays.js';
import { buildCampfire } from './campfire.js';
import { buildResults } from './results.js';
import { Hints } from '../hints.js';
import { PHASE, EGG, MOUNT, TEAM, TAKEN_LOCK, HAUL_LOCK } from '../../../shared/constants.js';
import { ROLE_DEFS } from '../../../shared/roles.js';
import { rgbToCss } from '../../../shared/colors.js';

export const EMOTES = [
  ['howdy', 'Howdy!'], ['point', 'Over there!'], ['laugh', 'Ha ha ha!'], ['shrug', 'Beats me.'],
  ['cheer', 'Yeehaw!'], ['accuse', 'I got my eye on you.'], ['sorry', 'My mistake.'], ['thanks', 'Much obliged.'],
];
const EMOTE_TEXT = Object.fromEntries(EMOTES);
const TIPS_KEY = 'chroma-gulch.tips.v1';
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export class UI {
  constructor(root, ctx) {
    this.root = root; this.ctx = ctx;
    this.screen = 'boot';
    this.modal = null;
    this.bootMsg = h('p', 'Surveying the valley…');
    this.boot = h('div.screen.boot', h('div', h('h1.logo', h('span.chroma', 'Chroma'), ' Gulch'), this.bootMsg));
    root.append(this.boot);
    let taught = [];
    try { taught = JSON.parse(localStorage.getItem(TIPS_KEY) || '[]'); } catch { /* start over */ }
    this.hints = new Hints(Array.isArray(taught) ? taught : [], (all) => { try { localStorage.setItem(TIPS_KEY, JSON.stringify([...all])); } catch { /* fine */ } });
    this.applySettings();
  }
  setBoot(text) { this.bootMsg.textContent = text; }
  /** Build everything that needs the world and renderer. */
  mount() {
    this.menu = buildMenu(this); this.lobby = buildLobby(this); this.hud = buildHud(this); this.map = buildMap(this);
    this.camp = buildCampfire(this); this.results = buildResults(this);
    this.layer = h('div.layer');
    this.tipEl = h('div.tip.plate', { hidden: true, role: 'status' });
    // a number key or a tap: either sends it
    this.emoteEl = h('div.emotes.plate', { hidden: true }, EMOTES.map(([k, text], i) => h('button.emote', { type: 'button', onclick: () => this.emote(k) }, h('kbd.keyonly', String(i + 1)), ` ${text}`)));
    this.hud.el.append(this.tipEl, this.emoteEl);
    this.root.append(this.menu.el, this.lobby.el, this.hud.el, this.camp.el, this.map.el, this.results.el, this.layer);
    window.addEventListener('keydown', (e) => this._key(e), true);
    window.addEventListener('pointerdown', () => { this._pointed = true; }, true); // a click leaves the focus on what it pressed; Tab (_key) puts it there
    // every control answers: a tick as the pointer finds it, a click as it is pressed
    const control = (e) => (e.target instanceof Element ? e.target.closest('button, .choice, [role="button"], summary, select, input[type="range"], input[type="checkbox"], .card') : null);
    let hovered = null;
    this.root.addEventListener('pointerover', (e) => { if (e.pointerType !== 'mouse') return; const el = control(e); if (el === hovered) return; hovered = el; if (el && !el.disabled) this.ctx.audio?.play('ui.hover'); }); // a finger has no hover
    this.root.addEventListener('click', (e) => { const el = control(e); if (!el || el.disabled) return; this._clickT = performance.now(); this.ctx.audio?.play('ui.click'); }, true);
  }
  applySettings() {
    const s = this.ctx.settings;
    document.documentElement.classList.toggle('big-text', !!s.bigText);
    document.documentElement.classList.toggle('calm', !!s.reduceMotion);
    if (this.ctx.audio) this.ctx.audio.setVolumes(s);
    if (this.ctx.onSettings) this.ctx.onSettings();
  }
  setScreen(name) {
    if (name === this.screen) return;
    this.screen = name;
    this.root.dataset.screen = name;
    show(this.boot, name === 'boot');
    if (!this.menu) return;
    show(this.menu.el, name === 'menu'); show(this.lobby.el, name === 'lobby'); show(this.hud.el, name === 'game');
    if (name !== 'game') { this.map.close(); this.camp.hide(); this.results.hide(); this.closeOverlay(true); this.hud.reset(); }
    this.syncInert();
    if (name === 'menu') this.menu.focus();
    else if (name === 'lobby') this.lobby.focus();
  }
  /** "Hold" or "Tap": what the hints call the gesture, by the player's own setting. */
  get hold() { return this.ctx.settings.holdToggle ? 'Tap' : 'Hold'; }
  /** Whether the controls on screen are the touch ones (touch.js), so words name buttons, not keys. */
  get touch() { return !!this.ctx.input?.touch.on; }
  /** Touch went on or off, or the screen changed shape. */
  onTouch() {
    this.camp?.place(); // now, not next frame: a touch layout hides the fire's column, and the field being typed in with it
    this.hud?.layout(this.touch && document.documentElement.classList.contains('phone'), this.tipEl);
  }
  /** True while something on screen owns the mouse and keyboard. */
  get blocking() { return this.screen !== 'game' || !!this.modal || this.map.open || this.hud.chatOpen || this.results.open; }
  /** True while the mouse should be a cursor rather than the camera. */
  get freeMouse() { return this.blocking || this.camp.wantsMouse; }

  // --- cards -------------------------------------------------------------------
  /**
   * A card over everything else. While it is up nothing behind it can be reached by Tab, pointer
   * or screen reader; when the last card closes, the keyboard goes back to where it was.
   * opts.focus: what to focus. opts.back: the card to return to when this one is closed.
   */
  overlay(panel, opts = {}) {
    if (!this.modal && !this._focusBack) this._focusBack = document.activeElement;
    this._dropModal();
    const title = panel.querySelector('h2');
    if (title && !title.id) title.id = 'cg-card-title';
    this.modal = h('div.overlay', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': title ? title.id : null }, panel);
    this.modalOpts = opts;
    this.layer.append(this.modal);
    this.syncInert();
    this.ctx.audio?.play('ui.card');
    if (opts.focus) opts.focus.focus({ preventScroll: true });
  }
  closeOverlay(silent = false) {
    if (!this.modal) return;
    const back = !silent && this.modalOpts && this.modalOpts.back;
    const onClose = !silent && this.modalOpts && this.modalOpts.onClose;
    this._dropModal();
    if (onClose) onClose();
    if (!silent && performance.now() - (this._clickT || 0) > 120) this.ctx.audio?.play('ui.back'); // a button already clicked
    if (back) { back(); return; }
    this.syncInert();
    const el = this._focusBack; this._focusBack = null;
    if (!silent && el && el.isConnected && el !== document.body) el.focus({ preventScroll: true });
  }
  _dropModal() { if (this.modal) { this.modal.remove(); this.modal = null; this.modalOpts = null; } }
  /**
   * Whichever card is on top owns the keyboard: while one is up, everything else is out of reach
   * of Tab, pointer and screen reader. Cheap enough to ask every frame.
   */
  syncInert() {
    const t = this.ctx.touch;
    const top = this.modal ? this.layer : this.results && this.results.open ? this.results.el : this.map && this.map.open ? this.map.el : t && t.rotUp ? t.rot : null;
    if (top === this._top) return;
    this._top = top;
    for (const el of this._inerted || []) el.inert = false;
    const inerted = (this._inerted = []);
    // beside the top card, at every level from it up to the root, nothing is in reach
    if (top && this.root.contains(top)) for (let el = top; el !== this.root && el.parentElement; el = el.parentElement) {
      for (const sib of el.parentElement.children) if (sib !== el) { sib.inert = true; inerted.push(sib); }
      if (el.parentElement === this.root) break;
    }
    this.ctx.canvas.inert = !!top;
  }
  openHelp() { helpPanel(this); }
  openSettings() { settingsPanel(this); }
  pause() { if (this.screen === 'game' && !this.modal) pausePanel(this); }
  toggleMap() {
    if (this.map.open) { if (this.map.mode !== 'plan') this.map.close(); return; }
    const st = this.ctx.state;
    if (st.mounted === MOUNT.PLANE && st.rules.planeMap === false) { this.hud.toast('No map up here. You voted for that.', 'warn'); return; }
    this.map.show('view');
  }
  toggleEmotes(on = this.emoteEl.hidden) { show(this.emoteEl, on); this.emoteT = on ? (this.touch ? 6 : 4) : 0; }
  emote(k) { this.ctx.net.act('emote', { k }); this.toggleEmotes(false); }
  error(text) { this.setScreen('menu'); this.menu.setError(text); }
  onLobby(msg) { this.lobby.update(msg); }

  _key(e) {
    if (e.key === 'Tab') this._pointed = false;
    if (this.screen !== 'game') { if (e.key === 'Escape' && this.modal) this.closeOverlay(); return; }
    if (!this.emoteEl.hidden && /^Digit[1-8]$/.test(e.code)) { this.emote(EMOTES[Number(e.code.slice(5)) - 1][0]); e.preventDefault(); return; }
    // An open chat whose field has let go of the keyboard to a click (on the fire's buttons, say) keeps Enter: it sends
    // what was typed, rather than pressing again the button the click left the focus on. A button Tab went to is pressed,
    // as anywhere. Escape is as it is with the chat shut.
    if (e.key === 'Enter' && this.hud.chatOpen && !this.hud.typing && (this._pointed || e.target === document.body) && !this.modal && !this.map.open && !this.results.open && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
      this.hud.closeChat(true);
      e.preventDefault(); e.stopPropagation();
      return;
    }
    if (e.key === 'Escape') {
      if (this.hud.typing) return; // the field's own: it shuts the chat
      if (this.modal) this.closeOverlay();
      else if (this.map.open && this.map.mode !== 'plan') this.map.close();
      else if (!this.results.open) this.pause();
      e.preventDefault();
    } else if ((e.code === 'KeyM' || e.code === 'Tab') && this.map.open && e.target.tagName !== 'INPUT') {
      if (this.map.mode === 'plan') { if (e.code === 'Tab') return; } // choosing a nest: Tab walks the nests, Enter picks one
      else this.map.close();
      e.preventDefault(); e.stopPropagation();
    }
  }

  // --- hints -------------------------------------------------------------------
  /** A one-time hint, taught at the moment it matters (see hints.js for when it is and is not shown). */
  tip(key, text, secs = 9, phase = this.ctx.state.g.ph) {
    if (this.ctx.settings.tips !== false) this.hints.ask(key, text, secs, phase);
  }
  _tips(dt) {
    const covered = !!this.modal || this.map.open || this.results.open; // nobody reads a hint from under a card
    const text = this.hints.step(dt, this.ctx.state.g.ph, covered);
    if (text === this._tip) return;
    this._tip = text;
    if (text) this.tipEl.textContent = text;
    show(this.tipEl, !!text);
  }

  // --- per frame ---------------------------------------------------------------
  update(dt, local) {
    this.syncInert();
    if (this.screen !== 'game') return;
    const st = this.ctx.state, g = st.g;
    this.hud.update(dt, local);
    this.map.update(dt);
    this.camp.update(dt);
    this.results.update();
    this._tips(dt);
    if (this.emoteT > 0) { this.emoteT -= dt; if (this.emoteT <= 0) show(this.emoteEl, false); }
    // the plan is made over the map
    const plan = g.ph === PHASE.TRAIL && g.sub === 'plan';
    if (plan && !this.map.open && !this.modal && g.st > 1 && g.ph === this._lastPh) this.map.show('plan');
    else if (!plan && this.map.open && this.map.mode === 'plan') this.map.close();
    this._lastPh = g.ph;
    this._contextTips(st, local);
  }
  _contextTips(st, local) {
    const g = st.g, me = st.me, bird = st.you.team === TEAM.BIRD;
    const pr = me && me.pr;
    const t = this.touch, hold = this.hold.toLowerCase();
    // the same lesson in the words of the controls on screen; a touch lesson is taught under its own
    // name, since knowing the keys is not knowing the buttons
    const tip = (key, keys, thumbs, secs) => (t ? this.tip(`${key}.t`, thumbs, secs) : this.tip(key, keys, secs));
    if (t && !st.mounted && g.ph === PHASE.TRAIL && g.sub === 'travel') this.tip('stick.t', 'Put your left thumb down anywhere on the left: that is your stick. Push past its ring to run. Drag on the right to look around.', 11);
    if (st.steering === MOUNT.PLANE) {
      tip('plane', 'Shift opens the throttle, Ctrl closes it. Roll until the airspeed reads lift-off, then hold S to raise the nose. A and D bank. Land slow, wings level, throttle closed.',
        'Hold Throttle + to open the throttle. Roll until the airspeed reads lift-off, then pull the stick down to raise the nose; push it sideways to bank. Land slow, wings level, throttle closed.', 14);
    } else if (st.steering === MOUNT.HORSE) {
      tip('horse', 'A horse goes where you point it: Shift to gallop, Ctrl to walk. It cannot carry the crate, but it gets you ahead of the buggy to scout the road.',
        'A horse goes where you point the stick: push past the ring, or hold Gallop, to gallop. It cannot carry the crate, but it gets you ahead of the buggy to scout the road.', 11);
    }
    if (g.ph === PHASE.TRAIL && g.sub === 'travel') {
      if (!st.mounted) tip('buggy', `The crate rides in the back of the buggy. Walk up beside it and ${hold} E to take the reins, or climb in the back to steady the eggs. From behind the tailgate, E lifts the crate lid instead.`,
        `The crate rides in the back of the buggy. Walk up beside it and ${hold} Use to take the reins, or climb in the back to steady the eggs. From behind the tailgate, Use lifts the crate lid instead.`);
      else if (st.driving) tip('drive', 'W and S for the throttle, A and D to steer, Space for the handbrake. Watch the crate gauge, top right: keep it under the mark and nothing breaks.',
        'Push the stick up to drive, down to back up, sideways to steer; Brake is the handbrake. Watch the crate gauge, top right: keep it under the mark and nothing breaks.', 11);
      else if (st.mounted === MOUNT.BUGGY) tip('ride', 'Riding in the back, your hands steady the crate. M opens the map; click it to mark a spot for the driver.',
        'Riding in the back, your hands steady the crate. Map opens the map; tap it to mark a spot for the driver.');
      if (g.st > 40) tip('photo', 'T raises your camera. Frame a landmark and click: each new one is a handful of straw for the crate.',
        'Camera raises your camera. Frame a landmark and press Snap: each new one is a handful of straw for the crate.', 10);
    } else if (g.ph === PHASE.RAID && g.sub === 'sneak') {
      if (bird) tip('turncoat', 'You fly with the gang now. Find the posse and squawk (Q): any bird that hears you comes looking. Left click pecks.',
        'You fly with the gang now. Find the posse and press Squawk: any bird that hears you comes looking.', 12);
      else {
        tip('paint', `${this.hold} the right mouse button to paint yourself the colour of the ground under your feet. Matched, the birds look right through you.`,
          `${this.hold} Paint to coat yourself the colour of the ground under your feet. Matched, the birds look right through you.`, 11);
        if (me && me.pt > 0) tip('paint2', 'Paint only matches the ground you took it from: step onto a different colour and repaint. Movement shows through any coat, so keep still or creep (Ctrl) while a bird looks your way. G throws a pebble to turn heads.',
          'Paint only matches the ground you took it from: step onto a different colour and repaint. Movement shows through any coat: keep still, or push the stick gently to creep, while a bird looks your way. Pebble turns heads.', 14);
        if (me && me.ex) tip('carry', 'Nobody can paint an egg. While you carry one the birds can see you: keep cover between you and them, or hand it to a friend with E.',
          'Nobody can paint an egg. While you carry one the birds can see you: keep cover between you and them, or hand it to a friend with Use.', 11);
        if ((g.s.banked || 0) > 0) tip('rideout', 'Got enough? Go back to the buggy and press L. When every rider is ready, the posse slips away unseen: a clean raid is worth extra.',
          'Got enough? Go back to the buggy and press Ride out. When every rider is ready, the posse slips away unseen: a clean raid is worth extra.', 12);
      }
    } else if (g.ph === PHASE.SHOWDOWN && g.sub === 'fight') {
      if (bird) tip('showdownBird', 'Aim with the mouse, left click to peck. Knock the eggs out of their arms, pick them up and stash them at the hoard with E. Only the posse can hurt you.',
        'Hold Peck to go for the nearest rider, or drag from it to aim. Knock the eggs out of their arms, pick them up and stash them at the hoard with Use. Only the posse can hurt you.', 12);
      else {
        tip('showdown', 'Aim with the mouse, left click to attack, Q for your ability. Carry eggs to the crate: get enough of the clutch in there, keep it there, and the nest is yours.',
          'Hold Attack to go for the nearest bird, or drag from it to aim; your ability aims the same way. Get enough of the clutch into the crate and keep it there: the nest is yours.', 12);
        if (me && me.su >= 1) tip('super', 'Your super is charged. R lets it go.', `Your super is charged. ${(ROLE_DEFS[st.you.role] || ROLE_DEFS.tongue).super.name} lets it go.`, 7);
      }
    } else if (g.ph === PHASE.BOSS) {
      if (bird) { if (g.sub === 'sneak') tip('roostBird', 'Don Gallo is asleep on the Golden Egg. Squawk (Q) to turn his sentries toward the posse: if they are seen before they reach him, he wakes ready for them.', 'Don Gallo is asleep on the Golden Egg. Squawk to turn his sentries toward the posse: if they are seen before they reach him, he wakes ready for them.', 11); }
      else if (g.sub === 'sneak') this.tip('roost', 'Don Gallo is asleep on the Golden Egg. Paint up and creep in: reach him unseen and the posse gets the first blow in.', 11);
      else if (g.sub === 'fight') this.tip('gallo', 'Watch the ground: red shows where each attack lands. Sidestep his charge so he hits a pillar, then let him have it while he is dizzy.', 12);
    } else if (g.ph === PHASE.GETAWAY) {
      if (bird) this.tip('getawayBird', 'The Golden Egg takes three knocks, and whoever carries it cannot fight back. Peck it out of their arms before it reaches the plane. Once, you can put it back on its perch.', 14);
      else tip('getaway', `The Golden Egg takes three knocks. Carry it to the plane, ${hold} E to strap it in, and fly west through Sundown Pass. Keep the birds off whoever has it.`,
        `The Golden Egg takes three knocks. Carry it to the plane, ${hold} Use to strap it in, and fly west through Sundown Pass. Keep the birds off whoever has it.`, 13);
    }
    if (pr && pr[0] === 'inspect') tip('inspect', `${this.hold} E at the crate to lift the lid and count. Cracks show. Fakes do not, until the campfire.`, `${this.hold} Use at the crate to lift the lid and count. Cracks show. Fakes do not, until the campfire.`);
    if (pr && pr[0] === 'locked') this.tip('sitter', 'A sitter is on the eggs. Knock her off the hoard and they are yours for the taking.', 8);
    void local;
  }

  // --- events ------------------------------------------------------------------
  onEvent(ev) {
    const { state: st, world } = this.ctx, hud = this.hud;
    const name = (id) => (id === st.myId ? 'You' : st.name(id));
    const mine = ev.id === st.myId;
    switch (ev.e) {
      case 'synced': break;
      case 'phase': this._phase(ev); break;
      case 'role': roleCard(this, ev); break;
      case 'destVote': if (!mine) hud.toast(`${name(ev.id)} votes for ${world.nests.find((n) => n.id === ev.nest)?.name}.`); break;
      case 'destination': {
        const n = world.nests.find((x) => x.id === ev.nest);
        this.map.close();
        hud.title(ev.name, 'The posse rides for', st.you.team === TEAM.BIRD ? 'Get there first. Be waiting in the nest.' : st.you.team === TEAM.RANGER ? 'Ride along. The crate is theirs to mind.' : 'Bring the crate. Mind the bumps.');
        if (n) hud.mark('dest', { x: n.staging.x, y: n.staging.y + 2, z: n.staging.z, label: n.name, cls: 'dest', dist: true });
        break;
      }
      case 'arrived': hud.toast('The crate is at the nest. Gather up before the raid.', 'good'); hud.unmark('dest'); break;
      case 'smoothRide': hud.toast('Not one egg cracked on the trail. Supers charged for the raid.', 'good', 7000); break;
      case 'dusk': hud.toast('The light is going. Get the crate to the nest before dark.', 'warn', 8000); break;
      case 'nightfall': hud.toast('Night fell on the trail. The buggy was walked in the rest of the way.', 'warn', 8000); break;
      case 'photo': {
        st.photos?.add(ev.lm);
        hud.toast(`${name(ev.id)} photographed ${ev.name}.${ev.gain ? ' A handful of straw for the crate.' : ''}`, 'good', 6500);
        break;
      }
      case 'overturn': hud.toast(`The buggy is on its side${ev.by ? ` — ${name(ev.by)} at the reins` : ''}. ${this.hold} ${this.touch ? 'Use' : 'E'} beside it to heave it upright.`, 'egg', 8000); break;
      case 'flipped': hud.toast('The buggy is back on its wheels.'); break;
      case 'rescued': hud.toast('The buggy was hauled out and set back on the road. That cost an egg.', 'warn', 7000); break;
      case 'spill': hud.toast(`${plural(ev.n, 'egg')} tumbled out of the crate!`, 'egg', 7000); break;
      case 'crateHit':
        hud.crateHit();
        hud.toast(`${plural(ev.n, 'egg')} cracked in the crate: ${hud.causeText(ev.cause)}${ev.by ? ` (${name(ev.by)} driving)` : ''}.`, 'egg', 7000);
        this.tip('crack', 'A cracked egg is only worth half. A second knock smashes it for good.');
        break;
      case 'strawSaved': hud.toast(`The straw took that knock. ${ev.left ? plural(ev.left, 'handful') + ' left.' : 'That was the last of it.'}`, 'good'); break;
      case 'crateInfo': hud.toast(`You count ${plural(ev.total, 'egg')} in the crate${ev.cracked ? `, ${ev.cracked} cracked` : ', none cracked'}.`, '', 6500); break;
      case 'eggCrack': if (ev.st !== EGG.CRATE) hud.toast(`${ev.gold ? 'The Golden Egg' : 'An egg'} cracked: ${hud.causeText(ev.cause)}${ev.by ? ` (${name(ev.by)})` : ''}.`, 'egg', 6500); break;
      case 'eggSmash': hud.toast(`${ev.gold ? 'The Golden Egg' : 'An egg'} is smashed: ${hud.causeText(ev.cause)}${ev.by ? ` (${name(ev.by)})` : ''}.`, 'egg', 7000); break;
      case 'deposit': hud.crateBump(); if (!mine) hud.toast(`${name(ev.id)} stowed an egg. ${ev.n} in the crate.`, 'good'); break;
      case 'fumble': hud.toast(`${name(ev.id)} dropped an egg!`, 'warn'); break;
      case 'catch': if (ev.from && ev.from !== ev.id) hud.toast(`${name(ev.id)} caught ${name(ev.from) === 'You' ? 'your' : name(ev.from) + '’s'} throw.`, 'good'); break;
      case 'paintOff': hud.toast('Your paint has worn off.', 'warn'); break;
      case 'hurt': if (mine) hud.hurt(); break;
      case 'dazed': if (mine) hud.toast('Dazed! Shake it off…', 'warn', 3000); break;
      case 'superReady': hud.toast(`${ROLE_DEFS[st.you.role].super.name} is ready. ${this.touch ? 'Its button is lit.' : 'Press R.'}`, 'good', 6000); break;
      case 'chat': {
        const r = st.roster.get(ev.id);
        hud.chatLine(st.name(ev.id), ev.text, r ? rgbToCss(ROLE_DEFS[r.role].skin) : null);
        hud.say(ev.id, ev.text, 5200);
        break;
      }
      case 'emote': hud.say(ev.id, EMOTE_TEXT[ev.k] || '', 3200); break;
      case 'ping':
        this.map.ping(ev.x, ev.z, st.name(ev.id));
        hud.mark('ping' + ev.id, { x: ev.x, y: world.heightAt(ev.x, ev.z) + 2, z: ev.z, label: `${st.name(ev.id)}: here`, cls: 'ping', ttl: 12, dist: true });
        break;
      case 'nope': if (ev.why) hud.toast(ev.why, 'warn', 3500); break;
      case 'inspect': if (!mine) hud.toast(`${name(ev.id)} lifted the lid of the crate.`, '', 4000); break;
      case 'butterfingers': hud.toast(mine ? `Nobody caught it. Hands off the Golden Egg for ${ev.t} seconds.` : `${name(ev.id)} threw the Golden Egg and nobody caught it.`, 'warn', 5000); break;
      case 'handoff': {
        const what = ev.gold ? 'the Golden Egg' : 'the egg';
        if (ev.to === st.myId) hud.toast(ev.taken ? `You took ${what} from ${name(ev.from)}. Get a grip on it before you throw it.` : `${name(ev.from)} handed you an egg.`, 'good', 3500);
        else if (ev.taken && ev.from === st.myId) hud.toast(`${name(ev.to)} took ${what} out of your arms. Hands off it for ${ev.lock || TAKEN_LOCK} seconds.`, 'warn', 6000);
        else if (ev.taken && ev.gold) hud.toast(`${name(ev.to)} took the Golden Egg out of ${name(ev.from)}'s arms.`, 'warn', 5000);
        break;
      }
      case 'touchup': if (ev.to === st.myId && !mine) hud.toast(`${name(ev.id)} touched up your paint.`, 'good', 3500); break;
      case 'super': if (!mine) { const r = st.roster.get(ev.id); if (r) hud.toast(`${r.name}: ${ROLE_DEFS[r.role].super.name}!`, 'good', 3000); } break;

      // --- the raid ---
      case 'ready': if (ev.on && !mine) hud.toast(`${name(ev.id)} is at the buggy, ready to ride out.`, '', 4000); break;
      case 'rideOut': hud.toast(ev.how === 'sweep' ? 'Every egg lifted, and not a feather ruffled.' : ev.how === 'dawn' ? 'The watch is coming back. The posse clears out.' : 'Everyone is aboard. The posse slips away.', 'good', 6000); break;
      case 'whistle': hud.toast('A whistle, from somewhere in the nest. The gang is stirring…', 'warn', 5000); break;
      case 'horn': if (ev.nest) hud.toast(`${mine ? 'You' : name(ev.id)} leaned on the buggy’s horn. Every bird in earshot is looking that way.`, 'warn', 5000); break;
      case 'alarm':
        hud.flash();
        hud.toast(ev.how === 'seen' ? `${name(ev.by)} ${ev.by === st.myId ? 'were' : 'was'} spotted! The gang is coming.` : ev.how === 'whistle' ? 'The gang heard the whistle. They are coming.' : 'The watch is back, and the posse is still in the nest.', 'egg', 6000);
        break;
      case 'fakeReport': {
        // "Count the fakes": the crate is checked at dawn, on reaching the nest, and when a fight starts
        const when = ev.stop === 'dawn' ? 'at dawn' : ev.stop === 'nest' ? 'on reaching the nest' : 'as the fight broke out';
        hud.toast(ev.n ? `Crate check ${when}: ${plural(ev.n, 'fake')} inside.` : `Crate check ${when}: no fakes inside.`, ev.n ? 'warn' : 'good', 7000);
        break;
      }
      case 'swapped': hud.toast(`Done. ${plural(ev.fakes, 'fake')} in the crate; ${ev.left ? `${plural(ev.left, 'swap')} left today` : 'no swaps left today'}.`, 'secret', 6000); break;
      case 'feint': { const now = performance.now(); if (now - (this._feintT || 0) > 5000) { this._feintT = now; hud.toast(`That one would have hurt. Flinch!${this.touch ? '' : ' (V)'}`, 'secret', 2200); } break; }

      // --- the showdown ---
      case 'crateRaid': hud.toast('A bird is going for the crate!', 'warn', 3500); break;
      case 'crateStolen': hud.crateBump(); hud.toast(`A bird made off with an egg from the crate. ${ev.n} left.`, 'egg', 5000); break;
      case 'showdownWon': hud.title('The nest is yours', 'Showdown', ev.why === 'time' ? 'More eggs in the crate when the dust settled.' : 'Held, and held fast.', 3000); break;
      case 'showdownLost': hud.title('Run off!', 'Showdown', ev.why === 'smashed' ? 'Not an egg left whole to fight over.' : `The gang took back ${plural(ev.lost, 'egg')} and kicked the crate for luck.`, 3400); break;

      // --- the Roost ---
      case 'bossWake': hud.title(ev.ambush ? 'Ambush!' : 'He is awake', 'Don Gallo', ev.ambush ? 'The posse gets the first blow in.' : ev.by ? `${name(ev.by)} ${ev.by === st.myId ? 'were' : 'was'} seen.` : 'So much for creeping.', 2600); break;
      case 'bossPhase': hud.title(ev.n === 2 ? 'Now he is angry' : 'Feathers and fury', `Round ${ev.n}`, 'He calls the gang and shakes off every hurt.', 2400); break;
      case 'bossSummon': hud.toast(`Don Gallo calls the gang: ${plural(ev.n, 'more bird')}.`, 'warn', 4000); break;
      case 'bossEnrage': hud.toast('Don Gallo has lost his temper. End this!', 'egg', 6000); break;
      case 'bossCrash': hud.toast('He hit the pillar! He is seeing stars: hit him now.', 'good', 4200); break;
      case 'bossDown': if (ev.again) hud.toast('Don Gallo is down again. Go!', 'good', 4500); else hud.title('Don Gallo is down', 'The Roost', 'Take the Golden Egg and run for the plane.', 3000); break;
      case 'bossUp': hud.toast('Don Gallo is back on his feet, and he wants his egg.', 'egg', 6000); break;
      case 'pursuit': if (ev.first) hud.toast('The Roost is on the wing after its egg. Keep them off whoever carries it.', 'egg', 6000); break;
      case 'loaded': hud.toast(`${name(ev.id)} strapped the Golden Egg into the plane. Fly west, and fly gently.`, 'good', 7000); break;
      case 'unloaded': hud.toast(`${name(ev.id)} took the Golden Egg back out of the plane.`, 'warn', 5000); break;
      case 'reperched': hud.toast('The Golden Egg is back on its perch.', 'egg', 6000); break;
      case 'secondWind': if (st.you.team !== TEAM.BIRD) hud.toast('Second wind: the whole posse is back on its feet.', 'good', 5000); break;

      // --- horses and the plane ---
      case 'thrown': hud.toast(`${name(ev.id)} ${mine ? 'were' : 'was'} thrown from the saddle.`, 'warn', 3500); break;
      case 'hauled':
        hud.toast(ev.id === st.myId ? `${name(ev.by)} hauled you out of the seat. It is not yours again for ${HAUL_LOCK} seconds.`
          : ev.by === st.myId && ev.plane ? `You hauled ${name(ev.id)} off the stick. It is not yours either: somebody else flies.`
            : `${name(ev.by)} hauled ${name(ev.id)} out of the seat.`, 'warn', 5000);
        break;
      case 'takeoff': hud.toast(ev.by ? `${name(ev.by)} ${ev.by === st.myId ? 'have' : 'has'} the plane off the ground.` : 'The plane is off the ground.', '', 4000); break;
      case 'touchdown': hud.toast(ev.hard ? 'A hard landing. Everything aboard felt that.' : 'Touchdown, soft as a feather bed.', ev.hard ? 'egg' : 'good', 4500); break;
      case 'planeCrash': hud.toast(`The plane is down${ev.by ? ` — ${name(ev.by)} at the stick` : ''}. Give it a little while and it can be set back on its wheels.`, 'egg', 8000); break;
      case 'planeFixed': hud.toast('The plane is back on its wheels.', 'good', 5000); break;
      default:
        break;
    }
    this.camp.onEvent(ev);
    this.hud.onEvent(ev);
  }
  _phase(ev) {
    const { state: st, world } = this.ctx, hud = this.hud, g = st.g;
    const nest = g.nest ? world.nests.find((n) => n.id === g.nest) : null;
    const bird = st.you.team === TEAM.BIRD, ranger = st.you.team === TEAM.RANGER;
    hud.unmark('dest');
    this.camp.setActive(ev.phase === PHASE.CAMPFIRE);
    this.results.hide();
    switch (ev.phase) {
      case PHASE.INTRO: hud.title('Dusty Fork', 'Chroma Gulch', 'The posse gathers.'); break;
      case PHASE.TRAIL: hud.title(ev.day >= 3 ? 'The Last Ride' : `Day ${ev.day}`, 'The Trail', ev.day >= 3 ? 'The Roost. Don Gallo. The Golden Egg.' : bird ? 'The posse is picking a nest. Be there first.' : ranger ? 'The posse picks the nest. You ride along.' : 'Pick a nest. Mind the eggs.'); break;
      case PHASE.RAID: hud.title(nest ? nest.name : 'The Raid', 'The Raid', bird ? 'They are painted and creeping in. Catch them at it.' : ranger ? 'Paint up. Stay unseen. Carry for the posse.' : 'Paint up. Stay unseen. Steal the eggs.'); break;
      case PHASE.SHOWDOWN: hud.title('Showdown!', bird ? 'Caught' : 'Spotted', bird ? 'Get the eggs back under the sitter.' : 'Hold the eggs and the nest is yours.', 2600); break;
      case PHASE.CAMPFIRE: hud.title(`Night ${ev.day}`, 'Campfire', bird ? 'You watch from the dark.' : 'Count the crate.'); break;
      case PHASE.BOSS: hud.title('Don Gallo', 'The Roost', bird ? 'The old rooster keeps the Golden Egg. See that he does.' : 'He will not give up the Golden Egg.'); break;
      case PHASE.GETAWAY: hud.title(bird ? 'Stop them!' : 'Fly!', 'The Getaway', bird ? 'The Golden Egg must not leave the valley.' : 'West, through Sundown Pass. Gently.'); break;
      case PHASE.ENDING: this.closeOverlay(true); this.map.close(); this.results.show(st.result || g.s.result); break;
      default: break;
    }
    if (st.you.team === TEAM.RANGER && ev.phase === PHASE.TRAIL) this.tip('ranger', 'You ride alone now. You can still scout, fight and carry eggs to the posse, but the crate is theirs to touch.', 9, ev.phase);
    if (st.you.team === TEAM.BIRD && ev.phase === PHASE.TRAIL) this.tip('outed', 'Found out. From here on you play for the gang: you will be waiting inside the next nest when the posse arrives. A horse will still carry you, if you want to watch them come.', 11, ev.phase);
  }
}
