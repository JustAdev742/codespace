// Bot riders. They fill empty saddles so a session always has a full posse, and they take
// over for anyone who drops out mid-game. A bot plays by the same rules as a person: it
// produces the same inputs and the same action messages, and it only ever reads what a
// player in its seat could see or work out. A loyal bot does not know who the Cuckoo is; it
// votes on the same public record people get at the fire. Only a bot that *is* the Cuckoo
// reads its own secret.
import { PHASE, TEAM, BTN, EGG, MOUNT, DT } from '../shared/constants.js';
import { BS, BIRD_DEFS } from '../shared/birds.js';
import { ROLE_DEFS } from '../shared/roles.js';
import { angleDiff, clamp, lerp, quatYaw, TAU } from '../shared/math.js';
import { PLANE } from '../shared/physics/plane.js';
import { BUGGY } from '../shared/physics/buggy.js';
import * as Eggs from './eggs.js';
import * as Vehicles from './vehicles.js';
import * as Players from './players.js';
import { LEAVE_R } from './phases/raid.js';
import { hoardSatOn } from './phases/showdown.js';

const isBot = (p) => !!p && (p.bot || p.autopilot);
const friendly = (p) => p.team === TEAM.POSSE || p.team === TEAM.RANGER;
const dist = (ax, az, bx, bz) => Math.hypot(bx - ax, bz - az);
const _c = [0, 0, 0];
const _q = { x: 0, z: 0, hit: null };
const _tg = { x: 0, z: 0 };

export function installBots(game) {
  game.botThink = think;
}

function newAi(game) {
  const r = game.rng;
  return {
    t: 0, delay: r.range(1.2, 4.5), skill: r.range(0.75, 1), side: r.sign(),
    lx: 0, lz: 0, stuckT: 0, sideT: 0,
    // sneaking
    planT: 0, planWait: 0, path: null, pi: 0, pgx: 0, pgz: 0, pvis: -1, goT: 0, waited: 0, block: 0, blockX: 0, blockZ: 0, hide: null, hideT: 0,
    paintX: 1e9, paintZ: 1e9, paintAt: -99, out: null, spot: null, eggId: 0, peekT: 0, hadEgg: false, whistleAt: -1, raidKey: '',
    lid: 0, lidT: 0, lidFor: 0, lidLook: true,
    // driving and flying
    route: null, wp: 0, routeFor: '', waitT: 0, revT: 0, stallT: 0, fp: 0, flyT: 0, readyT: 0, seatT: 0, photoT: 0,
    // fighting
    job: '', jobT: 0, dodge: 0, dodgeX: 0, dodgeZ: 0, windOf: 0, windLeft: 0, fumble: -1, flinches: 0, faintAt: 5, tosses: 0,
    // the fire
    sus: new Map(), judged: -1, accuseAt: 1e9,
  };
}

function think(game, dt) {
  if (game.birds.length) watchHeads(game, dt);
  for (const p of game.players.values()) {
    if (!isBot(p)) continue;
    const ai = p.ai || (p.ai = newAi(game));
    const inp = { s: 0, mx: 0, mz: 0, yaw: null, b: 0, ax: 0, az: 0 };
    ai.t += dt;
    try {
      switch (game.phase) {
        case PHASE.TRAIL: trail(game, p, ai, inp, dt); break;
        case PHASE.RAID: raid(game, p, ai, inp, dt); break;
        case PHASE.SHOWDOWN: if (game.sub === 'fight') fight(game, p, ai, inp, dt, game.nest.arena, true); break;
        case PHASE.CAMPFIRE: campfire(game, p, ai); break;
        case PHASE.BOSS: boss(game, p, ai, inp, dt); break;
        case PHASE.GETAWAY: getaway(game, p, ai, inp, dt); break;
        case PHASE.ENDING: if (!p.again && game.phaseT > 4) act(game, p, 'again'); break;
        default: break;
      }
    } catch (err) {
      // a bot must never take the session down with it
      if (!game.botErr) { game.botErr = err; game.note(`bot error: ${err.message}`, 'error'); }
    }
    if (p.dazed > 0) { inp.mx = 0; inp.mz = 0; inp.b = 0; }
    p.inp = inp;
    ai.lx = p.body.x; ai.lz = p.body.z;
  }
}

// --- getting about ---------------------------------------------------------------
/** Head for a point on foot (or on a horse). speed: 1 sprint, 0 walk, -1 sneak. Returns the distance left. */
function moveTo(p, ai, inp, x, z, speed = 0, arrive = 0.6) {
  const b = p.body, dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz);
  if (d < arrive) { ai.stuckT = 0; return d; }
  let ux = dx / d, uz = dz / d;
  // not getting anywhere: slide around whatever it is
  const moved = Math.hypot(b.x - ai.lx, b.z - ai.lz);
  if (moved < 0.012 && p.painting <= 0 && p.busy <= 0) ai.stuckT += DT; else ai.stuckT = Math.max(0, ai.stuckT - DT * 2);
  if (ai.stuckT > 0.45) { ai.stuckT = 0; ai.sideT = 0.75; ai.side = -ai.side; }
  if (ai.sideT > 0) {
    ai.sideT -= DT;
    const rx = ux * 0.25 - uz * ai.side, rz = uz * 0.25 + ux * ai.side, rl = Math.hypot(rx, rz);
    ux = rx / rl; uz = rz / rl;
  }
  inp.mx = ux; inp.mz = uz;
  if (speed > 0) inp.b |= BTN.SPRINT; else if (speed < 0) inp.b |= BTN.SNEAK;
  return d;
}
function face(p, inp, x, z) { inp.yaw = Math.atan2(x - p.body.x, z - p.body.z); inp.ax = x; inp.az = z; }
/** Hold E, but only when the thing on offer is the thing we came for. */
function use(p, inp, ...kinds) {
  const c = p.cand;
  if (c && kinds.includes(c.kind)) { inp.b |= BTN.INTERACT; return true; }
  return false;
}
/** Abilities and supers fire on the press, not the hold: press only if it was up last tick. */
function tap(p, inp, bit) { if (!(p.inp.b & bit)) { inp.b |= bit; return true; } return false; }
function act(game, p, a, extra) { return game.handleAction(p.id, { a, ...extra }); }
const humans = (game) => game.list().filter((q) => !isBot(q) && q.connected && q.team !== TEAM.BIRD);
const goldenEgg = (game) => { for (const e of game.eggs.values()) if (e.kind === 1) return e; return null; };

// --- the trail ---------------------------------------------------------------------
function trail(game, p, ai, inp, dt) {
  const st = game.state;
  if (game.sub === 'plan') {
    if (p.team === TEAM.POSSE && !st.votes[p.id] && game.subT > ai.delay) {
      // follow a person's lead if one has voted; otherwise the nearest nest
      const lead = Object.entries(st.votes).find(([id]) => !isBot(game.players.get(id)));
      let pick = lead ? lead[1] : null;
      if (!pick) {
        const b = game.buggy.s.p; let bd = 1e9;
        for (const id of st.options) { const n = game.world.nests.find((x) => x.id === id); const d = dist(b[0], b[2], n.staging.x, n.staging.z); if (d < bd) { bd = d; pick = id; } }
      }
      act(game, p, 'dest', { nest: pick });
    }
    return;
  }
  if (p.team === TEAM.BIRD) return; // a turncoat makes its own way; it turns up at the nest
  const bug = game.buggy, s = bug.s, nest = game.nest;
  if (p.mount) {
    snapshots(game, p, ai, dt);
    if (p.mount.kind === MOUNT.BUGGY) {
      if (p.mount.seat === 0) driveBuggy(game, p, ai, inp, dt);
      else if (game.sub === 'travel' && !bug.seats[0] && Math.abs(s.speed) < 1 && wheelBot(game) === p && game.subT > wheelPatience(game)) {
        // everybody is aboard and nobody has taken the wheel: slide across
        Vehicles.dismount(game, p, true);
        Vehicles.mount(game, p, bug, 0);
      }
      return;
    }
    if (p.mount.kind === MOUNT.HORSE) {
      // ride a little behind and to one side of the buggy; at the nest, step down
      if (game.sub === 'gather' && dist(p.body.x, p.body.z, nest.staging.x, nest.staging.z) < 24) { Vehicles.dismount(game, p, true); return; }
      const yaw = quatYaw(s.q), k = (game.order.indexOf(p.id) % 4) - 1.5;
      const tx = s.p[0] - Math.sin(yaw) * 11 + Math.cos(yaw) * k * 4, tz = s.p[2] - Math.cos(yaw) * 11 - Math.sin(yaw) * k * 4;
      const d = dist(p.body.x, p.body.z, tx, tz);
      if (d > 3.5) { inp.mx = (tx - p.body.x) / d; inp.mz = (tz - p.body.z) / d; if (d > 20) inp.b |= BTN.SPRINT; else if (d < 7) inp.b |= BTN.SNEAK; }
      return;
    }
    // sitting in a plane on the trail: get out and ride with the others
    if (!game.plane.s.air && game.plane.s.speed < 1) Vehicles.dismount(game, p, true);
    return;
  }
  if (game.sub === 'gather') { if (dist(p.body.x, p.body.z, nest.staging.x, nest.staging.z) > 9) moveTo(p, ai, inp, nest.staging.x, nest.staging.z, 1, 6); return; }
  if ((p.noMount || 0) > game.time) return;
  // on foot: find a seat
  const bd = dist(p.body.x, p.body.z, s.p[0], s.p[2]);
  const slow = Math.abs(s.speed) < 2.5 && s.up > 0.5;
  if (p.team === TEAM.POSSE && slow) {
    const driver = game.players.get(bug.seats[0]);
    let seat = -1;
    if (!driver && wheelBot(game) === p) {
      // the wheel is a person's to take; this bot stands by it and only drives if nobody does
      if (game.subT > wheelPatience(game)) seat = 0;
      else { if (bd > 4.5) moveTo(p, ai, inp, s.p[0], s.p[2], bd > 12 ? 1 : 0, 3.4); return; }
    } else if (driver || game.subT > 4) { for (let i = 3; i >= 1; i--) if (!bug.seats[i]) { seat = i; break; } }
    else { if (bd > 6) moveTo(p, ai, inp, s.p[0], s.p[2], bd > 12 ? 1 : 0, 5); return; } // the first moments of the morning: gather at the buggy, see who drives
    if (seat >= 0) {
      if (bd > 3.2) moveTo(p, ai, inp, s.p[0], s.p[2], bd > 12 ? 1 : 0, 2.6);
      else Vehicles.mount(game, p, bug, seat);
      return;
    }
  }
  // no seat: take a horse, or jog along behind
  let horse = null, hd = 1e9;
  for (const h of game.horses) { if (h.seats[0]) continue; const d = dist(p.body.x, p.body.z, h.s.p[0], h.s.p[2]); if (d < hd) { hd = d; horse = h; } }
  if (horse && hd < 140) {
    if (hd > 3) moveTo(p, ai, inp, horse.s.p[0], horse.s.p[2], 1, 2.4);
    else Vehicles.mount(game, p, horse, 0);
    return;
  }
  if (bd > 9) moveTo(p, ai, inp, s.p[0], s.p[2], 1, 7);
}
/** The bot that drives when no person does: the first with empty hands who is on foot or already aboard. */
function wheelBot(game) {
  return game.posse().find((q) => isBot(q) && !q.carry.length && (!q.mount || q.mount.kind === MOUNT.BUGGY)) || null;
}
/**
 * How long the bots leave the wheel to the people standing by the buggy: a good while for somebody
 * who is up and about, not long for somebody who has not touched a key. (It used to be for ever:
 * every bot took a passenger seat and the buggy sat in town until nightfall.)
 */
