import { BALANCE, DT, PELLET_PATTERN, RARITIES, WEAPONS, falloffAt } from '../config/balance.ts';
import type { RaritySpec, WeaponSpec } from '../config/balance.ts';
import { DEG, TAU, addScaled, approach, clamp01, copy, damp, dot, lerp, normalize, vec } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { computeRig, makeRig, rayStart } from './aim.ts';
import type { Rig } from './aim.ts';
import type { Fighter, WeaponState } from './fighter.ts';
import type { Sim } from './sim.ts';
import { Button } from './types.ts';
import type { InputCommand } from './types.ts';

const A = BALANCE.aim;
const rig = makeRig();
const aimPoint = vec();

export function fighterRig(sim: Sim, f: Fighter, out: Rig): Rig {
  const spec = f.weapon ? WEAPONS[f.weapon.id] : null;
  return computeRig(sim.physics, {
    x: f.pos.x, y: f.pos.y, z: f.pos.z,
    eye: f.eye + f.stepOffset,
    yaw: f.yaw, pitch: f.pitch,
    ads: f.ads,
    shoulder: f.shoulderT,
    glide: f.motion === 'glide' ? clamp01(f.glideTime / 0.35) : 0,
    scope: spec?.scoped ? scopeBlend(f.ads) : 0,
  }, out);
}

/** The scoped view takes over in the last part of the raise. */
export const scopeBlend = (ads: number): number => clamp01((ads - 0.72) / 0.28);

/** Half-angle of the shot cone in degrees, everything included. */
export function currentSpreadDeg(f: Fighter): number {
  const w = f.weapon;
  if (!w) return 0;
  const spec = WEAPONS[w.id];
  const rarity = RARITIES[w.rarity]!;
  const steady = lerp(1, 0.32, f.ads);
  const speed = clamp01(Math.hypot(f.vel.x, f.vel.z) / BALANCE.move.sprint);
  let spread = lerp(spec.hipSpreadDeg, spec.adsSpreadDeg, f.ads) * rarity.spread;
  spread += f.bloom * steady * rarity.spread;
  spread += speed * A.movingSpreadDeg * steady * (spec.scoped ? 1.6 : 1);
  if (!f.grounded) spread += A.airSpreadDeg * lerp(1, 0.5, f.ads);
  if (f.crouched || f.motion === 'slide') spread *= A.crouchSpreadScale;
  return spread;
}

/** `down` lowers the weapon while a sheet is being folded. Reloading and recovering carry on. */
export function stepWeapons(sim: Sim, f: Fighter, cmd: InputCommand, down = false): void {
  const quiet = down ? ~(Button.Fire | Button.Aim | Button.Reload | Button.Next | Button.Prev) : f.triggerSpent ? ~Button.Fire : -1;
  const pressed = cmd.buttons & ~f.prevButtons & quiet;
  const held = cmd.buttons & quiet;

  f.sinceShot += DT;
  f.cooldown -= DT;
  recover(f);

  if (!down) selectSlot(sim, f, cmd, pressed);
  if (pressed & Button.Shoulder) f.shoulder = -f.shoulder;

  const w = f.weapon;
  if (!w) return;
  const spec = WEAPONS[w.id];
  const rarity = RARITIES[w.rarity]!;

  const canAim = (held & Button.Aim) !== 0 && f.equipLeft <= 0 && f.motion !== 'glide' && f.motion !== 'mantle' && f.motion !== 'reel'
    && !(spec.scoped && f.reloadLeft > 0);
  f.ads = approach(f.ads, canAim ? 1 : 0, DT / spec.adsTime);

  f.equipLeft = Math.max(0, f.equipLeft - DT);
  f.bloom = Math.max(0, f.bloom - spec.bloomRecoverDegPerSec * rarity.recover * DT);

  const trigger = (held & Button.Fire) !== 0;
  f.fireBuffer = pressed & Button.Fire ? A.fireBuffer : Math.max(0, f.fireBuffer - DT);
  const wants = trigger || f.fireBuffer > 0;
  const busy = f.motion === 'glide' || f.motion === 'mantle' || f.motion === 'reel' || f.equipLeft > 0;

  stepReload(sim, f, w, spec, rarity, pressed, wants);

  if (!wants || busy || f.reloadLeft > 0) {
    f.firing = false;
    return;
  }
  if (!f.firing) {
    f.firing = true;
    f.cooldown = Math.max(f.cooldown, 0);
  }
  if (w.mag <= 0) {
    f.firing = false;
    if (pressed & Button.Fire) sim.emit({ type: 'dry', fighter: f.id });
    if (f.refills[w.id] > 0 || f.infiniteReserve) startReload(sim, f, w, spec, rarity);
    return;
  }
  // The remainder carries over, so the average rate is exact although ticks are 1/60 s.
  while (f.cooldown <= 0 && w.mag > 0) {
    fire(sim, f, w, spec, rarity);
    f.cooldown += 1 / spec.shotsPerSecond;
    f.fireBuffer = 0;
  }
}

