// THE RAID: sneak into the nest and lift the eggs. Paint is the whole trick - and an egg
// cannot be painted, so whoever carries one is in plain sight. It ends one of four ways:
// the posse rides out quietly, the crate takes the whole clutch, the watch comes back, or
// somebody is seen (or somebody whistles) and it all goes to feathers.
import { PHASE, TEAM, EGG } from '../../shared/constants.js';
import { runWorld, FREE, debugAction, finishNest, riders, nearBuggy, reportFakes } from './common.js';
import * as Players from '../players.js';
import * as Eggs from '../eggs.js';
import * as Birds from '../birds.js';
import * as Combat from '../combat.js';
import * as Cuckoo from '../cuckoo.js';
import * as Vehicles from '../vehicles.js';

export const LEAVE_R = 16; // "back at the buggy"
export const WHISTLE_FUSE = 3.2; // seconds between the Cuckoo's whistle and the alarm
const BUST_TIME = 2.8;
const LEAVE_TIME = 3;
const r6 = (v) => Math.round(v / 6) * 6;

/** The alarm goes up. `how`: 'seen' (a bird spotted `player`), 'whistle', or 'watch' (time ran out). */
function bust(game, how, player, bird) {
  if (game.sub !== 'sneak') return;
  const a = { how, by: player ? player.id : 0, bird: bird ? bird.kind : '' };
  game.priv.alarm = a;
  game.state.alarm = a;
  if (player) { player.day.spotted++; }
  for (const p of game.list()) p.leaving = false;
  game.emit('alarm', { how, by: a.by, b: bird ? bird.id : 0, x: Math.round(bird ? bird.x : game.nest.x), z: Math.round(bird ? bird.z : game.nest.z) });
  game.note(how === 'seen' ? `${player.name} was spotted at ${game.nest.name}` : how === 'whistle' ? `Somebody whistled for the gang at ${game.nest.name}` : `The watch came back at ${game.nest.name}`, 'alarm');
  game.setSub('busted');
}
function leave(game, how) {
  if (game.sub !== 'sneak') return;
  game.priv.raidEnd = how;
  game.priv.alarm = null;
  game.state.end = how;
  if (how === 'sweep') for (const p of riders(game)) Players.addSuper(game, p, 0.25);
  game.emit('rideOut', { how });
  game.setSub('leaving');
}

