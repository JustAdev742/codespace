// Views: turns the replicated state into moving models. Owns nothing about the rules -
// it only reads ClientState and poses things.
import * as THREE from 'three';
import { createChameleon, createBird, createBuggy, createHorse, createPlane, createEgg } from './models/index.js';
import { EGG, MOUNT, TEAM } from '../../../shared/constants.js';
import { PF, BF } from '../../../shared/protocol.js';
import { BUGGY } from '../../../shared/physics/buggy.js';
import { BIRD_DEFS, BS } from '../../../shared/birds.js';
import { quatYaw, wrapAngle } from '../../../shared/math.js';

const HORSE_COATS = ['bay', 'chestnut', 'palomino', 'black', 'paint'];

// How the crate (interior 1.32 x 0.84 m, straw at 0.18) is packed: layers of 5 x 3 and 4 x 3 by
// turns, each nesting in the hollows of the one below, so a good haul is a heap and not a tower.
const CRATE_PACK = { scale: 0.86, dx: 0.26, dz: 0.27, y0: 0.29, dy: 0.33 };
function crateSpot(slot, out) {
  const pair = Math.floor(slot / 27);
  let n = slot - pair * 27, layer = pair * 2;
  if (n >= 15) { n -= 15; layer++; }
  const cols = layer & 1 ? 4 : 5;
  out[0] = ((n % cols) - (cols - 1) / 2) * CRATE_PACK.dx;
  out[1] = CRATE_PACK.y0 + layer * CRATE_PACK.dy;
  out[2] = (Math.floor(n / cols) - 1) * CRATE_PACK.dz;
  return out;
}

const _pose = { x: 0, y: 0, z: 0, yaw: 0 };
const _vs = { p: [0, 0, 0], q: [0, 0, 0, 1] };
const _bs = {};
const _e = [0, 0, 0];
// An egg taken into the arms from further off than a hand reaches (the Snatcher's tongue, a Reel)
// waits where it was while the tongue goes out to it, then rides it back: timed to the snatch
// clip, which plays slower the longer the reach (chameleon.js).
const YANK_MIN = 2.3, YANK_HOLD = 0.44, YANK_FLY = 0.16;
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _e3 = new THREE.Euler();
const ANIM = () => ({ speed: 0, vy: 0, grounded: true, sneak: false, sprint: false, swim: false, carry: 0, painting: false, dazed: false, busy: false, brace: false, shield: false, seated: false, hurt: false, mount: 0, steer: 0, aim: 0, t: 0 });

function iconSprite(ch, color) {
  const c = document.createElement('canvas'); c.width = c.height = 96;
  const x = c.getContext('2d');
  x.font = '900 84px Georgia, serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.lineWidth = 12; x.strokeStyle = '#1c120c'; x.strokeText(ch, 48, 52); x.fillStyle = color; x.fillText(ch, 48, 52);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, fog: false });
}
let ICONS = null;
const BAR_BG = new THREE.SpriteMaterial({ color: 0x1c120c, depthTest: false, transparent: true, opacity: 0.8, fog: false });

// From the top-down camera a fight is read by what is on the floor: every fighter stands in a
// ring of its side's colour, and yours carries a pointer that shows where you are aiming.
const FIGHT_SCALE = 1.38;
const RING = { me: 0xffd65a, posse: 0x58d6b4, gang: 0xff5a3a, ranger: 0xbcd6f5 };
const UP = new THREE.Vector3(0, 1, 0);
const _n = [0, 1, 0], _nv = new THREE.Vector3();
let RING_GEO = null, AIM_GEO = null;
const RING_MATS = {};
function ringMat(key) {
  return RING_MATS[key] || (RING_MATS[key] = new THREE.MeshBasicMaterial({ color: RING[key], transparent: true, opacity: key === 'me' ? 0.95 : 0.7, depthWrite: false, fog: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
}
function makeRing(scene, key, withAim) {
  if (!RING_GEO) {
    RING_GEO = new THREE.RingGeometry(0.74, 0.9, 30); RING_GEO.rotateX(-Math.PI / 2);
    AIM_GEO = new THREE.BufferGeometry();
    AIM_GEO.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.3, 0, 1.08, 0.3, 0, 1.08, 0, 0, 1.62]), 3));
  }
  const g = new THREE.Group();
  const ring = new THREE.Mesh(RING_GEO, ringMat(key)); ring.renderOrder = 3; g.add(ring);
  let aim = null;
  if (withAim) { aim = new THREE.Mesh(AIM_GEO, ringMat(key)); aim.renderOrder = 3; g.add(aim); }
  g.visible = false; scene.add(g);
  return { g, ring, aim, key };
}

