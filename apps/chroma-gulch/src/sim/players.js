// Player entities: input, movement, paint, health, and the hold-to-interact system.
import { makeBody, stepCharacter, CHAR } from '../shared/physics/character.js';
import { ROLE_DEFS } from '../shared/roles.js';
import { TEAM, BTN, CUCKOO_MIN_PLAYERS, CAUSE, PHASE } from '../shared/constants.js';
import { PF } from '../shared/protocol.js';
import { camoMatch, mixRgb, rgbToHexNum, shiftHue } from '../shared/colors.js';
import { clamp, clamp01, TAU } from '../shared/math.js';
import * as Eggs from './eggs.js';

export const EMOTES = ['howdy', 'point', 'laugh', 'shrug', 'cheer', 'accuse', 'sorry', 'thanks'];

const neutral = () => ({ s: 0, mx: 0, mz: 0, yaw: null, b: 0, ax: 0, az: 0 });

export function createPlayer(game, { id, name, role, bot, fill }) {
  const def = ROLE_DEFS[role];
  const sp = game.world.spawn;
  return {
    id, name, role, bot, fill: !!fill, connected: true, autopilot: false, ready: !!bot, host: false,
    team: TEAM.POSSE, cuckoo: false, skew: 1,
    body: makeBody(sp.x, sp.z, game.world),
    inputs: [], inp: neutral(), prevBtn: 0, lastSeq: 0, lastQueued: 0, starve: 0,
    hp: def.hp, maxHp: def.hp, fakeDmg: 0, shownHp: def.hp, shield: 0, dazed: 0, invuln: 0, hurtT: 0, slow: 0,
    superCharge: 0,
    paint: null, painting: 0, paintDone: false, paintInt: -1, paintCover: 0, bodyColor: def.skin.slice(),
    carry: [], mount: null,
    cd: { attack: 0, ability: 0, pebble: 0, toss: 0, flinch: 0 },
    hold: { key: '', t: 0, done: false, chain: '' }, prompt: null, cand: null,
    flags: 0, aimYaw: 0, frozen: false, seated: false, busy: 0,
    hidden: 0, brace: false,
    camo: 0, seen: 0, exposed: false, light: 1,
    swaps: 0, whistleUsed: false, card: null, canSwap: false, quick: null,
    vis: 1, noise: 0, activeAt: -1e9, day: newDay(),
    photos: new Set(),
    stats: newStats(),
    ai: null,
  };
}
export const newDay = () => ({ carried: 0, banked: 0, spotted: 0, dazed: 0, drove: 0, cracks: 0, peeks: 0, hits: 0, photos: 0, horns: 0 });
const newStats = () => ({ carried: 0, carriedToday: 0, delivered: 0, dropped: 0, hits: 0, dazes: 0, photos: 0, spotted: 0, swaps: 0, drove: 0, driveStress: 0 });

export function assignCuckoo(game) {
  for (const p of game.players.values()) { p.cuckoo = false; p.team = TEAM.POSSE; p.skew = 1; }
  game.priv.cuckooId = null;
  const all = game.list();
  if (all.length < CUCKOO_MIN_PLAYERS || game.opts.noCuckoo) return null;
  // forceCuckoo is for tests and tooling; a name nobody answers to falls back to the draw
  const pick = (game.opts.forceCuckoo && game.players.get(game.opts.forceCuckoo)) || game.rng.pick(all);
  pick.cuckoo = true;
  pick.skew = game.rng.sign();
  game.priv.cuckooId = pick.id;
  return pick;
}

/**
 * What a rider carries from one session into the next: who they are, how they are connected, and
 * the part the draw has just dealt them. Nothing else. A rider is otherwise made new, so no paint,
 * no bruise, no vote and no stale bot brain from the last ride can follow them into this one.
 */
