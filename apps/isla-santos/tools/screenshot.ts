/**
 * Screenshot harness: boots the real game in headless Chromium, runs debug commands, saves PNGs.
 *
 *   npx tsx tools/screenshot.ts --out shots/downtown.png
 *   npx tsx tools/screenshot.ts --query "quality=high" --size 1600x900 \
 *       --step "flyTo:0,30,0" --step "setTime:18.5" --wait 4000 --out shots/dusk.png
 *   npx tsx tools/screenshot.ts --script shots/plan.json      # [{ "eval": "...", "wait": 2000, "shot": "a.png" }, ...]
 *
 * --step "name:a,b,c" calls window.__ISLA__.call(name, a, b, c) (numbers parsed, else strings).
 * --path /lab/character.html opens a lab page instead of the game (same debug API).
 * Starts `vite` on :5173 if nothing is listening there. Software rendering (SwiftShader) is slow:
 * allow several seconds after teleports for streaming before shooting.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium } from 'playwright';

interface Step { eval?: string; call?: [string, ...unknown[]]; wait?: number; shot?: string }

const argv = process.argv.slice(2);
const all = (k: string) => argv.flatMap((a, i) => (a === k && argv[i + 1] ? [argv[i + 1]!] : []));
const one = (k: string, d?: string) => all(k)[0] ?? d;

const port = Number(one('--port', '5173'));
const [w, h] = (one('--size', '1280x720') ?? '1280x720').split('x').map(Number) as [number, number];
const query = one('--query', 'quality=high')!;
const scale = Number(one('--scale', '1'));
/** Page to open (the game by default; lab pages such as /lab/character.html for asset work). */
const pagePath = one('--path', '/')!;

function parseArgs(s: string): unknown[] {
  return s.length === 0 ? [] : s.split(',').map((v) => (v.trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : v === 'true' ? true : v === 'false' ? false : v));
}

let steps: Step[] = [];
const script = one('--script');
if (script) steps = JSON.parse(readFileSync(script, 'utf8')) as Step[];
else {
  for (const s of all('--step')) {
    const [name, rest = ''] = s.split(/:(.*)/s);
    steps.push({ call: [name!, ...parseArgs(rest)] });
  }
  steps.push({ wait: Number(one('--wait', '3000')), shot: one('--out', 'shots/shot.png') });
}

async function serverUp(): Promise<boolean> {
  try {
    const r = await fetch(`http://localhost:${port}/`);
    return r.ok;
  } catch {
    return false;
  }
}

let vite: ChildProcess | null = null;
if (!(await serverUp())) {
  vite = spawn('npx', ['vite', '--port', String(port), '--strictPort'], { stdio: 'ignore', detached: true });
  for (let i = 0; i < 120 && !(await serverUp()); i++) await new Promise((r) => setTimeout(r, 500));
}

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  const logs: string[] = [];
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('GPU stall due to ReadPixels')) logs.push(`[${m.type()}] ${m.text()}`); });
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(`http://localhost:${port}${pagePath}?capture&${query}`);
  await page.waitForFunction(() => window.__ISLA__?.ready === true || !!window.__ISLA__?.error, undefined, { timeout: 240_000 });
  const err = await page.evaluate(() => window.__ISLA__.error);
  if (err) throw new Error(`Game failed to boot: ${err}`);
  for (const step of steps) {
    if (step.call) {
      const [name, ...args] = step.call;
      const result = await page.evaluate(([n, a]) => window.__ISLA__.call(n as string, ...(a as unknown[])), [name, args] as const);
      if (result !== undefined) console.log(`${name} →`, JSON.stringify(result)?.slice(0, 400));
    }
    if (step.eval) console.log('eval →', JSON.stringify(await page.evaluate(step.eval))?.slice(0, 400));
    if (step.wait) await page.waitForTimeout(step.wait);
    if (step.shot) {
      const out = resolve(step.shot);
      mkdirSync(dirname(out), { recursive: true });
      // Software rendering on a busy machine can take far longer than the 30 s default per frame.
      await page.screenshot({ path: out, timeout: 240_000 });
      console.log(`saved ${out}`);
    }
  }
  const stats = await page.evaluate(() => window.__ISLA__.call('stats'));
  console.log('stats →', JSON.stringify(stats));
  if (logs.length) console.log(`console (${logs.length}):\n${logs.slice(0, 30).join('\n')}`);
} finally {
  await browser.close();
  if (vite?.pid) process.kill(-vite.pid);
}
