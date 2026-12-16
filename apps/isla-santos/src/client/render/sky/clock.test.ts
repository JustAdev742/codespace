import { describe, expect, it } from 'vitest';
import { DAY_REAL_SECONDS, DEFAULT_START_HOUR, GameClock, formatHours, wrapHours } from './clock';

describe('game clock', () => {
  it('starts mid-morning on day 1 at normal speed', () => {
    const clock = new GameClock();
    expect(clock.hours).toBe(DEFAULT_START_HOUR);
    expect(clock.day).toBe(1);
    expect(clock.speed).toBe(1);
  });

  it('runs 24 game hours in 48 minutes of play', () => {
    expect(DAY_REAL_SECONDS).toBe(48 * 60);
    const clock = new GameClock(6);
    expect(clock.hoursPerSecond).toBeCloseTo(24 / 2880, 12);
    // One minute of play is half a game hour.
    expect(clock.advance(60)).toBeCloseTo(0.5, 10);
    expect(clock.hours).toBeCloseTo(6.5, 10);
    expect(clock.day).toBe(1);
  });

  it('scales with the speed multiplier and stops at speed 0', () => {
    const clock = new GameClock(6);
    clock.speed = 20;
    clock.advance(60);
    expect(clock.hours).toBeCloseTo(16, 9);
    clock.speed = 0;
    expect(clock.advance(1000)).toBe(0);
    expect(clock.hours).toBeCloseTo(16, 9);
    clock.speed = -3;
    expect(clock.speed).toBe(0);
    clock.speed = Number.NaN;
    expect(clock.speed).toBe(1);
  });

  it('wraps at midnight and counts the days', () => {
    const clock = new GameClock(23.5);
    clock.advance(120); // one game hour
    expect(clock.hours).toBeCloseTo(0.5, 9);
    expect(clock.day).toBe(2);
    // Three and a half days in one step.
    clock.advance(3.5 * DAY_REAL_SECONDS);
    expect(clock.hours).toBeCloseTo(12.5, 8);
    expect(clock.day).toBe(5);
    expect(clock.absoluteDays).toBeCloseTo(4 + 12.5 / 24, 8);
  });

  it('never shows 24 or a negative hour, however it is advanced', () => {
    const clock = new GameClock(0);
    for (let i = 0; i < 5000; i++) {
      clock.advance(0.37 + (i % 7) * 13.1);
      expect(clock.hours).toBeGreaterThanOrEqual(0);
      expect(clock.hours).toBeLessThan(24);
    }
    expect(clock.day).toBeGreaterThan(1);
  });

  it('sets the time, folding any number into the day, and keeps the day unless given', () => {
    const clock = new GameClock(9, 4);
    clock.set(25);
    expect(clock.hours).toBeCloseTo(1, 12);
    expect(clock.day).toBe(4);
    clock.set(-1);
    expect(clock.hours).toBeCloseTo(23, 12);
    clock.set(18.2, 9);
    expect(clock.hours).toBeCloseTo(18.2, 12);
    expect(clock.day).toBe(9);
    clock.set(Number.NaN);
    expect(clock.hours).toBe(DEFAULT_START_HOUR);
    clock.set(3, -5);
    expect(clock.day).toBe(1);
  });

  it('skips forward to an hour, into tomorrow when that hour has passed', () => {
    const clock = new GameClock(9, 1);
    clock.skipTo(21);
    expect([clock.hours, clock.day]).toEqual([21, 1]);
    clock.skipTo(6);
    expect([clock.hours, clock.day]).toEqual([6, 2]);
  });

  it('saves and restores its state and ignores broken saves', () => {
    const clock = new GameClock(17.25, 12, 3);
    const saved = JSON.parse(JSON.stringify(clock.getState())) as ReturnType<GameClock['getState']>;
    const other = new GameClock();
    other.setState(saved);
    expect(other.getState()).toEqual({ hours: 17.25, day: 12, speed: 3 });
    other.setState(null);
    other.setState({ hours: Number.NaN, day: Number.POSITIVE_INFINITY });
    other.setState({ hours: 'noon' as unknown as number });
    expect(other.getState()).toEqual({ hours: 17.25, day: 12, speed: 3 });
    other.setState({ hours: 30 });
    expect(other.hours).toBeCloseTo(6, 12);
  });

  it('formats and wraps hours', () => {
    expect(formatHours(7.0834)).toBe('07:05');
    expect(formatHours(0)).toBe('00:00');
    expect(formatHours(23.999)).toBe('23:59');
    expect(formatHours(24)).toBe('00:00');
    expect(wrapHours(48.5)).toBeCloseTo(0.5, 12);
    expect(wrapHours(-0.5)).toBeCloseTo(23.5, 12);
  });
});
