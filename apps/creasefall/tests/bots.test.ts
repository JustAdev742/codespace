import { beforeAll, describe, expect, it } from 'vitest';
import { BALANCE, SKILLS, TEMPERS, WEAPONS } from '../src/config/balance.ts';
import type { Difficulty, Temper, WeaponId } from '../src/config/balance.ts';
import { DEG } from '../src/core/math.ts';
import { Rng } from '../src/core/rng.ts';
import { aimError } from '../src/sim/bots/fight.ts';
import { makeMind } from '../src/sim/bots/mind.ts';
import type { Mind } from '../src/sim/bots/mind.ts';
import { Nav } from '../src/sim/bots/nav.ts';
import { feel } from '../src/sim/bots/nerve.ts';
import { contactOf, noticing, sees, sense } from '../src/sim/bots/senses.ts';
import { heatAt } from '../src/sim/bots/decide.ts';
import { walk } from '../src/sim/bots/steer.ts';
import type { Fighter } from '../src/sim/fighter.ts';
import { buildIsland } from '../src/sim/island/island.ts';
import { LANDMARKS } from '../src/sim/island/plan.ts';
import { MatchMode } from '../src/sim/matchMode.ts';
import { initPhysics } from '../src/sim/physics.ts';
import { PANEL } from '../src/sim/pieceShapes.ts';
import { Sim as World } from '../src/sim/sim.ts';
import { Button } from '../src/sim/types.ts';
import type { InputCommand, Level, SimEvent } from '../src/sim/types.ts';
import { DT, emptyCommand, fieldSim, quietMode, run } from './helpers.ts';

/** Worlds live in memory that nobody clears up by itself, and these tests make hundreds. The last few are kept, the rest go. */
const worlds: World[] = [];
class Sim extends World {
  constructor(...args: ConstructorParameters<typeof World>) { super(...args); worlds.push(this); while (worlds.length > 8) worlds.shift()!.physics.dispose(); }
}

const secs = (s: number): number => Math.round(s / DT);
const none = new Map<number, InputCommand>();
let island: Level;
beforeAll(async () => { await initPhysics(); island = buildIsland(); });

/** A bot at the origin looking along -Z, and somebody else that the test moves about. */
function pair(sim: Sim, x: number, z: number, o: { temper?: Temper; difficulty?: Difficulty; seed?: number } = {}): { bot: Fighter; m: Mind; other: Fighter } {
  const m = makeMind(o.seed ?? 4, o.temper ?? 'hunter', o.difficulty ?? 'even', { x: 0, z: 0 }, 0);
  const bot = sim.spawn('Bot', { kind: 'bot', mind: m }, 0, 0, 0, 0), other = sim.spawn('Other', { kind: 'player' }, x, 0, z, 0);
  return { bot, m, other };
}
/** Lets the bot look and listen without letting it act, so that only its senses are tested. */
function observe(sim: Sim, bot: Fighter, m: Mind, other: Fighter, seconds: number, cmd: Partial<InputCommand> = {}): void {
  bot.brain = { kind: 'player' };
  for (let t = 0; t < secs(seconds); t++) {
    sim.step(new Map([[other.id, { ...emptyCommand(), ...cmd }]]));
    sim.drain();
    if (sim.tick % BALANCE.bots.think === 0) sense(sim, bot, m, BALANCE.bots.think * DT);
  }
}

