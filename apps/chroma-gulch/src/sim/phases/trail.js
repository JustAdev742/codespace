// THE TRAIL: pick a nest, then get the crate there in one piece. No enemies, no clock to
// race - the only pressure is the eggs rattling in the back.
import { PHASE, TEAM, DAYS } from '../../shared/constants.js';
import { runWorld, FREE, tally, voters, debugAction, reportFakes } from './common.js';
import * as Players from '../players.js';
import * as Vehicles from '../vehicles.js';
import { quatYaw, angleDiff } from '../../shared/math.js';
import * as Cuckoo from '../cuckoo.js';
import * as Combat from '../combat.js';
import { SEAT_R } from './campfire.js';

const ARRIVE_R = 11;
const MAX_STRAW = 4;

function options(game) {
  return game.world.nests.filter((n) => !n.final && !game.visited.includes(n.id)).map((n) => n.id);
}
function chooseDestination(game, id) {
  game.nest = game.world.nests.find((n) => n.id === id);
  game.state.dest = id;
  game.setSub('travel');
  game.emit('destination', { nest: id, name: game.nest.name });
  game.note(`Day ${game.day}: the posse rides for ${game.nest.name}`, 'day');
}

/** The trail ends: riders step down, stragglers are whistled in, and the raid begins. */
function rideIn(game) {
  const st = game.nest.staging;
  for (const p of game.list()) {
    if (p.mount) Vehicles.dismount(game, p, true);
    if (p.team !== TEAM.BIRD && Players.distTo(p, st.x, st.z) > 32) {
      const a = game.rng.range(0, Math.PI * 2);
      Players.placeAt(game, p, st.x + Math.sin(a) * 6, st.z + Math.cos(a) * 6);
    }
  }
  game.setPhase(game.nest.final ? PHASE.BOSS : PHASE.RAID);
}

export default {
  enter(game) {
    game.refreshRules();
    game.crate.cracksToday = 0;
    game.priv.dayStart = game.crate.count;
    game.buggyLocked = false;
    Cuckoo.newDay(game);
    game.priv.trailForced = false;
    // everybody gets up from their log and stands just behind it (nobody starts the day inside a seat)
    const fire = (game.priv.camp && game.priv.camp.camp) || game.world.townCamp;
    for (const p of game.list()) {
      p.seated = false; p.destVote = null;
      const dx = p.body.x - fire.x, dz = p.body.z - fire.z, d = Math.hypot(dx, dz);
      if (!p.mount && Math.abs(d - SEAT_R) < 0.5) Players.placeAt(game, p, fire.x + (dx / d) * (SEAT_R + 0.85), fire.z + (dz / d) * (SEAT_R + 0.85), p.body.yaw);
    }
    if (game.day > 1) {
      // the string of horses and the plane are brought up to camp each morning
      const b = game.buggy.s.p, camp = game.priv.camp ? game.priv.camp.camp : game.world.townCamp;
      const dir = Math.atan2(b[0] - camp.x, b[2] - camp.z);
      Vehicles.bringHorses(game, camp.x - Math.sin(dir) * 9, camp.z - Math.cos(dir) * 9, dir);
      Vehicles.parkPlane(game, camp.x + Math.cos(dir) * 16, camp.z - Math.sin(dir) * 16, dir + Math.PI / 2);
    }
    if (game.day >= DAYS) {
      game.state = { options: ['roost'], votes: {}, dest: null, final: 1 };
      game.sub = 'plan';
    } else {
      game.state = { options: options(game), votes: {}, dest: null };
      game.sub = 'plan';
    }
    reportFakes(game, 'dawn');
    game.debugSkip = () => {
      if (!game.nest) chooseDestination(game, game.state.options[0]);
      const st = game.nest.staging;
      Vehicles.parkBuggy(game, st.x, st.z, st.yaw);
      rideIn(game);
    };
  },
  update(game, dt) {
    runWorld(game, dt, FREE);
    Cuckoo.update(game, dt);
    const st = game.state, rules = game.rules;
    if (game.sub === 'plan') {
      const vs = voters(game);
      const all = vs.length > 0 && vs.every((p) => st.votes[p.id]);
      const limit = st.final ? 7 : rules.planTime;
      if (game.subT >= limit || (all && game.subT > 2)) {
        const res = tally(st.votes, st.options, (tied) => game.rng.pick(tied));
        chooseDestination(game, res.winner);
      }
      return;
    }
    const nest = game.nest, bug = game.buggy, s = bug.s;
    const dist = Math.hypot(s.p[0] - nest.staging.x, s.p[2] - nest.staging.z);
    st.dist = Math.round(dist);
    if (game.sub === 'travel') {
      if (dist < ARRIVE_R && Math.abs(s.speed) < 1 && s.up > 0.8) {
        game.setSub('gather');
        if (game.crate.cracksToday === 0 && game.crate.count > 0 && !game.priv.trailForced) {
          for (const p of game.posse()) Players.addSuper(game, p, 0.2);
          game.emit('smoothRide', {});
        }
        game.emit('arrived', { nest: nest.id });
      } else if (game.phaseT > rules.trailCap) {
        // nightfall: nobody is left behind, the buggy is brought in
        game.priv.trailForced = true;
        Vehicles.parkBuggy(game, nest.staging.x, nest.staging.z, nest.staging.yaw);
        game.emit('nightfall', {});
      } else if (game.phaseT > rules.trailWarn && !st.warn) { st.warn = 1; game.emit('dusk', {}); }
      return;
    }
    if (game.sub === 'gather') {
      if (dist > ARRIVE_R + 6) { game.setSub('travel'); return; }
      const posse = game.posse();
      const near = posse.filter((p) => Players.distTo(p, nest.staging.x, nest.staging.z) < 32);
      st.near = near.length; st.need = posse.length;
      if (game.subT >= rules.gatherTime || (near.length === posse.length && game.subT > 3)) {
        rideIn(game);
      }
    }
  },
  actions: {
    dbg: debugAction,
    toss: Combat.ACTIONS.toss,
    dest(game, p, m) {
      const st = game.state;
      if (game.sub !== 'plan' || p.team !== TEAM.POSSE || !st.options.includes(m.nest)) return false;
      st.votes[p.id] = m.nest;
      game.emit('destVote', { id: p.id, nest: m.nest });
    },
    /** Photograph a landmark: must be close and actually in frame. Each landmark pays out once. */
    photo(game, p, m) {
      if (p.team === TEAM.BIRD || p.dazed > 0) return false;
      const lm = game.world.landmarks.find((l) => l.id === m.id);
      if (!lm || game.priv.photos?.has(lm.id)) return false;
      const b = p.body;
      const dist = Math.hypot(lm.x - b.x, lm.z - b.z);
      const yaw = Number.isFinite(m.yaw) ? m.yaw : b.yaw;
      if (dist > 75 || dist < 4 || Math.abs(angleDiff(yaw, Math.atan2(lm.x - b.x, lm.z - b.z))) > 0.5) return false;
      (game.priv.photos || (game.priv.photos = new Set())).add(lm.id);
      p.photos.add(lm.id); p.stats.photos++; p.day.photos++;
      const gain = game.crate.straw < MAX_STRAW ? 1 : 0;
      game.crate.straw += gain;
      game.emit('photo', { id: p.id, lm: lm.id, name: lm.name, straw: game.crate.straw, gain });
      game.note(`${p.name} photographed ${lm.name}`, 'photo');
    },
  },
};

export { quatYaw };
