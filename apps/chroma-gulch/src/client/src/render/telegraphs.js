// Everything that is painted on the ground to make a fight readable: the edge of the arena,
// the two piles the showdown is fought over, and the warning shapes of Don Gallo's attacks.
// The shapes hug the terrain (their vertices are dropped onto it every time they move), so a
// warning never disappears into a rise or floats over a dip.
import * as THREE from 'three';
import { PHASE } from '../../../shared/constants.js';
import { BOSS } from '../../../sim/boss.js';
import { clamp } from '../../../shared/math.js';

const LIFT = 0.14;

class GroundShape {
  constructor(scene, world, rows, cols, order = 3) {
    this.world = world; this.rows = rows; this.cols = cols;
    const n = (rows + 1) * (cols + 1);
    this.pos = new Float32Array(n * 3);
    const idx = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * (cols + 1) + c, b = a + 1, d = a + cols + 1, e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
    }
    const geo = new THREE.BufferGeometry();
    this.attr = new THREE.BufferAttribute(this.pos, 3); this.attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.attr); geo.setIndex(idx);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = order; this.mesh.visible = false;
    scene.add(this.mesh);
  }
  _put(i, x, z) { const p = this.pos, k = i * 3; p[k] = x; p[k + 1] = this.world.heightAt(x, z) + LIFT; p[k + 2] = z; }
  /** A disc, ring or wedge: radius r0..r1, game-yaw angle a0..a1 (0 faces +z). */
  polar(x, z, r0, r1, a0 = 0, a1 = Math.PI * 2) {
    const { rows, cols } = this;
    let i = 0;
    for (let r = 0; r <= rows; r++) {
      const rad = r0 + ((r1 - r0) * r) / rows;
      for (let c = 0; c <= cols; c++) { const a = a0 + ((a1 - a0) * c) / cols; this._put(i++, x + Math.sin(a) * rad, z + Math.cos(a) * rad); }
    }
    this.attr.needsUpdate = true;
    return this;
  }
  /** A straight lane starting at (x, z), `len` long along `ang`, `half` wide each side. */
  lane(x, z, ang, len, half) {
    const { rows, cols } = this, sx = Math.sin(ang), sz = Math.cos(ang);
    let i = 0;
    for (let r = 0; r <= rows; r++) {
      const along = (len * r) / rows;
      for (let c = 0; c <= cols; c++) { const side = -half + (2 * half * c) / cols; this._put(i++, x + sx * along + sz * side, z + sz * along - sx * side); }
    }
    this.attr.needsUpdate = true;
    return this;
  }
  style(color, opacity) { this.mat.color.setHex(color); this.mat.opacity = opacity; this.mesh.visible = opacity > 0.004; return this; }
  hide() { this.mesh.visible = false; }
}

const WARN = 0xffc23a, DANGER = 0xff4a2e, POSSE = 0x58d6b4, GANG = 0xff6a4a, GOLD = 0xffd65a;

export class Telegraphs {
  constructor(engine, world) {
    this.world = world;
    const sc = engine.scene;
    this.arena = new GroundShape(sc, world, 1, 72, 2);
    this.crate = new GroundShape(sc, world, 1, 28, 2);
    this.hoard = new GroundShape(sc, world, 1, 28, 2);
    this.holdP = new GroundShape(sc, world, 1, 36, 2);
    this.holdB = new GroundShape(sc, world, 1, 36, 2);
    // the boss: an outline of the whole danger area and a fill that grows as the blow winds up
    this.out = new GroundShape(sc, world, 8, 22, 3);
    this.fill = new GroundShape(sc, world, 8, 22, 4);
    this.glare = new GroundShape(sc, world, 14, 8, 3);
    this.t = 0; this._arenaKey = ''; this._act = '';
  }
  hideAll() { for (const s of [this.arena, this.crate, this.hoard, this.holdP, this.holdB, this.out, this.fill, this.glare]) s.hide(); this._arenaKey = ''; }

