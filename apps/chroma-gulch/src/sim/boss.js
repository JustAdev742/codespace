// Don Gallo, the old rooster of the Roost. Not a bigger bird: a fight with rules of its own.
//  - every attack is telegraphed (the client draws what `state.boss` describes), so a hit is
//    a mistake, not bad luck;
//  - his CHARGE can be baited into the stone pillars, which staggers him and opens him up;
//  - his GLARE sweeps the floor like a searchlight and burns whoever it can see - so the
//    answer is the same paint that got the posse this far, or a pillar to stand behind;
//  - three phases, each adding a move and bringing more of the gang.
// Like every bird, he never touches the Cuckoo.
import { BS } from '../shared/birds.js';
import { TEAM } from '../shared/constants.js';
import { clamp, angleDiff, approachAngle, wrapAngle, TAU } from '../shared/math.js';
import * as Birds from './birds.js';
import * as Players from './players.js';

export const BOSS = {
  HP_PER_RIDER: 2100,
  HIDE: 0.55, // share of a blow that gets through his plumage; a stagger opens him right up
  PECK: { wind: 0.55, range: 4.8, arc: 1.3, dmg: 30, cd: 1.0 },
  CHARGE: { wind: 1.1, speed: 21, len: 30, dmg: 34, hitR: 2.5, cd: 7 },
  SLAM: { wind: 1.25, r: 7, dmg: 30, cd: 9 },
  STORM: { wind: 0.9, rings: 3, per: 12, gap: 0.55, speed: 13, dmg: 14, cd: 11 },
  GLARE: { wind: 1.7, time: 6, half: 0.42, range: 40, dps: 30, turn: 1.1, cd: 24 },
  CROW: { wind: 1.3, cd: 19 },
  STAGGER: 4.2,
  ROAR: 1.8,
  MINION_CAP: 6,
};
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
const _pos = { x: 0, z: 0, hit: null };

export function spawnBoss(game, nest, riders) {
  const post = nest.posts.find((p) => p.kind === 'boss') || nest.hoard;
  const b = Birds.addBird(game, 'boss', post.x, post.z, { gang: nest.gang, yaw: nest.entry, mode: 'boss' });
  b.nest = nest;
  b.maxHp = b.hp = BOSS.HP_PER_RIDER * Math.max(3, riders);
  b.armor = BOSS.HIDE;
  b.state = BS.SLEEP;
  b.boss = { act: 'sleep', t: 0, dur: 0, phase: 1, cd: 1.6, cds: { charge: 3, crow: 8, storm: 5, glare: 10, slam: 4 }, tx: b.x, tz: b.z, ang: b.yaw, hit: new Set(), ring: 0, enraged: false, dwell: 0, burn: 0, target: 0 };
  return b;
}
export const findBoss = (game) => game.birds.find((b) => b.kind === 'boss') || null;

function begin(game, b, act, dur) {
  const s = b.boss;
  s.act = act; s.t = 0; s.dur = dur; s.hit.clear(); s.ring = 0;
  game.emit('bossAct', { k: act, d: r2(dur), x: r1(s.tx), z: r1(s.tz), a: r2(s.ang) });
}
/** Debug only: make `act` his next move (the usual conditions still apply - phase, distance, sight). */
export function forceAct(b, act) {
  const s = b.boss;
  if (!s || s.act === 'sleep' || s.act === 'down') return false;
  for (const k in s.cds) s.cds[k] = k === act ? 0 : Math.max(s.cds[k], 9);
  idle(b, 0);
  return true;
}
function idle(b, cd) { const s = b.boss; s.act = 'idle'; s.t = 0; s.dur = 0; s.cd = cd * (s.enraged ? 0.6 : 1) * (s.phase === 3 ? 0.75 : 1); b.invuln = 0; }

/** Wake him. `ambush`: the posse got in close unseen - he starts on the back foot. */
export function wake(game, b, ambush) {
  const s = b.boss;
  if (s.act !== 'sleep') return;
  if (ambush) {
    b.hp -= b.maxHp * 0.1;
    stagger(game, b, BOSS.STAGGER + 1.5);
  } else {
    s.tx = b.x; s.tz = b.z;
    begin(game, b, 'roar', BOSS.ROAR);
    b.invuln = BOSS.ROAR;
    b.state = BS.SPECIAL;
  }
}
export function stagger(game, b, secs) {
  const s = b.boss;
  s.tx = b.x; s.tz = b.z;
  begin(game, b, 'stagger', secs);
  b.armor = 2; b.invuln = 0; b.vx = b.vz = 0;
  b.state = BS.STUNNED;
}
export function enrage(game, b) {
  if (b.boss.enraged) return;
  b.boss.enraged = true;
  game.emit('bossEnrage', {});
}