const BIRD_ANIM = () => ({ speed: 0, state: 0, head: 0, alert: 0, flying: false, stunned: false, asleep: false, carrying: false, t: 0 });
/** What a bird wears besides its model: the gaze cone on the floor, the awareness icon and the health bar over its head. */
function birdDress(model, kind) {
  const def = BIRD_DEFS[kind] || BIRD_DEFS.patrol;
  const cone = new THREE.Mesh(new THREE.CircleGeometry(1, 20, Math.PI / 2 - def.fov / 2, def.fov), new THREE.MeshBasicMaterial({ color: 0xffd23a, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  cone.rotation.x = Math.PI / 2; cone.position.y = 0.12; cone.renderOrder = 3;
  const coneRig = new THREE.Group(); coneRig.add(cone);
  const icon = new THREE.Sprite(ICONS.q); icon.scale.setScalar(0.9); icon.visible = false; icon.renderOrder = 10; model.anchors.tag.add(icon);
  const big = kind === 'megaGull' ? 1.6 : 1;
  const barBg = new THREE.Sprite(BAR_BG); barBg.scale.set(1.3 * big, 0.17, 1); barBg.renderOrder = 9; barBg.visible = false;
  const bar = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0xff6a4a, depthTest: false, transparent: true, fog: false })); bar.renderOrder = 10; bar.visible = false;
  barBg.position.y = bar.position.y = -0.38;
  if (kind !== 'boss') model.anchors.tag.add(barBg, bar);
  return { cone, coneRig, icon, bar, barBg, barW: 1.2 * big };
}

export class Entities {
  constructor(engine, world, state) {
    this.engine = engine; this.world = world; this.state = state;
    this.scene = engine.scene;
    this.players = new Map();
    this.vehicles = new Map();
    this.birds = new Map();
    this.eggs = new Map();
    this.local = { x: 0, y: 0, z: 0, yaw: 0, mount: 0, speed: 0, vehicleYaw: 0, ok: false };
    this.showCones = false;
    this.topFight = false; // set by the director: the fight is being watched from above
    this.fightK = 1;
    this.time = 0;
    if (!ICONS) ICONS = { q: iconSprite('?', '#ffd23a'), bang: iconSprite('!', '#ff4a3a'), z: iconSprite('z', '#bcd6f5'), star: iconSprite('*', '#ffe27a') };
  }

