// The room: lobby, seats, tokens, hosts and the tick that feeds every client. These tests attach
// fake clients (anything with send/close is a client) and turn the room's crank by hand, so the
// whole server-side session logic runs without a socket or a timer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room, makeRoomCode } from '../../src/server/room.js';
import { PHASE, PROTOCOL, MAX_PLAYERS, SNAP_EVERY, NAME_MAX, ROLES, TEAM, DT, BTN } from '../../src/shared/constants.js';
import { plainMessage } from '../../src/shared/protocol.js';

/** A client as the room sees one. Everything sent is round-tripped through JSON, as on the wire. */
class Client {
  constructor() { this.out = []; this.closed = null; }
  send(o) { const s = JSON.stringify(o); this.out.push(JSON.parse(s)); return s.length; }
  close(reason) { this.closed = reason; }
  of(t) { return this.out.filter((m) => m.t === t); }
  last(t) { return this.of(t).pop(); }
  clear() { this.out.length = 0; }
}
function room(opts = {}) { return new Room('TEST', { debug: true, ...opts }); }
/** `n` people walk in. Returns [{ c: client, seat, id, token }]. */
function people(r, n, names = []) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const c = new Client();
    const res = r.join(c, { name: names[i] || `Rider ${i + 1}` });
    assert.equal(res.ok, true);
    out.push({ c, seat: res.seat, id: res.seat.id, token: res.seat.token });
  }
  return out;
}
const lobby = (r, who, a, data = {}) => r.onMessage(who.c, { t: 'lobby', a, ...data });
const act = (r, who, a, data = {}) => r.onMessage(who.c, { t: 'act', a, ...data });
function ticks(r, n) { for (let i = 0; i < n; i++) r.tickOnce(); }
/** Turn the room's own crank (the one its timer turns), a tick at a time: this is the path that has to survive a bad tick. */
function crank(r, n) { for (let i = 0; i < n; i++) { r.last = performance.now(); r.acc = DT * 1000 + 0.001; r.pump(); } }
/** An object that cannot be turned into a string or a number: `String(x)` and `x | 0` both throw on it. */
const spike = () => JSON.parse('{"toString":null,"valueOf":null}');
/** The host starts the session and the intro is skipped. */
function ride(r, host) {
  lobby(r, host, 'start');
  assert.equal(r.game.phase, PHASE.INTRO);
  act(r, host, 'dbg', { cmd: 'skip' });
  assert.equal(r.game.phase, PHASE.TRAIL);
  ticks(r, 3);
}
/** Run the session to its end screen, and through it, back to the lobby. */
function finish(r, host) {
  const g = r.game;
  act(r, host, 'dbg', { cmd: 'day', n: 3 });
  for (let i = 0; i < 4 && g.phase !== PHASE.GETAWAY; i++) { act(r, host, 'dbg', { cmd: 'skip' }); ticks(r, 6 * 60 + 30); }
  assert.equal(g.phase, PHASE.GETAWAY);
  act(r, host, 'dbg', { cmd: 'skip' });
  ticks(r, 3);
  assert.equal(g.phase, PHASE.ENDING);
  g.opts.endingTime = 1;
  ticks(r, 70);
  assert.equal(g.phase, PHASE.LOBBY);
}

// --- walking in ------------------------------------------------------------------------
test('joining: a welcome with a private token, the state of the world, and the lobby for everyone', () => {
  const r = room();
  const [a] = people(r, 1, ['Ada']);
  const w = a.c.out[0];
  assert.deepEqual([w.t, w.v, w.id, w.room, w.rejoin], ['welcome', PROTOCOL, a.id, 'TEST', false]);
  assert.match(w.token, /^[0-9a-f]{32}$/, 'a token only this client is ever sent');
  assert.deepEqual(a.c.out.map((m) => m.t), ['welcome', 'sync', 'lobby', 'lobby'], 'then where things stand, then who is here');
  assert.equal(a.c.last('sync').id, a.id);
  const [b] = people(r, 1, ['Bo']);
  assert.notEqual(b.token, a.token);
  assert.notEqual(b.id, a.id);
  const st = a.c.last('lobby');
  assert.deepEqual([st.room, st.host, st.phase, st.min], ['TEST', a.id, PHASE.LOBBY, 4]);
  assert.deepEqual(st.players.map((p) => [p.id, p.name, p.on, p.host, p.bot]), [[a.id, 'Ada', true, true, false], [b.id, 'Bo', true, false, false]], 'the first one in holds the reins');
  assert.deepEqual(b.c.last('lobby'), st, 'everyone is shown the same lobby');
  assert.ok(!JSON.stringify(a.c.out).includes(b.token) && !JSON.stringify(b.c.out).includes(a.token), 'and nobody is shown anybody else\'s token');
  assert.notEqual(st.players[0].role, st.players[1].role, 'each newcomer is offered a chameleon nobody has taken');
  assert.equal(r.emptySince, 0);
});

