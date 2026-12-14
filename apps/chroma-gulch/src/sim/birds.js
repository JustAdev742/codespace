// The bird gangs. One body, two brains:
//  - stealth (the raid): posts, patrols, sight cones, hearing, suspicion, and the squawk that
//    raises the alarm. A chameleon is as visible as its paint is wrong; an egg is never hidden.
//  - combat (the showdown and the Roost): targeting, pecks, spit, and the runners that carry
//    eggs back to the hoard.
// Birds never notice or hurt the Cuckoo. That is a rule of the world, and a clue.
import { BS, BIRD_DEFS } from '../shared/birds.js';
import { BIRD_KINDS, BF, PF } from '../shared/protocol.js';
import { TEAM, EGG } from '../shared/constants.js';
import { clamp, clamp01, lerp, angleDiff, approachAngle, TAU } from '../shared/math.js';
import { coatShows } from '../shared/colors.js';
import { inNest } from '../shared/nests.js';
import * as Players from './players.js';
import * as Eggs from './eggs.js';

/** How each gang keeps house. */
export const GANG_AI = {
  magpie: { sentries: 4, patrols: 3, eyes: 0, alarm: 1.8, distract: 1.9, sight: 1, fov: 1, sweep: 1 },
  vulture: { sentries: 3, patrols: 2, eyes: 2, alarm: 2.7, distract: 1, sight: 1, fov: 1, sweep: 0.8 },
  heron: { sentries: 5, patrols: 2, eyes: 0, alarm: 2.3, distract: 1, sight: 1.4, fov: 0.55, sweep: 0.5 },
  rooster: { sentries: 6, patrols: 2, eyes: 0, alarm: 2.0, distract: 1, sight: 1, fov: 1, sweep: 1 },
};
const NOTICE = 0.35; // suspicion at which a bird stops what it is doing and stares
const EYE_ALT = 15; // metres a circling spotter flies above the ground
const _pos = { x: 0, z: 0, hit: null };

export function clear(game) {
  for (const b of game.birds) if (b.carry) { const e = game.eggs.get(b.carry); if (e) Eggs.setState(game, e, EGG.LOOSE, { x: b.x, y: b.y + 0.4, z: b.z, rest: true }); }
  game.birds.length = 0;
  game.projectiles.length = 0;
}

export function addBird(game, kind, x, z, o = {}) {
  const def = BIRD_DEFS[kind];
  const yaw = o.yaw ?? 0;
  const b = {
    id: game.nextBirdId++, kind, kindIdx: BIRD_KINDS.indexOf(kind), def, gang: o.gang || 'magpie',
    x, z, y: game.world.heightAt(x, z), yaw, head: yaw, vx: 0, vz: 0, alt: 0, flying: false,
    state: BS.IDLE, t: 0, alert: 0, flags: 0, carry: 0, sight: def.sight,
    hp: def.hp, maxHp: def.hp,
    mode: o.mode || 'post', home: { x, z, yaw, arc: o.arc ?? 0.9 }, route: o.route || null, wp: 0, pause: 0,
    phase: game.rng.range(0, TAU), sweep: o.sweep ?? 1, fov: def.fov * (o.fov ?? 1), sightBase: def.sight * (o.sight ?? 1),
    alarmTime: o.alarm ?? 2.2, distractMul: o.distract ?? 1,
    meters: new Map(), focus: 0, lookX: x, lookZ: z, squawk: 0, boost: 0, calm: 0, dTime: 0, dx: 0, dz: 0,
    stun: 0, marked: 0, cd: game.rng.range(0.4, 1.4), wind: 0, windKind: '', target: 0, think: 0, feint: false,
    stuck: 0, side: game.rng.sign(), kvx: 0, kvz: 0, downT: 0, aimX: 0, aimZ: 0, slow: 0,
  };
  game.birds.push(b);
  return b;
}
function retype(b, kind) {
  b.kind = kind; b.kindIdx = BIRD_KINDS.indexOf(kind); b.def = BIRD_DEFS[kind];
  b.maxHp = b.def.hp; b.hp = b.def.hp; b.fov = b.def.fov; b.sightBase = b.def.sight;
}
function setState(b, s) { if (b.state !== s) { b.state = s; b.t = 0; } }
export const birdById = (game, id) => game.birds.find((b) => b.id === id) || null;

// --- setting the table ----------------------------------------------------------
/** Post the gang around its nest for a stealth raid, honouring the day's modifiers. */
export function spawnForNest(game, nest) {
  clear(game);
  const ai = GANG_AI[nest.gang] || GANG_AI.magpie, rules = game.rules, rng = game.rng;
  const o = { gang: nest.gang, alarm: ai.alarm, distract: ai.distract };
  const sitter = nest.posts.find((p) => p.kind === 'sitter');
  if (sitter) addBird(game, 'sitter', sitter.x, sitter.z, { ...o, yaw: sitter.yaw, arc: sitter.arc, mode: 'post', sweep: 0.6 });
  const posts = nest.posts.filter((p) => p.kind === 'sentry');
  const special = rules.specialGuard;
  let sentries = Math.round(ai.sentries * rules.birdCountMul), patrols = Math.round(ai.patrols * rules.birdCountMul), eyes = ai.eyes;
  if (special === 'megaGull') {
    sentries = 2; patrols = 0; eyes = 0;
    const route = nest.patrols[0];
    const g = addBird(game, 'megaGull', route[0].x, route[0].z, { ...o, mode: 'patrol', route, alarm: 2.4 });
    g.yaw = g.head = Math.atan2(route[1].x - route[0].x, route[1].z - route[0].z);
  } else if (special === 'miniEmus') {
    sentries = 2; patrols = 0; eyes = 0;
    for (let i = 0; i < 20; i++) {
      const a = rng.range(0, TAU), r = rng.range(8, nest.r - 6);
      addBird(game, 'miniEmu', nest.x + Math.sin(a) * r, nest.z + Math.cos(a) * r, { ...o, mode: 'wander', yaw: rng.range(0, TAU), alarm: 1.6 });
    }
  }
  sentries = Math.min(sentries, posts.length);
  for (let i = 0; i < sentries; i++) {
    const p = posts[i];
    const b = addBird(game, 'sentry', p.x, p.z, { ...o, yaw: p.yaw, arc: p.arc, mode: 'post', sight: ai.sight, fov: ai.fov, sweep: ai.sweep });
    // in the dead of night some of the watch nods off
    if (rules.timeOfDay === 'night' && rng.chance(0.4)) b.state = BS.SLEEP;
  }
  for (let i = 0; i < patrols; i++) {
    const route = nest.patrols[i % nest.patrols.length];
    // (it starts at one of the beat's posts, not at a point where the beat only bends round something)
    const stops = route.filter((w) => !w.via);
    const start = route.indexOf(stops[(i * 2) % stops.length]);
    const b = addBird(game, 'patrol', route[start].x, route[start].z, { ...o, mode: 'patrol', route });
    b.wp = (start + 1) % route.length;
  }
  for (let i = 0; i < eyes; i++) {
    const b = addBird(game, 'vultureEye', nest.x, nest.z, { ...o, mode: 'circle', sight: 0.36, alarm: ai.alarm });
    b.flying = true; b.alt = EYE_ALT; b.phase = (i / eyes) * TAU; b.circleR = 17 + i * 9; b.circleDir = i % 2 ? -1 : 1;
  }
  for (const b of game.birds) b.nest = nest;
}

