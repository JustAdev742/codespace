// Bird kinds and states, shared by the simulation (behaviour) and the client (models, vision cones).

/** What a bird is doing. Replicated, so the client can animate and the HUD can explain. */
export const BS = {
  IDLE: 0, // standing its post
  PATROL: 1, // walking its route
  SUSPICIOUS: 2, // something caught its eye; it is staring
  INVESTIGATE: 3, // walking over to check
  ALERT: 4, // it has seen you: squawking for the gang
  CHASE: 5,
  ATTACK: 6,
  RETURN: 7, // heading back to its post
  STUNNED: 8,
  SLEEP: 9,
  CARRY: 10, // hauling an egg back to the hoard
  DISTRACTED: 11, // pecking at a pebble, admiring something shiny
  DOWN: 12, // knocked out of the fight for a while
  SPECIAL: 13, // boss attack in progress
};

/**
 * sight: metres it can see an uncamouflaged chameleon in the open; fov: full cone angle (rad);
 * hear: radius at which running footsteps draw its attention; role: how it fights in a showdown.
 */
export const BIRD_DEFS = {
  sentry: { hp: 70, walk: 2.4, run: 6.0, sight: 23, fov: 1.25, turn: 2.2, hear: 8, role: 'ranged', dmg: 13, range: 15, cd: 1.7, radius: 0.5 },
  patrol: { hp: 80, walk: 2.2, run: 6.5, sight: 17, fov: 1.55, turn: 3.0, hear: 9, role: 'melee', dmg: 15, range: 1.9, cd: 0.95, radius: 0.5 },
  sitter: { hp: 110, walk: 2.0, run: 5.6, sight: 11, fov: 2.4, turn: 2.0, hear: 6, role: 'guard', dmg: 26, range: 2.0, cd: 1.0, radius: 0.55 },
  pecker: { hp: 150, walk: 2.6, run: 6.7, sight: 30, fov: 6.3, turn: 4, hear: 0, role: 'melee', dmg: 22, range: 1.9, cd: 0.8, radius: 0.5 },
  runner: { hp: 90, walk: 3.0, run: 7.4, sight: 30, fov: 6.3, turn: 5, hear: 0, role: 'runner', dmg: 10, range: 1.7, cd: 1.1, radius: 0.45 },
  spitter: { hp: 110, walk: 2.4, run: 5.8, sight: 30, fov: 6.3, turn: 4, hear: 0, role: 'ranged', dmg: 18, range: 16, cd: 1.6, radius: 0.5 },
  megaGull: { hp: 520, walk: 1.7, run: 4.6, sight: 36, fov: 1.5, turn: 1.3, hear: 14, role: 'melee', dmg: 36, range: 3.8, cd: 1.6, radius: 1.3 },
  miniEmu: { hp: 20, walk: 3.6, run: 8.4, sight: 8.5, fov: 2.2, turn: 6, hear: 5, role: 'melee', dmg: 6, range: 1.2, cd: 0.6, radius: 0.28 },
  vultureEye: { hp: 60, walk: 3, run: 7, sight: 26, fov: 1.0, turn: 1.5, hear: 0, role: 'ranged', dmg: 12, range: 16, cd: 1.8, radius: 0.5 },
  boss: { hp: 2600, walk: 2.6, run: 7.5, sight: 40, fov: 6.3, turn: 2.2, hear: 0, role: 'boss', dmg: 30, range: 4.2, cd: 1.4, radius: 1.6 },
  turncoat: { hp: 120, walk: 4.8, run: 7.2, sight: 0, fov: 0, turn: 9, hear: 0, role: 'player', dmg: 14, range: 2.0, cd: 0.6, radius: 0.45 },
};
