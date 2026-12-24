import { BALANCE, DT, WEAPONS, falloffAt } from '../config/balance.ts';
import type { WeaponId, WeaponSpec } from '../config/balance.ts';
import { clamp01, copy, hypot, lerp, normalize, vec, yawOf } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import { think } from './brains.ts';
import { Fighter } from './fighter.ts';
import type { Brain, WeaponState } from './fighter.ts';
import { Folds } from './build.ts';
import { Fire } from './fire.ts';
import { stepFolding } from './folding.ts';
import { stepGadgets } from './gadgets.ts';
import { bodyDistance, chestY, hitFighter } from './hit.ts';
import { Ink } from './ink.ts';
import type { Flood } from './flood.ts';
import { Loot } from './loot.ts';
import { noiseOf } from './bots/senses.ts';
import type { Noise } from './bots/senses.ts';
import { stepMend } from './mend.ts';
import { stepMovement } from './movement.ts';
import { Physics } from './physics.ts';
import type { DamageCause, InputCommand, Level, SimEvent, Surface } from './types.ts';
import { Button } from './types.ts';
import { Wind } from './wind.ts';
import { applyLook, stepWeapons } from './weapons.ts';

export interface Projectile {
  id: number;
  weapon: WeaponId;
  owner: number;
  pos: Vec3;
  prevPos: Vec3;
  start: Vec3;
  vel: Vec3;
  life: number;
  damage: number;
}

/** A folding ring target. Upright ones can be hit. */
export interface Disc {
  id: number;
  x: number; y: number; z: number;
  /** Radius of the paper and of the inner ring. */
  radius: number;
  bull: number;
  up: boolean;
  upTime: number;
  /** Seconds since it last changed state, for the fold animation. */
  t: number;
}

export interface Trace {
  t: number;
  point: Vec3;
  fighter: Fighter | null;
  head: boolean;
  disc: Disc | null;
  normal: Vec3 | null;
  surface: Surface;
  /** Folded piece that was hit, or -1. */
  piece: number;
}

export interface Interactable {
  id: string;
  x: number; y: number; z: number;
  radius: number;
  label: string;
}

/** Whoever shoved a body moments ago answers for what it landed in. */
const pusher = (f: Fighter): number => (f.sinceShoved < 5 && f.shovedBy >= 0 ? f.shovedBy : f.id);

/** Rules layered on top of the world: the test yard now, a full match later. */
export interface Mode {
  readonly interactables: Interactable[];
  start(sim: Sim): void;
  step(sim: Sim): void;
  interact(sim: Sim, f: Fighter, id: string): void;
  /** Turns the points of a ring hit into what it is worth right now. */
  discStruck(points: number): number;
  discMissed(): void;
  /** The closing ink of a match. */
  readonly flood?: Flood | null;
  /** Sheets one piece costs this fighter where they stand. The usual price if left out. */
  foldCost?(f: Fighter): number;
  /** Whether a fighter is too far from every player to be worked out in full. Never, if left out. */
  far?(sim: Sim, f: Fighter, was: boolean): boolean;
  /** How many are left against how many usually are by now: 1 for as many, less for fewer. */
  crowd?(sim: Sim): number;
  /** Told about every hit that landed. */
  hurt?(target: Fighter, source: Fighter | null, amount: number): void;
}

export class Sim {
  readonly seed: number;
  readonly rng: Rng;
  readonly level: Level;
  readonly physics: Physics;
  readonly folds: Folds;
  readonly fire: Fire;
  readonly ink: Ink;
  readonly weather: Wind;
  readonly loot: Loot;
  readonly mode: Mode;
  tick = 0;
  fighters: Fighter[] = [];
  projectiles: Projectile[] = [];
  discs: Disc[] = [];
  shotsFired: number[] = [];
  private nextProjectile = 1;
  private queue: SimEvent[] = [];

