/**
 * Firing range on the test range: steel plates that ring and swing, dummies that fall and get
 * back up, and a sparring partner who shoots back once provoked. It exercises the whole combat
 * loop (targets, hit volumes, damage, NPC fire, the player's own damage and death) without the
 * city, and is what the combat end-to-end test shoots at.
 *
 * A development fixture like the test range itself: nothing here is placed on the map.
 */
import * as THREE from 'three';
import type { Context } from '../../core/context';
import { registerDebug } from '../../core/debug';
import { EventsToken, Phase, type System } from '../../core/engine';
import { SceneToken } from '../../render/renderer';
import { weaponDef, type WeaponDef } from '../../../shared/content/weapons';
import { DOWN_TIME, type DownInput } from '../character/down';
import type { HoldInput } from '../character/hold';
import type { CharacterLibrary } from '../character/library';
import { CharacterAvatar, type AvatarMotion } from '../player/avatar';
import { headingOf } from '../player/movement';
import { RANGE_FIXTURES } from '../testRangeLayout';
import { Rng, sampleCone } from './ballistics';
import type { CombatSystem } from './system';
import type { CombatTarget, DamageInfo, DamageResult, TargetHit } from './targets';
import type { WeaponModels } from './weaponModels';

const F = RANGE_FIXTURES.firing;
const TAU = Math.PI * 2;
const wrap = (a: number) => {
  a = (a + Math.PI) % TAU;
  return (a < 0 ? a + TAU : a) - Math.PI;
};
/** Seconds a dummy lies before it gets back up. */
const DUMMY_RESPAWN = 6;
/** Getting up plays the fall backwards over this long. */
const GET_UP = 0.9;
/** Integration step for the springs (s). */
const STEP = 1 / 120;

const _v = new THREE.Vector3(), _m = new THREE.Vector3(), _d = new THREE.Vector3(), _aim = new THREE.Vector3();

// --- steel plates ------------------------------------------------------------------------------

/** A round plate hanging from a frame, facing the firing line. Rings and swings; never breaks. */
class Plate implements CombatTarget {
  readonly material = 'metal' as const;
  readonly alive = true;
  readonly group = new THREE.Group();
  readonly #hinge = new THREE.Group();
  hits = 0;
  #angle = 0;
  #vel = 0;

