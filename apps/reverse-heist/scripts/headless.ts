// Headless match runner: plays complete matches between the crew AI and the
// scripted operator, without a browser. Used for balance and for smoke tests.
//
//   npm run sim:headless -- --mission first-night --skill 0.6 --runs 10
//   npm run sim:headless -- --all --runs 6
//   npm run sim:headless -- --mission blind-spots --skill 0 --verbose

import { Sim } from "../src/sim/sim";
import { OperatorBot } from "../src/sim/opbot";
import { campaignConfig, endlessConfig, MISSIONS } from "../src/sim/missions";
import { computeResult } from "../src/sim/scoring";
import type { Difficulty } from "../src/sim/types";

const args = process.argv.slice(2);
const opt = (name: string, def: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : def;
};
const flag = (name: string) => args.includes(`--${name}`);

const runs = Number(opt("runs", "5"));
const skills = opt("skill", "0,0.5,0.9").split(",").map(Number);
const difficulty = opt("difficulty", "operator") as Difficulty;
const verbose = flag("verbose");
const missionIds = flag("all") ? MISSIONS.map((m) => m.id) : opt("mission", "first-night").split(",");
const endless = Number(opt("endless", "-1"));

function play(cfgFor: (seed: number) => ReturnType<typeof campaignConfig>, skill: number, seed: number) {
  const cfg = cfgFor(seed);
  const sim = new Sim(cfg);
  const bot = new OperatorBot(sim, skill, seed + 99);
  const t0 = performance.now();
  let steps = 0;
  while (!sim.outcome && steps < cfg.duration * 10 + 50) {
    bot.tick();
    sim.step();
    steps++;
  }
  const ms = performance.now() - t0;
  const r = computeResult(sim);
  if (verbose) {
    for (const e of sim.events) if (e.sev !== "info") console.log(`  [${e.t.toFixed(1).padStart(6)}] ${e.sev.padEnd(8)} ${e.text}`);
    for (const m of sim.crewMsgs) console.log(`  (${m.t.toFixed(1).padStart(6)}) ${m.from}: ${m.text}`);
    const errs = bot.log.filter((l) => !l.ok);
    if (errs.length) console.log("  bot errors:", [...new Set(errs.map((e) => e.error))].slice(0, 8));
  }
  return { r, ms, steps, sim };
}

function summarize(label: string, cfgFor: (seed: number) => ReturnType<typeof campaignConfig>) {
  for (const skill of skills) {
    let secWins = 0;
    const reasons: Record<string, number> = {};
    let dur = 0;
    let ms = 0;
    let loot = 0;
    let caught = 0;
    for (let i = 0; i < runs; i++) {
      const res = play(cfgFor, skill, 1000 + i * 17);
      const r = res.r;
      if (r.won) secWins++;
      reasons[r.outcome.reason] = (reasons[r.outcome.reason] ?? 0) + 1;
      dur += r.duration;
      ms += res.ms;
      loot += r.crewOps.lootTaken;
      caught += r.apprehended;
      if (flag("why")) console.log(`  ${label} #${i}: ${res.r.outcome.reason} ${res.sim.crew.log.filter((l) => l.startsWith("Aborted")).join(" ")}`);
      if (verbose) console.log(`${label} skill=${skill} seed#${i}: ${r.outcome.reason} at ${r.duration}s, rating ${r.rating}; plan ${r.plan.entry} -> ${r.plan.exit}`);
    }
    console.log(
      `${label.padEnd(20)} skill ${skill.toFixed(2)}  security ${secWins}/${runs}  ${JSON.stringify(reasons)}  avg ${(dur / runs).toFixed(0)}s  loot ${(loot / runs).toFixed(1)}  caught ${(caught / runs).toFixed(1)}  ${(ms / runs).toFixed(0)}ms/match`,
    );
  }
}

if (endless >= 0) {
  summarize(`endless-${endless}`, (seed) => endlessConfig(endless, seed, { difficulty, unlocks: [], memory: null }));
} else {
  for (const id of missionIds) {
    summarize(id, (seed) => campaignConfig(id, { difficulty, unlocks: [], memory: null, seed }));
  }
}