export default {
  enter(game) {
    const nest = game.nest, rules = game.rules;
    game.buggyLocked = true;
    const eggs = Eggs.layClutch(game, nest);
    Birds.spawnForNest(game, nest);
    Vehicles.bringHorses(game, nest.staging.x + Math.cos(nest.staging.yaw) * 8, nest.staging.z - Math.sin(nest.staging.yaw) * 8, nest.staging.yaw);
    game.priv.alarm = null;
    game.priv.fuse = 0;
    game.priv.raidEnd = '';
    for (const p of game.list()) {
      p.leaving = false; p.hidden = 0; p.whistleUsed = false;
      // a turncoat starts the raid where the gang keeps its eggs
      if (p.team === TEAM.BIRD) Players.placeAt(game, p, nest.hoard.x + 3, nest.hoard.z + 2);
    }
    game.state = { total: eggs.length, banked: 0, left: eggs.length, out: 0, limit: rules.raidTime, ready: [], need: 0, tod: rules.timeOfDay, guard: rules.specialGuard || '' };
    reportFakes(game, 'nest');
    game.sub = 'sneak';
    game.onAlarm = (bird, p) => bust(game, 'seen', p, bird);
    game.debugSkip = () => leave(game, 'clean');
    game.debugCmd = (cmd, m, p) => {
      if (cmd === 'alarm') bust(game, 'seen', p, game.birds[0] || null);
      else if (cmd === 'bank') {
        // tests: move n eggs from the nest straight into the crate
        let n = m.n | 0;
        for (const e of [...game.eggs.values()]) { if (n <= 0) break; if (e.clutch && e.state === EGG.NEST) { Eggs.setState(game, e, EGG.CRATE); n--; } }
      } else return false;
      return true;
    };
  },
  exit(game) { game.onAlarm = null; game.debugCmd = null; },

  update(game, dt) {
    runWorld(game, dt, FREE);
    Combat.update(game, dt, 'raid');
    Combat.runPending(game, dt);
    Cuckoo.update(game, dt);
    const st = game.state, rules = game.rules;
    if (game.sub === 'busted') { if (game.subT >= BUST_TIME) game.setPhase(PHASE.SHOWDOWN); return; }
    if (game.sub === 'leaving') { if (game.subT >= LEAVE_TIME) finishNest(game, { outcome: game.priv.raidEnd }); return; }

    Birds.updateStealth(game, dt);
    if (game.sub !== 'sneak') return; // a squawk finished inside updateStealth
    if (game.priv.fuse > 0) {
      game.priv.fuse -= dt;
      if (game.priv.fuse <= 0) return bust(game, 'whistle', null, null);
    }

    const c = Eggs.clutchCount(game);
    st.banked = c.crate; st.left = c.bird + c.field; st.out = c.carried + c.loose;
    const rs = riders(game);
    st.ready.length = 0;
    for (const p of rs) {
      if (p.leaving && (p.dazed > 0 || !nearBuggy(game, p, LEAVE_R + 5))) p.leaving = false;
      if (p.leaving) st.ready.push(p.id);
    }
    st.need = rs.length;
    if (rs.length > 0 && st.ready.length === rs.length) return leave(game, 'clean');
    if (c.bird + c.field + c.carried + c.loose === 0) return leave(game, 'sweep');

    if (game.subT >= rules.raidTime) {
      // the night watch comes back to its posts: anyone still inside walks straight into it
      let deep = null, dd = LEAVE_R * 1.6;
      const b = game.buggy.s.p;
      for (const p of rs) {
        if (p.cuckoo && p.team === TEAM.POSSE) continue;
        const d = Math.hypot(p.body.x - b[0], p.body.z - b[2]);
        if (d > dd) { dd = d; deep = p; }
      }
      if (!deep) return leave(game, 'dawn');
      return bust(game, 'watch', deep, null);
    }
  },

  actions: {
    dbg: debugAction,
    toss: Combat.ACTIONS.toss,
    pebble: Combat.ACTIONS.pebble,
    flinch: Combat.ACTIONS.flinch,
    /** "Ready to ride": the raid ends quietly once every rider says so from beside the buggy. */
    leave(game, p, m) {
      if (game.sub !== 'sneak' || p.team === TEAM.BIRD || p.dazed > 0) return false;
      const on = m.on === undefined ? !p.leaving : !!m.on;
      if (on && !nearBuggy(game, p, LEAVE_R)) { game.emit('nope', { why: 'Get back to the buggy first' }, { to: p.id }); return false; }
      p.leaving = on;
      game.emit('ready', { id: p.id, on: on ? 1 : 0 });
    },
    /**
     * The Cuckoo's call. Once per raid: the whole gang wakes and comes looking, and a few
     * seconds later the alarm is up whether or not they found anyone. Everybody hears it,
     * and roughly where from - which is the risk the Cuckoo takes.
     */
    whistle(game, p) {
      if (game.sub !== 'sneak' || !p.cuckoo || p.team !== TEAM.POSSE || p.whistleUsed || p.dazed > 0 || game.priv.fuse > 0) return false;
      p.whistleUsed = true;
      game.priv.fuse = WHISTLE_FUSE;
      game.priv.whistles = (game.priv.whistles || 0) + 1;
      Birds.rouse(game, game.nest.x, game.nest.z, 200, 12);
      game.emit('whistle', { x: r6(p.body.x), z: r6(p.body.z), t: WHISTLE_FUSE });
      game.note(`${p.name} whistled for the gang`, 'cuckoo');
    },
  },
};
