/**
 * Engine and automatic gearbox (no physics engine dependency; see powertrain.test.ts).
 *
 * The engine is coupled rigidly to the driven wheels when a gear is in and the clutch is
 * home; below the launch rpm the clutch slips so the car can pull away (the engine holds the
 * launch rpm and still delivers its torque). During a shift the drive is cut for shiftTime.
 * Shift points move with the throttle: lazy upshifts when cruising, late ones at full throttle,
 * where an upshift also waits until the next gear would pull at least as hard (so a weak engine
 * holds the gear its top speed is in rather than bogging down in the next).
 */
import { torqueShare, type VehicleDef } from '../../../shared/content/vehicles';

const RPM_PER_RADS = 60 / (2 * Math.PI);
const MIN_TIME_IN_GEAR = 0.6;

export class Powertrain {
  /** -1 reverse, 0 neutral, 1..n. */
  gear = 1;
  rpm: number;
  /** Seconds left in the current shift (drive is cut meanwhile). */
  shifting = 0;
  /** Crank torque delivered in the last update (N·m, after throttle and engine braking). */
  torque = 0;
  /** True on steps where the rev limiter cut the ignition. */
  limiter = false;

  readonly #def: VehicleDef;
  #nextGear = 1;
  #inGear = 0;
  #cut = 0;

  constructor(def: VehicleDef) {
    this.#def = def;
    this.rpm = def.engine.idleRpm;
  }

  get gearCount(): number {
    return this.#def.gearbox.ratios.length;
  }

  /** Overall ratio (gear x final drive) of a gear; negative in reverse, 0 in neutral. */
  ratio(gear = this.gear): number {
    const g = this.#def.gearbox;
    if (gear === 0) return 0;
    if (gear < 0) return -g.reverse * g.finalDrive;
    return g.ratios[Math.min(gear, g.ratios.length) - 1] * g.finalDrive;
  }

  /** Engine rpm the driven wheels would turn it at, in a gear (ignores clutch slip). */
  wheelRpm(wheelOmega: number, gear = this.gear): number {
    return Math.abs(wheelOmega * this.ratio(gear)) * RPM_PER_RADS;
  }

  /** Select reverse or first; only call at a near standstill. */
  select(gear: -1 | 0 | 1): void {
    this.gear = gear;
    this.#nextGear = gear;
    this.shifting = 0;
    this.#inGear = 0;
  }

