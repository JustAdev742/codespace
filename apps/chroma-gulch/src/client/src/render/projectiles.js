// Things in flight: an Eyes' slingshot pea, a spitter's gob, Don Gallo's feathers. The server
// only says where each one started, how fast it goes and when it stops; the flight itself is
// drawn here. Remote entities are shown ~100 ms in the past, so a shot waits that long before
// it leaves the muzzle - otherwise it would appear to fly out of thin air ahead of its owner.
import * as THREE from 'three';

const DELAY = 0.1;
const KIND = {
  pea: { color: 0xfff1a8, r: 0.16, y: 1.0, glow: true, trail: 0xfff1a8 },
  spit: { color: 0xc8ee6a, r: 0.3, y: 1.05, glow: false, trail: 0x9cc24e, danger: 0.55 },
  feather: { color: 0xff5a3a, r: 0.26, y: 0.95, glow: false, trail: 0xffb347, long: true, danger: 0.6 },
};
// what can hurt you carries its own warning: a disc on the floor the size of what it hits
const DANGER = 0xff4a2e;

export class Projectiles {
  constructor(engine, world, fx) {
    this.world = world; this.fx = fx; this.scene = engine.scene;
    this.live = new Map();
    this.pool = [];
    this.ball = new THREE.SphereGeometry(1, 8, 6);
    this.quill = new THREE.ConeGeometry(0.55, 4.2, 5); this.quill.rotateX(Math.PI / 2);
    this.disc = new THREE.CircleGeometry(1, 16); this.disc.rotateX(-Math.PI / 2);
    this.discMat = new THREE.MeshBasicMaterial({ color: DANGER, transparent: true, opacity: 0.42, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.scale = 1; // fighters are drawn larger from the top-down camera; so is what they throw
    // one of each kind waits in the pool from the start, so the boot rehearsal compiles what draws them
    for (const kind of Object.keys(KIND)) { const v = this._view(kind); v.used = false; v.mesh.visible = false; }
  }
  _view(kind) {
    const k = KIND[kind] || KIND.pea;
    let v = this.pool.find((x) => x.kind === kind && !x.used);
    if (!v) {
      const mat = new THREE.MeshBasicMaterial({ color: k.color, fog: false });
      const mesh = new THREE.Mesh(k.long ? this.quill : this.ball, mat);
      mesh.scale.setScalar(k.r); mesh.frustumCulled = false;
      this.scene.add(mesh);
      let disc = null;
      if (k.danger) { disc = new THREE.Mesh(this.disc, this.discMat); disc.scale.setScalar(k.danger); disc.renderOrder = 3; disc.visible = false; this.scene.add(disc); }
      v = { kind, mesh, disc, used: false };
      this.pool.push(v);
    }
    v.used = true;
    return v;
  }
  /** `ev`: the server's `shot` event. */
  spawn(ev) {
    if (this.live.has(ev.n)) return;
    const v = this._view(ev.k);
    v.mesh.visible = false; if (v.disc) v.disc.visible = false;
    v.mesh.rotation.y = Math.atan2(ev.vx, ev.vz);
    this.live.set(ev.n, { v, k: KIND[ev.k] || KIND.pea, x: ev.x, z: ev.z, vx: ev.vx, vz: ev.vz, ttl: ev.ttl, age: -DELAY, stop: -1, hx: 0, hz: 0, puff: 0 });
  }
  /** `ev`: the server's `shotHit`. `go` means it punched through and keeps flying. */
  hit(ev) {
    const p = this.live.get(ev.n);
    const k = p ? p.k : KIND.pea;
    const x = ev.x, z = ev.z, y = this.world.heightAt(x, z) + k.y;
    // the puff is held back the same 100 ms the flight is, so it lands with the picture
    setTimeout(() => {
      this.fx.burst(ev.w === 'wall' ? 'spark' : k === KIND.spit ? 'spit' : 'hit', x, y, z, { n: ev.w === 'wall' ? 5 : 7 });
    }, DELAY * 1000);
    if (p && !ev.go) { p.stop = p.age + DELAY; p.hx = x; p.hz = z; }
  }
  clear() { for (const p of this.live.values()) this._free(p); this.live.clear(); }
  _free(p) { p.v.mesh.visible = false; if (p.v.disc) p.v.disc.visible = false; p.v.used = false; }
  update(dt, timeScale = 1) {
    const sdt = dt * timeScale;
    for (const [n, p] of this.live) {
      p.age += sdt;
      if (p.age < 0) continue;
      if (p.age >= p.ttl || (p.stop >= 0 && p.age >= p.stop)) { this._free(p); this.live.delete(n); continue; }
      const x = p.x + p.vx * p.age, z = p.z + p.vz * p.age, gy = this.world.heightAt(x, z), y = gy + p.k.y * this.scale;
      const m = p.v.mesh;
      m.visible = true; m.position.set(x, y, z); m.scale.setScalar(p.k.r * this.scale);
      if (p.v.disc) { p.v.disc.visible = true; p.v.disc.position.set(x, gy + 0.08, z); }
      p.puff -= dt;
      if (p.puff <= 0) {
        p.puff = p.k.long ? 0.05 : 0.035;
        this.fx.burst(p.k === KIND.spit ? 'spit' : 'spark', x, y, z, { n: 1, color: p.k.trail, scale: p.k.long ? 0.8 : 0.55 });
      }
    }
  }
}