describe('what a bot can see', () => {
  it('sees somebody standing in the open in front of it', async () => {
    const sim = await fieldSim(), { bot, m, other } = pair(sim, 0, -20);
    observe(sim, bot, m, other, 1);
    expect(contactOf(m, other.id)).toMatchObject({ visible: true });
  });

  it('has no idea of somebody behind a wall who keeps still', async () => {
    const sim = await fieldSim((b) => b.box('wall', 0, 0, -10, 12, 4, 0.4)), { bot, m, other } = pair(sim, 0, -20);
    observe(sim, bot, m, other, 6);
    expect(m.contacts).toHaveLength(0);
  });

  it('looks through vellum but not through card or foil', async () => {
    for (const stock of [0, 1, 2] as const) {
      const sim = await fieldSim(), { bot, m, other } = pair(sim, 0, -20);
      for (const i of [-2, -1, 0, 1]) expect(typeof sim.folds.put({ kind: PANEL, i, j: 0, k: -3, dir: 0 }, stock, other.id)).toBe('object');
      observe(sim, bot, m, other, 2);
      expect(contactOf(m, other.id)?.visible ?? false).toBe(stock === 2);
    }
  });

  it('cannot make anybody out through thick smoke, and can again once it has cleared', async () => {
    const sim = await fieldSim(undefined, 3, (_x, z) => z < -6 && z > -16), a = { x: 0, y: 1.6, z: 0 }, b = { x: 0, y: 1.2, z: -24 };
    expect(sees(sim, a, b)).toBe(true);
    for (let x = -10; x <= 10; x += 2) sim.fire.ignite({ x, y: 0, z: -11 }, 3, -1);
    let thick = false;
    for (let t = 0; t < secs(4) && !thick; t++) { sim.step(none); sim.drain(); thick = !sees(sim, a, b); }
    expect(thick).toBe(true);
    for (let t = 0; t < secs(40) && sim.fire.burning.length > 0; t++) { sim.step(none); sim.drain(); }
    expect(sees(sim, a, b)).toBe(true);
  });

  it('does not see behind itself, and sees less at the edge, far off, or when somebody ducks', async () => {
    const sim = await fieldSim(), { bot, m, other } = pair(sim, 0, 15);
    observe(sim, bot, m, other, 5);
    expect(m.contacts).toHaveLength(0);
    const { viewDeg, sight } = BALANCE.bots;
    expect(noticing(10, viewDeg * DEG + 0.01, 0, false, false)).toBe(0);
    expect(noticing(sight + 1, 0, 6, false, true)).toBe(0);
    const plain = noticing(40, 0, 0, false, false);
    expect(noticing(40, 40 * DEG, 0, false, false)).toBeLessThan(plain);
    expect(noticing(100, 0, 0, false, false)).toBeLessThan(plain);
    expect(noticing(40, 0, 0, true, false)).toBeLessThan(plain);
    expect(noticing(40, 0, 6, false, false)).toBeGreaterThan(plain);
  });

  it('remembers where it last saw somebody, and is not told where they went', async () => {
    const sim = await fieldSim((b) => b.box('wall', 30, 0, -10, 40, 4, 0.4)), { bot, m, other } = pair(sim, 0, -20);
    observe(sim, bot, m, other, 1);
    const c = contactOf(m, other.id)!;
    expect(c.visible).toBe(true);
    // Gone behind the wall without a sound.
    other.place(25, 0, -20, 0);
    observe(sim, bot, m, other, 2);
    expect(c.visible).toBe(false);
    expect(Math.hypot(c.x, c.z + 20)).toBeLessThan(0.5);
    observe(sim, bot, m, other, BALANCE.bots.remembers);
    expect(contactOf(m, other.id)).toBeUndefined();
  });
});

describe('what a bot can hear', () => {
  const steps = async (z: number, cmd: Partial<InputCommand>): Promise<{ m: Mind; other: Fighter }> => {
    // Behind its back, so that ears are all it has.
    const sim = await fieldSim(), { bot, m, other } = pair(sim, 0, z);
    other.yaw = other.prevYaw = Math.PI / 2;
    observe(sim, bot, m, other, 1, cmd);
    return { m, other };
  };
  it('hears running close by, but only roughly where', async () => {
    const { m, other } = await steps(15, { moveY: 1, buttons: Button.Sprint }), c = contactOf(m, other.id);
    expect(c).toBeDefined();
    expect(c!.visible).toBe(false);
    expect(c!.since).toBeGreaterThan(0);
    const off = Math.hypot(c!.x - other.pos.x, c!.z - other.pos.z);
    expect(off).toBeGreaterThan(0.05); expect(off).toBeLessThan(8);
  });
  it('hears neither crouched steps at the same distance nor running far away', async () => {
    expect((await steps(15, { moveY: 1, buttons: Button.Crouch })).m.contacts).toHaveLength(0);
    expect((await steps(60, { moveY: 1, buttons: Button.Sprint })).m.contacts).toHaveLength(0);
  });
});