  /** Straight into the gear a car already rolling at this wheel speed (rad/s) would be in. */
  engageAt(wheelOmega: number): void {
    const red = this.#def.engine.redlineRpm;
    let g = 1;
    while (g < this.gearCount && this.wheelRpm(wheelOmega, g) > red * 0.5) g++;
    this.gear = g;
    this.#nextGear = g;
    this.shifting = 0;
    this.#inGear = 0;
    this.rpm = Math.max(this.#def.engine.idleRpm, Math.min(red, this.wheelRpm(wheelOmega, g)));
  }

  /**
   * Advances the engine and gearbox one step and returns the total drive torque at the driven
   * wheels (N·m; negative in reverse).
   * @param throttle 0..1
   * @param wheelOmega mean angular speed of the driven wheels (rad/s, + rolling forward)
   */
  update(throttle: number, wheelOmega: number, dt: number): number {
    const def = this.#def;
    const e = def.engine;
    const idle = e.idleRpm, red = e.redlineRpm;
    this.#inGear += dt;

    // --- gear selection (forward gears only; reverse is chosen by the driver logic) --------
    if (this.shifting > 0) {
      this.shifting -= dt;
      if (this.shifting <= 0) {
        this.shifting = 0;
        this.gear = this.#nextGear;
        this.#inGear = 0;
      }
    } else if (this.gear >= 1 && this.#inGear > MIN_TIME_IN_GEAR) {
      const rpm = this.wheelRpm(wheelOmega);
      const up = red * (0.6 + 0.36 * throttle);
      const down = red * (0.3 + 0.22 * throttle);
      if (rpm > up && this.gear < this.gearCount && (throttle < 0.9 || rpm > red * 0.995 || this.#pullsHarder(rpm, this.gear + 1))) this.#shiftTo(this.gear + 1);
      else if (this.gear > 1 && rpm < down && this.wheelRpm(wheelOmega, this.gear - 1) < red * 0.88) this.#shiftTo(this.gear - 1);
    }

    // --- engine speed ------------------------------------------------------------------------
    const coupled = this.gear !== 0 && this.shifting === 0;
    const launch = idle + (red - idle) * 0.35;
    let target: number;
    if (coupled) {
      // Clutch slips below the launch rpm while the throttle is open.
      const wheel = this.wheelRpm(wheelOmega);
      const slip = idle + (launch - idle) * throttle;
      target = Math.max(wheel, slip, idle * 0.9);
      // Rigidly coupled above the slip point; ease in below it.
      this.rpm = wheel >= slip ? wheel : this.rpm + (target - this.rpm) * (1 - Math.exp(-8 * dt));
    } else {
      // Free revving: throttle pulls it up quickly, it falls back more slowly.
      target = idle + (red * 0.98 - idle) * throttle;
      const rate = target > this.rpm ? 9 : 4;
      this.rpm += (target - this.rpm) * (1 - Math.exp(-rate * dt));
    }
    this.rpm = Math.min(this.rpm, red * 1.02);

    // --- torque ------------------------------------------------------------------------------
    if (this.#cut > 0) this.#cut -= dt;
    this.limiter = false;
    if (this.rpm >= red) {
      this.#cut = 0.06;
      this.limiter = true;
    }
    let torque = this.#cut > 0 ? 0 : torqueShare(e.curve, this.rpm) * e.peakTorque * throttle;
    if (coupled && throttle < 0.95) {
      const above = Math.max(0, (this.rpm - idle) / (red - idle));
      torque -= e.engineBrake * e.peakTorque * above * (1 - throttle);
    }
    this.torque = torque;
    if (!coupled) return 0;
    return torque * this.ratio() * def.gearbox.efficiency;
  }

  /** True if `gear` would give at least the wheel torque the current gear gives at `rpm`. */
  #pullsHarder(rpm: number, gear: number): boolean {
    const curve = this.#def.engine.curve;
    const next = (rpm * this.ratio(gear)) / this.ratio();
    return torqueShare(curve, next) * this.ratio(gear) >= torqueShare(curve, rpm) * this.ratio();
  }

  #shiftTo(gear: number): void {
    this.#nextGear = gear;
    this.shifting = this.#def.gearbox.shiftTime;
  }
}

/** Engine power (W) at an rpm and full throttle. */
export function enginePower(def: VehicleDef, rpm: number): number {
  return torqueShare(def.engine.curve, rpm) * def.engine.peakTorque * (rpm / RPM_PER_RADS);
}

/**
 * Air-drag coefficient k (F = k v^2) that makes the car top out at def.aero.topSpeed: the best
 * gear's wheel power at that speed, less rolling resistance, all goes into drag.
 */
export function dragCoefficient(def: VehicleDef, gravity = 9.81): number {
  const v = def.aero.topSpeed;
  const r = (def.body.front.radius + def.body.rear.radius) / 2;
  let best = 0;
  for (let g = 0; g < def.gearbox.ratios.length; g++) {
    const rpm = (v / r) * def.gearbox.ratios[g] * def.gearbox.finalDrive * RPM_PER_RADS;
    if (rpm > def.engine.redlineRpm * 0.98 || rpm < def.engine.idleRpm) continue;
    best = Math.max(best, enginePower(def, rpm) * def.gearbox.efficiency);
  }
  if (best === 0) throw new Error(`${def.id}: no gear reaches the top speed of ${v} m/s`);
  const rolling = def.tyres.rollingResistance * def.mass * gravity * v;
  const k = (best - rolling) / (v * v * v);
  if (!(k > 0)) throw new Error(`${def.id}: not enough power for ${v} m/s`);
  return k;
}