test('names are cleaned up at the door', () => {
  const r = room();
  const names = ['<b>Bold</b>', 'Tab\tby\u0000', '   ', undefined, 'x'.repeat(80), '  Spaced Out  ', 42];
  const ps = names.map((name) => { const c = new Client(); return r.join(c, { name }).seat; });
  const got = ps.map((s) => r.game.players.get(s.id).name);
  assert.deepEqual(got, ['bBold/b', 'Tabby', 'Stranger', 'Stranger', 'x'.repeat(NAME_MAX), 'Spaced Out', '42']);
  for (const n of got) assert.ok(n.length <= NAME_MAX && !/[<>\u0000-\u001f]/.test(n));
});

test('a posse is eight riders: the ninth is turned away politely, and bots make room for people', () => {
  const r = room();
  const ps = people(r, MAX_PLAYERS);
  const late = new Client();
  const res = r.join(late, { name: 'Late' });
  assert.deepEqual([res.ok, /full/.test(res.error)], [false, true]);
  assert.equal(late.out.length, 0, 'nothing but the refusal (which the socket layer sends)');
  assert.equal(r.game.players.size, MAX_PLAYERS);
  // bots never crowd people out
  const s = room();
  const [host, guest] = people(s, 2);
  lobby(s, host, 'bots', { n: 99 });
  assert.equal(s.game.players.size, MAX_PLAYERS, 'as many as there are empty saddles');
  assert.equal(s.game.list().filter((p) => p.bot).length, MAX_PLAYERS - 2);
  lobby(s, guest, 'bots', { n: 0 });
  assert.equal(s.game.players.size, MAX_PLAYERS, 'only the host hires and fires');
  lobby(s, host, 'bots', { n: 3 });
  assert.deepEqual(s.game.list().map((p) => p.bot), [false, false, true, true, true]);
  lobby(s, host, 'bots', { n: -5 });
  assert.equal(s.game.players.size, 2);
  assert.equal(ps.length, MAX_PLAYERS);
});

// --- the lobby -------------------------------------------------------------------------
test('in the lobby: pick a chameleon, change your name, say you are ready - and only the host can start', () => {
  const r = room({ fillBots: false });
  const [host, b, c, d] = people(r, 4);
  const P = (who) => r.game.players.get(who.id);
  lobby(r, b, 'role', { role: 'eyes' });
  assert.equal(P(b).role, 'eyes');
  lobby(r, b, 'role', { role: 'dragon' });
  assert.equal(P(b).role, 'eyes', 'there are four chameleons and no others');
  lobby(r, c, 'role', { role: 'eyes' });
  assert.equal(P(c).role, 'eyes', 'two of a kind is allowed: nobody is forced onto a chameleon they did not pick');
  lobby(r, c, 'name', { name: '  <i>Calamity</i>  ' });
  assert.equal(P(c).name, 'iCalamity/i');
  lobby(r, c, 'name', { name: '\u0001\u0002' });
  assert.equal(P(c).name, 'iCalamity/i', 'an empty name is no name');
  lobby(r, d, 'ready', { on: true });
  assert.equal(P(d).ready, true);
  assert.deepEqual(host.c.last('lobby').players.map((p) => p.ready), [false, false, false, true], 'and everybody sees it');
  assert.equal(host.c.last('lobby').canStart, true);
  host.c.clear();
  lobby(r, b, 'start');
  assert.equal(r.game.phase, PHASE.LOBBY, 'a guest cannot start the session');
  for (const [a, data] of [['nonsense'], ['role', { role: 'dragon' }], ['name', { name: '   ' }], ['bots', { n: 3 }], ['bots', { n: 'many' }]]) lobby(r, b, a, data);
  assert.equal(host.c.of('lobby').length, 0, 'a message that changes nothing is not broadcast');
  lobby(r, host, 'bots', { n: 'many' });
  assert.equal(r.game.players.size, 4, 'and a count that is not a number hires nobody and fires nobody');
  lobby(r, host, 'start');
  assert.equal(r.game.phase, PHASE.INTRO);
  // a posse too small to ride, with bots switched off
  const s = room({ fillBots: false });
  const [alone] = people(s, 1);
  assert.equal(alone.c.last('lobby').canStart, false);
  lobby(s, alone, 'start');
  assert.equal(s.game.phase, PHASE.LOBBY);
  // ...and the same posse with bots filling the saddles
  const t = room();
  const [solo] = people(t, 1);
  assert.equal(solo.c.last('lobby').canStart, true);
  lobby(t, solo, 'start');
  assert.equal(t.game.phase, PHASE.INTRO);
  assert.equal(t.game.players.size, 4, 'three bots ride along');
});

test('walking out of the lobby frees the saddle, and the reins pass to whoever is next', () => {
  const r = room();
  const [a, b, c] = people(r, 3);
  r.leave(a.c);
  assert.deepEqual(r.game.list().map((p) => p.id), [b.id, c.id]);
  assert.equal(r.seats.has(a.id), false);
  assert.deepEqual([r.hostId, r.game.players.get(b.id).host, r.game.players.get(c.id).host], [b.id, true, false]);
  assert.deepEqual(c.c.last('lobby').players.map((p) => p.id), [b.id, c.id]);
  assert.equal(c.c.last('lobby').host, b.id);
  // the token of a seat given up in the lobby is spent: coming back is coming in fresh
  const again = new Client();
  const res = r.join(again, { name: 'Ada again', token: a.token });
  assert.equal(res.ok, true);
  assert.notEqual(res.seat.id, a.id);
  assert.equal(again.out[0].rejoin, false);
  r.leave(b.c); r.leave(c.c); r.leave(again);
  assert.equal(r.game.players.size, 0);
  assert.ok(r.emptySince > 0, 'an empty room starts counting toward being closed');
});