const KEPT = ['id', 'name', 'role', 'bot', 'fill', 'connected', 'autopilot', 'ready', 'host', 'team', 'cuckoo', 'skew', 'inputs', 'lastSeq', 'lastQueued'];
export function resetForSession(game, p) {
  const fresh = createPlayer(game, p), kept = {};
  for (const k of KEPT) kept[k] = p[k];
  // fields picked up along the way (a vote, a timestamp) are blanked rather than deleted: the object keeps its shape
  for (const k of Object.keys(p)) if (!(k in fresh)) p[k] = undefined;
  Object.assign(p, fresh, kept);
  p.inputs.length = 0;
  placeRing(game, [p], game.world.townCamp.x, game.world.townCamp.z, 3.2, game.order.indexOf(p.id), game.order.length);
}
export function resetForDay(game, p) {
  p.stats.carriedToday = 0;
  p.day = newDay();
  p.whistleUsed = false;
  p.hp = p.maxHp; p.fakeDmg = 0; p.dazed = 0; p.shield = 0; p.hidden = 0; p.superCharge = Math.min(p.superCharge, 0.5);
}
export function joinMidGame(game, p) {
  p.stats = newStats();
  const b = game.buggy ? game.buggy.s.p : null;
  const x = b ? b[0] + 4 : game.world.spawn.x, z = b ? b[2] + 4 : game.world.spawn.z;
  placeAt(game, p, x, z);
}

export function placeAt(game, p, x, z, yaw) {
  const b = p.body;
  const pos = game.world.resolveCircle({ x, z }, CHAR.RADIUS);
  b.x = pos.x; b.z = pos.z; b.y = game.world.heightAt(pos.x, pos.z);
  b.vx = b.vy = b.vz = 0; b.ground = true;
  if (yaw !== undefined) b.yaw = yaw;
  p.teleported = true;
}
/** Stand players in a ring facing the centre (campfires, briefings). */
export function placeRing(game, players, x, z, r, startIndex = 0, total = players.length) {
  players.forEach((p, i) => {
    const a = ((startIndex + i) / Math.max(1, total)) * TAU;
    placeAt(game, p, x + Math.sin(a) * r, z + Math.cos(a) * r, a + Math.PI);
  });
}

// --- input -------------------------------------------------------------------
const num = (v, lo, hi, d = 0) => (Number.isFinite(v) ? clamp(v, lo, hi) : d);
const int = (v) => (Number.isFinite(v) ? v | 0 : 0); // never coerces: an object off the wire is 0, not a throw
export function queueInput(p, m) {
  if (p.inputs.length > 40) p.inputs.splice(0, 20); // a flooding client only hurts itself
  const s = int(m.s);
  if (s <= p.lastQueued) return;
  p.lastQueued = s;
  p.inputs.push({
    s, mx: num(m.mx, -1, 1), mz: num(m.mz, -1, 1),
    yaw: Number.isFinite(m.yaw) ? num(m.yaw, -7, 7) : null,
    b: int(m.b), ax: num(m.ax, -700, 700), az: num(m.az, -700, 700),
  });
}
function consumeInput(p, time) {
  p.prevBtn = p.inp.b;
  const q = p.inputs;
  if (q.length) {
    // normally one per tick; drain faster if a backlog built up, so latency never accumulates
    const first = q.shift();
    p.inp = first;
    if (q.length > 5) {
      // ...but a key tapped in the input that is skipped is still a key tapped: it is carried over
      const next = q.shift();
      p.inp = (first.b & ~p.prevBtn & ~next.b) ? { ...next, b: next.b | (first.b & ~p.prevBtn) } : next;
    }
    p.lastSeq = p.inp.s;
    p.starve = 0;
    if (p.inp.mx || p.inp.mz || p.inp.b) p.activeAt = time; // somebody is at the keys (the bots wait longer for a person who is)
  } else if (++p.starve > 15 && !p.bot && !p.autopilot) {
    // the client went quiet (tab hidden, hiccup): stop rather than run on forever
    const s = p.inp.s;
    p.inp = neutral(); p.inp.s = s;
  }
}
export const pressed = (p, bit) => (p.inp.b & bit) !== 0 && (p.prevBtn & bit) === 0;
export const held = (p, bit) => (p.inp.b & bit) !== 0;

// --- per-tick update ------------------------------------------------------------
const _mods = { speed: 1, carry: 0, frozen: false, noJump: false, arena: null };
const _col = [0, 0, 0];

/**
 * @param opts { move: bool, paint: bool, interact: bool, aim: bool (top-down phases) }
 */