function wheelPatience(game) {
  const s = game.buggy.s;
  let wait = 0;
  for (const q of humans(game)) {
    if (q.team !== TEAM.POSSE || dist(q.body.x, q.body.z, s.p[0], s.p[2]) > 45) continue;
    wait = Math.max(wait, game.time - q.activeAt < 20 ? 30 : 14);
  }
  return wait;
}
/** With nobody else aboard to do it, a passenger bot takes the landmark photographs. */
function snapshots(game, p, ai, dt) {
  ai.photoT -= dt;
  if (ai.photoT > 0 || humans(game).length > 0) return;
  ai.photoT = 1.5;
  for (const lm of game.world.landmarks) {
    if (game.priv.photos && game.priv.photos.has(lm.id)) continue;
    const d = dist(p.body.x, p.body.z, lm.x, lm.z);
    if (d < 70 && d > 5) { act(game, p, 'photo', { id: lm.id, yaw: Math.atan2(lm.x - p.body.x, lm.z - p.body.z) }); return; }
  }
}

/** Drive the road to today's nest: unhurried on the straights, slow for corners and rough ground. */
function driveBuggy(game, p, ai, inp, dt) {
  const bug = game.buggy, s = bug.s, nest = game.nest, w = game.world;
  const st = nest.staging;
  if (!ai.route || ai.routeFor !== nest.id + game.day) {
    ai.route = w.findRoute(s.p[0], s.p[2], st.x, st.z);
    ai.wp = 0; ai.routeFor = nest.id + game.day; ai.waitT = 0; ai.revT = 0; ai.stallT = 0;
  }
  const dEnd = dist(s.p[0], s.p[2], st.x, st.z);
  if (game.sub === 'gather' || (dEnd < 7 && Math.abs(s.speed) < 1)) { inp.b |= BTN.JUMP; return; }
  // give the others a moment to climb aboard
  ai.waitT += dt;
  const want = game.posse().filter((q) => q !== p && !q.mount && dist(q.body.x, q.body.z, s.p[0], s.p[2]) < 30).length;
  const free = bug.seats.filter((x) => !x).length;
  if (ai.waitT < 9 && want > 0 && free > 0 && Math.abs(s.speed) < 1) { inp.b |= BTN.JUMP; return; }
  const route = ai.route, yaw = quatYaw(s.q), speed = s.speed;
  const look = 7 + Math.abs(speed) * 0.55;
  while (ai.wp < route.length - 1 && dist(s.p[0], s.p[2], route[ai.wp].x, route[ai.wp].z) < look) ai.wp++;
  const t = route[ai.wp];
  const err = angleDiff(yaw, Math.atan2(t.x - s.p[0], t.z - s.p[2])); // + = the road is to the left
  // how sharp is the road ahead, and how rough?
  const far = route[Math.min(route.length - 1, ai.wp + 3)];
  const bend = Math.abs(angleDiff(yaw, Math.atan2(far.x - s.p[0], far.z - s.p[2])));
  const rough = w.roughnessAt(s.p[0] + Math.sin(yaw) * 5, s.p[2] + Math.cos(yaw) * 5);
  const clumsy = p.cuckoo && p.team === TEAM.POSSE; // clumsy hands: a little too fast, a little too late on the brakes
  let target = (clumsy ? 12 : 8.6) * ai.skill;
  target *= clamp(1.25 - bend * (clumsy ? 0.5 : 1.1), 0.42, 1);
  target *= clamp(1.1 - rough * (clumsy ? 0.3 : 1.0), 0.5, 1);
  if (!game.rules.buggyBrakes) target *= 0.8; // no brakes today: leave room
  if (dEnd < 40) target = Math.min(target, 2.2 + dEnd * 0.16);
  if (dEnd < 6) target = 0;
  // wedged against something: back out and try again
  if (ai.revT > 0) {
    ai.revT -= dt;
    inp.mz = -0.8; inp.mx = clamp(err * 2, -1, 1);
    return;
  }
  if (Math.abs(speed) < 0.4 && target > 1) { ai.stallT += dt; if (ai.stallT > 2.2) { ai.stallT = 0; ai.revT = 1.6; } } else ai.stallT = 0;
  inp.mx = -clamp(err * 1.9, -1, 1); // the sim reads steer = -mx
  if (speed > target + 1.4) inp.b |= BTN.JUMP;
  inp.mz = clamp((target - speed) * 0.55, speed > target ? -0.3 : 0, 1);
}

// --- sneaking ----------------------------------------------------------------------
const CELL = 2;
const OK_COAT = 0.72; // how well the paint must match before a bot trusts it
const awake = (b) => b.state !== BS.SLEEP && b.state !== BS.DOWN && !(b.stun > 0) && b.kind !== 'boss';

/** How hard the gang's eyes fall on a spot right now: 0 = nobody is looking there. */
function exposureAt(game, x, z) {
  let e = 0;
  for (const b of game.birds) {
    if (!awake(b)) continue;
    const range = b.sight + 2;
    const dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz);
    if (d > range) continue;
    if (!b.flying && d > 1.5 && Math.abs(angleDiff(b.head, Math.atan2(dx, dz))) > b.fov / 2 + 0.22) { if (d < 4) e += 0.35; continue; }
    if (!b.flying && game.world.sightBlocked(b.x, b.z, x, z)) continue;
    e += lerp(2.6, 0.7, Math.min(1, d / range));
  }
  return e;
}
/** Distance to the nearest waking bird's reach (negative = inside it), and which bird. */
function nearestEyes(game, x, z) {
  let best = null, bd = 1e9, raw = 1e9;
  for (const b of game.birds) {
    if (!awake(b)) continue;
    const d = dist(x, z, b.x, b.z);
    if (d - b.sight < bd) { bd = d - b.sight; best = b; raw = d; }
  }
  return { bird: best, edge: bd, d: raw };
}

/**
 * What a thief works out by watching a nest for a minute: where each posted bird's gaze can
 * ever fall (its whole sweep, less whatever cover hides), and where there is no standing.
 * Shared by the bots the way a posse shares what it has seen.
 */
function nestMap(game) {
  const n = game.nest, key = `${n.id}:${game.day}:${game.phase}`;
  let m = game.botMap;
  if (m && m.key === key && game.time - m.t < 15) return m;
  const half = Math.max(n.r, dist(n.x, n.z, n.staging.x, n.staging.z)) + 18;
  const W = Math.ceil((half * 2) / CELL) + 1, N = W * W;
  const x0 = n.x - half, z0 = n.z - half;
  if (!m || m.key !== key) {
    m = { key, W, x0, z0, risk: new Float32Array(N), solid: new Uint8Array(N), cost: new Float64Array(N), dyn: new Float32Array(N), from: new Int32Array(N) };
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      const x = x0 + i * CELL, z = z0 + j * CELL;
      _q.x = x; _q.z = z;
      game.world.resolveCircle(_q, 0.5);
      if (Math.hypot(_q.x - x, _q.z - z) > 0.3) m.solid[j * W + i] = 1;
    }
  }
  m.t = game.time;
  m.risk.fill(0);
  for (const b of game.birds) {
    if (b.mode !== 'post' || b.kind === 'boss' || b.state === BS.DOWN || !b.home) continue;
    const range = b.sightBase * game.rules.sightMul + 1.5, cone = b.home.arc + b.fov / 2 + 0.12;
    const k = b.state === BS.SLEEP ? 0.35 : 1; // a sleeper is a smaller worry, not none
    const r = Math.ceil(range / CELL);
    const bi = Math.round((b.x - x0) / CELL), bj = Math.round((b.z - z0) / CELL);
    for (let j = Math.max(0, bj - r); j <= Math.min(W - 1, bj + r); j++) for (let i = Math.max(0, bi - r); i <= Math.min(W - 1, bi + r); i++) {
      const x = x0 + i * CELL, z = z0 + j * CELL, dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz);
      if (d > range) continue;
      if (d < 4.6) { m.risk[j * W + i] += 2.5 * k; continue; } // nobody tiptoes past a bird's elbow
      if (Math.abs(angleDiff(b.home.yaw, Math.atan2(dx, dz))) > cone) continue;
      if (game.world.sightBlocked(b.x, b.z, x, z)) continue;
      m.risk[j * W + i] += lerp(2.6, 0.7, d / range) * k;
    }
  }
  game.botMap = m;
  return m;
}
const cellOf = (m, x, z) => clamp(Math.round((z - m.z0) / CELL), 0, m.W - 1) * m.W + clamp(Math.round((x - m.x0) / CELL), 0, m.W - 1);
const riskAt = (m, x, z) => m.risk[cellOf(m, x, z)];
const onMap = (m, x, z) => x > m.x0 + 1 && z > m.z0 + 1 && x < m.x0 + (m.W - 1) * CELL - 1 && z < m.z0 + (m.W - 1) * CELL - 1;

