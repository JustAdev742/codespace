// Fills the tables of docs/VALIDATION.md with what the last full test run measured (results/tests.jsonl).
//   node tools/validation.mjs           rewrites the tables
// A table is written between <!-- table: names of tests, a * at the end stands for the rest --> and <!-- end -->.
import fs from 'node:fs';
import os from 'node:os';
import { execSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname, file = root + 'docs/VALIDATION.md';
const rows = fs.readFileSync(root + 'results/tests.jsonl', 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(r => r.metric);
const num = x => { const a = Math.abs(x); return a === 0 ? '0' : a >= 1e9 ? '∞' : a < 1e-3 || a >= 1e5 ? x.toExponential(1).replace('e+', 'e').replace(/e(-?)(\d+)/, ' × 10^$1$2') : String(+x.toPrecision(3)); };
// As many digits as it takes to see where in its range a value lies.
const fine = (x, r) => { const w = r.hi - r.lo; return w > 0 && w < 0.2 * Math.abs(x) && r.hi < 1e9 ? x.toFixed(Math.min(6, Math.max(0, Math.ceil(-Math.log10(w)) + 1))) : num(x); };
const range = r => (r.lo === undefined || r.lo === null ? 'reported only' : r.lo === r.hi ? num(r.lo) : r.hi >= 1e9 ? (r.lo === 0 ? 'reported only' : `at least ${num(r.lo)}`) : `${fine(r.lo, r)} to ${fine(r.hi, r)}`);
const title = r => r.metric.replace(/^[a-z_]+\//, '').replaceAll('_', ' ');
const missing = [];
let doc = fs.readFileSync(file, 'utf8');
doc = doc.replace(/<!-- table: (.*?) -->[\s\S]*?<!-- end -->/g, (_, names) => {
  const want = names.split(/\s+/), hit = want.flatMap(n => { const f = rows.filter(r => (n.endsWith('*') ? r.test.startsWith(n.slice(0, -1)) : r.test === n)); if (!f.length) missing.push(n); return f; });
  const body = hit.map(r => `| \`${r.test}\` | ${title(r)} | ${fine(r.value, r)}${r.unit ? ' ' + r.unit : ''} | ${range(r)} |${r.pass === false ? ' **FAILS** |' : ''}`);
  return `<!-- table: ${names} -->\n| Test | Quantity | Measured | Allowed |\n|---|---|---|---|\n${body.join('\n')}\n<!-- end -->`;
});
let commit = ''; try { commit = execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim(); } catch { /* a copy without git */ }
doc = doc.replace(/<!-- run -->[\s\S]*?<!-- end -->/, `<!-- run -->\nMeasured ${new Date().toISOString().slice(0, 10)}${commit ? ` on the tree at or just after commit ${commit}` : ''}, ${os.cpus()[0].model.trim()}, ${os.cpus().length} logical CPUs, ${os.type()} ${os.arch()}.\n<!-- end -->`);
fs.writeFileSync(file, doc);
if (missing.length) { console.error('no results for: ' + missing.join(', ') + ' (run ./dev.sh test first)'); process.exit(1); }
console.log(`docs/VALIDATION.md: ${rows.length} measurements in the last run, tables filled`);
