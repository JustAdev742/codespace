// Cameras with weight. The chase camera is a mass on a spring behind the car, so it
// lags under acceleration, swings wide in a slide and shakes with the road.
import * as THREE from 'three';
import type { Vehicle, World } from 'shunt-physics';
import type { CarView } from '../gfx/car';

export type CameraMode = 'chase' | 'close' | 'bonnet' | 'driver' | 'wheel' | 'trackside' | 'orbit';
export const cameraModes: CameraMode[] = ['chase', 'close', 'bonnet', 'driver', 'wheel'];

export class CameraRig {
  mode: CameraMode = 'chase';
  /** Look at a point this far south of the car [m], and stand back to match, to show what drives beside it. */
  beside = 0;
  /** Mouse drag: orbit angles [rad] and zoom. */
  orbitYaw = 0.6; orbitPitch = 0.22; orbitZoom = 1;
  private pos = new THREE.Vector3(); private vel = new THREE.Vector3(); private heading = 0; private fresh = true;
  private shake = 0; private time = 0; private lookOffset = 0; private lookPitch = 0; private side = new THREE.Vector3(); private roll = 0;
  private fingers = new Map<number, { x: number; y: number }>(); private idle = 9;
  /** After a hard crash the chase camera walks round to where the damage is: seconds since the blow, how far it has got (0 to 1), to which side. */
  private since = Infinity; private walked = 0; private hand = 1;