  // --- players ------------------------------------------------------------------
  _playerView(id, r) {
    let v = this.players.get(id);
    const kind = r.team === TEAM.BIRD ? 'bird' : r.role;
    if (v && v.kind !== kind) { this._dropPlayer(v); v = null; }
    if (!v) {
      const model = r.team === TEAM.BIRD ? createBird('turncoat', 'magpie') : createChameleon(r.role);
      v = { id, kind, isBird: r.team === TEAM.BIRD, model, anim: ANIM(), paint: -2, lastX: 0, lastZ: 0, vis: true, pos: new THREE.Vector3() };
      this.scene.add(model.root);
      this.players.set(id, v);
    }
    return v;
  }
  _updatePlayers(dt, alpha) {
    const st = this.state;
    for (const [id, v] of this.players) if (!st.roster.has(id)) { this._dropPlayer(v); this.players.delete(id); }
    for (const [id, r] of st.roster) {
      const p = st.players.get(id);
      const v = this._playerView(id, r);
      if (!p || !p.buf.length) { v.model.root.visible = false; if (v.ring) v.ring.g.visible = false; continue; }
      const mine = id === st.myId;
      const s = st.samplePlayer(p, _bs);
      if (!s) { v.model.root.visible = false; if (v.ring) v.ring.g.visible = false; continue; }
      const root = v.model.root, a = v.anim;
      if (!root.visible) v.appear = 0.22; // stepping (back) into view: a quick pop, not a blink
      root.visible = true;
      let x = s.x, y = s.y, z = s.z, yaw = s.yaw, speed = Math.hypot(s.vx, s.vz);
      const mountKind = mine ? (st.mounted || 0) : s.mountKind;
      if (mine && !mountKind) {
        st.localPose(alpha, _pose);
        x = _pose.x; y = _pose.y; z = _pose.z; yaw = _pose.yaw;
        speed = Math.hypot(st.body.vx, st.body.vz);
      }
      a.mount = 0;
      if (mountKind) {
        const veh = this.vehicles.get(mine ? p.last.mountId : s.mountId);
        const seat = mine ? p.last.seat : s.seat;
        const anchor = veh && (veh.model.seats ? veh.model.seats[seat] : veh.model.seat);
        if (anchor) {
          anchor.getWorldPosition(_v); anchor.getWorldQuaternion(_q);
          root.position.copy(_v); root.quaternion.copy(_q);
          if (veh.kind === MOUNT.BUGGY && seat >= 2) root.rotateY(Math.PI); // rear riders face the crate
          a.mount = veh.kind === MOUNT.BUGGY ? (seat === 0 ? 1 : 2) : veh.kind === MOUNT.HORSE ? 3 : seat === 0 ? 4 : 5;
          a.steer = veh.steer || 0;
          x = _v.x; y = _v.y; z = _v.z; yaw = veh.yaw; speed = 0;
        }
      }
      if (!a.mount) { root.position.set(x, y, z); root.rotation.set(0, yaw, 0); }
      const f = s.flags;
      a.speed = speed; a.grounded = (f & PF.GROUND) !== 0 || (mine && st.body.ground); a.sneak = (f & PF.SNEAK) !== 0; a.sprint = (f & PF.SPRINT) !== 0;
      a.swim = (f & PF.SWIM) !== 0; a.painting = (f & PF.PAINTING) !== 0; a.dazed = (f & PF.DAZED) !== 0; a.busy = (f & PF.BUSY) !== 0;
      a.brace = (f & PF.BRACE) !== 0; a.shield = (f & PF.SHIELD) !== 0; a.seated = (f & PF.SEATED) !== 0; a.hurt = (f & PF.HURT) !== 0;
      a.aim = wrapAngle((s.aim ?? yaw) - yaw); a.t = this.time;
      a.carry = v.carryCount || 0; v.carryCount = 0;
      if (v.isBird) { a.head = a.aim; a.alert = 0; a.flying = !a.grounded; a.stunned = a.dazed; }
      else {
        if (s.paint !== v.paint) { v.model.setPaint(s.paint, s.cover, s.paint >= 0 && v.paint !== -2); v.paint = s.paint; }
        else if (s.paint >= 0) v.model.setPaint(s.paint, s.cover, false);
        v.model.setGhost((f & PF.HIDDEN) !== 0 ? 0.42 : 1);
      }
      v.model.update(dt, a);
      // bigger from above, so a fighter is a character and not a speck
      if (v.appear > 0) v.appear -= dt;
      const grow = (a.mount ? 1 : this.fightK) * (v.appear > 0 ? 1 - 0.35 * (v.appear / 0.22) : 1);
      root.scale.setScalar(grow);
      const ringOn = this.topFight && !a.mount;
      if (ringOn) {
        const key = mine ? 'me' : r.team === TEAM.BIRD ? 'gang' : r.team === TEAM.RANGER ? 'ranger' : 'posse';
        if (!v.ring || v.ring.key !== key) { if (v.ring) this.scene.remove(v.ring.g); v.ring = makeRing(this.scene, key, mine); }
        this._placeRing(v.ring, x, z, this.fightK * (a.dazed ? 0.8 : 1), mine ? (s.aim ?? yaw) : 0);
      } else if (v.ring) v.ring.g.visible = false;
      v.pos.set(x, y, z); v.yaw = yaw; v.flags = f; v.hp = s.hp; v.mountKind = mountKind;
      if (mine) { const L = this.local; L.x = x; L.y = y; L.z = z; L.yaw = yaw; L.mount = mountKind; L.speed = speed; L.ok = true; L.seat = p.last.seat; L.vehicle = mountKind ? this.vehicles.get(p.last.mountId) : null; }
    }
  }