// --- moving ---------------------------------------------------------------------
function moveToward(game, b, tx, tz, speed, dt, stopAt = 0.35) {
  const dx = tx - b.x, dz = tz - b.z, d = Math.hypot(dx, dz);
  if (d < stopAt) { b.vx = b.vz = 0; return true; }
  let want = Math.atan2(dx, dz);
  if (b.stuck > 0.45) want += b.side * 1.15; // slide around whatever is in the way
  b.yaw = approachAngle(b.yaw, want, b.def.turn * 2.2 * dt);
  const facing = Math.max(0, Math.cos(angleDiff(b.yaw, want)));
  const sp = Math.min(speed, d / dt) * (0.3 + 0.7 * facing) * (b.slow > 0 ? 0.5 : 1);
  _pos.x = b.x + Math.sin(b.yaw) * sp * dt; _pos.z = b.z + Math.cos(b.yaw) * sp * dt;
  if (!b.flying) game.world.resolveCircle(_pos, b.def.radius);
  const moved = Math.hypot(_pos.x - b.x, _pos.z - b.z);
  b.stuck = moved < sp * dt * 0.4 ? b.stuck + dt : Math.max(0, b.stuck - dt * 2);
  if (b.stuck > 1.7) { b.stuck = 0.5; b.side = -b.side; }
  b.vx = (_pos.x - b.x) / dt; b.vz = (_pos.z - b.z) / dt;
  b.x = _pos.x; b.z = _pos.z;
  return false;
}
function settle(game, b) {
  b.y = game.world.heightAt(b.x, b.z) + b.alt;
  let f = 0;
  if (b.stun > 0) f |= BF.STUNNED;
  if (b.marked > 0) f |= BF.MARKED;
  if (b.flying) f |= BF.FLYING;
  if (b.wind > 0) f |= BF.ATTACKING;
  if (b.state === BS.SLEEP) f |= BF.SLEEP;
  if (b.boost > 0) f |= BF.CURIOUS;
  if (b.state === BS.ALERT) f |= BF.ALARM;
  b.flags = f;
}
const faceHead = (b, yaw, rate, dt) => { b.head = approachAngle(b.head, yaw, rate * dt); };

// --- stealth --------------------------------------------------------------------
/**
 * How visible each intruder is this instant (0 = part of the ground, 1 = plain as day),
 * and how much noise they make. Written onto the player: p.vis, p.noise, p.camo.
 */
function senseIntruders(game, out) {
  out.length = 0;
  for (const p of game.players.values()) {
    p._seen = 0; p._exposed = false;
    if (p.team === TEAM.BIRD) { p.camo = 0; continue; }
    const b = p.body;
    const speed = Math.hypot(b.vx, b.vz);
    const sneaking = (p.flags & PF.SNEAK) !== 0;
    p.camo = Players.camoFor(game, p);
    p.light = 1 - game.world.shadeAt(b.x, b.z);
    let vis = coatShows(p.camo); // a coat the read-out calls hidden hides: held still, there is nothing to see
    if (p.carry.length) vis = 1; // an egg cannot be painted
    else {
      if (speed > 5.2) vis = Math.max(vis, 0.5); // a running shape is a shape
      else if (speed > 0.6 && !sneaking) vis = Math.max(vis, 0.17);
      else if (speed > 0.6) vis = Math.max(vis, 0.05);
      if (p.hidden > 0) vis = 0;
      else if (inReeds(game, b.x, b.z)) vis *= 0.3;
    }
    p.vis = vis;
    p.noise = p.mount || sneaking || speed < 0.6 ? 0 : speed > 5.2 ? 1 : 0.5;
    if (p.cuckoo && p.team === TEAM.POSSE) continue; // the gang knows its own
    if (p.mount) continue;
    if (game.nest && !inNest(game.nest, b.x, b.z)) { p.vis = 0; continue; } // out on the road: not the gang's business
    out.push(p);
  }
  return out;
}
function inReeds(game, x, z) {
  let hit = false;
  game.world.colliderHash.query(x, z, 0.1, (c) => { if (c.ghost && (c.x - x) * (c.x - x) + (c.z - z) * (c.z - z) < c.r * c.r) hit = true; });
  return hit;
}

const _intr = [];
/**
 * Run the nest for one tick of a stealth raid.
 * Calls game.onAlarm(bird, player) the moment a squawk completes.
 */
export function updateStealth(game, dt) {
  const intr = senseIntruders(game, _intr);
  for (const b of game.birds) {
    if (b.marked > 0) b.marked -= dt;
    if (b.boost > 0) b.boost -= dt;
    b.t += dt;
    if (b.stun > 0) { b.stun -= dt; b.vx = b.vz = 0; settle(game, b); continue; }
    perceive(game, b, intr, dt);
    think(game, b, dt);
    settle(game, b);
  }
  for (const p of game.players.values()) { p.seen = p._seen || 0; p.exposed = !!p._exposed; }
}

