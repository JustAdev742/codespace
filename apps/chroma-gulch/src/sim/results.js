// How a session ended, written once on the server and shown to everyone. This is the only
// place the Cuckoo's name and the truth about the eggs are published.
import { EGG, TEAM } from '../shared/constants.js';
import * as Eggs from './eggs.js';
import * as Cuckoo from './cuckoo.js';
import { CLEAN_BONUS } from '../shared/rules.js';

const TITLES = {
  'posse:golden-out': ['THE GOLDEN EGG FLIES', 'The posse cleared the valley rim with the Golden Egg aboard.'],
  'cuckoo:crate-empty': ['THE CUCKOO\'S NEST', 'The crate came up empty at the fire. Somebody at this fire was never one of us.'],
  'cuckoo:golden-broken': ['SCRAMBLED', 'The Golden Egg is a puddle on the rocks - exactly as the Cuckoo wanted.'],
  'birds:crate-empty': ['PICKED CLEAN', 'The crate came up empty at the fire. The gangs keep their valley.'],
  'birds:golden-broken': ['SCRAMBLED', 'The Golden Egg is a puddle on the rocks. Don Gallo crows over the valley.'],
  'birds:grounded': ['GROUNDED', 'The posse never got off the mesa. The Roost keeps its treasure.'],
  'cuckoo:grounded': ['GROUNDED', 'The posse never got off the mesa - and somebody in it made sure of that.'],
};

/** @param winner 'posse' | 'cuckoo' | 'birds'  @param reason see TITLES */
export function makeResult(game, winner, reason, extra = {}) {
  const ck = Cuckoo.findCuckoo(game);
  // a broken or lost egg is the Cuckoo's win only if there is a Cuckoo in this posse
  if (winner === 'birds' && ck) winner = 'cuckoo';
  if (winner === 'cuckoo' && !ck) winner = 'birds';
  const [title, text] = TITLES[`${winner}:${reason}`] || ['THE END', ''];
  let good = 0, cracked = 0, fake = 0, golden = 0, delivered = 0;
  for (const e of game.eggs.values()) {
    if (e.state !== EGG.CRATE && e.state !== EGG.CARGO && e.state !== EGG.DELIVERED) continue;
    if (e.kind === 1) { if (e.state === EGG.DELIVERED) golden = e.hp; continue; }
    if (e.fake) fake++; else if (e.hp >= 2) good++; else cracked++;
    if (e.state === EGG.DELIVERED) delivered++;
  }
  const fakesFound = game.priv.fakesFound || 0;
  const cleanRaids = game.priv.cleanRaids || 0;
  const score = (winner === 'posse' ? 100 : 0) + good * 10 + cracked * 5 + (golden >= 3 ? 50 : golden === 2 ? 25 : golden === 1 ? 10 : 0) + cleanRaids * CLEAN_BONUS;
  const stars = winner !== 'posse' ? 0 : score >= 290 ? 3 : score >= 210 ? 2 : 1;
  return {
    winner, reason, title, text, day: game.day,
    cuckoo: ck ? { id: ck.id, name: ck.name, role: ck.role, out: ck.team === TEAM.BIRD, swaps: game.priv.swapsDone || 0, whistles: game.priv.whistles || 0 } : null,
    eggs: { good, cracked, fake, fakesFound, golden, delivered },
    score, stars, cleanRaids,
    players: game.list().map((p) => ({
      id: p.id, name: p.name, role: p.role, team: p.team, cuckoo: p.cuckoo ? 1 : 0, bot: p.bot ? 1 : 0,
      carried: p.stats.carried, banked: p.stats.delivered, dropped: p.stats.dropped, hits: p.stats.hits, dazes: p.stats.dazes,
      spotted: p.stats.spotted, photos: p.stats.photos, drove: Math.round(p.stats.drove),
    })),
    log: game.log.slice(-80),
    ...extra,
  };
}