// a small binary heap for the path search
const hk = [], hv = [];
function hpush(k, v) {
  let i = hk.length; hk.push(k); hv.push(v);
  while (i > 0) { const up = (i - 1) >> 1; if (hk[up] <= k) break; hk[i] = hk[up]; hv[i] = hv[up]; i = up; }
  hk[i] = k; hv[i] = v;
}
function hpop() {
  const top = hv[0], k = hk.pop(), v = hv.pop(), n = hk.length;
  if (n) {
    let i = 0;
    for (;;) { let c = i * 2 + 1; if (c >= n) break; if (c + 1 < n && hk[c + 1] < hk[c]) c++; if (hk[c] >= k) break; hk[i] = hk[c]; hv[i] = hv[c]; i = c; }
    hk[i] = k; hv[i] = v;
  }
  return top;
}
const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
/**
 * The quietest way across the nest: shortest path over the sight map, where watched ground
 * costs extra in proportion to how visible we are (`vis`: 1 with an egg in hand).
 */
function planPath(game, m, sx, sz, gx, gz, vis) {
  const W = m.W, risk = m.risk, solid = m.solid, cost = m.cost, from = m.from, dyn = m.dyn;
  const s = cellOf(m, sx, sz), g = cellOf(m, gx, gz);
  cost.fill(Infinity); dyn.fill(0);
  // birds on the move: stay clear of where they are, and clearer of where they are headed
  for (const b of game.birds) {
    if (b.mode === 'post' || !awake(b)) continue;
    const R = b.sight + 5, r = Math.ceil(R / CELL);
    const bi = Math.round((b.x - m.x0) / CELL), bj = Math.round((b.z - m.z0) / CELL);
    for (let j = Math.max(0, bj - r); j <= Math.min(W - 1, bj + r); j++) for (let i = Math.max(0, bi - r); i <= Math.min(W - 1, bi + r); i++) {
      const dx = m.x0 + i * CELL - b.x, dz = m.z0 + j * CELL - b.z, d = Math.hypot(dx, dz);
      if (d > R) continue;
      const front = b.flying || Math.abs(angleDiff(b.yaw, Math.atan2(dx, dz))) < b.fov / 2 + 0.5;
      dyn[j * W + i] += (1 - d / R) * (front ? 2.2 : 0.7);
    }
  }
  hk.length = 0; hv.length = 0;
  cost[s] = 0; from[s] = -1; hpush(0, s);
  while (hk.length) {
    const k = hk[0], u = hpop();
    if (k > cost[u]) continue; // stale entry
    if (u === g) break;
    const ui = u % W, uj = (u / W) | 0;
    for (let n = 0; n < 8; n++) {
      const vi = ui + NB[n][0], vj = uj + NB[n][1];
      if (vi < 0 || vj < 0 || vi >= W || vj >= W) continue;
      const v = vj * W + vi;
      if (solid[v] && v !== g) continue;
      const c = k + NB[n][2] * CELL * (1 + vis * (risk[v] * 5 + dyn[v] * 3));
      if (c < cost[v]) { cost[v] = c; from[v] = u; hpush(c, v); }
    }
  }
  const path = [];
  if (cost[g] < Infinity) {
    for (let c = g; c !== -1 && c !== s; c = from[c]) path.push({ x: m.x0 + (c % W) * CELL, z: m.z0 + ((c / W) | 0) * CELL, r: risk[c] });
    path.reverse();
  }
  if (path.length) { const last = path[path.length - 1]; last.x = gx; last.z = gz; } else path.push({ x: gx, z: gz, r: riskAt(m, gx, gz) });
  return path;
}

const _clear = { ok: true, t: 1e9, bird: null };
/**
 * Will these spots stay unwatched for the next `T` seconds? Read the way a person reads it:
 * where each head is pointing, which way it is turning, and how long until it comes round.
 * Returns the soonest any gaze could arrive, and whose.
 */
function clearFor(game, pts, T) {
  let soonest = 1e9, who = null;
  const w = game.world;
  for (const b of game.birds) {
    if (!awake(b)) continue;
    let t = 1e9;
    const posted = b.mode === 'post' && b.home;
    const routine = b.state === BS.IDLE || b.state === BS.PATROL;
    const distracted = b.state === BS.DISTRACTED;
    const range = (posted ? b.sightBase * game.rules.sightMul : b.sight) * (distracted ? 0.55 : 1) + 1.5;
    const halfFov = (distracted ? b.fov * 0.5 : b.fov) / 2;
    for (const pt of pts) {
      const dx = pt.x - b.x, dz = pt.z - b.z, d = Math.hypot(dx, dz);
      if (!posted || !routine) {
        // a bird on its feet, or one that has stopped its routine: no reading it, only where it faces
        const reach = range + (posted ? 0 : b.def.walk * T * 0.8);
        if (d > reach) continue;
        if (!b.flying && w.sightBlocked(b.x, b.z, pt.x, pt.z)) continue;
        const off = Math.abs(angleDiff(b.head, Math.atan2(dx, dz)));
        if (distracted) { if (off < halfFov + 0.3 || b.dTime < T) t = Math.min(t, off < halfFov + 0.3 ? 0 : b.dTime); continue; }
        const wide = halfFov + (b.pause > 0 || !routine ? 1.25 : 0.7);
        if (off < wide || d < 5) t = 0;
        continue;
      }
      // a posted bird on its sweep
      if (d > range) continue;
      const dir = Math.atan2(dx, dz);
      if (d > 1.5 && Math.abs(angleDiff(b.home.yaw, dir)) > b.home.arc + halfFov + 0.12) continue; // never looks there
      if (w.sightBlocked(b.x, b.z, pt.x, pt.z)) continue;
      const delta = angleDiff(b.head, dir), gap = Math.abs(delta) - halfFov - 0.1;
      if (gap <= 0) { t = 0; continue; }
      const om = b.headW || 0; // rad/s, + = turning left
      let eta;
      if (Math.abs(om) > 0.06 && Math.sign(om) === Math.sign(delta)) eta = gap / Math.max(Math.abs(om), 0.3);
      else if (Math.abs(om) <= 0.06) eta = gap / 0.5; // parked at the end of its sweep: about to come back
      else {
        // turning away: it has to reach the far end of its arc and come all the way back
        const off = angleDiff(b.home.yaw, b.head);
        const toEnd = Math.max(0, b.home.arc + Math.sign(delta) * off);
        eta = (2 * toEnd + gap) / 0.5 + 0.8;
      }
      if (eta < t) t = eta;
    }
    if (t < soonest) { soonest = t; who = b; }
  }
  _clear.t = soonest; _clear.bird = who; _clear.ok = soonest > T;
  return _clear;
}
/** Bots watch the heads turn, like anyone would: keep each bird's turning rate up to date. */
function watchHeads(game, dt) {
  for (const b of game.birds) {
    if (b._h === undefined) { b._h = b.head; b.headW = 0; continue; }
    const om = angleDiff(b._h, b.head) / dt;
    b.headW = b.headW + (om - b.headW) * Math.min(1, dt * 8);
    b._h = b.head;
  }
}
/** Flick a pebble so that `bird` turns its back on (x, z). Returns whether one was thrown. */
function pebbleAway(game, p, inp, bird, x, z) {
  if (p.cd.pebble > 0 || !bird || bird.state === BS.ALERT || bird.state === BS.DISTRACTED || (bird.state === BS.SUSPICIOUS && bird.top > 0.6)) return false;
  const b = p.body, away = Math.atan2(bird.x - x, bird.z - z);
  let best = null, bs = 1.0;
  for (const off of [0, 0.6, -0.6, 1.2, -1.2]) {
    for (const r of [7, 10, 4.5]) {
      const tx = bird.x + Math.sin(away + off) * r, tz = bird.z + Math.cos(away + off) * r;
      const d = dist(b.x, b.z, tx, tz);
      if (d > 17.5 || d < 3) continue;
      const sc = 3 - Math.abs(off) - (r === 7 ? 0 : 0.2);
      if (sc > bs) { bs = sc; best = [tx, tz]; }
    }
  }
  if (!best) return false;
  inp.ax = best[0]; inp.az = best[1];
  p.inp = inp;
  return act(game, p, 'pebble') !== false;
}
const _g1 = [0, 0, 0], _g2 = [0, 0, 0];
function sameGround(game, ax, az, bx, bz) {
  const w = game.world;
  w.groundColorAt(ax, az, _g1); w.groundColorAt(bx, bz, _g2);
  return Math.abs(_g1[0] - _g2[0]) + Math.abs(_g1[1] - _g2[1]) + Math.abs(_g1[2] - _g2[2]) < 0.09;
}

/**
 * Everything a chameleon does to cross a nest unseen. With empty hands: keep the coat matched
 * to the ground, creep where birds look, freeze under a stare. With an egg - which no paint
 * hides - move from shadow to shadow, and only when the heads are turned.
 * Returns the distance left (1e9 while busy with something else).
 */