  constructor(seed: number, level: Level, mode: Mode) {
    this.seed = seed;
    this.rng = new Rng(seed);
    this.level = level;
    this.physics = new Physics(level);
    this.folds = new Folds(this);
    this.mode = mode;
    this.weather = new Wind(seed);
    this.ink = new Ink(this);
    this.fire = new Fire(this);
    this.loot = new Loot(this);
    mode.start(this);
  }

  get time(): number { return this.tick * DT; }
  /** Metres per second. */
  get wind(): Vec3 { return this.weather.now; }

  foldCost(f: Fighter): number { return this.mode.foldCost?.(f) ?? BALANCE.fold.cost; }

  /** How strongly the air rises here, 0-1: over fire, over the great lanterns, and where wind meets a slope. */
  lift(at: Vec3): number {
    let hot = this.fire.updraft(at);
    for (const w of this.level.warm ?? []) {
      const d = hypot(at.x - w.x, at.z - w.z);
      if (d < w.radius && at.y > w.y && at.y < w.y + w.height) hot = Math.max(hot, clamp01((1 - d / w.radius) * 2.2) * clamp01((w.y + w.height - at.y) / 8));
    }
    const { heightAt } = this.level, ground = heightAt(at.x, at.z), above = at.y - ground, W = BALANCE.wind;
    if (above < W.ridgeHeight) {
      const { x, z } = this.wind, rise = (heightAt(at.x + 5, at.z) - heightAt(at.x - 5, at.z)) * x + (heightAt(at.x, at.z + 5) - heightAt(at.x, at.z - 5)) * z;
      hot = Math.max(hot, clamp01((rise / 10) * W.ridge) * clamp01(2 - (2 * above) / W.ridgeHeight));
    }
    return hot;
  }

  spawn(name: string, brain: Brain, x: number, y: number, z: number, yaw: number): Fighter {
    const f = new Fighter(this.fighters.length, name, brain);
    f.place(x, y, z, yaw);
    this.fighters.push(f);
    return f;
  }

  /** Searches made in this tick. They cost far more than anything else a bot does, so they take turns. */
  private readonly planned = { tick: -1, route: 0, local: 0, cover: 0 };
  mayPlan(what: 'route' | 'local' | 'cover'): boolean {
    const p = this.planned;
    if (p.tick !== this.tick) { p.tick = this.tick; p.route = p.local = p.cover = 0; }
    if (p[what] >= BALANCE.bots.plans[what]) return false;
    p[what]++;
    return true;
  }

  /** What could be heard during the last half second, for ears that belong to nobody at the screen. */
  readonly noises: Noise[] = [];

  readonly emit = (e: SimEvent): void => { this.queue.push(e); noiseOf(this, e); };

  /** Hands over everything that happened since the last call. */
  drain(): SimEvent[] {
    const q = this.queue;
    this.queue = [];
    return q;
  }

  /** Advances one tick. `commands` maps fighter ids to input; the rest think for themselves. */
  step(commands: ReadonlyMap<number, InputCommand>): void {
    this.tick++;
    while (this.noises.length > 0 && this.noises[0]!.tick < this.tick - 30) this.noises.shift();
    this.physics.sync();
    this.weather.step(this.emit);
    this.ink.step();

    for (const f of this.fighters) {
      copy(f.prevPos, f.pos);
      f.prevYaw = f.yaw;
      f.prevPitch = f.pitch;
      f.prevEye = f.eye + f.stepOffset;
      f.prevAds = f.ads;
      f.prevShoulderT = f.shoulderT;
      f.sinceHurt += DT;
      f.sinceShoved += DT;
      if ((this.tick + f.id) % 20 === 0) f.far = this.mode.far?.(this, f, f.far) ?? false;
      const given = commands.get(f.id);
      if (given) Object.assign(f.command, given); else think(this, f, f.command);
    }

    // Shots resolve before anyone moves, against the positions that were on screen.
    for (const f of this.fighters) {
      if (!f.alive) continue;
      applyLook(f, f.command.lookYaw, f.command.lookPitch);
      if (f.away) continue;
      const mending = stepMend(this, f, f.command);
      stepWeapons(this, f, f.command, stepFolding(this, f, f.command) || mending);
      stepGadgets(this, f, f.command);
      this.stepInteract(f, f.command);
    }
    for (const f of this.fighters) {
      if (!f.here) { f.downTime += DT; f.prevButtons = f.command.buttons; continue; }
      stepMovement(this, f, f.command);
      this.stepInk(f);
      this.stepFlames(f);
      f.prevButtons = f.command.buttons;
    }
    this.separate();
    this.stepProjectiles();
    this.fire.step();
    this.folds.step();
    this.loot.step();
    this.stepDiscs();
    this.mode.step(this);
  }

