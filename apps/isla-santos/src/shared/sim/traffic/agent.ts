/**
 * One driver and its car in the traffic simulation: plain numbers, pooled and reused, so the
 * simulation allocates nothing while it runs.
 *
 * The car is a bicycle: the FRONT AXLE follows the path of the link it is on (plus a lateral
 * offset while changing lanes or pulling round something) and the rear axle is dragged behind it,
 * which gives the right heading through bends and the front wheels' steering angle for free.
 */

/** Why a driver is holding back (the constraint that set its acceleration this step). */
export const BLOCK = {
  none: 0,
  /** Following another car. */
  leader: 1,
  /** Something that is not traffic: the player's car, a wreck, a parked car. */
  obstacle: 2,
  /** A person in the road. */
  person: 3,
  /** A red or amber signal. */
  signal: 4,
  /** Has to stop at a stop sign first. */
  stopSign: 5,
  /** A movement inside the junction crosses this car's. */
  cross: 6,
  /** Waiting for a gap in traffic that has priority. */
  gap: 7,
  /** No room beyond the junction. */
  exit: 8,
  /** Making room for an emergency vehicle. */
  emergency: 9,
} as const;
export const BLOCK_NAMES = ['none', 'leader', 'obstacle', 'person', 'signal', 'stopSign', 'cross', 'gap', 'exit', 'emergency'] as const;

/** What the car is doing as a whole. */
export const MODE = {
  /** Driving under this simulation (either tier). */
  drive: 0,
  /** Stopped for good after being hit: brakes on, waiting (a later stage has the driver get out). */
  halt: 1,
} as const;

/** Size of a car as the simulation needs it. */
export interface CarShape {
  length: number;
  width: number;
  wheelbase: number;
  /** Front axle to front bumper. */
  front: number;
  /** Rear axle to rear bumper. */
  rear: number;
  /** Rear axle to the body origin (the point poses are reported for). */
  origin: number;
  /** Acceleration the car is capable of in traffic, relative to an ordinary saloon (1). */
  power: number;
}

export const DEFAULT_SHAPE: CarShape = { length: 4.5, width: 1.85, wheelbase: 2.7, front: 0.9, rear: 0.9, origin: 1.35, power: 1 };

export class Agent {
  /** Index in the simulation's pool (stable while alive). */
  readonly index: number;
  /** Unique over the simulation's life. */
  id = 0;
  alive = false;
  /** Caller's data: vehicle model index and a free tag (paint, plate...). */
  model = 0;
  tag = 0;

  // --- car -----------------------------------------------------------------------------------
  length = 4.5;
  width = 1.85;
  wheelbase = 2.7;
  front = 0.9;
  rear = 0.9;
  origin = 1.35;

  // --- driver ----------------------------------------------------------------------------------
  /** Chosen speed relative to the limit (0.86 .. 1.14). */
  speedFactor = 1;
  aMax = 1.6;
  bComf = 2;
  /** Time headway (s) and standstill gap (m). */
  headway = 1.4;
  gap0 = 2.1;
  /** Seconds this driver waits behind an obstacle before pulling round it. */
  patience = 5;
  rng = 1;

  // --- where --------------------------------------------------------------------------------
  /** Link the front axle is on, arc length along it, and the path segment (a search hint). */
  link = 0;
  s = 0;
  seg = 0;
  /** Connector chosen for the end of the current lane (-1 on a connector or at a dead end). */
  next = -1;
  /**
   * Connector chosen for the end of the lane `next` leads into, picked early when that lane is
   * short (two junctions close together are driven as one), else -1.
   */
  next2 = -1;
  /** Lane of this carriageway the driver wants to be in for `next` (-1 = this one). */
  wantLane = -1;
  /** Planned route (link ids) and the index of the current link in it; null = wandering. */
  route: number[] | null = null;
  routeAt = 0;

  // --- lateral offset from the path (m, + right) -----------------------------------------------
  lat = 0;
  latFrom = 0;
  latTo = 0;
  /** Progress 0..1 of the move from latFrom to latTo, and the distance it takes. */
  latU = 1;
  latDist = 1;
  /** Metres left to drive at the held offset while passing something (0 = not passing). */
  passLeft = 0;

