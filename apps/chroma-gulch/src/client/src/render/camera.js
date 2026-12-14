// Camera rigs. One object, several behaviours: an over-the-shoulder orbit on foot, a lazy
// chase cam for vehicles, the top-down showdown view, and slow cinematic orbits.
import * as THREE from 'three';
import { clamp, lerp, lerpAngle, damp, wrapAngle, angleDiff } from '../../../shared/math.js';

const _t = new THREE.Vector3(), _ray = new THREE.Raycaster(), _ndc = new THREE.Vector2(), _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), _hit = new THREE.Vector3();

export class CameraRig {
  constructor(engine, world, settings) {
    this.engine = engine; this.world = world; this.settings = settings;
    this.cam = engine.camera;
    this.mode = 'orbit';
    this.yaw = Math.PI; // direction the camera looks, game convention
    this.pitch = 0.32;
    this.dist = 6.2;
    this.zoom = 1;
    this.target = new THREE.Vector3();
    this.pos = new THREE.Vector3(0, 20, 40);
    this.freeLook = 0; // seconds since the player last steered the camera in chase mode
    this.trauma = 0;
    this.fov = settings.fov || 58;
    this.orbitT = 0;
    this.snap = true;
    this.center = null; // cinematic focus
    this.blockers = []; // x, y, z, radius of each big moving thing the boom must not pass through (set per frame)
    this.fovMul = 1; // photo mode zooms in
    this.topScale = 1; // the boss fight is fought from higher up
    this.topK = 1;
    this.lift = 0; // extra pitch that carries the boom over a slope behind the player
    this.shiftX = 0; // slide the picture sideways (fraction of the width) to make room for a panel
    this._shift = 0;
  }
  setMode(mode, opts = {}) {
    if (mode === this.mode && !opts.force) return;
    this.mode = mode;
    if (mode === 'top') { this.yaw = Math.PI; }
    if (opts.center) this.center = opts.center;
    if (opts.snap) this.snap = true;
    if (opts.yaw !== undefined) this.yaw = opts.yaw;
  }
  shake(amount) { this.trauma = Math.min(1, this.trauma + amount); }
  /** Yaw that "forward" on the stick means right now. */
  get moveYaw() { return this.yaw; }