export function updatePlayers(game, dt, opts) {
  const list = game.list();
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (!p.bot && !p.autopilot) consumeInput(p, game.time);
    else { p.prevBtn = p.prevBtnAi | 0; p.prevBtnAi = p.inp.b; }
    tickTimers(p, dt);
    const b = p.body;
    if (p.mount) {
      p.painting = 0;
    } else {
      const painting = opts.paint && updatePaint(game, p, dt);
      const carry = p.carry.length ? (p.carry.length > 1 || carriesGolden(game, p) ? 2 : 1) : 0;
      _mods.carry = carry;
      _mods.frozen = !opts.move || p.frozen || p.seated || p.dazed > 0 || painting || p.busy > 0;
      _mods.speed = (p.slow > 0 ? 0.6 : 1) * (p.brace ? 0.45 : 1) * (p.team === TEAM.BIRD ? 1.05 : 1);
      _mods.noJump = carry > 0 || p.brace;
      // the Golden Egg leaves the mesa by plane or not at all (game.goldPen: phases/getaway.js)
      const pen = !opts.arena && carry === 2 && game.goldPen && carriesGolden(game, p) ? game.goldPen : null;
      _mods.arena = opts.arena || pen;
      const inp = p.inp;
      const aimYaw = opts.aim && inp.yaw !== null ? inp.yaw : null;
      stepCharacter(b, { mx: inp.mx, mz: inp.mz, yaw: aimYaw, jump: held(p, BTN.JUMP), sprint: held(p, BTN.SPRINT) && !carry, sneak: held(p, BTN.SNEAK) }, dt, game.world, _mods);
      p.mods = [_mods.speed, carry, _mods.frozen ? 1 : 0];
      p.aimYaw = aimYaw !== null ? aimYaw : b.yaw;
      if (pen && (inp.mx || inp.mz) && Math.hypot(b.x - pen[0], b.z - pen[1]) > pen[2] - 0.05 && game.time - (p.rimAt ?? -99) > 6) {
        p.rimAt = game.time;
        game.emit('nope', { why: 'Not over the rim: the Golden Egg leaves the mesa by plane or not at all' }, { to: p.id });
      }
      if (b.impact > 0 && p.carry.length) Eggs.onCarrierLanding(game, p, b.impact);
      if (b.swim && p.paint) p.paint.t -= dt * 14; // water washes the paint off
    }
    if (p.paint) {
      p.paint.t -= dt;
      if (p.paint.t <= 0) { p.paint = null; p.paintInt = -1; p.paintCover = 0; game.emit('paintOff', { id: p.id }, { to: p.id }); }
      else p.paintCover = clamp01(p.paint.t / (p.paint.dur * 0.12));
    }
    if (opts.interact && (game.tick + i) % 3 === 0) refreshCandidate(game, p);
    if (opts.interact) updateHold(game, p, dt);
    else { p.prompt = null; p.cand = null; }
    updateFlags(game, p);
  }
}

function tickTimers(p, dt) {
  const cd = p.cd;
  if (cd.attack > 0) cd.attack -= dt;
  if (cd.ability > 0) cd.ability -= dt;
  if (cd.pebble > 0) cd.pebble -= dt;
  if (cd.toss > 0) cd.toss -= dt;
  if (cd.flinch > 0) cd.flinch -= dt;
  if (p.invuln > 0) p.invuln -= dt;
  if (p.hurtT > 0) p.hurtT -= dt;
  if (p.slow > 0) p.slow -= dt;
  if (p.hidden > 0) p.hidden -= dt;
  if (p.busy > 0) p.busy -= dt;
  if (p.shield > 0) p.shield = Math.max(0, p.shield - dt * 4);
  if (p.fakeDmg > 0) p.fakeDmg = Math.max(0, p.fakeDmg - dt * 3.5);
  if (p.dazed > 0) {
    p.dazed -= dt;
    if (p.dazed <= 0) { p.dazed = 0; p.hp = Math.max(p.hp, p.maxHp * 0.5); p.invuln = 1.5; }
  }
  p.shownHp = Math.max(1, p.hp - p.fakeDmg);
}

