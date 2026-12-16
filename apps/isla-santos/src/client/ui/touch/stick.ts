/**
 * The on-screen stick's arithmetic, apart from the DOM so it can be tested: how a thumb's
 * offset from where it landed becomes movement, steering and the decision to run.
 */

export const STICK = {
  /** Offsets under this share of the radius do nothing: a resting thumb is never still. */
  dead: 0.14,
  /** Running starts once the thumb is this many radii from where it landed (past the rim)... */
  runAt: 1.45,
  /** ...and stops when it comes back inside this many. */
  runBelow: 1.15,
  /** Sideways deflection to steering: the exponent of the curve (finer near the middle). */
  steerPower: 1.6,
};

export interface StickOut {
  /** To the right, in [-1, 1]. */
  x: number;
  /** Forward (up the screen), in [-1, 1]. */
  y: number;
  /** Deflection in [0, 1] after the dead zone. */
  mag: number;
  /** Where to draw the knob, relative to the base, in pixels: the thumb, held at the rim. */
  knobX: number;
  knobY: number;
  /** The thumb's distance from the base in radii, not held at the rim. */
  reach: number;
}

/**
 * Stick output for a thumb `dx`, `dy` pixels from where it landed (screen axes: y grows
 * downwards). The dead zone is round and the output grows from zero at its edge, so there
 * is no jump when the thumb leaves it.
 */
export function shapeStick(dx: number, dy: number, radius: number, out: StickOut = { x: 0, y: 0, mag: 0, knobX: 0, knobY: 0, reach: 0 }): StickOut {
  const len = Math.hypot(dx, dy);
  const reach = radius > 0 ? len / radius : 0;
  const held = Math.min(1, reach);
  out.reach = reach;
  if (len < 1e-6 || held <= STICK.dead) {
    out.x = out.y = out.mag = 0;
    out.knobX = dx;
    out.knobY = dy;
    return out;
  }
  const mag = (held - STICK.dead) / (1 - STICK.dead);
  out.mag = mag;
  out.x = (dx / len) * mag;
  out.y = (-dy / len) * mag;
  out.knobX = (dx / len) * held * radius;
  out.knobY = (dy / len) * held * radius;
  return out;
}

/** Whether to run, given the reach now and whether the player was running. */
export function runs(reach: number, running: boolean): boolean {
  return running ? reach >= STICK.runBelow : reach >= STICK.runAt;
}

/** Steering from the stick's sideways deflection: small corrections near the middle, full lock at the rim. */
export function steerCurve(x: number): number {
  return Math.sign(x) * Math.pow(Math.min(1, Math.abs(x)), STICK.steerPower);
}

/**
 * Where the stick's base goes for a thumb that landed at `x`, `y`: where the thumb is, moved
 * in from the edges so the whole ring stays on the screen.
 */
export function baseFor(x: number, y: number, radius: number, width: number, height: number, margin = 8): [number, number] {
  const pad = radius + margin;
  return [Math.max(pad, Math.min(width - pad, x)), Math.max(pad, Math.min(height - pad, y))];
}