  /**
   * @param f focus: { x, y, z, yaw, speed, vehicleYaw|null, kind: 'foot'|'buggy'|'horse'|'plane' }
   * @param look mouse/pad look delta { x, y, wheel }
   */
  update(dt, f, look) {
    const s = this.settings, world = this.world;
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    let fov = s.fov || 58;
    if (this.mode === 'orbit' || this.mode === 'chase') {
      this.yaw = wrapAngle(this.yaw - look.x);
      this.pitch = clamp(this.pitch + look.y, -0.35, 1.25);
      this.zoom = clamp(this.zoom + look.wheel * 0.1, 0.55, 1.9);
      const moved = Math.abs(look.x) + Math.abs(look.y) > 0.0005;
      this.freeLook = moved ? 0 : this.freeLook + dt;
      let dist = 7.0, height = 1.85;
      if (this.mode === 'chase') {
        dist = f.kind === 'plane' ? 15 : f.kind === 'horse' ? 7 : 8.2; height = f.kind === 'plane' ? 2.6 : 1.7;
        // settle back behind the vehicle once the player lets go of the mouse
        if (this.freeLook > 1.1 && Math.abs(f.speed) > 1.5 && f.vehicleYaw !== null && f.vehicleYaw !== undefined) {
          const want = f.speed < -0.5 && f.kind === 'buggy' ? f.vehicleYaw + Math.PI : f.vehicleYaw;
          this.yaw = wrapAngle(this.yaw + angleDiff(this.yaw, want) * damp(2.2, dt));
          this.pitch = lerp(this.pitch, f.kind === 'plane' ? 0.2 : 0.3, damp(1.2, dt));
        }
        fov += clamp(Math.abs(f.speed) * 0.75, 0, 13);
      }
      dist *= this.zoom;
      _t.set(f.x, f.y + height, f.z);
      if (this.snap) this.target.copy(_t); else this.target.lerp(_t, damp(this.mode === 'chase' ? 14 : 22, dt));
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      // a slope rising behind the player lifts the boom over it, rather than shoving the camera into their back
      let lift = 0;
      const c0 = Math.cos(this.pitch);
      for (let i = 2; i <= 6; i++) {
        const run = c0 * dist * (i / 6);
        const need = Math.atan2(world.heightAt(this.target.x - fx * run, this.target.z - fz * run) + 0.7 - this.target.y, run);
        if (need - this.pitch > lift) lift = need - this.pitch;
      }
      lift = Math.min(lift, 0.8);
      this.lift = this.snap ? lift : lerp(this.lift, lift, damp(lift > this.lift ? 14 : 2.5, dt));
      const pitch = Math.min(1.3, this.pitch + this.lift);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      // pull in if the ground or a wall is still in the way
      let k = 1;
      for (let i = 1; i <= 6; i++) {
        const u = i / 6, x = this.target.x - fx * cp * dist * u, z = this.target.z - fz * cp * dist * u, y = this.target.y + sp * dist * u;
        if (y < world.heightAt(x, z) + 0.35) { k = Math.max(0.18, (i - 1) / 6); break; }
      }
      if (this.mode === 'orbit' && world.sightBlocked(this.target.x, this.target.z, this.target.x - fx * cp * dist * k, this.target.z - fz * cp * dist * k)) {
        let lo = 0.12, hi = k;
        for (let i = 0; i < 5; i++) { const mid = (lo + hi) / 2; if (world.sightBlocked(this.target.x, this.target.z, this.target.x - fx * cp * dist * mid, this.target.z - fz * cp * dist * mid)) hi = mid; else lo = mid; }
        k = lo;
      }
      // a horse, the buggy or the plane standing on the boom: stop the camera this side of it
      if (this.mode === 'orbit') {
        const B = this.blockers, dx = -fx * cp, dy = sp, dz = -fz * cp; // unit vector, target to camera
        for (let i = 0; i < B.length; i += 4) {
          const ox = B[i] - this.target.x, oy = B[i + 1] - this.target.y, oz = B[i + 2] - this.target.z, r = B[i + 3];
          const along = ox * dx + oy * dy + oz * dz;
          if (along <= 0 || along - r >= dist * k) continue;
          const off2 = ox * ox + oy * oy + oz * oz - along * along;
          if (off2 >= r * r) continue;
          const enter = along - Math.sqrt(r * r - off2);
          if (enter < 1.4) continue; // it is right beside the player: no shorter boom fixes that
          k = Math.min(k, (enter - 0.3) / dist);
        }
      }
      this.dist = this.snap ? dist * k : lerp(this.dist, dist * k, damp(dist * k < this.dist ? 30 : 5, dt));
      const d = this.dist;
      this.pos.set(this.target.x - fx * cp * d, this.target.y + sp * d, this.target.z - fz * cp * d);
      const floor = world.heightAt(this.pos.x, this.pos.z) + 0.4;
      if (this.pos.y < floor) this.pos.y = floor;
    } else if (this.mode === 'top') {
      this.zoom = clamp(this.zoom + look.wheel * 0.08, 0.7, 1.45);
      this.topK = this.snap ? this.topScale : lerp(this.topK, this.topScale, damp(2.5, dt));
      const h = 18.5 * this.zoom * this.topK, back = 10 * this.zoom * this.topK;
      // look a little north of the player: the top of the screen belongs to the banner and the boss bar
      _t.set(f.x + (f.leadX || 0), f.y, f.z + (f.leadZ || 0) - 2.3 * this.zoom * this.topK);
      if (this.snap) this.target.copy(_t); else this.target.lerp(_t, damp(9, dt));
      this.pos.set(this.target.x, this.target.y + h, this.target.z + back);
      fov = 46;
    } else if (this.mode === 'camp' || this.mode === 'cine') {
      const c = this.center || f;
      this.orbitT += dt;
      const r = this.mode === 'camp' ? 9.2 : 16, hgt = this.mode === 'camp' ? 3.1 : 7;
      const a = this.yaw + Math.sin(this.orbitT * 0.11) * (this.mode === 'camp' ? 0.5 : 1.2) + (this.mode === 'cine' ? this.orbitT * 0.05 : 0);
      _t.set(c.x, (c.y ?? world.heightAt(c.x, c.z)) + 1.1, c.z);
      if (this.snap) this.target.copy(_t); else this.target.lerp(_t, damp(3, dt));
      const want = _hit.set(c.x - Math.sin(a) * r, _t.y + hgt, c.z - Math.cos(a) * r);
      if (this.snap) this.pos.copy(want); else this.pos.lerp(want, damp(2.5, dt));
      fov = this.mode === 'camp' ? 44 : 50;
    }
    this.snap = false;
    this.fov = lerp(this.fov, fov * this.fovMul, damp(this.fovMul < 1 ? 9 : 4, dt));
    this.engine.setFov(this.fov);
    const cam = this.cam;
    // sliding the picture is a lens shift: where the camera looks does not change
    this._shift = lerp(this._shift, this.shiftX, damp(3, dt));
    if (Math.abs(this._shift) > 0.002) { const w = this.engine.width, h = this.engine.height; cam.setViewOffset(w, h, -this._shift * w, 0, w, h); } else if (cam.view && cam.view.enabled) cam.clearViewOffset();
    cam.position.copy(this.pos);
    if (this.trauma > 0 && s.shake !== false) {
      const t = performance.now() * 0.001, k = this.trauma * this.trauma * 0.45;
      cam.position.x += Math.sin(t * 61) * k; cam.position.y += Math.sin(t * 73 + 1.3) * k; cam.position.z += Math.sin(t * 67 + 2.1) * k;
    }
    cam.lookAt(this.target);
  }
  /** The ground under the crosshair: march the view ray until it dips below the terrain. */
  aimPoint(out, max = 60) {
    const cam = this.cam, world = this.world;
    cam.getWorldDirection(_hit);
    const dx = _hit.x, dy = _hit.y, dz = _hit.z;
    let x = cam.position.x, y = cam.position.y, z = cam.position.z;
    for (let d = 0; d < max + this.dist; d += 1.25) {
      x += dx * 1.25; y += dy * 1.25; z += dz * 1.25;
      if (y <= world.heightAt(x, z)) break;
    }
    out.x = x; out.z = z;
    return out;
  }
  /** Where the mouse points on the ground (top-down aiming). */
  groundPoint(mx, my, y, out) {
    _ndc.set((mx / this.engine.width) * 2 - 1, -(my / this.engine.height) * 2 + 1);
    _ray.setFromCamera(_ndc, this.cam);
    _plane.constant = -y;
    if (!_ray.ray.intersectPlane(_plane, _hit)) return null;
    out.x = _hit.x; out.z = _hit.z;
    return out;
  }
}
export { lerpAngle };
