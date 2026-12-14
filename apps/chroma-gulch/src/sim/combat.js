// What players do besides move: attacks, the four chameleons' abilities and supers, pebbles,
// tosses and the Cuckoo's flinch. Clients send intents (buttons and an aim point); every
// range, cooldown, line of sight and target is decided here.
import { ROLE_DEFS, SUPER_PER_HIT, SUPER_PER_DMG } from '../shared/roles.js';
import { BTN, TEAM, EGG } from '../shared/constants.js';
import { BS } from '../shared/birds.js';
import { angleDiff, clamp } from '../shared/math.js';
import * as Players from './players.js';
import * as Eggs from './eggs.js';
import * as Birds from './birds.js';

export const PEBBLE_RANGE = 18;
export const PEBBLE_CD = 8;
const r1 = (v) => Math.round(v * 10) / 10;
const _col = [0, 0, 0];
const _near = [];

/** Direction a player is aiming: toward their aim point if they sent a sane one, else where they face. */
export function aimYaw(p, fight) {
  if (fight) return p.aimYaw;
  const b = p.body, i = p.inp;
  const dx = i.ax - b.x, dz = i.az - b.z, d = Math.hypot(dx, dz);
  return d > 0.5 && d < 120 && (i.ax !== 0 || i.az !== 0) ? Math.atan2(dx, dz) : b.yaw;
}
const friendly = (p) => p.team === TEAM.POSSE || p.team === TEAM.RANGER;

/** Best target near a direction: small angle first, then distance. */
function pickAlong(items, x, z, yaw, range, half, pos) {
  let best = null, bs = 1e9;
  for (const it of items) {
    const q = pos(it);
    if (!q) continue;
    const dx = q[0] - x, dz = q[1] - z, d = Math.hypot(dx, dz);
    if (d > range || d < 0.2) continue;
    const off = Math.abs(angleDiff(yaw, Math.atan2(dx, dz)));
    if (off > half) continue;
    const s = off * 14 + d * 0.5;
    if (s < bs) { bs = s; best = it; }
  }
  return best;
}
const birdPos = (b) => (b.state === BS.DOWN ? null : [b.x, b.z]);

/**
 * @param mode 'raid' (stealth: role abilities and supers, no attacks) | 'fight' (everything)
 */
export function update(game, dt, mode) {
  const fight = mode === 'fight';
  const list = game.list();
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    p.brace = false;
    if (p.quick) tickQuickDraw(game, p, dt, fight);
    if (p.dazed > 0 || p.mount || p.seated || p.frozen) continue;
    const btn = p.inp.b;
    if (p.team === TEAM.BIRD) {
      if (fight && (btn & BTN.ATTACK) && p.cd.attack <= 0 && !p.carry.length) turncoatPeck(game, p);
      if (Players.pressed(p, BTN.ABILITY) && p.cd.ability <= 0) turncoatSquawk(game, p, fight);
      continue;
    }
    // the Tail digs in or swings, never both: a braced Tail is a wall, not a weapon
    if (p.role === 'tail' && fight && (btn & BTN.ABILITY)) p.brace = true;
    if (fight && (btn & BTN.ATTACK) && p.cd.attack <= 0 && !p.carry.length && p.painting <= 0 && !p.brace) attack(game, p);
    if (p.role !== 'tail' && Players.pressed(p, BTN.ABILITY) && p.cd.ability <= 0) ability(game, p, fight);
    if (Players.pressed(p, BTN.SUPER) && p.superCharge >= 1 && !p.quick) superMove(game, p, fight);
  }
}