// --- the session -----------------------------------------------------------------------
test('once the posse rides, every client is fed the same world twenty times a second', () => {
  const r = room();
  const ps = people(r, 5);
  for (const p of ps) p.c.clear();
  ride(r, ps[0]);
  for (const p of ps) p.c.clear();
  ticks(r, 60);
  for (const p of ps) {
    const snaps = p.c.of('s');
    assert.equal(snaps.length, 60 / SNAP_EVERY, 'one snapshot every third tick');
    assert.equal(snaps[0].me.b.length, 11, 'each with that client\'s own body in full');
    assert.equal(snaps[0].p.length, 5);
  }
  const ks = ps.map((p) => p.c.of('s').map((s) => s.k));
  for (const k of ks) assert.deepEqual(k, ks[0], 'the same ticks to everyone');
  const view = (s) => JSON.stringify([s.p, s.v, s.b, s.g]);
  const last = ps.map((p) => view(p.c.last('s')));
  for (const v of last) assert.equal(v, last[0], 'and the same public world');
  assert.ok(r.stats.msgs >= 5 * 20 && r.stats.bytes / r.stats.msgs < 4000, `snapshots stay small (${Math.round(r.stats.bytes / r.stats.msgs)} bytes)`);
  // a phase boundary resends the lot
  for (const p of ps) p.c.clear();
  act(r, ps[0], 'dbg', { cmd: 'skip' });
  ticks(r, 1);
  for (const p of ps) assert.equal(p.c.of('sync').length, 1, 'a full sync at every phase change');
  assert.equal(r.game.phase, PHASE.RAID);
});

test('only the Cuckoo\'s own client is ever told who the Cuckoo is', () => {
  const r = room();
  const ps = people(r, 5);
  lobby(r, ps[0], 'start');
  const ck = r.game.list().find((p) => p.cuckoo);
  assert.ok(ck, 'five riders: one of them is not what it seems');
  ticks(r, 6);
  act(r, ps[0], 'dbg', { cmd: 'skip' });
  ticks(r, 90);
  for (const p of ps) {
    const mine = p.id === ck.id;
    const syncs = p.c.of('sync').slice(1); // the lobby sync predates the draw
    assert.ok(syncs.length >= 1);
    for (const s of syncs) assert.equal(s.you.cuckoo, mine ? 1 : 0);
    for (const s of p.c.of('s')) assert.equal(!!s.me.ck, mine, 'the Cuckoo\'s kit rides only in its own snapshots');
    for (const m of p.c.out) if (m.t === 'lobby' || m.t === 's') assert.ok(!JSON.stringify(m.r || m.players || []).includes('cuckoo'));
    const told = p.c.of('s').flatMap((s) => s.ev || []).filter((e) => e.e === 'role');
    if (!mine) assert.ok(told.every((e) => !e.cuckoo), 'no honest rider is sent the Cuckoo\'s briefing');
  }
});

test('a rider who drops out mid-session keeps the saddle: the autopilot rides until they are back', () => {
  const r = room();
  const [a, b] = people(r, 2);
  ride(r, a);
  const g = r.game;
  assert.equal(g.players.size, 4);
  r.leave(b.c);
  const pb = g.players.get(b.id);
  assert.deepEqual([pb.connected, pb.autopilot, pb.bot], [false, true, false], 'still in the posse, still theirs');
  assert.equal(r.seats.get(b.id).client, null);
  assert.equal(a.c.last('lobby').players.find((p) => p.id === b.id).on, false, 'the others are shown the empty chair');
  ticks(r, 30);
  // back, with the token: the same rider, the same seat
  const back = new Client();
  const res = r.join(back, { name: 'whoever', token: b.token });
  assert.deepEqual([res.ok, res.seat.id], [true, b.id]);
  assert.deepEqual([back.out[0].t, back.out[0].rejoin, back.out[0].id, back.out[0].token], ['welcome', true, b.id, b.token]);
  assert.equal(back.out[1].t, 'sync');
  assert.deepEqual([pb.connected, pb.autopilot, pb.name], [true, false, 'Rider 2'], 'the name they rode out under');
  ticks(r, 3);
  assert.ok(back.of('s').length >= 1, 'and the snapshots resume');
  assert.equal(g.players.size, 4);
});