function recover(f: Fighter): void {
  // Feed the pending kick into the view over a few ticks: sharp, but not a teleport.
  const share = 0.42;
  const ky = f.kickYaw * share, kp = f.kickPitch * share;
  f.kickYaw -= ky; f.kickPitch -= kp;
  f.yaw += ky; f.pitch += kp;
  f.debtYaw += ky; f.debtPitch += kp;

  const w = f.weapon;
  if (!w) return;
  const spec = WEAPONS[w.id];
  if (f.sinceShot > spec.recoilRecoverDelay) {
    const k = damp(spec.recoilRecoverPerSec, DT);
    const ry = f.debtYaw * k, rp = f.debtPitch * k;
    f.yaw -= ry; f.pitch -= rp;
    f.debtYaw -= ry; f.debtPitch -= rp;
  }
  if (f.sinceShot > 1.4 / spec.shotsPerSecond) f.burst = Math.max(0, f.burst - 24 * DT);
}

/** Pulling against the recoil pays off the debt, so the view does not dip when the burst ends. */
export function applyLook(f: Fighter, dYaw: number, dPitch: number): void {
  if (dPitch * f.debtPitch < 0) {
    const paid = Math.min(Math.abs(dPitch), Math.abs(f.debtPitch));
    f.debtPitch -= Math.sign(f.debtPitch) * paid;
  }
  if (dYaw * f.debtYaw < 0) {
    const paid = Math.min(Math.abs(dYaw), Math.abs(f.debtYaw));
    f.debtYaw -= Math.sign(f.debtYaw) * paid;
  }
  f.yaw += dYaw;
  const limit = BALANCE.camera.pitchLimitDeg * DEG;
  f.pitch = Math.min(limit, Math.max(-limit, f.pitch + dPitch));
}

function selectSlot(sim: Sim, f: Fighter, cmd: InputCommand, pressed: number): void {
  let next = -1;
  if (cmd.slot >= 0 && cmd.slot < f.slots.length) next = cmd.slot;
  const cycle = (pressed & Button.Next ? 1 : 0) - (pressed & Button.Prev ? 1 : 0);
  if (cycle !== 0) {
    const n = f.slots.length;
    for (let i = 1; i <= n; i++) {
      const k = (((f.active + cycle * i) % n) + n) % n;
      if (f.slots[k]) { next = k; break; }
    }
  }
  if (next < 0 || next === f.active || !f.slots[next]) return;
  f.active = next;
  const w = f.slots[next]!;
  const duration = WEAPONS[w.id].equip * RARITIES[w.rarity]!.equip;
  f.equipLeft = duration;
  f.reloadLeft = 0;
  f.cooldown = Math.max(0, Math.min(f.cooldown, 0.1));
  f.ads = Math.min(f.ads, 0.4);
  f.bloom = 0;
  f.burst = 0;
  sim.emit({ type: 'equip', fighter: f.id, weapon: w.id, duration });
}

function startReload(sim: Sim, f: Fighter, w: WeaponState, spec: WeaponSpec, rarity: RaritySpec): void {
  if (f.reloadLeft > 0 || w.mag >= spec.magazine || (f.refills[w.id] <= 0 && !f.infiniteReserve)) return;
  f.reloadLeft = spec.reload * rarity.reload + (spec.reloadPerRound ? 0.12 : 0);
  sim.emit({ type: 'reload', fighter: f.id, weapon: w.id, phase: 'start', duration: f.reloadLeft });
}

