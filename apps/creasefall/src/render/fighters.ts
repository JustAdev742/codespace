import { Frustum, Group, Matrix4, Sphere } from 'three/webgpu';
import type { Camera, Vector3 } from 'three/webgpu';
import { WEAPON_ORDER } from '../config/balance.ts';
import type { WeaponId } from '../config/balance.ts';
import { clamp01, hypot, lerp, lerpAngle, smoothstep } from '../core/math.ts';
import type { Sim } from '../sim/sim.ts';
import type { SimEvent } from '../sim/types.ts';
import { FighterAnim, PART_COUNT, kickScale } from './fighterAnim.ts';
import type { ViewPose } from './fighterAnim.ts';
import type { LooseWeapon } from './fieldProps.ts';
import { Slot, fighterShape, inkOf, lookOf, outfitOf, patternOf } from './fighterModel.ts';
import { STOCK_TONES } from './folds.ts';
import { PAPER, mixRgb, shade } from './palette.ts';
import type { Rgb } from './palette.ts';
import type { PaperWorld } from './paper.ts';
import { PaperMesh } from './paperMesh.ts';
import type { P3 } from './paperMesh.ts';
import { RigBatch } from './rig.ts';
import { GUNS, GUN_PARTS, Gun, STOCKS } from './weaponModels.ts';

const m0 = new Matrix4(), m1 = new Matrix4(), view = new Frustum(), ball = new Sphere();
/** Beyond this a standing figure is smaller than four pixels, and a plane in the air than six. */
/** The cut-out edge comes in as somebody gets further away, and goes again where a figure is only a few pixels. */
export const edgeAt = (near: number): number => smoothstep(8.5, 17, near) * (1 - smoothstep(170, 300, near));
const SEEN = 420, SEEN_FLYING = 760;
/** This close somebody out of view may still throw a shadow into it. */
const CLOSE = 45;

/** What the local player's view adds on top of the last simulated tick. */
export interface LocalView { id: number; yaw: number; pitch: number; hidden: number }

/** A square sheet in two halves, hinged down the middle. */
function sheetShape(): PaperMesh {
  const m = new PaperMesh(), w = 0.25, h = 0.25, e = 0.035;
  for (const s of [-1, 1]) {
    m.currentPart = s < 0 ? 0 : 1;
    const p = (x: number, y: number, z = 0): P3 => [s * x, y, z];
    const put = (pts: P3[]): void => { if (s < 0) pts.reverse(); m.sheet(pts, [1, 1, 1], [0.92, 0.92, 0.92], { thin: 0.5 }); };
    m.currentSlot = 1;
    put([p(0, -h), p(w - e, -h), p(w - e, 0, 0.012), p(0, 0)]);
    put([p(0, 0), p(w - e, 0, 0.012), p(w - e, h), p(0, h)]);
    m.currentSlot = 2;
    put([p(w - e, -h, 0.002), p(w, -h, 0.002), p(w, h, 0.002), p(w - e, h, 0.002)]);
  }
  return m;
}

/** A hand fan: nine pleats spread round the grip, which is the origin. */
function fanShape(): PaperMesh {
  const m = new PaperMesh(), n = 9, open = 1.22;
  const rib = (i: number, r: number): P3 => { const a = -open + (i / (n * 2)) * open * 2; return [Math.sin(a) * r, Math.cos(a) * r, i % 2 ? 0.035 * (r / 0.6) : -0.035 * (r / 0.6)]; };
  for (let i = 0; i < n * 2; i++) {
    const band: Array<[number, number, Rgb]> = [[0.16, 0.42, PAPER.milk], [0.42, 0.5, PAPER.butter], [0.5, 0.62, PAPER.coral]];
    for (const [r0, r1, c] of band) m.sheet([rib(i, r0), rib(i + 1, r0), rib(i + 1, r1), rib(i, r1)].reverse(), shade(c, i % 2 ? 1 : 0.9), shade(c, i % 2 ? 0.95 : 0.86), { thin: 0.5 });
    if (i % 2 === 0) m.sheet([rib(i, 0), rib(i + 1, 0.17), rib(i, 0.17)].reverse(), PAPER.umber, PAPER.umber);
  }
  m.tube([{ y: -0.09, rx: 0.018 }, { y: 0.05, rx: 0.024 }], 5, () => PAPER.umber, {}, false);
  return m;
}