function perceive(game, b, intr, dt) {
  const rules = game.rules, asleep = b.state === BS.SLEEP;
  const range = b.sightBase * rules.sightMul * (b.boost > 0 ? 1.15 : 1) * (b.state === BS.DISTRACTED ? 0.55 : 1);
  b.sight = asleep ? 0 : range;
  const half = (b.state === BS.DISTRACTED ? b.fov * 0.5 : b.fov) / 2;
  const keen = b.boost > 0 ? 1.7 : 1;
  let top = 0, topId = 0;
  for (let i = 0; i < intr.length; i++) {
    const p = intr[i];
    let m = b.meters.get(p.id) || 0;
    const px = p.body.x, pz = p.body.z, dx = px - b.x, dz = pz - b.z, d = Math.hypot(dx, dz);
    let sensed = false;
    if (!asleep && d < range && p.vis > 0.02) {
      const inCone = b.flying || d < 1.5 || Math.abs(angleDiff(b.head, Math.atan2(dx, dz))) < half;
      if (inCone && (b.flying || !game.world.sightBlocked(b.x, b.z, px, pz))) {
        m += p.vis * lerp(2.6, 0.7, d / range) * keen * dt;
        sensed = true;
        if (p.vis > 0.25) p._exposed = true;
      }
    }
    if (!sensed) {
      const hr = b.def.hear * p.noise * (asleep ? 0.6 : 1);
      if (hr > 0 && d < hr) { if (m < 0.6) m = Math.min(0.6, m + 1.2 * dt); sensed = true; }
      else m -= (b.state === BS.ALERT ? 0.62 : 0.3) * dt;
    }
    m = clamp01(m);
    if (m > 0) b.meters.set(p.id, m); else b.meters.delete(p.id);
    if (m > p._seen) p._seen = m;
    if (m > top) { top = m; topId = p.id; if (sensed) { b.lookX = px; b.lookZ = pz; } }
  }
  // forget anyone who has left the list (dazed out, mounted, voted out)
  if (b.meters.size > intr.length) for (const id of b.meters.keys()) if (!intr.some((p) => p.id === id)) b.meters.delete(id);
  b.alert = top;
  b.top = top; b.topId = topId;
}