  // --- motion -------------------------------------------------------------------------------
  v = 0;
  a = 0;
  /** Front axle. */
  x = 0;
  y = 0;
  z = 0;
  /** Rear axle. */
  rx = 0;
  rz = 0;
  /** Body origin (on the ground under the body centre), heading and slope. */
  px = 0;
  py = 0;
  pz = 0;
  heading = 0;
  /** Slope of the road under the car (rise per metre, + uphill). */
  slope = 0;
  /** Front wheel angle (rad, + right). */
  steer = 0;
  /** Path curvature at the car (1/m, + right), for body roll. */
  curvature = 0;

  // --- junction ------------------------------------------------------------------------------
  /** Node the junction fields below refer to (the junction the driver is dealing with). */
  jNode = -1;
  /** Time the car reached the stop line it is heading for. */
  arriveT = Infinity;
  /** Came to a full stop at this stop sign. */
  stopDone = false;
  /** Decision on an amber signal: 0 none yet, 1 go, 2 stop. */
  amber = 0;
  /** Allowed into the junction ahead this step. */
  granted = false;
  /** Past the point where it could still stop: it goes. */
  committed = false;

  // --- behaviour -------------------------------------------------------------------------------
  mode: number = MODE.drive;
  /** The constraint that held the car back this step (BLOCK). */
  block: number = BLOCK.none;
  /** Seconds (almost) stationary. */
  waitT = 0;
  /** 0 normal, 1 pushy (takes any gap), 2 forcing its way through at a crawl. */
  pushy = 0;
  /** Seconds of horn left. */
  hornT = 0;
  hornCooldown = 0;
  /** Turn indicator: -1 left, 0 off, 1 right. */
  blinker = 0;
  braking = false;
  /** Seconds of panic left (fleeing gunfire or a car coming at it). */
  panicT = 0;
  /** Seconds left of making room for an emergency vehicle. */
  yieldT = 0;
  /** Cannot be resolved: waiting for the population manager to take it away unseen. */
  stuck = false;

  /** Pose comes from outside (a physics body driven through DriveInput); see TrafficSim.syncExternal. */
  external = false;
  /** Lateral offset an externally driven car steers for (m, + right of its path): its controller's to set. */
  latWant = 0;
  /** Distance and closing speed to whatever is ahead (for the external controller and debugging). */
  leadGap = Infinity;
  leadV = 0;
  /** Index of the agent or obstacle holding this one up (-1 none). */
  blocker = -1;
  /** Target speed this step (m/s). */
  v0 = 0;

  // --- bookkeeping of the spatial indices (which lists the agent is in) ----------------------
  iLink = -1;
  iNode = -1;
  iNode2 = -1;
  iCell = -1;
  /** Countdown to the next lane-change evaluation. */
  laneTimer = 0;

  constructor(index: number) {
    this.index = index;
  }

  /** Uniform random number in [0, 1) from the driver's own stream (xorshift32). */
  random(): number {
    let x = this.rng | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x;
    return (x >>> 0) / 4294967296;
  }
}

/**
 * Do the bodies of two cars overlap, seen from above (rectangles shrunk by `slack` metres, so
 * that paint touching paint does not count)? Cars on different levels never do.
 */
export function carsOverlap(a: Agent, b: Agent, slack = 0.05): boolean {
  const dx = b.px - a.px, dz = b.pz - a.pz;
  if (dx * dx + dz * dz > 49 || Math.abs(a.py - b.py) > 3) return false;
  const ax = Math.sin(a.heading), az = -Math.cos(a.heading), bx = Math.sin(b.heading), bz = -Math.cos(b.heading);
  const ha = a.length / 2 - slack, wa = a.width / 2 - slack, hb = b.length / 2 - slack, wb = b.width / 2 - slack;
  // Separating axes: the two sides of each rectangle.
  for (let k = 0; k < 4; k++) {
    const ux = k === 0 ? ax : k === 1 ? -az : k === 2 ? bx : -bz;
    const uz = k === 0 ? az : k === 1 ? ax : k === 2 ? bz : bx;
    const ra = ha * Math.abs(ax * ux + az * uz) + wa * Math.abs(-az * ux + ax * uz);
    const rb = hb * Math.abs(bx * ux + bz * uz) + wb * Math.abs(-bz * ux + bx * uz);
    if (Math.abs(dx * ux + dz * uz) > ra + rb) return false;
  }
  return true;
}
