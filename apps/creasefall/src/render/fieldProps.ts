import { Group, Matrix4, Quaternion, Vector3, Euler } from 'three/webgpu';
import { BALANCE, DT } from '../config/balance.ts';
import type { WeaponId } from '../config/balance.ts';
import { clamp01, lerp } from '../core/math.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { Item } from '../sim/loot.ts';
import type { Sim } from '../sim/sim.ts';
import type { GadgetId } from '../sim/types.ts';
import { easeOutBack } from './fighterAnim.ts';
import { STOCK_TONES } from './folds.ts';
import { PAPER, mixRgb, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import { PaperMesh } from './paperMesh.ts';
import type { P3 } from './paperMesh.ts';
import type { PaperWorld } from './paper.ts';
import { RigBatch } from './rig.ts';
import { STOCKS } from './weaponModels.ts';

const m0 = new Matrix4(), m1 = new Matrix4(), q = new Quaternion(), e = new Euler(0, 0, 0, 'YXZ'), v = new Vector3(), one = new Vector3(1, 1, 1);
const place = (out: Matrix4, x: number, y: number, z: number, yaw = 0, pitch = 0, roll = 0, s = 1): Matrix4 =>
  out.compose(v.set(x, y, z), q.setFromEuler(e.set(pitch, yaw, roll)), one.set(s, s, s));

/** How far off loot is drawn. It shrinks to nothing over the last metres instead of vanishing. */
const SEEN = 78;
const SEALED = 170;

/** How far a blotter's circle has opened, 0-1: it spreads quickly and closes in its last moments. */
export const blotSize = (left: number): number => clamp01((BALANCE.blotter.life - left) / 0.3 + 0.15) * clamp01(left / 0.45);

function blob(): PaperMesh {
  const m = new PaperMesh();
  m.tube([{ y: -0.2, rx: 0.02 }, { y: -0.09, rx: 0.09 }, { y: 0.03, rx: 0.13 }, { y: 0.11, rx: 0.09 }, { y: 0.14, rx: 0.01 }], 6, (r, i) => shade(r > 1 ? PAPER.coral : PAPER.butter, i % 2 ? 1.06 : 0.94), { gloss: 0.8, glow: 0.4, thin: 0.4 });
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

/** The things that lie about, each a part of one shape so that all of them share a draw call. */
const Thing = { rest: 0, refill: 1, sheets: 2, sleeve: 3, paste: 4, fan: 5, blotter: 6, decoy: 7, ribbon: 8 } as const;
const THINGS = 9;
const GADGET_PART: Record<GadgetId, number> = { fan: Thing.fan, blotter: Thing.blotter, decoy: Thing.decoy, ribbon: Thing.ribbon };
/** Every kind of round has its own band, matched on the label in the corner of the screen. */
const ROUND: Record<WeaponId, Rgb> = { band: PAPER.brick, stapler: PAPER.foil, punch: PAPER.coral, compass: PAPER.slate, wax: PAPER.butter };

function things(): PaperMesh {
  const m = new PaperMesh(), g = (k: number): Rgb => [k, k, k];
  // A pleated rosette everything rests on. For weapons it takes the colour of their paper.
  m.currentPart = Thing.rest;
  m.currentSlot = 1;
  const n = 24, rim = (i: number, r: number): P3 => { const a = (i / n) * Math.PI * 2; return [Math.sin(a) * r, i % 2 ? 0.075 : 0.02, Math.cos(a) * r]; };
  for (let i = 0; i < n; i++) {
    m.tri([0, 0.03, 0], rim(i, 0.4), rim(i + 1, 0.4), g(i % 2 ? 1 : 0.86), 2);
    m.currentSlot = 0;
    m.quad(rim(i, 0.4), rim(i, 0.47), rim(i + 1, 0.47), rim(i + 1, 0.4), shade(PAPER.milk, i % 2 ? 1 : 0.9));
    m.currentSlot = 1;
  }
  m.currentSlot = 0;

  m.currentPart = Thing.refill;
  m.box(0, 0.13, 0, 0.34, 0.24, 0.2, PAPER.kraft);
  m.currentSlot = 2; m.box(0, 0.13, 0, 0.35, 0.1, 0.21, g(1)); m.currentSlot = 0;
  for (const s of [-1, 0, 1]) m.box(s * 0.1, 0.29, 0, 0.055, 0.1, 0.055, s ? PAPER.slate : PAPER.ink);

  m.currentPart = Thing.sheets;
  m.currentSlot = 2;
  for (let i = 0; i < 5; i++) m.at(0, 0.03 + i * 0.055, 0, i % 2 ? 0.07 : -0.05, () => m.box(0, 0, 0, 0.46, 0.05, 0.34, g(i % 2 ? 0.92 : 1)));
  m.currentSlot = 0;
  m.box(0, 0.145, 0, 0.1, 0.29, 0.37, PAPER.brick);

  // A clear sleeve with a stiff edge, standing on its corner.
  m.currentPart = Thing.sleeve;
  m.currentSlot = 2;
  m.at(0, 0.32, 0, 0, () => {
    m.sheet([[-0.17, -0.27, 0.02], [0.17, -0.27, 0.02], [0.17, 0.27, 0.02], [-0.17, 0.27, 0.02]], g(1), g(0.86), { thin: 0.7, gloss: 1 });
    m.sheet([[0.17, -0.27, -0.02], [-0.17, -0.27, -0.02], [-0.17, 0.27, -0.02], [0.17, 0.27, -0.02]], g(1), g(0.86), { thin: 0.7, gloss: 1 });
    m.currentSlot = 0;
    m.box(0, 0.29, 0, 0.38, 0.05, 0.07, PAPER.milk); m.box(-0.19, 0, 0, 0.03, 0.56, 0.05, PAPER.milk); m.box(0.19, 0, 0, 0.03, 0.56, 0.05, PAPER.milk);
  });

  m.currentPart = Thing.paste;
  m.tube([{ y: 0, rx: 0.13 }, { y: 0.34, rx: 0.12 }, { y: 0.4, rx: 0.05 }], 8, (r, i) => shade(r === 0 ? PAPER.milk : PAPER.coral, i % 2 ? 1.02 : 0.93), { gloss: 0.3 }, true);
  m.tube([{ y: 0.4, rx: 0.06 }, { y: 0.5, rx: 0.05 }, { y: 0.51, rx: 0.01 }], 6, () => PAPER.slate, {}, false);
  m.box(0, 0.17, 0.122, 0.055, 0.17, 0.02, PAPER.brick); m.box(0, 0.17, 0.124, 0.17, 0.055, 0.02, PAPER.brick);

  m.currentPart = Thing.fan;
  for (let i = 0; i < 14; i++) {
    const p = (k: number, r: number): P3 => { const a = -1.15 + (k / 14) * 2.3; return [Math.sin(a) * r, 0.06 + Math.cos(a) * r, k % 2 ? 0.03 : -0.03]; };
    m.sheet([p(i, 0.42), p(i + 1, 0.42), p(i + 1, 0.12), p(i, 0.12)], shade(PAPER.milk, i % 2 ? 1 : 0.9), shade(PAPER.milk, 0.86), { thin: 0.5 });
    m.sheet([p(i, 0.55), p(i + 1, 0.55), p(i + 1, 0.42), p(i, 0.42)], shade(PAPER.coral, i % 2 ? 1 : 0.9), shade(PAPER.coral, 0.86), { thin: 0.5 });
  }
  m.box(0, 0.05, 0, 0.05, 0.16, 0.05, PAPER.umber);

  m.currentPart = Thing.blotter;
  m.at(0, 0.24, 0, 0, () => m.tube([{ y: -0.2, rx: 0.13 }, { y: 0.2, rx: 0.13 }], 9, (_, i) => shade(PAPER.salmon, i % 2 ? 1.03 : 0.92)));
  m.box(0, 0.24, 0, 0.29, 0.07, 0.29, PAPER.slate);

  m.currentPart = Thing.decoy;
  for (const s of [-1, 1]) m.sheet(s < 0 ? [[0, 0.52, 0], [-0.2, 0.05, 0.05], [0, 0.12, 0.1]] : [[0, 0.52, 0], [0, 0.12, 0.1], [0.2, 0.05, 0.05]], shade(PAPER.milk, s < 0 ? 1 : 0.9), PAPER.oat, { thin: 0.4 });
  m.sheet([[0, 0.52, 0], [0.2, 0.05, 0.05], [0, 0.1, -0.08]], PAPER.oat, PAPER.oat); m.sheet([[0, 0.52, 0], [0, 0.1, -0.08], [-0.2, 0.05, 0.05]], PAPER.oat, PAPER.oat);
  m.at(0, 0.6, 0, Math.PI / 4, () => m.box(0, 0, 0, 0.15, 0.15, 0.15, PAPER.coral));

  m.currentPart = Thing.ribbon;
  m.at(0, 0.24, 0, 0, () => { m.push(new Matrix4().makeRotationZ(Math.PI / 2)); m.tube([{ y: -0.1, rx: 0.2 }, { y: 0.1, rx: 0.2 }], 10, (_, i) => shade(PAPER.brick, i % 2 ? 1.08 : 0.9)); m.tube([{ y: -0.12, rx: 0.08 }, { y: 0.12, rx: 0.08 }], 6, () => PAPER.milk); m.pop(); });
  m.sheet([[-0.09, 0.05, 0.16], [0.09, 0.05, 0.16], [0.09, 0.02, 0.42], [0, 0.04, 0.36], [-0.09, 0.02, 0.42]], PAPER.coral, PAPER.brick, { thin: 0.5 });
  return m;
}

/** A large sealed envelope leaning on its own fold. Part 1 is the flap, part 2 the wax on it. */
function envelope(): PaperMesh {
  const m = new PaperMesh(), w = 0.78, h = 1.02, back = shade(PAPER.oat, 0.94), lit = { glow: 0.16 };
  m.currentPart = 0;
  const lo = (s: number, z = 0): P3 => [s * w, 0, z], hi = (s: number, z = 0): P3 => [s * w, h, z], mid: P3 = [0, h * 0.46, 0.085];
  m.sheet([lo(1), lo(-1), hi(-1), hi(1)], PAPER.kraft, PAPER.oat);
  m.tri(lo(-1, 0.04), mid, hi(-1, 0.03), PAPER.milk, 7, lit).tri(lo(1, 0.04), hi(1, 0.03), mid, shade(PAPER.milk, 0.95), 7, lit).tri(lo(-1, 0.05), lo(1, 0.05), [0, h * 0.6, 0.09], PAPER.cream, 7, lit);
  m.quad(lo(-1), lo(-1, 0.05), hi(-1, 0.03), hi(-1), back).quad(lo(1, 0.05), lo(1), hi(1), hi(1, 0.03), back).quad(lo(1), lo(1, 0.05), lo(-1, 0.05), lo(-1), back);
  // The strut it leans on.
  m.sheet([[-0.2, h * 0.62, -0.01], [0.2, h * 0.62, -0.01], [0.26, 0, -0.42], [-0.26, 0, -0.42]], PAPER.kraft, PAPER.umber);
  m.box(0.52, 0.8, -0.012, 0.2, 0.24, 0.012, PAPER.coral);
  // Hinged at the top edge, which is its origin; closed it hangs down the front.
  m.currentPart = 1;
  m.sheet([[-w, 0, 0], [0, -h * 0.66, 0.05], [w, 0, 0]], PAPER.salmon, PAPER.coral, { thin: 0.4, glow: 0.16 });
  m.currentPart = 2;
  m.push(new Matrix4().makeRotationX(Math.PI / 2));
  m.tube([{ y: 0, rx: 0.17 }, { y: 0.045, rx: 0.15 }, { y: 0.05, rx: 0.1 }, { y: 0.035, rx: 0.01 }], 11, (r, i) => shade(PAPER.brick, (r > 1 ? 1.25 : 1) + (i % 2 ? 0.08 : -0.06)), { gloss: 0.8, glow: 0.12 }, false);
  m.pop();
  return m;
}

export interface Dry { x: number; z: number; r: number; /** Bottom of the wall of ink around it. */ floor: number; d: number }
export interface LooseWeapon { id: WeaponId; rarity: number; at: Matrix4; fade: number }

/** Everything on the ground that belongs to the rules and not to the scenery, in the yard and on the island. */
export class FieldProps {
  readonly group = new Group();
  /** Circles without ink, filled in by whoever knows how high it stands. */
  readonly dry: Dry[] = [];
  /** Weapons lying about, drawn together with the ones in people's hands. */
  readonly weapons: LooseWeapon[] = [];
  private readonly blobs: RigBatch;
  private readonly blots: RigBatch;
  private readonly walls: RigBatch;
  private readonly things: RigBatch;
  private readonly envelopes: RigBatch;
  private readonly pool: Matrix4[] = [];
  private laminate: Rgb = PAPER.dusk;
  private clock = 0;

  constructor(world: PaperWorld) {
    this.blobs = new RigBatch(world, blob(), 1, 24, { creaseWidth: 0.003 });
    this.blots = new RigBatch(world, blotter(), 1, 24, { creaseWidth: 0.004, wicks: false });
    this.walls = new RigBatch(world, inkWall(), 1, 5, { creaseWidth: 0.012, wicks: false });
    this.things = new RigBatch(world, things(), THINGS, 150, { creaseWidth: 0.004, wicks: false });
    this.envelopes = new RigBatch(world, envelope(), 3, 90, { creaseWidth: 0.007 });
    for (const b of [this.blots, this.walls, this.things]) b.mesh.castShadow = false;
    this.group.add(this.blobs.mesh, this.blots.mesh, this.walls.mesh, this.things.mesh, this.envelopes.mesh);
  }

  setLaminate(c: Rgb): void { this.laminate = c; }
  clear(): void { this.dry.length = this.weapons.length = 0; }

  /** One hidden instance of each, so that nothing waits for a shader later. */
  warm(): void { for (const b of [this.blobs, this.blots, this.walls, this.things, this.envelopes]) { for (let p = 0; p < b.parts; p++) b.hidePart(0, p); b.commit(1); } }

  update(sim: Sim, near: Fighter, eye: Vector3, alpha: number, dt: number): void {
    this.clock += dt;
    this.wax(sim, alpha);
    this.blotters(sim, alpha);
    this.loot(sim, near, eye, alpha);
  }

  private wax(sim: Sim, alpha: number): void {
    let n = 0;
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
  }

  private blotters(sim: Sim, alpha: number): void {
    const { ink } = sim, life = BALANCE.blotter.life;
    let n = 0;
    for (const b of ink.blots) {
      if (n >= this.blots.capacity) break;
      const drunk = 1 - b.left / life;
      this.blots.setPart(n, 0, place(m0, b.x, b.y, b.z, b.id * 2.4, 0, 0, 0.3 + 0.7 * clamp01((life - b.left) / 0.16)));
      this.blots.setSlot(n, 1, mixRgb(PAPER.mist, PAPER.slate, drunk * 0.6));
      this.blots.setSlot(n, 2, mixRgb(PAPER.mist, PAPER.ink, clamp01(0.35 + drunk * 3)));
      this.blots.setMisc(n++, 1, 0);
    }
    this.blots.commit(n);
    // Ink stands like a cut edge round every dry circle, as slanted as its surface.
    n = 0;
    const level = lerp(ink.prev, ink.level, alpha), lean = lerp(ink.prevLean, ink.lean, alpha);
    for (const d of this.dry) {
      const top = level + ink.lift(d.x, d.z);
      if (d.r < 0.4 || top < d.floor + 0.2 || n >= this.walls.capacity) continue;
      const ox = d.x - ink.centre.x, oz = d.z - ink.centre.z, far = Math.hypot(ox, oz), k = far > BALANCE.flood.core ? (lean / far) * d.r : 0, deep = top - d.floor;
      m0.set(d.r, 0, 0, d.x, k * ox, deep, k * oz, d.floor, 0, 0, d.r, d.z, 0, 0, 0, 1);
      this.walls.setPart(n, 0, m0);
      this.walls.setMisc(n++, 1, 0);
    }
    this.walls.commit(n);
  }

  /** Where something thrown is right now: an arc from where it left to where it lies. */
  private fall(i: Item, now: number, out: { x: number; y: number; z: number; done: number }): void {
    const t = clamp01((now - i.born * DT) / 0.42), rest = i.y;
    out.done = t;
    out.x = lerp(i.fx, i.x, t); out.z = lerp(i.fz, i.z, t);
    out.y = lerp(i.fy, rest, t * t) + (t < 1 ? Math.sin(t * Math.PI) * 0.9 * (1 - t * 0.4) : 0);
  }

  private loot(sim: Sim, near: Fighter, eye: Vector3, alpha: number): void {
    const now = (sim.tick - 1 + alpha) * DT, at = { x: 0, y: 0, z: 0, done: 1 }, { things: batch } = this;
    let n = 0;
    this.weapons.length = 0;
    sim.loot.near(eye.x, eye.z, SEEN, (i, d) => {
      if (n >= batch.capacity) return;
      const s = clamp01((SEEN - d) / 12), grown = s * (0.4 + 0.6 * clamp01((now - i.born * DT) / 0.3));
      this.fall(i, now, at);
      const floats = sim.ink.at(i.x, i.z) + 0.04, y = Math.max(at.y, floats), bob = Math.sin(this.clock * 2.1 + i.id * 1.7) * 0.05, turn = this.clock * 0.8 + i.id * 1.3;
      for (let p = 1; p < THINGS; p++) batch.hidePart(n, p);
      batch.setPart(n, Thing.rest, place(m0, at.x, y + (floats > i.y ? bob * 0.6 : 0), at.z, i.id, 0, 0, grown * (i.kind === 'weapon' ? 1.25 : 0.8)));
      batch.setSlot(n, 1, i.kind === 'weapon' ? STOCKS[i.rarity]!.main : PAPER.oat);
      batch.setMisc(n, 1, 0, i.kind === 'weapon' && i.rarity === 4 ? 0.7 : 0);
      if (i.kind === 'weapon') {
        const m = this.pool[this.weapons.length] ??= new Matrix4();
        this.weapons.push({ id: i.weapon!, rarity: i.rarity, at: place(m, at.x, y + 0.62 + bob, at.z, turn, 0.24, 0, grown * 1.25), fade: 1 });
      } else {
        const part = i.kind === 'gadget' ? GADGET_PART[i.gadget!] : Thing[i.kind];
        batch.setSlot(n, 2, i.kind === 'refill' ? ROUND[i.weapon!] : i.kind === 'sheets' ? STOCK_TONES[i.stock]![0] : this.laminate);
        batch.setPart(n, part, place(m0, at.x, y + 0.14 + bob, at.z, turn, 0, 0, grown * (i.kind === 'gadget' ? 1.35 : 1.15)));
      }
      n++;
    });
    batch.commit(n);

    n = 0;
    const { envelopes } = this;
    for (const o of sim.loot.envelopes) {
      const d = Math.hypot(o.x - eye.x, o.z - eye.z);
      if (d > SEALED || n >= envelopes.capacity) continue;
      const s = clamp01((SEALED - d) / 20), open = o.openAt < 0 ? 0 : clamp01((now - o.openAt * DT) / 0.34), y = sim.loot.height(o);
      // A sealed one shivers now and then when somebody is close: it wants to be opened.
      const close = o.openAt < 0 ? clamp01(1 - Math.hypot(o.x - near.pos.x, o.z - near.pos.z) / 9) : 0, shiver = Math.max(0, Math.sin(this.clock * 1.9 + o.id)) ** 14 * Math.sin(this.clock * 46) * 0.05 * close;
      place(m0, o.x, y, o.z, o.yaw, -0.16, shiver, s);
      envelopes.setPart(n, 0, m0);
      const lift = easeOutBack(open, 1.4);
      envelopes.setPart(n, 1, m1.copy(m0).multiply(place(new Matrix4(), 0, 1.02, 0.03 + 0.03 * (1 - lift), 0, -lift * 2.7)));
      if (open > 0) envelopes.hidePart(n, 2); else envelopes.setPart(n, 2, m1.copy(m0).multiply(place(new Matrix4(), 0, 0.4, 0.13)));
      envelopes.setMisc(n++, 1, 0);
    }
    envelopes.commit(n);
  }
}
