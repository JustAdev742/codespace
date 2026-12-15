// Tunable rules of a day, and the would-you-rather polls that bend them.
//
// A day's rules are always rebuilt from BASE_RULES plus the active modifiers, so a
// modifier is reversible by construction: drop it from the list and the rule is back.
// Adding a poll is adding an entry to POLLS - no system needs to know about it by name.

export const BASE_RULES = {
  // pacing (seconds)
  // the longest the posse waits for everyone to read their card (it rides as soon as all have):
  // the nest vote starts when this ends, and nobody should meet it from behind a card
  introTime: 40,
  planTime: 25,
  trailWarn: 7 * 60,
  trailCap: 10 * 60,
  gatherTime: 20,
  raidTime: 240,
  roostRaidTime: 200,
  showdownTime: 120,
  holdTime: 15,
  holdShare: 0.7, // share of the clutch a side must hold (10 of 14)
  bossTime: 210,
  getawayTime: 240,
  campTallyPerEgg: 0.55,
  campTalkTime: 70,
  voteTime: 22,
  pollTime: 22,

  // eggs
  startEggs: 5,
  clutchMul: 1, // nest clutch size multiplier
  fragility: 1, // multiplies every source of egg damage
  cratePadding: 1, // divides crate stress

  // stealth
  paintTime: 1.0, // seconds of holding to coat yourself
  paintDuration: 50, // seconds a coat lasts
  sightMul: 1, // bird sight range multiplier
  camoTolerance: 1, // colour-match forgiveness (lighting)
  timeOfDay: 'dusk', // 'noon' | 'dusk' | 'night' for the raid
  birdCountMul: 1,
  specialGuard: null, // 'megaGull' | 'miniEmus'

  // roles
  tongueRange: 14,

  // vehicles
  buggyBrakes: true,
  planeMap: true,

  // social
  votesPerCampfire: 1,
  fakeCount: false, // show the number of fakes in the crate at each checkpoint
  cuckooSwaps: 1, // swaps granted per day
};

/** Each effect: [ruleKey, op, value] where op is 'set' | 'mul' | 'add'. */
export const POLLS = [
  {
    id: 'gull-or-emus',
    question: 'One emu-sized seagull, or twenty seagull-sized emus?',
    a: { label: 'One emu-sized seagull', detail: 'A single enormous gull guards the nest: slow, loud, sees far.', effects: [['specialGuard', 'set', 'megaGull']] },
    b: { label: 'Twenty seagull-sized emus', detail: 'A swarm of tiny, fast emus runs loose through the nest.', effects: [['specialGuard', 'set', 'miniEmus']] },
  },
  {
    id: 'brakes-or-map',
    question: 'A buggy without brakes, or a plane without a map?',
    a: { label: 'Buggy without brakes', detail: 'Tomorrow the brakes are gone: the buggy slows by coasting, or slowly by leaning on reverse. Plan your corners.', effects: [['buggyBrakes', 'set', false]] },
    b: { label: 'Plane without a map', detail: 'Tomorrow nobody gets a map or compass while flying.', effects: [['planeMap', 'set', false]] },
  },
  {
    id: 'paint-or-tongue',
    question: 'Paint that lasts twice as long, or a tongue that reaches twice as far?',
    a: { label: 'Long-lasting paint', detail: 'Every coat of paint lasts twice as long tomorrow.', effects: [['paintDuration', 'mul', 2]] },
    b: { label: 'Twice the tongue', detail: "Tongue's reach is doubled tomorrow.", effects: [['tongueRange', 'mul', 2]] },
  },
  {
    id: 'noon-or-night',
    question: 'Raid at high noon with long sightlines, or at night when colours are hard to read?',
    a: { label: 'High noon', detail: 'Birds see 40% further and judge colour strictly, but you see everything.', effects: [['timeOfDay', 'set', 'noon'], ['sightMul', 'mul', 1.4], ['camoTolerance', 'mul', 0.8]] },
    b: { label: 'Dead of night', detail: 'Birds see less far and forgive a rough colour match, but the ground is hard to read.', effects: [['timeOfDay', 'set', 'night'], ['sightMul', 'mul', 0.7], ['camoTolerance', 'mul', 1.35]] },
  },
  {
    id: 'many-or-padded',
    question: 'Twice the eggs that crack twice as easily, or half the eggs in a padded crate?',
    a: { label: 'Twice the eggs, twice as fragile', detail: 'Double clutch at the next nest. Every egg is twice as fragile all day.', effects: [['clutchMul', 'mul', 2], ['fragility', 'mul', 2]] },
    b: { label: 'Half the eggs, padded crate', detail: 'Half the clutch at the next nest, but the crate soaks up twice the punishment.', effects: [['clutchMul', 'mul', 0.5], ['cratePadding', 'mul', 2]] },
  },
  {
    id: 'fakes-or-vote',
    question: 'Learn how many fakes are in the crate, or get an extra vote tomorrow night?',
    a: { label: 'Count the fakes', detail: 'Tomorrow the crate reports how many fakes it holds at every stop.', effects: [['fakeCount', 'set', true]] },
    b: { label: 'An extra vote', detail: "Tomorrow night's campfire allows a second vote.", effects: [['votesPerCampfire', 'add', 1]] },
  },
];

export function applyModifiers(base, modifiers) {
  const r = { ...base };
  for (const m of modifiers) {
    for (const [key, op, value] of m.effects) {
      if (!(key in r)) continue;
      if (op === 'set') r[key] = value;
      else if (op === 'mul') r[key] *= value;
      else if (op === 'add') r[key] += value;
    }
  }
  return r;
}

export function pollById(id) { return POLLS.find((p) => p.id === id) || null; }

/**
 * Word travels in the Gulch. A raid that ended in an alarm leaves the next gang on edge for a
 * day; a quiet one leaves it none the wiser. Like a poll, it is just a modifier that lasts a day.
 */
export const HEAT = {
  poll: 'heat', side: '', label: 'The Gulch is on edge',
  detail: 'Yesterday\'s alarm carried up the valley: today\'s gang sees a little further and posts more birds.',
  warning: 'Today\'s alarm will carry up the valley: tomorrow\'s gang sees a little further and posts more birds.', // said at the fire, the night before
  effects: [['sightMul', 'mul', 1.12], ['birdCountMul', 'mul', 1.25]],
};
export const CLEAN_BONUS = 30; // score for a raid nobody noticed