function think(game, b, dt) {
  const top = b.top, world = game.world;
  switch (b.state) {
    case BS.SLEEP:
      b.vx = b.vz = 0;
      if (top > 0.3) { setState(b, BS.SUSPICIOUS); b.focus = b.topId; game.emit('birdNotice', { b: b.id, id: b.topId }); }
      return;
    case BS.SUSPICIOUS: {
      b.vx = b.vz = 0;
      const yaw = Math.atan2(b.lookX - b.x, b.lookZ - b.z);
      faceHead(b, yaw, 5, dt);
      b.yaw = approachAngle(b.yaw, yaw, b.def.turn * 0.6 * dt);
      if (top >= 1) return spot(game, b);
      if (top < 0.15) { b.calm += dt; if (b.calm > 1.3) { setState(b, b.mode === 'post' ? BS.IDLE : BS.RETURN); game.emit('birdCalm', { b: b.id }); } } else b.calm = 0;
      if (b.t > 2.2 && top >= NOTICE && b.mode !== 'post' && b.mode !== 'circle') setState(b, BS.INVESTIGATE);
      return;
    }
    case BS.INVESTIGATE: {
      if (top >= 1) return spot(game, b);
      const run = b.boost > 0;
      if (!b.arrived) {
        b.arrived = moveToward(game, b, b.lookX, b.lookZ, run ? b.def.run : b.def.walk, dt, 1.6) || b.t > 9;
        faceHead(b, b.yaw + Math.sin(b.t * 2.3) * 0.5, 6, dt);
        if (b.arrived) b.t = 0;
      } else {
        b.vx = b.vz = 0;
        faceHead(b, b.yaw + Math.sin(b.t * 1.9) * 1.25, 4, dt);
        if (b.t > (run ? 4.5 : 3)) { b.arrived = false; setState(b, BS.RETURN); game.emit('birdCalm', { b: b.id }); }
      }
      return;
    }
    case BS.ALERT: {
      b.vx = b.vz = 0;
      const p = game.players.get(b.focus);
      const m = p ? b.meters.get(p.id) || 0 : 0;
      if (p) { const yaw = Math.atan2(p.body.x - b.x, p.body.z - b.z); if (m > 0.5) { b.lookX = p.body.x; b.lookZ = p.body.z; } faceHead(b, yaw, 9, dt); b.yaw = approachAngle(b.yaw, yaw, b.def.turn * 1.5 * dt); }
      b.alert = 1;
      if (m >= 0.5) b.squawk += dt / b.alarmTime; else b.squawk -= dt * 0.4;
      if (b.squawk >= 1) { b.squawk = 1; if (game.onAlarm) game.onAlarm(b, p); return; }
      if (m < 0.3) {
        // lost them: comes looking, and is not easily fooled twice
        b.squawk = 0; b.boost = 9; b.arrived = false;
        setState(b, b.mode === 'post' || b.mode === 'circle' ? BS.SUSPICIOUS : BS.INVESTIGATE);
        game.emit('lostTrack', { b: b.id, id: b.focus });
      }
      return;
    }
    case BS.DISTRACTED: {
      if (top >= 0.6) { setState(b, BS.SUSPICIOUS); b.calm = 0; game.emit('birdNotice', { b: b.id, id: b.topId }); return; }
      const yaw = Math.atan2(b.dx - b.x, b.dz - b.z);
      const stay = b.mode === 'post' && b.kind !== 'sitter';
      if (stay || b.mode === 'circle' || moveToward(game, b, b.dx, b.dz, b.def.walk * 1.2, dt, 1.2)) { b.vx = b.vz = 0; faceHead(b, yaw, 5, dt); if (!stay) b.yaw = approachAngle(b.yaw, yaw, 3 * dt); }
      else faceHead(b, b.yaw, 6, dt);
      b.dTime -= dt;
      if (b.dTime <= 0) setState(b, b.mode === 'post' || b.mode === 'circle' ? BS.IDLE : BS.RETURN);
      return;
    }
    case BS.RETURN: {
      if (top >= NOTICE) return notice(game, b);
      const t = b.mode === 'post' ? b.home : b.route ? b.route[b.wp] : b.home;
      faceHead(b, b.yaw + Math.sin(b.t * 1.3) * 0.4, 5, dt);
      if (moveToward(game, b, t.x, t.z, b.def.walk, dt, 0.6)) setState(b, b.mode === 'post' ? BS.IDLE : BS.PATROL);
      return;
    }
    default: break;
  }
  // routine: IDLE / PATROL
  if (top >= NOTICE) return notice(game, b);
  if (b.mode === 'post') {
    b.vx = b.vz = 0;
    setState(b, BS.IDLE);
    b.yaw = approachAngle(b.yaw, b.home.yaw, b.def.turn * dt);
    b.phase += dt * 0.42 * b.sweep;
    const s = Math.sin(b.phase);
    faceHead(b, b.home.yaw + b.home.arc * Math.sign(s) * Math.pow(Math.abs(s), 0.55), 3.2, dt);
  } else if (b.mode === 'patrol') {
    setState(b, BS.PATROL);
    if (b.pause > 0) {
      b.pause -= dt; b.vx = b.vz = 0;
      faceHead(b, b.yaw + Math.sin(b.t * 1.5) * 1.1, 3.5, dt);
    } else {
      let w = b.route[b.wp];
      // a point where the beat only bends round something: walk on past it, no stopping to look
      if (w.via && Math.hypot(w.x - b.x, w.z - b.z) < VIA_R) { b.wp = (b.wp + 1) % b.route.length; w = b.route[b.wp]; }
      faceHead(b, b.yaw + Math.sin(b.t * 1.1) * 0.42, 5, dt);
      if (moveToward(game, b, w.x, w.z, b.def.walk, dt, 0.8)) { b.wp = (b.wp + 1) % b.route.length; b.pause = b.kind === 'megaGull' ? 2.4 : game.rng.range(1.2, 2.8); b.t = 0; }
    }
  } else if (b.mode === 'wander') {
    setState(b, BS.PATROL);
    if (b.pause > 0) { b.pause -= dt; b.vx = b.vz = 0; faceHead(b, b.yaw + Math.sin(b.t * 3) * 0.8, 6, dt); }
    else {
      if (!b.wanderT) { const n = b.nest, a = game.rng.range(0, TAU), r = Math.sqrt(game.rng.next()) * (n.r - 5); b.wanderT = { x: n.x + Math.sin(a) * r, z: n.z + Math.cos(a) * r }; b.t = 0; }
      faceHead(b, b.yaw, 8, dt);
      if (moveToward(game, b, b.wanderT.x, b.wanderT.z, b.def.walk, dt, 0.8) || b.t > 8) { b.wanderT = null; b.pause = game.rng.range(0.3, 1.3); b.t = 0; }
    }
  } else if (b.mode === 'circle') {
    setState(b, BS.PATROL);
    const n = b.nest;
    b.phase += dt * (TAU / 30) * b.circleDir;
    const nx = n.x + Math.sin(b.phase) * b.circleR, nz = n.z + Math.cos(b.phase) * b.circleR;
    b.vx = (nx - b.x) / dt; b.vz = (nz - b.z) / dt;
    b.x = nx; b.z = nz;
    b.yaw = b.head = b.phase + (Math.PI / 2) * b.circleDir;
  }
  void world;
}
function notice(game, b) {
  setState(b, BS.SUSPICIOUS); b.calm = 0; b.focus = b.topId;
  game.emit('birdNotice', { b: b.id, id: b.topId });
}
function spot(game, b) {
  setState(b, BS.ALERT); b.focus = b.topId; b.squawk = 0;
  const p = game.players.get(b.topId);
  if (p) p.stats.spotted++;
  game.emit('spotted', { b: b.id, id: b.topId });
}

/** Something clattered over there: nearby birds go and look. (The pebble.) */
export function distract(game, x, z, radius = 13, secs = 5.5) {
  let n = 0;
  for (const b of game.birds) {
    if (b.state === BS.ALERT || b.state === BS.SLEEP || b.stun > 0 || b.mode === 'fight' || b.kind === 'boss') continue;
    const d = Math.hypot(b.x - x, b.z - z);
    if (d > radius) continue;
    if (b.state === BS.SUSPICIOUS && b.top > 0.6) continue; // already staring at someone
    setState(b, BS.DISTRACTED);
    b.dx = x; b.dz = z; b.dTime = secs * b.distractMul * (0.85 + game.rng.next() * 0.3);
    n++;
  }
  if (n) game.emit('distracted', { x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, n });
  return n;
}
/** A call the gang knows: every bird nearby wakes, comes running, and looks hard. */
export function rouse(game, x, z, radius = 34, secs = 9) {
  for (const b of game.birds) {
    if (b.mode === 'fight' || b.state === BS.ALERT || b.kind === 'boss') continue; // Don Gallo sleeps through a racket: his waking is the Roost's own business
    if (Math.hypot(b.x - x, b.z - z) > radius) continue;
    b.boost = secs; b.lookX = x; b.lookZ = z; b.arrived = false; b.calm = 0;
    setState(b, b.mode === 'post' || b.mode === 'circle' ? BS.SUSPICIOUS : BS.INVESTIGATE);
  }
}
/** A stolen egg nearby, or a tongue flicking past: birds beside it get a start. */
export function startle(game, x, z, radius, towardX, towardZ, playerId, amount = 0.45) {
  for (const b of game.birds) {
    if (b.mode === 'fight' || b.state === BS.SLEEP) continue;
    if (Math.hypot(b.x - x, b.z - z) > radius) continue;
    const p = game.players.get(playerId);
    if (p && p.cuckoo && p.team === TEAM.POSSE) continue;
    b.meters.set(playerId, Math.max(b.meters.get(playerId) || 0, amount));
    b.lookX = towardX; b.lookZ = towardZ;
  }
}

