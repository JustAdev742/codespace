// Views: turns the replicated state into moving models. Owns nothing about the rules -
// it only reads ClientState and poses things.
import * as THREE from 'three';
import { createChameleon, createBird, createBuggy, createHorse, createPlane, createEgg } from './models/index.js';
import { EGG, MOUNT, TEAM } from '../../../shared/constants.js';
import { PF, BF } from '../../../shared/protocol.js';
import { BUGGY } from '../../../shared/physics/buggy.js';
import { BIRD_DEFS, BS } from '../../../shared/birds.js';
import { quatYaw, wrapAngle } from '../../../shared/math.js';

const _pose = { x: 0, y: 0, z: 0, yaw: 0 };
const _vs = { p: [0, 0, 0], q: [0, 0, 0, 1] };
const _bs = {};
const _e = [0, 0, 0];
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();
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
    this.time = 0;
    if (!ICONS) ICONS = { q: iconSprite('?', '#ffd23a'), bang: iconSprite('!', '#ff4a3a'), z: iconSprite('z', '#bcd6f5'), star: iconSprite('*', '#ffe27a') };
  }

  // --- players ------------------------------------------------------------------
  _playerView(id, r) {
    let v = this.players.get(id);
    const kind = r.team === TEAM.BIRD ? 'bird' : r.role;
    if (v && v.kind !== kind) { this.scene.remove(v.model.root); v = null; }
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
    for (const [id, v] of this.players) if (!st.roster.has(id)) { this.scene.remove(v.model.root); this.players.delete(id); }
    for (const [id, r] of st.roster) {
      const p = st.players.get(id);
      const v = this._playerView(id, r);
      if (!p || !p.buf.length) { v.model.root.visible = false; continue; }
      const mine = id === st.myId;
      const s = st.samplePlayer(p, _bs);
      if (!s) { v.model.root.visible = false; continue; }
      const root = v.model.root, a = v.anim;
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
      v.pos.set(x, y, z); v.yaw = yaw; v.flags = f; v.hp = s.hp; v.mountKind = mountKind;
      if (mine) { const L = this.local; L.x = x; L.y = y; L.z = z; L.yaw = yaw; L.mount = mountKind; L.speed = speed; L.ok = true; L.seat = p.last.seat; L.vehicle = mountKind ? this.vehicles.get(p.last.mountId) : null; }
    }
  }

  // --- vehicles -----------------------------------------------------------------
  _updateVehicles(dt, alpha) {
    const st = this.state, world = this.world;
    for (const [id, v] of this.vehicles) if (!st.vehicles.has(id)) { this.scene.remove(v.model.root); this.vehicles.delete(id); }
    for (const [id, sv] of st.vehicles) {
      let v = this.vehicles.get(id);
      if (!v) {
        const model = sv.kind === MOUNT.BUGGY ? createBuggy() : sv.kind === MOUNT.HORSE ? createHorse() : createPlane();
        v = { id, kind: sv.kind, model, spin: 0, comp: [0.13, 0.13, 0.13, 0.13], steer: 0, yaw: 0, speed: 0, pos: new THREE.Vector3() };
        this.scene.add(model.root);
        this.vehicles.set(id, v);
      }
      const s = st.sampleVehicle(sv, _bs.veh || (_bs.veh = { p: [0, 0, 0], q: [0, 0, 0, 1] }));
      if (!s) continue;
      let p = s.p, q = s.q;
      const local = st.driving && sv.kind === MOUNT.BUGGY && sv.last.seats[0] === st.myId;
      if (local) { st.localBuggy(alpha, _vs); p = _vs.p; q = _vs.q; }
      const root = v.model.root;
      root.position.set(p[0], p[1], p[2]);
      root.quaternion.set(q[0], q[1], q[2], q[3]);
      root.updateMatrixWorld(true);
      v.yaw = quatYaw(q);
      const fwdX = Math.sin(v.yaw), fwdZ = Math.cos(v.yaw);
      const vel = local ? st.buggy.v : s.v;
      v.speed = vel[0] * fwdX + vel[2] * fwdZ;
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
      else v.model.update(dt, { throttle: s.a, speed: Math.hypot(vel[0], vel[1], vel[2]), air: (s.flags & 4) !== 0, t: this.time });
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
        const def = BIRD_DEFS[sb.kind] || BIRD_DEFS.patrol;
        const cone = new THREE.Mesh(new THREE.CircleGeometry(1, 20, Math.PI / 2 - def.fov / 2, def.fov), new THREE.MeshBasicMaterial({ color: 0xffd23a, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, fog: false }));
        cone.rotation.x = Math.PI / 2; cone.position.y = 0.12; cone.renderOrder = 3;
        const coneRig = new THREE.Group(); coneRig.add(cone); this.scene.add(coneRig);
        const icon = new THREE.Sprite(ICONS.q); icon.scale.setScalar(0.9); icon.visible = false; icon.renderOrder = 10; model.anchors.tag.add(icon);
        v = { id, kind: sb.kind, model, cone, coneRig, icon, lastX: 0, lastZ: 0, speed: 0, pos: new THREE.Vector3(), anim: { speed: 0, state: 0, head: 0, alert: 0, flying: false, stunned: false, asleep: false, carrying: false, t: 0 } };
        this.scene.add(model.root);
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
      v.pos.set(s.x, s.y, s.z); v.state = s.state; v.alert = s.alert; v.flags = s.flags; v.hp = s.hp;
      // awareness: "?" grows as suspicion builds, "!" once you are made
      const ic = v.icon;
      if (a.asleep) { ic.material = ICONS.z; ic.visible = true; ic.scale.setScalar(0.6 + Math.sin(this.time * 2) * 0.08); }
      else if (a.stunned) { ic.material = ICONS.star; ic.visible = true; ic.scale.setScalar(0.7); }
      else if (s.state === BS.ALERT || s.state === BS.CHASE || s.alert >= 0.99) { ic.material = ICONS.bang; ic.visible = st.g.ph === 'raid'; ic.scale.setScalar(1.25 + Math.sin(this.time * 14) * 0.12); }
      else if (s.alert > 0.08) { ic.material = ICONS.q; ic.visible = true; ic.scale.setScalar(0.5 + s.alert * 0.8); }
      else ic.visible = false;
      // gaze cone: for Eyes always, for everyone when a bird has been marked
      const show = (this.showCones || (s.flags & BF.MARKED) !== 0) && s.sight > 0.5 && !a.asleep && !a.stunned && st.g.ph === 'raid';
      v.cone.visible = show;
      if (show) {
        v.coneRig.position.set(s.x, s.y, s.z); v.coneRig.rotation.y = s.head;
        v.cone.scale.setScalar(s.sight);
        v.cone.material.color.setHex(s.alert > 0.6 ? 0xff5a3a : s.alert > 0.08 ? 0xffa23a : 0xffd23a);
        v.cone.material.opacity = 0.13 + s.alert * 0.16;
      }
    }
  }
  _dropBird(v) { this.scene.remove(v.model.root); this.scene.remove(v.coneRig); }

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
          const spot = nest.eggSpots[e.spot >= 100 ? e.spot - 100 : e.spot];
          if (!spot) { visible = false; break; }
          root.position.set(spot.x + (e.spot >= 100 ? 0.35 : 0), spot.y, spot.z + (e.spot >= 100 ? 0.3 : 0));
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
          root.position.set(0, 0, 0); root.rotation.z = 0;
          break;
        }
        case EGG.CRATE: {
          if (!buggy) { visible = false; break; }
          parent = buggy.model.crate;
          const i = e.slot, layer = Math.floor(i / 8), col = i % 4, row = Math.floor((i % 8) / 4);
          const rattle = Math.min(1, (buggy.load || 0) / 3) * 0.02;
          root.position.set((col - 1.5) * 0.29 + Math.sin(i * 7.1) * 0.02, 0.3 + layer * 0.2 + Math.sin(this.time * 40 + i) * rattle, (row - 0.5) * 0.36 + Math.cos(i * 3.3) * 0.02);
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
          root.position.set(p[0], p[1], p[2]);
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
      root.visible = visible;
      if (visible) root.getWorldPosition(v.pos);
      v.state = e.state;
    }
  }

  update(dt, alpha) {
    this.time += dt;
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
  /** World position of a player's name-tag anchor. */
  tagPos(id, out) {
    const v = this.players.get(id);
    if (!v || !v.model.root.visible) return null;
    return v.model.anchors.tag.getWorldPosition(out);
  }
  clear() {
    for (const v of this.players.values()) this.scene.remove(v.model.root);
    for (const v of this.vehicles.values()) this.scene.remove(v.model.root);
    for (const v of this.birds.values()) this._dropBird(v);
    for (const v of this.eggs.values()) v.model.root.removeFromParent();
    this.players.clear(); this.vehicles.clear(); this.birds.clear(); this.eggs.clear();
  }
}
export { _m };
