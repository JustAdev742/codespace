/**
 * Tuning of the traffic system: distances, rates and limits in one place.
 *
 * The tier boundary comes from measurement (docs/LIVING_WORLD.md): a car on rails costs about a
 * microsecond per fixed step, a physics car fifteen to twenty times that plus a dozen draw
 * calls, so physics is kept for cars something has disturbed and everything else stays on rails.
 */
export const CFG = {
  // --- population --------------------------------------------------------------------------
  /**
   * Nearest a car may appear to the player (m), plus `spawnPerSpeed` x the player's speed. It
   * appears only where the player cannot see it (out of view or behind a building) anyway.
   */
  spawnMin: 70,
  spawnPerSpeed: 4.5,
  /** Furthest a car is put (m), from the centre of the area (which runs ahead of a moving player). */
  spawnMax: 200,
  /**
   * Lanes this far from the centre of the area get half the share of new cars their length
   * gives them, nearer ones more, further ones less (1 / (1 + (d / nearScale)^2)): measured
   * downtown with the player on the pavement, the plain share left the 120 m around the player
   * with a third of the density of the ring beyond it.
   */
  nearScale: 120,
  /** ... plus this many metres per m/s of the player's speed (at 30 m/s the bias is gone). */
  nearScalePerSpeed: 30,
  /** A car further than this from the centre of the area is taken away. */
  despawn: 290,
  /**
   * ... and one further than this as soon as no one can see it. In a city the streets beyond
   * the next block are hidden; cars there were budget spent where no one looks. Cars seen down a
   * long avenue stay until `despawn`.
   */
  keepHidden: 215,
  /** ... plus this many metres per m/s of the player's speed (from 25 m/s it is `despawn`). */
  keepHiddenPerSpeed: 3,
  /** Beyond this an appearing or vanishing car is a few pixels: allowed in plain view. */
  sight: 200,
  /** The area cars are put in is centred this many seconds ahead of a moving player. */
  leadSeconds: 3.2,
  leadMax: 130,
  /** Seconds between population passes, and cars added per pass at most. */
  populationPeriod: 0.2,
  spawnPerPass: 2,
  /** Weighted lane-metres within `spawnMax` at which the whole budget is on the road (Downtown: 4400). */
  fullArea: 3900,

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