// --- combat ---------------------------------------------------------------------
const SITTER_HP = 200, SITTER_HP_PER = 70;
export const VIA_R = 1.0; // how near a patrol comes to a bend in its beat before turning for the next post
export const DOWN_TIME = 8; // seconds a floored bird stays out of the fight
/** The alarm is up: every bird drops its post and the gang becomes a fighting force. */
export function toShowdown(game, nest, posseSize) {
  const rng = game.rng;
  let fighters = 0, runners = 0;
  for (const b of game.birds) {
    b.meters.clear(); b.alert = 0; b.squawk = 0; b.boost = 0; b.focus = 0; b.marked = 0;
    b.mode = b.kind === 'sitter' ? 'guard' : 'fight'; b.flying = false; b.alt = 0; b.pause = 0;
    if (b.kind === 'sentry' || b.kind === 'vultureEye') retype(b, 'spitter');
    else if (b.kind === 'patrol') retype(b, 'pecker');
    b.state = BS.CHASE; b.t = 0; b.cd = rng.range(0.8, 2.0); b.wind = 0; b.think = rng.range(0, 0.4);
    if (b.kind === 'pecker' || b.kind === 'spitter') fighters++;
    if (b.kind === 'runner') runners++;
  }
  const special = game.birds.some((b) => b.kind === 'megaGull' || b.kind === 'miniEmu');
  // the gang turns out in proportion to the posse: about two birds a chameleon, plus the sitter
  const wantFighters = special ? 2 : clamp(Math.round(posseSize * 1.4), 5, 12);
  const wantRunners = clamp(Math.round(posseSize * 0.6), 2, 5);
  const h = nest.hoard;
  const spawnAt = (kind) => {
    const a = rng.range(0, TAU), r = rng.range(5, 10);
    const b = addBird(game, kind, h.x + Math.sin(a) * r, h.z + Math.cos(a) * r, { gang: nest.gang, yaw: a, mode: 'fight' });
    b.nest = nest; b.state = BS.CHASE; b.cd = rng.range(0.8, 2.0);
    return b;
  };
  // too many posted birds for a small posse: the extras scatter
  for (let i = game.birds.length - 1; i >= 0 && fighters > wantFighters; i--) {
    const b = game.birds[i];
    if (b.kind === 'pecker' || b.kind === 'spitter') { game.birds.splice(i, 1); fighters--; }
  }
  let k = 0;
  while (fighters < wantFighters) { spawnAt(k++ % 3 === 2 ? 'spitter' : 'pecker'); fighters++; }
  while (runners < wantRunners) { spawnAt('runner'); runners++; }
  // a big posse focuses its fire, so its birds are tougher as well as more numerous
  const grit = clamp(0.4 + 0.12 * posseSize, 0.85, 1.4);
  for (const b of game.birds) {
    if (b.kind === 'sitter') b.maxHp = SITTER_HP + SITTER_HP_PER * posseSize; // she is the lock on the hoard
    else if (b.kind === 'pecker' || b.kind === 'spitter' || b.kind === 'runner') b.maxHp = Math.round(b.def.hp * grit);
    else continue;
    b.hp = b.maxHp;
  }
}

const validTarget = (p) => (p.team === TEAM.POSSE || p.team === TEAM.RANGER) && p.dazed <= 0 && p.hidden <= 0 && !p.mount;
function pickTarget(game, b, leash) {
  let best = 0, bs = 1e9;
  for (const p of game.players.values()) {
    if (!validTarget(p)) continue;
    const d = Math.hypot(p.body.x - b.x, p.body.z - b.z);
    if (leash && Math.hypot(p.body.x - leash.x, p.body.z - leash.z) > leash.r) continue;
    let s = d;
    if (p.carry.length) s *= 0.55;
    if (p.brace && d < 12) s *= 0.2;
    if (p.cuckoo && p.team === TEAM.POSSE) s = s * 2.6 + 4; // they only ever make a show of it
    if (p.id === b.target) s *= 0.8;
    if (s < bs) { bs = s; best = p.id; }
  }
  return best;
}

/** @param ctx { hoard:{x,z}, crate:[x,y,z], arena:{x,z,r}, runnersMaySteal:bool, muster:seconds left, rush:bool } */
export function updateCombat(game, dt, ctx) {
  // a runner heading for the crate does not go alone: the peckers go with it
  ctx.raid = false;
  if (ctx.runnersMaySteal) for (const b of game.birds) if (b.goalCrate && b.state !== BS.DOWN && b.def.role === 'runner') { ctx.raid = true; break; }
  for (const b of game.birds) {
    if (b.kind === 'boss') continue; // the boss has its own brain
    if (b.marked > 0) b.marked -= dt;
    if (b.slow > 0) b.slow -= dt;
    b.t += dt;
    if (ctx.muster > 0 && b.state !== BS.DOWN && !(b.stun > 0)) muster(game, b, dt, ctx); else combatBird(game, b, dt, ctx);
    // knockback glides to a stop
    if (b.kvx || b.kvz) {
      _pos.x = b.x + b.kvx * dt; _pos.z = b.z + b.kvz * dt;
      game.world.resolveCircle(_pos, b.def.radius);
      b.x = _pos.x; b.z = _pos.z;
      const k = Math.exp(-5 * dt); b.kvx *= k; b.kvz *= k;
      if (Math.abs(b.kvx) + Math.abs(b.kvz) < 0.2) b.kvx = b.kvz = 0;
    }
    keepInArena(b, ctx.arena);
    settle(game, b);
  }
  updateProjectiles(game, dt);
}
const _leash = { x: 0, z: 0, r: 0 };
/** The alarm has only just gone up: the gang flocks to the hoard and makes a racket before it fights. */
function muster(game, b, dt, ctx) {
  const a = (b.id * 2.399) % TAU, r = b.kind === 'sitter' ? 0.6 : 4.5 + (b.id % 3) * 1.6;
  const x = ctx.hoard.x + Math.sin(a) * r, z = ctx.hoard.z + Math.cos(a) * r;
  setState(b, BS.ALERT);
  if (moveToward(game, b, x, z, b.def.run * 1.15, dt, 0.8)) b.yaw = approachAngle(b.yaw, a, b.def.turn * 2 * dt);
  b.head = b.yaw;
}
function keepInArena(b, arena) {
  if (!arena) return;
  const dx = b.x - arena.x, dz = b.z - arena.z, d = Math.hypot(dx, dz);
  if (d > arena.r) { b.x = arena.x + (dx / d) * arena.r; b.z = arena.z + (dz / d) * arena.r; }
}