describe('how a bot aims', () => {
  it('takes 250 to 600 ms to react at every difficulty', () => {
    for (const d of Object.keys(SKILLS) as Difficulty[]) for (let s = 0; s < 200; s++) {
      const { reaction } = makeMind(s, 'hunter', d, { x: 0, z: 0 }, 0).skill;
      expect(reaction).toBeGreaterThanOrEqual(0.25); expect(reaction).toBeLessThanOrEqual(0.6);
    }
  });

  it('never fires sooner after first seeing somebody than its reaction time', async () => {
    for (const difficulty of ['gentle', 'even', 'sharp'] as const) {
      const sim = await fieldSim(), { bot, m, other } = pair(sim, 0, -18, { difficulty });
      bot.giveAll(0); other.health = 100;
      let shot = -1;
      for (let t = 0; t < secs(12) && shot < 0; t++) { sim.step(none); for (const e of sim.drain()) if (e.type === 'shot' && e.fighter === bot.id) shot = sim.tick; }
      expect(shot).toBeGreaterThan(0);
      const c = contactOf(m, other.id)!;
      expect((shot - c.since) * DT).toBeGreaterThanOrEqual(m.skill.reaction - DT * 2);
    }
  });

  it('is less steady far away, against a moving target, on the move and under stress, and settles while it tracks', () => {
    const m = makeMind(1, 'hunter', 'even', { x: 0, z: 0 }, 0), base = aimError(m, 30, 0, 0, 0, 0);
    expect(base).toBeCloseTo(m.skill.error * DEG, 6);
    expect(aimError(m, 80, 0, 0, 0, 0)).toBeGreaterThan(base * 1.5);
    expect(aimError(m, 30, 7, 0, 0, 0)).toBeGreaterThan(base * 1.5);
    expect(aimError(m, 30, 0, 7, 0, 0)).toBeGreaterThan(base);
    expect(aimError(m, 30, 0, 0, 1, 0)).toBeGreaterThan(base * 1.5);
    expect(aimError(m, 30, 0, 0, 0, 9)).toBeLessThan(base * 0.7);
  });

  it('hits somebody who stands still with every weapon it aims, through a scope as well', async () => {
    for (const [id, d] of [['compass', 40], ['band', 25], ['stapler', 8], ['punch', 6]] as const) {
      let shots = 0, hits = 0;
      for (const seed of [4, 11, 18]) {
        const sim = await fieldSim(undefined, seed), { bot, m, other } = pair(sim, 0, -d, { seed });
        m.skill.error = 0;
        bot.slots = [{ id, rarity: 1, mag: WEAPONS[id].magazine }, null, null];
        bot.refills[id] = 99;
        for (let t = 0; t < secs(8); t++) {
          other.health = 100;
          // Whether to start a fight is up to its temper; here it always does.
          const c = contactOf(m, other.id);
          if (c) { c.engage = true; c.settled = Infinity; }
          sim.step(new Map([[other.id, emptyCommand()]]));
          for (const e of sim.drain()) { if (e.type === 'shot' && e.fighter === bot.id) shots += 1; if (e.type === 'damage' && e.source === bot.id) hits += 1; }
        }
      }
      expect(shots, id).toBeGreaterThan(2);
      expect(hits / shots, id).toBeGreaterThan(0.6);
    }
  });

  it('gets better with difficulty in skill and judgement only', async () => {
    const { gentle, even, sharp } = SKILLS;
    for (const [a, b] of [[gentle, even], [even, sharp]] as const) {
      expect(b.errorDeg[0]).toBeLessThan(a.errorDeg[0]); expect(b.reaction[0]).toBeLessThanOrEqual(a.reaction[0]); expect(b.judgement).toBeGreaterThan(a.judgement);
    }
    // The same shot costs the same health, whoever fires it and however hard the match is.
    const cost: number[] = [];
    for (const difficulty of ['gentle', 'even', 'sharp'] as const) {
      const mode = new MatchMode({ bots: 3, difficulty }), sim = new Sim(2, island, mode);
      expect(mode.field.every((f) => f.health === mode.player.health && f.laminate === mode.player.laminate)).toBe(true);
      const [you, bot] = mode.field as [Fighter, Fighter]; you.away = bot.away = false;
      sim.damage(you, 24, bot.id, 'band', you.pos, you.pos, false, 10); sim.damage(bot, 24, you.id, 'band', bot.pos, bot.pos, false, 10);
      expect(you.health).toBe(bot.health); cost.push(you.health);
    }
    expect(new Set(cost).size).toBe(1);
  });
});