  /**
   * @param g the replicated game block (ph, sub, s)
   * @param ents the entity views (for where the buggy, the hoard and the boss stand)
   */
  update(dt, g, ents, nest) {
    this.t += dt;
    const s = g.s || {}, ph = g.ph, t = this.t;
    const fight = ph === PHASE.SHOWDOWN || (ph === PHASE.BOSS && g.sub !== 'sneak');
    // --- the ring ---
    const a = fight && s.arena ? s.arena : null;
    if (a) {
      const key = a.join(',');
      if (key !== this._arenaKey) { this._arenaKey = key; this.arena.polar(a[0], a[1], a[2] - 0.45, a[2] + 0.1); }
      this.arena.style(ph === PHASE.BOSS ? GOLD : 0xf1e0b4, 0.34 + Math.sin(t * 1.6) * 0.06);
    } else { this.arena.hide(); this._arenaKey = ''; }

    // --- the showdown's two piles ---
    if (ph === PHASE.SHOWDOWN && nest) {
      const bug = ents.vehicles.get(1);
      const need = s.target || 1;
      if (bug) {
        const x = bug.pos.x - Math.sin(bug.yaw) * 1.1, z = bug.pos.z - Math.cos(bug.yaw) * 1.1;
        const hot = (s.p || 0) >= need;
        this.crate.polar(x, z, 2.6, 3.0).style(POSSE, hot ? 0.75 : 0.42 + Math.sin(t * 3) * 0.08);
        if ((s.hp || 0) > 0.01) this.holdP.polar(x, z, 3.15, 3.75, 0, Math.PI * 2 * clamp(s.hp, 0, 1)).style(POSSE, 0.9); else this.holdP.hide();
      } else { this.crate.hide(); this.holdP.hide(); }
      const h = nest.hoard, hotB = (s.b || 0) >= need;
      this.hoard.polar(h.x, h.z, 2.6, 3.0).style(s.sat ? DANGER : GANG, hotB ? 0.75 : 0.42 + Math.sin(t * 3 + 1.5) * 0.08);
      if ((s.hb || 0) > 0.01) this.holdB.polar(h.x, h.z, 3.15, 3.75, 0, Math.PI * 2 * clamp(s.hb, 0, 1)).style(GANG, 0.9); else this.holdB.hide();
    } else { this.crate.hide(); this.hoard.hide(); this.holdP.hide(); this.holdB.hide(); }

    // --- Don Gallo ---
    const b = (ph === PHASE.BOSS || ph === PHASE.GETAWAY) ? s.boss : null;
    let boss = null;
    if (b) for (const v of ents.birds.values()) if (v.kind === 'boss') { boss = v; break; }
    if (!b || !boss) { this.out.hide(); this.fill.hide(); this.glare.hide(); this._act = ''; return; }
    const [act, prog, tx, tz, ang, , , , dur] = b;
    const bx = boss.pos.x, bz = boss.pos.z;
    const blink = 0.5 + 0.5 * Math.sin(t * 16);
    let glare = false;
    switch (act) {
      case 'peck': {
        const P = BOSS.PECK, r = P.range + 0.5;
        this.out.polar(bx, bz, 0.6, r, ang - P.arc / 2, ang + P.arc / 2).style(WARN, 0.26);
        this.fill.polar(bx, bz, 0.6, 0.6 + (r - 0.6) * prog, ang - P.arc / 2, ang + P.arc / 2).style(DANGER, 0.5);
        break;
      }
      case 'charge': {
        const C = BOSS.CHARGE, wind = dur > 0 ? C.wind / dur : 0.4, k = clamp(prog / wind, 0, 1);
        const sx = k < 1 ? bx : tx, sz = k < 1 ? bz : tz;
        this.out.lane(sx, sz, ang, C.len, C.hitR).style(k < 1 ? WARN : DANGER, k < 1 ? 0.2 + blink * 0.12 : 0.3);
        if (k < 1) this.fill.lane(sx, sz, ang, C.len * k, C.hitR).style(DANGER, 0.42); else this.fill.hide();
        break;
      }
      case 'slam': {
        const r = BOSS.SLAM.r;
        this.out.polar(tx, tz, 0, r).style(WARN, 0.22 + blink * 0.08);
        this.fill.polar(tx, tz, 0, r * prog).style(DANGER, 0.5);
        break;
      }
      case 'storm': {
        const S = BOSS.STORM, wind = dur > 0 ? S.wind / dur : 0.35, k = clamp(prog / wind, 0, 1);
        if (k < 1) { this.out.polar(bx, bz, 0.8, 4.2).style(WARN, 0.2 + blink * 0.1); this.fill.polar(bx, bz, 0.8, 0.8 + 3.4 * k).style(DANGER, 0.4); }
        else { this.out.hide(); this.fill.hide(); }
        break;
      }
      case 'roar': case 'crow': {
        const r = act === 'roar' ? 9 : 4.5;
        this.out.polar(bx, bz, 0.8, r).style(WARN, 0.16 + blink * 0.06);
        this.fill.polar(bx, bz, 0.8, 0.8 + (r - 0.8) * prog).style(act === 'roar' ? DANGER : WARN, 0.34);
        break;
      }
      case 'glare': {
        const G = BOSS.GLARE, wind = dur > 0 ? G.wind / dur : 0.2, warn = prog < wind;
        glare = true;
        this.out.hide(); this.fill.hide();
        this.glare.polar(bx, bz, 1.2, G.range, ang - G.half, ang + G.half).style(warn ? WARN : 0xfff6c0, warn ? 0.2 + blink * 0.2 : 0.5 + Math.sin(t * 30) * 0.06);
        break;
      }
      default: this.out.hide(); this.fill.hide(); break;
    }
    if (!glare) this.glare.hide();
    this._act = act;
  }
}
