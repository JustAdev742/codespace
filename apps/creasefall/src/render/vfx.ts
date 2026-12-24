import { Group } from 'three/webgpu';
import { BALANCE, WEAPONS } from '../config/balance.ts';
import type { WeaponId } from '../config/balance.ts';
import { DEG, clamp, clamp01, lerp, vec } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { makeRig } from '../sim/aim.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { Sim } from '../sim/sim.ts';
import type { SimEvent, Surface } from '../sim/types.ts';
import type { TrailLook } from '../looks/looks.ts';
import { cutOutline } from '../sim/pieceShapes.ts';
import { fighterRig, followArc, shotDirection } from '../sim/weapons.ts';
import type { Fighters } from './fighters.ts';
import { lookOf, outfitOf } from './fighterModel.ts';
import { STOCK_SCRAPS } from './folds.ts';
import { PAPER, hex, mixRgb, shade } from './palette.ts';
import type { AccentSet, Rgb } from './palette.ts';
import type { PaperWorld } from './paper.ts';
import { Cut, Mark, Marks, Puffs, Scraps, Streaks } from './particles.ts';

const UP: Vec3 = { x: 0, y: 1, z: 0 };
const CONFETTI: readonly Rgb[] = [PAPER.coral, PAPER.butter, PAPER.milk, PAPER.mist, PAPER.dusk];
const STUFF: Record<Surface, readonly Rgb[]> = {
  paper: [PAPER.cream, PAPER.milk, PAPER.oat],
  card: [PAPER.kraft, shade(PAPER.kraft, 0.85), PAPER.oat],
  grass: [PAPER.coral, PAPER.salmon, PAPER.oat],
  foil: [PAPER.foil, PAPER.milk],
  vellum: [PAPER.vellum, PAPER.milk],
  ink: [PAPER.ink, PAPER.slate],
  pleat: [PAPER.coral, PAPER.salmon, PAPER.cream],
};
const ASH: readonly Rgb[] = [hex('#2b2a2e'), hex('#1b1b1f'), hex('#5a5550')];
const MARK_SIZE: Record<WeaponId, number> = { band: 0.055, stapler: 0.045, punch: 0.034, compass: 0.07, wax: 0.9 };
const MARK_KIND: Record<WeaponId, number> = { band: Mark.band, stapler: Mark.staple, punch: Mark.hole, compass: Mark.needle, wax: Mark.splat };

const rig = makeRig();
const aim = vec();
const path: Vec3[] = [];
const r1 = (): number => Math.random() * 2 - 1;
/** Height of the ink over a place, whether or not a blotter is drinking it there. */
const inkOver = (sim: Sim, x: number, z: number): number => sim.ink.level + sim.ink.lift(x, z);
const PRIZE: readonly Rgb[] = [PAPER.oat, PAPER.kraft, PAPER.coral, PAPER.dusk, PAPER.butter];

/** Turns simulation events into paper: every effect here reacts to something the rules did. */
export class Vfx {
  readonly group = new Group();
  readonly scraps: Scraps;
  readonly puffs: Puffs;
  readonly streaks: Streaks;
  readonly marks: Marks;
  private laminate: Rgb = PAPER.dusk;
  private danger: Rgb = PAPER.brick;
  private readonly tips = new Map<number, [Vec3, Vec3]>();
  private slideDust = 0;
  private readonly ripples: Array<{ x: number; z: number; k: number; age: number }> = [];
  private breath = 0;
  private steam = 0;
  /** Whose hands the picture is seen from. */
  private local = -1;
  private clock = 0;

  constructor(world: PaperWorld) {
    this.scraps = new Scraps(world, 700);
    this.puffs = new Puffs(world, 440);
    this.streaks = new Streaks(320);
    this.marks = new Marks(220);
    this.group.add(this.scraps.mesh, this.puffs.mesh, this.streaks.mesh, this.marks.mesh);
  }

  setAccents(a: AccentSet): void { this.laminate = hex(a.laminate); this.danger = hex(a.danger); }

  clear(): void {
    this.scraps.clear(); this.puffs.clear(); this.streaks.clear(); this.marks.clear();
    this.tips.clear(); this.ripples.length = 0;
  }

  /** Puts one short-lived piece of everything under the ground. */
  warm(): void {
    const at = { x: 0, y: -40, z: 0 };
    this.scraps.add(at, 0, 0, 0, PAPER.milk, { life: 0.1 });
    this.puffs.add(at, 0, 0, 0, PAPER.milk, { life: 0.1 });
    this.streaks.add(at, { x: 0, y: -41, z: 0 }, PAPER.milk, 0.01, 0.1);
    this.marks.add(at, UP, 0.01, Mark.hole);
    const calm = { x: 0, y: 0, z: 0 };
    this.scraps.step(0.001, calm); this.puffs.step(0.001, calm); this.marks.step(0.001); this.streaks.step(0.001); this.streaks.flush();
  }

  /** With a hundred fighters most of what happens is too far off to see, and would push what is near out of the pools. */
  private hidden(ev: SimEvent, sim: Sim, eye: Vec3): boolean {
    let reach = 130;
    switch (ev.type) {
      case 'step': case 'jump': case 'land': case 'mantle': case 'reload': reach = 55; break;
      case 'shot': case 'glide': case 'launch': reach = 340; break;
      case 'explosion': case 'pieceGone': case 'out': reach = 420; break;
      case 'damage': case 'impact': case 'splash': reach = 200; break;
    }
    const e = ev as { at?: Vec3; point?: Vec3; fighter?: number; target?: number };
    const at = e.at ?? e.point ?? sim.fighters[e.fighter ?? (typeof e.target === 'number' ? e.target : -1)]?.pos;
    return at !== undefined && (at.x - eye.x) ** 2 + (at.y - eye.y) ** 2 + (at.z - eye.z) ** 2 > reach * reach;
  }

