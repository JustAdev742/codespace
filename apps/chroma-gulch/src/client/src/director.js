// The client-side director: turns the session's phase into camera, light and music, turns
// keys into intents, and hands game events to the presentation layer.
import { PHASE, BTN, MOUNT, TEAM, EGG, DT } from '../../shared/constants.js';
import { SURF_NAMES } from '../../shared/surfaces.js';
import { PF, BF } from '../../shared/protocol.js';
import { WORLD_HALF } from '../../shared/world.js';
import { angleDiff, clamp } from '../../shared/math.js';
import { presentEvent } from './present.js';
import { HoldLatch } from './latch.js';

const ZERO = { x: 0, z: 0 };
const LOOPS = ['bug.eng', 'bug.roll', 'bug.skid', 'paint', 'alarm', 'plane.eng', 'plane.wind', 'horse', 'hold', 'holdch'];

/** Does the server turn the character to face the aim point in this part of the game? */
export function aimsAtCursor(g) {
  return g.ph === PHASE.SHOWDOWN || g.ph === PHASE.GETAWAY || (g.ph === PHASE.BOSS && g.sub !== 'sneak');
}
/** Is this the stealth half of a nest: paint, sightlines, tiptoeing? */
export function isSneaking(g) {
  return (g.ph === PHASE.RAID && g.sub === 'sneak') || (g.ph === PHASE.BOSS && g.sub === 'sneak');
}