// --- attacks --------------------------------------------------------------------
function credit(game, p, hits, dmg) {
  if (hits > 0) Players.addSuper(game, p, Math.min(0.3, hits * SUPER_PER_HIT + dmg * SUPER_PER_DMG));
}
function hitTurncoats(game, p, test, dmg) {
  let n = 0;
  for (const o of game.players.values()) {
    if (o.team !== TEAM.BIRD || o.dazed > 0) continue;
    if (!test(o.body.x, o.body.z, 0.45)) continue;
    if (Players.damagePlayer(game, o, dmg, { posse: true, by: p.id }) > 0) n++;
  }
  return n;
}
function attack(game, p) {
  const def = ROLE_DEFS[p.role], a = def.attack, b = p.body;
  const yaw = p.aimYaw, sx = Math.sin(yaw), sz = Math.cos(yaw);
  p.cd.attack = a.cd;
  let hits = 0, dealt = 0, reach = a.range;
  if (a.kind === 'shot') {
    Birds.spawnProjectile(game, {
      k: 'pea', x: b.x + sx * 0.7, z: b.z + sz * 0.7, vx: sx * a.speed, vz: sz * a.speed, r: 0.4, dmg: a.dmg, ttl: a.range / a.speed, owner: p.id, hitsTurncoat: true,
      onHit: (g, bird, pr) => { const d = Birds.damageBird(g, bird, pr.dmg, { by: p.id }); credit(g, p, d > 0 ? 1 : 0, d); },
    });
  } else if (a.kind === 'lash') {
    // the tongue: the first thing along a narrow line
    let best = null, bd = a.range + 1;
    for (const bird of game.birds) {
      if (bird.state === BS.DOWN) continue;
      const dx = bird.x - b.x, dz = bird.z - b.z;
      const along = dx * sx + dz * sz, side = Math.abs(dx * sz - dz * sx);
      if (along > 0 && along < a.range + bird.def.radius && side < a.width / 2 + bird.def.radius && along < bd) { bd = along; best = bird; }
    }
    if (best && !game.world.sightBlocked(b.x, b.z, best.x, best.z)) {
      const d = Birds.damageBird(game, best, a.dmg, { by: p.id });
      if (d > 0) { hits++; dealt += d; } // a lash that bounces off charges nothing, like every other blow
      reach = bd;
    }
    hits += hitTurncoats(game, p, (x, z, r) => { const dx = x - b.x, dz = z - b.z, al = dx * sx + dz * sz; return al > 0 && al < a.range + r && Math.abs(dx * sz - dz * sx) < a.width / 2 + r; }, a.dmg);
  } else {
    // sweep / splash: everything in an arc
    const half = a.arc / 2;
    const inArc = (x, z, r) => { const dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz); return d < a.range + r && (d < 0.9 || Math.abs(angleDiff(yaw, Math.atan2(dx, dz))) < half); };
    for (const bird of game.birds) {
      if (bird.state === BS.DOWN || !inArc(bird.x, bird.z, bird.def.radius)) continue;
      const d = Birds.damageBird(game, bird, a.dmg, { by: p.id });
      if (d > 0) { hits++; dealt += d; }
      if (a.kind === 'sweep') Birds.knockBird(game, bird, b.x, b.z, 5);
      else bird.slow = 1.6; // paint in the eyes
    }
    hits += hitTurncoats(game, p, inArc, a.dmg);
  }
  credit(game, p, hits, dealt);
  game.emit('attack', { id: p.id, k: a.kind, yaw: Math.round(yaw * 100) / 100, r: r1(reach), n: hits });
}
function turncoatPeck(game, p) {
  const b = p.body, yaw = p.aimYaw;
  p.cd.attack = 0.6;
  let n = 0;
  for (const o of game.players.values()) {
    if (!friendly(o) || o.dazed > 0 || o.mount) continue;
    const dx = o.body.x - b.x, dz = o.body.z - b.z, d = Math.hypot(dx, dz);
    if (d > 2.3 || (d > 0.8 && Math.abs(angleDiff(yaw, Math.atan2(dx, dz))) > 0.9)) continue;
    if (Players.damagePlayer(game, o, 14, { by: p.id }) > 0) n++;
  }
  game.emit('attack', { id: p.id, k: 'peck', yaw: Math.round(yaw * 100) / 100, r: 2, n });
}
/** The turncoat points its old friends out: birds nearby look where it is looking. */
function turncoatSquawk(game, p, fight) {
  p.cd.ability = 10;
  const b = p.body, yaw = aimYaw(p, fight);
  const tx = b.x + Math.sin(yaw) * 9, tz = b.z + Math.cos(yaw) * 9;
  let n = 0;
  if (!fight) Birds.rouse(game, tx, tz, 18, 5);
  else {
    // a rallying cry: birds knocked flat nearby get straight back up
    for (const bird of game.birds) if (bird.state === BS.DOWN && Math.hypot(bird.x - b.x, bird.z - b.z) < 11) { bird.downT = 0; n++; }
  }
  game.emit('squawk', { id: p.id, x: r1(tx), z: r1(tz), n });
}

