// Numbers and enums shared by the simulation, the server and the client.

export const TICK_RATE = 60; // simulation steps per second
export const DT = 1 / TICK_RATE;
export const SNAP_EVERY = 3; // send a snapshot every N ticks (20 Hz)
export const PROTOCOL = 2; // 2: the game answers the server's "still there?" (hb), and says why a refusal came

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 8;
export const CUCKOO_MIN_PLAYERS = 5;
export const DAYS = 3;

export const PHASE = {
  LOBBY: 'lobby',
  INTRO: 'intro', // role reveal, the Cuckoo learns what it is
  TRAIL: 'trail',
  RAID: 'raid',
  SHOWDOWN: 'showdown',
  CAMPFIRE: 'campfire',
  BOSS: 'boss',
  GETAWAY: 'getaway',
  ENDING: 'ending',
};

export const TEAM = { POSSE: 'posse', BIRD: 'bird', RANGER: 'ranger' };

export const ROLES = ['tongue', 'tail', 'eyes', 'scales'];

/** Input button bits. */
export const BTN = {
  JUMP: 1,
  SPRINT: 2,
  SNEAK: 4,
  PAINT: 8,
  INTERACT: 16, // held
  ATTACK: 32,
  ABILITY: 64,
  SUPER: 128,
  BRAKE: 256,
  THROTTLE_UP: 512,
  THROTTLE_DOWN: 1024,
  CAMERA: 2048, // photo mode raised
  SWAP: 4096, // the Cuckoo's sleight of hand (held)
};

/** Egg lifecycle. An egg is in exactly one of these states. */
export const EGG = {
  NEST: 0, // sitting in a clutch
  CARRIED: 1, // in a chameleon's (or bird's) arms
  CRATE: 2, // packed in the crate on the buggy
  LOOSE: 3, // on the ground or in flight
  SMASHED: 4, // gone for good
  HOARD: 5, // secured in the gang's central nest during a showdown
  CARGO: 6, // strapped into the plane
  DELIVERED: 7, // flown out of the valley
};
export const EGG_STATE_NAMES = ['nest', 'carried', 'crate', 'loose', 'smashed', 'hoard', 'cargo', 'delivered'];

export const MOUNT = { NONE: 0, BUGGY: 1, HORSE: 2, PLANE: 3 };

/** Why an egg was damaged - shown to players so a crack is never a mystery. */
export const CAUSE = {
  JOLT: 'jolt', // crate shaken by the buggy
  CRASH: 'crash', // buggy hit something
  ROLLOVER: 'rollover',
  FALL: 'fall', // carrier landed hard
  DROP: 'drop', // loose egg hit the ground
  HIT: 'hit', // carrier was struck
  LANDING: 'landing', // plane touched down hard
  PLANE_CRASH: 'planecrash',
  STOMP: 'stomp', // run over / trampled
  BOSS: 'boss',
  ROUT: 'rout', // the posse was run off a nest
};

/**
 * Nobody can keep an egg, or a driving seat, from the posse - and nobody can keep taking it
 * back. An egg taken out of a rider's arms stays out of them for TAKEN_LOCK seconds (twice as
 * long each time it happens to them again), and whoever took it needs GRIP_TIME to get hold
 * of it before it can be thrown; throw the Golden Egg where nobody catches it and the same
 * hands-off applies; a driver hauled out of a seat does not get that seat again for
 * HAUL_LOCK, and whoever hauled them cannot haul again for as long. The same for a loyal
 * rider and for the Cuckoo: these rules know who did what, never who anybody is.
 */
export const TAKEN_LOCK = 20;
export const GRIP_TIME = 3;
export const HAUL_LOCK = 20;

export const CHAT_MAX = 140;
export const NAME_MAX = 16;
