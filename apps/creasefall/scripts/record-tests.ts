import { readFileSync, writeFileSync } from 'node:fs';

/**
 * Writes tests.json from the results of the last unit run and the last browser run, so the file can
 * only say what really happened. Run it through "npm run test:record" or "npm run check".
 */
const root = new URL('../', import.meta.url);
const read = <T>(path: string): T | null => { try { return JSON.parse(readFileSync(new URL(path, root), 'utf8')) as T; } catch { return null; } };

interface Unit { testResults: Array<{ name: string; assertionResults: Array<{ fullName: string; status: string }> }> }
interface Browser { when: string; webgpu: Check[]; webgl2: Check[]; touch: Check[]; cost: unknown }
interface Check { name: string; ok: boolean; note: string }

const unit = read<Unit>('e2e/out/unit.json');
const play = read<Browser>('e2e/out/report-play.json');
const cost = read<Browser>('e2e/out/report-measure.json');
if (!unit) throw new Error('No unit results. Run "npm run test:record".');

const files = unit.testResults
  .map((f) => ({ file: `tests/${f.name.split('/tests/')[1]}`, tests: f.assertionResults.map((t) => ({ name: t.fullName, status: t.status })) }))
  .sort((a, b) => a.file.localeCompare(b.file));
const all = files.flatMap((f) => f.tests);
const checks = (list: Check[]) => list.map((c) => ({ name: c.name, status: c.ok ? 'passed' : 'failed', ...(c.note ? { note: c.note } : {}) }));
const runs = play ? [...play.webgpu, ...play.webgl2, ...play.touch] : [];

writeFileSync(new URL('tests.json', root), `${JSON.stringify({
  updated: new Date().toISOString(),
  summary: {
    unit: { passed: all.filter((t) => t.status === 'passed').length, failed: all.filter((t) => t.status !== 'passed').length },
    browser: { passed: runs.filter((c) => c.ok).length, failed: runs.filter((c) => !c.ok).length },
  },
  // Tests the brief asks for that belong to later stages. They do not exist yet.
  notWrittenYet: [
    { stage: 2, area: 'structure damage, refolding and collapse' },
    { stage: 3, area: 'fire spread, ink soaking and wind' },
    { stage: 4, area: 'closing zone timing, loot, win and loss' },
    { stage: 5, area: 'bot perception, reaction time and aim error' },
  ],
  unit: files,
  browser: play ? { when: play.when, webgpu: checks(play.webgpu), webgl2: checks(play.webgl2), touch: checks(play.touch) } : null,
  cost: cost?.cost ?? null,
}, null, 2)}\n`);
console.log(`tests.json: ${all.length} unit tests, ${runs.length} browser checks`);
if (all.some((t) => t.status !== 'passed') || runs.some((c) => !c.ok)) process.exitCode = 1;