  constructor(
    readonly id: string,
    readonly x: number,
    readonly y: number,
    readonly z: number,
    readonly radius: number,
    mats: { plate: THREE.Material; mark: THREE.Material; frame: THREE.Material },
  ) {
    const r = radius, top = y + r + 0.08;
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.014, 28), mats.plate);
    plate.rotation.z = Math.PI / 2;
    plate.position.y = -(r + 0.08);
    plate.castShadow = true;
    const mark = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.38, r * 0.38, 0.016, 20), mats.mark);
    mark.rotation.z = Math.PI / 2;
    mark.position.y = plate.position.y;
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.09, 0.05), mats.frame);
    strap.position.y = -0.04;
    this.#hinge.position.set(x, top, z);
    this.#hinge.add(plate, mark, strap);
    // Frame: two posts and a bar.
    const post = new THREE.BoxGeometry(0.05, top, 0.05);
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(post, mats.frame);
      p.position.set(x, top / 2, z + side * (r + 0.12));
      p.castShadow = true;
      this.group.add(p);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 2 * (r + 0.12) + 0.05), mats.frame);
    bar.position.set(x, top, z);
    this.group.add(bar, this.#hinge);
  }

  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): TargetHit | null {
    // A disc in the plane x = this.x (the swing is small enough to ignore).
    if (Math.abs(dir.x) < 1e-6) return null;
    const t = (this.x - origin.x) / dir.x;
    if (t < 0 || t > maxDist) return null;
    const py = origin.y + dir.y * t - this.y, pz = origin.z + dir.z * t - this.z;
    return py * py + pz * pz <= this.radius * this.radius ? { t, part: 'torso' } : null;
  }

  damage(info: DamageInfo): DamageResult {
    this.hits++;
    this.#vel += Math.sign(info.dir.x || -1) * Math.min(9, 1.5 + info.amount * 0.12);
    return { killed: false };
  }

  center(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.x, this.y, this.z);
  }

  update(dt: number): void {
    if (this.#angle === 0 && this.#vel === 0) return;
    // A damped pendulum, in small steps: a slow frame must not blow the spring up.
    for (let left = Math.min(dt, 0.25); left > 1e-6; left -= STEP) {
      const h = Math.min(STEP, left);
      this.#vel += (-55 * this.#angle - 1.6 * this.#vel) * h;
      this.#angle = THREE.MathUtils.clamp(this.#angle + this.#vel * h, -1.2, 1.2);
    }
    if (Math.abs(this.#angle) < 1e-3 && Math.abs(this.#vel) < 1e-2) this.#angle = this.#vel = 0;
    this.#hinge.rotation.z = this.#angle;
  }

  reset(): void {
    this.hits = 0;
    this.#angle = this.#vel = 0;
    this.#hinge.rotation.z = 0;
  }
}

// --- dummies -----------------------------------------------------------------------------------

/** A standing character that takes hits, falls when its health runs out and gets back up. */
class Dummy implements CombatTarget {
  readonly material = 'flesh' as const;
  readonly avatar: CharacterAvatar;
  readonly pos = new THREE.Vector3();
  heading: number;
  health = 100;
  hits = 0;
  headshots = 0;
  deaths = 0;
  /** Called when hit (the sparring partner uses it to wake up). */
  onHurt: ((info: DamageInfo) => void) | null = null;
  protected readonly motion: AvatarMotion;
  #down: DownInput | null = null;
  #deadFor = 0;
  #gettingUp = false;
  /** Flinch: a shove along the shot that springs back, and a head jerk. */
  readonly #push = new THREE.Vector2();
  readonly #pushVel = new THREE.Vector2();
  #jerk = 0;

  constructor(
    readonly id: string,
    modelId: string,
    readonly home: { x: number; z: number; heading: number },
    library: CharacterLibrary,
    weapons: WeaponModels | undefined,
    parent: THREE.Object3D,
  ) {
    this.heading = home.heading;
    this.pos.set(home.x, 0, home.z);
    this.avatar = new CharacterAvatar(library, modelId, { weapons });
    parent.add(this.avatar.root);
    this.motion = {
      position: this.pos, heading: this.heading, velocity: { x: 0, y: 0, z: 0 }, grounded: true, swimming: false, crouch: 0,
      lookYaw: 0, lookPitch: 0, hold: null, weapon: null, punch: null, down: null,
    };
    void this.avatar.ready.then(() => this.avatar.reset(this.pos, this.heading));
  }

  /** Standing and able to be hit. */
  get alive(): boolean {
    return this.health > 0 && !this.#gettingUp && this.avatar.loaded;
  }

  get down(): boolean {
    return this.#down !== null;
  }

  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): TargetHit | null {
    return this.avatar.raycast(origin, dir, maxDist);
  }

  damage(info: DamageInfo): DamageResult {
    if (this.health <= 0) return { killed: false };
    this.hits++;
    if (info.headshot) this.headshots++;
    this.health = Math.max(0, this.health - info.amount);
    const shove = Math.min(3.2, 0.8 + info.amount * 0.03);
    this.#pushVel.x += info.dir.x * shove;
    this.#pushVel.y += info.dir.z * shove;
    this.#jerk = 1;
    this.onHurt?.(info);
    if (this.health > 0) return { killed: false };
    this.deaths++;
    // Shot from the front: falls on its back. From behind: on its face.
    const fromFront = info.dir.x * Math.sin(this.heading) - info.dir.z * Math.cos(this.heading) < 0;
    this.#down = { time: 0, supine: fromFront };
    this.#deadFor = 0;
    return { killed: true };
  }

  center(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.pos.x, this.pos.y + 1.0, this.pos.z);
  }

  /** Head centre in the world, if the model has loaded. */
  head(out: THREE.Vector3): boolean {
    const hb = this.avatar.hitbox;
    if (!hb) return false;
    this.avatar.toWorld(hb.head, out);
    return true;
  }

  update(dt: number): void {
    // Flinch spring, in small steps (stable at any frame rate).
    const p = this.#push, pv = this.#pushVel;
    for (let left = Math.min(dt, 0.25); left > 1e-6; left -= STEP) {
      const h = Math.min(STEP, left);
      pv.x += (-140 * p.x - 15 * pv.x) * h;
      pv.y += (-140 * p.y - 15 * pv.y) * h;
      p.x += pv.x * h;
      p.y += pv.y * h;
    }
    this.#jerk = Math.max(0, this.#jerk - dt * 5);

    const d = this.#down;
    if (d) {
      if (this.#gettingUp) {
        d.time -= dt * (DOWN_TIME / GET_UP);
        if (d.time <= 0) {
          this.#down = null;
          this.#gettingUp = false;
        }
      } else {
        d.time += dt;
        this.#deadFor += dt;
        if (this.#deadFor >= DUMMY_RESPAWN) this.revive();
      }
    }
    const m = this.motion;
    this.pos.set(this.home.x + p.x, 0, this.home.z + p.y);
    m.heading = this.heading;
    m.lookPitch = 0.3 * this.#jerk;
    m.down = this.#down;
    this.think(dt, m);
    this.avatar.update(dt, m);
  }

  /** Per-frame behaviour for subclasses (called while alive or down, before the body animates). */
  protected think(_dt: number, _m: AvatarMotion): void {}

  /** Stand back up with full health. */
  revive(): void {
    if (this.health > 0 && !this.#down) return;
    this.health = 100;
    if (this.#down) {
      this.#down.time = Math.min(this.#down.time, DOWN_TIME);
      this.#gettingUp = true;
    }
  }

  reset(): void {
    this.health = 100;
    this.hits = this.headshots = this.deaths = 0;
    this.#down = null;
    this.#gettingUp = false;
    this.heading = this.home.heading;
  }

  dispose(): void {
    this.avatar.dispose();
  }
}

/** A dummy with a pistol: once hit (or told to spar) it turns on the player and returns fire. */
class Sparring extends Dummy {
  /** Shooting back. */
  hot = false;
  shots = 0;
  readonly def: WeaponDef;
  readonly #hold: HoldInput;
  #raise = 0;
  #fireIn = 1.4;
  readonly #rng = new Rng(0x5a5a);
  /** Where the player is (chest), or null when there is nobody to shoot at. */
  target: THREE.Vector3 | null = null;

  constructor(
    id: string,
    modelId: string,
    home: { x: number; z: number; heading: number },
    library: CharacterLibrary,
    weapons: WeaponModels,
    parent: THREE.Object3D,
    readonly combat: CombatSystem,
    weaponId: string,
  ) {
    super(id, modelId, home, library, weapons, parent);
    this.def = weaponDef(weaponId)!;
    void weapons.load(weaponId);
    const d = this.def;
    this.#hold = {
      style: d.hold === 'pistol' ? 'pistol' : 'rifle', weight: 1, raise: 0, yaw: 0, pitch: 0, kick: 0,
      grip: d.grip, support: d.support, supportGrip: d.supportGrip, stock: d.stock,
    };
    this.onHurt = () => {
      this.hot = true;
    };
  }

  protected override think(dt: number, m: AvatarMotion): void {
    const h = this.#hold;
    h.kick *= Math.exp(-9 * dt);
    if (this.health <= 0 || this.down) {
      this.#raise = 0;
      return;
    }
    m.hold = h;
    m.weapon = this.def.id;
    const t = this.hot ? this.target : null;
    let facing = false;
    if (t) {
      const dx = t.x - this.pos.x, dz = t.z - this.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 80 && dist > 0.5) {
        const want = headingOf(dx, dz);
        const err = wrap(want - this.heading);
        this.heading = wrap(this.heading + THREE.MathUtils.clamp(err, -4 * dt, 4 * dt));
        h.pitch = Math.atan2(t.y - (this.pos.y + 1.42), dist);
        facing = Math.abs(err) < 0.12;
        this.#raise = Math.min(1, this.#raise + dt * 3);
      } else this.#raise = Math.max(0, this.#raise - dt * 2);
    } else {
      this.#raise = Math.max(0, this.#raise - dt * 2);
      this.heading = wrap(this.heading + THREE.MathUtils.clamp(wrap(this.home.heading - this.heading), -2 * dt, 2 * dt));
    }
    h.raise = this.#raise;
    m.heading = this.heading;
    if (!t || !facing || this.#raise < 0.95) return;
    this.#fireIn -= dt;
    if (this.#fireIn > 0) return;
    this.#fireIn = this.#rng.range(0.7, 1.5);
    // From the muzzle towards the player, with a marksman's error.
    const d = this.def;
    if (!this.avatar.weaponPoint(d.muzzle[0], d.muzzle[1], d.muzzle[2], _m)) return;
    _d.subVectors(t, _m).normalize();
    sampleCone(_d, 0.034, this.#rng, _aim);
    this.combat.fire(d, _m, _aim, this.id, this);
    h.kick = Math.min(1, h.kick + d.kick);
    this.shots++;
  }

  override reset(): void {
    super.reset();
    this.hot = false;
    this.shots = 0;
    this.#raise = 0;
  }
}

// --- the range ---------------------------------------------------------------------------------

function signTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#12181f';
  g.fillRect(0, 0, 256, 128);
  g.strokeStyle = '#ff9f43';
  g.lineWidth = 6;
  g.strokeRect(6, 6, 244, 116);
  g.fillStyle = '#f4f1ea';
  g.font = '800 76px "Barlow Condensed", "Arial Narrow", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export class FiringRange implements System {
  readonly name = 'firing-range';
  /** Before the combat system: bodies are posed when shots are resolved. */
  readonly phase = Phase.Animation + 10;
  readonly group = new THREE.Group();
  readonly plates: Plate[] = [];
  readonly dummies: Dummy[] = [];
  sparring!: Sparring;
  readonly #playerChest = new THREE.Vector3();

  constructor(
    readonly combat: CombatSystem,
    readonly library: CharacterLibrary,
    readonly weapons: WeaponModels,
  ) {
    this.group.name = 'firing-range';
  }

  init(ctx: Context): void {
    ctx.get(SceneToken).add(this.group);
    this.#build();
    const targets = this.combat.targets;
    for (const p of this.plates) targets.add(p);
    for (const d of this.dummies) targets.add(d);
    // The sparring partner stands down when the player falls.
    ctx.get(EventsToken).on('player:died', () => {
      this.sparring.hot = false;
    });

    registerDebug('range', () => this.state());
    /** Tell the sparring partner to start (or stop) shooting at the player. */
    registerDebug('rangeSpar', (on = true) => {
      this.sparring.hot = !!on;
      return this.sparring.hot;
    });
    registerDebug('rangeReset', () => {
      for (const p of this.plates) p.reset();
      for (const d of this.dummies) d.reset();
      this.combat.fx.clearHoles();
      return true;
    });
  }

  #build(): void {
    const mats = {
      plate: new THREE.MeshStandardMaterial({ color: 0xe9e5db, roughness: 0.55, metalness: 0.55 }),
      mark: new THREE.MeshStandardMaterial({ color: 0xe2572b, roughness: 0.6, metalness: 0.3 }),
      frame: new THREE.MeshStandardMaterial({ color: 0x2a2f36, roughness: 0.7, metalness: 0.6 }),
    };
    const rowX = (i: number) => F.lineX - F.rows[i]!;
    const plate = (row: number, z: number, r: number, y = 1.5) => {
      const p = new Plate(`plate:${this.plates.length + 1}`, rowX(row), y, z, r, mats);
      this.plates.push(p);
      this.group.add(p.group);
    };
    plate(0, -11, 0.2);
    plate(0, -9.5, 0.2);
    plate(0, -8, 0.2, 1.0);
    plate(1, -10, 0.25);
    plate(1, -7.5, 0.25);
    plate(2, -9, 0.35);
    plate(2, -5.5, 0.35);

    const east = Math.PI / 2;
    const dummy = (row: number, z: number, model: string) => {
      const d = new Dummy(`dummy:${this.dummies.length + 1}`, model, { x: rowX(row), z, heading: east }, this.library, undefined, this.group);
      this.dummies.push(d);
    };
    dummy(0, -3, 'street-m');
    dummy(0, -0.5, 'casual-f');
    dummy(1, -2, 'business-m');
    dummy(2, 0, 'street-m');
    this.sparring = new Sparring('sparring:1', 'street-m', { x: F.lineX - 18, z: 7, heading: east }, this.library, this.weapons, this.group, this.combat, 'weapon:viper_9mm');
    this.dummies.push(this.sparring);

    // The line, and a distance board beside each row.
    const paint = new THREE.MeshBasicMaterial({ color: 0xff9f43 });
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.14, F.z1 - F.z0), paint);
    line.rotation.x = -Math.PI / 2;
    line.position.set(F.lineX, 0.012, (F.z0 + F.z1) / 2);
    this.group.add(line);
    const board = new THREE.BoxGeometry(0.04, 0.5, 1);
    const postGeo = new THREE.BoxGeometry(0.06, 1.2, 0.06);
    F.rows.forEach((m, i) => {
      const mat = new THREE.MeshStandardMaterial({ map: signTexture(`${m} M`), roughness: 0.8, metalness: 0 });
      const b = new THREE.Mesh(board, [mat, mats.frame, mats.frame, mats.frame, mats.frame, mats.frame]);
      b.position.set(rowX(i), 1.45, F.z1 + 1.5);
      const post = new THREE.Mesh(postGeo, mats.frame);
      post.position.set(rowX(i), 0.6, F.z1 + 1.5);
      post.castShadow = b.castShadow = true;
      this.group.add(b, post);
    });
  }

  lateUpdate(dt: number): void {
    for (const p of this.plates) p.update(dt);
    // Who the sparring partner shoots at: the player, while alive and on foot.
    const player = this.combat.player;
    if (player.alive && !player.vehicle) {
      this.combat.playerTarget.center(this.#playerChest);
      this.#playerChest.y += 0.25;
      this.sparring.target = this.#playerChest;
    } else this.sparring.target = null;
    for (const d of this.dummies) d.update(dt);
  }

  state(): Record<string, unknown> {
    const r = (v: number) => Math.round(v * 1000) / 1000;
    return {
      line: { x: F.lineX, z0: F.z0, z1: F.z1 },
      plates: this.plates.map((p) => ({ id: p.id, hits: p.hits, x: p.x, y: p.y, z: p.z, radius: p.radius })),
      dummies: this.dummies.map((d) => {
        const head = d.head(_v) ? { x: r(_v.x), y: r(_v.y), z: r(_v.z) } : null;
        return {
          id: d.id, health: r(d.health), alive: d.alive, down: d.down, hits: d.hits, headshots: d.headshots, deaths: d.deaths,
          x: r(d.pos.x), y: r(d.pos.y), z: r(d.pos.z), head, loaded: d.avatar.loaded,
        };
      }),
      sparring: { id: this.sparring.id, hot: this.sparring.hot, shots: this.sparring.shots, health: r(this.sparring.health), weapon: this.sparring.def.id },
    };
  }

  dispose(): void {
    for (const d of this.dummies) d.dispose();
    this.group.removeFromParent();
  }
}