function combatBird(game, b, dt, ctx) {
  if (b.state === BS.DOWN) {
    b.vx = b.vz = 0;
    b.downT -= dt;
    if (b.downT <= 0) { b.hp = b.maxHp; setState(b, BS.CHASE); b.cd = 1; game.emit('birdUp', { b: b.id }); }
    return;
  }
  if (b.stun > 0) { b.stun -= dt; b.vx = b.vz = 0; setState(b, BS.STUNNED); return; }
  if (b.state === BS.STUNNED) setState(b, BS.CHASE);
  b.cd -= dt; b.think -= dt;
  if (b.wind > 0) {
    // committed to a strike: the telegraph players read
    b.vx = b.vz = 0;
    b.wind -= dt;
    if (b.wind <= 0) strike(game, b, ctx);
    return;
  }
  const role = b.def.role;
  if (role === 'runner') return runner(game, b, dt, ctx);
  // peckers escort a crate raid; once the posse holds enough to win, the whole gang goes for the crate
  const party = b.mode === 'fight' && (ctx.rush || (ctx.raid && role === 'melee'));
  if (b.think <= 0) {
    b.think = 0.3 + game.rng.next() * 0.25;
    _leash.x = party ? ctx.crate[0] : ctx.hoard.x; _leash.z = party ? ctx.crate[2] : ctx.hoard.z; _leash.r = party ? 13 : 10;
    b.target = pickTarget(game, b, party || b.mode === 'guard' ? _leash : null);
  }
  const p = game.players.get(b.target);
  if (party && (!p || !validTarget(p))) {
    // nobody minding it yet: get there with the runners
    setState(b, BS.CHASE);
    moveToward(game, b, ctx.crate[0], ctx.crate[2], b.def.run, dt, role === 'ranged' ? 11 : 5);
    b.head = b.yaw;
    return;
  }
  if (!p || !validTarget(p)) {
    // nobody to fight: fall back toward the hoard
    setState(b, BS.RETURN);
    const a = (b.id * 2.399) % TAU, r = b.mode === 'guard' ? 1.5 : 7;
    moveToward(game, b, ctx.hoard.x + Math.sin(a) * r, ctx.hoard.z + Math.cos(a) * r, b.def.walk, dt, 1);
    b.head = b.yaw;
    return;
  }
  const px = p.body.x, pz = p.body.z, d = Math.hypot(px - b.x, pz - b.z), yaw = Math.atan2(px - b.x, pz - b.z);
  setState(b, BS.CHASE);
  if (role === 'ranged') {
    const far = b.def.range - 2, near = 6.5;
    const los = !game.world.sightBlocked(b.x, b.z, px, pz);
    if (d > far || !los) moveToward(game, b, px, pz, b.def.run, dt, 1);
    else if (d < near) moveToward(game, b, b.x - (px - b.x), b.z - (pz - b.z), b.def.run * 0.8, dt, 0.1);
    else {
      // strafe a little so a line of spitters is not a firing squad
      const sx = b.x + Math.cos(yaw) * b.side * 3, sz = b.z - Math.sin(yaw) * b.side * 3;
      moveToward(game, b, sx, sz, b.def.walk, dt, 0.5);
      if (b.t > 2.5) { b.side = -b.side; b.t = 0; }
    }
    b.head = approachAngle(b.head, yaw, 8 * dt);
    if (b.cd <= 0 && los && d < b.def.range) {
      b.yaw = yaw; b.wind = 0.5; b.windKind = 'spit'; b.aimX = px + p.body.vx * 0.35; b.aimZ = pz + p.body.vz * 0.35;
      b.feint = p.cuckoo && p.team === TEAM.POSSE;
      setState(b, BS.ATTACK);
      game.emit('birdWind', { b: b.id, k: 'spit', t: 0.5 });
    }
    return;
  }
  // melee and guards
  const reach = b.def.range;
  if (d > reach * 0.85) moveToward(game, b, px, pz, b.def.run, dt, reach * 0.7);
  else { b.vx = b.vz = 0; b.yaw = approachAngle(b.yaw, yaw, b.def.turn * 2 * dt); }
  b.head = b.yaw;
  if (b.cd <= 0 && d < reach + 0.3) {
    b.wind = b.kind === 'megaGull' ? 0.75 : 0.38; b.windKind = 'peck'; b.yaw = yaw;
    b.feint = p.cuckoo && p.team === TEAM.POSSE;
    setState(b, BS.ATTACK);
    game.emit('birdWind', { b: b.id, k: 'peck', t: b.wind });
  }
}