  private stepInteract(f: Fighter, cmd: InputCommand): void {
    if (!(cmd.buttons & ~f.prevButtons & Button.Interact)) return;
    const target = this.nearestInteractable(f);
    if (!target) return;
    if (this.loot.use(f, target.id)) return;
    this.emit({ type: 'interact', fighter: f.id, target: target.id });
    this.mode.interact(this, f, target.id);
  }

  nearestInteractable(f: Fighter): Interactable | null {
    let best: Interactable | null = null;
    let bestD = Infinity;
    for (const it of this.mode.interactables) {
      const d = hypot(it.x - f.pos.x, it.y - f.pos.y, it.z - f.pos.z);
      if (d < it.radius && d < bestD) { best = it; bestD = d; }
    }
    return best ?? this.loot.offer(f);
  }

  private stepInk(f: Fighter): void {
    if (!f.inInk) { f.inkClock = 0; return; }
    f.inkClock += DT;
    const ink = BALANCE.ink;
    if (f.inkClock < ink.tickInterval) return;
    f.inkClock -= ink.tickInterval;
    const amount = this.ink.damage * ink.tickInterval * (f.laminate > 0 ? ink.laminateScale : 1);
    this.damage(f, amount, pusher(f), 'ink', f.pos, vec(0, -1, 0), false, 0);
  }

  /** Paper burns: a body that touches flames stays alight for a moment, unless it is wet or smothers them. */
  private stepFlames(f: Fighter): void {
    const F = BALANCE.fire;
    const out = (how: 'burnt' | 'slide' | 'ink'): void => { f.alight = f.fireClock = 0; this.emit({ type: 'alight', fighter: f.id, on: false, how }); };
    if (f.inInk) f.soaked = BALANCE.wet.fighter; else f.soaked = Math.max(0, f.soaked - DT);
    if ((this.tick + f.id) % 6 === 0 && f.soaked <= 0) {
      const by = this.fire.touching(f);
      if (by !== null) this.light(f, by);
    }
    if (f.alight <= 0) return;
    if (f.soaked > 0) { out('ink'); return; }
    if (f.motion === 'slide' && f.slideTime > F.smother) { out('slide'); return; }
    f.alight -= DT;
    f.fireClock += DT;
    if (f.fireClock >= F.tickInterval) {
      f.fireClock -= F.tickInterval;
      this.damage(f, F.damagePerSecond * F.tickInterval, f.fireBy >= 0 ? f.fireBy : f.id, 'fire', { x: f.pos.x, y: chestY(f), z: f.pos.z }, vec(0, 1, 0), false, 0);
    }
    if (f.alight <= 0 && f.alive) out('burnt');
  }

  /** Sets a body alight, or keeps it burning. */
  light(f: Fighter, by: number): void {
    if (f.soaked > 0 || !f.here) return;
    if (f.alight <= 0) { f.fireClock = 0; this.emit({ type: 'alight', fighter: f.id, on: true, how: 'flames' }); }
    f.alight = BALANCE.fire.alight;
    f.fireBy = by;
  }

