import { Group } from 'three/webgpu';
import type { Camera, Vector3 } from 'three/webgpu';
import { WEAPON_ORDER } from '../config/balance.ts';
import type { WeaponId } from '../config/balance.ts';
import { clamp01, lerp, lerpAngle, smoothstep } from '../core/math.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { Sim } from '../sim/sim.ts';
import type { SimEvent } from '../sim/types.ts';
import { FighterAnim, PART_COUNT, kickScale } from './fighterAnim.ts';
import type { ViewPose } from './fighterAnim.ts';
import { OUTFITS, Slot, fighterShape } from './fighterModel.ts';
import type { FighterColours } from './fighterModel.ts';
import { STOCK_TONES } from './folds.ts';
import type { PaperWorld } from './paper.ts';
import { PaperMesh } from './paperMesh.ts';
import type { P3 } from './paperMesh.ts';
import { RigBatch } from './rig.ts';
import { GUNS, GUN_PARTS, STOCKS } from './weaponModels.ts';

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

/** Draws every fighter and every weapon. One draw call for bodies, one per weapon type in sight. */
export class Fighters {
  readonly group = new Group();
  private readonly bodies: RigBatch;
  private readonly guns = {} as Record<WeaponId, RigBatch>;
  /** Paper in hand while folding. */
  private readonly sheets: RigBatch;
  private readonly anims = new Map<number, FighterAnim>();
  private readonly pose: ViewPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, ads: 0, fade: 1 };

  constructor(world: PaperWorld, capacity: number) {
    this.bodies = new RigBatch(world, fighterShape(), PART_COUNT, capacity);
    this.group.add(this.bodies.mesh);
    this.sheets = new RigBatch(world, sheetShape(), 2, capacity, { creaseWidth: 0.003, uvScale: 3 });
    this.group.add(this.sheets.mesh);
    for (const id of WEAPON_ORDER) {
      const batch = new RigBatch(world, GUNS[id].shape(), GUN_PARTS, capacity, { creaseWidth: 0.0016, uvScale: 5 });
      this.guns[id] = batch;
      this.group.add(batch.mesh);
    }
  }

  anim(id: number): FighterAnim {
    let a = this.anims.get(id);
    if (!a) { a = new FighterAnim(); this.anims.set(id, a); }
    return a;
  }

  /** Gives every weapon batch one invisible instance, so its shaders are ready before it is drawn. */
  warm(): void {
    this.sheets.hidePart(0, 0); this.sheets.hidePart(0, 1); this.sheets.commit(1);
    for (const id of WEAPON_ORDER) { for (let p = 0; p < GUN_PARTS; p++) this.guns[id].hidePart(0, p); this.guns[id].commit(1); }
  }

  muzzle(id: number): Vector3 { return this.anim(id).muzzle; }

  handle(ev: SimEvent, sim: Sim): void {
    switch (ev.type) {
      case 'shot': this.anim(ev.fighter).onShot(GUNS[ev.weapon], kickScale(sim.fighters[ev.fighter]!)); break;
      case 'step': this.anim(ev.fighter).onStep(ev.left); break;
      case 'land': this.anim(ev.fighter).onLand(ev.speed); break;
      case 'jump': this.anim(ev.fighter).onJump(); break;
      case 'damage': if (ev.cause !== 'ink') this.anim(ev.target).onHurt(ev.dir.x, ev.dir.z, ev.amount); break;
      case 'reload': this.anim(ev.fighter).onReload(ev.duration); break;
      case 'equip': this.anim(ev.fighter).onEquip(ev.duration); break;
      case 'fold': case 'cut': if (ev.fighter >= 0) this.anim(ev.fighter).onFold(); break;
      case 'refold': this.anim(ev.fighter).onRefold(); break;
    }
  }

  private colours(f: Fighter): FighterColours {
    if (f.brain.kind === 'player') return OUTFITS.player;
    return f.brain.kind === 'sparrer' ? OUTFITS.sparrer : OUTFITS.dummy;
  }

  update(sim: Sim, alpha: number, dt: number, camera: Camera, local: LocalView): void {
    const counts: Record<WeaponId, number> = { band: 0, stapler: 0, punch: 0, compass: 0, wax: 0 };
    let i = 0, papers = 0;
    for (const f of sim.fighters) {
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
      const near = Math.hypot(camera.position.x - p.x, camera.position.y - p.y - f.eye, camera.position.z - p.z);
      p.fade = mine ? Math.min(1 - local.hidden, smoothstep(0.42, 0.95, near) * 0.94 + 0.06) : 1;
      const w = f.weapon;
      const batch = w ? this.guns[w.id] : null;
      const gi = w ? counts[w.id]++ : 0;
      const c = this.colours(f);
      this.bodies.setSlot(i, Slot.main, c.main);
      this.bodies.setSlot(i, Slot.second, c.second);
      this.bodies.setSlot(i, Slot.trim, c.trim);
      this.bodies.setSlot(i, Slot.dark, c.dark);
      if (w && batch) {
        const stock = STOCKS[w.rarity]!;
        batch.setSlot(gi, 1, stock.main);
        batch.setSlot(gi, 2, stock.trim);
      }
      const anim = this.anim(f.id), paper = f.folding >= 0 || anim.foldK > 0.02;
      if (paper) {
        this.sheets.hidePart(papers, 0); this.sheets.hidePart(papers, 1);
        this.sheets.setSlot(papers, 1, STOCK_TONES[f.stock]![0]);
        this.sheets.setSlot(papers, 2, STOCK_TONES[f.stock]![1]);
      }
      anim.update(f, p, sim.wind, dt, this.bodies, i, batch, gi, paper ? this.sheets : null, paper ? papers++ : 0);
      i++;
    }
    this.bodies.commit(i);
    this.sheets.commit(papers);
    for (const id of WEAPON_ORDER) this.guns[id].commit(counts[id]);
  }
}