describe('nerve', () => {
  it('holds after one hit, breaks when a lot goes wrong at once, and comes back', async () => {
    const sim = await fieldSim(), { bot, m } = pair(sim, 0, -20, { temper: 'scavenger' });
    m.strength = bot.health + bot.laminate; bot.health -= 20; feel(sim, bot, m, 0.1);
    expect(m.panic).toBeNull(); expect(m.nerve).toBeLessThan(1);
    const kinds = new Set<string>();
    for (let seed = 0; seed < 40; seed++) {
      const q = makeMind(seed, 'scavenger', 'even', { x: 0, z: 0 }, 0); q.strength = 200; bot.health = 40; bot.laminate = 0; bot.alight = 3;
      for (let i = 0; i < 6; i++) feel(sim, bot, q, 0.1);
      if (q.panic) kinds.add(q.panic.kind);
    }
    expect([...kinds].sort()).toEqual(['run', 'spray']);
    bot.alight = 0; m.strength = bot.health + bot.laminate; const low = m.nerve;
    for (let i = 0; i < 20; i++) feel(sim, bot, m, 0.1);
    expect(m.nerve).toBeGreaterThan(low);
  });

  it('gives each temperament its own habits', () => {
    expect(TEMPERS.hunter.bold).toBeGreaterThan(TEMPERS.survivor.bold);
    expect(TEMPERS.builder.folds).toBeGreaterThan(TEMPERS.scavenger.folds);
    expect(TEMPERS.scavenger.greed).toBeGreaterThan(TEMPERS.hunter.greed);
    expect(TEMPERS.survivor.early).toBeGreaterThan(TEMPERS.hunter.early);
    expect(Object.values(TEMPERS).reduce((s, t) => s + t.share, 0)).toBeCloseTo(1, 6);
  });
});

/** Walks a fighter that nobody steers with the legs of a bot. Returns the ticks it took, or -1. */
function lead(sim: Sim, f: Fighter, x: number, z: number, y: number | undefined, most: number, each: (events: SimEvent[]) => void = () => {}): number {
  const m = makeMind(6, 'hunter', 'even', { x: 0, z: 0 }, 0);
  for (let t = 0; t < most; t++) {
    const cmd = emptyCommand();
    walk(sim, f, cmd, m, x, z, false, y);
    each(run(sim, f, 1, () => cmd));
    if (Math.hypot(f.pos.x - x, f.pos.z - z) < 1 && (y === undefined || Math.abs(f.pos.y - y) < 0.7)) return t;
  }
  return -1;
}

