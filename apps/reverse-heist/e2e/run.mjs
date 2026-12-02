// End-to-end tests in a real browser against the production build, served by
// the real match server (the same single process that runs in production).
//
//   npm run e2e                 build, start the server, run every test
//   npm run e2e -- --no-build   reuse the existing dist/
//   npm run e2e -- multiplayer  run only tests whose file name matches
//
// The server runs matches at HEIST_SIM_SPEED (default 8x) so a whole online
// match fits in a test. Single-player tests fast-forward the in-browser
// simulation through the ?debug handle instead.

import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  console.error("Playwright is not installed. Run: npm install --no-save playwright && npx playwright install chromium");
  process.exit(2);
}

const args = process.argv.slice(2);
const filter = args.filter((a) => !a.startsWith("--"));
const PORT = Number(process.env.E2E_PORT ?? 8795);
const base = `http://localhost:${PORT}`;

if (!args.includes("--no-build") || !existsSync(join(root, "dist/server/main.js"))) {
  console.log("building…");
  const b = spawnSync("npm", ["run", "build"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  if (b.status !== 0) process.exit(b.status ?? 1);
}

const data = mkdtempSync(join(tmpdir(), "heist-e2e-"));
const server = spawn(process.execPath, ["dist/server/main.js"], {
  cwd: root,
  env: { ...process.env, PORT: String(PORT), HEIST_SIM_SPEED: process.env.HEIST_SIM_SPEED ?? "8", HEIST_DATA: data },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start:\n" + serverLog);
}

const files = readdirSync(join(root, "e2e/tests"))
  .filter((f) => f.endsWith(".mjs"))
  .filter((f) => !filter.length || filter.some((x) => f.includes(x)))
  .sort();

let failed = 0;
try {
  await waitForServer();
  const browser = await chromium.launch();
  for (const f of files) {
    const started = Date.now();
    const errors = [];
    const ctx = {
      browser,
      base,
      shots: process.env.E2E_SHOTS || null,
      /** a new page that records console errors and uncaught exceptions */
      async page(opts = {}) {
        const context = await browser.newContext(opts);
        const page = await context.newPage();
        page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
        page.on("pageerror", (e) => errors.push(e.message));
        return page;
      },
      check(cond, msg) {
        if (!cond) throw new Error(`check failed: ${msg}`);
      },
      log: (...a) => console.log("   ", ...a),
    };
    process.stdout.write(`• ${f}\n`);
    try {
      const mod = await import(pathToFileURL(join(root, "e2e/tests", f)).href);
      await mod.default(ctx);
      if (errors.length) throw new Error("console errors:\n  " + errors.join("\n  "));
      console.log(`  ✓ passed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    } catch (e) {
      failed++;
      console.log(`  ✗ FAILED: ${e.message}`);
    }
    for (const c of browser.contexts()) await c.close();
  }
  await browser.close();
} catch (e) {
  failed++;
  console.error(e);
} finally {
  server.kill("SIGTERM");
  rmSync(data, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} of ${files.length} failed` : `\nall ${files.length} passed`);
process.exit(failed ? 1 : 0);