function stealthMove(game, p, ai, inp, x, z, arrive) {
  const b = p.body, d = dist(b.x, b.z, x, z);
  if (d < arrive) { ai.path = null; return d; }
  const m = nestMap(game), carrying = p.carry.length > 0;
  if (!onMap(m, b.x, b.z) || !onMap(m, x, z)) { ai.path = null; moveTo(p, ai, inp, x, z, carrying ? 0 : 1, arrive); return d; }
  const vis = carrying ? 1 : 0.3;
  const dashing = ai.goT > game.time;
  ai.planT -= DT;
  if (!ai.path || ai.pvis !== vis || dist(ai.pgx, ai.pgz, x, z) > 2.5 || (ai.planT <= 0 && !dashing)) {
    // One path search a tick between all the bots: eight of them planning in the same tick, as
    // they do when a raid begins, was a 25 ms step. Nobody is kept waiting past a fifth of a second.
    if (m.planTick !== game.tick || ++ai.planWait > 12) {
      m.planTick = game.tick; ai.planWait = 0;
      ai.path = planPath(game, m, b.x, b.z, x, z, vis);
      ai.pi = 0; ai.planT = 1.4 + (game.order.indexOf(p.id) % 5) * 0.12; ai.pgx = x; ai.pgz = z; ai.pvis = vis;
    } else if (!ai.path) return d; // not our turn yet, and no plan to be getting on with
  }
  const path = ai.path;
  while (ai.pi < path.length - 1 && dist(b.x, b.z, path[ai.pi].x, path[ai.pi].z) < 1.5) ai.pi++;
  const next = path[ai.pi];
  const hereRisk = riskAt(m, b.x, b.z), live = exposureAt(game, b.x, b.z);
  const eyes = nearestEyes(game, b.x, b.z);
  const hush = eyes.d < (eyes.bird ? eyes.bird.def.hear + 2.5 : 0); // close enough to be heard walking

  if (!carrying) {
    if (p.painting > 0) { inp.b |= BTN.PAINT; return 1e9; } // finish the coat
    const camo = p.camo || 0;
    const watchedHere = hereRisk > 0 || eyes.edge < 3;
    const watchedNext = next.r > 0 || nearestEyes(game, next.x, next.z).edge < 3;
    if (camo < OK_COAT && b.ground && !p.paintDone) {
      // the wrong coat for this ground: fix it before (or the moment) birds can see it
      const tried = dist(b.x, b.z, ai.paintX, ai.paintZ) < 0.8 && game.time - ai.paintAt < 4;
      if (!tried && (watchedHere || (watchedNext && sameGround(game, b.x, b.z, next.x, next.z)))) {
        ai.paintX = b.x; ai.paintZ = b.z; ai.paintAt = game.time;
        inp.b |= BTN.PAINT;
        return 1e9;
      }
    }
    if (camo >= OK_COAT) {
      // under a stare with a good coat: be a patch of floor until it moves on
      if (live > 0 && p.seen > 0.14 && ai.waited < 7) { ai.waited += DT; return d; }
      // the next step is onto ground this coat does not suit, where birds look: wait for a gap
      if (watchedNext && !dashing && Players.camoAt(game, p, next.x, next.z) < OK_COAT) {
        const c = clearFor(game, [next], 2.6);
        if (!c.ok && ai.waited < 10) {
          ai.waited += DT;
          if (ai.waited > 2.5 && c.bird) pebbleAway(game, p, inp, c.bird, next.x, next.z);
          return d;
        }
        ai.goT = game.time + 1.3;
      }
    }
    ai.waited = Math.max(0, ai.waited - DT * 2);
    const speed = hereRisk > 0 || next.r > 0 || hush || eyes.edge < 2 ? -1 : eyes.edge > 20 ? 1 : 0;
    moveTo(p, ai, inp, next.x, next.z, speed, 0.3);
    return d;
  }

  // --- an egg in hand ---
  ai.block = 0;
  const speed = hush ? -1 : 0;
  if (dashing || hereRisk > 0 || live > 0) {
    // in the open: no stopping now
    if (!dashing && p.seen > 0.3 && eyes.bird) pebbleAway(game, p, inp, eyes.bird, b.x, b.z);
    moveTo(p, ai, inp, next.x, next.z, speed, 0.3);
    return d;
  }
  // in shadow: is the next stretch of watched ground clear for long enough to cross it?
  const pts = [];
  let len = dist(b.x, b.z, next.x, next.z);
  for (let i = ai.pi; i < path.length; i++) {
    const pt = path[i];
    if (i > ai.pi) len += dist(path[i - 1].x, path[i - 1].z, pt.x, pt.z);
    pts.push(pt);
    if (pt.r === 0 || len > 20) break;
  }
  const v = hush ? 2.2 : p.carry.length > 1 ? 2.8 : 3.5;
  const T = len / v + 0.5;
  // patience wears thin: after a long wait a bot takes a chance, as a person would
  const need = T * clamp(1.15 - ai.waited * 0.035 - (1 - ai.skill) * 0.4, 0.5, 1.15);
  const c = clearFor(game, pts, need);
  if (!c.ok) {
    ai.waited += DT;
    ai.block = c.bird ? c.bird.id : 0;
    const mid = pts[pts.length >> 1];
    ai.blockX = mid.x; ai.blockZ = mid.z;
    if (ai.waited > 1.5 && c.bird && c.bird.mode === 'post') pebbleAway(game, p, inp, c.bird, mid.x, mid.z);
    // waiting is only safe while nothing is walking this way
    ai.hideT -= DT;
    if (ai.hideT <= 0) {
      ai.hideT = 0.4;
      _here[0].x = b.x; _here[0].z = b.z;
      const mine = clearFor(game, _here, 3);
      ai.hide = mine.ok || !mine.bird ? null : hidingPlace(game, m, b, mine.bird);
    }
    if (ai.hide) moveTo(p, ai, inp, ai.hide.x, ai.hide.z, -1, 0.6);
    return d;
  }
  ai.hide = null;
  ai.waited = 0;
  if (pts[pts.length - 1].r > 0 || pts.length > 1) ai.goT = game.time + T;
  moveTo(p, ai, inp, next.x, next.z, speed, 0.3);
  return d;
}
const _here = [{ x: 0, z: 0, r: 0 }];
/** Somewhere close by that `bird` cannot see into and nobody else is watching. */
function hidingPlace(game, m, b, bird) {
  let best = null, bs = 1e9;
  for (let a = 0; a < 12; a++) {
    for (const r of [3, 6, 9]) {
      const x = b.x + Math.sin(a * 0.5236) * r, z = b.z + Math.cos(a * 0.5236) * r;
      if (!onMap(m, x, z)) continue;
      const k = cellOf(m, x, z);
      if (m.solid[k] || m.risk[k] > 0) continue;
      const hidden = game.world.sightBlocked(bird.x, bird.z, x, z);
      const far = dist(x, z, bird.x, bird.z);
      if (!hidden && far < bird.sight + 6) continue;
      if (exposureAt(game, x, z) > 0) continue;
      const sc = r + (hidden ? 0 : 4) - far * 0.15;
      if (sc < bs) { bs = sc; best = { x, z }; }
    }
  }
  return best;
}
/** A free pair of hands looks after whoever is carrying: a pebble for the bird in their way. */
function coverFriends(game, p, inp) {
  if (p.cd.pebble > 0 || p.carry.length) return false;
  const b = p.body;
  for (const q of game.players.values()) {
    if (q === p || !friendly(q) || !q.carry.length || q.dazed > 0) continue;
    let bird = null, x = q.body.x, z = q.body.z;
    if (q.ai && q.ai.block && q.ai.waited > 1 && q.cd.pebble > 0.5) { bird = game.birds.find((k) => k.id === q.ai.block); x = q.ai.blockX; z = q.ai.blockZ; } else if (!isBot(q) && q.seen > 0.25) {
      // a person with an egg and a bird starting to stare: whichever is looking hardest at them
      let bd = 1e9;
      for (const k of game.birds) { if (!awake(k) || k.state === BS.ALERT) continue; const dd = dist(k.x, k.z, x, z); if (dd < k.sight + 2 && dd < bd && Math.abs(angleDiff(k.head, Math.atan2(x - k.x, z - k.z))) < k.fov / 2 + 0.2) { bd = dd; bird = k; } }
    }
    if (!bird || bird.mode !== 'post' || dist(b.x, b.z, bird.x, bird.z) > 26) continue;
    if (pebbleAway(game, p, inp, bird, x, z)) return true;
  }
  return false;
}

// --- the raid ----------------------------------------------------------------------
/** The spot behind the buggy that the crate's lid is lifted from. */
function tailgate(game) {
  const st = game.buggy.s, yaw = quatYaw(st.q), back = BUGGY.HALF[2] + 0.7;
  _tg.x = st.p[0] - Math.sin(yaw) * back; _tg.z = st.p[2] - Math.cos(yaw) * back;
  return _tg;
}
const somethingToSwap = (game, p) => p.cuckoo && p.team === TEAM.POSSE && p.swaps > 0 && Eggs.crateEggs(game).some((e) => !e.fake && e.kind !== 1);
/**
 * Decide, as the posse gets down at a nest, whether this rider looks under the crate's lid before
 * going in. Any rider might: it settles the eggs after the ride. The Cuckoo nearly always does,
 * because it wants to be the last one at the buggy - and the honest ones are its cover.
 */
function planLid(game, p, ai) {
  ai.lid = 0; ai.lidT = 0; ai.lidFor = 0; ai.lidLook = true;
  if (p.team !== TEAM.POSSE) return;
  if (somethingToSwap(game, p)) { if (game.rng.chance(0.85)) { ai.lid = 1; ai.lidFor = game.rng.range(14, 28); } }
  else if (game.rng.chance(0.22)) ai.lid = 1;
}
/**
 * The errand at the tailgate. A loyal bot lifts the lid and goes. The Cuckoo dawdles there until
 * nobody is near enough to see its hands (the swap itself is the caller's: it is held the moment
 * `canSwap` is true) - but not for long: a rider who never leaves the buggy is a rider people
 * talk about at the fire. Out of patience, it takes an honest look like anyone else and goes in.
 * (With an egg just stowed it tries again, more briefly, and leaves without the second look.)
 * @returns true while the bot is busy with it
 */