function strike(game, b, ctx) {
  const def = b.def;
  b.cd = def.cd * (0.85 + game.rng.next() * 0.3);
  setState(b, BS.CHASE);
  if (b.windKind === 'spit') {
    const dx = b.aimX - b.x, dz = b.aimZ - b.z, d = Math.hypot(dx, dz) || 1, speed = 15;
    spawnProjectile(game, { k: 'spit', x: b.x + (dx / d) * 0.7, z: b.z + (dz / d) * 0.7, vx: (dx / d) * speed, vz: (dz / d) * speed, r: 0.5, dmg: def.dmg, ttl: (def.range + 4) / speed, bird: true, owner: b.id });
    return;
  }
  if (b.windKind === 'grab') {
    const e = game.eggs.get(b.goalEgg);
    b.goalEgg = 0;
    if (e && (e.state === EGG.LOOSE || e.state === EGG.NEST) && !b.carry && Math.hypot(e.x - b.x, e.z - b.z) < 2.4) {
      Eggs.setState(game, e, EGG.CARRIED, { holder: b.id, bird: true });
      game.emit('birdGrab', { b: b.id, egg: e.id });
    }
    return;
  }
  if (b.windKind === 'steal') {
    if (ctx.runnersMaySteal) {
      const pool = Eggs.crateEggs(game).filter((e) => e.clutch);
      if (pool.length) {
        const e = game.rng.pick(pool);
        Eggs.setState(game, e, EGG.CARRIED, { holder: b.id, bird: true });
        game.emit('crateStolen', { b: b.id, egg: e.id, n: game.crate.count });
      }
    }
    return;
  }
  // peck: everything in a short arc in front
  const p = game.players.get(b.target);
  game.emit('birdPeck', { b: b.id });
  if (!p || !validTarget(p)) return;
  const d = Math.hypot(p.body.x - b.x, p.body.z - b.z);
  const off = Math.abs(angleDiff(b.yaw, Math.atan2(p.body.x - b.x, p.body.z - b.z)));
  if (d > def.range + 0.7 || off > 1.0) return; // dodged
  if (p.cuckoo && p.team === TEAM.POSSE) { feint(game, b.id, p); return; }
  Players.damagePlayer(game, p, def.dmg, { bird: true, by: b.id });
}

function runner(game, b, dt, ctx) {
  const h = ctx.hoard;
  b.head = b.yaw;
  if (b.carry) {
    setState(b, BS.CARRY);
    if (moveToward(game, b, h.x, h.z, b.def.run * 0.85, dt, 1.7)) { // loaded, it is slower than a chameleon at a sprint
      const e = game.eggs.get(b.carry);
      if (e) { Eggs.setState(game, e, EGG.HOARD); game.emit('hoarded', { b: b.id, egg: e.id }); }
    }
    return;
  }
  setState(b, BS.CHASE);
  if (b.think <= 0) {
    b.think = 0.35;
    // nearest egg of this nest that is anybody's: loose on the ground, or still in an outlying clutch
    let best = null, bd = 1e9;
    for (const e of game.eggs.values()) {
      if (!e.clutch || e.kind === 1) continue;
      if (e.state === EGG.LOOSE) { if (!e.rest && Math.hypot(e.vx, e.vy, e.vz) > 4) continue; } else if (e.state !== EGG.NEST || Eggs.inCentralClutch(game, e)) continue;
      if (game.birds.some((o) => o !== b && o.goalEgg === e.id)) continue; // one runner per egg
      const d = Math.hypot(e.x - b.x, e.z - b.z);
      if (d < bd && Math.hypot(e.x - ctx.arena.x, e.z - ctx.arena.z) < ctx.arena.r + 4) { bd = d; best = e; }
    }
    b.goalEgg = best ? best.id : 0;
    // nothing lying about: go and rob the crate. Standing by it does not save it - hitting the thief does.
    b.goalCrate = !best && ctx.runnersMaySteal && Eggs.crateEggs(game).some((e) => e.clutch);
    if (!best && !b.goalCrate) b.target = pickCarrier(game, b);
  }
  if (b.goalEgg) {
    const e = game.eggs.get(b.goalEgg);
    if (!e || (e.state !== EGG.LOOSE && e.state !== EGG.NEST)) { b.goalEgg = 0; b.think = 0; return; }
    if (moveToward(game, b, e.x, e.z, b.def.run, dt, 1.1)) {
      // it has to get its beak round the thing: a moment in which it can be knocked off it
      b.wind = e.state === EGG.NEST ? 1.0 : 0.4; b.windKind = 'grab'; setState(b, BS.ATTACK);
      game.emit('birdWind', { b: b.id, k: 'grab', t: b.wind });
    }
    return;
  }
  if (b.goalCrate) {
    if (moveToward(game, b, ctx.crate[0], ctx.crate[2], b.def.run, dt, 2.3)) {
      b.wind = 1.3; b.windKind = 'steal'; setState(b, BS.ATTACK);
      game.emit('crateRaid', { b: b.id });
    }
    return;
  }
  const p = game.players.get(b.target);
  if (!p || !validTarget(p)) { moveToward(game, b, h.x + Math.sin(b.id) * 9, h.z + Math.cos(b.id) * 9, b.def.walk, dt, 1); return; }
  const d = Math.hypot(p.body.x - b.x, p.body.z - b.z);
  if (d > b.def.range * 0.85) moveToward(game, b, p.body.x, p.body.z, b.def.run, dt, b.def.range * 0.7);
  if (b.cd <= 0 && d < b.def.range + 0.3) {
    b.wind = 0.3; b.windKind = 'peck'; b.yaw = Math.atan2(p.body.x - b.x, p.body.z - b.z);
    setState(b, BS.ATTACK);
    game.emit('birdWind', { b: b.id, k: 'peck', t: 0.3 });
  }
}
function pickCarrier(game, b) {
  let best = 0, bd = 1e9;
  for (const p of game.players.values()) {
    if (!validTarget(p) || (p.cuckoo && p.team === TEAM.POSSE)) continue;
    const d = Math.hypot(p.body.x - b.x, p.body.z - b.z) * (p.carry.length ? 0.3 : 1);
    if (d < bd) { bd = d; best = p.id; }
  }
  return best;
}

/**
 * A blow that would have landed on anyone else. Only the Cuckoo is told, so that it can
 * act hurt at the right moment; nobody else can tell a feint from a miss.
 */
export function feint(game, birdId, p) {
  p.feintT = game.time;
  game.emit('feint', { b: birdId }, { to: p.id });
}

