// The client-side director: turns the session's phase into camera, light and music, turns
// keys into intents, and turns game events into sound, particles and screen shake.
import { PHASE, BTN, MOUNT, TEAM, EGG } from '../../shared/constants.js';
import { SURF_NAMES } from '../../shared/surfaces.js';
import { PF } from '../../shared/protocol.js';
import { BS } from '../../shared/birds.js';
import { ROLE_DEFS } from '../../shared/roles.js';
import { GANGS } from '../../shared/nests.js';
import { angleDiff, clamp } from '../../shared/math.js';

const ZERO = { x: 0, z: 0 };
const FIGHT = new Set([PHASE.SHOWDOWN, PHASE.BOSS]);
const GANG_VOICE = { magpie: 'magpie', vulture: 'vulture', heron: 'heron', rooster: 'rooster' };

export class Director {
  constructor(ctx, ui) {
    this.ctx = ctx; this.ui = ui;
    this.aim = { x: 0, z: 0 };
    this.photo = false;
    this.photoTarget = null;
    this.releasedLock = false;
    this.focus = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, vehicleYaw: null, kind: 'foot', leadX: 0, leadZ: 0 };
    this._snap = true; this._time = ''; this._camp = ''; this._slow = 0; this._music = '';
    this._stride = new Map(); this._wasPlaying = false; this._alarm = false;
  }
  reset() {
    this.ctx.state.reset();
    this.ctx.entities.clear();
    this.ctx.fx.clear();
    this.setPhoto(false);
    this._snap = true; this._stride.clear();
    for (const id of ['bug.eng', 'bug.roll', 'bug.skid', 'paint', 'hold', 'alarm', 'plane.eng', 'plane.wind', 'horse']) this.ctx.audio.stopLoop(id, 0.2);
  }

  // --- input -------------------------------------------------------------------
  /** One tick of input for the simulation. A fresh object every call: the predictor keeps it. */
  input() {
    const { input, camera, state, entities } = this.ctx;
    const inp = { s: 0, mx: 0, mz: 0, yaw: null, b: 0, ax: this.aim.x, az: this.aim.z };
    const blocked = this.ui.blocking;
    const ax = blocked ? ZERO : input.axes();
    let b = blocked ? 0 : input.buttons();
    if (!blocked && input.down('swap')) b |= BTN.SWAP;
    if (this.photo) { b |= BTN.CAMERA; b &= ~(BTN.ATTACK | BTN.PAINT); }
    inp.b = b;
    if (state.driving || state.mounted === MOUNT.HORSE || state.mounted === MOUNT.PLANE) { inp.mx = ax.x; inp.mz = ax.z; }
    else if (!state.mounted) {
      const cy = camera.moveYaw, s = Math.sin(cy), c = Math.cos(cy);
      let mx = s * ax.z - c * ax.x, mz = c * ax.z + s * ax.x;
      const l = Math.hypot(mx, mz);
      if (l > 1) { mx /= l; mz /= l; }
      inp.mx = mx; inp.mz = mz;
    }
    if (state.aimMode) { const L = entities.local; inp.yaw = Math.atan2(this.aim.x - L.x, this.aim.z - L.z); }
    return inp;
  }
  action(a) {
    const { state, net } = this.ctx, ui = this.ui;
    if (ui.screen !== 'game') return;
    switch (a) {
      case 'map': ui.toggleMap(); break;
      case 'chat': ui.hud.openChat(); break;
      case 'emote': ui.toggleEmotes(); break;
      case 'camera': this.setPhoto(!this.photo); break;
      case 'toss': net.act('toss'); break;
      case 'pebble': net.act('pebble', { x: this.aim.x, z: this.aim.z }); break;
      case 'whistle': if (state.me && state.me.ck) net.act('whistle'); break;
      case 'flinch': if (state.me && state.me.ck) net.act('flinch'); break;
      case 'primary': if (this.photo) this.shutter(); break;
      default: break;
    }
  }
  setPhoto(on) {
    const { state, camera } = this.ctx;
    on = on && state.g.ph === PHASE.TRAIL && !state.driving && state.you.team !== TEAM.BIRD;
    if (on === this.photo) return;
    this.photo = on;
    camera.fovMul = on ? 0.52 : 1;
    this.ui.hud.viewfinder(on, '');
    this.ctx.audio.play(on ? 'ui.click' : 'ui.back');
  }
  shutter() {
    const { net, camera, audio } = this.ctx;
    audio.play('ui.photo');
    this.ui.hud.flash();
    if (this.photoTarget) net.act('photo', { id: this.photoTarget.id, yaw: camera.yaw });
    else this.ui.hud.toast('Nothing worth a plate in that frame. Landmarks are marked with a camera on the map.', 'warn');
  }
  _photoTarget() {
    const { world, camera, entities, state } = this.ctx, L = entities.local;
    let best = null, bd = 76;
    for (const lm of world.landmarks) {
      if (state.photos && state.photos.has(lm.id)) continue;
      const d = Math.hypot(lm.x - L.x, lm.z - L.z);
      if (d < 4 || d >= bd) continue;
      if (Math.abs(angleDiff(camera.yaw, Math.atan2(lm.x - L.x, lm.z - L.z))) > 0.42) continue;
      best = lm; bd = d;
    }
    this.photoTarget = best;
    this.ui.hud.viewfinder(true, best ? `${best.name} — click to photograph` : 'Find a landmark and frame it');
  }

  // --- per frame ---------------------------------------------------------------
  frame(dt, playing) {
    const { state, camera, entities, input, sky, scenery, world, audio } = this.ctx, ui = this.ui;
    const g = state.g, ph = playing ? g.ph : 'menu', rules = state.rules || {};
    const L = entities.local;
    if (playing !== this._wasPlaying) { this._snap = true; this._time = ''; this._wasPlaying = playing; if (playing && L.ok) camera.yaw = L.yaw; }
    let mode = 'cine', center = world.townCamp, lock = false, time = 'sunset';
    switch (ph) {
      case PHASE.INTRO: mode = 'camp'; time = 'morning'; break;
      case PHASE.TRAIL: mode = L.mount ? 'chase' : 'orbit'; lock = true; time = g.t < 140 ? 'morning' : g.t < 300 ? 'noon' : g.t < (rules.trailWarn || 420) ? 'afternoon' : 'dusk'; break;
      case PHASE.RAID: mode = 'orbit'; lock = true; time = g.nest === 'roost' ? 'sunset' : rules.timeOfDay || 'dusk'; break;
      case PHASE.SHOWDOWN: mode = 'top'; time = rules.timeOfDay || 'dusk'; break;
      case PHASE.CAMPFIRE: mode = 'camp'; time = 'campfire'; if (g.s && g.s.camp) center = { x: g.s.camp[0], z: g.s.camp[1] }; break;
      case PHASE.BOSS: mode = 'top'; time = 'sunset'; break;
      case PHASE.GETAWAY: mode = L.mount ? 'chase' : 'orbit'; lock = true; time = 'sunset'; break;
      case PHASE.ENDING: mode = 'cine'; center = L.ok ? { x: L.x, z: L.z } : world.townCamp; time = state.result && state.result.winner === 'posse' ? 'sunset' : 'night'; break;
      default: break;
    }
    if (this.debugTime) time = this.debugTime; // tooling: pin the time of day
    state.aimMode = FIGHT.has(ph);
    entities.showCones = state.you.role === 'eyes' && state.you.team !== TEAM.BIRD;
    if (this.photo && (ph !== PHASE.TRAIL || state.driving)) this.setPhoto(false);
    if (time !== this._time) { sky.setTime(time, this._time === '' ? 0 : ph === PHASE.TRAIL ? 45 : 7); this._time = time; }
    const campKey = mode === 'camp' || ph === 'menu' ? `${Math.round(center.x)},${Math.round(center.z)}` : '';
    if (campKey !== this._camp) { this._camp = campKey; if (campKey) scenery.lightCamp(center.x, center.z); else scenery.lightCamp(null, null); }

    camera.setMode(mode, { center });
    if (mode === 'camp' || mode === 'cine') camera.center = center;
    if (this._snap) { camera.snap = true; this._snap = false; }
    const blocked = ui.blocking;
    input.enabled = !blocked;
    input.wantLock = playing && lock && !ui.freeMouse;
    if (!input.wantLock && input.locked) { this.releasedLock = true; input.releaseLock(); }
    const look = input.consumeLook();
    if (blocked || (lock && !input.locked)) { look.x = 0; look.y = 0; look.wheel = 0; }
    const f = this.focus, veh = L.vehicle;
    if (L.ok && playing) {
      f.x = L.x; f.y = L.y; f.z = L.z; f.yaw = L.yaw;
      f.kind = L.mount === MOUNT.BUGGY ? 'buggy' : L.mount === MOUNT.HORSE ? 'horse' : L.mount === MOUNT.PLANE ? 'plane' : 'foot';
      f.speed = veh ? veh.speed : L.speed; f.vehicleYaw = veh ? veh.yaw : null;
      f.leadX = mode === 'top' ? clamp((this.aim.x - L.x) * 0.16, -4, 4) : 0; f.leadZ = mode === 'top' ? clamp((this.aim.z - L.z) * 0.16, -4, 4) : 0;
    } else { f.x = center.x; f.z = center.z; f.y = world.heightAt(center.x, center.z); f.speed = 0; f.vehicleYaw = null; f.kind = 'foot'; f.leadX = f.leadZ = 0; }
    camera.update(dt, f, look);
    if (this.debugCam) { const c = this.debugCam; camera.cam.position.set(c.x, c.y, c.z); camera.cam.lookAt(c.tx, c.ty, c.tz); camera.target.set(c.tx, c.ty, c.tz); if (c.fov) this.ctx.engine.setFov(c.fov); } // tooling: free camera
    if (mode === 'top') camera.groundPoint(input.mouse.x, input.mouse.y, L.y, this.aim);
    else if (playing) camera.aimPoint(this.aim, 60);

    this._sound(dt, playing, ph);
    this._slow -= dt;
    if (this._slow <= 0) {
      this._slow = 0.25;
      if (this.photo) this._photoTarget();
      this._ambience(playing, ph);
    }
    if (playing) this._trails(dt);
  }

  /** Dust behind wheels and hooves, footsteps under everyone nearby. */
  _trails(dt) {
    const { entities, fx, world, audio, state } = this.ctx;
    const L = entities.local;
    for (const v of entities.vehicles.values()) {
      if (v.kind !== MOUNT.BUGGY) continue;
      const sp = Math.abs(v.speed);
      if (sp > 2.2 && !(v.flags & 4) && Math.hypot(v.pos.x - L.x, v.pos.z - L.z) < 140) {
        v.dustT = (v.dustT || 0) + dt * Math.min(26, sp * 2.2);
        while (v.dustT >= 1) {
          v.dustT -= 1;
          const side = Math.random() < 0.5 ? -0.85 : 0.85, s = Math.sin(v.yaw), c = Math.cos(v.yaw);
          const x = v.pos.x - s * 1.15 - c * side, z = v.pos.z - c * 1.15 + s * side;
          if (world.waterDepthAt(x, z) > 0.15) fx.burst('splash', x, 0.05, z, { n: 2 });
          else fx.dust(x, world.heightAt(x, z) + 0.1, z, 0.6 + sp * 0.07);
        }
      }
    }
    for (const [id, v] of entities.players) {
      if (!v.model.root.visible || v.mountKind) continue;
      const dx = v.pos.x - L.x, dz = v.pos.z - L.z;
      if (dx * dx + dz * dz > 34 * 34) continue;
      let s = this._stride.get(id);
      if (!s) this._stride.set(id, (s = { x: v.pos.x, z: v.pos.z, d: 0 }));
      const step = Math.hypot(v.pos.x - s.x, v.pos.z - s.z);
      s.x = v.pos.x; s.z = v.pos.z;
      if (step > 3 || !(v.flags & PF.GROUND)) { s.d = 0; continue; }
      s.d += step;
      const stride = v.flags & PF.SNEAK ? 1.15 : v.flags & PF.SPRINT ? 2.1 : 1.55;
      if (s.d >= stride) {
        s.d = 0;
        const surf = v.flags & PF.SWIM ? 'water' : SURF_NAMES[world.surfaceAt(v.pos.x, v.pos.z)] || 'sand';
        audio.play(`step.${surf}`, { x: v.pos.x, y: v.pos.y, z: v.pos.z, gain: v.flags & PF.SNEAK ? 0.3 : v.flags & PF.SPRINT ? 1 : 0.65 });
        if (v.flags & PF.SPRINT && surf !== 'water' && surf !== 'plank') fx.dust(v.pos.x, v.pos.y + 0.05, v.pos.z, 0.35);
      }
    }
    void state;
  }

  _sound(dt, playing, ph) {
    const { audio, camera, entities, state } = this.ctx;
    const cp = camera.cam.position;
    audio.setListener(cp.x, cp.y, cp.z, camera.yaw);
    // music follows the phase; a raid's music tightens as birds grow suspicious
    let music = 'menu', danger = 0;
    if (this.ui.screen === 'lobby') music = 'lobby';
    else if (playing) {
      const s = state.g.s || {};
      music = ph === PHASE.INTRO ? 'intro' : ph === PHASE.TRAIL ? 'trail' : ph === PHASE.RAID ? (s.alarm ? 'alarm' : 'raid') : ph === PHASE.SHOWDOWN ? 'showdown'
        : ph === PHASE.CAMPFIRE ? (state.g.sub === 'vote' || state.g.sub === 'verdict' ? 'vote' : 'campfire') : ph === PHASE.BOSS ? 'boss' : ph === PHASE.GETAWAY ? 'getaway'
        : ph === PHASE.ENDING ? (state.result && ((state.result.winner === 'posse') === (state.you.team !== TEAM.BIRD && !state.you.cuckoo)) ? 'victory' : 'defeat') : 'silence';
      if (ph === PHASE.RAID) for (const b of state.birds.values()) if (b.last && b.last.alert > danger) danger = b.last.alert;
    }
    if (music !== this._music) { audio.setMusic(music, {}); this._music = music; }
    audio.setMusicParam({ danger, intensity: ph === PHASE.TRAIL ? clamp(Math.abs(entities.local.speed || 0) / 12, 0, 1) : danger });
    const alarm = playing && ph === PHASE.RAID && !!(state.g.s && state.g.s.alarm);
    if (alarm !== this._alarm) { this._alarm = alarm; if (alarm) audio.loop('alarm', 'alarm.bell', {}); else audio.stopLoop('alarm', 0.6); }
    // the buggy: engine, tyres and the crate rattling in the back
    const bug = entities.vehicles.get(1);
    if (playing && bug && bug.kind === MOUNT.BUGGY && bug.seats && bug.seats[0]) {
      const sp = Math.abs(bug.speed), pos = bug.pos;
      audio.loop('bug.eng', 'buggy.engine', { rpm: clamp(0.18 + sp / 15, 0, 1), load: clamp((bug.load || 0) / 3, 0, 1), speed: sp, x: pos.x, y: pos.y, z: pos.z });
      audio.loop('bug.roll', 'buggy.roll', { speed: sp, surface: SURF_NAMES[this.ctx.world.surfaceAt(pos.x, pos.z)] || 'sand', rattle: clamp((bug.load || 0) / 3, 0, 1), x: pos.x, y: pos.y, z: pos.z });
    } else if (this._bugOn) { audio.stopLoop('bug.eng', 0.5); audio.stopLoop('bug.roll', 0.4); }
    this._bugOn = !!(playing && bug && bug.seats && bug.seats[0]);
    const me = state.me;
    const painting = playing && me && me.pr === null && entities.players.get(state.myId) && (entities.players.get(state.myId).flags & PF.PAINTING);
    if (painting && !this._painting) audio.loop('paint', 'paint.brush', { progress: 0 }); else if (!painting && this._painting) audio.stopLoop('paint', 0.1);
    this._painting = !!painting;
    void dt;
  }
  _ambience(playing, ph) {
    const { audio, world, camera, sky } = this.ctx;
    const cp = camera.cam.position;
    const surf = SURF_NAMES[world.surfaceAt(cp.x, cp.z)] || 'sand';
    const lake = Math.hypot(cp.x - world.lake.x, cp.z - world.lake.z);
    audio.setAmbience({
      biome: surf === 'forest' ? 'forest' : surf === 'grass' ? 'grass' : surf === 'rock' || surf === 'salt' ? 'rock' : surf === 'mud' || surf === 'water' ? 'marsh' : 'desert',
      night: sky.night || 0, wind: clamp((cp.y - 8) / 60, 0.15, 1), water: clamp(1 - (lake - 150) / 90, 0, 1),
      fire: ph === PHASE.CAMPFIRE || ph === PHASE.INTRO || ph === 'menu' ? 1 : 0, altitude: clamp(cp.y / 120, 0, 1), indoors: 0,
    });
    void playing;
  }

  // --- events ------------------------------------------------------------------
  event(ev) {
    const { fx, audio, camera, entities, state, world } = this.ctx, hud = this.ui.hud;
    this.ui.onEvent(ev);
    const at = (id) => { const v = entities.players.get(id); return v ? v.pos : null; };
    const play = (name, pos, opts) => audio.play(name, pos ? { x: pos.x, y: pos.y, z: pos.z, ...opts } : opts);
    const mine = ev.id === state.myId;
    const onBuggy = state.mounted === MOUNT.BUGGY;
    switch (ev.e) {
      case 'phase': {
        this._snap = true;
        const p = ev.phase;
        play(p === PHASE.SHOWDOWN ? 'showdown.start' : p === PHASE.TRAIL ? 'sting.day' : p === PHASE.CAMPFIRE ? 'camp.sit' : p === PHASE.BOSS ? 'boss.crow' : 'ui.phase');
        if (p === PHASE.SHOWDOWN) { camera.shake(0.5); play('sting.spotted'); }
        break;
      }
      case 'sub': play('ui.objective'); break;
      case 'role': if (ev.cuckoo) play('ui.reveal'); break;
      case 'destVote': play('ui.vote'); break;
      case 'eggCrack':
        fx.burst('shell', ev.x, ev.y, ev.z, { n: 7 });
        play(ev.gold ? 'egg.golden_crack' : 'egg.crack', ev);
        if (ev.st === EGG.CRATE && onBuggy) camera.shake(0.3);
        break;
      case 'eggSmash':
        fx.burst('shell', ev.x, ev.y, ev.z, { n: 14 }); fx.burst('yolk', ev.x, ev.y, ev.z);
        fx.splat(ev.x, ev.z, ev.gold ? 0xf2c230 : 0xf0b93a, ev.gold ? 0.9 : 0.55);
        play('egg.smash', ev);
        if (ev.gold) { camera.shake(0.9); play('sting.cuckoo_wins'); }
        break;
      case 'crateHit': play('crate.rattle', entities.vehicles.get(1)?.pos); if (onBuggy) camera.shake(clamp(0.25 + (ev.mag || 0) * 0.05, 0.25, 0.75)); break;
      case 'strawSaved': play('crate.straw', entities.vehicles.get(1)?.pos); break;
      case 'spill': play('crate.rattle', entities.vehicles.get(1)?.pos); break;
      case 'overturn': play('buggy.overturn', entities.vehicles.get(1)?.pos); camera.shake(onBuggy ? 0.8 : 0.3); break;
      case 'flipped': play('buggy.flip', entities.vehicles.get(1)?.pos); break;
      case 'rescued': play('buggy.splash', ev); break;
      case 'crateInfo': play('crate.count'); break;
      case 'inspect': play('crate.open', at(ev.id)); break;
      case 'pickup': play(ev.gold ? 'egg.golden' : 'egg.pickup', at(ev.id)); break;
      case 'deposit': play('egg.deposit', at(ev.id)); break;
      case 'setdown': play('egg.setdown', at(ev.id)); break;
      case 'handoff': play('egg.handoff', at(ev.to)); break;
      case 'toss': play('egg.toss', at(ev.id)); break;
      case 'catch': play('egg.catch', at(ev.id)); break;
      case 'fumble': play('egg.toss', at(ev.id), { pitch: 0.8 }); break;
      case 'mount': play('mount', at(ev.id)); if (ev.seat === 0 && ev.v === 1) play('buggy.start', at(ev.id)); break;
      case 'dismount': play('dismount', at(ev.id)); break;
      case 'painted': {
        const p = at(ev.id);
        if (p) { fx.burst('paint', p.x, p.y + 0.7, p.z, { color: ev.c }); play(ev.by ? 'paint.touchup' : 'paint.done', p); }
        break;
      }
      case 'paintOff': play('paint.off'); break;
      case 'hurt': fx.burst('hit', ev.x, world.heightAt(ev.x, ev.z) + 1, ev.z); play('hurt', at(ev.id)); if (mine) camera.shake(0.35); break;
      case 'dazed': { const p = at(ev.id); if (p) fx.burst('star', p.x, p.y + 1.6, p.z); play('daze', p); break; }
      case 'healed': { const p = at(ev.id); if (p) fx.burst('heal', p.x, p.y + 0.8, p.z); play('heal', p); break; }
      case 'superReady': play('ui.super_ready'); break;
      case 'photo': if (ev.gain) play('sting.photo_bonus'); break;
      case 'smoothRide': play('sting.smooth_ride'); break;
      case 'dusk': play('sting.dusk'); break;
      case 'nightfall': play('sting.nightfall'); break;
      case 'chat': play('ui.chat'); break;
      case 'emote': { const r = state.roster.get(ev.id); play(`emote.${ev.k}`, at(ev.id), { role: r ? r.role : 'tongue' }); break; }
      case 'ping': play('ui.tick'); break;
      default: break;
    }
    if (this.combatEvent) this.combatEvent(ev, play, at);
    void hud; void BS; void ROLE_DEFS; void GANGS; void GANG_VOICE;
  }
}