  _dropPlayer(v) { this.scene.remove(v.model.root); if (v.ring) this.scene.remove(v.ring.g); if (v.model.dispose) v.model.dispose(); }
  /** Lay a fighter's ring on the ground under it, tilted to the slope. */
  _placeRing(ring, x, z, scale, aim) {
    const w = this.world, g = ring.g;
    w.normalAt(x, z, _n, 0.7);
    g.position.set(x, w.heightAt(x, z) + 0.07, z);
    g.quaternion.setFromUnitVectors(UP, _nv.set(_n[0], _n[1], _n[2]).normalize());
    g.scale.setScalar(scale);
    if (ring.aim) ring.aim.rotation.y = aim;
    g.visible = true;
  }

  // --- vehicles -----------------------------------------------------------------
  // (eggs riding in it are re-homed by _updateEggs the same frame; a model only disposes what it owns)
  _dropVehicle(v) { this.scene.remove(v.model.root); if (v.model.dispose) v.model.dispose(); }
  _updateVehicles(dt, alpha) {
    const st = this.state, world = this.world;
    for (const [id, v] of this.vehicles) if (!st.vehicles.has(id)) { this._dropVehicle(v); this.vehicles.delete(id); }
    for (const [id, sv] of st.vehicles) {
      let v = this.vehicles.get(id);
      if (!v) {
        // a horse keeps its coat for the whole session (and is the same horse on every screen)
        const model = sv.kind === MOUNT.BUGGY ? createBuggy() : sv.kind === MOUNT.HORSE ? createHorse(HORSE_COATS[(id | 0) % HORSE_COATS.length]) : createPlane();
        v = { id, kind: sv.kind, model, spin: 0, comp: [0.13, 0.13, 0.13, 0.13], steer: 0, yaw: 0, speed: 0, pos: new THREE.Vector3() };
        this.scene.add(model.root);
        this.vehicles.set(id, v);
      }
      const s = st.sampleVehicle(sv, _bs.veh || (_bs.veh = { p: [0, 0, 0], q: [0, 0, 0, 1] }));
      if (!s) continue;
      let p = s.p, q = s.q;
      const local = st.steering === sv.kind && sv.last.seats[0] === st.myId && !!st.localVehicle(sv.kind, alpha, _vs);
      if (local) { p = _vs.p; q = _vs.q; }
      const root = v.model.root;
      root.position.set(p[0], p[1], p[2]);
      root.quaternion.set(q[0], q[1], q[2], q[3]);
      root.updateMatrixWorld(true);
      v.yaw = quatYaw(q);
      const fwdX = Math.sin(v.yaw), fwdZ = Math.cos(v.yaw);
      const vel = local ? _vs.s.v : s.v;
      v.speed = vel[0] * fwdX + vel[2] * fwdZ;
      v.slip = vel[0] * fwdZ - vel[2] * fwdX; // sideways speed: a skid
      v.pos.set(p[0], p[1], p[2]);
      v.flags = s.flags; v.seats = s.seats;
      if (sv.kind === MOUNT.BUGGY) {
        v.steer = local ? st.buggy.steer : s.a;
        v.load = s.b;
        v.spin += (v.speed / BUGGY.RADIUS) * dt;
        // suspension is cosmetic on the client: reach each wheel down to the ground under it
        for (let i = 0; i < 4; i++) {
          const w = BUGGY.WHEELS[i];
          _v.set(w[0], w[1], w[2]).applyMatrix4(root.matrixWorld);
          const len = _v.y - world.heightAt(_v.x, _v.z) - BUGGY.RADIUS;
          const comp = THREE.MathUtils.clamp(BUGGY.REST - len, -BUGGY.DROOP, BUGGY.TRAVEL);
          v.comp[i] += (comp - v.comp[i]) * Math.min(1, dt * 30);
        }
        v.model.update(dt, { steer: v.steer, comp: v.comp, spin: v.spin, speed: v.speed, engine: !!s.seats[0], t: this.time });
      } else if (sv.kind === MOUNT.HORSE) v.model.update(dt, { speed: Math.hypot(vel[0], vel[2]), t: this.time });
      else {
        // the plane: what the pilot's instruments (and everyone's ears) need
        const air = local ? _vs.s.air : (s.flags & 4) !== 0;
        v.thr = local ? _vs.s.thr : s.a; v.air = air; v.airspeed = local ? _vs.s.speed : s.b; v.stall = local ? _vs.s.stall : (s.flags & 2 ? 0.5 : 0);
        v.wrecked = (s.flags & 8) !== 0;
        _e3.setFromQuaternion(root.quaternion, 'YXZ');
        v.pitch = -_e3.x; v.roll = -_e3.z;
        v.model.update(dt, { throttle: v.thr, speed: Math.hypot(vel[0], vel[1], vel[2]), air, pitch: v.pitch, roll: v.roll, t: this.time, engine: !!s.seats[0] && !v.wrecked, wrecked: v.wrecked, stall: v.stall });
      }
    }
  }