/** Draws every fighter and every weapon. One draw call for bodies, one per weapon type in sight. */
export class Fighters {
  readonly group = new Group();
  private readonly bodies: RigBatch;
  private readonly guns = {} as Record<WeaponId, RigBatch>;
  /** Paper in hand while folding. */
  private readonly sheets: RigBatch;
  private readonly fans: RigBatch;
  private readonly anims = new Map<number, FighterAnim>();
  private readonly pose: ViewPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, ads: 0, fade: 1, edge: 0 };

  constructor(world: PaperWorld, capacity: number) {
    this.bodies = new RigBatch(world, fighterShape(), PART_COUNT, capacity, { printed: true });
    this.group.add(this.bodies.mesh, this.bodies.outline(PAPER.milk));
    this.sheets = new RigBatch(world, sheetShape(), 2, capacity, { creaseWidth: 0.003, uvScale: 3 });
    this.group.add(this.sheets.mesh);
    this.fans = new RigBatch(world, fanShape(), 1, 24, { double: true, creaseWidth: 0.003, uvScale: 3 });
    this.group.add(this.fans.mesh);
    for (const id of WEAPON_ORDER) {
      const batch = new RigBatch(world, GUNS[id].shape(), GUN_PARTS, capacity + 50, { creaseWidth: 0.0016, uvScale: 5 });
      this.guns[id] = batch;
      this.group.add(batch.mesh);
    }
  }

  anim(id: number): FighterAnim {
    let a = this.anims.get(id);
    if (!a) { a = new FighterAnim(); this.anims.set(id, a); }
    return a;
  }

  clear(): void { this.anims.clear(); }

  /** Gives every weapon batch one invisible instance, so its shaders are ready before it is drawn. */
  warm(): void {
    this.sheets.hidePart(0, 0); this.sheets.hidePart(0, 1); this.sheets.commit(1);
    this.fans.hidePart(0, 0); this.fans.commit(1);
    for (const id of WEAPON_ORDER) { for (let p = 0; p < GUN_PARTS; p++) this.guns[id].hidePart(0, p); this.guns[id].commit(1); }
  }

  muzzle(id: number): Vector3 { return this.anim(id).muzzle; }

  handle(ev: SimEvent, sim: Sim): void {
    switch (ev.type) {
      case 'shot': this.anim(ev.fighter).onShot(GUNS[ev.weapon], kickScale(sim.fighters[ev.fighter]!)); break;
      case 'step': this.anim(ev.fighter).onStep(ev.left); break;
      case 'land': this.anim(ev.fighter).onLand(ev.speed); break;
      case 'jump': this.anim(ev.fighter).onJump(); break;
      case 'damage': if (ev.cause !== 'ink' && ev.cause !== 'fire') this.anim(ev.target).onHurt(ev.dir.x, ev.dir.z, ev.amount); break;
      case 'reload': this.anim(ev.fighter).onReload(ev.duration); break;
      case 'equip': this.anim(ev.fighter).onEquip(ev.duration); break;
      case 'fold': case 'cut': if (ev.fighter >= 0) this.anim(ev.fighter).onFold(); break;
      case 'refold': this.anim(ev.fighter).onRefold(); break;
      case 'gust': this.anim(ev.fighter).onGust(); break;
      case 'blot': this.anim(ev.fighter).onFold(); break;
    }
  }

  /** Bodies drawn in the last frame. */
  get shown(): number { return this.bodies.count; }

  update(sim: Sim, alpha: number, dt: number, camera: Camera, local: LocalView, loose: readonly LooseWeapon[] = []): void {
    const counts: Record<WeaponId, number> = { band: 0, stapler: 0, punch: 0, compass: 0, wax: 0 };
    let i = 0, papers = 0, fans = 0;
    view.setFromProjectionMatrix(m0.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    for (const f of sim.fighters) {
      if (f.away && f.id !== local.id) continue;
      const p = this.pose;
      p.x = lerp(f.prevPos.x, f.pos.x, alpha);
      p.y = lerp(f.prevPos.y, f.pos.y, alpha) + f.stepOffset;
      p.z = lerp(f.prevPos.z, f.pos.z, alpha);
      p.ads = clamp01(lerp(f.prevAds, f.ads, alpha));
      const mine = f.id === local.id;
      if (mine) { p.yaw = local.yaw; p.pitch = local.pitch; } else {
        p.yaw = lerpAngle(f.prevYaw, f.yaw, alpha);
        p.pitch = lerp(f.prevPitch, f.pitch, alpha);
      }
      const near = hypot(camera.position.x - p.x, camera.position.y - p.y - f.eye, camera.position.z - p.z);
      if (!mine && near > CLOSE) {
        ball.center.set(p.x, p.y + 1, p.z); ball.radius = f.motion === 'glide' ? 3 : 1.6;
        if (near > (f.flight || f.motion === 'glide' ? SEEN_FLYING : SEEN) || !view.intersectsSphere(ball)) { this.anim(f.id).rest(f, p.x, p.y, p.z); continue; }
      }
      p.fade = mine ? Math.min(1 - local.hidden, smoothstep(0.42, 0.95, near) * 0.94 + 0.06) : 1;
      p.edge = edgeAt(near);
      const w = f.weapon;
      const batch = w ? this.guns[w.id] : null;
      const gi = w ? counts[w.id]++ : 0;
      const c = outfitOf(f, sim.fighters), look = lookOf(f, sim.fighters);
      // Soaked paper is darker; scorched paper is browner.
      const wet = clamp01(f.soaked / 1.5), hot = f.alight > 0 ? 0.3 : 0;
      const worn = (k: Rgb): Rgb => (wet > 0 || hot > 0 ? mixRgb(mixRgb(k, PAPER.ink, wet * 0.42), PAPER.umber, hot) : k);
      this.bodies.setSlot(i, Slot.main, worn(c.main), patternOf(look));
      this.bodies.setSlot(i, Slot.second, worn(c.second));
      this.bodies.setSlot(i, Slot.trim, worn(c.trim));
      this.bodies.setSlot(i, Slot.dark, c.dark);
      this.bodies.setSlot(i, Slot.print, worn(inkOf(c)));
      if (w && batch) {
        const stock = STOCKS[w.rarity]!;
        batch.setSlot(gi, 1, stock.main);
        batch.setSlot(gi, 2, stock.trim);
      }
      const anim = this.anim(f.id), paper = f.folding >= 0 || anim.foldK > 0.02;
      if (paper) {
        this.sheets.hidePart(papers, 0); this.sheets.hidePart(papers, 1);
        const blot = f.sinceGadget < 0.45 && f.tool?.id === 'blotter';
        this.sheets.setSlot(papers, 1, blot ? PAPER.salmon : STOCK_TONES[f.stock]![0]);
        this.sheets.setSlot(papers, 2, blot ? PAPER.milk : STOCK_TONES[f.stock]![1]);
      }
      anim.update(f, p, sim.wind, dt, this.bodies, i, batch, gi, paper ? this.sheets : null, paper ? papers++ : 0, look, (c.gloss ?? 0) * (1 - wet));
      if (anim.fanK > 0 && fans < this.fans.capacity) { this.fans.setPart(fans, 0, anim.fan); this.fans.setMisc(fans++, p.fade, 0); }
      i++;
    }
    this.bodies.commit(i);
    for (const l of loose) {
      const batch = this.guns[l.id], n = counts[l.id], model = GUNS[l.id], stock = STOCKS[l.rarity]!;
      if (n >= batch.capacity) continue;
      counts[l.id]++;
      batch.setPart(n, Gun.body, l.at);
      batch.setPart(n, Gun.action, m0.multiplyMatrices(l.at, m1.makeTranslation(...model.action)));
      batch.setPart(n, Gun.mag, m0.multiplyMatrices(l.at, m1.makeTranslation(...model.mag)));
      batch.hidePart(n, Gun.cord);
      batch.setSlot(n, 1, stock.main); batch.setSlot(n, 2, stock.trim);
      batch.setMisc(n, l.fade, 0, l.rarity === 4 ? 0.75 : l.rarity === 3 ? 0.12 : 0);
    }
    this.sheets.commit(papers);
    this.fans.commit(fans);
    for (const id of WEAPON_ORDER) this.guns[id].commit(counts[id]);
  }
}
