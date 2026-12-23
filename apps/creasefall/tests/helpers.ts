import { DT } from '../src/config/balance.ts';
import { initPhysics } from '../src/sim/physics.ts';
import { Sim } from '../src/sim/sim.ts';
import type { Mode } from '../src/sim/sim.ts';
import type { InputCommand, Level, SimEvent, StaticPiece } from '../src/sim/types.ts';
import { Rng } from '../src/core/rng.ts';
import { Button, emptyCommand } from '../src/sim/types.ts';
import { LevelBuilder, buildTerrain } from '../src/sim/builder.ts';
import { Fighter } from '../src/sim/fighter.ts';
import { buildYard } from '../src/sim/yard.ts';
import { YardMode } from '../src/sim/yardMode.ts';

export { emptyCommand, DT };

export const quietMode = (): Mode => ({
  interactables: [], start() {}, step() {}, interact() {}, discStruck: (p) => p, discMissed() {},
});

/** A flat 400 m field with whatever the test builds on it. Floor height is 0, ink far below. */
export function fieldLevel(build: (b: LevelBuilder) => void = () => {}, dry: (x: number, z: number) => boolean = () => false): Level {
  const b = new LevelBuilder();
  build(b);
  return {
    name: 'Field', inkLevel: -50, foldBase: 0,
    terrain: buildTerrain(() => 0, { x0: -200, z0: -200, x1: 200, z1: 200 }, 20, () => [0, 0]),
    pieces: b.pieces as StaticPiece[],
    spawn: { x: 0, y: 0, z: 0, yaw: 0 },
    surfaceAt: () => 'paper', heightAt: () => 0, dryAt: dry, bounds: { x0: -100, z0: -100, x1: 100, z1: 100 },
  };
}

export async function fieldSim(build?: (b: LevelBuilder) => void, seed = 1, dry?: (x: number, z: number) => boolean): Promise<Sim> {
  await initPhysics();
  return new Sim(seed, fieldLevel(build, dry), quietMode());
}

export async function yardSim(seed = 1): Promise<{ sim: Sim; mode: YardMode; player: Fighter }> {
  await initPhysics();
  const mode = new YardMode();
  const sim = new Sim(seed, buildYard(), mode);
  return { sim, mode, player: mode.player };
}

export type Script = (tick: number) => Partial<InputCommand>;

/** Runs ticks for one scripted fighter and returns every event. */
export function run(sim: Sim, f: Fighter, ticks: number, script: Script = () => ({})): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    const cmd = { ...emptyCommand(), ...script(i) };
    sim.step(new Map([[f.id, cmd]]));
    events.push(...sim.drain());
  }
  return events;
}

/** Plausible, seeded player input: runs, turns, jumps, shoots, swaps and slides. */
export function fuzz(seed: number, ticks: number): InputCommand[] {
  const rng = new Rng(seed);
  const out: InputCommand[] = [];
  let c = emptyCommand();
  for (let i = 0; i < ticks; i++) {
    if (rng.next() < 0.04) {
      c = {
        ...emptyCommand(), moveX: rng.int(3) - 1, moveY: rng.int(4) === 0 ? -1 : 1,
        lookYaw: rng.signed() * 0.05, lookPitch: rng.signed() * 0.01,
        buttons: (rng.next() < 0.6 ? Button.Sprint : 0) | (rng.next() < 0.3 ? Button.Fire : 0)
          | (rng.next() < 0.2 ? Button.Aim : 0) | (rng.next() < 0.2 ? Button.Crouch : 0),
      };
    }
    out.push({ ...c, buttons: c.buttons | (rng.next() < 0.03 ? Button.Jump : 0), slot: rng.next() < 0.01 ? rng.int(5) : -1 });
  }
  return out;
}