  // --- birds --------------------------------------------------------------------
  _updateBirds(dt) {
    const st = this.state;
    for (const [id, v] of this.birds) if (!st.birds.has(id)) { this._dropBird(v); this.birds.delete(id); }
    if (!st.birds.size) return;
    const nest = st.g.nest ? this.world.nests.find((n) => n.id === st.g.nest) : null;
    const gang = nest ? nest.gang : 'magpie';
    for (const [id, sb] of st.birds) {
      let v = this.birds.get(id);
      if (v && v.kind !== sb.kind) { this._dropBird(v); this.birds.delete(id); v = null; }
      if (!v) {
        const model = createBird(sb.kind, gang);
        v = { id, kind: sb.kind, model, ...birdDress(model, sb.kind), wind: 0, windMax: 1, flash: 0, lastX: 0, lastZ: 0, speed: 0, pos: new THREE.Vector3(), anim: BIRD_ANIM() };
        this.scene.add(model.root, v.coneRig);
        this.birds.set(id, v);
      }
      const s = st.sampleBird(sb, _bs.bird || (_bs.bird = {}));
      if (!s) continue;
      const root = v.model.root;
      const dx = s.x - v.lastX, dz = s.z - v.lastZ;
      const inst = dt > 0 ? Math.hypot(dx, dz) / dt : 0;
      v.speed += (Math.min(inst, 12) - v.speed) * Math.min(1, dt * 10);
      v.lastX = s.x; v.lastZ = s.z;
      root.position.set(s.x, s.y, s.z); root.rotation.y = s.yaw;
      const a = v.anim;
      a.speed = v.speed; a.state = s.state; a.head = wrapAngle(s.head - s.yaw); a.alert = s.alert; a.t = this.time;
      a.flying = (s.flags & BF.FLYING) !== 0; a.stunned = (s.flags & BF.STUNNED) !== 0 || s.state === BS.DOWN; a.asleep = s.state === BS.SLEEP; a.carrying = !!s.carry;
      v.model.update(dt, a);
      v.pos.set(s.x, s.y, s.z); v.state = s.state; v.alert = s.alert; v.flags = s.flags; v.hp = s.hp; v.yaw = s.yaw;
      // a wind-up swells the bird a touch, then snaps back as the blow lands; a hit blinks it
      if (v.wind > 0) v.wind -= dt;
      if (v.flash > 0) v.flash -= dt;
      const swell = v.wind > 0 ? 1 + 0.14 * (1 - v.wind / v.windMax) : 1;
      const big = sb.kind === 'boss' ? 1 + (this.fightK - 1) * 0.3 : this.fightK; // Don Gallo is big enough already
      root.scale.setScalar(swell * (v.flash > 0 ? 1.06 : 1) * big);
      if (this.topFight && s.state !== BS.DOWN && !(s.flags & BF.FLYING)) {
        if (!v.ring) v.ring = makeRing(this.scene, 'gang', false);
        this._placeRing(v.ring, s.x, s.z, (BIRD_DEFS[sb.kind] || BIRD_DEFS.patrol).radius / 0.45 * (sb.kind === 'boss' ? 1.1 : this.fightK), 0);
      } else if (v.ring) v.ring.g.visible = false;
      // health, where it matters: only in a fight, only once it has been dented
      const fight = st.g.ph === 'showdown' || st.g.ph === 'boss' || st.g.ph === 'getaway';
      const showBar = fight && sb.kind !== 'boss' && s.hp < 100 && s.state !== BS.DOWN;
      v.bar.visible = v.barBg.visible = showBar;
      if (showBar) {
        // a sprite's centre can sit outside it: this keeps the fill pinned to the left end of its track whichever way the bird faces
        const f = Math.max(0.03, s.hp / 100);
        v.bar.scale.set(v.barW * f, 0.11, 1); v.bar.center.set(0.5 / f, 0.5);
        v.bar.material.color.setHex(s.flags & BF.MARKED ? 0xffe27a : 0xff6a4a);
      }
      // awareness: "?" grows as suspicion builds, "!" once you are made
      const ic = v.icon;
      // asleep, a bird is folded to about two thirds of its height: the Z sits over the bird, not over where its head was
      ic.position.y = a.asleep ? -v.model.height * 0.33 : 0;
      if (a.asleep) { ic.material = ICONS.z; ic.visible = true; ic.scale.setScalar((0.6 + Math.sin(this.time * 2) * 0.08) * (sb.kind === 'boss' ? 1.8 : 1)); }
      else if (a.stunned) { ic.material = ICONS.star; ic.visible = true; ic.scale.setScalar(0.7); }
      else if (s.state === BS.ALERT || s.state === BS.CHASE || s.alert >= 0.99) { ic.material = ICONS.bang; ic.visible = st.g.ph === 'raid' || (st.g.ph === 'boss' && st.g.sub === 'sneak'); ic.scale.setScalar(1.25 + Math.sin(this.time * 14) * 0.12); }
      else if (s.alert > 0.08) { ic.material = ICONS.q; ic.visible = true; ic.scale.setScalar(0.5 + s.alert * 0.8); }
      else ic.visible = false;
      // gaze cone: for Eyes always, for everyone when a bird has been marked
      const sneaking = st.g.ph === 'raid' || (st.g.ph === 'boss' && st.g.sub === 'sneak');
      const show = (this.showCones || (s.flags & BF.MARKED) !== 0) && s.sight > 0.5 && !a.asleep && !a.stunned && sneaking;
      v.cone.visible = show;
      if (show) {
        v.coneRig.position.set(s.x, s.y, s.z); v.coneRig.rotation.y = s.head;
        v.cone.scale.setScalar(s.sight);
        v.cone.material.color.setHex(s.alert > 0.6 ? 0xff5a3a : s.alert > 0.08 ? 0xffa23a : 0xffd23a);
        v.cone.material.opacity = 0.13 + s.alert * 0.16;
      }
    }
  }
  _dropBird(v) {
    this.scene.remove(v.model.root); this.scene.remove(v.coneRig);
    if (v.ring) this.scene.remove(v.ring.g);
    v.cone.geometry.dispose(); v.cone.material.dispose(); v.bar.material.dispose(); // its own; the icons and the bar's backing are shared
    if (v.model.dispose) v.model.dispose();
  }