// --- taking and dealing punishment ------------------------------------------------
export function damageBird(game, b, dmg, src = {}) {
  if (b.state === BS.DOWN || b.invuln > 0 || dmg <= 0) return 0;
  if (b.marked > 0) dmg *= 1.35;
  if (b.armor) dmg *= b.armor;
  b.hp -= dmg;
  game.emit('birdHurt', { b: b.id, d: Math.round(dmg), by: src.by || 0, x: Math.round(b.x * 10) / 10, z: Math.round(b.z * 10) / 10 });
  if ((b.windKind === 'steal' || b.windKind === 'grab') && b.wind > 0) { b.wind = 0; b.think = 0.7; b.goalCrate = false; } // a thief caught in the act lets go
  if (b.hp <= 0) {
    if (b.onDown) { b.hp = 0; b.onDown(game, b, src); } else down(game, b);
  }
  return dmg;
}
export function down(game, b) {
  dropEgg(game, b);
  b.hp = 0; b.wind = 0; b.stun = 0; b.kvx = b.kvz = 0;
  setState(b, BS.DOWN);
  b.downT = b.kind === 'megaGull' ? 14 : b.kind === 'miniEmu' ? 12 : DOWN_TIME;
  game.emit('birdDown', { b: b.id });
}
function dropEgg(game, b) {
  if (!b.carry) return;
  const e = game.eggs.get(b.carry);
  // it slips out of the bird's grip: a short fall, so no crack on soft ground
  if (e) Eggs.setState(game, e, EGG.LOOSE, { x: b.x, y: b.y + 0.7, z: b.z, vx: game.rng.range(-1, 1), vy: 1.2, vz: game.rng.range(-1, 1) });
  b.carry = 0;
}
export function stunBird(game, b, secs) {
  if (b.state === BS.DOWN || b.kind === 'boss') return false;
  b.stun = Math.max(b.stun, secs); b.wind = 0;
  dropEgg(game, b);
  game.emit('birdStun', { b: b.id, t: secs });
  return true;
}
export function knockBird(game, b, fromX, fromZ, speed) {
  if (b.kind === 'boss') return;
  const dx = b.x - fromX, dz = b.z - fromZ, d = Math.hypot(dx, dz) || 1;
  const k = b.kind === 'megaGull' ? 0.35 : 1;
  b.kvx = (dx / d) * speed * k; b.kvz = (dz / d) * speed * k;
}

// --- projectiles ----------------------------------------------------------------
export function spawnProjectile(game, o) {
  // numbered per game, never per process: two rooms on one server share nothing, and the same seed plays out the same
  const pr = { id: game.nextProjId++, y: 1, r: 0.45, dmg: 10, ttl: 1.5, bird: false, owner: 0, pierce: 0, ...o };
  if (game.nextProjId > 60000) game.nextProjId = 1;
  game.projectiles.push(pr);
  game.emit('shot', { n: pr.id, k: pr.k, x: Math.round(pr.x * 100) / 100, z: Math.round(pr.z * 100) / 100, vx: Math.round(pr.vx * 100) / 100, vz: Math.round(pr.vz * 100) / 100, ttl: Math.round(pr.ttl * 100) / 100, by: pr.owner });
  return pr;
}
export function updateProjectiles(game, dt) {
  const list = game.projectiles;
  for (let i = list.length - 1; i >= 0; i--) {
    const pr = list[i];
    if (!pr) continue; // a hit can end the fight, and ending the fight clears the list under us
    const ox = pr.x, oz = pr.z;
    pr.x += pr.vx * dt; pr.z += pr.vz * dt; pr.ttl -= dt;
    let dead = pr.ttl <= 0, what = '';
    if (!dead && game.world.sightBlocked(ox, oz, pr.x, pr.z)) { dead = true; what = 'wall'; }
    if (!dead && pr.bird) {
      for (const p of game.players.values()) {
        if ((p.team !== TEAM.POSSE && p.team !== TEAM.RANGER) || p.dazed > 0 || p.mount) continue;
        if (Math.hypot(p.body.x - pr.x, p.body.z - pr.z) > pr.r + 0.45) continue;
        if (p.cuckoo && p.team === TEAM.POSSE) { feint(game, pr.owner, p); continue; } // sails past its friend
        Players.damagePlayer(game, p, pr.dmg, { bird: true, by: pr.owner, knock: pr.knock });
        dead = true; what = 'player';
        break;
      }
    } else if (!dead) {
      for (const b of game.birds) {
        if (b.state === BS.DOWN || (pr.hit && pr.hit.has(b.id))) continue;
        if (Math.hypot(b.x - pr.x, b.z - pr.z) > pr.r + b.def.radius) continue;
        if (pr.onHit) pr.onHit(game, b, pr); else damageBird(game, b, pr.dmg, { by: pr.owner });
        what = 'bird';
        if (pr.pierce > 0) { pr.pierce--; (pr.hit || (pr.hit = new Set())).add(b.id); game.emit('shotHit', { n: pr.id, x: Math.round(pr.x * 10) / 10, z: Math.round(pr.z * 10) / 10, w: 'bird', go: 1 }); } else dead = true;
        break;
      }
      if (!dead && pr.hitsTurncoat) {
        for (const p of game.players.values()) {
          if (p.team !== TEAM.BIRD || p.dazed > 0) continue;
          if (Math.hypot(p.body.x - pr.x, p.body.z - pr.z) > pr.r + 0.45) continue;
          Players.damagePlayer(game, p, pr.dmg, { posse: true, by: pr.owner });
          dead = true; what = 'bird';
          break;
        }
      }
    }
    if (dead) {
      const k = list[i] === pr ? i : list.indexOf(pr);
      if (k >= 0) list.splice(k, 1);
      if (what) game.emit('shotHit', { n: pr.id, x: Math.round(pr.x * 10) / 10, z: Math.round(pr.z * 10) / 10, w: what });
    }
  }
}

/** Birds within `r` of a point (alive and up), nearest first. */
export function birdsNear(game, x, z, r, out = []) {
  out.length = 0;
  for (const b of game.birds) {
    if (b.state === BS.DOWN) continue;
    const d = Math.hypot(b.x - x, b.z - z);
    if (d <= r + b.def.radius) { b._d = d; out.push(b); }
  }
  return out.sort((a, c) => a._d - c._d);
}
export { setState as setBirdState, retype, settle, moveToward, validTarget, clamp };