// --- abilities ------------------------------------------------------------------
function ability(game, p, fight) {
  const def = ROLE_DEFS[p.role], ab = def.ability, b = p.body;
  const yaw = aimYaw(p, fight);
  const fail = (why) => { game.emit('nope', { why }, { to: p.id }); p.cd.ability = 0.4; };
  if (p.role === 'tongue') {
    if (fight) {
      const bird = pickAlong(game.birds, b.x, b.z, yaw, ab.range, 0.5, birdPos);
      if (!bird || game.world.sightBlocked(b.x, b.z, bird.x, bird.z)) return fail('No bird in reach');
      if (bird.kind === 'boss' || bird.kind === 'megaGull') {
        // too heavy to haul: it gets a face full of tongue instead
        Birds.damageBird(game, bird, 30, { by: p.id });
        bird.slow = 2;
      } else {
        const d = Math.hypot(bird.x - b.x, bird.z - b.z), k = Math.max(0, d - 2.2) / (d || 1);
        const pos = game.world.resolveCircle({ x: bird.x - (bird.x - b.x) * k, z: bird.z - (bird.z - b.z) * k }, bird.def.radius);
        bird.x = pos.x; bird.z = pos.z;
        Birds.stunBird(game, bird, ab.stun);
      }
      p.cd.ability = ab.cd;
      Players.addSuper(game, p, SUPER_PER_HIT);
      game.emit('tongue', { id: p.id, x: r1(bird.x), z: r1(bird.z), b: bird.id });
      return;
    }
    // raid: snatch an egg without stepping into view
    const range = game.rules.tongueRange;
    const eggs = [];
    for (const e of game.eggs.values()) if ((e.state === EGG.NEST || (e.state === EGG.LOOSE && e.rest) || e.state === EGG.HOARD) && e.kind !== 1 && Eggs.canCarry(game, p, e)) eggs.push(e);
    const pos = [0, 0, 0];
    const e = pickAlong(eggs, b.x, b.z, yaw, range, 0.6, (x) => { Eggs.eggPos(game, x, pos); return [pos[0], pos[2]]; });
    if (!e) return fail(p.carry.length >= def.carry ? 'Hands full' : 'No egg in reach');
    Eggs.eggPos(game, e, pos);
    if (game.world.sightBlocked(b.x, b.z, pos[0], pos[2])) return fail('Something is in the way');
    const ex = pos[0], ez = pos[2];
    if (!Eggs.pickUp(game, p, e)) return fail('Hands full');
    p.cd.ability = ab.cd;
    Birds.startle(game, ex, ez, 4.5, b.x, b.z, p.id, 0.42);
    game.emit('tongue', { id: p.id, x: r1(ex), z: r1(ez), egg: e.id });
    return;
  }
  if (p.role === 'eyes') {
    const bird = pickAlong(game.birds, b.x, b.z, yaw, ab.range, 0.55, birdPos);
    if (!bird) return fail('No bird in sight');
    bird.marked = ab.time;
    p.cd.ability = ab.cd;
    game.emit('mark', { id: p.id, b: bird.id, t: ab.time });
    return;
  }
  if (p.role === 'scales') {
    if (fight) {
      let n = 0;
      for (const o of game.players.values()) {
        if (!friendly(o) || o.dazed > 0) continue;
        if (Math.hypot(o.body.x - b.x, o.body.z - b.z) > ab.radius) continue;
        Players.heal(game, o, ab.heal);
        o.shield = Math.max(o.shield, ab.shield);
        n++;
      }
      p.cd.ability = ab.cd;
      game.emit('mend', { id: p.id, x: r1(b.x), z: r1(b.z), r: ab.radius, n });
      return;
    }
    // raid: repaint a teammate from a distance, to match the ground they stand on
    const mates = [];
    for (const o of game.players.values()) if (o !== p && friendly(o) && !o.mount) mates.push(o);
    const o = pickAlong(mates, b.x, b.z, yaw, ab.range, 0.6, (m) => [m.body.x, m.body.z]);
    if (!o) return fail('No partner in sight');
    if (game.world.sightBlocked(b.x, b.z, o.body.x, o.body.z)) return fail('Something is in the way');
    Players.applyPaint(game, o, game.world.groundColorAt(o.body.x, o.body.z, _col), p);
    p.cd.ability = ab.cd;
    game.emit('touchup', { id: p.id, to: o.id });
  }
}