test('the same token from a second window takes the seat over: the first window is shown the door', () => {
  const r = room();
  const [a] = people(r, 1);
  ride(r, a);
  const second = new Client();
  const res = r.join(second, { token: a.token });
  assert.deepEqual([res.ok, res.seat.id], [true, a.id]);
  assert.equal(a.c.closed, 'replaced');
  assert.deepEqual(a.c.of('error').map((m) => m.why), ['replaced'], 'told in words too, in case the close is lost on the way');
  assert.equal(r.seats.get(a.id).client, second);
  // the old socket closing afterwards must not unseat the new one
  r.leave(a.c);
  assert.equal(r.seats.get(a.id).client, second);
  assert.equal(r.game.players.get(a.id).connected, true);
  a.c.clear();
  ticks(r, 3);
  assert.equal(a.c.out.length, 0, 'nothing more goes to the replaced window');
  assert.ok(second.of('s').length >= 1);
});

test('a stranger arriving mid-session takes over a bot\'s saddle; with no bots left, they wait for the next one', () => {
  const r = room();
  const [a] = people(r, 1);
  ride(r, a);
  const g = r.game;
  const bots = g.list().filter((p) => p.bot).map((p) => p.id);
  assert.equal(bots.length, 3);
  const late = new Client();
  const res = r.join(late, { name: 'Latecomer' });
  assert.equal(res.ok, true);
  assert.ok(bots.includes(res.seat.id), 'the newcomer rides a horse that was already in the posse');
  const p = g.players.get(res.seat.id);
  assert.deepEqual([p.bot, p.name, p.connected, p.autopilot], [false, 'Latecomer', true, false]);
  assert.equal(g.players.size, 4, 'nobody was added: the posse is the size it rode out at');
  assert.deepEqual(late.out.slice(0, 2).map((m) => m.t), ['welcome', 'sync']);
  assert.equal(a.c.last('lobby').players.find((q) => q.id === p.id).name, 'Latecomer');
  // a wrong token is just a stranger
  const guess = new Client();
  const r2 = r.join(guess, { name: 'Guesser', token: 'f'.repeat(32) });
  assert.equal(r2.ok, true);
  assert.equal(guess.out[0].rejoin, false);
  assert.notEqual(r2.seat.id, a.id);
  people(r, 1);
  const full = new Client();
  const no = r.join(full, { name: 'Too late' });
  assert.deepEqual([no.ok, /already ridden out/.test(no.error)], [false, true]);
});

// --- who holds the reins ---------------------------------------------------------------
test('the reins never go missing: they pass on when the host leaves, and come back to whoever returns to an empty room', () => {
  const r = room();
  const [a, b, c] = people(r, 3);
  ride(r, a);
  const host = (who) => r.hostId === who.id && r.game.players.get(who.id).host === true;
  r.leave(a.c);
  assert.ok(host(b), 'the host drops out mid-session: the next rider has the reins');
  assert.equal(r.game.players.get(a.id).host, false);
  assert.equal(c.c.last('lobby').host, b.id);
  r.leave(b.c);
  assert.ok(host(c));
  r.leave(c.c);
  assert.ok(r.emptySince > 0);
  // everyone is gone; the first one back is in charge, whoever held the reins last
  const back = new Client();
  assert.equal(r.join(back, { token: a.token }).ok, true);
  assert.ok(host(a), 'a room with one person in it has a host');
  assert.equal(back.last('lobby').host, a.id);
  assert.equal(r.game.list().filter((p) => p.host).length, 1);
  // and a returning ex-host does not take them back from somebody who is there
  const back2 = new Client();
  r.join(back2, { token: c.token });
  assert.ok(host(a));
});

test('when the session ends everyone still connected is back in the lobby together, and can ride again', () => {
  const r = room();
  const [a, b] = people(r, 2);
  ride(r, a);
  const g = r.game;
  for (const p of [a, b]) p.c.clear();
  finish(r, a);
  for (const p of [a, b]) {
    const sync = p.c.last('sync');
    assert.equal(sync.result.winner, 'posse', 'the last sync carries how it ended');
    const st = p.c.last('lobby');
    assert.deepEqual([st.phase, st.canStart, st.host], [PHASE.LOBBY, true, a.id]);
    assert.deepEqual(st.players.map((q) => [q.id, q.bot, q.ready, q.team]), [[a.id, false, false, TEAM.POSSE], [b.id, false, false, TEAM.POSSE]], 'the bots have gone home');
  }
  const quiet = a.c.out.length;
  ticks(r, 30);
  assert.equal(a.c.out.length, quiet, 'a lobby at rest sends nothing');
  // again
  lobby(r, a, 'start');
  assert.equal(g.phase, PHASE.INTRO);
  assert.deepEqual([g.day, g.players.size, g.result], [1, 4, null]);
  ticks(r, 3);
  assert.ok(b.c.last('s'));
});