  /** Bodies push each other apart gently instead of blocking like walls. */
  private separate(): void {
    const min = BALANCE.body.radius * 2;
    const list = this.fighters;
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!;
      if (!a.here || a.motion === 'mantle' || a.motion === 'reel') continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j]!;
        if (!b.here || b.motion === 'mantle' || b.motion === 'reel') continue;
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min || Math.abs(a.pos.y - b.pos.y) > a.height) continue;
        const d = Math.sqrt(d2) || 1e-3;
        const push = ((min - d) * 0.25) / d;
        this.nudge(a, -dx * push, -dz * push);
        this.nudge(b, dx * push, dz * push);
      }
    }
  }

  private nudge(f: Fighter, dx: number, dz: number): void {
    const r = this.physics.move(f.crouched ? 'crouch' : 'stand', f.pos, dx, 0, dz, { dx: 0, dy: 0, dz: 0 });
    f.pos.x += r.dx;
    f.pos.z += r.dz;
  }

  // -------------------------------------------------------------- queries

  nearestFighter(o: Vec3, d: Vec3, max: number, ignore: Fighter | null): { fighter: Fighter; t: number; head: boolean } | null {
    let best: { fighter: Fighter; t: number; head: boolean } | null = null;
    for (const f of this.fighters) {
      if (f === ignore || !f.here) continue;
      const hit = hitFighter(f, o, d, best ? best.t : max);
      if (hit) best = { fighter: f, t: hit.t, head: hit.head };
    }
    return best;
  }

  nearestDisc(o: Vec3, d: Vec3, max: number): { disc: Disc; t: number } | null {
    let best: { disc: Disc; t: number } | null = null;
    if (Math.abs(d.z) < 1e-6) return null;
    for (const disc of this.discs) {
      if (!disc.up) continue;
      const t = (disc.z - o.z) / d.z;
      if (t < 0 || t > (best ? best.t : max)) continue;
      const x = o.x + d.x * t - disc.x, y = o.y + d.y * t - disc.y;
      if (x * x + y * y <= disc.radius * disc.radius) best = { disc, t };
    }
    return best;
  }

  /** First thing along a ray: a fighter, a ring target, or the world. */
  trace(shooter: Fighter | null, o: Vec3, d: Vec3, max: number): Trace {
    const world = this.physics.castRay(o, d, max);
    let t = world ? world.t : max;
    const body = this.nearestFighter(o, d, t, shooter);
    if (body) t = body.t;
    const disc = this.nearestDisc(o, d, t);
    if (disc) t = disc.t;
    return {
      t,
      point: { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t },
      fighter: disc ? null : body?.fighter ?? null,
      head: !disc && (body?.head ?? false),
      disc: disc?.disc ?? null,
      normal: !disc && !body && world ? world.normal : null,
      surface: world?.surface ?? 'paper',
      piece: !disc && !body && world ? world.piece : -1,
    };
  }

  // -------------------------------------------------------------- damage

  damage(
    target: Fighter, raw: number, source: number, cause: DamageCause, point: Vec3, dir: Vec3,
    headshot: boolean, distance: number,
  ): number {
    if (!target.here || raw <= 0) return 0;
    const amount = Math.round(raw);
    if (amount <= 0) return 0;
    // Falling folds you up from the inside; laminate does not help.
    const toLaminate = cause === 'fall' ? 0 : Math.min(target.laminate, amount);
    const toHealth = Math.min(target.health, amount - toLaminate);
    const had = target.laminate;
    target.laminate -= toLaminate;
    target.health -= toHealth;
    target.sinceHurt = 0;
    const defeated = target.health <= 0, from = this.fighters[source] ?? null;
    if (from && from !== target) { from.tally.dealt += toLaminate + toHealth; if (cause !== 'ink' && cause !== 'fire') from.tally.hits++; }
    this.mode.hurt?.(target, from, toLaminate + toHealth);
    this.emit({
      type: 'damage', target: target.id, source, cause, amount: toLaminate + toHealth, toLaminate, toHealth,
      headshot, brokeLaminate: had > 0 && target.laminate <= 0, defeated,
      point: { ...point }, dir: { ...dir }, distance,
    });
    if (defeated) {
      target.alive = false;
      target.motion = 'down';
      target.downTime = 0;
      target.ads = 0;
      const by = this.fighters[source];
      target.report = {
        by: source, cause, headshot,
        distance: by && by !== target ? hypot(by.pos.x - target.pos.x, by.pos.y - target.pos.y, by.pos.z - target.pos.z) : 0,
        bearing: by && by !== target ? yawOf(by.pos.x - target.pos.x, by.pos.z - target.pos.z) : target.yaw,
        left: { health: by?.health ?? 0, laminate: by?.laminate ?? 0 },
      };
    }
    return toLaminate + toHealth;
  }

  hitDisc(disc: Disc, point: Vec3, by: Fighter): void {
    if (!disc.up) return;
    const bull = hypot(point.x - disc.x, point.y - disc.y) <= disc.bull;
    disc.up = false;
    disc.t = 0;
    const points = this.mode.discStruck(bull ? BALANCE.yard.drillBull : BALANCE.yard.drillHit);
    this.emit({ type: 'disc', disc: disc.id, points, bull, point: { ...point }, fighter: by.id });
  }

  // -------------------------------------------------------------- projectiles

  launch(f: Fighter, w: WeaponState, spec: WeaponSpec, origin: Vec3, dir: Vec3, damage: number): void {
    const p = spec.projectile!;
    this.projectiles.push({
      id: this.nextProjectile++, weapon: w.id, owner: f.id,
      pos: { ...origin }, prevPos: { ...origin }, start: { ...origin },
      vel: vec(dir.x * p.speed, dir.y * p.speed, dir.z * p.speed),
      life: p.life, damage,
    });
  }

  private stepProjectiles(): void {
    const dir = vec();
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i]!;
      const spec = WEAPONS[p.weapon];
      copy(p.prevPos, p.pos);
      p.life -= DT;
      p.vel.y -= spec.projectile!.gravity * DT;
      copy(dir, p.vel);
      const speed = normalize(dir);
      const reach = speed * DT;
      const owner = this.fighters[p.owner] ?? null;
      const hit = this.trace(owner, p.pos, dir, reach);
      const struck = hit.fighter !== null || hit.disc !== null || hit.normal !== null;
      if (!struck && p.life > 0) {
        p.pos.x += dir.x * reach; p.pos.y += dir.y * reach; p.pos.z += dir.z * reach;
        if (p.pos.y > this.ink.at(p.pos.x, p.pos.z) - 0.3) continue;
      }
      copy(p.pos, hit.point);
      this.projectiles.splice(i, 1);
      if (spec.splash) {
        this.explode(p, hit.point, hit.normal ?? vec(0, 1, 0), hit.fighter, hit.piece);
      } else if (hit.fighter) {
        const d = hypot(hit.point.x - p.start.x, hit.point.y - p.start.y, hit.point.z - p.start.z);
        this.damage(hit.fighter, p.damage * falloffAt(spec, d) * (hit.head ? spec.headshot : 1), p.owner, p.weapon, hit.point, dir, hit.head, d);
      } else if (hit.normal) {
        this.emit({ type: 'impact', weapon: p.weapon, point: hit.point, normal: hit.normal, surface: hit.surface, piece: hit.piece });
        if (hit.piece >= 0) {
          const d = hypot(hit.point.x - p.start.x, hit.point.y - p.start.y, hit.point.z - p.start.z);
          this.folds.damage(hit.piece, p.damage * falloffAt(spec, d) * spec.structure, p.owner, p.weapon, hit.point, hit.normal);
        }
      }
      if (hit.disc && owner) this.hitDisc(hit.disc, hit.point, owner);
    }
  }

  private explode(p: Projectile, at: Vec3, normal: Vec3, direct: Fighter | null, piece: number): void {
    const splash = WEAPONS[p.weapon].splash!;
    this.emit({ type: 'explosion', point: { ...at }, normal: { ...normal }, radius: splash.radius, ignites: splash.ignites, source: p.owner });
    const eye = { x: at.x + normal.x * 0.15, y: at.y + normal.y * 0.15, z: at.z + normal.z * 0.15 };
    for (const f of this.fighters) {
      if (!f.here) continue;
      const d = f === direct ? 0 : bodyDistance(f, at);
      if (d > splash.radius) continue;
      const chest = { x: f.pos.x, y: chestY(f), z: f.pos.z };
      if (f !== direct && !this.physics.clear(eye, chest)) continue;
      const share = lerp(1, splash.edge, clamp01(d / splash.radius));
      const self = f.id === p.owner;
      const dir = vec(chest.x - at.x, chest.y - at.y + 0.5, chest.z - at.z);
      normalize(dir);
      const from = hypot(at.x - p.start.x, at.y - p.start.y, at.z - p.start.z);
      this.damage(f, p.damage * share * (self ? splash.selfScale : 1), p.owner, p.weapon, chest, dir, false, from);
      const push = splash.knockback * share;
      f.vel.x += dir.x * push;
      f.vel.z += dir.z * push;
      f.vel.y = Math.max(f.vel.y, 0) + dir.y * push * 0.8;
      if (f.motion !== 'mantle' && f.motion !== 'glide' && f.alive) {
        f.grounded = false;
        f.motion = 'air';
        f.jumpedFromGround = true;
      }
    }
    this.folds.blast(at, splash.radius, splash.edge, p.damage, p.owner, p.weapon, piece);
    if (splash.ignites) {
      this.fire.ignite(at, splash.radius, p.owner, piece);
      if (direct) this.light(direct, p.owner);
    }
    for (const disc of this.discs) {
      if (!disc.up || !this.fighters[p.owner]) continue;
      if (hypot(disc.x - at.x, disc.y - at.y, disc.z - at.z) < splash.radius * 0.6) {
        this.hitDisc(disc, vec(disc.x + disc.radius * 0.7, disc.y, disc.z), this.fighters[p.owner]!);
      }
    }
  }

  private stepDiscs(): void {
    for (const d of this.discs) {
      d.t += DT;
      if (d.up) {
        d.upTime -= DT;
        if (d.upTime <= 0) { d.up = false; d.t = 0; this.mode.discMissed(); }
      }
    }
  }

  /** A compact fingerprint of the state. Two runs with the same seed and input must match. */
  hash(): string {
    let h = 0x811c9dc5;
    const f64 = new Float64Array(1);
    const bytes = new Uint8Array(f64.buffer);
    const add = (n: number) => {
      f64[0] = n;
      for (const b of bytes) h = Math.imul(h ^ b, 0x01000193);
    };
    add(this.tick);
    for (const s of this.rng.state()) add(s);
    for (const f of this.fighters) {
      add(f.pos.x); add(f.pos.y); add(f.pos.z); add(f.vel.x); add(f.vel.y); add(f.vel.z);
      add(f.yaw); add(f.pitch); add(f.health); add(f.laminate); add(f.weapon?.mag ?? -1); add(f.folding); add(f.stock); add(f.sheets[f.stock]!);
      add(f.alight); add(f.soaked); for (const g of f.gadgets) add(g.charge);
    }
    this.loot.digest(add);
    this.weather.digest(add); this.ink.digest(add); this.fire.digest(add);
    for (const p of this.folds.pieces.values()) { add(p.id); add(p.x); add(p.y); add(p.z); add(p.dir); add(p.cut); add(p.hp); add(p.fallAt); add(p.wet); }
    for (const p of this.projectiles) { add(p.pos.x); add(p.pos.y); add(p.pos.z); }
    return (h >>> 0).toString(16);
  }
}