// --- supers ---------------------------------------------------------------------
function superMove(game, p, fight) {
  const def = ROLE_DEFS[p.role], b = p.body;
  p.superCharge = 0;
  if (p.role === 'tongue') {
    const got = [];
    for (const e of game.eggs.values()) {
      if (e.state !== EGG.LOOSE) continue;
      if (Math.hypot(e.x - b.x, e.z - b.z) > def.superRadius) continue;
      if (Eggs.canCarry(game, p, e)) { Eggs.setState(game, e, EGG.CARRIED, { holder: p.id }); Eggs.creditCarry(p); } else {
        // the rest land in a neat pile at their feet
        const a = got.length * 1.3;
        const x = b.x + Math.sin(a) * 0.9, z = b.z + Math.cos(a) * 0.9;
        Eggs.setState(game, e, EGG.LOOSE, { x, y: game.world.heightAt(x, z) + 0.25, z, rest: true });
      }
      got.push(e.id);
    }
    game.emit('super', { id: p.id, k: 'reel', x: r1(b.x), z: r1(b.z), r: def.superRadius, eggs: got });
    return;
  }
  if (p.role === 'tail') {
    let n = 0;
    for (const bird of Birds.birdsNear(game, b.x, b.z, def.superRadius, _near)) {
      Birds.damageBird(game, bird, 42, { by: p.id });
      Birds.knockBird(game, bird, b.x, b.z, 15);
      Birds.stunBird(game, bird, 1.8);
      n++;
    }
    for (const o of game.players.values()) {
      if (o.team !== TEAM.BIRD || o.dazed > 0 || Math.hypot(o.body.x - b.x, o.body.z - b.z) > def.superRadius) continue;
      Players.damagePlayer(game, o, 42, { posse: true, by: p.id });
    }
    if (!fight) Birds.rouse(game, b.x, b.z, 30, 6); // nobody sleeps through that
    game.emit('super', { id: p.id, k: 'slam', x: r1(b.x), z: r1(b.z), r: def.superRadius, n });
    return;
  }
  if (p.role === 'eyes') {
    // slow the world, pick up to five birds in sight, then put a shot in each
    const marks = [];
    for (const bird of Birds.birdsNear(game, b.x, b.z, 34, _near)) {
      if (marks.length >= def.superMarks) break;
      if (bird.kind !== 'vultureEye' && game.world.sightBlocked(b.x, b.z, bird.x, bird.z)) continue;
      marks.push(bird.id);
      bird.marked = Math.max(bird.marked, 4);
    }
    p.quick = { t: 0.42, marks, fight };
    game.slowT = Math.max(game.slowT || 0, 1.5);
    game.emit('super', { id: p.id, k: 'quick', x: r1(b.x), z: r1(b.z), marks });
    return;
  }
  if (p.role === 'scales') {
    const hit = [];
    for (const o of game.players.values()) {
      if (!friendly(o) || o.dazed > 0 || o.mount) continue;
      if (Math.hypot(o.body.x - b.x, o.body.z - b.z) > def.superRadius) continue;
      Players.applyPaint(game, o, game.world.groundColorAt(o.body.x, o.body.z, _col), p);
      o.hidden = def.superTime;
      hit.push(o.id);
    }
    game.emit('super', { id: p.id, k: 'bomb', x: r1(b.x), z: r1(b.z), r: def.superRadius, ids: hit });
  }
}
function tickQuickDraw(game, p, dt, fight) {
  const q = p.quick;
  q.t -= dt;
  if (q.t > 0) return;
  p.quick = null;
  let n = 0, dealt = 0;
  for (const id of q.marks) {
    const bird = Birds.birdById(game, id);
    if (!bird || bird.state === BS.DOWN) continue;
    if (fight) dealt += Birds.damageBird(game, bird, bird.kind === 'boss' ? 110 : 95, { by: p.id });
    else Birds.stunBird(game, bird, 6.5); // in a raid the darts are sleepy ones, and quiet
    n++;
  }
  if (fight) credit(game, p, 0, dealt * 0.3);
  game.emit('quickShot', { id: p.id, marks: q.marks, n });
}

