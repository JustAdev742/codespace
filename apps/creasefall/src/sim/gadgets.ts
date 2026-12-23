import { BALANCE, DT, GADGETS, STOCKS } from '../config/balance.ts';
import { DEG, clamp01, forwardOf, lerp, normalize, vec } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Fighter } from './fighter.ts';
import { BURNING } from './fire.ts';
import { chestY } from './hit.ts';
import type { Sim } from './sim.ts';
import { Button } from './types.ts';
import type { InputCommand } from './types.ts';

const F = BALANCE.fan;
const CONE = Math.cos(F.halfAngleDeg * DEG);
const DOWN = vec(0, -1, 0);

/** Fan and blotter: refills, swapping, and using the chosen one. They leave the weapon where it is. */
export function stepGadgets(sim: Sim, f: Fighter, cmd: InputCommand): void {
  f.sinceGadget += DT;
  f.gadgetWait -= DT;
  for (const g of f.gadgets) g.charge = Math.min(GADGETS[g.id].charges, g.charge + DT / GADGETS[g.id].refill);
  const pressed = cmd.buttons & ~f.prevButtons;
  if (pressed & Button.GadgetNext && f.gadgets.length > 1) {
    f.gadget = (f.gadget + 1) % f.gadgets.length;
    sim.emit({ type: 'gadget', fighter: f.id, gadget: f.tool!.id });
  }
  const tool = f.tool;
  if (!tool || !(cmd.buttons & Button.Gadget) || f.gadgetWait > 1e-6 || f.motion === 'glide' || f.motion === 'mantle') return;
  const spare = tool.charge >= 1 - 1e-6;
  // The blotter wants something to lie on; one press is one sheet.
  const floor = tool.id === 'blotter' && pressed & Button.Gadget ? sim.physics.castRay({ x: f.pos.x, y: f.pos.y + 0.3, z: f.pos.z }, DOWN, 3) : null;
  if (tool.id === 'blotter' && !(pressed & Button.Gadget)) return;
  if (!spare || (tool.id === 'blotter' && !floor)) {
    if (pressed & Button.Gadget) sim.emit({ type: 'nogadget', fighter: f.id, gadget: tool.id });
    return;
  }
  tool.charge -= 1;
  f.gadgetWait = GADGETS[tool.id].interval;
  f.sinceGadget = 0;
  if (tool.id === 'fan') gust(sim, f); else sim.ink.blot(f, floor!.point.y);
}

/**
 * One sweep of the fan. It pushes bodies and wax in flight, blows out the flames right in front of it
 * and drives their heat into whatever lies further along.
 */
export function gust(sim: Sim, f: Fighter): void {
  const dir = forwardOf(vec(), f.yaw, f.pitch);
  const origin = { x: f.pos.x, y: f.pos.y + f.eye * 0.82, z: f.pos.z };
  sim.emit({ type: 'gust', fighter: f.id, origin: { ...origin }, dir: { ...dir } });
  const to = vec();
  /** How far along the cone a point is, or -1 outside it. */
  const along = (x: number, y: number, z: number, wide = CONE): number => {
    to.x = x - origin.x; to.y = y - origin.y; to.z = z - origin.z;
    const d = normalize(to);
    return d > F.range ? -1 : d < 0.9 || to.x * dir.x + to.y * dir.y + to.z * dir.z > wide ? d : -1;
  };

  for (const o of sim.fighters) {
    if (o === f || !o.alive || o.motion === 'mantle') continue;
    const chest: Vec3 = { x: o.pos.x, y: chestY(o), z: o.pos.z };
    const d = along(chest.x, chest.y, chest.z);
    if (d < 0 || !sim.physics.clear(origin, chest)) continue;
    const k = lerp(1, 0.45, clamp01(d / F.range));
    shove(o, dir.x * F.push * k, Math.max(0, dir.y) * F.push * k * 0.6 + F.pushUp * k, dir.z * F.push * k);
    o.shovedBy = f.id; o.sinceShoved = 0;
    if (o.alight > 0) { o.alight = o.fireClock = 0; sim.emit({ type: 'alight', fighter: o.id, on: false, how: 'fan' }); }
  }
  // It pushes back: aimed at the ground it lifts you, in the air it carries you.
  if (!f.grounded || dir.y < -0.55) {
    const k = f.grounded ? -dir.y : 1;
    shove(f, -dir.x * F.selfPush * k, -dir.y * F.selfPush * k, -dir.z * F.selfPush * k, true);
  }
  if (f.alight > 0) { f.alight = f.fireClock = 0; sim.emit({ type: 'alight', fighter: f.id, on: false, how: 'fan' }); }

  for (const p of sim.projectiles) {
    if (p.weapon !== 'wax' || along(p.pos.x, p.pos.y, p.pos.z) < 0) continue;
    p.vel.x += dir.x * F.deflect; p.vel.y += dir.y * F.deflect; p.vel.z += dir.z * F.deflect;
    p.owner = f.id;
  }

  // Flames bend with the gust: out where it is strong, onto the next thing where it carries.
  const { fire, folds } = sim, flat = Math.cos((F.halfAngleDeg + 6) * DEG);
  let nearest = Infinity;
  const out: number[] = [], hot: number[] = [];
  fire.each(origin.x, origin.z, F.range, (i) => {
    const d = along(fire.xOf(i), fire.ground[i]! + 0.5, fire.zOf(i), flat);
    if (d < 0) return;
    if (fire.state[i] === BURNING) { nearest = Math.min(nearest, d); if (d < F.snuff) out.push(i); } else hot.push(i);
  });
  const pieces = [...folds.pieces.values()].filter((p) => STOCKS[p.stock].burns && Math.hypot(p.x - origin.x, p.z - origin.z) < F.range + 2).map((p) => {
    const m = folds.middle(p);
    return [p, folds.distance(p, origin) < 1.2 ? 1 : along(m.x, m.y, m.z, flat)] as const;
  }).filter(([, d]) => d >= 0);
  for (const [p, d] of pieces) if (p.litAt >= 0) nearest = Math.min(nearest, d);
  if (nearest === Infinity) return;
  for (const i of hot) {
    const d = Math.hypot(fire.xOf(i) - origin.x, fire.zOf(i) - origin.z);
    if (d > Math.max(nearest, F.snuff)) fire.warm(i, F.heat, f.id);
  }
  for (const [p, d] of pieces) {
    if (p.litAt < 0) { if (d > nearest) fire.warmPiece(p, F.heat, f.id); } else if (d < F.snuff) fire.dousePiece(p, false);
  }
  for (const i of out) fire.douseCell(i, false);
}

/** Adds speed to a body and takes it off its feet. */
function shove(o: Fighter, x: number, y: number, z: number, own = false): void {
  o.vel.x += x; o.vel.z += z;
  o.vel.y = own ? o.vel.y * (o.vel.y < 0 ? 0.35 : 1) + y : Math.max(o.vel.y, 0) + y;
  if (o.motion === 'glide' || o.vel.y < 0.5) return;
  o.grounded = false;
  o.motion = 'air';
  o.jumpedFromGround = true;
}