describe('finding the way', () => {
  it('climbs the stairs of every house that has any', () => {
    const nav = Nav.of(island), missed: string[] = [];
    for (const h of island.houses!) {
      const tops = h.stairs.map((s) => s?.top), top = tops.filter((t) => t).at(-1);
      if (!top || !nav.climb(top.x, top.y!, top.z)) continue;
      // The sheds out at sea are for those who come by air.
      const start = h.stairs[0]!.side;
      if (h.y < 0.5) continue;
      const sim = new Sim(3, island, quietMode()); sim.ink.level = -50;
      const f = sim.spawn('Walker', { kind: 'player' }, start.x, h.y + 0.05, start.z, 0);
      if (lead(sim, f, top.x, top.z, top.y, secs(30)) < 0) missed.push(`${h.x.toFixed(0)},${h.z.toFixed(0)}`);
    }
    expect(missed).toEqual([]);
  }, 60000);

  it('comes in by the door and up the stairs from outside', () => {
    const nav = Nav.of(island), missed: string[] = [];
    for (const h of island.houses!) {
      const top = h.stairs.map((s) => s?.top).filter((t) => t).at(-1);
      if (!top || h.y < 0.5 || !nav.climb(top.x, top.y!, top.z)) continue;
      for (const a of [0, 1, 2, 3]) {
        const x = h.x + Math.sin(h.ry + (a * Math.PI) / 2) * 15, z = h.z + Math.cos(h.ry + (a * Math.PI) / 2) * 15;
        if (nav.solid(x, z) || Math.abs(nav.floor(x, z) - h.y) > 1.5 || nav.house(x, z)) continue;
        const sim = new Sim(3, island, quietMode()); sim.ink.level = -50;
        const f = sim.spawn('Walker', { kind: 'player' }, x, nav.floor(x, z) + 0.05, z, 0);
        if (lead(sim, f, top.x, top.z, top.y, secs(45)) < 0) missed.push(`${h.x.toFixed(0)},${h.z.toFixed(0)} from ${a}`);
      }
    }
    expect(missed).toEqual([]);
  }, 60000);

  it('crosses every bridge without getting its feet wet', () => {
    const wet: string[] = [];
    for (const [n, b] of island.bridges!.entries()) for (const [from, to] of [[b.a, b.b], [b.b, b.a]] as const) {
      const sim = new Sim(3, island, quietMode()), l = Math.hypot(to.x - from.x, to.z - from.z), ux = (to.x - from.x) / l, uz = (to.z - from.z) / l;
      const f = sim.spawn('Walker', { kind: 'player' }, from.x + ux, from.y + 0.6, from.z + uz, 0);
      let swam = 0;
      if (lead(sim, f, to.x + ux * 3, to.z + uz * 3, undefined, secs(30), () => { if (f.inInk) swam++; }) < 0 || swam > 0) wet.push(`${n} (${swam} ticks)`);
    }
    expect(wet).toEqual([]);
  }, 60000);

  it('finds a real way between any two landmarks, however far apart, and never just a straight line through the sea', () => {
    const nav = Nav.of(island), sim = new Sim(3, island, quietMode()), lost: string[] = [];
    for (const a of LANDMARKS) for (const b of LANDMARKS) {
      if (a === b) continue;
      const way = nav.route(sim.ink, sim.fire, a.x, a.z, b.x, b.z);
      if (way.length < 2 && !nav.clear(sim.ink, a.x, a.z, b.x, b.z)) lost.push(`${a.id} to ${b.id}`);
    }
    expect(lost).toEqual([]);
  });

  it('gets on to a bridge at its near end, whichever side it comes from', () => {
    const nav = Nav.of(island), sim = new Sim(3, island, quietMode()), off: string[] = [];
    for (const [n, b] of island.bridges!.entries()) for (const [near, far] of [[b.a, b.b], [b.b, b.a]] as const) for (const side of [-24, 24]) {
      const l = Math.hypot(far.x - near.x, far.z - near.z), ux = (far.x - near.x) / l, uz = (far.z - near.z) / l, x = near.x - uz * side, z = near.z + ux * side;
      if (nav.solid(x, z) || nav.floor(x, z) < 0.3) continue;
      const way = nav.route(sim.ink, sim.fire, x, z, far.x + ux * 12, far.z + uz * 12), i = way.findIndex((p) => Math.hypot(p.x - far.x, p.z - far.z) < 0.1);
      // Another way round without this bridge is fine too.
      if (i < 0) continue;
      if (i === 0 || Math.hypot(way[i - 1]!.x - near.x, way[i - 1]!.z - near.z) > 0.1) off.push(`${n} from ${side}`);
    }
    expect(off).toEqual([]);
  });

  it('cuts its way out when somebody has folded it in', async () => {
    const sim = await fieldSim(), f = sim.spawn('Walker', { kind: 'player' }, 2, 0, 2, 0), by = sim.spawn('Mason', { kind: 'player' }, 60, 0, 60, 0);
    for (let dir = 0; dir < 4; dir++) expect(typeof sim.folds.put({ kind: PANEL, i: 0, j: 0, k: 0, dir }, 1, by.id)).toBe('object');
    expect(lead(sim, f, 2, -30, undefined, secs(20))).toBeGreaterThan(0);
    expect([...sim.folds.pieces.values()].some((p) => p.cut >= 1 && p.cut <= 3)).toBe(true);
  });
});