function lidErrand(game, p, ai, inp, dt) {
  if (ai.lid !== 1) return false;
  if (p.carry.length || p.mount || p.team !== TEAM.POSSE || !Eggs.crateEggs(game).length) { ai.lid = 2; return false; }
  ai.lidT += dt;
  const t = tailgate(game), b = p.body, d = dist(b.x, b.z, t.x, t.z);
  if (d > 0.5) {
    if (ai.lidT > ai.lidFor + 10) { ai.lid = 2; return false; } // something in the way: never mind
    moveTo(p, ai, inp, t.x, t.z, 0, 0.4);
    return true;
  }
  const c = Eggs.cratePos(game, _c);
  inp.yaw = Math.atan2(c[0] - b.x, c[2] - b.z);
  if (somethingToSwap(game, p) && ai.lidT < ai.lidFor) return true; // waiting for the others to go
  ai.lid = 2;
  if (ai.lidLook) ai.peekT = 1.4;
  return false;
}
const isCentral = (game, e) => dist(e.x, e.z, game.nest.hoard.x, game.nest.hoard.z) < 3;
function chooseEgg(game, p, ai) {
  const taken = new Set();
  for (const q of game.players.values()) if (q !== p && q.ai && q.ai.eggId) taken.add(q.ai.eggId);
  const bp = game.buggy.s.p, tongue = p.role === 'tongue';
  let best = null, bs = 1e9;
  for (const e of game.eggs.values()) {
    if (e.state !== EGG.NEST || e.locked || e.kind === 1 || taken.has(e.id)) continue;
    const central = isCentral(game, e);
    // the clutch under the sitter is a job for a long tongue, and a last resort even then
    if (central && !tongue) continue;
    const sc = dist(p.body.x, p.body.z, e.x, e.z) + dist(bp[0], bp[2], e.x, e.z) * 0.6 + (central ? 60 : 0);
    if (sc < bs) { bs = sc; best = e; }
  }
  ai.eggId = best ? best.id : 0;
  return best;
}
function raid(game, p, ai, inp, dt) {
  if (game.sub !== 'sneak') return;
  const st = game.state, bp = game.buggy.s.p, rules = game.rules, b = p.body;
  if (p.team === TEAM.BIRD) { turncoatRaid(game, p, ai, inp); return; }
  const key = game.nest.id + game.day;
  if (ai.raidKey !== key) { ai.raidKey = key; ai.eggId = 0; ai.whistleAt = -1; ai.peekT = 0; ai.hadEgg = false; ai.waited = 0; ai.path = null; ai.goT = 0; ai.out = null; ai.spot = null; planLid(game, p, ai); }
  const hs = humans(game);
  const late = game.subT > rules.raidTime - 55;
  const humansGo = hs.length > 0 && hs.every((q) => q.leaving);
  const cuckoo = p.cuckoo && p.team === TEAM.POSSE;

  // --- at the crate: a look under the lid (and, for one of us, something else) ---
  if (ai.hadEgg && !p.carry.length) {
    ai.hadEgg = false;
    if (Eggs.nearCrate(game, p)) {
      // an egg stowed: the Cuckoo finds a reason to stay a moment longer, and anyone may take a look
      if (somethingToSwap(game, p)) { ai.lid = 1; ai.lidT = 0; ai.lidFor = game.rng.range(4, 9); ai.lidLook = false; }
      else if (game.rng.chance(0.3)) ai.peekT = 1.4;
    }
  }
  if (p.carry.length) ai.hadEgg = true;
  if (cuckoo && !p.carry.length) {
    if (p.canSwap) { if (!p.hold.done) inp.b |= BTN.SWAP; return; }
    if (ai.whistleAt < 0) ai.whistleAt = game.rng.chance(0.35) ? game.rng.range(rules.raidTime * 0.3, rules.raidTime * 0.7) : 1e9;
    if (!p.whistleUsed && game.subT > ai.whistleAt && st.banked >= 2) {
      // only when nobody is close enough to see who it was
      const alone = !game.list().some((q) => q !== p && friendly(q) && dist(q.body.x, q.body.z, b.x, b.z) < 18);
      if (alone) act(game, p, 'whistle');
    }
  }
  if (lidErrand(game, p, ai, inp, dt)) return;
  if (ai.peekT > 0 && !p.carry.length) {
    ai.peekT -= dt;
    if (!p.hold.done && use(p, inp, 'inspect')) return; // the lid is down again: off, as promptly as the Cuckoo is
    ai.peekT = 0;
  }

  // --- carrying: straight back to the crate ---
  if (p.carry.length) {
    ai.eggId = 0;
    if (p.team === TEAM.RANGER) { use(p, inp, 'setdown', 'handoff'); return; }
    // Tail has room for a second one if it is close by
    if (p.role === 'tail' && p.carry.length < 2 && !late) {
      let near = null, nd = 9;
      for (const e of game.eggs.values()) { if (e.state !== EGG.NEST || e.locked || isCentral(game, e)) continue; const d = dist(b.x, b.z, e.x, e.z); if (d < nd) { nd = d; near = e; } }
      if (near) { if (nd < 1.7) { if (!use(p, inp, 'pickup')) moveTo(p, ai, inp, near.x, near.z, -1, 0.5); } else stealthMove(game, p, ai, inp, near.x, near.z, 1.2); return; }
    }
    const c = Eggs.cratePos(game, _c);
    if (use(p, inp, 'deposit')) return;
    stealthMove(game, p, ai, inp, c[0], c[2], 1.7);
    return;
  }

  const done = humansGo || late || p.team === TEAM.RANGER;
  if (!done) {
    let e = ai.eggId ? game.eggs.get(ai.eggId) : null;
    if (!e || e.state !== EGG.NEST) e = chooseEgg(game, p, ai);
    if (e) {
      const d = dist(b.x, b.z, e.x, e.z);
      kit(game, p, ai, inp);
      coverFriends(game, p, inp);
      if (p.role === 'tongue' && p.cd.ability <= 0.5) {
        // Tongue lifts it from a patch of shadow instead of walking up to it
        const spot = tongueSpot(game, p, ai, e);
        if (dist(b.x, b.z, spot.x, spot.z) < 1.5) {
          if (p.cd.ability <= 0 && !game.world.sightBlocked(b.x, b.z, e.x, e.z)) { inp.ax = e.x; inp.az = e.z; inp.yaw = Math.atan2(e.x - b.x, e.z - b.z); tap(p, inp, BTN.ABILITY); }
          return;
        }
        stealthMove(game, p, ai, inp, spot.x, spot.z, 1.2);
        return;
      }
      if (d < 1.7) {
        if (!readyToLift(game, p, ai, inp)) return; // still and painted, waiting for the way out to clear
        if (!use(p, inp, 'pickup')) moveTo(p, ai, inp, e.x, e.z, -1, 0.5);
        return;
      }
      stealthMove(game, p, ai, inp, e.x, e.z, 1.2);
      return;
    }
  }
  coverFriends(game, p, inp);
  // nothing left to lift: back to the buggy, and say so
  const d = dist(b.x, b.z, bp[0], bp[2]);
  if (d > LEAVE_R - 6) { stealthMove(game, p, ai, inp, bp[0], bp[2], LEAVE_R - 8); return; }
  const go = humansGo || late || hs.length === 0;
  if (!p.leaving && go) act(game, p, 'leave', { on: true });
  else if (p.leaving && !go) act(game, p, 'leave', { on: false });
}
/**
 * Standing by an egg on watched ground. Once it is lifted there is no hiding it, so wait -
 * still, and painted - until the first dash toward the crate is clear.
 */
function readyToLift(game, p, ai, inp) {
  const m = nestMap(game), b = p.body;
  if (riskAt(m, b.x, b.z) === 0 && exposureAt(game, b.x, b.z) === 0) return true; // lifting in shadow
  if (p.painting > 0) { inp.b |= BTN.PAINT; return false; }
  if ((p.camo || 0) < OK_COAT && !p.paintDone && game.time - ai.paintAt > 3) { ai.paintAt = game.time; inp.b |= BTN.PAINT; return false; }
  const c = Eggs.cratePos(game, _c);
  ai.planT -= DT;
  if (!ai.out || ai.planT <= 0) { ai.out = planPath(game, m, b.x, b.z, c[0], c[2], 1); ai.planT = 1; }
  const pts = [{ x: b.x, z: b.z, r: 1 }];
  let len = 0, px = b.x, pz = b.z;
  for (const pt of ai.out) { len += dist(px, pz, pt.x, pt.z); px = pt.x; pz = pt.z; pts.push(pt); if (pt.r === 0 || len > 20) break; }
  const T = 0.7 + len / (p.role === 'tail' ? 3.2 : 3.5) + 0.4;
  const need = T * clamp(1.15 - ai.waited * 0.035 - (1 - ai.skill) * 0.4, 0.5, 1.15);
  const r = clearFor(game, pts, need);
  if (r.ok) { ai.waited = 0; ai.goT = game.time + T; ai.out = null; ai.path = null; return true; }
  ai.waited += DT;
  if (ai.waited > 2 && r.bird && r.bird.mode === 'post') pebbleAway(game, p, inp, r.bird, b.x, b.z);
  return false;
}
/** Where a Tongue stands to lift an egg: in reach, in line of sight, and out of everybody else's. */
function tongueSpot(game, p, ai, e) {
  if (ai.spot && ai.spot.id === e.id && game.time - ai.spot.t < 6) return ai.spot;
  const m = nestMap(game), b = p.body, c = Eggs.cratePos(game, _c);
  const reach = game.rules.tongueRange - 2, r = Math.ceil(reach / CELL), W = m.W;
  const ei = Math.round((e.x - m.x0) / CELL), ej = Math.round((e.z - m.z0) / CELL);
  let best = null, bs = 1e9;
  for (let j = Math.max(0, ej - r); j <= Math.min(W - 1, ej + r); j++) for (let i = Math.max(0, ei - r); i <= Math.min(W - 1, ei + r); i++) {
    const k = j * W + i;
    if (m.solid[k]) continue;
    const x = m.x0 + i * CELL, z = m.z0 + j * CELL, d = dist(x, z, e.x, e.z);
    if (d > reach || d < 4) continue;
    if (game.world.sightBlocked(x, z, e.x, e.z)) continue;
    let sc = m.risk[k] * 30 + exposureAt(game, x, z) * 12 + dist(b.x, b.z, x, z) * 0.6 + dist(x, z, c[0], c[2]) * 0.5;
    for (const k2 of game.birds) { if (k2.mode === 'post' || !awake(k2)) continue; const dd = dist(x, z, k2.x, k2.z), R = k2.sight + 8; if (dd < R) sc += (1 - dd / R) * 26; }
    if (sc < bs) { bs = sc; best = k; }
  }
  ai.spot = best === null ? { id: e.id, t: game.time, x: e.x, z: e.z } : { id: e.id, t: game.time, x: m.x0 + (best % W) * CELL, z: m.z0 + ((best / W) | 0) * CELL };
  return ai.spot;
}
/** The quiet half of each chameleon's kit: what it does for the others during a raid. */
function kit(game, p, ai, inp) {
  if (p.cd.ability > 0 || p.carry.length) return;
  const b = p.body;
  if (p.role === 'scales') {
    // a partner whose coat has gone wrong, with eyes nearby: fix it from here
    for (const q of game.players.values()) {
      if (q === p || !friendly(q) || q.mount || q.carry.length || q.dazed > 0) continue;
      const d = dist(b.x, b.z, q.body.x, q.body.z);
      if (d > ROLE_DEFS.scales.ability.range - 2 || (q.camo || 0) > 0.45 || nearestEyes(game, q.body.x, q.body.z).edge > 3) continue;
      if (game.world.sightBlocked(b.x, b.z, q.body.x, q.body.z)) continue;
      inp.ax = q.body.x; inp.az = q.body.z;
      tap(p, inp, BTN.ABILITY);
      return;
    }
  } else if (p.role === 'eyes') {
    // call out the bird that matters most: the nearest one that is awake
    const e = nearestEyes(game, b.x, b.z);
    if (e.bird && e.d < ROLE_DEFS.eyes.ability.range - 2 && !(e.bird.marked > 0)) { inp.ax = e.bird.x; inp.az = e.bird.z; tap(p, inp, BTN.ABILITY); }
  }
  // the loud ones stay holstered; the quiet ones are for emergencies
  if (p.superCharge >= 1 && p.seen > 0.75) {
    if (p.role === 'eyes' || p.role === 'scales') tap(p, inp, BTN.SUPER);
  }
}
function turncoatRaid(game, p, ai, inp) {
  // prowl the nest; squawk when an old friend is in plain view
  let best = null, bd = 30;
  for (const q of game.players.values()) {
    if (!friendly(q) || q.dazed > 0) continue;
    const d = dist(p.body.x, p.body.z, q.body.x, q.body.z);
    if (d < bd && (q.carry.length || (q.camo || 0) < 0.5) && !game.world.sightBlocked(p.body.x, p.body.z, q.body.x, q.body.z)) { bd = d; best = q; }
  }
  if (best) {
    inp.ax = best.body.x; inp.az = best.body.z;
    if (bd > 9) moveTo(p, ai, inp, best.body.x, best.body.z, 0, 8);
    else if (p.cd.ability <= 0) tap(p, inp, BTN.ABILITY);
    return;
  }
  const n = game.nest, a = (ai.t * 0.12 + game.order.indexOf(p.id)) % TAU;
  moveTo(p, ai, inp, n.x + Math.sin(a) * 16, n.z + Math.cos(a) * 16, 0, 2);
}

