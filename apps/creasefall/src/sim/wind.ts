import { BALANCE, DT } from '../config/balance.ts';
import { DEG, clamp01, hypot, lerp, smoothstep, vec, wrapAngle } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import type { SimEvent } from './types.ts';

const W = BALANCE.wind;

/**
 * One wind for the whole island. It holds a heading, warns, and swings round to a new one. Fire, smoke,
 * loose paper, grass and planes all read the same vector.
 */
export class Wind {
  /** Metres per second, and where it is going rather than where it comes from. */
  readonly now: Vec3 = vec();
  yaw: number;
  /** The heading it will take, from the warning until it has settled. */
  next: number | null = null;
  private from = 0;
  private left: number;
  private phase: 'hold' | 'warn' | 'turn' = 'hold';
  private time = 0;
  private readonly rng: Rng;
  private readonly beat: number;
  /** Turns the speed up or down as a whole; the yard and the tests use it. */
  strength = 1;

  constructor(seed: number) {
    // Its own numbers, so that shooting more or less never changes the weather.
    this.rng = new Rng(seed ^ 0x57696e64);
    this.beat = this.rng.range(0, 100);
    this.yaw = this.rng.range(-Math.PI, Math.PI);
    this.left = this.rng.range(W.holdMin, W.holdMax);
    this.blow();
  }

  get speed(): number { return hypot(this.now.x, this.now.z); }

  /** Seconds until the wind turns, once it has been announced. */
  get turnsIn(): number { return this.phase === 'warn' ? this.left : 0; }

  /** Announces a change of heading now instead of at the end of the hold. */
  shift(emit: (e: SimEvent) => void, by?: number): void {
    if (this.phase !== 'hold') return;
    const turn = by ?? (this.rng.next() < 0.5 ? -1 : 1) * this.rng.range(W.shiftMinDeg, W.shiftMaxDeg) * DEG;
    this.next = wrapAngle(this.yaw + turn);
    this.phase = 'warn';
    this.left = W.warn;
    emit({ type: 'wind', phase: 'warn', yaw: this.next });
  }

  /** Holds this heading and speed from now on. */
  pin(yaw: number, speed: number): void {
    this.yaw = yaw; this.next = null; this.phase = 'hold'; this.left = Infinity;
    this.fixed = speed;
    this.blow();
  }
  private fixed: number | null = null;

  step(emit: (e: SimEvent) => void): void {
    this.time += DT;
    this.left -= DT;
    if (this.phase === 'turn') {
      const k = smoothstep(0, 1, clamp01(1 - this.left / W.shiftSeconds));
      this.yaw = wrapAngle(this.from + wrapAngle(this.next! - this.from) * k);
    } else if (this.fixed === null) this.yaw = wrapAngle(this.yaw + Math.sin(this.time * 0.07 + this.beat) * W.turnPerSecondDeg * DEG * DT);
    if (this.left <= 0) {
      if (this.phase === 'hold') this.shift(emit);
      else if (this.phase === 'warn') {
        this.phase = 'turn'; this.left = W.shiftSeconds; this.from = this.yaw;
        emit({ type: 'wind', phase: 'turn', yaw: this.next! });
      } else {
        this.phase = 'hold'; this.left = this.rng.range(W.holdMin, W.holdMax); this.next = null;
        emit({ type: 'wind', phase: 'settled', yaw: this.yaw });
      }
    }
    this.blow();
  }

  private blow(): void {
    const gust = 0.5 + 0.5 * Math.sin((this.time * Math.PI * 2) / W.gustPeriod + this.beat);
    const speed = this.fixed ?? lerp(W.minSpeed, W.maxSpeed, gust * gust) * this.strength;
    this.now.x = -Math.sin(this.yaw) * speed;
    this.now.z = -Math.cos(this.yaw) * speed;
  }

  digest(add: (n: number) => void): void { add(this.now.x); add(this.now.z); add(this.left); }
}
