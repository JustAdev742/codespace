// Procedural models. Every factory returns { root, update(dt, state), ... } with the origin at the
// feet/ground contact (vehicles: their physics body origin), +z forward, +y up, metres. The rest of
// the client only talks to this API. Fields marked * are optional additions; every input field
// is optional and tolerant of junk (missing, NaN, out of range).
//
//   createChameleon(role)  -> { root, height, role*, anchors:{carry, carry2, tag, head}, setPaint(colorInt|-1, cover, fresh),
//                               setGhost(alpha), setOutfit('posse'|'ranger'), update(dt, s), play(name, opts), dispose() }
//      s: { speed, vy, grounded, sneak, sprint, swim, carry(0|1|2|3 golden), painting, dazed, busy, brace, shield, seated,
//           hurt, mount(0 none|1 drive|2 ride|3 horse|4 pilot|5 rear plane seat), steer(-1..1), aim(rad, relative), talking*, t }
//      The rig also looks at what is parented to anchors.carry: the Golden Egg there (root named 'egg:golden') always
//      gets the two-armed hug, and a mount 5 rider cradles only when something is in its arms (else it holds on).
//      play: attack {reach} | ability {reach} | super | toss | pickup | deposit | hurt | flinch | jump | land | vote |
//            whistle | cheer | defeat | emote {k: howdy|point|laugh|shrug|cheer|accuse|sorry|thanks}
//   createBird(kind, gang) -> { root, height, anchors:{carry, tag, head}, update(dt, s), play(name), dispose()* }
//      s: { speed, state(BS), head(rad, relative), alert(0..1), flying, stunned, asleep, carrying, special*, hp, t }
//      special: a boss set-piece name, the same as play(name) when it changes; hp is accepted and not used
//      play: attack | squawk | hurt (flinch) | down | getup | pickup* (grab, deposit); boss also charge | crow | storm |
//            glare | slam | stagger | roar
//   createBuggy()          -> { root, seats:[4], crate, update(dt, { steer, comp:[4], spin, speed, engine, t }), dispose()* }
//   createHorse(coat*)     -> { root, seat, height*, coat*, update(dt, { speed, t }), dispose()* }
//      coat: 'bay'|'chestnut'|'palomino'|'black'|'paint' or a hex colour; omitted = the next preset in turn
//   createPlane()          -> { root, seats:[3 = PLANE.SEATS: pilot, rear, rear], cargo, height*, dispose()*,
//                               update(dt, { throttle, speed, air, pitch, roll, t, engine*, wrecked*, stall* }) }
//      pitch/roll: attitude (as entities.js passes it); control-surface deflections come from their rates.
//      engine (bool): whether anyone is flying it (default: inferred from throttle/speed/air).
//   createEgg(kind, gang)  -> { root, radius, golden, setCracked(bool) }
//   buildProp(type, v)     -> { geo, sway }            buildStructure(p, world) -> { object, update?(dt, t) }
//   buildFarProp(type, v)  -> { pos, col, tris }: the prop as a coarse triangle soup for the far field (lod.js)
//   prewarmModels(opts*)   -> ms: builds the shared geometry caches up front (call it on a loading screen)
//
// Files: chameleon.js (+ chameleon-clips.js) the posse; birds.js every bird and Don Gallo; eggs.js;
// vehicles.js the buggy; horse.js; plane.js; scatter.js the instanced scatter props; structures.js
// dispatches to nestkit.js (cover, perch, hoard, clutch, hitch, camp), town.js (buildings, water
// tower) and landmarks.js; props.js is only the first-pass fallback for unknown structure types.
// Shared toolkits: kit.js (geometry, rig, clips, maths), propkit.js (merged vertex-coloured
// builders), signs.js (canvas lettering).
// Visual rules: docs/ART_DIRECTION.md. Verification harness: tools/model-viewer/.
export { createChameleon } from './chameleon.js';
export { createBird } from './birds.js';
export { createEgg } from './eggs.js';
export { createBuggy } from './vehicles.js';
export { createHorse } from './horse.js';
export { createPlane } from './plane.js';
export { buildProp, buildFarProp, PROP_TYPES } from './scatter.js';
export { buildStructure } from './structures.js';

import { createChameleon as _cham } from './chameleon.js';
import { createBird as _bird } from './birds.js';
import { createEgg as _egg } from './eggs.js';
import { createBuggy as _buggy } from './vehicles.js';
import { createHorse as _horse } from './horse.js';
import { createPlane as _plane } from './plane.js';

const BIRD_KINDS = ['sentry', 'patrol', 'sitter', 'pecker', 'runner', 'spitter', 'megaGull', 'miniEmu', 'vultureEye', 'boss', 'turncoat'];
/**
 * Optional: build the shared geometry and material caches before play, so the first chameleon,
 * bird or vehicle to appear costs well under 5 ms instead of 5-45 ms. Each factory caches per
 * role / kind+gang / coat; this makes and drops one of each. Returns the milliseconds it took.
 * opts: { gangs (bird species to warm, default all four), birds, vehicles (default true) }
 */
export function prewarmModels({ gangs = ['magpie', 'vulture', 'heron', 'rooster'], birds = true, vehicles = true } = {}) {
  const t0 = performance.now();
  const drop = (m) => { if (m && m.dispose) m.dispose(); };
  for (const r of ['tongue', 'tail', 'eyes', 'scales']) drop(_cham(r));
  for (let k = 0; k < 5; k++) _egg(k === 4 ? 1 : 0, k);
  if (birds) for (const g of gangs) for (const k of BIRD_KINDS) drop(_bird(k, g));
  if (vehicles) {
    drop(_buggy()); drop(_plane());
    for (const c of ['bay', 'chestnut', 'palomino', 'black', 'paint']) drop(_horse(c));
  }
  return performance.now() - t0;
}
