/**
 * Tuning of the traffic system: distances, rates and limits in one place.
 *
 * The tier boundary comes from measurement (docs/LIVING_WORLD.md): a car on rails costs about a
 * microsecond per fixed step, a physics car fifteen to twenty times that plus a dozen draw
 * calls, so physics is kept for cars something has disturbed and everything else stays on rails.
 */
export const CFG = {
  // --- population --------------------------------------------------------------------------
  /** Nearest a car may appear to the player (m), plus `spawnPerSpeed` x the player's speed. */
  spawnMin: 95,
  spawnPerSpeed: 4.5,
  /** Furthest a car is put (m). */
  spawnMax: 240,
  /** A car further than this from the player is taken away. */
  despawn: 290,
  /** Beyond this an appearing or vanishing car is a few pixels: allowed in plain view. */
  sight: 200,
  /** The area cars are put in is centred this many seconds ahead of a moving player. */
  leadSeconds: 3.2,
  leadMax: 130,
  /** Seconds between population passes, and cars added per pass at most. */
  populationPeriod: 0.2,
  spawnPerPass: 2,
  /** Weighted lane-metres around the player at which the whole budget is on the road. */
  fullArea: 5600,

  // --- colliders near the player --------------------------------------------------------------
  proxyRange: 62,
  proxyRangeOut: 78,

  // --- parked cars --------------------------------------------------------------------------
  /** Streets within this distance of the player have their parked cars. */
  parkRange: 250,
  /** Street edges whose bays are worked out per fixed step at most. */
  parkEdgesPerStep: 2,

  // --- tiers ----------------------------------------------------------------------------------
  /** A collision this many seconds away makes a car a physics car. */
  predictHorizon: 0.36,
  predictMargin: 0.28,
  /** Seconds of calm before a physics car goes back on rails. */
  calmSeconds: 2.2,
  /** Seconds a driver stays put after a crash (plus as much again at random). */
  haltSeconds: 9,
  /** Cars the player has used that are kept (the oldest beyond this go when far and unseen). */
  keepUsed: 6,
  /** Driverless physics cars further than this and unseen are tidied away. */
  wreckRange: 130,

  // --- sound ----------------------------------------------------------------------------------
  hornRange: 90,
  maxHorns: 3,
  voiceRange: 70,
} as const;
