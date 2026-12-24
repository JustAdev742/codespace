// Follows docs/quickstart-browser.md to the letter in an empty folder: runs its commands, writes its files, opens the page, drives into the wall.
// node js/test/quickstart.mjs [folder for a picture]
import { execSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const app = join(dirname(fileURLToPath(import.meta.url)), '../..'), page = readFileSync(join(app, 'docs/quickstart-browser.md'), 'utf8'), dir = mkdtempSync(join(tmpdir(), 'shunt-quickstart-')), files = {};
const fail = why => { console.error('FAILED: ' + why); process.exitCode = 1; };
let browser; const vite = [];
try {
  const commands = /<!-- run -->\n```bash\n([\s\S]*?)```/.exec(page)[1].replaceAll('../codespace/apps/shunt', app);
  execSync(`set -e\n${commands}`, { cwd: dir, shell: '/bin/bash', stdio: ['ignore', 'ignore', 'inherit'] });
  for (const [, name, text] of page.matchAll(/<!-- file: (\S+) -->\n```\w+\n([\s\S]*?)```/g)) files[name] = (files[name] ? files[name] + '\n' : '') + text;
  const game = join(dir, 'my-game'); for (const [name, text] of Object.entries(files)) writeFileSync(join(game, name), text);
  // the variants further down the page: a worker, and your own model with the lines about ruts (here the wall's box as a body and cylinders as wheels)
  const swap = (s, pairs) => { for (const [a, b] of pairs) { if (!s.includes(a)) throw new Error('the page no longer has: ' + a); s = s.replace(a, b); } return s; };
  const block = name => new RegExp(`<!-- check: ${name} -->\\n\`\`\`js\\n([\\s\\S]*?)\`\`\``).exec(page)[1], html = n => files['index.html'].replace('./main.js', `./${n}.js`), wk = block('worker').split('\n');
  writeFileSync(join(game, 'worker.html'), html('worker')); writeFileSync(join(game, 'worker.js'), swap(files['main.js'], [["import { loadShunt } from 'shunt-physics';", wk[0]], ['const shunt = await loadShunt(), world = shunt.createWorld();', wk[1]],
    ['const car = world.addVehicle(carFile, { position: { x: 0, y: 0, z: 0 } });', wk[2]]]));
  writeFileSync(join(game, 'model.html'), html('model')); writeFileSync(join(game, 'model.js'), swap(files['main.js'], [["const view = new CarView(car, { paint: '#1c6fb8' });", `
const look = new THREE.MeshStandardMaterial({ color: '#7a3fb0' }), gltf = { scene: new THREE.Group() }, box = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.7, 1.7, 40, 6, 16), look); box.position.set(-1.25, 0.6, 0); gltf.scene.add(box);
const [frontLeft, frontRight, rearLeft, rearRight] = [0, 1, 2, 3].map(() => new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 24).rotateX(Math.PI / 2), look));\n` + block('model')]]) + block('ruts') + 'globalThis.afterStep = afterStep;\n');
  // the version for a web server, with every page, and threads in the worker's
  const config = files['vite.config.js']; writeFileSync(join(game, 'vite.config.js'), swap(config, [["target: 'es2022'", "target: 'es2022', rollupOptions: { input: ['index.html', 'worker.html', 'model.html'] }"], ['  worker:', block('headers').replace('server:', 'preview:') + '  worker:']]));
  writeFileSync(join(game, 'worker.js'), readFileSync(join(game, 'worker.js'), 'utf8').replace('createWorkerWorld()', "createWorkerWorld({ threads: 2 })") + 'globalThis.threads = world.threads;\n');
  execSync('npx vite build', { cwd: game, stdio: ['ignore', 'ignore', 'inherit'] });
  const port = 5290 + Math.floor(Math.random() * 400), serve = (args, port) => vite.push(spawn(process.execPath, [join(game, 'node_modules/vite/bin/vite.js'), ...args, '--port', String(port), '--strictPort'], { cwd: game, stdio: 'ignore' })); serve([], port); serve(['preview'], port + 1);
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  for (const [name, built] of [['index', 0], ['worker', 0], ['model', 0], ['index', 1], ['worker', 1]]) {
    const tab = await browser.newPage({ viewport: { width: 960, height: 540 } }), errors = []; tab.on('pageerror', e => errors.push(String(e))); tab.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.location().url)) errors.push(m.text()); });
    for (let i = 0; ; ++i) try { await tab.goto(`http://localhost:${port + built}/${name}.html`); break; } catch (e) { if (i > 40) throw e; await new Promise(r => setTimeout(r, 250)); }
    await tab.waitForFunction(() => globalThis.car, null, { timeout: 30000 }).catch(() => fail(`${name}: no car. ${errors.join('; ')}`)); if (process.exitCode) break;
    await tab.keyboard.down('KeyW'); let top = 0; const end = Date.now() + 60000;
    for (;;) { const s = await tab.evaluate(() => ({ v: car.speed, x: car.position.x, shape: car.shape })); top = Math.max(top, s.v); if (s.shape && s.v < 0.2 * top) break; if (Date.now() > end) { fail(`${name}: after a minute the car is at ${JSON.stringify(s)}`); break; } await tab.waitForTimeout(50); }
    await tab.keyboard.up('KeyW'); await tab.waitForTimeout(600); const energy = await tab.evaluate(async () => (await car.damage()).energy); if (process.argv[2]) await tab.screenshot({ path: join(process.argv[2], `quickstart-${name}${built ? '-built' : ''}.png`) });
    if (!(energy > 1e4)) fail(`${name}: the car hit the wall at ${top.toFixed(1)} m/s and took only ${energy} J`); if (errors.length) fail(`${name}: ${errors.join('; ')}`);
    await tab.keyboard.press('KeyR'); await tab.waitForTimeout(500); const back = await tab.evaluate(() => ({ x: car.position.x, shape: car.shape })); if (Math.abs(back.x) > 1) fail(`${name}: R did not take the car back: ${JSON.stringify(back)}`);
    if (name === 'model') await tab.evaluate(() => afterStep());
    if (built && name === 'worker' && (await tab.evaluate(() => threads)) !== 2) fail('no threads although the page is isolated');
    console.log(`quick start, ${name}${built ? ' (built)' : ''}: hit the wall at ${(top * 3.6).toFixed(0)} km/h, ${(energy / 1000).toFixed(0)} kJ of bent metal, reset`); await tab.close();
  }
  if (!process.exitCode) console.log('ok');
} catch (e) { fail(e.stack ?? e); } finally { await browser?.close(); for (const v of vite) v.kill(); rmSync(dir, { recursive: true, force: true }); }