test('the bots the host invited are in the lobby again after the ride, so the next one is the same size - Cuckoo and all', () => {
  const r = room();
  const [a, b] = people(r, 2);
  lobby(r, a, 'bots', { n: 3 }); // five riders: enough for a Cuckoo
  const g = r.game;
  const invited = g.list().filter((p) => p.bot).map((p) => p.id);
  ride(r, a);
  assert.deepEqual([g.players.size, g.list().filter((p) => p.cuckoo).length], [5, 1]);
  a.c.clear();
  finish(r, a);
  const st = a.c.last('lobby');
  assert.deepEqual(st.players.map((q) => [q.id, q.bot, q.ready, q.team]),
    [[a.id, false, false, TEAM.POSSE], [b.id, false, false, TEAM.POSSE], ...invited.map((id) => [id, true, true, TEAM.POSSE])],
    'the same five: the people to say when they are ready, the bots ready already');
  assert.equal(g.list().some((p) => p.cuckoo), false, 'and nobody brings the last ride\'s secret into the lobby');
  lobby(r, a, 'start');
  assert.deepEqual([g.phase, g.players.size, g.list().filter((p) => p.cuckoo).length], [PHASE.INTRO, 5, 1], 'five again, so a Cuckoo again');
  // the host can still send them home, and then the saddles are filled for one ride only
  act(r, a, 'dbg', { cmd: 'skip' });
  finish(r, a);
  lobby(r, a, 'bots', { n: 0 });
  assert.deepEqual(g.list().map((p) => p.id), [a.id, b.id]);
  ride(r, a);
  assert.equal(g.players.size, 4, 'two fill-ins make up the four');
  finish(r, a);
  assert.deepEqual(g.list().map((p) => p.id), [a.id, b.id], 'and they are gone again afterwards');
});

test('a rider who was away when the session ended can still come back - as a new arrival, not a crash', () => {
  const r = room();
  const [a, b] = people(r, 2);
  ride(r, a);
  r.leave(b.c);
  finish(r, a);
  const g = r.game;
  assert.deepEqual(g.list().map((p) => p.id), [a.id], 'the empty chair was cleared with the bots');
  assert.equal(r.seats.has(b.id), false, 'and its seat with it');
  const back = new Client();
  const res = r.join(back, { name: 'Bo', token: b.token });
  assert.equal(res.ok, true);
  assert.equal(back.out[0].t, 'welcome');
  assert.equal(back.out[0].rejoin, false, 'the old seat is gone: this is a fresh one');
  assert.equal(g.players.has(res.seat.id), true);
  // and everything that client can now send is safe to handle
  const me = { c: back, id: res.seat.id };
  for (const a2 of ['role', 'ready', 'name', 'bots', 'start']) assert.doesNotThrow(() => lobby(r, me, a2, { role: 'tail', on: true, name: 'Bo', n: 2 }));
  assert.equal(g.players.get(res.seat.id).role, 'tail');
  assert.equal(g.phase, PHASE.LOBBY, 'not the host: no start');
  assert.deepEqual(a.c.last('lobby').players.map((p) => p.name), ['Rider 1', 'Bo']);
});

test('even a seat whose rider has vanished from the game cannot bring the room down', () => {
  const r = room();
  const [a, b] = people(r, 2);
  // the worst case by hand: the game forgot a player the room still has a seat for
  r.game.players.delete(b.id);
  r.game.order = r.game.order.filter((id) => id !== b.id);
  for (const m of [{ t: 'lobby', a: 'role', role: 'tail' }, { t: 'lobby', a: 'ready', on: true }, { t: 'lobby', a: 'name', name: 'x' }, { t: 'act', a: 'chat', text: 'hi' }, { t: 'in', s: 1, mx: 1 }]) {
    assert.doesNotThrow(() => r.onMessage(b.c, m));
  }
  assert.doesNotThrow(() => ticks(r, 3));
  assert.doesNotThrow(() => r.join(new Client(), { token: b.token }));
  assert.equal(a.c.last('lobby').players.some((p) => p.id === undefined), false);
});

// --- what a client may send ------------------------------------------------------------
test('nothing a client sends can throw, and nothing it claims is taken on trust', () => {
  const r = room();
  const [a, b] = people(r, 2);
  const junk = [null, undefined, 0, 'hello', [], {}, { t: 5 }, { t: 'lobby' }, { t: 'lobby', a: 7 }, { t: 'lobby', a: 'role' }, { t: 'lobby', a: 'bots', n: 'many' },
    { t: 'act' }, { t: 'act', a: null }, { t: 'act', a: 'toString' }, { t: 'act', a: 'constructor' }, { t: 'act', a: '__proto__' }, { t: 'act', a: 'chat' }, { t: 'act', a: 'chat', text: { toString: null } },
    { t: 'in' }, { t: 'in', s: 'x', mx: 'NaN', mz: {}, yaw: [], b: 'all', ax: 1e308, az: -1e308 }, { t: 'ping' }, { t: 'nope' }];
  for (const m of junk) assert.doesNotThrow(() => r.onMessage(a.c, m), JSON.stringify(m));
  for (const m of junk) assert.doesNotThrow(() => r.onMessage(new Client(), m), 'from a socket that never joined');
  assert.equal(r.game.phase, PHASE.LOBBY);
  ride(r, a);
  for (const m of junk) assert.doesNotThrow(() => r.onMessage(b.c, m), JSON.stringify(m));
  const g = r.game, pb = g.players.get(b.id);
  // wild inputs are clamped before they reach the simulation
  r.onMessage(b.c, { t: 'in', s: 1e6, mx: 50, mz: -50, yaw: 999, b: 0xffffffff, ax: 1e9, az: -1e9 });
  ticks(r, 2);
  assert.ok(Math.abs(pb.inp.mx) <= 1 && Math.abs(pb.inp.mz) <= 1 && Math.abs(pb.inp.yaw) <= 7 && Math.abs(pb.inp.ax) <= 700 && Math.abs(pb.inp.az) <= 700);
  ticks(r, 120);
  for (const v of [pb.body.x, pb.body.y, pb.body.z, pb.body.vx, pb.body.vz]) assert.ok(Number.isFinite(v));
  assert.ok(Math.hypot(pb.body.vx, pb.body.vz) < 8, 'no faster than a chameleon can run');
  // a guest cannot use the debug door unless the room was opened with it, cannot act for anyone else,
  // and cannot name a vote, an egg or an ability into being
  const strict = room({ debug: false });
  const [h] = people(strict, 1);
  lobby(strict, h, 'start');
  act(strict, h, 'dbg', { cmd: 'skip' });
  assert.equal(strict.game.phase, PHASE.INTRO, 'no debug commands on a public server');
  const before = JSON.stringify([...g.eggs.values()].map((e) => [e.id, e.state, e.hp]));
  for (const m of [{ t: 'act', a: 'poll', side: 'a' }, { t: 'act', a: 'vote', id: a.id }, { t: 'act', a: 'whistle' }, { t: 'act', a: 'swap' }, { t: 'act', a: 'toss' }, { t: 'act', a: 'dest', nest: 'roost' }, { t: 'act', a: 'again' }, { t: 'act', a: 'haul' }, { t: 'act', a: 'horn' }]) {
    assert.doesNotThrow(() => r.onMessage(b.c, m));
  }
  ticks(r, 2);
  assert.equal(JSON.stringify([...g.eggs.values()].map((e) => [e.id, e.state, e.hp])), before, 'wishing does not move an egg');
  assert.equal(g.phase, PHASE.TRAIL);
});

