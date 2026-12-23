// Plays the bonfire many times with test players and prints how the fights came out.
//   node tools/fights.ts [fights per skill] [first seed]

import { bonfire } from '../src/sim/bonfire.ts';
import { percept } from '../src/sim/percept.ts';
import { step } from '../src/sim/step.ts';
import { DT, type Hero } from '../src/sim/types.ts';
import { SKILLS, Tester } from '../src/player/tester.ts';

import { spawn } from 'node:child_process';

const n = Number(process.argv[2] ?? 40);
const first = Number(process.argv[3] ?? 1);
const verbose = process.argv.includes('-v');
const only = process.argv.find((a) => a in SKILLS);
if (!only && !verbose) {
  // One process for each kind of player.
  await Promise.all(
    Object.keys(SKILLS).map(
      (k) =>
        new Promise<void>((done) => {
          const c = spawn(process.execPath, [import.meta.filename, String(n), String(first), k]);
          let out = '';
          c.stdout.on('data', (d: Buffer) => (out += d.toString()));
          c.stderr.on('data', (d: Buffer) => (out += d.toString()));
          c.on('close', () => {
            process.stdout.write(out);
            done();
          });
        }),
    ),
  );
  process.exit(0);
}

const pct = (list: number[], p: number): number => {
  const s = [...list].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
};

for (const [name, skill] of Object.entries(SKILLS)) {
  if (only && name !== only) continue;
  const times: number[] = [];
  const cries: number[] = [];
  const falls: number[] = [];
  const hurts: number[] = [];
  const first1: number[] = [];
  const alone: number[] = [];
  const heralds: number[] = [];
  const used: Record<string, number> = {};
  const peak: number[] = [];
  const solid: number[][] = [];
  const ends: Record<string, number> = {};
  let ok = 0;
  let tried = 0;
  let long = 0;
  const wrong: Record<string, number> = {};
  const byTurn: { believed: number[]; routed: number[] }[] = [];
  const t0 = performance.now();
  for (let i = 0; i < n; i++) {
    const w = bonfire(first + i);
    const h = w.heroes[0] as Hero;
    const bot = new Tester(first + i, skill, h.yaw);
    let hurt = 0;
    let steps = 0;
    let fightEnd = 0;
    const power: number[] = [];
    let cur = 0;
    while (w.phase !== 'over' && steps < 60 * 240) {
      step(w, [bot.play(percept(w, h), DT)]);
      steps++;
      for (const e of w.events) {
        if (e.type === 'hurt') hurt++;
        if (e.type === 'cry') {
          used[e.cry] = (used[e.cry] ?? 0) + 1;
          if (w.cries === 1) first1.push(steps / 60);
        }
        if (e.type === 'cryEnd') {
          power.push(cur);
          cur = 0;
        }
        if (e.type === 'beaten') fightEnd = steps / 60;
        if (e.type === 'last') alone.push(steps / 60);
        if (e.type === 'fall') falls.push(1);
        if (verbose && ['cry', 'cryEnd', 'rout', 'last', 'beaten', 'released', 'fall', 'fizzle', 'herald', 'topple', 'end', 'hurt', 'burn', 'break', 'snag'].includes(e.type))
          console.log((steps / 60).toFixed(1).padStart(6), JSON.stringify(e));
        if (verbose && e.type === 'say') console.log((steps / 60).toFixed(1).padStart(6), '   ', w.people.find((p) => p.id === e.who)?.name ?? 'HERO', '—', e.text);
      }
      if (h.cry && h.cry.strength >= 4) cur += DT;
      w.events.length = 0;
    }
    if (steps >= 60 * 240) long++;
    times.push(fightEnd || steps / 60);
    cries.push(w.cries);
    hurts.push(hurt);
    heralds.push(w.people.some((p) => p.kind === 'herald') ? 1 : 0);
    solid.push(power);
    for (const d of w.record) peak.push(d.believed);
    w.record.forEach((d, k) => {
      const b = (byTurn[k] ??= { believed: [], routed: [] });
      b.believed.push(d.believed);
      b.routed.push(d.routed);
    });
    ends[w.ending ?? 'none'] = (ends[w.ending ?? 'none'] ?? 0) + 1;
    for (const a of bot.attempts) {
      tried++;
      if (a.got === a.promised) ok++;
      else wrong[`${a.promised}->${a.got}`] = (wrong[`${a.promised}->${a.got}`] ?? 0) + 1;
    }
  }
  const inTime = times.filter((t) => t >= 50 && t <= 90).length / n;
  const inCries = cries.filter((c) => c >= 2 && c <= 4).length / n;
  const mean = (l: number[]): string => (l.reduce((a, b) => a + b, 0) / Math.max(1, l.length)).toFixed(2);
  console.log(
    `${name.padEnd(7)} time p10/50/90 ${pct(times, 0.1).toFixed(0)}/${pct(times, 0.5).toFixed(0)}/${pct(times, 0.9).toFixed(0)}s  50-90s ${(inTime * 100).toFixed(0)}%  cries ${mean(cries)} (2-4: ${(inCries * 100).toFixed(0)}%)  first cry ${pct(first1, 0.5).toFixed(1)}s alone ${pct(alone, 0.5).toFixed(0)}s  promised ${ok}/${tried}`,
  );
  console.log(
    `        hurt ${mean(hurts)}  falls/fight ${(falls.length / n).toFixed(2)}  herald ${mean(heralds)}  solid power 1st ${mean(solid.map((s) => s[0] ?? 0))}s 2nd ${mean(solid.map((s) => s[1] ?? 0))}s 3rd ${mean(solid.map((s) => s[2] ?? 0))}s  believed/ran by cry ${byTurn.slice(0, 5).map((b) => `${mean(b.believed)}/${mean(b.routed)}(${b.believed.length})`).join(' ')}  ends ${JSON.stringify(ends)}  used ${JSON.stringify(used)}  wrong ${JSON.stringify(wrong)} stuck ${long}  ${((performance.now() - t0) / n).toFixed(0)}ms each`,
  );
}
