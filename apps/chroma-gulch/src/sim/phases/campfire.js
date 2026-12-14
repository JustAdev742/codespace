// THE CAMPFIRE: the crate is counted where everyone can see. Cracks, losses and painted
// stones come out; so does the day's record of who did what. Anyone may call a vote to throw
// somebody out of the posse - nobody ever leaves the game - and the night ends with a
// would-you-rather that bends tomorrow's rules.
import { PHASE, TEAM, DAYS } from '../../shared/constants.js';
import { POLLS, HEAT, CLEAN_BONUS } from '../../shared/rules.js';
import { runWorld, STILL, debugAction, voters } from './common.js';
import * as Players from '../players.js';
import * as Eggs from '../eggs.js';
import * as Vehicles from '../vehicles.js';
import * as Cuckoo from '../cuckoo.js';
import { makeResult } from '../results.js';

export const SEAT_R = 3.4; // eight log seats in a ring, one every 45 degrees
export const MIN_POSSE = 3; // a vote can never thin the posse below this
const VERDICT_TIME = 7;
const RESULT_TIME = 7.5;
const TALLY_LEAD = 2.6, TALLY_TAIL = 3.2;

function seatPlayers(game, camp) {
  const all = game.list(), seats = {};
  all.forEach((p, i) => {
    const k = Math.floor((i * 8) / Math.max(all.length, 1)) % 8;
    const a = k * (Math.PI / 4);
    if (p.mount) Vehicles.dismount(game, p, true);
    const b = p.body;
    b.x = camp.x + Math.sin(a) * SEAT_R; b.z = camp.z + Math.cos(a) * SEAT_R; b.y = game.world.heightAt(b.x, b.z);
    b.vx = b.vy = b.vz = 0; b.ground = true; b.yaw = a + Math.PI;
    p.teleported = true; p.seated = true; p.accused = false; p.campReady = false;
    p.paint = null; p.paintInt = -1; p.paintCover = 0;
    seats[p.id] = k;
  });
  return seats;
}

function pickPoll(game) {
  let pool = POLLS.filter((q) => !game.usedPolls.includes(q.id));
  // an extra vote "tomorrow night" means nothing on the eve of the last day
  if (game.day >= DAYS - 1) pool = pool.filter((q) => q.id !== 'fakes-or-vote');
  if (!pool.length) pool = POLLS.filter((q) => q.id !== 'fakes-or-vote');
  return game.rng.pick(pool);
}

function startVote(game, by, target) {
  const st = game.state, c = game.priv.camp;
  c.talkLeft = Math.max(8, game.rules.campTalkTime - c.talked);
  st.votesLeft--;
  by.accused = true;
  st.vote = { target: target.id, by: by.id, votes: { [by.id]: 1 } };
  game.emit('accuse', { by: by.id, target: target.id });
  game.note(`${by.name} called a vote on ${target.name}`, 'vote');
  game.setSub('vote');
}
function resolveVote(game) {
  const st = game.state, v = st.vote;
  const target = game.players.get(v.target);
  let yes = 0, no = 0;
  for (const id in v.votes) { if (v.votes[id]) yes++; else no++; }
  const out = yes > no && yes >= 2 && game.posse().length > MIN_POSSE;
  let was = '';
  if (out) {
    if (target.cuckoo) {
      // unmasked: it sheds the suit and goes back to the gang, and plays the rest against the posse
      was = 'cuckoo';
      target.team = TEAM.BIRD; target.swaps = 0; target.card = null; target.canSwap = false;
      game.priv.cuckooOut = game.day;
    } else {
      was = 'loyal';
      target.team = TEAM.RANGER;
    }
    game.rosterDirty = true;
    game.note(`${target.name} was thrown out of the posse (${was === 'cuckoo' ? 'the Cuckoo' : 'loyal'})`, 'vote');
  } else game.note(`The vote on ${target.name} failed ${yes}-${no}`, 'vote');
  st.verdict = { target: v.target, out: out ? 1 : 0, was, yes, no };
  st.vote = null;
  game.emit('verdict', st.verdict);
  game.setSub('verdict');
}