  constructor(readonly camera: THREE.PerspectiveCamera, private world: World, canvas: HTMLElement) {
    // One finger or the mouse turns the view, two fingers bring it nearer. The distances are taken here: not every phone reports them.
    canvas.addEventListener('pointerdown', e => { this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); canvas.setPointerCapture(e.pointerId); });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(t, e => this.fingers.delete(e.pointerId));
    canvas.addEventListener('pointermove', e => {
      const f = this.fingers.get(e.pointerId); if (!f) return; this.idle = 0; const spread = () => { const [a, b] = [...this.fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); }, two = this.fingers.size === 2, was = two ? spread() : 0, dx = e.clientX - f.x, dy = e.clientY - f.y; f.x = e.clientX; f.y = e.clientY;
      if (two) { this.orbitZoom = Math.max(0.45, Math.min(4, (this.orbitZoom * Math.max(was, 20)) / Math.max(spread(), 20))); return; }
      if (this.mode === 'orbit') { this.orbitYaw -= dx * 0.006; this.orbitPitch = Math.max(-0.1, Math.min(1.45, this.orbitPitch + dy * 0.005)); }
      else { this.lookOffset -= dx * 0.006; this.lookPitch = Math.max(-0.2, Math.min(1.1, this.lookPitch + dy * 0.004)); }
    });
    canvas.addEventListener('wheel', e => { e.preventDefault(); this.orbitZoom = Math.max(0.45, Math.min(4, this.orbitZoom * Math.exp(e.deltaY * 0.001))); }, { passive: false });
  }
  cut(): void { this.fresh = true; this.lookOffset = this.lookPitch = this.walked = 0; this.since = Infinity; }
  next(): CameraMode { this.mode = cameraModes[(cameraModes.indexOf(this.mode) + 1) % cameraModes.length]; this.cut(); return this.mode; }
  /** A knock, in m/s of velocity change. */
  hit(dv: number): void { this.shake = Math.min(1.6, this.shake + dv * 0.16); }
  /** The car has crashed so hard that its driver will want to look at it. */
  wrecked(view: CarView): void {
    if (this.since < 8) return; const P = view.root.position, z = new THREE.Vector3(0, 0, 1).applyQuaternion(view.root.quaternion).setY(0).normalize(), eye = { x: P.x, y: P.y + 1.4, z: P.z };
    const room = (s: number) => this.world.raycast(eye, { x: P.x + z.x * 9 * s, y: P.y + 1.4, z: P.z + z.z * 9 * s })?.fraction ?? 1; this.hand = room(1) >= room(-1) ? 1 : -1; this.since = 0;      // to the side with more room
  }

  update(dt: number, view: CarView, lookBack: boolean): void {
    const v: Vehicle = view.vehicle, i = v.info, cam = this.camera, P = view.root.position, Q = view.root.quaternion, sp = Math.hypot(v.velocity.x, v.velocity.z);
    this.time += dt; this.idle += dt; this.shake *= Math.exp(-6 * dt); this.since += dt; if (this.since > 1.5 && sp > 3) this.since = Infinity;      // driving on
    const away = this.since > 0.15 && this.since < Infinity ? 1 : 0; this.walked += (away - this.walked) * (1 - Math.exp(-(away ? 2.2 : 4) * dt));
    if (!this.fingers.size && this.idle > 1.2 && this.mode !== 'orbit') { const k = Math.exp(-3.5 * dt); this.lookOffset *= k; this.lookPitch *= k; }
    const local = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(Q).add(P), fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(Q);
    const mid = local((i.boundsMin.x + i.boundsMax.x) / 2, i.height * 0.55, 0), behind = v.towing ? v.towing.info.length : 0, L = Math.max(i.length, 2.6) * (this.beside ? 1.45 : 1) + (this.mode === 'orbit' ? behind * 0.6 : 0); mid.z += this.beside; if (behind && this.mode === 'orbit') mid.addScaledVector(fwd, -behind * 0.4);
    let fov = 58, near = 0.12;

    if (this.mode === 'chase' || this.mode === 'close') {
      // Heading follows the car, pulled towards where it is actually going, so a slide shows its angle.
      const carYaw = Math.atan2(-fwd.z, fwd.x), goYaw = Math.atan2(-v.velocity.z, v.velocity.x), wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
      const drift = wrap(goYaw - carYaw), forwards = Math.abs(drift) < 2.2, want = sp > 3 && forwards ? carYaw + drift * Math.min(0.62, (sp - 3) * 0.08) : carYaw;
      if (this.fresh) this.heading = want; else this.heading += wrap(want - this.heading) * (1 - Math.exp(-dt * 6.5));
      const close = this.mode === 'close', dist = (close ? L * 0.92 + 0.6 : L * 1.18 + 1.3) * (1 + Math.min(sp, 70) * 0.0012) + behind * 1.05, hgt = ((close ? 0.95 : 1.28) + i.height * 0.42 + behind * 0.2) * (1 - 0.3 * this.walked), yaw = this.heading + this.hand * this.walked * 1.7 + this.lookOffset + (lookBack ? Math.PI : 0);
      const c = Math.cos(this.lookPitch), want3 = new THREE.Vector3(mid.x - Math.cos(yaw) * dist * c, mid.y + hgt * (1 - 0.3 * this.lookPitch) - i.height * 0.55 + Math.sin(this.lookPitch) * dist, mid.z + Math.sin(yaw) * dist * c);
      if (this.fresh || lookBack) { this.pos.copy(want3); this.vel.set(v.velocity.x, v.velocity.y, v.velocity.z); }
      // Critically damped spring towards the ideal spot, in a frame moving with the car.
      const w = close ? 13 : 10.5, n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n, target = new THREE.Vector3(v.velocity.x, v.velocity.y * 0.6, v.velocity.z);
      const start = want3.clone().addScaledVector(target, -dt);
      for (let k = 1; k <= n; ++k) { const goal = start.clone().lerp(want3, k / n); this.vel.addScaledVector(goal.sub(this.pos), w * w * h).addScaledVector(target.clone().sub(this.vel), Math.min(1, 2 * w * h)); this.pos.addScaledVector(this.vel, h); }
      const off = this.pos.clone().sub(want3), lim = 1.5; if (off.length() > lim) this.pos.copy(want3).addScaledVector(off.normalize(), lim);
      this.keepClear(mid);
      cam.position.copy(this.pos); const ahead = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)); cam.up.set(0, 1, 0);
      cam.lookAt(mid.clone().addScaledVector(ahead, (close ? 1.6 : 2.4) * (1 - this.walked)).addScaledVector(fwd, this.walked * i.length * 0.22).add(new THREE.Vector3(0, i.height * 0.22, 0)));
      this.roll += (v.acceleration.y * -0.0016 - this.roll) * (1 - Math.exp(-5 * dt)); cam.rotateZ(this.roll); fov = 54 + Math.min(17, sp * 0.26);
    } else if (this.mode === 'bonnet' || this.mode === 'driver' || this.mode === 'wheel') {
      const kart = i.height < 1; let at: THREE.Vector3;
      if (this.mode === 'bonnet') { at = local(-0.35 * (kart ? 0.6 : 1), i.height * (kart ? 1.05 : 0.86), 0); fov = 66; }
      else if (this.mode === 'driver') { at = local(-i.wheelbase * (kart ? 0.62 : 0.52), i.height * (kart ? 1.35 : 0.80), kart ? 0 : -i.width * 0.19); fov = 70; near = 0.05; }
      else { const w = v.info.wheel[1] ?? v.info.wheel[0]; at = local(w.position.x - 1.35, 0.62, w.position.z + 0.95); fov = 62; near = 0.05; }
      cam.position.copy(at); cam.quaternion.copy(Q).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2 + this.lookOffset + (lookBack ? Math.PI : 0)));
      if (this.mode === 'wheel') cam.rotateY(0.22); cam.rotateX(this.mode === 'wheel' ? -0.14 : -0.045 - this.lookPitch * 0.4);
    } else if (this.mode === 'orbit') {
      const d = (L * 1.25 + 1) * this.orbitZoom, c = Math.cos(this.orbitPitch); this.pos.set(mid.x + Math.cos(this.orbitYaw) * d * c, mid.y + Math.sin(this.orbitPitch) * d, mid.z + Math.sin(this.orbitYaw) * d * c); this.keepClear(mid);
      cam.up.set(0, 1, 0); cam.position.copy(this.pos); cam.lookAt(mid); fov = 42;
    } else {
      // Trackside: stand where the car will pass, pan with it, then move on.
      const d = mid.distanceTo(this.side); if (this.fresh || d > 62) { const dir = new THREE.Vector3(v.velocity.x, 0, v.velocity.z); if (dir.length() < 2) dir.copy(fwd).setY(0); const reach = Math.min(34, 9 + sp * 0.9); dir.normalize(); this.side.copy(mid).addScaledVector(dir, reach).add(new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(6.5)); const g = this.ground(this.side); this.side.y = g + 0.75; }
      this.pos.lerp(mid, this.fresh ? 1 : 1 - Math.exp(-12 * dt)); cam.up.set(0, 1, 0); cam.position.copy(this.side); cam.lookAt(this.pos); fov = Math.max(9, Math.min(52, (Math.atan((L * 1.25) / Math.max(d, 3)) * 2 * 180) / Math.PI)); near = 0.3;
    }
    // Shake: road roughness felt by the body plus whatever hit us.
    const rough = v.wheels.reduce((s, w) => s + (w.onGround ? { rumble: 0.35, gravel: 0.16, dirt: 0.12, grass: 0.10 }[w.surface as string] ?? 0 : 0), 0) / v.wheels.length, inside = this.mode === 'bonnet' || this.mode === 'driver' || this.mode === 'wheel';
    const s = this.shake * 0.05 + (this.mode === 'orbit' || this.mode === 'trackside' ? 0 : rough * Math.min(sp, 35) * 0.0011 + (inside ? 0 : Math.max(0, sp - 30) * 0.00006)), t = this.time * 31;
    if (s > 1e-5) { cam.rotateX(s * (Math.sin(t) + 0.6 * Math.sin(t * 1.73 + 1))); cam.rotateY(s * 0.7 * (Math.sin(t * 1.21 + 2) + 0.5 * Math.sin(t * 2.3))); }
    // The angles above are for a wide screen. On a narrow one they would show the car and nothing else, so the view opens up.
    if (cam.aspect < 1.3) fov = (Math.atan(Math.tan((fov * Math.PI) / 360) * (1.3 / cam.aspect) ** (this.mode === 'orbit' || this.mode === 'trackside' || this.beside ? 0.85 : 0.5)) * 360) / Math.PI;
    const f = this.fresh ? fov : cam.fov + (fov - cam.fov) * (1 - Math.exp(-5 * dt)); if (Math.abs(f - cam.fov) > 1e-3 || cam.near !== near) { cam.fov = f; cam.near = near; cam.updateProjectionMatrix(); }
    this.fresh = false;
  }
  private ground(p: THREE.Vector3): number { const h = this.world.raycast({ x: p.x, y: p.y + 30, z: p.z }, { x: p.x, y: p.y - 60, z: p.z }); return h ? h.point.y : p.y; }
  /** Stay above the ground and on this side of walls. */
  private keepClear(target: THREE.Vector3): void {
    const h = this.world.raycast(target, this.pos); if (h) this.pos.lerpVectors(target, this.pos, Math.max(0.15, h.fraction - 0.06)); const g = this.world.raycast({ x: this.pos.x, y: this.pos.y + 1.5, z: this.pos.z }, { x: this.pos.x, y: this.pos.y - 0.45, z: this.pos.z }); if (g) this.pos.y = Math.max(this.pos.y, g.point.y + 0.45);
  }
}