describe('walls, for bots and players alike', () => {
  it('never lets a body sink into a wall it runs along, nor jams it there with a new piece', () => {
    const rng = new Rng(5), sunk: string[] = [], jammed: string[] = [];
    let folded = 0;
    // Once with the full physics that anybody near a player gets, once with the shortcut for those far away.
    for (const away of [false, true]) for (const h of island.houses!) for (let n = 0; n < 3; n++) {
      const a = h.ry + (n % 4) * (Math.PI / 2), out = (n % 2 ? h.w : h.d) / 2 + 1.5, x = h.x + Math.sin(a) * out + rng.range(-2, 2) * Math.cos(a), z = h.z + Math.cos(a) * out - rng.range(-2, 2) * Math.sin(a);
      if (h.y < 0.5 || Math.abs(island.heightAt(x, z) - h.y) > 0.8) continue;
      const sim = new Sim(n + 1, island, { ...quietMode(), far: () => away }); sim.ink.level = -50;
      const f = sim.spawn('Folder', { kind: 'player' }, x, h.y + 0.05, z, a);
      f.giveAll(0); f.infiniteSheets = true; 
      if (!sim.physics.fits('stand', f.pos)) continue;
      // A head may graze a lintel by a few centimetres. That is not being in a wall.
      const free = (): boolean => f.motion === 'mantle' || sim.physics.fits('stand', f.pos) || sim.physics.fits('stand', { ...f.pos, y: f.pos.y - 0.12 });
      // Along the wall, leaning into it. Yaw 0 looks at -Z, so this looks at the house.
      const at = `${h.x.toFixed(0)},${h.z.toFixed(0)} side ${n}${away ? ', far away' : ''}`;
      let lean = 0, inside = 0, most = 0;
      for (let t = 0; t < 300; t++) {
        if (t % 12 === 0) lean = Math.atan2(f.pos.x - h.x, f.pos.z - h.z) + rng.range(-1.5, 1.5);
        run(sim, f, 1, () => ({ lookYaw: lean - f.yaw, moveY: 1, buttons: t % 90 < 3 ? Button.Jump : 0 }));
        inside = free() ? 0 : inside + 1; most = Math.max(most, inside);
      }
      // A quarter of a second would show.
      if (most > 15) sunk.push(`${at}, ${most} ticks`);
      const kind = n % 3 as 0 | 1 | 2, yaw = a + rng.range(-Math.PI, Math.PI);
      const did = run(sim, f, 3, (t) => ({ lookYaw: yaw - f.yaw, piece: t === 0 ? kind : -1, buttons: Button.Place }));
      if (!did.some((e) => e.type === 'fold')) continue;
      folded++;
      const { x: x0, y: y0, z: z0 } = f.pos;
      let far = 0;
      for (let d = 0; d < 8 && far < 0.8; d++) for (let t = 0; t < 40; t++) { run(sim, f, 1, () => ({ lookYaw: (d * Math.PI) / 4 - f.yaw, moveY: 1, buttons: t % 20 < 3 ? Button.Jump : 0 })); far = Math.max(far, Math.hypot(f.pos.x - x0, f.pos.y - y0, f.pos.z - z0)); }
      if (far < 0.8) jammed.push(`${at}, kind ${kind}, got ${far.toFixed(2)} m`);
    }
    expect(folded).toBeGreaterThan(40);
    expect(sunk).toEqual([]);
    expect(jammed).toEqual([]);
  }, 90000);
});

describe('jetties and huts on stilts', () => {
  it('counts a floor that is a hop above the ground as ground, and gets out of such a hut again', () => {
    const nav = Nav.of(island), stuck: string[] = [];
    for (const h of island.houses!) {
      if (h.stairs.length > 0 || h.y - island.heightAt(h.x, h.z) < 0.7 || h.y - island.heightAt(h.x, h.z) > 1.9 || nav.solid(h.x, h.z)) continue;
      const sim = new Sim(3, island, quietMode()); sim.ink.level = -50;
      const f = sim.spawn('Walker', { kind: 'player' }, h.x, h.y + 0.05, h.z, 0), x = h.x + Math.sin(h.ry) * 14, z = h.z + Math.cos(h.ry) * 14;
      if (nav.solid(x, z)) continue;
      if (lead(sim, f, x, z, undefined, secs(20)) < 0) stuck.push(`${h.x.toFixed(0)},${h.z.toFixed(0)}`);
    }
    expect(stuck).toEqual([]);
  }, 30000);
});

describe('far from every player', () => {
  it('covers the same ground at the same speed, and never jumps', () => {
    const go = (far: boolean): { x: number; z: number; most: number } => {
      const mode = { ...quietMode(), far: () => far }, sim = new Sim(3, island, mode);
      // Open slopes north-east of the lagoon.
      const x = 150, z = -120, f = sim.spawn('Walker', { kind: 'player' }, x, island.heightAt(x, z) + 0.05, z, -2.2);
      let most = 0, was = { ...f.pos };
      run(sim, f, 40);
      for (let t = 0; t < secs(9); t++) { was = { ...f.pos }; run(sim, f, 1, () => ({ moveY: 1, buttons: Button.Sprint })); most = Math.max(most, Math.hypot(f.pos.x - was.x, f.pos.y - was.y, f.pos.z - was.z)); }
      expect(f.far).toBe(far);
      return { x: f.pos.x, z: f.pos.z, most };
    };
    const near = go(false), far = go(true);
    expect(Math.hypot(near.x - far.x, near.z - far.z)).toBeLessThan(0.8);
    expect(far.most).toBeLessThan(0.45);
  });

  it('switches over once clear of the player and back again before anybody could notice', () => {
    const mode = new MatchMode({ bots: 1, difficulty: 'even' }), sim = new Sim(4, island, mode), [you, bot] = mode.field as [Fighter, Fighter];
    const at = (d: number, was: boolean): boolean => { bot.pos.x = you.pos.x + d; bot.pos.z = you.pos.z; return mode.far(sim, bot, was); };
    expect(at(BALANCE.bots.far + 1, false)).toBe(true); expect(at(BALANCE.bots.far - 1, false)).toBe(false);
    expect(at(BALANCE.bots.far - 1, true)).toBe(true); expect(at(BALANCE.bots.near - 1, true)).toBe(false);
    expect(mode.far(sim, you, false)).toBe(false);
  });
});