test('ping is answered, chat is cleaned and rate-limited, and the room keeps count of what it sends', () => {
  const r = room();
  const [a, b] = people(r, 2);
  r.onMessage(a.c, { t: 'ping', c: 77 });
  assert.deepEqual(a.c.last('pong'), { t: 'pong', c: 77, k: r.game.tick });
  ride(r, a);
  for (const p of [a, b]) p.c.clear();
  act(r, a, 'chat', { text: '  howdy\u0007 <b>partner</b>  ' });
  act(r, a, 'chat', { text: 'again, at once' });
  act(r, a, 'chat', { text: 'x'.repeat(500) });
  ticks(r, 3);
  const heard = b.c.of('s').flatMap((s) => s.ev || []).filter((e) => e.e === 'chat');
  assert.deepEqual(heard.map((e) => [e.id, e.text]), [[a.id, 'howdy  <b>partner</b>']], 'one line through, control characters gone, and it is text - the client never renders it as markup');
  ticks(r, 30);
  act(r, a, 'chat', { text: 'y'.repeat(500) });
  ticks(r, 3);
  const long = b.c.of('s').flatMap((s) => s.ev || []).filter((e) => e.e === 'chat').pop();
  assert.equal(long.text.length, 140);
  assert.ok(r.stats.ticks > 30 && r.stats.msgs > 0 && r.stats.bytes > 0 && r.stats.maxStepMs >= 0);
});

test('a rider who reloads the page and comes back is obeyed from the very first key', () => {
  const r = room();
  const [a, b] = people(r, 2);
  ride(r, a);
  const g = r.game, pb = g.players.get(b.id);
  const key = (c, s, mz) => r.onMessage(c, { t: 'in', s, mx: 0, mz, yaw: 0, b: 0, ax: 0, az: 0 });
  // b has been playing a while: its inputs are numbered into the thousands
  for (let s = 4000; s < 4030; s++) { key(b.c, s, 0); ticks(r, 1); }
  assert.equal(pb.lastSeq, 4029);
  assert.equal(b.c.last('s').me.a, 4029, 'each snapshot says which input it has caught up to');
  r.leave(b.c);
  ticks(r, 20);
  // the reloaded page knows nothing of that: it counts from one again
  const back = new Client();
  assert.equal(r.join(back, { token: b.token }).ok, true);
  assert.equal(pb.mount, null);
  const at = [pb.body.x, pb.body.z];
  for (let s = 1; s <= 45; s++) { key(back, s, 1); ticks(r, 1); }
  assert.ok(Math.hypot(pb.body.x - at[0], pb.body.z - at[1]) > 1.5, `walked ${Math.hypot(pb.body.x - at[0], pb.body.z - at[1]).toFixed(2)} m on the new page's inputs`);
  const ack = back.last('s').me.a; // a snapshot goes out every third tick, so the last one may be two inputs behind
  assert.ok(ack >= 45 - SNAP_EVERY && ack <= 45, `and the acknowledgements follow the new numbering (${ack})`);
  // the page that was left behind has no say any more
  const was = [pb.body.x, pb.body.z, pb.lastSeq];
  for (let s = 9000; s < 9010; s++) { key(b.c, s, -1); }
  ticks(r, 1);
  assert.ok(pb.lastSeq < 9000 && pb.inputs.length === 0, 'nothing from a socket that no longer holds the seat is queued');
  assert.ok(Math.hypot(pb.body.x - was[0], pb.body.z - was[1]) < 0.2);
});

