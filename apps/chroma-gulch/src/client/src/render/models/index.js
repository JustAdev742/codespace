// Procedural models. Every factory returns { root, update(dt, state), ... } with the origin at the
// feet/ground contact, +z forward, +y up, metres. The rest of the client only talks to this API:
//
//   createChameleon(role)  -> { root, height, anchors:{carry, carry2, tag, head}, setPaint(colorInt|-1, cover, fresh),
//                               setGhost(alpha), setOutfit('posse'|'ranger'), update(dt, s), play(name, opts), dispose() }
//      s: { speed, vy, grounded, sneak, sprint, swim, carry(0|1|2|3 golden), painting, dazed, busy, brace, shield, seated,
//           hurt, mount(0 none|1 drive|2 ride|3 horse|4 pilot|5 cradle), steer(-1..1), aim(rad, relative), talking?, t }
//      play: attack {reach} | ability {reach} | super | toss | pickup | deposit | hurt | flinch | jump | land | vote |
//            whistle | cheer | defeat | emote {k: howdy|point|laugh|shrug|cheer|accuse|sorry|thanks}
//   createBird(kind, gang) -> { root, height, anchors:{carry, tag, head}, update(dt, s), play(name) }
//      s: { speed, state(BS), head(rad, relative), alert(0..1), flying, stunned, asleep, carrying, special?, hp?, t }
//   createBuggy()          -> { root, seats:[4], crate, update(dt, { steer, comp:[4], spin, speed, engine, t }) }
//   createHorse(coat?)     -> { root, seat, update(dt, { speed, t }) }
//   createPlane()          -> { root, seats:[pilot, rear], cargo, update(dt, { throttle, speed, air, pitch, roll, t }) }
//   createEgg(kind, gang)  -> { root, radius, golden, setCracked(bool) }
//   buildProp(type, v)     -> { geo, sway }            buildStructure(p, world) -> { object, update?(dt, t) }
//
// Implementation: chameleon.js (+ chameleon-clips.js), kit.js (shared geometry/rig/clip toolkit);
// legacy.js holds the first-pass factories that have not been replaced yet.
// Visual rules: docs/ART_DIRECTION.md. Verification harness: tools/model-viewer/.
export { createChameleon } from './chameleon.js';
export { createBird } from './birds.js';
export { createEgg } from './eggs.js';
export { createBuggy } from './vehicles.js';
export { createHorse } from './horse.js';
export { createPlane } from './plane.js';
export { buildProp, PROP_TYPES } from './scatter.js';
export { buildStructure } from './structures.js';