function stepReload(
  sim: Sim, f: Fighter, w: WeaponState, spec: WeaponSpec, rarity: RaritySpec, pressed: number, wants: boolean,
): void {
  if (f.reloadLeft <= 0) {
    const idleEmpty = w.mag === 0 && f.sinceShot > 0.28 && f.equipLeft <= 0;
    if (((pressed & Button.Reload) !== 0 || idleEmpty) && f.motion !== 'glide' && f.motion !== 'mantle') {
      startReload(sim, f, w, spec, rarity);
    }
    return;
  }
  // Round-by-round reloads stop the moment you want to shoot.
  if (spec.reloadPerRound && wants && w.mag > 0) {
    f.reloadLeft = 0;
    f.cooldown = Math.max(f.cooldown, 0);
    sim.emit({ type: 'reload', fighter: f.id, weapon: w.id, phase: 'cancel', duration: 0 });
    return;
  }
  f.reloadLeft -= DT;
  if (f.reloadLeft > 0) return;
  const want = spec.reloadPerRound ? 1 : spec.magazine - w.mag;
  const got = f.infiniteReserve ? want : Math.min(want, f.refills[w.id]);
  w.mag += got;
  if (!f.infiniteReserve) f.refills[w.id] -= got;
  const more = spec.reloadPerRound && w.mag < spec.magazine && (f.refills[w.id] > 0 || f.infiniteReserve);
  f.reloadLeft = more ? spec.reload * rarity.reload : 0;
  sim.emit({ type: 'reload', fighter: f.id, weapon: w.id, phase: more ? 'round' : 'end', duration: f.reloadLeft });
}

/** What the crosshair covers: the nearest thing along the view past the shooter's own body. */
export function crosshairPoint(sim: Sim, f: Fighter, r: Rig, out: Vec3): { distance: number; fighter: Fighter | null } {
  const start = rayStart(r);
  const from = { x: r.cam.x + r.forward.x * start, y: r.cam.y + r.forward.y * start, z: r.cam.z + r.forward.z * start };
  const world = sim.physics.castRay(from, r.forward, A.maxRange);
  let t = world ? world.t : A.maxRange;
  const body = sim.nearestFighter(from, r.forward, t, f);
  if (body) t = body.t;
  const disc = sim.nearestDisc(from, r.forward, t);
  if (disc) t = disc.t;
  out.x = from.x + r.forward.x * t;
  out.y = from.y + r.forward.y * t;
  out.z = from.z + r.forward.z * t;
  return { distance: t, fighter: body?.fighter ?? null };
}

/**
 * Follows a lobbed shot until it lands. Returns the straight-line distance from the start, and
 * fills `path` with points for the preview if one is given.
 */
export function followArc(sim: Sim, f: Fighter, from: Vec3, dir: Vec3, spec: WeaponSpec, path?: Vec3[]): number {
  const shot = spec.projectile!;
  const step = 0.05;
  const p = { ...from };
  const vel = { x: dir.x * shot.speed, y: dir.y * shot.speed, z: dir.z * shot.speed };
  const d = vec();
  path?.push({ ...p });
  for (let time = 0; time < 3.2; time += step) {
    // Middle-of-step velocity keeps this in line with the 60 Hz integration.
    d.x = vel.x; d.y = vel.y - shot.gravity * step * 0.5; d.z = vel.z;
    const reach = normalize(d) * step;
    const hit = sim.trace(f, p, d, reach);
    const struck = hit.fighter !== null || hit.disc !== null || hit.normal !== null;
    copy(p, hit.point);
    vel.y -= shot.gravity * step;
    path?.push({ ...p });
    if (struck || p.y < sim.ink.at(p.x, p.z)) break;
  }
  return Math.hypot(p.x - from.x, p.y - from.y, p.z - from.z);
}

/** Direction from the muzzle to whatever the crosshair covers. */
export function shotDirection(sim: Sim, f: Fighter, r: Rig, out: Vec3): Vec3 {
  const spec = f.weapon ? WEAPONS[f.weapon.id] : null;
  if (spec?.splash) {
    // You aim a lobbed shot above its target, so the crosshair point is useless. Meet the view
    // line at the distance where the shot will land instead.
    const start = rayStart(r);
    copy(aimPoint, r.cam);
    addScaled(aimPoint, aimPoint, r.forward, start);
    const reach = Math.max(4, followArc(sim, f, { ...aimPoint }, r.forward, spec));
    addScaled(aimPoint, aimPoint, r.forward, reach);
  } else {
    crosshairPoint(sim, f, r, aimPoint);
  }
  out.x = aimPoint.x - r.muzzle.x;
  out.y = aimPoint.y - r.muzzle.y;
  out.z = aimPoint.z - r.muzzle.z;
  const l = normalize(out);
  // Hugging a wall can put the crosshair point beside or behind the muzzle.
  if (l < 0.7 || dot(out, r.forward) < Math.cos(A.maxConvergeDeg * DEG)) copy(out, r.forward);
  return out;
}

const u = vec();
const v = vec();
const base = vec();