test('inputs that arrive late and all at once are caught up on two a tick - and a key tapped in one of them is still a key tapped', () => {
  const r = room();
  const [a, b] = people(r, 2);
  ride(r, a);
  const g = r.game, pb = g.players.get(b.id);
  const key = (s, btn) => r.onMessage(b.c, { t: 'in', s, mx: 0, mz: 0, yaw: 0, b: btn, ax: 0, az: 0 });
  for (let s = 1; s <= 3; s++) { key(s, 0); ticks(r, 1); }
  assert.deepEqual([pb.body.ground, pb.inputs.length], [true, 0]);
  // a hiccup: ten inputs land together, and the jump key was down for exactly one of them
  for (let s = 4; s <= 13; s++) key(s, s === 4 ? BTN.JUMP : 0);
  assert.equal(pb.inputs.length, 10);
  ticks(r, 1);
  assert.equal(pb.lastSeq, 5, 'two inputs eaten in one tick to catch up');
  ticks(r, 3);
  assert.ok(!pb.body.ground && pb.body.y > g.world.heightAt(pb.body.x, pb.body.z) + 0.05, 'the jump in the input that was skipped over still happened');
  ticks(r, 4);
  assert.equal(pb.inputs.length, 0, 'and the backlog is gone within a few ticks, so the lag never builds up');
  assert.equal(pb.lastSeq, 13);
  // a key that is simply held is not pressed twice by being caught up on
  ticks(r, 90);
  assert.equal(pb.body.ground, true);
  for (let s = 14; s <= 23; s++) key(s, 0);
  ticks(r, 6);
  assert.equal(pb.body.ground, true, 'no key, no jump');
});

test('a message is a flat bag of plain values, checked once at the door: no handler is ever handed an object', () => {
  for (const good of [{ t: 'in', s: 1, mx: 0.5, yaw: null, b: 3 }, { t: 'act', a: 'chat', text: 'hi' }, { t: 'lobby', a: 'ready', on: true }, { t: 'x' }]) assert.equal(plainMessage(good), true, JSON.stringify(good));
  for (const bad of [null, undefined, 7, 'in', [], [{ t: 'in' }], {}, { t: 1 }, { t: null }, { t: 'in', s: {} }, { t: 'in', s: [1] }, { t: 'act', a: 'chat', text: spike() }, { t: spike() }]) assert.equal(plainMessage(bad), false, JSON.stringify(bad));
  // and the room holds to it, in the lobby and on the trail, for people who are in and people who are not
  const r = room();
  const [a, b] = people(r, 2);
  const sharp = () => [
    { t: 'in', s: spike(), mx: spike(), mz: spike(), yaw: spike(), b: spike(), ax: spike(), az: spike() },
    { t: 'lobby', a: 'name', name: spike() }, { t: 'lobby', a: 'role', role: spike() }, { t: 'lobby', a: 'bots', n: spike() }, { t: 'lobby', a: spike() },
    { t: 'act', a: spike() }, { t: 'act', a: 'emote', k: spike() }, { t: 'act', a: 'ping', x: spike(), z: spike(), k: spike() }, { t: 'act', a: 'chat', text: spike() },
    { t: 'act', a: 'dbg', cmd: spike() }, { t: 'act', a: 'dbg', cmd: 'cuckoo', id: spike() }, { t: 'act', a: 'dbg', cmd: 'day', n: spike() }, { t: 'act', a: 'dbg', cmd: 'tp', x: spike(), z: spike() },
    { t: 'act', a: 'dest', nest: spike() }, { t: 'act', a: 'photo', id: spike(), yaw: spike() }, { t: 'act', a: 'accuse', target: spike() }, { t: 'act', a: 'vote', yes: spike() }, { t: 'act', a: 'poll', side: spike() },
    { t: 'ping', c: spike() }, { t: spike() },
  ];
  for (const m of sharp()) assert.doesNotThrow(() => r.onMessage(a.c, m), JSON.stringify(m));
  assert.deepEqual([r.game.players.get(a.id).name, r.game.players.size], ['Rider 1', 2]);
  lobby(r, b, 'ready', { on: true, extra: {} });
  assert.equal(r.game.players.get(b.id).ready, false, 'a message with anything nested in it is dropped whole, however reasonable the rest of it looks');
  ride(r, a);
  for (const m of sharp()) assert.doesNotThrow(() => r.onMessage(b.c, m), JSON.stringify(m));
  ticks(r, 3);
  assert.equal(r.game.phase, PHASE.TRAIL);
  // the same things said straight to the game (solo play has no socket in between) are refused, not thrown
  const g = r.game;
  for (const m of sharp()) { assert.doesNotThrow(() => g.handleAction(b.id, m), JSON.stringify(m)); assert.doesNotThrow(() => g.handleInput(b.id, m)); }
  for (const m of [null, undefined, 5, 'x']) { assert.doesNotThrow(() => g.handleAction(b.id, m)); assert.doesNotThrow(() => g.handleInput(b.id, m)); }
  for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) assert.equal(g.handleAction(b.id, { t: 'act', a: name }), false, `'${name}' is not an action`);
  ticks(r, 3);
  // a hello is no different
  for (const hello of [null, undefined, 7, 'x', {}, { name: spike(), token: spike() }, { name: [], token: 5 }, { name: 'ok', token: {} }]) {
    const c = new Client();
    let res;
    assert.doesNotThrow(() => { res = r.join(c, hello); }, JSON.stringify(hello));
    if (res.ok) assert.ok(typeof g.players.get(res.seat.id).name === 'string' && g.players.get(res.seat.id).name.length > 0);
  }
});