describe('the world and the bots', () => {
  it('leaves dry grass before the flames arrive', async () => {
    const sim = await fieldSim(undefined, 5, () => true), { bot, other } = pair(sim, 90, 90);
    other.alive = false;
    run(sim, other, 20);
    // A front that comes from upwind.
    const l = Math.hypot(sim.wind.x, sim.wind.z) || 1, ux = sim.wind.x / l, uz = sim.wind.z / l;
    for (let s = -16; s <= 16; s += 2) sim.fire.ignite({ x: -ux * 14 - uz * s, y: 0, z: -uz * 14 + ux * s }, 2, -1);
    expect(heatAt(sim, -ux * 11, -uz * 11, 0)).toBeGreaterThan(heatAt(sim, ux * 11, uz * 11, 0));
    let burnt = 0;
    for (let t = 0; t < secs(25); t++) { sim.step(none); sim.drain(); if (bot.alight > 0) burnt++; }
    expect(bot.alive).toBe(true);
    expect(burnt * DT).toBeLessThan(3);
  }, 30000);

  it('gets away from the ink in time, on every last hill', () => {
    // Nobody can shoot here, so whoever goes missing has drowned.
    let lost = 0, all = 0;
    for (let hill = 0; hill < 8; hill++) {
      const mode = new MatchMode({ bots: 7, difficulty: 'even', watch: true, hill }), sim = new Sim(40 + hill, island, mode);
      const { phases } = BALANCE.flood, until = secs(phases[0].hold + phases[0].rise + phases[1].hold + phases[1].rise + 2);
      for (let t = 0; t < until; t++) { sim.step(none); sim.drain(); for (const f of mode.field) { for (const w of f.slots) if (w) w.mag = 0; for (const id of Object.keys(f.refills) as WeaponId[]) f.refills[id] = 0; } }
      all += mode.field.length; lost += mode.field.filter((f) => f.report?.cause === 'ink').length;
    }
    expect(all).toBe(56);
    // Mistakes are allowed. One in eight is the most.
    expect(lost).toBeLessThanOrEqual(7);
  }, 120000);

  it('burns somebody out who ducks behind card in the middle of a fight', async () => {
    let lit = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const sim = await fieldSim(undefined, seed), { bot, m, other } = pair(sim, 0, -22, { difficulty: 'sharp', seed });
      bot.giveAll(0);
      const heal = (): void => { other.health = bot.health = 100; };
      // It takes up the fight, and then a wall goes up between them.
      for (let t = 0; t < secs(8) && contactOf(m, other.id)?.engage !== true; t++) { heal(); sim.step(none); sim.drain(); }
      for (const i of [-3, -2, -1, 0, 1, 2]) sim.folds.put({ kind: PANEL, i, j: 0, k: -5, dir: 0 }, 0, other.id);
      let burnt = false;
      for (let t = 0; t < secs(9) && !burnt; t++) { heal(); sim.step(none); for (const e of sim.drain()) if (e.type === 'ignite' && e.piece >= 0) burnt = true; }
      if (burnt) lit++;
    }
    // Not every time, for wax is only one of the ways to deal with a wall.
    expect(lit).toBeGreaterThanOrEqual(2);
  }, 30000);

  it('plays a hundred at once the same way twice', () => {
    const go = (): string => { const sim = new Sim(77, island, new MatchMode({ bots: 99, difficulty: 'even', watch: true })); for (let i = 0; i < secs(25); i++) { sim.step(none); sim.drain(); } return sim.hash(); };
    expect(go()).toBe(go());
  }, 120000);
});