/** Tilts `d` by the angles a, b (radians) in its own frame. */
function tilt(d: Vec3, a: number, b: number): Vec3 {
  const l = Math.hypot(d.x, d.z) || 1;
  u.x = -d.z / l; u.y = 0; u.z = d.x / l;
  v.x = -u.z * d.y; v.y = u.z * d.x - u.x * d.z; v.z = u.x * d.y;
  const out = { x: d.x + u.x * a + v.x * b, y: d.y + u.y * a + v.y * b, z: d.z + u.z * a + v.z * b };
  normalize(out);
  return out;
}

function fire(sim: Sim, f: Fighter, w: WeaponState, spec: WeaponSpec, rarity: RaritySpec): void {
  fighterRig(sim, f, rig);
  shotDirection(sim, f, rig, base);
  const spread = currentSpreadDeg(f) * DEG;
  const origin = { ...rig.muzzle };
  const rng = sim.rng;

  const r0 = spread * rng.next() ** 0.7, a0 = TAU * rng.next();
  const centre = tilt(base, r0 * Math.cos(a0), r0 * Math.sin(a0));
  const ends: Vec3[] = [];
  const damage = spec.damage * rarity.damage;

  if (spec.projectile) {
    sim.launch(f, w, spec, origin, centre, damage);
  } else {
    const twist = spec.pellets > 1 ? rng.next() * TAU : 0;
    const totals = new Map<Fighter, { amount: number; head: boolean; point: Vec3; t: number }>();
    const struck = new Map<number, { amount: number; point: Vec3; normal: Vec3 }>();
    for (let i = 0; i < spec.pellets; i++) {
      let d = centre;
      if (spec.pellets > 1) {
        const [px, py] = PELLET_PATTERN[i % PELLET_PATTERN.length]!;
        const s = spec.patternDeg * rarity.spread * DEG;
        const c = Math.cos(twist), n = Math.sin(twist);
        d = tilt(centre, (px * c - py * n) * s, (px * n + py * c) * s);
      }
      const hit = sim.trace(f, origin, d, A.maxRange);
      ends.push(hit.point);
      if (hit.fighter) {
        const amount = damage * falloffAt(spec, hit.t) * (hit.head ? spec.headshot : 1);
        const sum = totals.get(hit.fighter);
        if (sum) { sum.amount += amount; sum.head ||= hit.head; } else {
          totals.set(hit.fighter, { amount, head: hit.head, point: hit.point, t: hit.t });
        }
      } else if (hit.disc) {
        sim.hitDisc(hit.disc, hit.point, f);
      } else if (hit.normal) {
        sim.emit({ type: 'impact', weapon: spec.id, point: hit.point, normal: hit.normal, surface: hit.surface, piece: hit.piece });
        if (hit.piece >= 0) {
          const amount = damage * falloffAt(spec, hit.t) * spec.structure, sum = struck.get(hit.piece);
          if (sum) sum.amount += amount; else struck.set(hit.piece, { amount, point: hit.point, normal: hit.normal });
        }
      }
    }
    for (const [id, s] of struck) sim.folds.damage(id, s.amount, f.id, spec.id, s.point, s.normal);
    for (const [target, sum] of totals) {
      sim.damage(target, sum.amount, f.id, spec.id, sum.point, centre, sum.head, sum.t);
    }
  }

  w.mag--;
  sim.shotsFired[f.id] = (sim.shotsFired[f.id] ?? 0) + 1;
  f.tally.shots++;
  sim.emit({ type: 'shot', fighter: f.id, weapon: spec.id, rarity: w.rarity, origin, dir: centre, ends, last: w.mag === 0 });

  // Recoil and bloom.
  const n = spec.recoil.length;
  const i = Math.floor(f.burst);
  const k = i < n ? i : n - spec.recoilLoop + ((i - n) % spec.recoilLoop);
  const [ry, rp] = spec.recoil[k]!;
  const scale = rarity.recoil * lerp(1, A.adsRecoilScale, f.ads) * (f.crouched ? A.crouchRecoilScale : 1);
  f.kickYaw += (ry + rng.signed() * spec.recoilJitterDeg) * scale * DEG;
  f.kickPitch += (rp + rng.signed() * spec.recoilJitterDeg) * scale * DEG;
  f.burst += 1;
  f.bloom = Math.min(spec.bloomMaxDeg, f.bloom + spec.bloomPerShotDeg);
  f.sinceShot = 0;
  if (spec.selfPush > 0) {
    const s = spec.selfPush * (f.grounded ? 0.7 : 1);
    f.vel.x -= centre.x * s;
    f.vel.z -= centre.z * s;
    if (!f.grounded) f.vel.y -= centre.y * s;
  }
}