test('nothing said in the lobby is saved up for the session, and nothing there is an action', () => {
  const r = room();
  const [a, b] = people(r, 2);
  for (const m of [{ t: 'act', a: 'chat', text: 'anyone here?' }, { t: 'act', a: 'emote', k: 'howdy' }, { t: 'act', a: 'ping', x: 1, z: 2 }, { t: 'act', a: 'role', role: 'tail' }, { t: 'act', a: 'dbg', cmd: 'skip' }]) r.onMessage(b.c, m);
  assert.equal(r.game.events.length, 0);
  assert.equal(r.game.handleAction(b.id, { a: 'chat', text: 'straight to the game' }), false, 'the game itself says so too');
  ride(r, a);
  const heard = [a, b].flatMap((p) => p.c.of('s').flatMap((s) => s.ev || [])).filter((e) => e.e === 'chat' || e.e === 'emote' || e.e === 'ping');
  assert.deepEqual(heard, [], 'the session does not open with the lobby\'s leftovers');
});

test('a tick that throws costs one tick; a session that cannot tick at all is called off, and the room lives on', () => {
  const r = room();
  const [a, b] = people(r, 2);
  lobby(r, b, 'role', { role: 'eyes' });
  ride(r, a);
  const g = r.game, think = g.botThink, said = [], error = console.error;
  console.error = (...x) => said.push(x.join(' '));
  try {
    // one bad tick in a good session
    let bad = 1;
    g.botThink = (...x) => { if (bad-- > 0) throw new Error('one bad tick'); return think(...x); };
    const k0 = g.tick;
    assert.doesNotThrow(() => crank(r, 4));
    assert.deepEqual([r.stats.faults, r.faults, r.game === g, g.phase], [1, 0, true, PHASE.TRAIL], 'counted, logged, and the session carries on');
    assert.ok(g.tick >= k0 + 4);
    assert.ok(said.length === 1 && /room TEST/.test(said[0]) && /one bad tick/.test(said[0]));
    // a session that fails every time
    g.botThink = () => { throw new Error('stuck'); };
    for (const p of [a, b]) p.c.clear();
    assert.doesNotThrow(() => crank(r, 29));
    assert.equal(r.game, g, 'twenty-nine bad ticks in a row: still trying');
    assert.doesNotThrow(() => crank(r, 1));
    const ng = r.game;
    assert.notEqual(ng, g, 'thirty: this session is not coming back');
    assert.equal(ng.phase, PHASE.LOBBY);
    assert.deepEqual(ng.list().map((p) => [p.id, p.name, p.role, p.bot, p.host]), [[a.id, 'Rider 1', g.players.get(a.id).role, false, true], [b.id, 'Rider 2', 'eyes', false, false]], 'the same riders, in the same seats, on the chameleons they chose - and no bots');
    assert.ok(ng.tick > g.tick, 'the clock runs on: a client never sees time go backwards');
    for (const p of [a, b]) {
      assert.equal(p.c.of('sync').length, 1);
      const st = p.c.last('lobby');
      assert.match(st.notice, /called off/, 'and everyone is told why they are back');
      assert.deepEqual([st.phase, st.host, st.canStart], [PHASE.LOBBY, a.id, true]);
    }
    assert.ok(said.length <= 6, 'a stuck session does not fill the log');
    assert.equal(r.join(new Client(), { token: b.token }).seat.id, b.id, 'tokens still open their seats');
    // and they can ride again
    lobby(r, a, 'start');
    assert.equal(ng.phase, PHASE.INTRO);
    assert.equal(a.c.last('lobby').notice, undefined, 'the notice is not carried into the next session');
    a.c.clear();
    assert.doesNotThrow(() => crank(r, 6));
    assert.ok(a.c.of('s').length >= 1 && a.c.last('s').k > g.tick);
    assert.equal(r.faults, 0);
  } finally { console.error = error; }
  // an absent rider's seat does not survive a session that was called off
  const s = room();
  const [h, gone] = people(s, 2);
  ride(s, h);
  s.leave(gone.c);
  s.abandon('test');
  assert.deepEqual([[...s.seats.keys()], s.game.list().map((p) => p.id)], [[h.id], [h.id]]);
});

test('room codes are four letters nobody will misread, and never one already taken', () => {
  const seen = new Set();
  for (let i = 0; i < 400; i++) {
    const code = makeRoomCode(seen);
    assert.match(code, /^[A-HJ-NP-Z]{4}$/, 'no I and no O');
    assert.equal(seen.has(code), false);
    seen.add(code);
  }
  assert.ok(ROLES.length === 4);
});