  handle(ev: SimEvent, sim: Sim, fighters: Fighters, eye: Vec3): void {
    if (this.hidden(ev, sim, eye)) return;
    const { scraps, puffs, streaks, marks } = this;
    switch (ev.type) {
      case 'shot': {
        const m = fighters.muzzle(ev.fighter);
        const from = { x: m.x, y: m.y, z: m.z };
        const d = ev.dir;
        this.muzzle(ev.weapon, from, d, sim);
        const end = ev.ends[0];
        if (ev.weapon === 'band' && end) streaks.add(from, end, PAPER.brick, 0.022, 0, 230, 2.6);
        else if (ev.weapon === 'stapler' && end) streaks.add(from, end, PAPER.slate, 0.013, 0, 210, 1.3);
        else if (ev.weapon === 'punch') ev.ends.forEach((p, i) => streaks.add(from, p, CONFETTI[i % 5]!, 0.017, 0, 170, 0.9));
        break;
      }
      case 'impact': {
        const n = ev.normal, big = ev.weapon === 'compass';
        const stuff = STUFF[ev.surface];
        const floor = n.y > 0.7 ? ev.point.y : sim.level.heightAt(ev.point.x, ev.point.z);
        const count = ev.weapon === 'punch' ? 2 : big ? 9 : 4;
        scraps.burst(ev.point, n, count, big ? 4.4 : 3, 1.3, stuff, { size: big ? 0.09 : 0.06, life: 1.5, floor, shine: ev.surface === 'foil' ? 0.9 : 0 });
        if (ev.weapon !== 'punch' || Math.random() < 0.4) puffs.add(ev.point, n.x * 1.3, n.y * 1.3, n.z * 1.3, stuff[0]!, { from: 0.04, to: big ? 0.36 : 0.17, life: 0.32 });
        if (ev.surface === 'foil') puffs.add(ev.point, 0, 0, 0, PAPER.milk, { from: 0.02, to: 0.17, life: 0.07, cut: Cut.star });
        // A folded piece shows its own wear, and may be gone before a mark on it would fade.
        if (ev.piece < 0) marks.add(ev.point, n, MARK_SIZE[ev.weapon], MARK_KIND[ev.weapon]);
        break;
      }
      case 'fold': {
        const c = STOCK_SCRAPS[ev.stock]!, floor = sim.level.heightAt(ev.at.x, ev.at.z);
        for (let i = 0; i < 6; i++) puffs.add({ x: ev.at.x + r1() * 1.7, y: Math.max(floor + 0.05, ev.at.y - (ev.kind === 2 ? 0 : 1.45)), z: ev.at.z + r1() * 1.7 }, r1() * 1.4, 0.5, r1() * 1.4, c[0]!, { from: 0.07, to: 0.24, life: 0.4 });
        scraps.burst(ev.at, UP, 4, 1.8, 2.4, c, { size: 0.07, life: 1.3, floor, shine: ev.stock === 1 ? 0.9 : 0 });
        break;
      }
      case 'cut': {
        const p = sim.folds.pieces.get(ev.piece);
        if (!p) break;
        const shape = cutOutline(p.kind, ev.cut || 1)!, c = STOCK_SCRAPS[ev.stock]!, cs = Math.cos(p.yaw), sn = Math.sin(p.yaw), floor = sim.level.heightAt(p.x, p.z);
        for (let i = 0; i < 12; i++) {
          const a = shape[i % shape.length]!, b = shape[(i + 1) % shape.length]!, t = Math.random();
          const x = lerp(a[0], b[0], t), y = lerp(a[1], b[1], t), z = lerp(a[2], b[2], t);
          scraps.add({ x: p.x + x * cs + z * sn, y: p.y + y, z: p.z - x * sn + z * cs }, r1() * 1.6, 0.6 + Math.random(), r1() * 1.6, c[i % c.length]!, { size: 0.075, life: 1.6, floor, shine: ev.stock === 1 ? 0.9 : 0 });
        }
        break;
      }
      case 'pieceGone': {
        if (ev.why === 'cleared') break;
        const burnt = ev.why === 'burnt';
        const c = burnt ? ASH : STOCK_SCRAPS[ev.stock]!, floor = sim.level.heightAt(ev.at.x, ev.at.z), broke = ev.why === 'broken' || burnt;
        for (let i = 0; i < (broke ? 24 : 9); i++) {
          const at = { x: ev.at.x + r1() * 1.7, y: ev.at.y + r1() * (ev.kind === 2 ? 0.1 : 1.4), z: ev.at.z + r1() * 1.7 };
          scraps.add(at, r1() * 2.2, 1 + Math.random() * 2.4, r1() * 2.2, c[i % c.length]!, { size: 0.1 + Math.random() * 0.13, life: 2.6, floor, shine: ev.stock === 1 ? 0.9 : 0 });
          if (burnt && i % 2) this.ember(at, 1.6);
          if (i % 3 === 0) puffs.add(at, r1() * 1.2, 0.5, r1() * 1.2, c[0]!, { from: 0.12, to: 0.5, life: 0.5 });
        }
        break;
      }
      case 'damage': this.hurt(ev, sim); break;
      case 'ignite':
        for (let i = 0; i < 3; i++) this.ember({ x: ev.at.x + r1() * 0.6, y: ev.at.y + 0.2, z: ev.at.z + r1() * 0.6 }, 1.5);
        puffs.add(ev.at, r1(), 1.2, r1(), PAPER.butter, { from: 0.12, to: 0.5, life: 0.3, end: PAPER.brick, glow: 1.5 });
        break;
      case 'douse': {
        // Water hisses into pale steam; a blown-out flame leaves one dark curl.
        const n = ev.piece < 0 ? 2 : 9;
        for (let i = 0; i < n; i++) {
          puffs.add({ x: ev.at.x + r1() * 1.3, y: ev.at.y + r1() * (ev.piece < 0 ? 0.1 : 1), z: ev.at.z + r1() * 1.3 }, r1() * 0.8, 1 + Math.random(), r1() * 0.8, ev.wet ? PAPER.milk : PAPER.slate,
            { from: 0.1, to: 0.45 + Math.random() * 0.3, life: 0.9, end: ev.wet ? PAPER.cream : PAPER.dusk, lift: 4, drift: 1 });
        }
        break;
      }
      case 'soaked':
        for (let i = 0; i < 6; i++) puffs.add({ x: ev.at.x + r1() * 1.8, y: ev.at.y + r1() * 0.8, z: ev.at.z + r1() * 1.8 }, 0, 0, 0, PAPER.ink, { from: 0.05, to: 0.03, life: 0.6, cut: Cut.drop, lift: -14, drift: 0 });
        break;
      case 'alight': {
        const f = sim.fighters[ev.fighter]!, at = { x: f.pos.x, y: f.pos.y + 0.8, z: f.pos.z };
        if (ev.on) for (let i = 0; i < 8; i++) this.ember(at, 2.4);
        else for (let i = 0; i < 7; i++) puffs.add(at, r1() * 1.2, 0.8 + Math.random(), r1() * 1.2, ev.how === 'ink' ? PAPER.milk : PAPER.slate, { from: 0.08, to: 0.4, life: 0.7, end: PAPER.dusk, lift: 3, drift: 1 });
        break;
      }
      case 'match': {
        for (let i = 0; i < 12; i++) this.ember(ev.at, 2.2);
        puffs.add(ev.at, 0, 0.8, 0, PAPER.butter, { from: 0.15, to: 0.55, life: 0.28, cut: Cut.star, glow: 1.6 });
        break;
      }
      case 'gust': this.gust(ev.origin, ev.dir, sim); break;
      case 'blot': {
        const at = { x: ev.at.x, y: ev.at.y + 0.08, z: ev.at.z };
        for (let i = 0; i < 10; i++) puffs.add(at, r1() * 2.6, 0.5, r1() * 2.6, PAPER.milk, { from: 0.05, to: 0.2, life: 0.4 });
        for (let i = 0; i < 16; i++) {
          // Ink runs in from the rim to the sheet.
          const a = (i / 16) * 6.283, x = Math.sin(a), z = Math.cos(a), r = ev.radius * 0.95;
          if (sim.level.heightAt(at.x + x * r, at.z + z * r) > inkOver(sim, at.x + x * r, at.z + z * r)) continue;
          streaks.add({ x: at.x + x * r, y: at.y, z: at.z + z * r }, { x: at.x + x * 0.7, y: at.y, z: at.z + z * 0.7 }, PAPER.ink, 0.05, 0, 17, 1.4);
        }
        break;
      }
      case 'blotGone': scraps.burst(ev.at, UP, 10, 2, 1.6, [PAPER.ink, PAPER.slate, PAPER.salmon], { size: 0.1, life: 1.5, floor: ev.at.y }); break;
      case 'explosion': this.explode(ev.point, ev.normal, ev.radius, sim); break;
      case 'disc':
        scraps.burst(ev.point, { x: 0, y: 0.3, z: 1 }, ev.bull ? 18 : 9, 3.4, 2, ev.bull ? CONFETTI : [PAPER.milk, PAPER.slate], { size: 0.075, life: 1.8, floor: sim.level.heightAt(ev.point.x, ev.point.z) });
        if (ev.bull) puffs.add(ev.point, 0, 0, 0, PAPER.butter, { from: 0.1, to: 0.9, life: 0.3, cut: Cut.ring });
        break;
      case 'step': {
        const f = sim.fighters[ev.fighter]!;
        if (ev.surface === 'ink') { this.splash(f.pos, 0.5, sim); break; }
        if (ev.loud < 0.9) break;
        const at = { x: f.pos.x + r1() * 0.1, y: f.pos.y + 0.05, z: f.pos.z + r1() * 0.1 };
        puffs.add(at, -f.vel.x * 0.12 + r1() * 0.3, 0.5, -f.vel.z * 0.12 + r1() * 0.3, STUFF[ev.surface][0]!, { from: 0.05, to: 0.17, life: 0.42 });
        if (ev.surface === 'grass') scraps.burst(at, UP, 2, 1.6, 0.7, STUFF.grass, { size: 0.05, life: 0.9, floor: f.pos.y });
        break;
      }
      case 'land': {
        const f = sim.fighters[ev.fighter]!;
        if (ev.speed < 4) break;
        const n = clamp(Math.round(ev.speed * 0.75), 4, 14), c = STUFF[ev.surface][0]!;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * 6.28 + Math.random() * 0.4, s = 1.2 + ev.speed * 0.13;
          puffs.add({ x: f.pos.x + Math.cos(a) * 0.2, y: f.pos.y + 0.06, z: f.pos.z + Math.sin(a) * 0.2 }, Math.cos(a) * s, 0.35, Math.sin(a) * s, c, { from: 0.06, to: 0.13 + ev.speed * 0.011, life: 0.45 });
        }
        break;
      }
      case 'jump': {
        const f = sim.fighters[ev.fighter]!;
        for (let i = 0; i < 3; i++) puffs.add({ x: f.pos.x + r1() * 0.18, y: f.pos.y + 0.05, z: f.pos.z + r1() * 0.18 }, r1() * 0.9, 0.2, r1() * 0.9, STUFF[f.surface][0]!, { from: 0.05, to: 0.16, life: 0.35 });
        break;
      }
      case 'mantle': {
        const p = sim.fighters[ev.fighter]!.mantle.to;
        scraps.burst(p, UP, 4, 1.4, 0.9, STUFF.paper, { size: 0.05, life: 1, floor: p.y });
        break;
      }
      case 'glide': {
        const f = sim.fighters[ev.fighter]!;
        const at = { x: f.pos.x, y: f.pos.y + 0.9, z: f.pos.z };
        for (let i = 0; i < 7; i++) puffs.add(at, r1() * 3 + f.vel.x * 0.3, r1() * 2, r1() * 3 + f.vel.z * 0.3, PAPER.milk, { from: 0.08, to: 0.3, life: 0.36 });
        if (!ev.open) this.tips.delete(ev.fighter);
        break;
      }
      case 'launch': {
        const f = sim.fighters[ev.fighter]!, back = { x: -f.vel.x * 0.05, y: 0.4, z: -f.vel.z * 0.05 };
        for (let i = 0; i < 10; i++) puffs.add({ x: f.pos.x + r1() * 0.6, y: f.pos.y + 0.6 + r1() * 0.4, z: f.pos.z + r1() * 0.6 }, back.x * 3 + r1() * 2, r1() * 1.4, back.z * 3 + r1() * 2, PAPER.milk, { from: 0.12, to: 0.6, life: 0.55 });
        scraps.burst({ x: f.pos.x, y: f.pos.y + 0.8, z: f.pos.z }, back, 12, 4, 3, CONFETTI, { size: 0.09, life: 2.6 });
        break;
      }
      case 'spring': {
        for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283; puffs.add({ x: ev.at.x + Math.sin(a) * 0.5, y: ev.at.y + 0.08, z: ev.at.z + Math.cos(a) * 0.5 }, Math.sin(a) * 3.4, 1.1, Math.cos(a) * 3.4, i % 2 ? PAPER.coral : PAPER.cream, { from: 0.08, to: 0.28, life: 0.4 }); }
        puffs.add(ev.at, 0, 0.6, 0, PAPER.milk, { from: 0.4, to: 1.8, life: 0.3, cut: Cut.ring });
        break;
      }
      case 'open': {
        const at = { x: ev.at.x, y: ev.at.y + 0.75, z: ev.at.z };
        scraps.burst(at, UP, 16, 2.6, 2.6, [PAPER.brick, PAPER.milk, PAPER.kraft, PAPER.cream], { size: 0.08, life: 1.9, floor: ev.at.y });
        puffs.add(at, 0, 0, 0, PAPER.butter, { from: 0.2, to: 0.9, life: 0.2, cut: Cut.star });
        break;
      }
      case 'pickup': if (ev.fighter === this.local) {
        const c = ev.kind === 'weapon' ? PRIZE[ev.rarity]! : ev.kind === 'sleeve' ? this.laminate : ev.kind === 'paste' ? PAPER.coral : PAPER.oat;
        for (let i = 0; i < 7; i++) puffs.add({ x: ev.at.x + r1() * 0.3, y: ev.at.y + 0.3, z: ev.at.z + r1() * 0.3 }, r1() * 1.2, 1.4 + Math.random() * 1.4, r1() * 1.2, c, { from: 0.07, to: 0.02, life: 0.5, cut: Cut.star, lift: 2 });
      } break;
      case 'mend': {
        if (ev.phase !== 'end') break;
        const f = sim.fighters[ev.fighter]!, c = ev.what === 'sleeve' ? this.laminate : PAPER.coral;
        for (let i = 0; i < 14; i++) { const a = (i / 14) * 6.283; puffs.add({ x: f.pos.x + Math.sin(a) * 0.5, y: f.pos.y + 0.2, z: f.pos.z + Math.cos(a) * 0.5 }, Math.sin(a) * 0.3, 2.6, Math.cos(a) * 0.3, c, { from: 0.1, to: 0.03, life: 0.6, cut: Cut.star, lift: 1 }); }
        puffs.add({ x: f.pos.x, y: f.pos.y + 0.9, z: f.pos.z }, 0, 0, 0, c, { from: 0.4, to: 1.3, life: 0.3, cut: Cut.ring });
        break;
      }
      case 'ribbon': if (ev.phase === 'hold') scraps.burst(ev.at, UP, 6, 2, 1.6, [PAPER.coral, PAPER.brick], { size: 0.06, life: 1.1 }); break;
      case 'decoy': {
        const at = { x: ev.at.x, y: ev.at.y + 0.9, z: ev.at.z };
        scraps.burst(at, UP, ev.phase === 'out' ? 8 : 22, 2.6, 2, STUFF.paper, { size: 0.1, life: 2, floor: ev.at.y });
        for (let i = 0; i < 6; i++) puffs.add(at, r1() * 2.4, r1() * 1.6, r1() * 2.4, PAPER.milk, { from: 0.08, to: 0.34, life: 0.5 });
        break;
      }
      case 'splash': this.splash(sim.fighters[ev.fighter]!.pos, 1, sim); break;
      case 'refold': {
        const f = sim.fighters[ev.fighter]!;
        const at = { x: f.pos.x, y: f.pos.y + 0.7, z: f.pos.z };
        puffs.add(at, 0, 0, 0, PAPER.milk, { from: 0.2, to: 1.3, life: 0.36, cut: Cut.ring });
        for (let i = 0; i < 6; i++) puffs.add(at, r1() * 2.4, r1() * 1.6, r1() * 2.4, PAPER.cream, { from: 0.08, to: 0.26, life: 0.5 });
        break;
      }
    }
  }

  private muzzle(id: WeaponId, at: Vec3, d: Vec3, sim: Sim): void {
    const { scraps, puffs } = this;
    const go = (s: number, n: number): [number, number, number] => [d.x * s + r1() * n, d.y * s + r1() * n, d.z * s + r1() * n];
    if (id === 'band') {
      puffs.add(at, ...go(0.4, 0), PAPER.butter, { from: 0.05, to: 0.13, life: 0.055, cut: Cut.star });
      puffs.add(at, ...go(1.6, 0.4), PAPER.milk, { from: 0.03, to: 0.1, life: 0.2 });
    } else if (id === 'stapler') {
      puffs.add(at, ...go(0.6, 0), PAPER.milk, { from: 0.05, to: 0.11, life: 0.04, cut: Cut.star });
      scraps.add(at, ...go(1.2, 0.9), PAPER.foil, { size: 0.028, life: 1.1, weight: 2.4, shine: 0.9, floor: sim.level.heightAt(at.x, at.z) });
    } else if (id === 'punch') {
      puffs.add(at, ...go(0.5, 0), PAPER.butter, { from: 0.12, to: 0.36, life: 0.075, cut: Cut.star });
      for (let i = 0; i < 4; i++) puffs.add(at, ...go(3.5, 1.3), PAPER.milk, { from: 0.06, to: 0.28, life: 0.42, end: PAPER.oat });
      for (let i = 0; i < 16; i++) scraps.add(at, ...go(8.5, 2.2), CONFETTI[i % 5]!, { size: 0.036, life: 1.9, weight: 1.5, floor: sim.level.heightAt(at.x + d.x * 2, at.z + d.z * 2) });
    } else if (id === 'compass') {
      puffs.add(at, 0, 0, 0, PAPER.milk, { from: 0.04, to: 0.5, life: 0.18, cut: Cut.ring });
      puffs.add(at, 0, 0, 0, PAPER.butter, { from: 0.08, to: 0.26, life: 0.07, cut: Cut.star });
      for (let i = 0; i < 3; i++) puffs.add(at, ...go(2.6, 0.7), PAPER.mist, { from: 0.05, to: 0.22, life: 0.4 });
    } else {
      puffs.add(at, 0, 0, 0, PAPER.butter, { from: 0.14, to: 0.42, life: 0.09, cut: Cut.star, glow: 1.4 });
      for (let i = 0; i < 7; i++) puffs.add(at, ...go(3.2, 1.2), PAPER.oat, { from: 0.1, to: 0.36, life: 0.6, lift: 0.8, end: PAPER.dusk });
      for (let i = 0; i < 5; i++) scraps.add(at, ...go(4, 1.4), PAPER.butter, { size: 0.045, life: 1.3, weight: 2, shine: 0.6, floor: sim.level.heightAt(at.x, at.z) });
    }
  }

  private hurt(ev: Extract<SimEvent, { type: 'damage' }>, sim: Sim): void {
    const { scraps, puffs } = this;
    const f = sim.fighters[ev.target]!;
    if (ev.cause === 'ink') { this.splash(f.pos, 0.35, sim); return; }
    if (ev.cause === 'fire' && !ev.defeated) { for (let i = 0; i < 3; i++) this.ember({ x: f.pos.x, y: f.pos.y + 0.6 + Math.random() * 0.7, z: f.pos.z }, 1.4); return; }
    const o = outfitOf(f, sim.fighters);
    const back = { x: -ev.dir.x * 0.6, y: 0.35 - ev.dir.y * 0.3, z: -ev.dir.z * 0.6 };
    const floor = f.pos.y;
    const n = clamp(Math.round(ev.amount / 5), 3, 16);
    if (ev.toLaminate > 0) {
      scraps.burst(ev.point, back, n, 3.6, 1.5, [this.laminate, mixRgb(this.laminate, PAPER.milk, 0.45)], { size: 0.075, life: 1.2, shine: 1, weight: 1.6, floor });
      puffs.add(ev.point, 0, 0, 0, mixRgb(this.laminate, PAPER.milk, 0.5), { from: 0.04, to: 0.2, life: 0.09, cut: Cut.star });
    }
    if (ev.toHealth > 0) {
      scraps.burst(ev.point, back, n, 3.4, 1.5, [o.main, o.second, o.main], { size: 0.08, life: 1.6, floor });
      puffs.add(ev.point, back.x * 1.5, 0.5, back.z * 1.5, o.main, { from: 0.05, to: 0.2, life: 0.26 });
    }
    if (ev.headshot) puffs.add(ev.point, 0, 0, 0, PAPER.butter, { from: 0.08, to: 0.34, life: 0.11, cut: Cut.star });
    if (ev.brokeLaminate) {
      const at = { x: f.pos.x, y: f.pos.y + f.height * 0.55, z: f.pos.z };
      scraps.burst(at, UP, 26, 1.6, 3.4, [this.laminate, mixRgb(this.laminate, PAPER.milk, 0.5)], { size: 0.13, life: 1.7, shine: 1, weight: 1.5, floor });
      puffs.add(at, 0, 0, 0, this.laminate, { from: 0.2, to: 1.25, life: 0.26, cut: Cut.ring });
    }
    if (ev.defeated) {
      const at = { x: f.pos.x, y: f.pos.y + 1, z: f.pos.z };
      scraps.burst(at, { x: ev.dir.x * 0.6, y: 0.8, z: ev.dir.z * 0.6 }, 34, 3.4, 2.4, [o.main, o.second, o.trim, o.main], { size: 0.12, life: 3, floor });
      puffs.add(at, 0, 0, 0, PAPER.milk, { from: 0.25, to: 1.7, life: 0.34, cut: Cut.ring });
    }
  }

  private explode(at: Vec3, n: Vec3, radius: number, sim: Sim): void {
    const { scraps, puffs, marks } = this;
    const c = { x: at.x + n.x * 0.25, y: at.y + n.y * 0.25, z: at.z + n.z * 0.25 };
    const floor = sim.level.heightAt(at.x, at.z);
    puffs.add(c, 0, 0, 0, PAPER.milk, { from: 0.7, to: 1.9, life: 0.1, cut: Cut.star, glow: 1.5 });
    puffs.add(c, 0, 0, 0, PAPER.butter, { from: 0.5, to: radius, life: 0.28, cut: Cut.ring });
    for (let i = 0; i < 15; i++) {
      const s = 3 + Math.random() * 5;
      puffs.add(c, r1() * s, Math.abs(r1()) * s * 0.8, r1() * s, i % 3 ? PAPER.butter : PAPER.coral, { from: 0.28, to: 0.95, life: 0.5, end: PAPER.brick, lift: 1.2, glow: 1.25 });
    }
    for (let i = 0; i < 10; i++) puffs.add(c, r1() * 2.6, 1 + Math.random() * 2, r1() * 2.6, PAPER.umber, { from: 0.2, to: 0.85, life: 1.15, end: PAPER.dusk, lift: 1.7, drift: 1 });
    scraps.burst(c, { x: n.x, y: n.y + 0.5, z: n.z }, 26, 6, 4, [PAPER.butter, PAPER.coral, PAPER.brick], { size: 0.1, life: 1.9, weight: 2, shine: 0.5, floor });
    scraps.burst(c, UP, 12, 5, 4.5, STUFF.paper, { size: 0.13, life: 2.4, floor });
    marks.add(at, n, 0.95, Mark.splat);
  }

  private ember(at: Vec3, speed: number): void {
    this.puffs.add(at, r1() * speed, Math.abs(r1()) * speed + 0.8, r1() * speed, PAPER.butter, { from: 0.055, to: 0.015, life: 0.9, cut: Cut.drop, lift: 3, drift: 1.4, end: PAPER.brick, glow: 1.9 });
  }

  /** The fan's push: bent lines that open into a cone, and whatever lies on the ground thrown forward. */
  private gust(from: Vec3, d: Vec3, sim: Sim): void {
    const { streaks, puffs, scraps } = this;
    const l = Math.hypot(d.x, d.z) || 1, rx = -d.z / l, rz = d.x / l, tan = Math.tan(BALANCE.fan.halfAngleDeg * DEG) * 0.86;
    for (let i = 0; i < 15; i++) {
      const a = i * 2.4, r = Math.sqrt((i + 0.5) / 15) * tan, u = Math.cos(a) * r, v = Math.sin(a) * r * 0.7, s = BALANCE.fan.range * (0.6 + Math.random() * 0.4);
      const dir = { x: d.x + rx * u, y: d.y + v, z: d.z + rz * u };
      streaks.add({ x: from.x + dir.x * 0.9, y: from.y + dir.y * 0.9, z: from.z + dir.z * 0.9 }, { x: from.x + dir.x * s, y: from.y + dir.y * s, z: from.z + dir.z * s }, PAPER.milk, 0.03, 0, 34, 2.6);
      if (i % 2) puffs.add({ x: from.x + dir.x, y: from.y + dir.y, z: from.z + dir.z }, dir.x * 17, dir.y * 17, dir.z * 17, PAPER.milk, { from: 0.06, to: 0.32, life: 0.45, drift: 1 });
    }
    const x = from.x + d.x * 2.4, z = from.z + d.z * 2.4, y = sim.level.heightAt(x, z);
    if (from.y + d.y * 2.4 - y < 2) scraps.burst({ x, y: y + 0.1, z }, { x: d.x, y: 0.35, z: d.z }, 9, 8, 2, STUFF.grass, { size: 0.07, life: 1.4, floor: y });
  }

  private splash(p: Vec3, k: number, sim: Sim): void {
    const at = { x: p.x, y: inkOver(sim, p.x, p.z) + 0.05, z: p.z };
    const n = Math.round(14 * k);
    for (let i = 0; i < n; i++) this.puffs.add(at, r1() * 2.4, 2 + Math.random() * 3.4 * k, r1() * 2.4, PAPER.ink, { from: 0.05 * k + 0.025, to: 0.03, life: 0.55, cut: Cut.drop, lift: -16, drift: 0 });
    if (k > 0.4) { this.ripples.push({ x: p.x, z: p.z, k, age: 0 }); if (this.ripples.length > 10) this.ripples.shift(); }
  }

  /** `lines` adds one-frame lines of its own before they are sent off. */
  /** Confetti for the last one standing: a burst with the leap, one from each side, and then a slow rain of it. */
  celebrate(at: Vec3, since: number, dt: number, floor: number, calm: boolean): void {
    const { scraps } = this, now = (t: number): boolean => since >= t && since - dt < t;
    if (now(0.45)) { scraps.burst({ x: at.x, y: at.y + 1.6, z: at.z }, { x: 0, y: 1, z: 0 }, calm ? 16 : 46, 6.5, 4.4, CONFETTI, { size: 0.085, life: 4.2, floor }); }
    if (calm) return;
    for (const [t, a] of [[0.95, 0.9], [1.3, 3.9], [1.75, 2.3], [2.2, 5.4]] as const) if (now(t)) scraps.burst({ x: at.x + Math.sin(a) * 4, y: at.y + 0.3, z: at.z + Math.cos(a) * 4 }, { x: -Math.sin(a) * 0.2, y: 1, z: -Math.cos(a) * 0.2 }, 24, 9, 2.4, CONFETTI, { size: 0.08, life: 3.8, floor });
    if (since > 0.6 && since < 9 && Math.random() < dt * 26) scraps.add({ x: at.x + r1() * 5, y: at.y + 5.5, z: at.z + r1() * 5 }, r1() * 0.8, -0.6, r1() * 0.8, CONFETTI[(Math.random() * CONFETTI.length) | 0]!, { size: 0.08, life: 4.6, floor });
  }

  update(sim: Sim, alpha: number, dt: number, fighters: Fighters, local: Fighter, eye: Vec3, lines: (s: Streaks) => void): void {
    this.clock += dt;
    this.local = local.id;
    const { streaks, puffs } = this;
    // Needle trails: every projectile leaves the line it actually flew.
    for (const p of sim.projectiles) {
      if (p.weapon === 'compass') streaks.add(p.prevPos, p.pos, PAPER.slate, 0.02, 0.5);
      else if (Math.random() < dt * 38) puffs.add(p.pos, r1() * 0.4, 0.3, r1() * 0.4, PAPER.butter, { from: 0.05, to: 0.2, life: 0.5, end: PAPER.dusk, lift: 0.5 });
    }
    this.slideDust += dt;
    const dust = this.slideDust > 0.035;
    if (dust) this.slideDust = 0;
    for (const f of sim.fighters) {
      if (!f.here) continue;
      const off = Math.hypot(f.pos.x - eye.x, f.pos.z - eye.z);
      if (off > 150) { this.tips.delete(f.id); continue; }
      if (f.ribbon) this.ribbon(fighters, f);
      if (f.motion === 'slide' && f.grounded && dust) {
        puffs.add({ x: f.pos.x + r1() * 0.2, y: f.pos.y + 0.05, z: f.pos.z + r1() * 0.2 }, f.vel.x * 0.25 + r1(), 0.7, f.vel.z * 0.25 + r1(), STUFF[f.surface][0]!, { from: 0.06, to: 0.27, life: 0.42 });
      }
      const a = fighters.anim(f.id);
      if (a.glideK > 0.75) {
        const speed = Math.hypot(f.vel.x, f.vel.z);
        const w = this.tips.get(f.id);
        const l = { x: a.tipL.x, y: a.tipL.y, z: a.tipL.z }, r = { x: a.tipR.x, y: a.tipR.y, z: a.tipR.z };
        if (w) this.wake(lookOf(f, sim.fighters).trail, w, l, r, speed, dt);
        this.tips.set(f.id, [l, r]);
      } else if (this.tips.has(f.id)) this.tips.delete(f.id);
    }
    this.air(sim, dt, local, eye);
    this.scraps.step(dt, sim.wind);
    puffs.step(dt, sim.wind);
    this.marks.step(dt);
    streaks.step(dt);
    this.arc(sim, fighters, local, alpha);
    lines(streaks);
    // Rings run out over the ink from whatever fell into it.
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i]!;
      r.age += dt;
      if (r.age > 0.9) { this.ripples.splice(i, 1); continue; }
      for (const lag of [0, 0.22]) {
        const t = (r.age - lag) / 0.68, n = 18;
        if (t <= 0 || t >= 1) continue;
        const R = (0.3 + 2 * (1 - (1 - t) ** 2)) * r.k, y = inkOver(sim, r.x, r.z) + 0.06;
        const on = (j: number): Vec3 => { const a = (j / n) * 6.283; return { x: r.x + Math.sin(a) * R, y, z: r.z + Math.cos(a) * R }; };
        for (let j = 0; j < n; j++) streaks.dash(on(j), on(j + 1), PAPER.slate, 0.03 * r.k, (1 - t) * 0.9);
      }
    }
    // The rim of every blotter in sight.
    let shown = 0;
    for (const b of sim.ink.blots) {
      if (++shown > 4 || Math.hypot(b.x - local.pos.x, b.z - local.pos.z) > 60) continue;
      const n = 32, turn = this.clock * 0.12, R = BALANCE.blotter.radius, soon = b.left < 2 && (b.left * 4) % 1 < 0.45;
      const on = (k: number): Vec3 => { const a = turn + (k / n) * 6.283, x = b.x + Math.sin(a) * R, z = b.z + Math.cos(a) * R; return { x, y: Math.max(sim.level.heightAt(x, z), inkOver(sim, x, z)) + 0.07, z }; };
      if (!soon) for (let i = 0; i < n; i++) streaks.dash(on(i), on(i + 0.55), PAPER.milk, 0.035, 0.85);
    }
    streaks.flush();
  }

  /** What the wing tips leave behind, which is one of the looks to be earned. */
  private wake(kind: TrailLook, was: readonly Vec3[], l: Vec3, r: Vec3, speed: number, dt: number): void {
    const { streaks, scraps, puffs } = this, k = 0.008 + clamp01((speed - 8) / 14) * 0.016, some = (rate: number): boolean => Math.random() < dt * rate;
    for (const [i, at] of [l, r].entries()) {
      if (kind === 'ribbon') { streaks.add(was[i]!, at, i ? PAPER.coral : PAPER.brick, k * 2.6, 0.85); continue; }
      streaks.add(was[i]!, at, kind === 'drips' ? PAPER.slate : kind === 'sparks' ? PAPER.butter : PAPER.milk, k * (kind === 'chalk' ? 1 : 0.7), 0.4);
      if (kind === 'confetti' && some(22)) scraps.add(at, r1() * 0.8, 0.4, r1() * 0.8, CONFETTI[(Math.random() * CONFETTI.length) | 0]!, { size: 0.075, life: 1.7 });
      else if (kind === 'drips' && some(20)) puffs.add(at, 0, -1.4, 0, PAPER.ink, { from: 0.045, to: 0.12, life: 0.75, cut: Cut.drop, lift: -7, end: PAPER.slate });
      else if (kind === 'sparks' && some(26)) puffs.add(at, r1() * 0.7, r1() * 0.7, r1() * 0.7, PAPER.butter, { from: 0.04, to: 0.17, life: 0.6, cut: Cut.star, glow: 1.5, end: PAPER.salmon });
    }
  }

  /** A paper ribbon from the hand to where it holds, still rippling from the throw. */
  private ribbon(fighters: Fighters, f: Fighter): void {
    const r = f.ribbon!, h = fighters.muzzle(f.id), k = clamp01(r.t / Math.max(r.reach, 0.01)), n = 12;
    const from = { x: h.x, y: h.y, z: h.z }, l = Math.hypot(r.x - from.x, r.z - from.z) || 1, sx = (r.z - from.z) / l, sz = -(r.x - from.x) / l;
    const on = (i: number): Vec3 => {
      const t = (i / n) * k, w = Math.sin(t * 9 - this.clock * 26) * Math.sin(Math.PI * (i / n)) * (k < 1 ? 0.7 : 0.7 * Math.exp(-(r.t - r.reach) * 7));
      return { x: lerp(from.x, r.x, t) + sx * w, y: lerp(from.y, r.y, t) + w * 0.4, z: lerp(from.z, r.z, t) + sz * w };
    };
    for (let i = 0; i < n; i++) this.streaks.dash(on(i), on(i + 1), i % 2 ? PAPER.coral : PAPER.brick, 0.055, 1);
  }

  /** Loose fibres on the wind. They are how its heading and strength can be read anywhere on the island. */
  private air(sim: Sim, dt: number, near: Fighter, eye: Vec3): void {
    // Warm air shows as sparks of paper going straight up, far enough off to be steered for.
    this.steam += dt * 16;
    const warm = (sim.level.warm ?? []).filter((w) => Math.hypot(w.x - eye.x, w.z - eye.z) < 170);
    if (warm.length === 0) this.steam = 0;
    while (this.steam > 1) {
      this.steam--;
      const w = warm[(Math.random() * warm.length) | 0]!, a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * w.radius * 0.8, y = w.y + Math.random() * w.height * 0.7, x = w.x + Math.sin(a) * r, z = w.z + Math.cos(a) * r;
      if (Math.hypot(x - eye.x, z - eye.z) < 9) continue;
      this.streaks.add({ x, y, z }, { x, y: y + 7, z }, Math.random() < 0.5 ? PAPER.butter : PAPER.milk, 0.05, 0, 6, 1.6);
    }
    const { wind } = sim, speed = Math.hypot(wind.x, wind.z);
    this.breath += dt * (0.8 + speed * 0.42);
    while (this.breath > 1) {
      this.breath--;
      const x = near.pos.x + r1() * 30 - wind.x * 1.2, z = near.pos.z + r1() * 30 - wind.z * 1.2;
      const y = Math.max(sim.level.heightAt(x, z), inkOver(sim, x, z), near.pos.y - 16) + 0.5 + Math.random() * 4.5, k = 2.4 + Math.random();
      // Anywhere near the eye one of these would be a bar across the picture, so its whole way has to keep clear.
      const l = Math.max(speed, 0.1), ex = eye.x - x, ez = eye.z - z, along = clamp((ex * wind.x + ez * wind.z) / l, 0, l * k + 3);
      if (Math.hypot(ex - (wind.x / l) * along, ez - (wind.z / l) * along) < 8) continue;
      this.streaks.add({ x, y, z }, { x: x + wind.x * k, y: y + r1() * 0.4, z: z + wind.z * k }, PAPER.milk, 0.011, 0, Math.max(3, speed * 1.5), 0.5 + speed * 0.16);
    }
  }

  /** Shows where a lobbed shot will land while aiming one. */
  private arc(sim: Sim, fighters: Fighters, f: Fighter, alpha: number): void {
    const w = f.weapon;
    const ads = lerp(f.prevAds, f.ads, alpha);
    if (!w || !WEAPONS[w.id].splash || ads < 0.35 || !f.alive || f.motion === 'glide') return;
    fighterRig(sim, f, rig);
    shotDirection(sim, f, rig, aim);
    path.length = 0;
    followArc(sim, f, rig.muzzle, aim, WEAPONS[w.id], path);
    if (path.length < 2) return;
    // Bend the first metres so the line leaves the drawn muzzle.
    const m = fighters.muzzle(f.id), from = path[0]!;
    const ox = m.x - from.x, oy = m.y - from.y, oz = m.z - from.z;
    const show = clamp01((ads - 0.35) / 0.4);
    const pts = path.map((p, i) => { const k = Math.max(0, 1 - i / 6); return { x: p.x + ox * k, y: p.y + oy * k, z: p.z + oz * k }; });
    const flow = (this.clock * 2.2) % 1;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!, b = pts[i + 1]!;
      const t0 = flow * 0.5, t1 = t0 + 0.5;
      const at = (t: number): Vec3 => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) });
      this.streaks.dash(at(t0), at(t1), PAPER.slate, 0.018, show * 0.85);
    }
    const end = pts[pts.length - 1]!;
    const rad = 0.55 + Math.sin(this.clock * 5) * 0.04;
    const n = 18;
    for (let i = 0; i < n; i++) {
      const p = (k: number): Vec3 => ({ x: end.x + Math.cos((k / n) * 6.283) * rad, y: end.y + 0.05, z: end.z + Math.sin((k / n) * 6.283) * rad });
      this.streaks.dash(p(i), p(i + 1), this.danger, 0.022, show);
    }
  }
}
