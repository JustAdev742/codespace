// What there is to be done, and what to. There is only ever the one sign, on whichever thing it is; and it is only up
// when she is near enough to be wondering.

import { howIs } from './back.ts';
import { awaited } from './chair.ts';
import { FRAMES } from './city.ts';
import { soul } from './country.ts';
import { BELL, depthAt, hillY } from './hill.ts';
import { HUNG, atHung } from './linen.ts';
import type { Load } from './load.ts';
import { heaves } from './next.ts';
import { atFrame } from './tenter.ts';
import type { World } from './types.ts';
import { DOCK, PORT, SQUARE, inTown } from './valley.ts';
import { flat, forward, yawTo } from './vec.ts';
import { BY_THE_WATER } from './words/gap.ts';

export interface Sign {
  does: 'lift' | 'ring' | 'say' | 'pull' | 'sew' | 'hang' | 'strike' | 'dodge';
  x: number;
  y: number;
  z: number;
  size?: number;
}
type For = (world: World) => Sign | null;

/** In front of whoever it is, about where their hands would be if they were holding it up. */
export function by(world: World, id: number, up: number): { x: number; y: number; z: number } | null {
  const p = (world.first?.souls ?? world.country?.souls ?? []).find((s) => s.id === id && s.act !== 'gone') ?? world.people.find((q) => q.id === id);
  const h = world.heroes[0];
  if (!p || !h) return null;
  const f = forward(yawTo(p.pos, h.pos));
  return { x: p.pos.x + f.x * 0.42 + f.z * 0.36, y: p.pos.y + up, z: p.pos.z + f.z * 0.42 - f.x * 0.36 };
}

const back: For = (world) => {
  const v = world.cost?.visit;
  const h = world.heroes[0];
  if (!v || !h || !world.cost) return null;
  const { t } = world.cost;
  // She has got to leave room for it to be said in; and there is one thing that everybody is quiet for.
  if (v.part === 'aside' && t > 3.4) {
    const at = by(world, v.who, 1.12);
    return at && { does: 'say', ...at, size: 0.8 };
  }
  if (v.part !== 'telling' && v.part !== 'again') return null;
  // It is hanging off her, and she can't see it from there. Everybody else can.
  if (howIs(v) === 'pull') return t > 9 && !h.pull && h.state === 'move' ? { does: 'pull', x: h.pos.x + Math.cos(h.yaw) * 0.62, y: h.pos.y + 1.0, z: h.pos.z - Math.sin(h.yaw) * 0.62, size: 0.75 } : null;
  if (v.piece.said.truth.prop === 'river') return depthAt(h.pos.x, h.pos.z) > 0.12 && h.grounded ? { does: 'ring', x: h.pos.x + Math.cos(h.yaw) * 0.62, y: h.pos.y + 1.0, z: h.pos.z - Math.sin(h.yaw) * 0.62, size: 0.8 } : null;
  if (v.thing === '' || h.arms) return null;
  const l = ((world.first?.loads ?? world.upland?.loads ?? []) as Load[]).find((q) => q.id === v.thing);
  return l && (l.mode === 'lies' || l.mode === 'swims') && flat(l.pos, h.pos) < 4 ? { does: 'lift', x: l.pos.x, y: l.pos.y + (l.id === 'ounce' ? 1.75 : 1.15), z: l.pos.z, size: 0.9 } : null;
};