  // --- eggs ---------------------------------------------------------------------
  _updateEggs(dt) {
    const st = this.state, world = this.world;
    const nest = st.g.nest ? world.nests.find((n) => n.id === st.g.nest) : null;
    const buggy = this.vehicles.get(1);
    for (const [id, v] of this.eggs) if (!st.eggs.has(id)) { v.model.root.removeFromParent(); this.eggs.delete(id); }
    for (const [id, e] of st.eggs) {
      let v = this.eggs.get(id);
      if (!v) {
        v = { id, model: createEgg(e.kind, e.gang), parent: null, spinX: (id * 1.7) % 6.28, pos: new THREE.Vector3() };
        v.model.root.rotation.set(0, (id * 2.4) % 6.28, 0);
        this.eggs.set(id, v);
      }
      const root = v.model.root;
      v.model.setCracked(e.hp < (e.kind === 1 ? 3 : 2));
      let parent = this.scene, visible = true;
      switch (e.state) {
        case EGG.NEST: {
          if (!nest) { visible = false; break; }
          // a spot holds its own egg, a second beside it (double clutch) and a third for a big posse
          const extra = e.spot >= 200 ? 2 : e.spot >= 100 ? 1 : 0;
          const spot = nest.eggSpots[e.spot % 100];
          if (!spot) { visible = false; break; }
          root.position.set(spot.x + (extra === 1 ? 0.35 : extra === 2 ? -0.3 : 0), spot.y, spot.z + (extra === 1 ? 0.3 : extra === 2 ? 0.34 : 0));
          root.rotation.z = 0.25 * Math.sin(id);
          break;
        }
        case EGG.CARRIED: {
          const hv = e.holderBird ? this.birds.get(e.holder) : this.players.get(e.holder);
          if (!hv) { visible = false; break; }
          const n = hv.carryCount || 0;
          hv.carryCount = n + 1;
          const an = hv.model.anchors;
          parent = n === 0 || !an.carry2 ? an.carry : an.carry2;
          root.position.set(0, 0, 0); root.rotation.set(0, root.rotation.y, 0);
          if (v.state === EGG.NEST || v.state === EGG.LOOSE || v.state === EGG.HOARD) {
            parent.getWorldPosition(_v);
            const d = v.pos.distanceTo(_v);
            if (d > YANK_MIN) v.fly = { x: v.pos.x, y: v.pos.y, z: v.pos.z, t: 0, s: 0.75 + Math.min(28, d) / 28 * 0.75 };
          }
          if (v.fly) {
            const f = v.fly, k = (f.t += dt) / f.s;
            if (k >= YANK_HOLD + YANK_FLY) v.fly = null;
            else {
              // the hands are the target wherever they have got to; reeled in, so slow off the mark
              parent.getWorldPosition(_v);
              const u = Math.max(0, (k - YANK_HOLD) / YANK_FLY), w = u * u;
              root.position.set(f.x + (_v.x - f.x) * w, f.y + (_v.y - f.y) * w + Math.sin(u * Math.PI) * 0.3, f.z + (_v.z - f.z) * w);
              root.rotation.x = u * 7;
              parent = this.scene;
            }
          }
          break;
        }
        case EGG.CRATE: {
          if (!buggy) { visible = false; break; }
          parent = buggy.model.crate;
          const i = e.slot, rattle = Math.min(1, (buggy.load || 0) / 3) * 0.02;
          crateSpot(i, _e);
          root.position.set(_e[0] + Math.sin(i * 7.1) * 0.008, _e[1] + Math.sin(this.time * 40 + i) * rattle, _e[2] + Math.cos(i * 3.3) * 0.008);
          root.rotation.z = Math.sin(i * 1.9) * 0.18 + Math.sin(this.time * 33 + i * 2) * rattle * 3;
          break;
        }
        case EGG.HOARD: {
          if (!nest) { visible = false; break; }
          const i = e.slot, a = i * 2.4, r = 0.3 * Math.sqrt(i + 0.5);
          root.position.set(nest.hoard.x + Math.sin(a) * r, nest.hoard.y + 0.62 + (i > 9 ? 0.25 : 0), nest.hoard.z + Math.cos(a) * r);
          break;
        }
        case EGG.LOOSE: {
          const p = st.sampleEgg(e, _e);
          v.spinX += Math.hypot(e.vx || 0, e.vz || 0) * dt * 3;
          root.position.set(p[0], p[1] + (this.fightK - 1) * 0.12, p[2]);
          root.rotation.x = v.spinX;
          break;
        }
        case EGG.CARGO: {
          const plane = [...this.vehicles.values()].find((x) => x.kind === MOUNT.PLANE);
          if (!plane) { visible = false; break; }
          parent = plane.model.cargo; root.position.set(0, 0, 0);
          break;
        }
        default: visible = false;
      }
      if (root.parent !== parent) parent.add(root);
      // loose eggs grow with the fighters (carried ones ride on a scaled hand); packed ones sit a touch snugger
      root.scale.setScalar(e.state === EGG.LOOSE ? this.fightK : e.state === EGG.CRATE ? CRATE_PACK.scale : 1);
      root.visible = visible;
      if (visible) root.getWorldPosition(v.pos);
      if (e.state !== EGG.CARRIED) v.fly = null;
      v.state = e.state;
    }
  }