function openPoll(game) {
  game.state.vote = null; game.state.verdict = null;
  game.setSub('poll');
}
function closePoll(game) {
  const st = game.state, c = game.priv.camp, poll = c.poll;
  const vs = voters(game);
  let a = 0, b = 0;
  for (const p of vs) { const v = st.pollVotes[p.id]; if (v === 'a') a++; else if (v === 'b') b++; }
  let side, tied = 0, by = 0;
  if (a !== b) side = a > b ? 'a' : 'b';
  else {
    // a tie goes to whoever carried the most eggs today
    tied = 1;
    const ranked = vs.filter((p) => st.pollVotes[p.id]).sort((x, y) => y.day.carried - x.day.carried);
    if (ranked.length) { side = st.pollVotes[ranked[0].id]; by = ranked[0].id; } else side = game.rng.chance(0.5) ? 'a' : 'b';
  }
  const opt = poll[side];
  game.modifiers = [{ poll: poll.id, side, label: opt.label, detail: opt.detail, effects: opt.effects }];
  if (c.heat) game.modifiers.push(HEAT); // an alarm today is a warier gang tomorrow
  game.usedPolls.push(poll.id);
  st.result = { id: poll.id, side, label: opt.label, detail: opt.detail, a, b, tied, by };
  const ck = Cuckoo.hidden(game);
  if (ck && ck.card && ck.card.poll === poll.id) {
    const won = ck.card.want === side;
    if (won) ck.bonusSwaps = (ck.bonusSwaps || 0) + 1;
    game.emit('card', { won: won ? 1 : 0 }, { to: ck.id });
    game.note(`The Cuckoo ${won ? 'won' : 'lost'} its poll card`, 'cuckoo');
  }
  for (const p of game.list()) p.card = null;
  game.emit('pollResult', st.result);
  game.note(`Poll: "${opt.label}" won ${Math.max(a, b)}-${Math.min(a, b)}`, 'poll');
  game.setSub('result');
}