export function updateFlags(game, p) {
  const b = p.body, i = p.inp;
  let f = 0;
  if (b.ground) f |= PF.GROUND;
  if (i.b & BTN.SNEAK) f |= PF.SNEAK;
  if (i.b & BTN.SPRINT && !p.carry.length) f |= PF.SPRINT;
  if (p.painting > 0) f |= PF.PAINTING;
  if (p.dazed > 0) f |= PF.DAZED;
  if (b.swim) f |= PF.SWIM;
  if (p.hold.t > 0 || p.busy > 0) f |= PF.BUSY;
  if (p.shield > 0.5) f |= PF.SHIELD;
  if (p.hidden > 0) f |= PF.HIDDEN;
  if (p.brace) f |= PF.BRACE;
  if (i.b & BTN.CAMERA) f |= PF.CAMERA;
  if (!p.connected && !p.bot) f |= PF.OFFLINE;
  if (p.hurtT > 0) f |= PF.HURT;
  if (p.seated) f |= PF.SEATED;
  p.flags = f;
}

// --- paint ---------------------------------------------------------------------
function updatePaint(game, p, dt) {
  const b = p.body;
  const want = held(p, BTN.PAINT) && b.ground && !b.swim && p.dazed <= 0 && p.team !== TEAM.BIRD;
  if (!want) { p.painting = 0; p.paintDone = false; return false; }
  if (p.paintDone) return false; // must release before painting again
  if (p.painting === 0) game.emit('paintStart', { id: p.id });
  p.painting += dt;
  if (p.painting >= game.rules.paintTime) {
    applyPaint(game, p, game.world.groundColorAt(b.x, b.z, _col));
    p.paintDone = true; p.painting = 0;
    return false;
  }
  return true;
}
/** Coat a chameleon in `color`. The Cuckoo never quite gets the colour right. */
export function applyPaint(game, p, color, by = null, duration = null) {
  // every coat is a hair off the ground it was mixed for; the Cuckoo's is off by more, one way
  const plain = shiftHue([color[0], color[1], color[2]], (game.rng.next() - 0.5) * 3, 1, 0);
  const c = p.cuckoo ? shiftHue([color[0], color[1], color[2]], 11 * p.skew, 1.07, 0.022 * p.skew) : plain;
  const dur = duration ?? game.rules.paintDuration;
  p.paint = { c, t: dur, dur };
  p.paintInt = rgbToHexNum(c);
  // what anyone further off than arm's length is told (see snapshot.js): an honest-looking coat
  p.paintPlainInt = rgbToHexNum(plain);
  p.paintCover = 1;
  game.emit('painted', { id: p.id, c: p.paintPlainInt, by: by ? by.id : 0 });
}
/** The colour birds (and teammates) actually see on this chameleon. */
export function bodyColor(p, out = [0, 0, 0]) {
  const skin = ROLE_DEFS[p.role].skin;
  if (!p.paint) { out[0] = skin[0]; out[1] = skin[1]; out[2] = skin[2]; return out; }
  return mixRgb(skin, p.paint.c, p.paintCover, out);
}
const _body = [0, 0, 0];
/** 0..1 how well this chameleon blends into the ground it stands on, in the current light. */
export function camoFor(game, p) { return camoAt(game, p, p.body.x, p.body.z); }
/** The same judgement for any spot: how well would this coat blend in over there? */
export function camoAt(game, p, x, z) {
  if (p.hidden > 0) return 1;
  if (!p.paint) return 0;
  // judged against the colour the paint was meant to be, so the Cuckoo's tell stays cosmetic
  const shade = game.world.shadeAt(x, z);
  const tol = game.rules.camoTolerance * (1 + shade * 0.45);
  bodyColor(p, _body);
  let m = camoMatch(_body, game.world.groundColorAt(x, z, _col), tol);
  if (p.cuckoo) m = Math.max(m, camoMatch(mixRgb(ROLE_DEFS[p.role].skin, unskew(p), p.paintCover, _body), _col, tol));
  return m;
}
function unskew(p) { return shiftHue(p.paint.c, -11 * p.skew, 1 / 1.07, -0.022 * p.skew); }

