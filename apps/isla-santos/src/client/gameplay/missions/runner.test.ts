import { describe, expect, it } from 'vitest';
import { HANDOVER_SPEED, MissionRunner, VEHICLE_REACH, type MissionEvent, type MissionInput, type MissionScript } from './runner';

const JOB: MissionScript = {
  id: 'mission:test',
  title: 'Test Job',
  start: { x: 0, z: 0, label: 'Contact' },
  brief: [
    ['Boss', 'First line.', 2],
    ['Boss', 'Second line.', 2],
  ],
  stops: [
    { x: 100, z: 0, radius: 4, label: 'Pickup', objective: 'Go to the *pickup*.', stop: true, arrive: [['Clerk', 'Here.', 2]] },
    { x: 100, z: 200, radius: 4, label: 'Drop', objective: 'Take it to the *drop*.', arrive: [['Owner', 'Thanks.', 2], ['Owner', 'Now go.', 2]] },
  ],
};

const FOOT = (x: number, z: number, speed = 1): MissionInput => ({ x, z, speed, mode: 'onfoot' });
const CAR = (x: number, z: number, speed: number): MissionInput => ({ x, z, speed, mode: 'vehicle' });
const types = (ev: readonly MissionEvent[]) => ev.map((e) => e.type);
const said = (ev: readonly MissionEvent[]) => ev.flatMap((e) => (e.type === 'say' ? [e.line[1]] : []));
const objectives = (ev: readonly MissionEvent[]) => ev.flatMap((e) => (e.type === 'objective' ? [e.text] : []));

/** Steps the runner `seconds` at 60 Hz with the same input, collecting events. */
function run(r: MissionRunner, seconds: number, input: MissionInput): MissionEvent[] {
  const out: MissionEvent[] = [];
  for (let t = 0; t < seconds - 1e-9; t += 1 / 60) out.push(...r.step(1 / 60, input));
  return out;
}

describe('mission runner', () => {
  it('opens with the first target, then says the brief line by line before the objective', () => {
    const r = new MissionRunner(JOB, 600);
    const first = r.begin();
    expect(first[0]).toMatchObject({ type: 'target', index: 0, stop: { label: 'Pickup' } });
    expect(said(first)).toEqual(['First line.']);
    expect(objectives(first)).toEqual([]);
    const next = run(r, 2.1, FOOT(0, 0));
    expect(said(next)).toEqual(['Second line.']);
    expect(objectives(next)).toEqual([]);
    const after = run(r, 2.1, FOOT(0, 0));
    expect(objectives(after)).toEqual(['Go to the *pickup*.']);
    expect(r.talking).toBe(false);
  });

  it('counts a hand-over only once the player has slowed down in it', () => {
    const r = new MissionRunner(JOB, 600);
    r.begin();
    run(r, 5, FOOT(0, 0));
    // Racing through in a car: inside the zone, too fast.
    expect(types(run(r, 0.5, CAR(100 + 4 + VEHICLE_REACH - 0.5, 0, HANDOVER_SPEED + 8)))).not.toContain('reached');
    expect(r.index).toBe(0);
    // Rolling to a stop in it: reached, the clerk speaks, the next target is set.
    const ev = run(r, 0.1, CAR(100 + 4 + VEHICLE_REACH - 0.5, 0, HANDOVER_SPEED - 1));
    expect(types(ev)).toContain('reached');
    expect(ev.find((e) => e.type === 'target')).toMatchObject({ index: 1, stop: { label: 'Drop' } });
    expect(said(ev)).toEqual(['Here.']);
    expect(objectives(ev)).toEqual([null]);
    expect(r.index).toBe(1);
    // The new objective once the clerk has finished.
    expect(objectives(run(r, 2.1, FOOT(100, 10)))).toEqual(['Take it to the *drop*.']);
  });

  it('gives a car its own size of extra reach, but not someone on foot', () => {
    const r = new MissionRunner(JOB, 600);
    r.begin();
    const edge = 100 + 4 + VEHICLE_REACH / 2;
    expect(types(run(r, 0.1, FOOT(edge, 0, 0)))).not.toContain('reached');
    expect(types(run(r, 0.1, CAR(edge, 0, 0)))).toContain('reached');
  });

  it('passes at the last stop with the time taken, and lets the last lines play out', () => {
    const r = new MissionRunner(JOB, 600);
    r.begin();
    run(r, 10, FOOT(0, 0));
    run(r, 0.1, FOOT(100, 0, 0));
    run(r, 20, FOOT(100, 100));
    const ev = run(r, 0.1, FOOT(100, 199, 3));
    const passed = ev.find((e) => e.type === 'passed');
    expect(passed).toBeDefined();
    // 10 + 0.1 + 20 s of steps, and the first step of the last run.
    expect(passed!.type === 'passed' && passed!.elapsedS).toBeCloseTo(30.1 + 1 / 60, 3);
    expect(r.state).toBe('passed');
    expect(said(ev)).toEqual(['Thanks.']);
    expect(ev.find((e) => e.type === 'target')).toMatchObject({ stop: null });
    expect(r.talking).toBe(true);
    // The second line follows, then nothing more.
    expect(said(run(r, 2.1, FOOT(100, 199)))).toEqual(['Now go.']);
    run(r, 2.1, FOOT(100, 199));
    expect(r.talking).toBe(false);
    expect(run(r, 1, FOOT(100, 199))).toEqual([]);
  });

  it('fails when the player dies', () => {
    const r = new MissionRunner(JOB, 600);
    r.begin();
    run(r, 1, FOOT(0, 0));
    const ev = r.step(1 / 60, { x: 0, z: 0, speed: 0, mode: 'dead' });
    expect(ev.find((e) => e.type === 'failed')).toMatchObject({ reason: 'You died.' });
    expect(r.state).toBe('failed');
    expect(r.talking).toBe(false);
    expect(r.step(1 / 60, FOOT(100, 0))).toEqual([]);
  });

  it('fails when the time runs out, and counts down until then', () => {
    const r = new MissionRunner(JOB, 30);
    r.begin();
    run(r, 20, FOOT(0, 0));
    expect(r.remaining).toBeCloseTo(10, 1);
    const ev = run(r, 11, FOOT(0, 0));
    expect(ev.find((e) => e.type === 'failed')).toMatchObject({ reason: 'Time ran out.' });
    expect(r.remaining).toBe(0);
  });

  it('can be abandoned once', () => {
    const r = new MissionRunner(JOB, 600);
    r.begin();
    expect(types(r.abandon('Gave up.'))).toContain('failed');
    expect(r.abandon('Again.')).toEqual([]);
  });
});