export default {
  enter(game) {
    const nest = game.nest, rules = game.rules, w = game.world;
    const camp = (nest && nest.camp) || w.townCamp;
    game.buggyLocked = true;
    // the buggy is drawn up beside the fire, on the side the trail came in from
    const dir = nest ? Math.atan2(nest.staging.x - camp.x, nest.staging.z - camp.z) : 0;
    Vehicles.parkBuggy(game, camp.x + Math.sin(dir) * 9.5, camp.z + Math.cos(dir) * 9.5, dir + Math.PI / 2);
    const seats = seatPlayers(game, camp);

    const res = game.priv.dayResult || { name: nest ? nest.name : '', outcome: 'clean', haul: 0, clutch: 0, smashed: 0, lost: 0, alarm: null };
    const eggs = Eggs.crateEggs(game);
    const list = eggs.map((e) => [e.id, e.fake ? 2 : e.hp >= 2 ? 0 : 1]);
    game.rng.shuffle(list);
    const fake = list.filter((x) => x[1] === 2).length, cracked = list.filter((x) => x[1] === 1).length;
    const poll = pickPoll(game);
    const ck = Cuckoo.hidden(game);
    if (ck) ck.card = { poll: poll.id, want: game.rng.chance(0.5) ? 'a' : 'b' };
    const heat = !!res.alarm && game.day < DAYS;
    game.priv.camp = { camp, poll, heat, talked: 0, talkLeft: rules.campTalkTime, tallyTime: TALLY_LEAD + list.length * rules.campTallyPerEgg + TALLY_TAIL, fakes: fake };
    game.state = {
      camp: [Math.round(camp.x * 10) / 10, Math.round(camp.z * 10) / 10], seats,
      tally: { eggs: list, per: rules.campTallyPerEgg, lead: TALLY_LEAD, good: list.length - fake - cracked, cracked, fake },
      report: {
        nest: res.name, outcome: res.outcome, alarm: res.alarm, start: game.priv.dayStart ?? 0, haul: res.haul, clutch: res.clutch, lost: res.lost,
        clean: res.clean ? CLEAN_BONUS : 0, heat: heat ? HEAT.detail : '',
        rows: game.list().map((p) => { const d = p.day; return [p.id, d.carried, d.banked, d.spotted, d.dazed, Math.round(d.drove), d.cracks, d.peeks, d.hits, d.photos]; }),
        horns: game.list().filter((p) => p.day.horns > 0).map((p) => [p.id, p.day.horns]),
      },
      poll: { id: poll.id, q: poll.question, a: { label: poll.a.label, detail: poll.a.detail }, b: { label: poll.b.label, detail: poll.b.detail } },
      pollVotes: {}, votesLeft: rules.votesPerCampfire, vote: null, verdict: null, result: null, ready: [], talk: rules.campTalkTime,
      last: game.day >= DAYS - 1 ? 1 : 0,
    };
    game.sub = 'tally';
    game.debugSkip = () => {
      // tests: jump to the end of whatever part of the night this is
      if (game.sub === 'tally') game.subT = 1e9; else if (game.sub === 'talk') game.priv.camp.talked = 1e9; else game.subT = 1e9;
    };
    game.debugCmd = (cmd, m, p) => {
      // tests: the whole posse votes this player (default: the caller) out, here and now
      if (cmd !== 'out' || game.sub !== 'talk') return false;
      const target = game.players.get(String(m.id ?? p.id));
      if (!target || target.team !== TEAM.POSSE) return false;
      startVote(game, voters(game).find((x) => x !== target) || p, target);
      for (const v of voters(game)) game.state.vote.votes[v.id] = 1;
      resolveVote(game);
      return true;
    };
  },
  exit(game) { game.debugCmd = null; for (const p of game.list()) { p.seated = false; p.card = null; } },

  update(game, dt) {
    runWorld(game, dt, STILL);
    const st = game.state, c = game.priv.camp, rules = game.rules;
    switch (game.sub) {
      case 'tally': {
        if (game.subT < c.tallyTime) return;
        // the painted stones go on the fire
        let burned = 0;
        for (const e of Eggs.crateEggs(game)) if (e.fake) { Eggs.removeEgg(game, e); burned++; }
        game.priv.fakesFound = (game.priv.fakesFound || 0) + burned;
        if (burned) game.note(`${burned} fake egg${burned === 1 ? '' : 's'} found in the crate`, 'egg');
        if (game.crate.count === 0) {
          game.note('The crate was empty at the fire', 'end');
          game.endSession(makeResult(game, 'cuckoo', 'crate-empty'));
          return;
        }
        game.setSub('talk');
        return;
      }
      case 'talk': {
        c.talked += dt;
        st.ready.length = 0;
        let humans = 0;
        for (const p of game.list()) { if (p.bot || !p.connected) continue; humans++; if (p.campReady) st.ready.push(p.id); }
        st.talk = Math.max(0, Math.round(rules.campTalkTime - c.talked));
        const allReady = humans > 0 && st.ready.length === humans && game.subT > 2;
        if (c.talked >= rules.campTalkTime || allReady || (humans === 0 && game.subT > 9)) openPoll(game);
        return;
      }
      case 'vote': {
        const vs = voters(game);
        const all = vs.every((p) => st.vote.votes[p.id] !== undefined);
        if (game.subT >= rules.voteTime || (all && game.subT > 1.5)) resolveVote(game);
        return;
      }
      case 'verdict':
        if (game.subT >= VERDICT_TIME) {
          st.verdict = null;
          if (st.votesLeft > 0 && c.talked < rules.campTalkTime - 6) game.setSub('talk'); else openPoll(game);
        }
        return;
      case 'poll': {
        const vs = voters(game);
        const all = vs.length > 0 && vs.every((p) => st.pollVotes[p.id]);
        if (game.subT >= rules.pollTime || (all && game.subT > 2.5)) closePoll(game);
        return;
      }
      case 'result':
        if (game.subT >= RESULT_TIME) { game.nextDay(); game.setPhase(PHASE.TRAIL); }
        return;
      default: return;
    }
  },

  actions: {
    dbg: debugAction,
    /** "I've said my piece": the fire moves on once every human at it has. */
    campReady(game, p, m) { if (game.sub !== 'talk') return false; p.campReady = m.on === undefined ? true : !!m.on; },
    /** Call a vote to throw somebody out. One call per rider per night. */
    accuse(game, p, m) {
      const st = game.state;
      const target = game.players.get(m.target);
      if (game.sub !== 'talk' || p.team !== TEAM.POSSE || p.accused || st.votesLeft <= 0) return false;
      if (!target || target === p || target.team !== TEAM.POSSE) return false;
      if (game.posse().length <= MIN_POSSE) { game.emit('nope', { why: 'The posse is too thin to throw anyone out' }, { to: p.id }); return false; }
      startVote(game, p, target);
    },
    vote(game, p, m) {
      const st = game.state;
      if (game.sub !== 'vote' || p.team !== TEAM.POSSE) return false;
      st.vote.votes[p.id] = m.yes ? 1 : 0;
      game.emit('voteCast', { id: p.id, yes: m.yes ? 1 : 0 });
    },
    /** Would-you-rather. Votes are public and can be changed until the poll closes. */
    poll(game, p, m) {
      const st = game.state;
      if (game.sub !== 'poll' || p.team !== TEAM.POSSE || (m.side !== 'a' && m.side !== 'b')) return false;
      st.pollVotes[p.id] = m.side;
      game.emit('pollVote', { id: p.id, side: m.side });
    },
  },
};
export { Players };