// --- health --------------------------------------------------------------------
export const DAZE_TIME = 5; // seconds a chameleon sees stars
export const TURNCOAT_DOWN = 8; // a turncoat goes down for as long as any other bird (Birds.DOWN_TIME)
export function damagePlayer(game, p, dmg, src = {}) {
  if (p.dazed > 0 || p.invuln > 0) return 0;
  if (p.team === TEAM.BIRD && !src.posse) return 0; // only the posse can hurt a turncoat
  if (src.bird && p.cuckoo && p.team === TEAM.POSSE) return 0; // birds never hurt their own
  if (p.brace) dmg *= 1 - ROLE_DEFS.tail.ability.reduce;
  if (p.shield > 0) { const a = Math.min(p.shield, dmg); p.shield -= a; dmg -= a; }
  if (dmg <= 0) return 0;
  p.hp -= dmg;
  p.hurtT = 0.35;
  p.stats.hits++; p.day.hits++;
  game.emit('hurt', { id: p.id, d: Math.round(dmg), x: Math.round(p.body.x * 10) / 10, z: Math.round(p.body.z * 10) / 10 });
  if (p.carry.length && src.knock !== false) Eggs.onCarrierHit(game, p, dmg);
  if (p.hp <= 0) daze(game, p, p.team === TEAM.BIRD ? TURNCOAT_DOWN : DAZE_TIME);
  return dmg;
}
export function daze(game, p, secs) {
  p.hp = 1; p.dazed = secs; p.stats.dazes++; p.day.dazed++; p.brace = false; p.quick = null;
  Eggs.dropAll(game, p, CAUSE.HIT);
  game.emit('dazed', { id: p.id, t: secs });
}
export function heal(game, p, amount) {
  if (p.dazed > 0) return;
  p.hp = Math.min(p.maxHp, p.hp + amount);
  game.emit('healed', { id: p.id, a: Math.round(amount) });
}
export function addSuper(game, p, amount) {
  const before = p.superCharge;
  p.superCharge = clamp01(p.superCharge + amount);
  if (before < 1 && p.superCharge >= 1) game.emit('superReady', { id: p.id }, { to: p.id });
}
function carriesGolden(game, p) {
  for (const id of p.carry) { const e = game.eggs.get(id); if (e && e.kind === 1) return true; }
  return false;
}

// --- hold-to-interact ------------------------------------------------------------
// Modules register interactor functions; each may offer one candidate for a player:
// { key, kind, id, time, prio, label, run(game, p), canRepeat, alt }
function refreshCandidate(game, p) {
  let best = null;
  if (!p.dazed && !p.seated && p.busy <= 0) {
    for (const fn of game.interactors) {
      const c = fn(game, p);
      if (c && (!best || c.prio > best.prio)) best = c;
    }
  }
  p.cand = best;
}
function updateHold(game, p, dt) {
  const c = p.cand, h = p.hold;
  // A candidate may carry a second action on another button: alt { btn, ok(game, p), run }.
  // It is the same hold in every respect - same prompt, same clock, same pose, same place in
  // the tick - so that no onlooker and no packet can tell which of the two was done. This is
  // how the Cuckoo swaps an egg under cover of checking the lid.
  const alt = c && c.alt && held(p, c.alt.btn) && c.alt.ok(game, p) ? c.alt : null;
  const down = alt !== null || held(p, BTN.INTERACT);
  if (!down) { h.done = false; h.t = 0; h.key = ''; h.chain = ''; }
  // A key kept down repeats the same kind of action (a second egg picked up, a second egg stowed)
  // and nothing else: picking an egg up must never run on into setting it down again, nor
  // stowing one into lifting the crate's lid.
  if (c && down && !h.done && (!h.chain || h.chain === c.kind)) {
    if (h.key !== c.key) { h.key = c.key; h.t = 0; }
    h.t += dt * (c.rate ? c.rate(game, p) : 1);
    if (h.t >= c.time) {
      const ok = (alt || c).run(game, p);
      h.t = 0;
      h.done = !c.canRepeat || ok === false;
      h.chain = h.done ? '' : c.kind;
      p.cand = null;
      refreshCandidate(game, p);
    }
  } else if (!c) { h.t = 0; h.key = ''; }
  const cur = p.cand;
  p.prompt = cur ? [cur.kind, cur.id | 0, cur.time > 0 && h.key === cur.key ? Math.round(clamp01(h.t / cur.time) * 100) : 0, cur.label || ''] : null;
}

export function distTo(p, x, z) { return Math.hypot(p.body.x - x, p.body.z - z); }
export function isActive(p) { return p.dazed <= 0 && !p.seated; }
export function inPlay(game) { return game.phase !== PHASE.LOBBY && game.phase !== PHASE.ENDING; }