function hurt(game, b, p, dmg) {
  if (p.cuckoo && p.team === TEAM.POSSE) { Birds.feint(game, b.id, p); return 0; }
  return Players.damagePlayer(game, p, dmg * (b.boss.enraged ? 1.25 : 1), { bird: true, by: b.id });
}
function shove(p, fromX, fromZ, speed) {
  const dx = p.body.x - fromX, dz = p.body.z - fromZ, d = Math.hypot(dx, dz) || 1;
  p.body.vx += (dx / d) * speed; p.body.vz += (dz / d) * speed;
}
function pickTarget(game, b) {
  let best = null, bs = 1e9;
  for (const p of game.players.values()) {
    if (!Birds.validTarget(p)) continue;
    let d = Math.hypot(p.body.x - b.x, p.body.z - b.z);
    if (p.brace) d *= 0.3;
    if (p.carry.length) d *= 0.6;
    if (p.cuckoo && p.team === TEAM.POSSE) d = d * 2.6 + 6;
    if (p.id === b.boss.target) d *= 0.85;
    if (d < bs) { bs = d; best = p; }
  }
  b.boss.target = best ? best.id : 0;
  return best;
}
function minions(game) { let n = 0; for (const x of game.birds) if (x.kind !== 'boss') n++; return n; }

function summon(game, b, arena) {
  const s = b.boss, rng = game.rng, special = game.rules.specialGuard;
  let kinds;
  if (special === 'megaGull' && !s.gull) { s.gull = true; kinds = ['megaGull']; } else if (special === 'miniEmus') kinds = new Array(6).fill('miniEmu');
  else kinds = s.phase === 1 ? ['pecker', 'pecker'] : ['pecker', 'spitter', 'pecker'];
  const cap = special === 'miniEmus' ? 14 : BOSS.MINION_CAP;
  let n = 0;
  for (const kind of kinds) {
    if (minions(game) >= cap) break;
    const a = rng.range(0, TAU), r = arena.r - 4;
    const pos = game.world.resolveCircle({ x: arena.x + Math.sin(a) * r, z: arena.z + Math.cos(a) * r }, 1);
    const m = Birds.addBird(game, kind, pos.x, pos.z, { gang: b.gang, yaw: a + Math.PI, mode: 'fight' });
    m.nest = b.nest; m.state = BS.CHASE; m.cd = rng.range(0.8, 1.8);
    n++;
  }
  game.emit('bossSummon', { n });
}