// --- one-off actions (sent as messages, not buttons) ---------------------------------
export const ACTIONS = {
  toss(game, p) { return Eggs.toss(game, p); },
  /** Flick a pebble: birds near where it lands go and look. Everyone carries a pocketful. */
  pebble(game, p) {
    if (p.dazed > 0 || p.mount || p.cd.pebble > 0 || p.team === TEAM.BIRD) return false;
    const b = p.body, i = p.inp;
    let dx = i.ax - b.x, dz = i.az - b.z, d = Math.hypot(dx, dz);
    if (!(d > 0.5) || (i.ax === 0 && i.az === 0)) { dx = Math.sin(b.yaw) * 10; dz = Math.cos(b.yaw) * 10; d = 10; }
    const k = clamp(d, 3, PEBBLE_RANGE) / d;
    const x = b.x + dx * k, z = b.z + dz * k;
    p.cd.pebble = PEBBLE_CD;
    game.emit('pebble', { id: p.id, x: r1(x), z: r1(z) });
    (game.pending || (game.pending = [])).push({ t: 0.55, run: (g) => Birds.distract(g, x, z) });
  },
  /** The Cuckoo's theatre: a wince and a dented health bar, to look like one of the wounded. */
  flinch(game, p) {
    if (!p.cuckoo || p.team !== TEAM.POSSE || p.cd.flinch > 0 || p.dazed > 0) return false;
    p.cd.flinch = 1.1;
    const d = 11 + game.rng.int(9);
    p.fakeDmg = Math.min(p.maxHp * 0.8, p.fakeDmg + d);
    p.hurtT = 0.35;
    p.day.hits++; // the night's tally is public, so the act has to show up in it
    game.emit('hurt', { id: p.id, d, x: r1(p.body.x), z: r1(p.body.z) });
  },
  /**
   * The Cuckoo plays dead: to every eye (and every packet) it is a chameleon knocked flat,
   * eggs spilled and all. Birds never daze their own, so a Cuckoo that never goes down in a
   * brawl is a Cuckoo somebody will notice.
   */
  faint(game, p) {
    if (!p.cuckoo || p.team !== TEAM.POSSE || p.dazed > 0 || p.mount || game.time - (p.lastFaint ?? -99) < 12) return false;
    p.lastFaint = game.time;
    Players.daze(game, p, 3.5);
  },
};
/** Delayed effects (a pebble in flight). Phases that allow them call this each tick. */
export function runPending(game, dt) {
  const q = game.pending;
  if (!q || !q.length) return;
  for (let i = q.length - 1; i >= 0; i--) { q[i].t -= dt; if (q[i].t <= 0) { const it = q[i]; q.splice(i, 1); it.run(game); } }
}