  update(dt, alpha) {
    this.time += dt;
    this.fightK += ((this.topFight ? FIGHT_SCALE : 1) - this.fightK) * Math.min(1, dt * 7);
    for (const v of this.players.values()) v.carryCount = 0;
    for (const v of this.birds.values()) v.carryCount = 0;
    // order matters: vehicles first (riders sit on them), eggs last (they ride on holders)
    this._updateVehicles(dt, alpha);
    this._countCarried();
    this._updatePlayers(dt, alpha);
    this._updateBirds(dt);
    this._updateEggs(dt);
  }
  _countCarried() {
    for (const e of this.state.eggs.values()) {
      if (e.state !== EGG.CARRIED || e.holderBird) continue;
      const v = this.players.get(e.holder);
      if (v) v.carryCount = (v.carryCount || 0) + 1;
    }
  }
  /**
   * The cast for the boot rehearsal (render/rehearsal.js): one of everything this class ever puts
   * in the scene, in every state that is drawn with a shader of its own. It is kept for the life
   * of the page and never shown again: the renderer drops a compiled shader when the last
   * material that uses it is disposed of, and these keep every one of them in use.
   */
  rehearsal() {
    if (this.cast) return this.cast;
    const root = new THREE.Group();
    root.name = 'rehearsal';
    let n = 0;
    const put = (o) => { o.position.set(((n % 6) - 2.5) * 7, 0, (Math.floor(n / 6) - 1.5) * 7); n++; root.add(o); return o; };
    for (const role of ['tongue', 'tail', 'eyes', 'scales']) {
      for (const hidden of [false, true]) {
        const m = createChameleon(role);
        m.setPaint(0x9a8a5a, 1, false);
        if (hidden) m.setGhost(0.42); // a chameleon hidden by its paint is drawn see-through
        m.update(1 / 60, ANIM());
        put(m.root);
      }
    }
    for (const kind of Object.keys(BIRD_DEFS)) {
      const m = createBird(kind, kind === 'boss' ? 'rooster' : 'magpie'), dress = birdDress(m, kind);
      m.update(1 / 60, BIRD_ANIM());
      put(m.root).add(dress.coneRig);
    }
    for (const m of [createBuggy(), createHorse(HORSE_COATS[0]), createPlane(), createEgg(0, 0), createEgg(1, 4)]) {
      if (m.setCracked) m.setCracked(true);
      if (m.update) m.update(1 / 60, {});
      put(m.root);
    }
    const marks = put(new THREE.Group());
    for (const key of Object.keys(ICONS)) marks.add(new THREE.Sprite(ICONS[key]));
    for (const key of Object.keys(RING)) makeRing(marks, key, key === 'me');
    return (this.cast = { root });
  }
  /** One-shot animations, by entity id. Safe to call for anything that is not on screen. */
  playPlayer(id, name, opts) { const v = this.players.get(id); if (v && v.model.play) v.model.play(name, opts); }
  playBird(id, name) { const v = this.birds.get(id); if (v && v.model.play) v.model.play(name); }
  /** A bird starts winding up a blow that lands in `t` seconds. */
  windBird(id, t) { const v = this.birds.get(id); if (v) { v.wind = v.windMax = Math.max(0.1, t); } }
  flashBird(id) { const v = this.birds.get(id); if (v) v.flash = 0.09; }
  /** World position of a player's name-tag anchor. */
  tagPos(id, out) {
    const v = this.players.get(id);
    if (!v || !v.model.root.visible) return null;
    return v.model.anchors.tag.getWorldPosition(out);
  }
  clear() {
    for (const v of this.players.values()) this._dropPlayer(v);
    for (const v of this.vehicles.values()) this._dropVehicle(v);
    for (const v of this.birds.values()) this._dropBird(v);
    for (const v of this.eggs.values()) v.model.root.removeFromParent();
    this.players.clear(); this.vehicles.clear(); this.birds.clear(); this.eggs.clear();
  }
}
export { _m };