/** One tick of the fight. `arena` = { x, z, r }. Writes the telegraph into game.state.boss. */
export function updateBoss(game, b, dt, arena) {
  const s = b.boss, B = BOSS;
  if (b.marked > 0) b.marked -= dt;
  if (b.slow > 0) b.slow -= dt;
  if (b.invuln > 0) b.invuln -= dt;
  b.t += dt;
  s.t += dt;
  for (const k in s.cds) s.cds[k] -= dt;
  const frac = b.hp / b.maxHp;
  const phase = frac > 0.66 ? 1 : frac > 0.33 ? 2 : 3;
  if (s.act !== 'sleep' && s.act !== 'down' && phase !== s.phase) {
    // a new phase: he shakes everything off, bellows, and the gang answers
    s.phase = phase;
    b.armor = B.HIDE;
    s.tx = b.x; s.tz = b.z;
    begin(game, b, 'roar', B.ROAR);
    b.invuln = B.ROAR;
    game.emit('bossPhase', { n: phase });
  }
  const slowK = b.slow > 0 ? 0.6 : 1;
  switch (s.act) {
    case 'sleep': case 'down': b.vx = b.vz = 0; break;
    case 'roar':
      b.vx = b.vz = 0;
      if (s.t >= s.dur) {
        for (const p of game.players.values()) if (Birds.validTarget(p) && Math.hypot(p.body.x - b.x, p.body.z - b.z) < 9) shove(p, b.x, b.z, 9);
        summon(game, b, arena);
        s.cds.crow = B.CROW.cd;
        idle(b, 0.8);
      }
      break;
    case 'stagger':
      b.vx = b.vz = 0;
      if (s.t >= s.dur) { b.armor = B.HIDE; idle(b, 0.6); }
      break;
    case 'idle': {
      const p = pickTarget(game, b);
      s.cd -= dt;
      if (!p) { Birds.moveToward(game, b, arena.x, arena.z, b.def.walk, dt, 3); b.head = b.yaw; break; }
      const dx = p.body.x - b.x, dz = p.body.z - b.z, d = Math.hypot(dx, dz), yaw = Math.atan2(dx, dz);
      if (d > 5.5) Birds.moveToward(game, b, p.body.x, p.body.z, b.def.walk * 1.5 * slowK, dt, 4.5);
      else { b.vx = b.vz = 0; b.yaw = approachAngle(b.yaw, yaw, b.def.turn * 1.4 * dt); }
      b.head = b.yaw;
      if (s.cd > 0) break;
      // choose the next move
      const los = !game.world.sightBlocked(b.x, b.z, p.body.x, p.body.z);
      if (s.phase >= 2 && s.cds.glare <= 0) { s.cds.glare = B.GLARE.cd; s.ang = yaw - 1.2; s.tx = b.x; s.tz = b.z; s.dwell = 0; begin(game, b, 'glare', B.GLARE.wind + B.GLARE.time); break; }
      if (s.cds.crow <= 0 && minions(game) < (game.rules.specialGuard === 'miniEmus' ? 10 : 4)) { s.cds.crow = B.CROW.cd; s.tx = b.x; s.tz = b.z; begin(game, b, 'crow', B.CROW.wind); break; }
      if (s.phase >= 2 && s.cds.storm <= 0) { s.cds.storm = B.STORM.cd; s.tx = b.x; s.tz = b.z; begin(game, b, 'storm', B.STORM.wind + B.STORM.rings * B.STORM.gap); break; }
      if (s.phase >= 3 && s.cds.slam <= 0 && d > 5) {
        s.cds.slam = B.SLAM.cd;
        const k = Math.min(1, (arena.r - 3) / (Math.hypot(p.body.x - arena.x, p.body.z - arena.z) || 1));
        s.tx = arena.x + (p.body.x - arena.x) * k; s.tz = arena.z + (p.body.z - arena.z) * k;
        s.fromX = b.x; s.fromZ = b.z;
        begin(game, b, 'slam', B.SLAM.wind);
        b.invuln = B.SLAM.wind;
        break;
      }
      if (d > 7 && d < 34 && los && s.cds.charge <= 0) { s.cds.charge = B.CHARGE.cd; s.ang = yaw; s.tx = b.x; s.tz = b.z; begin(game, b, 'charge', B.CHARGE.wind + B.CHARGE.len / B.CHARGE.speed); break; }
      if (d < B.PECK.range + 0.6) { s.ang = yaw; b.yaw = yaw; s.tx = b.x; s.tz = b.z; begin(game, b, 'peck', B.PECK.wind); break; }
      s.cd = 0.25;
      break;
    }
    case 'peck':
      b.vx = b.vz = 0;
      if (s.t >= s.dur) {
        for (const p of game.players.values()) {
          if (!Birds.validTarget(p)) continue;
          const dx = p.body.x - b.x, dz = p.body.z - b.z, d = Math.hypot(dx, dz);
          if (d > B.PECK.range + 0.5 || (d > 1.8 && Math.abs(angleDiff(s.ang, Math.atan2(dx, dz))) > B.PECK.arc / 2)) continue;
          hurt(game, b, p, B.PECK.dmg);
        }
        idle(b, B.PECK.cd);
      }
      break;
    case 'charge': {
      const C = B.CHARGE;
      if (s.t < C.wind) {
        // he paws the ground and tracks his mark for the first beat, then commits
        b.vx = b.vz = 0;
        const p = game.players.get(s.target);
        if (p && s.t < C.wind * 0.6) s.ang = approachAngle(s.ang, Math.atan2(p.body.x - b.x, p.body.z - b.z), 2.2 * dt);
        b.yaw = b.head = s.ang;
        break;
      }
      const step = C.speed * slowK * dt;
      _pos.x = b.x + Math.sin(s.ang) * step; _pos.z = b.z + Math.cos(s.ang) * step;
      game.world.resolveCircle(_pos, b.def.radius);
      const hitWall = _pos.hit;
      const out = Math.hypot(_pos.x - arena.x, _pos.z - arena.z) > arena.r - 2;
      b.vx = (_pos.x - b.x) / dt; b.vz = (_pos.z - b.z) / dt;
      b.x = _pos.x; b.z = _pos.z;
      for (const p of game.players.values()) {
        if (!Birds.validTarget(p) || s.hit.has(p.id)) continue;
        if (Math.hypot(p.body.x - b.x, p.body.z - b.z) > C.hitR) continue;
        s.hit.add(p.id);
        hurt(game, b, p, C.dmg);
        shove(p, b.x - Math.sin(s.ang) * 2, b.z - Math.cos(s.ang) * 2, 11);
      }
      if (hitWall && hitWall.sight) {
        // head-first into stone: this is the opening
        game.emit('bossCrash', { x: r1(b.x), z: r1(b.z) });
        stagger(game, b, B.STAGGER);
      } else if (out || hitWall || s.t >= s.dur) idle(b, 1.1);
      break;
    }
    case 'crow':
      b.vx = b.vz = 0;
      if (s.t >= s.dur) { summon(game, b, arena); idle(b, 1.0); }
      break;
    case 'storm': {
      const S = B.STORM;
      b.vx = b.vz = 0;
      b.yaw = wrapAngle(b.yaw + 5 * dt); b.head = b.yaw;
      const due = Math.floor((s.t - S.wind) / S.gap) + 1;
      while (s.t >= S.wind && s.ring < Math.min(due, S.rings)) {
        const off = s.ring * (TAU / S.per / 2);
        for (let i = 0; i < S.per; i++) {
          const a = off + (i / S.per) * TAU;
          Birds.spawnProjectile(game, { k: 'feather', x: b.x + Math.sin(a) * 1.8, z: b.z + Math.cos(a) * 1.8, vx: Math.sin(a) * S.speed, vz: Math.cos(a) * S.speed, r: 0.5, dmg: S.dmg * (s.enraged ? 1.25 : 1), ttl: 2.8, bird: true, owner: b.id });
        }
        s.ring++;
      }
      if (s.t >= s.dur) idle(b, 1.2);
      break;
    }
    case 'glare': {
      const G = B.GLARE;
      b.vx = b.vz = 0;
      b.yaw = b.head = s.ang;
      if (s.t < G.wind) break; // the warning: paint, or get behind something
      if (s.dwell > 0) s.dwell -= dt; else s.ang = wrapAngle(s.ang + G.turn * dt);
      s.burn += dt;
      const tick = s.burn >= 0.25;
      if (tick) s.burn = 0;
      for (const p of game.players.values()) {
        if (!Birds.validTarget(p)) continue;
        const dx = p.body.x - b.x, dz = p.body.z - b.z, d = Math.hypot(dx, dz);
        if (d > G.range || (d > 2 && Math.abs(angleDiff(s.ang, Math.atan2(dx, dz))) > G.half)) continue;
        if (game.world.sightBlocked(b.x, b.z, p.body.x, p.body.z)) continue;
        // the same test every sentry in the valley applies: is this a chameleon, or a patch of floor?
        const speed = Math.hypot(p.body.vx, p.body.vz);
        let vis = 1 - Players.camoFor(game, p);
        if (p.carry.length) vis = 1; else if (speed > 5.2) vis = Math.max(vis, 0.5);
        p.glared = game.time;
        if (vis < 0.35 || (p.cuckoo && p.team === TEAM.POSSE)) continue;
        s.dwell = 0.5;
        if (tick) hurt(game, b, p, G.dps * 0.25);
      }
      if (s.t >= s.dur) idle(b, 1.4);
      break;
    }
    case 'slam': {
      const S = B.SLAM;
      // up, over, and down on the mark
      const k = clamp(s.t / S.wind, 0, 1);
      b.x = s.fromX + (s.tx - s.fromX) * k; b.z = s.fromZ + (s.tz - s.fromZ) * k;
      b.alt = Math.sin(k * Math.PI) * 6;
      b.vx = b.vz = 0;
      if (s.t >= S.wind) {
        b.alt = 0; b.invuln = 0;
        for (const p of game.players.values()) {
          if (!Birds.validTarget(p)) continue;
          const d = Math.hypot(p.body.x - b.x, p.body.z - b.z);
          if (d > S.r) continue;
          hurt(game, b, p, S.dmg);
          shove(p, b.x, b.z, 12);
        }
        game.emit('bossSlam', { x: r1(b.x), z: r1(b.z), r: S.r });
        idle(b, 1.3);
      }
      break;
    }
    default: idle(b, 1); break;
  }
  // keep him in the ring
  const ax = b.x - arena.x, az = b.z - arena.z, ad = Math.hypot(ax, az);
  if (ad > arena.r - 1.5) { b.x = arena.x + (ax / ad) * (arena.r - 1.5); b.z = arena.z + (az / ad) * (arena.r - 1.5); }
  b.state = s.act === 'sleep' ? BS.SLEEP : s.act === 'stagger' ? BS.STUNNED : s.act === 'down' ? BS.DOWN : s.act === 'idle' ? BS.CHASE : BS.SPECIAL;
  b.alert = 0;
  Birds.settle(game, b);
  telegraph(game, b);
}
/**
 * What every client draws his next move from: [move, how far through it he is, where it is aimed
 * (x, z, bearing), phase, health, enraged, the move's length in seconds].
 */
export function telegraph(game, b) {
  const s = b.boss;
  const prog = s.dur > 0 ? clamp(s.t / s.dur, 0, 1) : 0;
  game.state.boss = [s.act, r2(prog), r1(s.tx), r1(s.tz), r2(s.ang), s.phase, r2(Math.max(0, b.hp / b.maxHp)), s.enraged ? 1 : 0, r2(s.dur)];
}