export class Director {
  constructor(ctx, ui) {
    this.ctx = ctx; this.ui = ui;
    this.aim = { x: 0, z: 0 };
    this.photo = false;
    this.photoTarget = null;
    this.releasedLock = false;
    this.focus = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, vehicleYaw: null, kind: 'foot', leadX: 0, leadZ: 0 };
    this._snap = true; this._time = ''; this._camp = ''; this._slow = 0; this._music = '';
    this._stride = new Map(); this._wasPlaying = false; this._alarm = false; this._ts = 1; this._hold = '';
    this.latch = new HoldLatch();
  }
  /** Out of the room altogether: forget everything. */
  reset() {
    const { state, entities } = this.ctx;
    state.reset();
    entities.clear();
    this._strike();
  }
  /** Back in the lobby after a ride: clear the stage, keep the saddle. */
  endSession() {
    if (this.ctx.state.endSession()) this._strike(); // the views go as the entities find their riders, birds and eggs gone
  }
  _strike() {
    const { fx, audio, projectiles, telegraphs } = this.ctx;
    fx.clear();
    projectiles.clear();
    telegraphs.hideAll();
    this.setPhoto(false);
    this._snap = true; this._stride.clear(); this._ts = 1; this._hold = '';
    this.latch.reset();
    audio.setSlowMo(1);
    for (const id of LOOPS) audio.stopLoop(id, 0.2);
    this._skid = false; this._holdCh = false; this._holdSide = ''; this._bug = null; this._prKey = ''; this._clockSec = -1;
  }

  // --- input -------------------------------------------------------------------
  /** One tick of input for the simulation. A fresh object every call: the predictor keeps it. */
  input() {
    const { input, camera, state, entities } = this.ctx;
    const inp = { s: 0, mx: 0, mz: 0, yaw: null, b: 0, ax: this.aim.x, az: this.aim.z };
    const blocked = this.ui.blocking;
    const ax = blocked ? ZERO : input.axes();
    let b = input.buttons(); // always polled, so a key struck behind a menu is spent there and not on the game
    if (blocked) b = 0;
    // tap instead of hold: one tap keeps the button down until the coat is on or the lid is up
    if (blocked || !this.ctx.settings.holdToggle) this.latch.reset();
    else b = this.latch.apply(b, state.me && state.me.pr ? state.me.pr[2] || 0 : 0, !!this._painting, DT);
    if (this.photo) { b |= BTN.CAMERA; b &= ~(BTN.ATTACK | BTN.PAINT); }
    inp.b = b;
    const steer = state.steering;
    if (steer === MOUNT.BUGGY || steer === MOUNT.PLANE) { inp.mx = ax.x; inp.mz = ax.z; } // wheel and stick: raw axes
    else if (!state.mounted || steer === MOUNT.HORSE) {
      // on foot and on horseback "forward" is wherever the camera is looking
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
    const g = state.g, ck = state.me && state.me.ck;
    switch (a) {
      case 'map': ui.toggleMap(); break;
      case 'chat': ui.hud.openChat(); break;
      case 'emote': ui.toggleEmotes(); break;
      case 'help': ui.openHelp(); break;
      case 'camera': this.setPhoto(!this.photo); break;
      case 'toss': net.act('toss'); break;
      case 'pebble': if (isSneaking(g)) net.act('pebble', { x: this.aim.x, z: this.aim.z }); break;
      case 'leave': if (g.ph === PHASE.RAID && g.sub === 'sneak') net.act('leave'); break;
      case 'haul': net.act('haul'); break;
      case 'ability': if (state.steering === MOUNT.BUGGY) net.act('horn'); break; // at the wheel, Q is the horn
      case 'whistle': if (ck && isSneaking(g)) net.act('whistle'); break;
      case 'flinch': if (ck) net.act('flinch'); break;
      case 'faint': if (ck) net.act('faint'); break;
      case 'primary': if (this.photo) this.shutter(); break;
      default: break;
    }
  }
  setPhoto(on) {
    const { state, camera } = this.ctx;
    on = on && state.g.ph === PHASE.TRAIL && !state.steering && state.you.team !== TEAM.BIRD;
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
    this.ui.hud.viewfinder(true, best ? `${best.name} — ${this.ctx.input.touch.on ? 'press Snap' : 'click'} to photograph` : 'Find a landmark and frame it');
  }

  // --- per frame ---------------------------------------------------------------
  frame(dt, playing) {
    const { state, camera, entities, input, sky, scenery, world, audio, telegraphs, projectiles } = this.ctx, ui = this.ui;
    const g = state.g, ph = playing ? g.ph : 'menu', rules = state.rules || {};
    const L = entities.local;
    if (playing !== this._wasPlaying) { this._snap = true; this._time = ''; this._wasPlaying = playing; if (playing && L.ok) camera.yaw = L.yaw; }
    let mode = 'cine', center = world.townCamp, lock = false, time = 'sunset', top = 1;
    switch (ph) {
      case PHASE.INTRO: mode = 'camp'; time = 'morning'; break;
      case PHASE.TRAIL: mode = L.mount ? 'chase' : 'orbit'; lock = true; time = g.t < 140 ? 'morning' : g.t < 300 ? 'noon' : g.t < (rules.trailWarn || 420) ? 'afternoon' : 'dusk'; break;
      case PHASE.RAID: mode = 'orbit'; lock = true; time = rules.timeOfDay || 'dusk'; break;
      case PHASE.SHOWDOWN: mode = 'top'; time = rules.timeOfDay || 'dusk'; break;
      case PHASE.CAMPFIRE: mode = 'camp'; time = 'campfire'; if (g.s && g.s.camp) center = { x: g.s.camp[0], z: g.s.camp[1] }; break;
      case PHASE.BOSS: if (g.sub === 'sneak') { mode = 'orbit'; lock = true; } else { mode = 'top'; top = 1.3; } time = rules.timeOfDay || 'dusk'; break;
      case PHASE.GETAWAY: mode = L.mount ? 'chase' : 'orbit'; lock = true; time = rules.timeOfDay === 'night' ? 'night' : 'sunset'; break;
      case PHASE.ENDING: mode = 'cine'; center = L.ok ? { x: L.x, z: L.z } : world.townCamp; time = state.result && state.result.winner === 'posse' ? 'sunset' : 'night'; break;
      default: break;
    }
    if (this.debugTime) time = this.debugTime; // tooling: pin the time of day
    state.aimMode = playing && aimsAtCursor(g);
    entities.showCones = state.you.role === 'eyes' && state.you.team !== TEAM.BIRD;
    if (this.photo && (ph !== PHASE.TRAIL || state.steering)) this.setPhoto(false);
    if (time !== this._time) { sky.setTime(time, this._time === '' ? 0 : ph === PHASE.TRAIL ? 45 : 7); this._time = time; }
    const campKey = mode === 'camp' || ph === 'menu' ? `${Math.round(center.x)},${Math.round(center.z)}` : '';
    if (campKey !== this._camp) { this._camp = campKey; if (campKey) scenery.lightCamp(center.x, center.z); else scenery.lightCamp(null, null); }

    if (mode !== camera.mode) this._snap = true; // a change of rig is a cut, never a swoop
    camera.setMode(mode, { center });
    camera.topScale = top;
    entities.topFight = mode === 'top';
    sky.setFight(mode === 'top');
    projectiles.scale = entities.fightK;
    // at the fire the tally sheet takes the left of the screen: slide the picture out from under it
    camera.shiftX = mode === 'camp' && ph === PHASE.CAMPFIRE && this.ctx.engine.width > 900 ? 0.17 : 0;
    if (mode === 'camp' || mode === 'cine') camera.center = center;
    if (this._snap) { camera.snap = true; this._snap = false; }
    const blocked = ui.blocking;
    input.enabled = !blocked;
    input.tabWalks = ui.camp.wantsMouse;
    const touch = input.touch.on; // a thumb turns the camera without the mouse being captured
    this.lockable = playing && lock && !ui.freeMouse; // what a mouse would get (touch.js asks, when one takes over)
    input.wantLock = this.lockable && !touch;
    if (!input.wantLock && input.locked) { this.releasedLock = true; input.releaseLock(); }
    const look = input.consumeLook();
    if (blocked || (lock && !input.locked && !touch)) { look.x = 0; look.y = 0; look.wheel = 0; }
    const f = this.focus, veh = L.vehicle;
    if (L.ok && playing) {
      f.x = L.x; f.y = L.y; f.z = L.z; f.yaw = L.yaw;
      f.kind = L.mount === MOUNT.BUGGY ? 'buggy' : L.mount === MOUNT.HORSE ? 'horse' : L.mount === MOUNT.PLANE ? 'plane' : 'foot';
      f.speed = veh ? (veh.kind === MOUNT.PLANE ? veh.airspeed || 0 : veh.speed) : L.speed; f.vehicleYaw = veh ? veh.yaw : null;
      f.leadX = mode === 'top' ? clamp((this.aim.x - L.x) * 0.16, -4, 4) : 0; f.leadZ = mode === 'top' ? clamp((this.aim.z - L.z) * 0.16, -4, 4) : 0;
    } else { f.x = center.x; f.z = center.z; f.y = world.heightAt(center.x, center.z); f.speed = 0; f.vehicleYaw = null; f.kind = 'foot'; f.leadX = f.leadZ = 0; }
    // a horse, the buggy or the plane parked behind whoever is on foot must not fill the lens
    const bl = camera.blockers; bl.length = 0;
    if (mode === 'orbit') for (const v of entities.vehicles.values()) bl.push(v.pos.x, v.pos.y + (v.kind === MOUNT.PLANE ? 1.4 : 1), v.pos.z, v.kind === MOUNT.PLANE ? 3.2 : v.kind === MOUNT.BUGGY ? 1.9 : 1.25);
    camera.update(dt, f, look);
    if (this.debugCam) { const c = this.debugCam; camera.cam.position.set(c.x, c.y, c.z); camera.cam.lookAt(c.tx, c.ty, c.tz); camera.target.set(c.tx, c.ty, c.tz); if (c.fov) this.ctx.engine.setFov(c.fov); } // tooling: free camera
    if (mode === 'top') { if (!(touch && playing && this.ctx.touch && this.ctx.touch.aimTop(L, this.aim))) camera.groundPoint(input.mouse.x, input.mouse.y, L.y, this.aim); }
    else if (playing) camera.aimPoint(this.aim, 60);

    // the painted ground and things in flight
    const nest = g.nest ? world.nests.find((n) => n.id === g.nest) : null;
    if (playing) telegraphs.update(dt, g, entities, nest); else telegraphs.hideAll();
    projectiles.update(dt, playing ? g.ts || 1 : 1);
    // Quick Draw: the whole world slows, and sounds it
    const ts = playing ? g.ts || 1 : 1;
    if (ts !== this._ts) { this._ts = ts; audio.setSlowMo(ts); ui.hud.slowmo(ts < 0.99); }

    this._sound(dt, playing, ph);
    this._slow -= dt;
    if (this._slow <= 0) {
      this._slow = 0.25;
      if (this.photo) this._photoTarget();
      this._ambience(playing, ph);
      if (playing) this._markers(g, L);
    }
    if (playing) this._trails(dt);
  }

  /** Where to go, pinned to the world: the plane, the Golden Egg, the way out. */
  _markers(g, L) {
    const { state, entities, world } = this.ctx, hud = this.ui.hud;
    const s = g.s || {};
    const bird = state.you.team === TEAM.BIRD;
    if (g.ph === PHASE.GETAWAY && s.egg) {
      const [est, ex, ez, , holder, aboard] = s.egg;
      const plane = [...entities.vehicles.values()].find((v) => v.kind === MOUNT.PLANE);
      const flying = plane && plane.air;
      const mineEgg = holder === state.myId;
      if (est !== EGG.SMASHED && est !== EGG.DELIVERED && !mineEgg && !aboard) hud.mark('gold', { x: ex, y: world.heightAt(ex, ez) + 2.2, z: ez, label: holder ? `${state.name(holder)} has the Golden Egg` : 'The Golden Egg', cls: 'gold', dist: true });
      else hud.unmark('gold');
      if (plane && !flying && state.mounted !== MOUNT.PLANE && !bird) hud.mark('plane', { x: plane.pos.x, y: plane.pos.y + 3, z: plane.pos.z, label: plane.wrecked ? 'The plane (wrecked)' : 'The plane', cls: 'dest', dist: true });
      else hud.unmark('plane');
      if (aboard && state.mounted === MOUNT.PLANE) hud.mark('pass', { x: -(WORLD_HALF - 20), y: 60, z: 0, label: 'Sundown Pass', cls: 'gold', dist: true });
      else hud.unmark('pass');
    } else { hud.unmark('gold'); hud.unmark('plane'); hud.unmark('pass'); }
    // a raid: the way back to the buggy once you are loaded up or the watch is nearly back
    if (g.ph === PHASE.RAID && g.sub === 'sneak' && !bird) {
      const bug = entities.vehicles.get(1);
      const carrying = state.me && state.me.c && state.me.c.length > 0;
      const late = (s.limit || 0) - g.t < 45;
      if (bug && (carrying || late) && Math.hypot(bug.pos.x - L.x, bug.pos.z - L.z) > 14) hud.mark('buggy', { x: bug.pos.x, y: bug.pos.y + 2.4, z: bug.pos.z, label: 'The crate', cls: 'dest', dist: true });
      else hud.unmark('buggy');
    } else hud.unmark('buggy');
  }

  /** Dust behind wheels and hooves, footsteps under everyone nearby. */
  _trails(dt) {
    const { entities, fx, world, audio, state } = this.ctx;
    const L = entities.local;
    for (const v of entities.vehicles.values()) {
      if (v.kind === MOUNT.PLANE) continue;
      const sp = Math.abs(v.speed);
      const min = v.kind === MOUNT.BUGGY ? 2.2 : 5;
      if (sp > min && !(v.flags & 4) && Math.hypot(v.pos.x - L.x, v.pos.z - L.z) < 140) {
        v.dustT = (v.dustT || 0) + dt * Math.min(26, sp * (v.kind === MOUNT.BUGGY ? 2.2 : 1.1));
        while (v.dustT >= 1) {
          v.dustT -= 1;
          const side = v.kind === MOUNT.BUGGY ? (Math.random() < 0.5 ? -0.85 : 0.85) : (Math.random() - 0.5) * 0.5, s = Math.sin(v.yaw), c = Math.cos(v.yaw);
          const back = v.kind === MOUNT.BUGGY ? 1.15 : 0.8;
          const x = v.pos.x - s * back - c * side, z = v.pos.z - c * back + s * side;
          if (world.waterDepthAt(x, z) > 0.15) fx.burst('splash', x, 0.05, z, { n: 2 });
          else fx.dust(x, world.heightAt(x, z) + 0.1, z, 0.6 + sp * 0.07);
        }
      }
    }
    // wings: a bird that takes to the air is heard doing it
    for (const v of entities.birds.values()) {
      const fly = ((v.flags || 0) & BF.FLYING) !== 0;
      if (fly) { v.flapT = (v.flapT || 0) - dt; if (v.flapT <= 0) { v.flapT = v.wasFly ? 0.42 : 0.3; const dx = v.pos.x - L.x, dz = v.pos.z - L.z; if (dx * dx + dz * dz < 55 * 55) audio.play('bird.flap', { x: v.pos.x, y: v.pos.y + 1, z: v.pos.z, amount: v.kind === 'boss' || v.kind === 'megaGull' ? 1 : 0.6 }); } }
      v.wasFly = fly;
    }
    for (const [id, v] of entities.players) {
      if (!v.model.root.visible || v.mountKind) continue;
      const dx = v.pos.x - L.x, dz = v.pos.z - L.z;
      if (dx * dx + dz * dz > 34 * 34) continue;
      let s = this._stride.get(id);
      if (!s) this._stride.set(id, (s = { x: v.pos.x, y: v.pos.y, z: v.pos.z, d: 0, f: v.flags, air: 0 }));
      const step = Math.hypot(v.pos.x - s.x, v.pos.z - s.z);
      const f = v.flags, was = s.f, at = { x: v.pos.x, y: v.pos.y, z: v.pos.z };
      const role = state.roster.get(id)?.role || 'tongue';
      // what the body just did: left the ground, came back to it, shook off a daze, raised a guard
      if (step < 3) {
        const ground = (f & (PF.GROUND | PF.SWIM)) !== 0, wasGround = (was & (PF.GROUND | PF.SWIM)) !== 0;
        if (!ground) s.air += dt;
        if (wasGround && !ground && v.pos.y - s.y > 0.012 && !(f & PF.DAZED)) audio.play('jump', { ...at, role });
        if (!wasGround && ground) {
          if (s.air > 0.22) { const amount = clamp(s.air * 1.1, 0.3, 1); audio.play(f & PF.SWIM ? 'splash' : 'land', { ...at, amount }); if (!(f & PF.SWIM)) fx.dust(at.x, at.y + 0.05, at.z, 0.3 + amount * 0.5); }
          s.air = 0;
        }
        if ((was & PF.DAZED) && !(f & PF.DAZED)) audio.play('recover', { ...at, role });
        if (!(was & PF.SHIELD) && (f & PF.SHIELD)) audio.play('shield', at);
        if (!(was & PF.BRACE) && (f & PF.BRACE)) audio.play('ability.brace', { ...at, role });
      } else s.air = 0;
      s.x = v.pos.x; s.y = v.pos.y; s.z = v.pos.z; s.f = f;
      if (step > 3 || !(f & (PF.GROUND | PF.SWIM))) { s.d = 0; continue; }
      s.d += step;
      const swim = (f & PF.SWIM) !== 0;
      const stride = swim ? 1.5 : f & PF.SNEAK ? 1.15 : f & PF.SPRINT ? 2.1 : 1.55;
      if (s.d >= stride) {
        s.d = 0;
        const surf = SURF_NAMES[world.surfaceAt(v.pos.x, v.pos.z)] || 'sand';
        const amount = f & PF.SNEAK ? 0.3 : f & PF.SPRINT ? 1 : 0.6;
        if (swim) { audio.play('swim', { ...at, amount }); fx.burst('splash', at.x, 0.05, at.z, { n: 3 }); }
        else audio.play(`step.${surf}`, { ...at, amount, gain: amount });
        if (f & PF.SPRINT && !swim && surf !== 'water' && surf !== 'plank') fx.dust(v.pos.x, v.pos.y + 0.05, v.pos.z, 0.35);
      }
    }
  }

  _sound(dt, playing, ph) {
    const { audio, camera, entities, state, world, fx } = this.ctx;
    const cp = camera.cam.position, L = entities.local;
    // ears go where the chameleon's head is: in a fight the camera is 25 m up and would hear nothing
    if (playing && L.ok && ph !== PHASE.CAMPFIRE && ph !== PHASE.INTRO && ph !== PHASE.ENDING) audio.setListener(L.x, L.y + 1.6, L.z, camera.yaw);
    else audio.setListener(cp.x, cp.y, cp.z, camera.yaw);
    // music follows the phase; a raid's music tightens as birds grow suspicious
    const g = state.g, s = g.s || {};
    let music = 'menu', danger = 0, intensity = 0;
    if (this.ui.screen === 'lobby') music = 'lobby';
    else if (playing) {
      const myWin = state.result && ((state.result.winner === 'posse') === (state.you.team !== TEAM.BIRD && !state.you.cuckoo));
      music = ph === PHASE.INTRO ? 'intro' : ph === PHASE.TRAIL ? 'trail' : ph === PHASE.RAID ? (s.alarm ? 'alarm' : 'raid') : ph === PHASE.SHOWDOWN ? 'showdown'
        : ph === PHASE.CAMPFIRE ? (g.sub === 'vote' || g.sub === 'verdict' ? 'vote' : 'campfire') : ph === PHASE.BOSS ? (g.sub === 'sneak' ? 'raid' : 'boss') : ph === PHASE.GETAWAY ? 'getaway'
        : ph === PHASE.ENDING ? (g.t < 2.4 ? 'silence' : myWin ? 'victory' : 'defeat') : 'silence'; // the sting has the first beats to itself
      if (isSneaking(g)) for (const b of state.birds.values()) if (b.last && b.last.alert > danger) danger = b.last.alert;
      if (ph === PHASE.TRAIL) intensity = clamp(Math.abs(L.vehicle ? L.vehicle.speed : L.speed || 0) / 13, 0, 1);
      else if (ph === PHASE.SHOWDOWN) intensity = clamp(0.35 + Math.max(s.hp || 0, s.hb || 0) * 0.5 + (s.rush ? 0.2 : 0), 0, 1);
      else if (ph === PHASE.BOSS && s.boss) intensity = clamp(0.3 + (s.boss[5] - 1) * 0.3 + (s.boss[7] ? 0.2 : 0), 0, 1);
      else intensity = danger;
    }
    if (this._endSting && ph === PHASE.ENDING && state.result) {
      this._endSting = false;
      audio.play(state.result.winner === 'posse' === (state.you.team !== TEAM.BIRD && !state.you.cuckoo) ? 'sting.victory' : 'sting.defeat');
    }
    if (music !== this._music) { audio.setMusic(music, {}); this._music = music; }
    audio.setMusicParam({ danger, intensity });
    const alarm = playing && ph === PHASE.RAID && !!s.alarm;
    if (alarm !== this._alarm) { this._alarm = alarm; if (alarm) audio.loop('alarm', 'alarm.bell', {}); else audio.stopLoop('alarm', 0.6); }
    // somebody is holding enough eggs: the clock is audible
    const hold = playing && ph === PHASE.SHOWDOWN && g.sub === 'fight' ? ((s.hp || 0) > 0.02 && (s.hp || 0) >= (s.hb || 0) ? 'posse' : (s.hb || 0) > 0.02 ? 'birds' : '') : '';
    if (hold) audio.loop('hold', 'showdown.hold', { side: hold, progress: hold === 'posse' ? s.hp : s.hb });
    else if (this._hold) audio.stopLoop('hold', 0.4);
    this._hold = hold;

    // the buggy: engine, tyres and the crate rattling in the back
    const bug = entities.vehicles.get(1);
    const bugOn = !!(playing && bug && bug.kind === MOUNT.BUGGY && bug.seats && bug.seats[0]);
    if (bugOn) {
      const sp = Math.abs(bug.speed), pos = bug.pos, load = g.crate ? g.crate[2] : 0;
      audio.loop('bug.eng', 'buggy.engine', { rpm: clamp(0.18 + sp / 15, 0, 1), load: clamp(load / 3, 0, 1), speed: sp, x: pos.x, y: pos.y, z: pos.z });
      audio.loop('bug.roll', 'buggy.roll', { speed: sp, surface: SURF_NAMES[world.surfaceAt(pos.x, pos.z)] || 'sand', rattle: clamp(load * 0.85, 0, 1), x: pos.x, y: pos.y, z: pos.z });
    } else if (this._bugOn) { audio.stopLoop('bug.eng', 0.5); audio.stopLoop('bug.roll', 0.4); }
    this._bugOn = bugOn;
    // what the buggy does to itself: a hard stop from speed is a crash, a kick through the springs is a bump,
    // going sideways is a skid, and rolling to rest settles on its springs
    if (playing && bug && bug.kind === MOUNT.BUGGY) {
      const b = this._bug || (this._bug = { sp: 0, load: 0, moved: false, cd: 0 });
      const sp = Math.abs(bug.speed), pos = { x: bug.pos.x, y: bug.pos.y, z: bug.pos.z }, load = g.crate ? g.crate[2] : 0;
      b.cd -= dt;
      const lost = b.sp - sp;
      if (lost > 4.5 && b.sp > 6 && b.cd <= 0) { audio.play('buggy.crash', { ...pos, amount: clamp(lost / 11, 0.35, 1) }); b.cd = 0.8; if (state.mounted === MOUNT.BUGGY) camera.shake(clamp(lost / 12, 0.3, 0.9)); }
      else if (load - b.load > 0.55 && sp > 2 && b.cd <= 0) { audio.play('buggy.bump', { ...pos, amount: clamp((load - b.load) / 1.8, 0.3, 1) }); b.cd = 0.22; }
      if (sp > 3.5) b.moved = true;
      else if (sp < 0.35 && b.moved) { b.moved = false; audio.play('buggy.stop', pos); }
      b.sp = sp; b.load = load;
      const slip = Math.abs(bug.slip || 0);
      const skid = sp > 4 && slip > 2.6 ? clamp((slip - 2.6) / 5, 0.15, 1) : 0;
      if (skid > 0) { audio.loop('bug.skid', 'buggy.skid', { amount: skid, ...pos }); this._skid = true; if (Math.random() < dt * 30) fx.dust(pos.x - Math.sin(bug.yaw) * 1.1, pos.y - 0.4, pos.z - Math.cos(bug.yaw) * 1.1, 0.9); }
      else if (this._skid) { audio.stopLoop('bug.skid', 0.25); this._skid = false; }
    } else if (this._skid) { audio.stopLoop('bug.skid', 0.25); this._skid = false; }
    // the nearest ridden horse, and the plane
    let horse = null, hd = 60 * 60, plane = null;
    if (playing) {
      for (const v of entities.vehicles.values()) {
        if (v.kind === MOUNT.PLANE) plane = v;
        else if (v.kind === MOUNT.HORSE && v.seats && v.seats[0] && Math.abs(v.speed) > 0.6) { const d = (v.pos.x - L.x) ** 2 + (v.pos.z - L.z) ** 2; if (d < hd) { hd = d; horse = v; } }
      }
    }
    if (horse) audio.loop('horse', 'horse.gallop', { speed: Math.abs(horse.speed), surface: SURF_NAMES[world.surfaceAt(horse.pos.x, horse.pos.z)] || 'sand', x: horse.pos.x, y: horse.pos.y, z: horse.pos.z });
    else if (this._horseOn) audio.stopLoop('horse', 0.3);
    this._horseOn = !!horse;
    const planeOn = !!(plane && !plane.wrecked && ((plane.thr || 0) > 0.03 || plane.air));
    if (planeOn) {
      audio.loop('plane.eng', 'plane.engine', { throttle: plane.thr || 0, speed: plane.airspeed || 0, altitude: clamp((plane.pos.y - world.heightAt(plane.pos.x, plane.pos.z)) / 120, 0, 1), x: plane.pos.x, y: plane.pos.y, z: plane.pos.z });
      if (state.mounted === MOUNT.PLANE) audio.loop('plane.wind', 'plane.wind', { speed: plane.airspeed || 0 }); else if (this._windOn) audio.stopLoop('plane.wind', 0.4);
      this._windOn = state.mounted === MOUNT.PLANE;
      if (state.steering === MOUNT.PLANE && plane.air && (plane.stall || 0) > 0.35) { this._stallT = (this._stallT || 0) - dt; if (this._stallT <= 0) { this._stallT = 1.4; audio.play('plane.stall'); } }
    } else if (this._planeOn) { audio.stopLoop('plane.eng', 0.6); audio.stopLoop('plane.wind', 0.4); this._windOn = false; }
    this._planeOn = planeOn;

    const me = state.me, mine = entities.players.get(state.myId);
    // a held key ratchets up while it works; a prompt that was not there a moment ago gets a blip
    const pr = playing && me ? me.pr : null, prog = pr ? pr[2] || 0 : 0;
    if (prog > 0.03 && prog < 1) { audio.loop('holdch', 'hold.channel', { progress: prog }); this._holdCh = true; } else if (this._holdCh) { audio.stopLoop('holdch', 0.1); this._holdCh = false; }
    const prKey = pr ? `${pr[0]}:${pr[1]}` : '';
    if (prKey && prKey !== this._prKey && !this._prWas) audio.play('ui.prompt');
    this._prWas = !!prKey; this._prKey = prKey;
    // the showdown's hold: every second of it ticks, taking the pile is a flourish, losing it a sour note
    if (hold !== this._holdSide) {
      if (hold === 'posse') audio.play(state.you.team === TEAM.BIRD ? 'hold.lose' : 'hold.win');
      else if (hold === 'birds') audio.play(state.you.team === TEAM.BIRD ? 'hold.win' : 'hold.lose');
      this._holdSide = hold; this._holdSec = -1;
    }
    if (hold) { const left = Math.ceil((1 - (hold === 'posse' ? s.hp : s.hb)) * (s.hold || 15)); if (left !== this._holdSec) { this._holdSec = left; if (left <= 10) audio.play('hold.tick', { pitch: 1 + (10 - left) * 0.03 }); } }
    // last seconds of a clock that ends something
    let clock = -1;
    if (playing) {
      if (ph === PHASE.SHOWDOWN && g.sub === 'fight' && s.limit) clock = s.limit - g.st;
      else if (ph === PHASE.CAMPFIRE && g.sub === 'vote') clock = (state.rules.voteTime || 20) - g.st;
      else if (ph === PHASE.CAMPFIRE && g.sub === 'talk' && s.talk !== undefined) clock = s.talk;
      else if (ph === PHASE.RAID && g.sub === 'sneak' && s.limit) clock = s.limit - g.st;
    }
    const sec = clock > 0 && clock <= 5.5 ? Math.ceil(clock) : -1;
    if (sec !== this._clockSec) { this._clockSec = sec; if (sec > 0) audio.play('ui.countdown', { pitch: sec === 1 ? 1.25 : 1 }); }
    const painting = !!(playing && me && mine && (mine.flags & PF.PAINTING));
    if (painting && !this._painting) audio.loop('paint', 'paint.brush', {}); else if (!painting && this._painting) audio.stopLoop('paint', 0.1);
    this._painting = painting;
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
    this.ui.onEvent(ev);
    presentEvent(this, ev);
  }
}
