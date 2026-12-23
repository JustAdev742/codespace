import { Group, Matrix4, Quaternion, Vector3, Euler } from 'three/webgpu';
import { BALANCE } from '../config/balance.ts';
import { clamp01, lerp, wrapAngle } from '../core/math.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { Sim } from '../sim/sim.ts';
import { GROUND, YARD } from '../sim/yard.ts';
import type { YardMode } from '../sim/yardMode.ts';
import { easeOutBack } from './fighterAnim.ts';
import { PAPER, mixRgb, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import { ALL, PaperMesh } from './paperMesh.ts';
import type { P3 } from './paperMesh.ts';
import type { PaperWorld } from './paper.ts';
import { RigBatch } from './rig.ts';

const m0 = new Matrix4(), m1 = new Matrix4(), q = new Quaternion(), e = new Euler(0, 0, 0, 'YXZ'), v = new Vector3(), one = new Vector3(1, 1, 1);
const place = (out: Matrix4, x: number, y: number, z: number, yaw = 0, pitch = 0, roll = 0, s = 1): Matrix4 =>
  out.compose(v.set(x, y, z), q.setFromEuler(e.set(pitch, yaw, roll)), one.set(s, s, s));

/** A ring target in two halves, hinged across the middle so it can fold shut. */
function target(): PaperMesh {
  const m = new PaperMesh();
  const n = 20;
  const bands: Array<[number, number, Rgb]> = [[0, 0.2, PAPER.coral], [0.2, 0.32, PAPER.milk], [0.32, 0.44, PAPER.slate], [0.44, 0.55, PAPER.milk]];
  const p = (r: number, i: number, z: number): P3 => { const a = (i / n) * Math.PI * 2; return [Math.cos(a) * r, Math.sin(a) * r, z]; };
  for (const [part, i0, i1] of [[1, n / 2, n], [2, 0, n / 2]] as const) {
    m.currentPart = part;
    for (let i = i0; i < i1; i++) {
      bands.forEach(([a, b, c], k) => {
        const z = 0.012 + (k % 2 ? 0 : 0.004);
        if (a === 0) m.tri([0, 0, z], p(b, i, z), p(b, i + 1, z), c, 2);
        else m.quad(p(b, i, z), p(b, i + 1, z), p(a, i + 1, z), p(a, i, z), c);
      });
      m.tri([0, 0, -0.012], p(0.55, i + 1, -0.012), p(0.55, i, -0.012), PAPER.oat, ALL);
      m.quad(p(0.55, i, -0.012), p(0.55, i + 1, -0.012), p(0.55, i + 1, 0.012), p(0.55, i, 0.012), PAPER.oat);
    }
  }
  // Drawn one unit tall and stretched down to the ground.
  m.currentPart = 0;
  m.tube([{ y: -1, rx: 0.045 }, { y: 0, rx: 0.035 }], 5, (_, i) => shade(PAPER.umber, i % 2 ? 1.05 : 0.95), {}, false);
  return m;
}

/** A standing hoop of pleated paper with chevrons pointing the way through. */
function gate(): PaperMesh {
  const m = new PaperMesh();
  const n = 40, r = 1.75;
  m.currentSlot = 1;
  for (let i = 0; i < n; i++) {
    const at = (k: number, rr: number, z: number): P3 => { const a = (k / n) * Math.PI * 2; return [Math.cos(a) * rr, Math.sin(a) * rr, z]; };
    const z0 = i % 2 ? 0.07 : -0.07, z1 = -z0;
    const c: Rgb = i % 2 ? [1, 1, 1] : [0.88, 0.88, 0.88];
    m.quad(at(i, r - 0.17, z0), at(i, r + 0.17, z0), at(i + 1, r + 0.17, z1), at(i + 1, r - 0.17, z1), c, { thin: 0.7 }, true);
    m.quad(at(i + 1, r - 0.17, z1), at(i + 1, r + 0.17, z1), at(i, r + 0.17, z0), at(i, r - 0.17, z0), c, { thin: 0.7 }, true);
  }
  m.currentSlot = 2;
  for (const s of [-1, 0, 1]) {
    const x = s * 0.42, y = 2.3 - Math.abs(s) * 0.12;
    const a: P3 = [x - 0.16, y + 0.17, 0], b: P3 = [x + 0.16, y + 0.17, 0], c: P3 = [x, y - 0.15, 0];
    m.tri(a, c, b, [1, 1, 1], ALL, { thin: 0.6 }).tri(a, b, c, [0.92, 0.92, 0.92], ALL, { thin: 0.6 });
  }
  return m;
}

/** A folded arrow that hovers over things you can use. */
function pin(): PaperMesh {
  const m = new PaperMesh();
  const top = 0.34, w = 0.17;
  const c: P3[] = [[-w, top, -w], [w, top, -w], [w, top, w], [-w, top, w]];
  for (let i = 0; i < 4; i++) {
    const a = c[i]!, b = c[(i + 1) % 4]!;
    m.tri(b, a, [0, 0, 0], shade(PAPER.coral, i % 2 ? 1.04 : 0.9), ALL, { thin: 0.4 });
    m.tri(a, b, [0, top + 0.1, 0], shade(PAPER.milk, i % 2 ? 1 : 0.92));
  }
  return m;
}

/** How far a blotter's circle has opened, 0-1: it spreads quickly and closes in its last moments. */
export const blotSize = (left: number): number => clamp01((BALANCE.blotter.life - left) / 0.3 + 0.15) * clamp01(left / 0.45);

function blob(): PaperMesh {
  const m = new PaperMesh();
  m.tube([{ y: -0.2, rx: 0.02 }, { y: -0.09, rx: 0.09 }, { y: 0.03, rx: 0.13 }, { y: 0.11, rx: 0.09 }, { y: 0.14, rx: 0.01 }], 6, (r, i) => shade(r > 1 ? PAPER.coral : PAPER.butter, i % 2 ? 1.06 : 0.94), { gloss: 0.8, glow: 0.4, thin: 0.4 });
  return m;
}

/** A weather vane: a paper swallow-tail that points where the wind is going, and a small flag for where it will go next. */
function vane(): PaperMesh {
  const m = new PaperMesh(), t: P3 = [0, 0, -1.25];
  m.currentPart = 0;
  m.tube([{ y: 0.95, rx: 0.05 }, { y: 3.3, rx: 0.035 }], 6, (_, i) => shade(PAPER.umber, i % 2 ? 1.05 : 0.95), {}, false);
  m.currentPart = 1;
  for (const s of [-1, 1]) {
    const w = s * 0.42;
    const put = (a: P3, b: P3, c: P3, top: Rgb): void => { m.sheet(s < 0 ? [a, b, c] : [c, b, a], top, shade(top, 0.86), { thin: 0.5 }); };
    put(t, [w, 0.1, -0.35], [0, 0.02, -0.5], PAPER.coral);
    put([0, 0.02, -0.5], [s * 0.1, 0.05, 0.6], [0, 0, 0.6], PAPER.milk);
    put([0, 0, 0.55], [s * 0.42, 0.12, 1.15], [0, 0.02, 0.85], PAPER.salmon);
  }
  m.currentPart = 2;
  m.sheet([[0, 0, -0.85], [-0.2, 0.05, -0.3], [0, 0, -0.42], [0.2, 0.05, -0.3]], PAPER.butter, PAPER.butter, { thin: 0.5 });
  return m;
}

/** A sheet of blotting paper with pinked edges, and the stain that grows in it. */
function blotter(): PaperMesh {
  const m = new PaperMesh(), W = 0.95, H = 0.68, rim: P3[] = [];
  const side = (x0: number, z0: number, x1: number, z1: number, n: number): void => {
    for (let i = 0; i < n; i++) { const t = i / n, k = i % 2 ? 0.94 : 1; rim.push([lerp(x0, x1, t) * k, 0.03, lerp(z0, z1, t) * k]); }
  };
  side(-W, -H, -W, H, 10); side(-W, H, W, H, 14); side(W, H, W, -H, 10); side(W, -H, -W, -H, 14);
  m.currentSlot = 1;
  rim.forEach((p, i) => m.tri([0, 0.05, 0], p, rim[(i + 1) % rim.length]!, [1, 1, 1], 2, { thin: 0.2 }));
  m.currentSlot = 2;
  const n = 26, blob = (i: number): P3 => { const a = (i / n) * Math.PI * 2, r = 0.42 + 0.1 * Math.sin(a * 3 + 1) + 0.07 * Math.sin(a * 7); return [Math.sin(a) * r * 1.3, 0.056, Math.cos(a) * r]; };
  for (let i = 0; i < n; i++) m.tri([0, 0.062, 0], blob(i), blob((i + 1) % n), [1, 1, 1], 0);
  return m;
}

function inkWall(): PaperMesh {
  const m = new PaperMesh(), n = 48;
  const at = (i: number, y: number): P3 => { const a = (i / n) * Math.PI * 2, r = 1 + (i % 2 ? 0.012 : -0.012); return [Math.sin(a) * r, y, Math.cos(a) * r]; };
  // Seen from inside only.
  for (let i = 0; i < n; i++) {
    const c = shade(mixRgb(PAPER.ink, PAPER.slate, 0.22), i % 2 ? 1.12 : 0.82);
    m.tri(at(i + 1, 0), at(i, 0), at(i, 1), c, 0).tri(at(i + 1, 0), at(i, 1), at(i + 1, 1), c, 0);
  }
  return m;
}

/** The moving furniture of the Proof Yard. */
export class YardProps {
  readonly group = new Group();
  private readonly targets: RigBatch;
  private readonly gates: RigBatch;
  private readonly pins: RigBatch;
  private readonly blobs: RigBatch;
  private readonly vanes: RigBatch;
  private readonly blots: RigBatch;
  private readonly walls: RigBatch;
  private point = 0;
  private clock = 0;
  private ringGlow = 0;
  private readonly open: number[] = YARD.gates.map(() => 1);
  private readonly glow: number[] = YARD.gates.map(() => 0);

  constructor(world: PaperWorld) {
    this.targets = new RigBatch(world, target(), 3, YARD.discs.length, { creaseWidth: 0.004 });
    this.gates = new RigBatch(world, gate(), 1, YARD.gates.length + 1, { creaseWidth: 0.008 });
    this.pins = new RigBatch(world, pin(), 1, 12, { creaseWidth: 0.005 });
    this.blobs = new RigBatch(world, blob(), 1, 24, { creaseWidth: 0.003 });
    this.group.add(this.targets.mesh, this.gates.mesh, this.pins.mesh, this.blobs.mesh);
    this.vanes = new RigBatch(world, vane(), 3, 1, { creaseWidth: 0.005 });
    this.blots = new RigBatch(world, blotter(), 1, 12, { creaseWidth: 0.004, wicks: false });
    this.walls = new RigBatch(world, inkWall(), 1, 4, { creaseWidth: 0.012, wicks: false });
    this.walls.mesh.castShadow = false;
    this.group.add(this.vanes.mesh, this.blots.mesh, this.walls.mesh);
  }

  update(sim: Sim, mode: YardMode, player: Fighter, alpha: number, dt: number): void {
    this.clock += dt;
    const t = this.clock;

    sim.discs.forEach((d, i) => {
      const k = d.up ? easeOutBack(clamp01(d.t / 0.2), 2.4) : 1 - clamp01(d.t / 0.16) ** 2;
      const wobble = d.up ? Math.sin(d.t * 24) * 0.12 * Math.exp(-d.t * 5) : 0;
      const top = d.y - 0.05;
      m0.makeScale(1, top - GROUND + 0.2, 1).setPosition(d.x, top, d.z - 0.05);
      this.targets.setPart(i, 0, m0);
      // Shut: the top half lies on the bottom half and both hang edge-on.
      place(m0, d.x, d.y, d.z, 0, (1 - k) * 1.5 + wobble);
      this.targets.setPart(i, 1, m0);
      this.targets.setPart(i, 2, m1.multiplyMatrices(m0, place(new Matrix4(), 0, 0, 0.0, 0, (1 - k) * 3.05)));
      this.targets.setMisc(i, 1, 0);
    });
    this.targets.commit(sim.discs.length);

    const course = mode.course;
    YARD.gates.forEach((g, i) => {
      const next = course.running ? i === course.gate : i === 0;
      const passed = course.running && i < course.gate && !(i === 0 && course.time > 2);
      this.open[i] = lerp(this.open[i]!, passed ? 0.12 : 1, 1 - Math.exp(-9 * dt));
      this.glow[i] = lerp(this.glow[i]!, next ? 1 : 0, 1 - Math.exp(-10 * dt));
      const on = this.glow[i]!;
      const s = this.open[i]! * (1 + Math.sin(t * 4.2) * 0.025 * on) * (i === 5 ? 1.3 : 1);
      this.gates.setPart(i, 0, place(m0, g.x, GROUND + g.h + 1.55 * (i === 5 ? 1.25 : 1), g.z, g.yaw, 0, Math.sin(t * 0.7 + i) * 0.03, s));
      this.gates.setSlot(i, 1, mixRgb(PAPER.mist, i === 0 && !course.running ? PAPER.butter : PAPER.coral, on));
      this.gates.setSlot(i, 2, mixRgb(PAPER.milk, PAPER.slate, on));
      this.gates.setMisc(i, 1, on * 0.06 * (1 + Math.sin(t * 4.2)));
    });
    // The high ring over the folding floor turns slowly, and lights up while somebody is climbing to it.
    const last = YARD.gates.length, r = YARD.ring, up = mode.climb.running;
    this.ringGlow = lerp(this.ringGlow, up ? 1 : 0, 1 - Math.exp(-10 * dt));
    this.gates.setPart(last, 0, place(m0, r.x, GROUND + r.h, r.z, t * 0.6, 0, 0, 0.9 + Math.sin(t * 4.2) * 0.025 * this.ringGlow));
    this.gates.setSlot(last, 1, mixRgb(PAPER.butter, PAPER.coral, this.ringGlow));
    this.gates.setSlot(last, 2, PAPER.milk);
    this.gates.setMisc(last, 1, this.ringGlow * 0.06 * (1 + Math.sin(t * 4.2)));
    this.gates.commit(last + 1);

    let n = 0;
    for (const it of mode.interactables) {
      const near = Math.hypot(player.pos.x - it.x, player.pos.z - it.z);
      const s = clamp01((near - 1.2) / 2) * clamp01((46 - near) / 6);
      if (s <= 0.01) continue;
      this.pins.setPart(n, 0, place(m0, it.x, it.y + 1.75 + Math.sin(t * 2.6 + n) * 0.09, it.z, t * 1.1, 0, 0, s));
      this.pins.setMisc(n, 1, 0);
      n++;
    }
    this.pins.commit(n);

    n = 0;
    for (const p of sim.projectiles) {
      if (p.weapon !== 'wax' || n >= this.blobs.capacity) continue;
      const yaw = Math.atan2(-p.vel.x, -p.vel.z), pitch = Math.atan2(p.vel.y, Math.hypot(p.vel.x, p.vel.z));
      const wob = 1 + Math.sin(p.life * 40) * 0.12;
      place(m0, lerp(p.prevPos.x, p.pos.x, alpha), lerp(p.prevPos.y, p.pos.y, alpha), lerp(p.prevPos.z, p.pos.z, alpha), yaw, pitch - Math.PI / 2, 0, 1.15);
      this.blobs.setPart(n, 0, m0.multiply(m1.makeScale(wob, 2 - wob, wob)));
      this.blobs.setMisc(n, 1, 0);
      n++;
    }
    this.blobs.commit(n);

    // The vane swings a little late and overshoots nothing: it is only paper on a pin.
    const w = sim.weather, stand = YARD.vaneStand, h = GROUND + 3.36, quiver = Math.sin(t * 7.3) * 0.05 + Math.sin(t * 3.1) * 0.06;
    this.point += wrapAngle(w.yaw - this.point) * (1 - Math.exp(-6 * dt));
    this.vanes.setPart(0, 0, place(m0, stand.x, GROUND, stand.z));
    this.vanes.setPart(0, 1, place(m0, stand.x, h, stand.z, this.point + quiver));
    if (w.next !== null && w.turnsIn > 0) this.vanes.setPart(0, 2, place(m0, stand.x, h + 0.35, stand.z, w.next, 0, 0, 1 + Math.sin(t * 8) * 0.12)); else this.vanes.hidePart(0, 2);
    this.vanes.setMisc(0, 1, 0);
    this.vanes.commit(1);

    n = 0;
    let walls = 0;
    const { ink } = sim, level = lerp(ink.prev, ink.level, alpha), life = BALANCE.blotter.life;
    for (const b of ink.blots) {
      if (n >= this.blots.capacity) break;
      const drunk = 1 - b.left / life, grow = blotSize(b.left);
      this.blots.setPart(n, 0, place(m0, b.x, b.y, b.z, b.id * 2.4, 0, 0, 0.3 + 0.7 * clamp01((life - b.left) / 0.16)));
      this.blots.setSlot(n, 1, mixRgb(PAPER.mist, PAPER.slate, drunk * 0.6));
      this.blots.setSlot(n, 2, mixRgb(PAPER.mist, PAPER.ink, clamp01(0.35 + drunk * 3)));
      this.blots.setMisc(n++, 1, 0);
      const deep = level - (b.y - 1.6);
      if (level > b.y - 1.4 && level < b.y + BALANCE.blotter.height && walls < this.walls.capacity && grow > 0.05) {
        this.walls.setPart(walls, 0, m0.makeScale(BALANCE.blotter.radius * grow, deep, BALANCE.blotter.radius * grow).setPosition(b.x, level - deep, b.z));
        this.walls.setMisc(walls++, 1, 0);
      }
    }
    this.blots.commit(n);
    this.walls.commit(walls);
  }
}