/** On the corner post of whichever of them she has stopped at. */
const city: For = (world) => {
  const c = world.cost;
  const h = world.heroes[0];
  if (!c || !h) return null;
  if (c.part === 'asks' && c.t > 12.6 && world.rival) {
    // There is a bit of it hanging. There always was.
    const f = forward(yawTo(world.rival.pos, h.pos));
    return { does: 'pull', x: world.rival.pos.x + f.x * 0.4 + f.z * 0.42, y: world.rival.pos.y + 0.86, z: world.rival.pos.z + f.z * 0.4 - f.x * 0.42, size: 0.75 };
  }
  if (c.part !== 'hub' || c.gone || h.state !== 'move') return null;
  const at = atFrame(world, h);
  const p = at === null ? null : c.kept.pieces[at];
  if (at === null || !p || p.off || p.fast) return null;
  const f = FRAMES[at] as (typeof FRAMES)[number];
  const q = inTown(f.u, f.v);
  const n = forward(yawTo(q, h.pos));
  const m = 1.36;
  const sews = c.used.fasten === at + 1;
  return { does: sews ? 'sew' : 'pull', x: q.x + n.x * 0.3 + n.z * m, y: world.ground(q.x, q.z) + 1.5, z: q.z + n.z * 0.3 - n.x * m };
};
const linen: For = (world) => {
  const c = world.cost;
  const v = c?.hands;
  const h = world.heroes[0];
  if (!c || !v || !h || (h.state !== 'move' && !v.hung)) return null;
  if (c.part === 'lane') {
    const at = atHung(world, h);
    const f = at === null ? null : HUNG[at];
    if (!f) return null;
    const n = forward(yawTo(f, h.pos));
    return { does: 'pull', x: f.x + n.x * 0.3 + n.z * 1.36, y: hillY(f.x, f.z) + 1.5, z: f.z + n.z * 0.3 - n.x * 1.36 };
  }
  if (c.part !== 'bell' || v.rang !== null || (v.comes && !v.hung) || flat(h.pos, BELL) > 2.9) return null;
  const n = forward(yawTo(BELL, h.pos));
  const at = { x: BELL.x + n.x * 0.75 + n.z * 0.8, y: hillY(BELL.x, BELL.z) + 1.35, z: BELL.z + n.z * 0.75 - n.x * 0.8 };
  // Nobody needs telling twice what to do with a bell. If they do, they can have a little while first.
  return !v.hung ? { does: 'hang', ...at } : c.t - c.n > 9 ? { does: 'ring', ...at } : null;
};

/** She has never had to open her mouth before. */
const chair: For = (world) => {
  const h = world.heroes[0];
  return h && awaited(world) ? { does: 'say', x: h.pos.x + Math.cos(h.yaw) * 0.62, y: h.pos.y + 1.78, z: h.pos.z - Math.sin(h.yaw) * 0.62, size: 0.8 } : null;
};
const SIGNS: { back: For; city: For; chair: For; linen: For } = { back, city, chair, linen };

/** Somebody who has said as much as she is going to about wanting to be carried. */
const byTheWater: For = (world) => {
  const h = world.heroes[0];
  if (!h || !world.upland || world.phase !== 'pass' || world.upland.answer !== null || h.arms || h.state !== 'move') return null;
  const { pos, turns, act } = soul(world, 'ounce');
  if (act === 'ride' || flat(pos, h.pos) > 2.6 || (turns < BY_THE_WATER.length && !(world.lead.what === 'ounce' && world.lead.been.includes('ounce') && world.lead.times > 0))) return null;
  // Out to one side. Whoever is looking has got somebody stood right in front of her.
  const d = flat(pos, h.pos) || 1;
  const [ox, oz] = [(pos.z - h.pos.z) / d, -(pos.x - h.pos.x) / d];
  return { does: 'lift', x: pos.x - ox * 0.95, y: pos.y + 1.5, z: pos.z - oz * 0.95, size: 0.9 };
};
/** And a gate that somebody has been stood looking at for a while. */
const byTheGate: For = (world) => {
  const h = world.heroes[0];
  const does = h ? heaves(world, h) : null;
  return does && { does, x: THE_GATE.x, y: SQUARE - 0.1, z: THE_GATE.z, size: 1.35 };
};
/** The half of it that she isn't stood in front of. */
const THE_GATE = inTown(PORT.u + 0.25, DOCK.v0 + 2.5);

export function signOf(world: World): Sign | null {
  return world.cost ? SIGNS[world.cost.scene](world) : (byTheWater(world) ?? byTheGate(world));
}