// --- fighting (showdown, the Roost, the getaway) --------------------------------------
function nearestBird(game, x, z, max, pred) {
  let best = null, bd = max;
  for (const b of game.birds) {
    if (b.state === BS.DOWN || (pred && !pred(b))) continue;
    const d = dist(x, z, b.x, b.z) - b.def.radius;
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}
const wakingBoss = (game) => game.birds.find((x) => x.kind === 'boss' && x.state !== BS.DOWN && x.boss && x.boss.act !== 'sleep') || null;
const RANGE = { tongue: 5.2, tail: 2.3, eyes: 16, scales: 3.8 };

/** Shared combat brain. `eggs`: whether hauling clutch eggs is part of the job (a showdown). */
function fight(game, p, ai, inp, dt, arena, eggs) {
  const b = p.body, role = p.role, def = ROLE_DEFS[role];
  if (p.team === TEAM.BIRD) { turncoatFight(game, p, ai, inp); return; }
  const cuckoo = p.cuckoo && p.team === TEAM.POSSE;
  if (cuckoo) theatre(game, p, ai);
  // --- eggs first: that is what the fight is about ---
  if (p.carry.length) {
    if (p.team === TEAM.RANGER) { use(p, inp, 'setdown', 'handoff'); return; }
    if (cuckoo) {
      if (ai.fumble < 0) ai.fumble = game.rng.next();
      if (ai.fumble < 0.3 && p.cd.toss <= 0 && dist(b.x, b.z, game.nest.hoard.x, game.nest.hoard.z) > 8) { act(game, p, 'toss'); ai.fumble = -1; return; } // "whoops"
    }
    const c = Eggs.cratePos(game, _c);
    if (use(p, inp, 'deposit')) { ai.fumble = -1; return; }
    moveTo(p, ai, inp, c[0], c[2], 0, 1.6);
    return;
  }
  ai.fumble = -1;
  // re-pick a job now and then
  ai.jobT -= dt;
  if (ai.jobT <= 0) {
    ai.jobT = 0.8 + game.rng.next() * 0.5;
    ai.job = 'fight'; ai.eggId = 0;
    if (eggs && p.team === TEAM.POSSE) {
      const mates = game.posse().filter(isBot);
      const tail = mates.findIndex((q) => q.role === 'tail');
      const defender = mates.length > 2 && mates.indexOf(p) === (tail >= 0 ? tail : mates.length - 1);
      // one of us minds the crate; everybody does once it holds enough to win, and whoever is
      // near comes running when a thief has its beak in it (both are on the HUD for all to see)
      const cr = Eggs.cratePos(game, _c);
      const holding = game.state.p >= game.state.target;
      // how many birds are at the crate, and how many of us it takes to see them off
      let at = 0;
      for (const x of game.birds) if (x.state !== BS.DOWN && dist(x.x, x.z, cr[0], cr[2]) < 15) at++;
      let nearer = 0;
      const mine = dist(b.x, b.z, cr[0], cr[2]);
      for (const q of mates) if (q !== p && !q.carry.length && q.dazed <= 0 && dist(q.body.x, q.body.z, cr[0], cr[2]) < mine) nearer++;
      const called = at > 1 && nearer < Math.min(mates.length - 1, Math.ceil(at / 2));
      if (defender || holding || called) ai.job = 'defend';
      else if (role !== 'eyes') {
        const taken = new Set();
        for (const q of game.players.values()) if (q !== p && q.ai && q.ai.eggId) taken.add(q.ai.eggId);
        let best = null, bs = 1e9;
        const h = game.nest.hoard;
        for (const e of game.eggs.values()) {
          if (!e.clutch || taken.has(e.id)) continue;
          let x, z, pen = 0;
          if (e.state === EGG.LOOSE && e.rest) { x = e.x; z = e.z; } else if (e.state === EGG.NEST) { x = e.x; z = e.z; pen = 4; } else if (e.state === EGG.HOARD) { x = h.x; z = h.z; pen = 18; } else continue;
          const sc = dist(b.x, b.z, x, z) + pen;
          if (sc < bs) { bs = sc; best = e; }
        }
        if (best) { ai.job = 'fetch'; ai.eggId = best.id; }
      }
    }
  }
  if (bossHazard(game, p, ai, inp)) return;
  // an egg under the sitter stays there until she is off it: she is the one to hit
  let sitter = null;
  if (ai.job === 'fetch') {
    const e = game.eggs.get(ai.eggId);
    if (e && e.state === EGG.HOARD && hoardSatOn(game)) { sitter = game.birds.find((x) => x.kind === 'sitter' && x.state !== BS.DOWN) || null; if (sitter) ai.job = 'fight'; }
  }
  if (ai.job === 'fetch') {
    const e = game.eggs.get(ai.eggId);
    if (e && (e.state === EGG.NEST || e.state === EGG.HOARD || (e.state === EGG.LOOSE && e.rest))) {
      const h = game.nest.hoard, hoard = e.state === EGG.HOARD;
      const x = hoard ? h.x : e.x, z = hoard ? h.z : e.z;
      const d = dist(b.x, b.z, x, z);
      if (d < (hoard ? 2.6 : 1.7)) { if (!use(p, inp, 'pickup')) moveTo(p, ai, inp, x, z, 0, 0.5); } else moveTo(p, ai, inp, x, z, 1, 1.2);
      // swat whatever is in the way without stopping
      const near = nearestBird(game, b.x, b.z, RANGE[role] * 0.9);
      if (near) { face(p, inp, near.x, near.z); inp.b |= BTN.ATTACK; }
      return;
    }
    ai.jobT = 0;
  }
  // --- pick a bird ---
  const c = Eggs.cratePos(game, _c);
  let target = null;
  const guarding = ai.job === 'defend';
  if (guarding) {
    // never more than a few steps from the crate, and the thief with its beak in it comes first
    target = nearestBird(game, c[0], c[2], 9, (x) => x.wind > 0 && x.windKind === 'steal') || nearestBird(game, c[0], c[2], 9, (x) => x.def.role === 'runner') || nearestBird(game, c[0], c[2], 9);
    if (!target) { if (dist(b.x, b.z, c[0], c[2]) > 3) moveTo(p, ai, inp, c[0], c[2], 1, 2.4); return; }
  } else {
    const big = wakingBoss(game);
    // whoever has an egg that is not theirs comes first - and that goes for a turncoat too
    target = thief(game, b) || nearestBird(game, b.x, b.z, 60, (x) => x.carry) || sitter || (big && role === 'eyes' ? big : null) || nearestBird(game, b.x, b.z, 70) || big;
  }
  if (!target) { if (arena && dist(b.x, b.z, arena.x, arena.z) > 12) moveTo(p, ai, inp, arena.x, arena.z, 0, 10); return; }
  const tx = target.x, tz = target.z, d = dist(b.x, b.z, tx, tz) - target.def.radius;
  const los = !game.world.sightBlocked(b.x, b.z, tx, tz);
  const want = RANGE[role];
  // aim: a loyal bot wobbles a little; the Cuckoo's aim wanders off rather more often
  let aim = Math.atan2(tx - b.x, tz - b.z) + (1 - ai.skill) * Math.sin(ai.t * 3.1) * 0.25;
  if (cuckoo && Math.sin(ai.t * 0.9) > 0.2) aim += 0.5;
  inp.yaw = aim; inp.ax = tx; inp.az = tz;
  // footwork
  const threat = nearestBird(game, b.x, b.z, 4.2, (x) => x.def.role !== 'ranged');
  // a wind-up aimed at us: one chance per peck to read it and step off the line
  let sidestep = false;
  if (threat && threat.wind > 0 && threat.target === p.id) {
    if (ai.windOf !== threat.id || threat.wind > ai.windLeft + 0.05) sidestep = game.rng.next() < ai.skill * 0.45;
    ai.windOf = threat.id; ai.windLeft = threat.wind;
  } else ai.windOf = 0;
  const hurt = !guarding && p.hp < p.maxHp * 0.3;
  if (ai.dodge > 0) { ai.dodge -= dt; inp.mx = ai.dodgeX; inp.mz = ai.dodgeZ; } else if (sidestep) {
    const a = Math.atan2(b.x - threat.x, b.z - threat.z) + ai.side * 1.3;
    ai.dodge = 0.35; ai.dodgeX = Math.sin(a); ai.dodgeZ = Math.cos(a); ai.side = -ai.side;
  } else if (hurt && !closeMender(game, p, inp, ai, c)) { /* falling back, swinging as it goes */ } else if (guarding && dist(b.x, b.z, c[0], c[2]) > 4) moveTo(p, ai, inp, c[0], c[2], 0, 3);
  else if (d > want || !los) { if (!guarding || dist(tx, tz, c[0], c[2]) < 4 + want) moveTo(p, ai, inp, tx, tz, d > want + 8 ? 1 : 0, 0.5); } else if (role === 'eyes' && threat) { const a = Math.atan2(b.x - threat.x, b.z - threat.z); inp.mx = Math.sin(a); inp.mz = Math.cos(a); } else if (d < want * 0.45 && role !== 'tail') { const a = Math.atan2(b.x - tx, b.z - tz); inp.mx = Math.sin(a) * 0.7; inp.mz = Math.cos(a) * 0.7; } else if (!guarding) { const a = aim + (Math.PI / 2) * ai.side; inp.mx = Math.sin(a) * 0.35; inp.mz = Math.cos(a) * 0.35; if (game.rng.next() < 0.004) ai.side = -ai.side; }
  if (los && d < def.attack.range * 0.95) inp.b |= BTN.ATTACK;

  // --- the kit ---
  let close = 0, closeBoss = false;
  for (const x of game.birds) if (x.state !== BS.DOWN && dist(b.x, b.z, x.x, x.z) < 9 + x.def.radius) { close++; if (x.kind === 'boss') closeBoss = true; }
  if (role === 'tail') {
    let tight = 0;
    for (const x of game.birds) if (x.state !== BS.DOWN && dist(b.x, b.z, x.x, x.z) < 4.5 + x.def.radius) tight++;
    if ((tight >= 2 || p.hp < p.maxHp * 0.35) && !(inp.b & BTN.ATTACK && tight < 3)) inp.b |= BTN.ABILITY; // brace when swarmed
  } else if (p.cd.ability <= 0) {
    if (role === 'tongue') {
      // yank a thief off its egg, the sitter off her hoard, or a spitter out of its corner
      const r = nearestBird(game, b.x, b.z, def.ability.range - 1, (x) => x.carry || (x.kind === 'sitter' && eggs && hoardSatOn(game)) || x.def.role === 'ranged' || x.kind === 'boss');
      if (r && !game.world.sightBlocked(b.x, b.z, r.x, r.z)) { face(p, inp, r.x, r.z); tap(p, inp, BTN.ABILITY); }
    } else if (role === 'eyes') { if (target.hp > 60 && !(target.marked > 0)) tap(p, inp, BTN.ABILITY); } else if (role === 'scales') {
      let hurt = 0;
      for (const q of game.players.values()) if (friendly(q) && q.dazed <= 0 && q.hp < q.maxHp * 0.6 && dist(b.x, b.z, q.body.x, q.body.z) < def.ability.radius) hurt++;
      if (hurt) tap(p, inp, BTN.ABILITY);
    }
  }
  if (p.superCharge >= 1 && !cuckoo) {
    let go = false;
    if (role === 'tail') go = close >= 3 || closeBoss;
    else if (role === 'eyes') { let n = 0; for (const x of game.birds) if (x.state !== BS.DOWN && dist(b.x, b.z, x.x, x.z) < 34) n++; go = n >= 3 || !!wakingBoss(game); } else if (role === 'scales') { let n = 0; for (const q of game.players.values()) if (friendly(q) && q.dazed <= 0 && q.hp < q.maxHp * 0.5 && dist(b.x, b.z, q.body.x, q.body.z) < def.superRadius) n++; go = n >= 2; } else if (role === 'tongue') { let n = 0; for (const e of game.eggs.values()) if (e.state === EGG.LOOSE && e.rest && dist(b.x, b.z, e.x, e.z) < def.superRadius) n++; go = n >= 2; }
    if (go) tap(p, inp, BTN.SUPER);
  }
}
/**
 * Badly hurt: fall back to the painter if there is one about, else to the crate and whoever
 * minds it. Returns true once close enough to stand and fight again.
 */
function closeMender(game, p, inp, ai, c) {
  const b = p.body;
  let x = c[0], z = c[2], near = 5;
  for (const q of game.players.values()) {
    if (q === p || q.role !== 'scales' || !friendly(q) || q.dazed > 0 || q.mount) continue;
    if (dist(b.x, b.z, q.body.x, q.body.z) < 45) { x = q.body.x; z = q.body.z; near = 5; break; }
  }
  if (dist(b.x, b.z, x, z) < near) return true;
  moveTo(p, ai, inp, x, z, 1, near * 0.6);
  return false;
}
/** The Cuckoo sells the hits it never takes: a wince when a peck "lands", and now and then a swoon. */
function theatre(game, p, ai) {
  const struck = (p.feintT !== undefined && game.time - p.feintT < 0.12) || (p.glared !== undefined && game.time - p.glared < 0.3);
  if (!struck || p.cd.flinch > 0) return;
  if (!game.rng.chance(0.85)) { p.feintT = undefined; return; }
  if (act(game, p, 'flinch')) {
    ai.flinches++;
    if (ai.flinches >= ai.faintAt) { ai.flinches = 0; ai.faintAt = 4 + game.rng.int(5); act(game, p, 'faint'); }
  }
}
/** Read Don Gallo's telegraph (it is drawn on the ground for everyone) and get out of the way. */
function bossHazard(game, p, ai, inp) {
  const bs = game.state.boss;
  if (!bs) return false;
  const big = game.birds.find((x) => x.kind === 'boss');
  if (!big) return false;
  const [name, prog, tx, tz, ang] = bs;
  const b = p.body;
  if (name === 'slam') {
    const d = dist(b.x, b.z, tx, tz);
    if (d < 9.5) { const a = d > 0.3 ? Math.atan2(b.x - tx, b.z - tz) : ai.side; inp.mx = Math.sin(a); inp.mz = Math.cos(a); inp.b |= BTN.SPRINT; return true; }
  } else if (name === 'charge' && prog < 0.8) {
    // how far off the line he is about to run
    const dx = b.x - big.x, dz = b.z - big.z, sx = Math.sin(ang), sz = Math.cos(ang);
    const along = dx * sx + dz * sz, side = dx * sz - dz * sx;
    if (along > -2 && along < 33 && Math.abs(side) < 4.2) { const k = side >= 0 ? 1 : -1; inp.mx = sz * k; inp.mz = -sx * k; inp.b |= BTN.SPRINT; return true; }
  } else if (name === 'storm') {
    const d = dist(b.x, b.z, big.x, big.z);
    if (d < 12) { const a = Math.atan2(b.x - big.x, b.z - big.z); inp.mx = Math.sin(a); inp.mz = Math.cos(a); return true; }
  } else if (name === 'glare') {
    // the searchlight: be a patch of floor, exactly as in a raid, and keep hitting him from there
    if (p.carry.length) return false;
    const camo = Players.camoFor(game, p);
    if (camo < 0.72) { if (!p.paintDone) inp.b |= BTN.PAINT; return true; }
    face(p, inp, big.x, big.z);
    if (dist(b.x, b.z, big.x, big.z) - big.def.radius < ROLE_DEFS[p.role].attack.range * 0.95) inp.b |= BTN.ATTACK;
    return true;
  }
  return false;
}

/**
 * A turncoat making off with an egg, as something to aim at: the handful of fields the fight
 * code reads off a bird. (The posse's blows land on a turncoat exactly as they do on a bird.)
 */
const _thief = { x: 0, z: 0, def: BIRD_DEFS.turncoat, hp: 0, marked: 1, carry: 1, wind: 0, id: -1, kind: 'turncoat', state: BS.CHASE };
function thief(game, b) {
  let best = null, bd = 80;
  for (const q of game.players.values()) {
    if (q.team !== TEAM.BIRD || q.dazed > 0 || !q.carry.length) continue;
    const d = dist(b.x, b.z, q.body.x, q.body.z);
    if (d < bd) { bd = d; best = q; }
  }
  if (!best) return null;
  _thief.x = best.body.x; _thief.z = best.body.z; _thief.hp = best.hp;
  return _thief;
}
function turncoatFight(game, p, ai, inp) {
  // carrying: to the hoard (or the perch). Otherwise: an egg if one lies handy, else whoever is nearest.
  const b = p.body, h = game.nest.hoard;
  if (p.carry.length) {
    if (use(p, inp, 'stash')) return;
    // nowhere to put it (the perch trick only works once): keep it away from the plane
    if (dist(b.x, b.z, h.x, h.z) < 2.4 && game.phase === PHASE.GETAWAY) {
      const pl = game.plane.s.p, dx = b.x - pl[0], dz = b.z - pl[2], d = Math.hypot(dx, dz) || 1;
      moveTo(p, ai, inp, b.x + (dx / d) * 12, b.z + (dz / d) * 12, 1, 1);
    } else moveTo(p, ai, inp, h.x, h.z, 0, 1.8);
    return;
  }
  let best = null, bs = 1e9;
  for (const q of game.players.values()) {
    if (!friendly(q) || q.dazed > 0 || q.hidden > 0 || q.mount) continue;
    const d = dist(b.x, b.z, q.body.x, q.body.z) * (q.carry.length ? 0.4 : 1);
    if (d < bs) { bs = d; best = q; }
  }
  for (const e of game.eggs.values()) {
    if (e.state !== EGG.LOOSE || !e.rest || e.locked || !(e.clutch || e.kind === 1)) continue;
    const d = dist(b.x, b.z, e.x, e.z);
    if (d < 14 && d * 0.5 < bs) { if (d < 1.7) { if (!use(p, inp, 'pickup', 'golden')) moveTo(p, ai, inp, e.x, e.z, 0, 0.4); } else moveTo(p, ai, inp, e.x, e.z, 1, 1); return; }
  }
  if (!best) return;
  const d = dist(b.x, b.z, best.body.x, best.body.z);
  face(p, inp, best.body.x, best.body.z);
  if (d > 1.9) moveTo(p, ai, inp, best.body.x, best.body.z, 1, 1.6); else inp.b |= BTN.ATTACK;
  if (p.cd.ability <= 0 && game.birds.some((x) => x.state === BS.DOWN && x.kind !== 'boss' && dist(b.x, b.z, x.x, x.z) < 10)) tap(p, inp, BTN.ABILITY);
}

// --- the campfire ------------------------------------------------------------------
/** Weigh tonight's public record. Suspicion carries over from night to night. */
function judge(game, p, ai) {
  const st = game.state, rep = st.report, fakes = st.tally.fake;
  const fought = rep.outcome === 'won' || rep.outcome === 'lost';
  for (const row of rep.rows) {
    const [id, , , spotted, dazed, , cracks, peeks, hits] = row;
    if (id === p.id) continue;
    let s = ai.sus.get(id) || 0;
    s += peeks * (fakes > 0 ? 1.1 : 0.15) + cracks * 0.45 + spotted * 0.15;
    if (rep.alarm && rep.alarm.how === 'seen' && rep.alarm.by === id) s += 0.4;
    if (rep.alarm && rep.alarm.how === 'whistle') s += 0.25;
    if (fought && hits === 0) s += 0.7; // a whole brawl without a scratch
    if (fought && dazed > 0) s -= 0.3;
    s += (game.rng.next() - 0.5) * 1.0;
    ai.sus.set(id, s);
  }
  ai.judged = game.day;
  ai.accuseAt = humans(game).length ? game.rng.range(8, 30) : game.rng.range(1.5, 5);
  ai.delay = game.rng.range(2, 8);
}
function topSuspect(game, p, ai) {
  let best = null, bs = -1e9, second = -1e9;
  for (const q of game.posse()) {
    if (q === p) continue;
    const s = ai.sus.get(q.id) || 0;
    if (s > bs) { second = bs; bs = s; best = q; } else if (s > second) second = s;
  }
  return { best, score: bs, lead: bs - second };
}
function campfire(game, p, ai) {
  const st = game.state;
  if (p.team !== TEAM.POSSE) return;
  if (ai.judged !== game.day && st.report) judge(game, p, ai);
  const cuckoo = p.cuckoo;
  if (game.sub === 'talk') {
    if (st.votesLeft <= 0 || p.accused || game.posse().length <= 3 || game.subT < ai.accuseAt) return;
    ai.accuseAt = 1e9; // one go at it per night
    const evidence = st.tally.fake > 0 || (st.report.alarm && st.report.alarm.how === 'whistle');
    if (!evidence) return;
    const { best, score, lead } = topSuspect(game, p, ai);
    if (!best) return;
    // the Cuckoo is happy to point at whoever the room already half-suspects
    if (cuckoo ? game.rng.chance(0.4) : (score >= 2.2 && lead >= 0.5 && game.rng.chance(0.6))) { act(game, p, 'emote', { k: 'accuse' }); act(game, p, 'accuse', { target: best.id }); }
  } else if (game.sub === 'vote') {
    const v = st.vote;
    if (v.votes[p.id] !== undefined || game.subT < Math.min(ai.delay, 6)) return;
    let yes;
    if (v.target === p.id) yes = false;
    else if (cuckoo) yes = true;
    else { const s = ai.sus.get(v.target) || 0; const { best } = topSuspect(game, p, ai); yes = s >= 2.0 || (!!best && best.id === v.target && s >= 1.2); }
    act(game, p, 'vote', { yes });
  } else if (game.sub === 'poll') {
    if (st.pollVotes[p.id] || game.subT < ai.delay) return;
    const side = cuckoo && p.card ? p.card.want : (game.rng.chance(0.5) ? 'a' : 'b');
    act(game, p, 'poll', { side });
  }
}

// --- the Roost ----------------------------------------------------------------------
function boss(game, p, ai, inp, dt) {
  const f = game.priv.boss;
  if (game.sub === 'fight') { fight(game, p, ai, inp, dt, f.arena, false); return; }
  if (game.sub !== 'sneak' || p.team === TEAM.BIRD) return;
  // creep up on the old bird; whoever gets there first springs the ambush
  const big = game.birds.find((x) => x.kind === 'boss');
  if (!big) return;
  const key = 'roost' + game.day;
  if (ai.raidKey !== key) { ai.raidKey = key; ai.whistleAt = p.cuckoo && game.rng.chance(0.4) ? game.rng.range(15, 50) : 1e9; ai.waited = 0; ai.path = null; ai.goT = 0; ai.peekT = 0; planLid(game, p, ai); }
  if (p.cuckoo && p.team === TEAM.POSSE && !p.whistleUsed && game.subT > ai.whistleAt) act(game, p, 'whistle');
  // the crate is as unguarded here as at any nest
  if (p.canSwap && !p.carry.length) { if (!p.hold.done) inp.b |= BTN.SWAP; return; }
  if (lidErrand(game, p, ai, inp, dt)) return;
  if (ai.peekT > 0 && !p.carry.length) { ai.peekT -= dt; if (!p.hold.done && use(p, inp, 'inspect')) return; ai.peekT = 0; }
  kit(game, p, ai, inp);
  const hs = humans(game), d = dist(p.body.x, p.body.z, big.x, big.z);
  // let people lead; bots hang a few steps back unless they are on their own
  if (hs.length) {
    const lead = Math.min(...hs.map((q) => dist(q.body.x, q.body.z, big.x, big.z)));
    if (d < lead + 5 && d < 32) { stealthMove(game, p, ai, inp, p.body.x, p.body.z, 1); return; }
  }
  stealthMove(game, p, ai, inp, big.x, big.z, 4);
}

// --- the getaway ---------------------------------------------------------------------
/** West off the end of Skyhook Strip, then south-west down the valley and out through Sundown Pass. */
export const FLIGHT_PLAN = [[-70, -310], [-330, -120], [-520, -14], [-680, -10]];
function getaway(game, p, ai, inp, dt) {
  const pl = game.plane, s = pl.s, b = p.body;
  const gold = goldenEgg(game);
  if (!gold || gold.state === EGG.SMASHED || gold.state === EGG.DELIVERED) return;
  if (p.team === TEAM.BIRD) { turncoatFight(game, p, ai, inp); return; }
  const cuckoo = p.cuckoo && p.team === TEAM.POSSE;
  if (cuckoo) theatre(game, p, ai);
  const st = game.state.egg, aboard = !!(st && st[5]);

  // at the stick
  if (p.mount && p.mount.id === pl.id) {
    if (p.mount.seat !== 0) return;
    if (!aboard) {
      // the egg is not on board: hold the brakes, and do not sit there for ever
      inp.b |= BTN.JUMP;
      ai.seatT += dt;
      if (!s.air && ai.seatT > 20) { ai.seatT = 0; Vehicles.dismount(game, p, true); }
      return;
    }
    ai.seatT = 0;
    flyOut(game, p, ai, inp, cuckoo);
    return;
  }
  // holding the Golden Egg: get it to the plane
  if (p.carry.length && game.eggs.get(p.carry[0]).kind === 1) {
    if (cuckoo && ai.tosses < 1 && gold.guard <= 0 && dist(b.x, b.z, s.p[0], s.p[2]) < 60 && !game.list().some((q) => q !== p && friendly(q) && q.dazed <= 0 && dist(q.body.x, q.body.z, b.x, b.z) < 5)) {
      // butterfingers - once, and with nobody near enough to catch it
      if (act(game, p, 'toss')) { ai.tosses++; return; }
    }
    if (use(p, inp, 'load')) return;
    moveTo(p, ai, inp, s.p[0], s.p[2], 0, 3.4);
    return;
  }
  // loose, or put back on its perch by a turncoat: the nearest free pair of hands fetches it
  if ((gold.state === EGG.LOOSE && gold.rest && !gold.locked) || gold.state === EGG.NEST) {
    let nearest = null, nd = 1e9;
    for (const q of game.players.values()) { if (!friendly(q) || q.dazed > 0 || q.mount || q.carry.length) continue; const d = dist(q.body.x, q.body.z, gold.x, gold.z); if (d < nd) { nd = d; nearest = q; } }
    if (nearest === p || (isBot(nearest) && nd > 30)) {
      const d = dist(b.x, b.z, gold.x, gold.z);
      if (d < 1.8) { if (!use(p, inp, 'golden')) moveTo(p, ai, inp, gold.x, gold.z, 0, 0.5); } else moveTo(p, ai, inp, gold.x, gold.z, 1, 1.2);
      return;
    }
  }
  // the egg is aboard and nobody is flying: bots take the stick in turn, after giving people first call
  if (aboard && !pl.seats[0] && !pl.wrecked && !s.air) {
    ai.readyT += dt;
    const bots = game.list().filter((q) => isBot(q) && friendly(q));
    const near = humans(game).some((q) => dist(q.body.x, q.body.z, s.p[0], s.p[2]) < 60);
    // a Cuckoo is in no hurry to volunteer
    if (ai.readyT > bots.indexOf(p) * 3 + (near ? 14 : 0) + (cuckoo ? 20 : 0) && (p.noMount || 0) <= game.time) {
      const d = dist(b.x, b.z, s.p[0], s.p[2]);
      if (d > 4.2) moveTo(p, ai, inp, s.p[0], s.p[2], 1, 3.6); else Vehicles.mount(game, p, pl, 0);
      return;
    }
  } else ai.readyT = 0;
  // everyone else: keep the birds off whoever has it
  fight(game, p, ai, inp, dt, null, false);
  if (inp.mx === 0 && inp.mz === 0 && !(inp.b & BTN.ATTACK)) {
    const pos = Eggs.eggPos(game, gold, _c);
    if (dist(b.x, b.z, pos[0], pos[2]) > 10) moveTo(p, ai, inp, pos[0], pos[2], 1, 8);
  }
}
/** Take off down the strip and thread Sundown Pass. (A Cuckoo at the stick has other ideas.) */
function flyOut(game, p, ai, inp, cuckoo) {
  const s = game.plane.s, w = game.world;
  ai.flyT += DT;
  inp.b |= BTN.SPRINT; // throttle up
  if (!s.air) {
    ai.fp = 0;
    // hold the runway heading, then rotate
    const strip = w.airstrips.find((a) => a.id === 'roost');
    const onStrip = Math.abs(s.p[2] - strip.az) < 14 && s.p[0] > strip.bx - 10 && s.p[0] < strip.ax + 10;
    const want = onStrip ? strip.heading : Math.atan2(FLIGHT_PLAN[0][0] - s.p[0], FLIGHT_PLAN[0][1] - s.p[2]);
    inp.mx = -clamp(angleDiff(s.yaw, want) * 2, -1, 1);
    if (s.speed > PLANE.V_ROTATE + 2) inp.mz = -1;
    return;
  }
  if (cuckoo && ai.flyT > 6) { inp.mz = 1; return; } // straight into the ground
  let t = FLIGHT_PLAN[ai.fp];
  if (dist(s.p[0], s.p[2], t[0], t[1]) < 70 && ai.fp < FLIGHT_PLAN.length - 1) { ai.fp++; t = FLIGHT_PLAN[ai.fp]; }
  inp.mx = -clamp(angleDiff(s.yaw, Math.atan2(t[0] - s.p[0], t[1] - s.p[2])) * 1.4, -1, 1);
  // hold a comfortable height above whatever is underneath and ahead
  const sx = Math.sin(s.yaw), sz = Math.cos(s.yaw);
  const ahead = Math.max(w.heightAt(s.p[0], s.p[2]), w.heightAt(s.p[0] + sx * 80, s.p[2] + sz * 80), w.heightAt(s.p[0] + sx * 160, s.p[2] + sz * 160));
  const wantAlt = Math.max(115, ahead + 55);
  const wantPitch = clamp((wantAlt - s.p[1]) * 0.012, -0.2, 0.32);
  inp.mz = -clamp((wantPitch - s.pitch) * 4, -1, 1);
}
