import { mkdirSync, writeFileSync } from 'node:fs';
import type { Game } from '../src/game/game.ts';
import { YARD } from '../src/sim/yard.ts';
import { PORT, launch, serve } from './browser.ts';
import type { Browser, Page } from './browser.ts';

/**
 * Plays the built game in a real browser with real key presses, once on WebGPU and once on WebGL 2.
 * Time is stepped by hand, so results do not depend on how fast this machine can draw.
 */
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

declare const creasefall: Game;
interface Result { name: string; ok: boolean; note: string }

class Session {
  readonly page: Page;
  readonly label: string;
  readonly results: Result[] = [];
  readonly errors: string[] = [];
  driverNotes = 0;
  constructor(page: Page, label: string) {
    this.page = page; this.label = label;
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') {
      // The software graphics driver used for testing comments on its own speed. That is not the game's doing.
      if (/GL Driver Message \(OpenGL, Performance/.test(m.text())) this.driverNotes++;
      else this.errors.push(`${m.type()}: ${m.text().slice(0, 300)}`);
    } });
    page.on('pageerror', (e) => this.errors.push(`pageerror: ${e.message.slice(0, 300)}`));
  }

  async check(name: string, fn: () => Promise<string | void>): Promise<void> {
    let r: Result;
    const t0 = performance.now();
    try { r = { name, ok: true, note: (await fn()) ?? '' }; } catch (e) { r = { name, ok: false, note: (e as Error).message.split('\n')[0]! }; }
    this.results.push(r);
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${this.label.padEnd(8)} ${name}${r.note ? `  (${r.note})` : ''}  ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  }

  advance = (frames: number, show = false): Promise<void> => this.page.evaluate(([n, s]) => creasefall.advance(n, s), [frames, show] as [number, boolean]);
  async shot(name: string): Promise<void> {
    await this.advance(0, true);
    await this.page.waitForTimeout(250);
    await this.page.screenshot({ path: `${OUT}${this.label}-${name}.png` });
  }

  /** Opens the game and takes its clock over, so that it moves only by `advance`. With `hold` off it runs by itself until then. */
  async open(query: string, hold = true): Promise<void> {
    await this.page.goto(`http://localhost:${PORT}/?${query}`);
    await this.page.waitForFunction('globalThis.creasefallReady', undefined, { timeout: 60000 });
    if (hold) await this.advance(1);
  }

  async enter(): Promise<void> {
    await this.page.click('text=Practice yard');
    await this.page.waitForFunction(() => document.pointerLockElement !== null);
    await this.advance(80);
  }

  place = (x: number, y: number, z: number, yaw: number): Promise<void> => this.page.evaluate(([a, b, c, d]) => {
    creasefall.player.place(a, b, c, d); creasefall.player.pitch = 0; creasefall.camera.snap(); creasefall.advance(3);
  }, [x, y, z, yaw] as [number, number, number, number]);

  /** Turns the view until the crosshair covers a point. */
  aim = (x: number, y: number, z: number): Promise<void> => this.page.evaluate(([a, b, c]) => {
    const g = creasefall;
    for (let i = 0; i < 6; i++) {
      const cam = g.camera.rig.cam, dx = a - cam.x, dy = b - cam.y, dz = c - cam.z;
      g.player.yaw = Math.atan2(-dx, -dz); g.player.pitch = Math.atan2(dy, Math.hypot(dx, dz));
      g.advance(1);
    }
  }, [x, y, z] as [number, number, number]);

  state = (): Promise<{ x: number; y: number; z: number; motion: string; alive: boolean; mag: number; weapon: string; health: number; state: string; hash: number }> =>
    this.page.evaluate(() => {
      const f = creasefall.player;
      return { x: f.pos.x, y: f.pos.y, z: f.pos.z, motion: f.motion as string, alive: f.alive, mag: f.weapon?.mag ?? 0, weapon: (f.weapon?.id ?? 'none') as string, health: f.health, state: creasefall.state as string, hash: creasefall.sim.tick };
    });
}

function expect(ok: boolean, what: string): void { if (!ok) throw new Error(what); }

/** Pointer movement invented by the test browser would turn the view. A fake gamepad can be switched on. */
const INIT = (): void => {
  addEventListener('mousemove', (e) => { if (e.isTrusted && document.pointerLockElement) e.stopImmediatePropagation(); }, true);
  const pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  (globalThis as unknown as { fakePad: unknown }).fakePad = { on: false, pad };
  navigator.getGamepads = () => ((globalThis as unknown as { fakePad: { on: boolean } }).fakePad.on ? [pad] : []) as unknown as Array<Gamepad | null>;
};

/** Loading is timed with nothing else running, or it would mostly measure the other browser. */
async function load(s: Session, backend: string, query: string): Promise<void> {
  const { page } = s;
  await s.check('loads and is ready within 5 seconds', async () => {
    await s.page.goto(`http://localhost:${PORT}/?${query}`);
    await s.page.waitForFunction('globalThis.creasefallReady', undefined, { timeout: 60000 });
    const r = await page.evaluate(() => ({ at: creasefall.readyAt, backend: creasefall.view.backend }));
    expect(r.backend === backend, `expected ${backend}, got ${r.backend}`);
    expect(r.at < 5000, `took ${r.at.toFixed(0)} ms`);
    return `${r.at.toFixed(0)} ms on ${r.backend}`;
  });
}

async function journey(s: Session, query: string): Promise<void> {
  const { page } = s;
  await s.check('the clock runs at 60 ticks a second and drops only stalls beyond 100 ms', async () => {
    // Three seconds, or longer where shaders are still being built: without frames it would say nothing.
    const r = await page.evaluate(async () => {
      const g = creasefall, view = g.view as { render(): void }, draw = view.render.bind(view), k0 = g.sim.tick;
      let last = performance.now(), due = 0, frames = 0;
      // Counts the time the loop is meant to play back: every frame, but never more than 100 ms of it.
      view.render = () => { const t = performance.now(); due += Math.min(t - last, 100); last = t; frames++; draw(); };
      const t0 = performance.now();
      while (performance.now() - t0 < 3000 || (frames < 3 && performance.now() - t0 < 25000)) await new Promise((done) => setTimeout(done, 50));
      view.render = draw;
      return { ticks: g.sim.tick - k0, due: (due / 1000) * 60, frames };
    });
    expect(r.frames >= 3, `only ${r.frames} frames in 25 s`);
    expect(Math.abs(r.ticks - r.due) <= Math.max(8, r.due * 0.1), `${r.ticks} ticks, ${r.due.toFixed(0)} due`);
    return `${r.ticks} ticks, ${r.due.toFixed(0)} due over ${r.frames} software-drawn frames`;
  });
  await s.advance(1);
  await s.shot('title');

  await s.check('one click from the title to playing', async () => {
    await s.enter();
    expect((await s.state()).state === 'playing', 'not playing');
    expect(await page.isVisible('.lesson'), 'no lesson card');
  });

  await s.check('walks, sprints, slides, jumps', async () => {
    await s.place(0, 2, 20, 0);
    const a = await s.state();
    await page.keyboard.down('w'); await s.advance(30);
    const b = await s.state();
    expect(a.z - b.z > 1.2, `walked ${(a.z - b.z).toFixed(2)} m`);
    await page.keyboard.down('Shift'); await s.advance(40);
    await page.keyboard.down('c'); await s.advance(4);
    expect((await s.state()).motion === 'slide', 'no slide');
    await page.keyboard.up('c'); await page.keyboard.up('Shift'); await s.advance(70);
    await page.keyboard.press('Space'); await s.advance(12);
    const c = await s.state();
    expect(c.y > 2.3, `jump height ${c.y.toFixed(2)}`);
    await page.keyboard.up('w'); await s.advance(60);
  });

  await s.check('climbs onto a crate it can reach', async () => {
    await s.place(11.4, 2, 16.2, 0);
    await page.keyboard.down('w'); await s.advance(12);
    await page.keyboard.press('Space'); await s.advance(60);
    await page.keyboard.up('w');
    const { y } = await s.state();
    expect(y > 3.3, `at ${y.toFixed(2)} m`);
  });

  await s.check('jumps off a height and folds into a plane', async () => {
    await s.place(0, 18, 40, 0.2);
    await page.keyboard.down('w'); await s.advance(8);
    await page.keyboard.press('Space'); await s.advance(40);
    expect((await s.state()).motion === 'glide', `motion is ${(await s.state()).motion}`);
    await s.shot('glide');
    await page.keyboard.up('w');
  });

  await s.check('a press reaches the simulation on the next frame', async () => {
    await s.place(0, 2, -8, 0); await s.advance(50);
    const before = await s.state();
    await page.mouse.down();
    await s.advance(1);
    const after = await s.state();
    await page.mouse.up();
    expect(after.mag === before.mag - 1, 'the shot did not leave on the first frame');
    return 'fired on frame 1';
  });

  await s.check('a weapon at rest lies across the chest, and comes level on the frame it fires', async () => {
    await page.keyboard.press('1'); await s.place(0, 2, -8, 0); await s.advance(200);
    const end = () => page.evaluate(() => { const g = creasefall, f = g.player, m = (g as unknown as { fighters: { muzzle(id: number): { x: number; y: number; z: number } } }).fighters.muzzle(f.id); return { side: m.x - f.pos.x, up: m.y - f.pos.y, ahead: f.pos.z - m.z }; });
    const rest = await end();
    await page.mouse.down(); await s.advance(1);
    const fired = await end();
    await page.mouse.up(); await s.advance(1);
    const next = await end();
    expect(rest.side < -0.15, `at rest the muzzle is ${rest.side.toFixed(2)} m to the side`);
    for (const m of [fired, next]) expect(m.side > 0 && m.ahead > 0.9, `fired from ${m.side.toFixed(2)} m to the side, ${m.ahead.toFixed(2)} m ahead`);
    return `muzzle ${rest.ahead.toFixed(2)} m ahead at rest, ${fired.ahead.toFixed(2)} m on the first frame`;
  });

  for (const [slot, name] of [[1, 'band'], [2, 'stapler'], [3, 'punch'], [4, 'compass'], [5, 'wax']] as const) {
    await s.check(`${name} hits a practice figure and says so`, async () => {
      await s.place(0.4, 2, -10, 0);
      await page.evaluate(() => { const t = creasefall.sim.fighters[2]!; t.restore(); t.place(t.home.x, t.home.y, t.home.z, t.home.yaw); });
      await page.keyboard.press(String(slot)); await s.advance(70);
      const t = await page.evaluate(() => { const f = creasefall.sim.fighters[2]!; return { x: f.pos.x, y: f.pos.y, z: f.pos.z }; });
      await page.mouse.down({ button: 'right' }); await s.advance(40);
      // Wax is lobbed: it falls 1.8 m on the way there, so a player aims that much higher.
      await s.aim(t.x, t.y + (name === 'wax' ? 2.3 : 1.2), t.z);
      expect((await s.state()).weapon === name, `holding ${(await s.state()).weapon}`);
      await page.evaluate(() => { document.querySelector('.hit')!.className = 'hit'; });
      await page.mouse.down(); await s.advance(6); await page.mouse.up(); await s.advance(name === 'wax' ? 50 : 20);
      const r = await page.evaluate(() => { const f = creasefall.sim.fighters[2]!; return { lost: 200 - f.health - f.laminate, cls: document.querySelector('.hit')!.className, num: [...document.querySelectorAll('.num')].some((n) => n.textContent !== '' && (n as HTMLElement).style.opacity !== '0') }; });
      if (slot === 3 || slot === 5) await s.shot(name);
      await page.mouse.up({ button: 'right' }); await s.advance(20);
      expect(r.lost > 0, 'no damage');
      expect(/body|head|film|down/.test(r.cls), 'no hit marker');
      expect(r.num, 'no damage number');
      return `${Math.round(r.lost)} damage`;
    });
  }

  await s.check('the bell starts a drill that scores and keeps a best', async () => {
    await s.place(3.4, 2, -1.6, 0); await page.keyboard.press('1'); await s.advance(30);
    expect((await page.textContent('.prompt-text')) === 'Start the ring drill', 'no prompt');
    await page.keyboard.press('e'); await s.advance(130);
    await s.place(0, 2, -5.2, 0);
    await page.mouse.down({ button: 'right' });
    for (let i = 0; i < 14; i++) {
      const d = await page.evaluate(() => creasefall.sim.discs.filter((q) => q.up && q.t > 0.25).map((q) => ({ x: q.x, y: q.y, z: q.z }))[0] ?? null);
      if (!d) { await s.advance(12); continue; }
      await s.aim(d.x, d.y, d.z); await page.mouse.down(); await s.advance(3); await page.mouse.up(); await s.advance(10);
    }
    await s.shot('drill');
    await page.mouse.up({ button: 'right' });
    for (let i = 0; i < 12; i++) await s.advance(240);
    const r = await page.evaluate(() => ({ running: creasefall.yard!.drill.running, best: creasefall.records.drill, saved: localStorage.getItem('creasefall.records.1') ?? '' }));
    expect(!r.running, 'still running');
    expect(r.best > 0 && r.saved.includes(`"drill":${r.best}`), `best ${r.best} not saved`);
    return `best ${r.best}`;
  });

  const folded = (): Promise<{ mine: number; cut: number; folding: number; stock: number; kinds: number[] }> => page.evaluate(() => {
    const f = creasefall.player, own = [...creasefall.sim.folds.pieces.values()].filter((q) => q.owner === f.id);
    return { mine: own.length, cut: own.filter((q) => q.cut > 0).length, folding: f.folding, stock: f.stock, kinds: own.map((q) => q.kind) };
  });

  await s.check('a wall stands on the frame its key goes down', async () => {
    await s.place(-26, 2, -10, 0); await s.advance(40);
    await page.keyboard.down('q'); await s.advance(1);
    const r = await folded();
    await s.advance(12); await s.shot('fold');
    await page.keyboard.up('q'); await s.advance(2);
    expect(r.mine === 1 && r.kinds[0] === 0, `${r.mine} pieces after one frame`);
    expect((await page.textContent('.gun-name')) === 'Panel', `the card says ${await page.textContent('.gun-name')}`);
    return 'folded on frame 1';
  });

  await s.check('the wall is refolded into a window and shut again', async () => {
    await s.advance(40);
    const w = await page.evaluate(() => { const q = [...creasefall.sim.folds.pieces.values()].find((p) => p.owner === creasefall.player.id)!; return { x: q.x, y: q.y, z: q.z }; });
    await s.aim(w.x, w.y + 1.9, w.z); await s.advance(2);
    expect((await page.textContent('.prompt-text')) === 'Fold a window', `the prompt says ${await page.textContent('.prompt-text')}`);
    await page.keyboard.press('f'); await s.advance(16);
    expect((await folded()).cut === 1, 'nothing was cut');
    await s.shot('window');
    expect((await page.textContent('.prompt-text')) === 'Fold it shut', 'no way to shut it');
    await page.keyboard.press('f'); await s.advance(16);
    expect((await folded()).cut === 0, 'still open');
  });

  await s.check('paper can be swapped, and a weapon key puts the sheet away', async () => {
    await page.keyboard.press('b'); await s.advance(2);
    expect((await folded()).stock === 1 && (await page.textContent('.gun-stock')) === 'Foil', 'not foil');
    await page.keyboard.press('1'); await s.advance(20);
    const m = (await s.state()).mag;
    expect((await folded()).folding === -1, 'still folding');
    await page.mouse.down(); await s.advance(2); await page.mouse.up(); await s.advance(10);
    expect((await s.state()).mag < m, 'the weapon does not fire');
    await page.keyboard.press('b'); await s.advance(2); await page.keyboard.press('b'); await s.advance(2);
  });

  await s.check('running up its own slopes reaches the high ring and saves the time', async () => {
    await s.place(-17.6, 2, -14.4, Math.PI / 2); await s.advance(10);
    expect((await page.textContent('.prompt-text')) === 'Start the climb', `the prompt says ${await page.textContent('.prompt-text')}`);
    await page.keyboard.press('e'); await s.advance(3);
    await s.place(-30, 2, 1, 0);
    await page.keyboard.down('w'); await page.keyboard.down('Shift'); await s.advance(10); await page.keyboard.down('v');
    await s.advance(70); await s.shot('climb');
    for (let i = 0; i < 30 && await page.evaluate(() => creasefall.yard!.climb.running); i++) await s.advance(10);
    await page.keyboard.up('v'); await page.keyboard.up('w'); await page.keyboard.up('Shift');
    const best = await page.evaluate(() => creasefall.records.climb);
    expect(best > 0, 'never got there');
    return `${best.toFixed(2)} s`;
  });

  await s.check('shooting the leg brings the whole tower down, and it folds back up', async () => {
    await page.keyboard.press('1'); await s.place(-34, 2, -14, 0.3); await s.advance(40);
    // The shed and the jetty belong to the yard as well. Only the tower stands in this row of squares.
    const tower = (): Promise<number> => page.evaluate(() => [...creasefall.sim.folds.pieces.values()].filter((q) => q.owner < 0 && q.k === -8).length);
    const leg = await page.evaluate(() => { const q = [...creasefall.sim.folds.pieces.values()].find((p) => p.owner < 0 && p.k === -8 && p.grounded)!; return { x: q.x, y: q.y, z: q.z }; });
    const whole = await tower();
    await page.mouse.down({ button: 'right' }); await s.advance(20);
    await page.mouse.down();
    for (let i = 0; i < 12 && await tower() === whole; i++) { await s.aim(leg.x, leg.y + 1.5, leg.z); await s.advance(4); }
    await page.mouse.up(); await page.mouse.up({ button: 'right' });
    await s.advance(20); await s.shot('collapse'); await s.advance(150);
    expect((await tower()) === 0, `${await tower()} of ${whole} pieces still up`);
    await s.advance(200);
    expect((await tower()) === whole, `${await tower()} of ${whole} pieces came back`);
    return `${whole} pieces`;
  });

  const { matchStand: { x: mx, z: mz }, tideStand: { x: tx, z: tz } } = YARD;
  await s.check('a struck match sets the field alight', async () => {
    await page.evaluate(() => { creasefall.sim.weather.pin(0, 5); });
    await s.place(mx, 2, mz + 1.2, 0); await s.advance(10);
    expect((await page.textContent('.prompt-text')) === 'Light the field', `the prompt says ${await page.textContent('.prompt-text')}`);
    await page.keyboard.press('e'); await s.advance(150);
    const r = await page.evaluate(() => ({ burning: creasefall.sim.fire.burning.length, prompt: document.querySelector('.prompt-text')!.textContent }));
    expect(r.burning > 8, `${r.burning} squares alight`);
    await s.place(mx + 3, 2, mz + 5, 0.15); await s.advance(100); await s.shot('blaze');
    return `${r.burning} squares alight after 2.5 s`;
  });

  await s.check('the fan answers on the next frame, blows flames out, and shows what it has left', async () => {
    const at = await page.evaluate(() => { const g = creasefall, i = g.sim.fire.burning[0]!; return { x: g.sim.fire.xOf(i), z: g.sim.fire.zOf(i), n: g.sim.fire.burning.length }; });
    await s.place(at.x, 2, at.z + 3.4, 0); await s.aim(at.x, 2.4, at.z);
    const left = (): Promise<number> => page.evaluate(() => creasefall.player.gadgets[0]!.charge);
    const had = await left();
    const near = (): Promise<number> => page.evaluate(() => { const g = creasefall, f = g.player; return g.sim.fire.burning.filter((i) => Math.hypot(g.sim.fire.xOf(i) - f.pos.x, g.sim.fire.zOf(i) - f.pos.z) < 4.6).length; });
    const lit = await near();
    await page.keyboard.press('z'); await s.advance(1);
    expect(await left() < had - 0.9, 'no gust on the first frame');
    await s.advance(3); const still = await near(); await s.advance(3); await s.shot('gust');
    expect(lit > 0 && still < lit, `${still} of ${lit} near squares still burn`);
    expect(await page.evaluate(() => Number((document.querySelector('.tool .charge') as HTMLElement).style.getPropertyValue('--v')) < 0.75), 'the strip is still full');
    return `${lit - still} of ${lit} squares blown out`;
  });

  await s.check('fire on yourself is announced, and a slide puts it out', async () => {
    await s.place(0, 2, 22, 0); await page.keyboard.down('w'); await page.keyboard.down('Shift'); await s.advance(40);
    await page.evaluate(() => { creasefall.sim.light(creasefall.player, creasefall.player.id); }); await s.advance(4);
    expect(await page.isVisible('.state.fire'), 'no warning');
    await page.keyboard.down('c'); await s.advance(20);
    await page.keyboard.up('c'); await page.keyboard.up('Shift'); await page.keyboard.up('w'); await s.advance(10);
    expect(await page.evaluate(() => creasefall.player.alight === 0) && !(await page.isVisible('.state.fire')), 'still burning');
  });

  await s.check('the wind rose announces a turn before it happens', async () => {
    const a = await page.evaluate(() => { const g = creasefall, w = g.sim.weather; w.shift((e) => g.sim.emit(e)); g.advance(1); return { yaw: w.yaw, next: w.next!, text: document.querySelector('.rose-text')!.textContent! }; });
    expect(/^Wind turns in \d+ s$/.test(a.text), `it says "${a.text}"`);
    for (let i = 0; i < 20 && await page.evaluate(() => creasefall.sim.weather.next !== null); i++) await s.advance(60);
    const b = await page.evaluate(() => ({ yaw: creasefall.sim.weather.yaw, text: document.querySelector('.rose-text')!.textContent }));
    expect(Math.abs(Math.sin((b.yaw - a.next) / 2)) < 0.01 && b.text === '', `heading ${b.yaw.toFixed(2)}, announced ${a.next.toFixed(2)}`);
    return a.text;
  });

  await s.check('the tide floods the flat, and a blotter keeps you dry in it', async () => {
    await s.place(tx + 1, 2, tz, 0); await s.advance(10);
    expect((await page.textContent('.prompt-text')) === 'Call the tide in', `the prompt says ${await page.textContent('.prompt-text')}`);
    await page.keyboard.press('e'); await s.advance(4);
    expect((await page.textContent('.slip-title')) === 'Tide', 'no notice');
    for (let i = 0; i < 12 && await page.evaluate(() => creasefall.yard!.tide.phase !== 'high'); i++) await s.advance(60);
    await s.place(-60.5, 1.6, -15, 0.7); await s.advance(8);
    expect(await page.isVisible('.state.ink'), 'not standing in ink');
    await page.keyboard.press('h'); await s.advance(2); await page.keyboard.press('z'); await s.advance(40);
    const hp = await page.evaluate(() => creasefall.player.health + creasefall.player.laminate);
    await s.advance(90); await s.shot('blotter');
    const r = await page.evaluate(() => ({ hp: creasefall.player.health + creasefall.player.laminate, blots: creasefall.sim.ink.blots.length }));
    expect(r.blots === 1 && r.hp === hp && !(await page.isVisible('.state.ink')), `${r.blots} blotters, ${hp - r.hp} health lost on it`);
    await s.place(0, 2, 20, 0); await page.keyboard.press('h');
    for (let i = 0; i < 12 && await page.evaluate(() => creasefall.yard!.tide.phase !== 'low'); i++) await s.advance(150);
  });

  await s.check('the course starts at its first gate and points to the next', async () => {
    await s.place(24, 2, 21, 0);
    await page.keyboard.down('w'); await s.advance(60); await page.keyboard.up('w');
    expect(await page.evaluate(() => creasefall.yard!.course.running), 'not running');
    expect((await page.textContent('.way-text'))!.endsWith(' m'), 'no distance shown');
  });

  await s.check('a defeat is shown again from the start of the fight, and play goes on after it', async () => {
    await s.place(-22, 2, 7, 1.5);
    await page.evaluate(() => { const b = creasefall.yard!.sparrer!.brain; if (b.kind === 'sparrer') b.active = true; creasefall.player.laminate = 0; creasefall.player.health = 30; });
    for (let i = 0; i < 40 && (await s.state()).alive; i++) await s.advance(20);
    expect(!(await s.state()).alive, 'the sparring partner never won');
    for (let i = 0; i < 10 && (await s.state()).state !== 'replay'; i++) await s.advance(10);
    expect((await s.state()).state === 'replay', 'no replay');
    const told = (await page.textContent('.replay')) ?? '', tape = await page.evaluate(() => { const w = creasefall.show!; return { seconds: (w.cue - w.from) / 60, by: w.by?.name ?? '', blows: w.hits.length, left: w.left }; });
    expect(/Sparring partner/.test(told) && /m away/.test(told), told);
    expect(tape.seconds > 4.5 && tape.seconds < 5.5, `it shows ${tape.seconds.toFixed(1)} s`);
    expect(tape.blows > 0 && tape.by !== '', JSON.stringify(tape));
    await s.advance(90); await s.shot('replay');
    expect(await page.evaluate(() => creasefall.show!.left) < tape.left - 1, 'the tape does not run');
    await page.click('.replay >> text=See your side'); await s.advance(5);
    expect(await page.evaluate(() => creasefall.show!.side) === 'mine', 'still the other side');
    await page.keyboard.press('Escape'); await s.advance(3);
    for (let i = 0; i < 10 && !(await s.state()).alive; i++) await s.advance(20);
    const st = await s.state();
    expect(st.state === 'playing' && st.alive && st.health === 100, 'not folded back up');
    return `${tape.seconds.toFixed(1)} s and ${tape.blows} blows`;
  });

  await s.check('being defeated shows who, what and from where, then play goes on', async () => {
    // Without a replay, which can be switched off, the card has to say it all.
    await page.evaluate(() => { creasefall.settings.replay = false; });
    await s.place(-22, 2, 7, 1.5);
    await page.evaluate(() => { const b = creasefall.yard!.sparrer!.brain; if (b.kind === 'sparrer') b.active = true; creasefall.player.laminate = 0; creasefall.player.health = 30; });
    for (let i = 0; i < 40 && (await s.state()).alive; i++) await s.advance(20);
    expect(!(await s.state()).alive, 'the sparring partner never won');
    await s.advance(40);
    await s.shot('defeat');
    const card = (await page.textContent('.defeat')) ?? '';
    expect(/Sparring partner/.test(card) && /With/.test(card) && /m away/.test(card), card);
    for (let i = 0; i < 20 && !(await s.state()).alive; i++) await s.advance(20);
    const st = await s.state();
    expect(st.alive && st.health === 100, 'not folded back up');
    await page.evaluate(() => { creasefall.settings.replay = true; });
    return 'back in play';
  });

  await s.check('pause holds the world and resume continues it', async () => {
    await page.keyboard.press('Escape'); await page.waitForTimeout(100); await s.advance(1);
    const a = await s.state();
    await s.advance(60);
    const b = await s.state();
    expect(a.state === 'paused' && a.hash === b.hash, `state ${a.state}, ${b.hash - a.hash} ticks passed`);
    await s.shot('pause');
  });

  await s.check('every settings page opens and a key can be changed', async () => {
    await page.click('.menus >> text=Settings');
    for (const t of ['Aiming', 'Sound', 'Picture', 'Comfort', 'Controls']) {
      await page.click(`role=tab[name="${t}"]`);
      expect(await page.evaluate(() => document.querySelectorAll('#settings-panel > *').length >= 3), `${t} is empty`);
    }
    await page.click('[data-bind="jump-0"]'); await page.waitForTimeout(120);
    await page.keyboard.press('j'); await page.waitForTimeout(50);
    expect((await page.textContent('[data-bind="jump-0"]')) === 'J', 'not bound');
    await s.shot('settings');
    await page.keyboard.press('Escape');
    await page.click('text=Resume'); await page.waitForFunction(() => document.pointerLockElement !== null);
    await s.place(0, 2, 20, 0); await s.advance(20);
    await page.keyboard.press('Space'); await s.advance(12);
    expect((await s.state()).y < 2.2, 'the old key still jumps');
    await page.keyboard.press('j'); await s.advance(12);
    expect((await s.state()).y > 2.3, 'the new key does not jump');
  });

  await s.check('colours, motion and volume apply at once', async () => {
    await page.keyboard.press('Escape'); await page.waitForTimeout(100);
    await page.click('.menus >> text=Settings'); await page.click('role=tab[name="Comfort"]');
    const css = (): Promise<string> => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--danger').trim());
    const before = await css();
    await page.selectOption('#set-colours', 'deutan'); await page.selectOption('#set-motion', 'reduced');
    expect((await css()) !== before, 'the danger colour did not change');
    expect(await page.evaluate(() => document.querySelector('#ui')!.classList.contains('calm')), 'motion not reduced');
    await page.click('text=Restore comfort defaults');
    expect((await css()) === before, 'defaults not restored');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.waitForTimeout(100);
  });

  await s.check('leaves to the title and starts again', async () => {
    if ((await s.state()).state === 'playing') { await page.keyboard.press('Escape'); await page.waitForTimeout(100); }
    await page.click('text=Leave the yard'); await s.advance(5);
    expect((await s.state()).state === 'title', 'not at the title');
    const frames = 80;
    await s.enter();
    expect((await s.state()).state === 'playing', 'did not start');
    return `${(frames / 60).toFixed(1)} s to full control`;
  });

  await s.check('plays with a gamepad and names its buttons', async () => {
    await page.evaluate(() => { (globalThis as unknown as { fakePad: { on: boolean } }).fakePad.on = true; });
    const pad = (axes: number[], pressed: number[]): Promise<void> => page.evaluate(([a, b]) => {
      const p = (globalThis as unknown as { fakePad: { pad: { axes: number[]; buttons: Array<{ pressed: boolean; value: number }> } } }).fakePad.pad;
      p.axes = a; p.buttons.forEach((q, i) => { q.pressed = b.includes(i); q.value = q.pressed ? 1 : 0; });
    }, [axes, pressed] as [number[], number[]]);
    await s.place(0, 2, 20, 0);
    const a = await s.state();
    await pad([0, -1, 0, 0], []); await s.advance(40);
    const b = await s.state();
    expect(a.z - b.z > 1.5, 'the stick does not walk');
    await pad([0, 0, 1, 0], []); const y0 = await page.evaluate(() => creasefall.player.yaw); await s.advance(15);
    expect(Math.abs((await page.evaluate(() => creasefall.player.yaw)) - y0) > 0.3, 'the stick does not turn');
    await pad([0, 0, 0, 0], [7]); const m = (await s.state()).mag; await s.advance(2);
    expect((await s.state()).mag < m, 'the trigger does not fire');
    await pad([0, 0, 0, 0], []); await s.advance(2);
    const mine = (): Promise<number> => page.evaluate(() => [...creasefall.sim.folds.pieces.values()].filter((q) => q.owner === creasefall.player.id).length);
    const had = await mine();
    await pad([0, 0, 0, 0], [14]); await s.advance(1);
    expect((await mine()) === had + 1, 'the d-pad does not fold');
    await pad([0, 0, 0, 0], []); await s.advance(20);
    const fan = await page.evaluate(() => creasefall.player.tool!.id);
    await pad([0, 0, 0, 0], [11]); await s.advance(1);
    expect(await page.evaluate(() => creasefall.player.sinceGadget < 0.05), 'the right stick does not swing the fan');
    await s.place(0, 2, 24, 0); await pad([0, 0, 0, 0], []); await s.advance(40); await pad([0, 0, 0, 0], [4]); await s.advance(2);
    await pad([0, 0, 0, 0], [3]); await s.advance(2);
    expect(await page.evaluate(() => creasefall.player.tool!.id) !== fan, 'Y does not swap the gadget');
    await pad([0, 0, 0, 0], []); await s.advance(20);
    expect(/stick|\/|[A-Z]/.test((await page.textContent('.lesson')) ?? ''), 'no prompt');
    await pad([0, 0, 0, 0], [9]); await s.advance(2);
    expect((await s.state()).state === 'paused', 'Menu does not pause');
    await pad([0, 0, 0, 0], []); await s.advance(1); await pad([0, 0, 0, 0], [0]); await s.advance(2);
    expect((await s.state()).state === 'playing', 'A does not resume');
    await pad([0, 0, 0, 0], []); await s.advance(1);
    await page.evaluate(() => { (globalThis as unknown as { fakePad: { on: boolean } }).fakePad.on = false; });
  });

  await s.check('settings survive a reload', async () => {
    await page.reload();
    await page.waitForFunction('globalThis.creasefallReady', undefined, { timeout: 60000 });
    expect(await page.evaluate(() => creasefall.settings.bindings.jump[0] === 'KeyJ'), 'the changed key was forgotten');
  });

  await page.evaluate(() => localStorage.clear());
  await s.open(query);
  await island(s);

  await s.check('no errors or warnings in the console', async () => {
    expect(s.errors.length === 0, `${s.errors.length}: ${s.errors[0]}`);
    return s.driverNotes ? `${s.driverNotes} performance notes from the software driver ignored` : '';
  });
}

/** One match, from the lamp to the result sheet and into the next. */
async function island(s: Session): Promise<void> {
  const { page } = s;
  /** Stands the player somewhere on the island, on its feet, as if it had just walked there. */
  const stand = (x: number, z: number, yaw: number): Promise<void> => page.evaluate(([a, b, c]) => {
    const g = creasefall, f = g.player;
    f.away = f.flight = false; f.motion = 'air';
    f.place(a, g.sim.level.heightAt(a, b) + 0.1, b, c); f.pitch = f.prevPitch = 0; g.camera.snap(); g.advance(20);
  }, [x, z, yaw] as [number, number, number]);
  const text = async (sel: string): Promise<string> => (await page.textContent(sel)) ?? '';

  await s.check('one click from the title to the top of the lighthouse', async () => {
    await page.click('text=Launch a match'); await s.advance(100);
    const r = await page.evaluate(() => ({ state: creasefall.state as string, away: creasefall.player.away, left: creasefall.match!.left, bots: creasefall.match!.options.bots}));
    expect(r.state === 'playing' && r.away, 'not waiting in the lamp');
    expect(r.bots === 99 && r.left === 100, `${r.left} in the match`);
    expect(/You leave in/.test(await text('.slip')), 'no countdown');
    await s.shot('lamp');
    return `${r.left} in the match`;
  });
  // The match is a real one and never the same twice. Until its defeat is what is looked at, nobody may shoot the player,
  // who stands about in the open while the checks below look at other things.
  await page.evaluate(() => {
    const { sim, player } = creasefall, hurt = sim.damage;
    sim.damage = function (target, amount, source, ...rest) { return target === player && source !== player.id ? 0 : hurt.call(this, target, amount, source, ...rest); };
  });
  await s.check('leaps on the first frame, glides, and lands on its feet', async () => {
    const at = await page.evaluate(() => creasefall.sim.tick);
    await page.keyboard.press('Space'); await s.advance(1);
    expect((await s.state()).motion === 'glide', `motion is ${(await s.state()).motion}`);
    await s.advance(90); await s.shot('flight');
    const flown = await page.evaluate(() => { const g = creasefall, f = g.player, x = f.pos.x, z = f.pos.z; let n = 0; while (f.flight && n < 3600) { f.pitch = -0.3; g.advance(5); n += 5; } return { s: n / 60, m: Math.hypot(f.pos.x - x, f.pos.z - z), health: f.health, alive: f.alive }; });
    expect(flown.alive && flown.health === 100, `landed with ${flown.health} health`);
    expect(flown.m > 60, `flew ${flown.m.toFixed(0)} m`);
    return `gliding ${(at / 60).toFixed(1)} s after the click, ${flown.m.toFixed(0)} m flown in ${(flown.s + 1.5).toFixed(0)} s`;
  });
  await s.check('a lesson nobody follows makes room for something else', async () => {
    // The card about flying takes a moment to leave after the landing.
    await s.advance(130);
    const r = await page.evaluate(() => {
      const g = creasefall, { lessons } = g as unknown as { lessons: { active: string | null; update(sim: typeof g.sim, f: typeof g.player, dt: number): void } }, first = lessons.active, early: (string | null)[] = [];
      for (let t = 0; t < 41; t++) { if (t === 30) early.push(lessons.active); lessons.update(g.sim, g.player, 1); }
      return { first, early: early[0], after: lessons.active };
    });
    expect(r.first === 'find' && r.early === 'find', `the card went too soon: ${JSON.stringify(r)}`);
    expect(r.after !== r.first, `${r.first} is still up`);
  });
  await s.check('tears an envelope open and picks up what falls out', async () => {
    const e = await page.evaluate(() => {
      const g = creasefall, H = g.sim.level.heightAt, e = g.sim.loot.envelopes.find((q) => q.openAt < 0 && Math.abs(q.y - H(q.x, q.z)) < 0.5 && H(q.x, q.z) > 6 && g.sim.fighters.every((f) => Math.hypot(f.pos.x - q.x, f.pos.z - q.z) > 40))!;
      return { id: e.id, x: e.x + Math.sin(e.yaw) * 1.6, z: e.z + Math.cos(e.yaw) * 1.6, yaw: e.yaw };
    });
    await stand(e.x, e.z, e.yaw);
    expect(await text('.prompt-text') === 'Tear it open', `the prompt says ${await text('.prompt-text')}`);
    await page.keyboard.press('e'); await s.advance(50);
    await page.keyboard.down('w'); await s.advance(24); await page.keyboard.up('w'); await page.keyboard.down('s'); await s.advance(60); await page.keyboard.up('s');
    const r = await page.evaluate((id) => { const g = creasefall, f = g.player; return { open: g.sim.loot.envelopes[id]!.openAt >= 0, has: f.slots.filter(Boolean).length + f.sleeves + f.pastes + f.gadgets.length + f.refills.band + f.refills.wax, tally: f.tally.opened }; }, e.id);
    await s.shot('envelope');
    expect(r.open && r.tally === 1, 'still sealed');
    expect(r.has > 0, 'nothing picked up');
  });
  await s.check('slips on laminate, throws the ribbon and sends a decoy', async () => {
    await page.evaluate(() => { const g = creasefall, f = g.player, l = g.sim.loot; f.sleeves = 1; f.laminate = 0; f.gadgets = []; for (const d of [{ kind: 'gadget', gadget: 'ribbon', amount: 3 }, { kind: 'gadget', gadget: 'decoy', amount: 2 }] as const) l.put(d, f.pos.x, f.pos.y + 0.2, f.pos.z); });
    await s.advance(50);
    await page.keyboard.press('4'); await s.advance(200);
    expect(await page.evaluate(() => creasefall.player.laminate) > 0, 'no laminate');
    // The harbour offices are four floors high.
    await stand(-228, 262, 2.5);
    const top = await page.evaluate(() => { const g = creasefall; g.player.pitch = 0.2; for (let i = 0; i < 60; i++) { g.player.yaw = (i / 60) * Math.PI * 2; g.advance(1); const c = g.camera.rig.cam, d = { x: -Math.sin(g.player.yaw) * Math.cos(0.2), y: Math.sin(0.2), z: -Math.cos(g.player.yaw) * Math.cos(0.2) }, hit = g.sim.physics.castRay(c, d, 24); if (hit && hit.t > 9 && hit.point.y > g.player.pos.y + 3) return hit.point.y; } return 0; });
    expect(top > 0, 'nothing to hold on to near the harbour');
    if (await page.evaluate(() => creasefall.player.tool!.id !== 'ribbon')) await page.keyboard.press('h');
    await s.advance(2); const y0 = (await s.state()).y;
    await page.keyboard.press('z'); await s.advance(30); await s.shot('ribbon');
    expect((await s.state()).y > y0 + 1, 'the ribbon did not pull');
    await s.advance(90);
    await page.keyboard.press('h'); await s.advance(20); await page.keyboard.press('z'); await s.advance(3);
    expect(await page.evaluate(() => creasefall.sim.fighters.some((f) => f.brain.kind === 'decoy' && f.here)), 'no decoy');
  });
  await s.check('the map shows the next rise, on its sheet and on the pause page', async () => {
    await page.keyboard.press('m'); await s.advance(4);
    expect(await page.isVisible('.map-sheet'), 'no map');
    expect(/rises in \d:\d\d/.test(await text('.map-note')), `the note says ${await text('.map-note')}`);
    await s.shot('map');
    await page.keyboard.press('m'); await s.advance(1);
    expect(!(await page.isVisible('.map-sheet')), 'the map stays up');
    await page.evaluate(() => creasefall.pause()); expect(await page.isVisible('.map-page canvas'), 'no map on the pause page');
    await page.evaluate(() => creasefall.resume());
  });
  await s.check('the ink rises, warns and says where to go', async () => {
    await stand(-262, 300, 0.7);
    const before = await page.evaluate(() => { const g = creasefall; g.match!.flood.left = 0.02; g.advance(3); return { level: g.sim.ink.at(-262, 300), stage: g.match!.flood.stage as string }; });
    expect(before.stage === 'rise', `the stage is ${before.stage}`);
    expect(/rising/i.test(await text('.board')), 'the clock does not say so');
    expect(await page.isVisible('.state.under') || await page.isVisible('.state.ink'), 'no warning on low ground');
    await s.advance(480); await s.shot('rising');
    const after = await page.evaluate(() => creasefall.sim.ink.at(-262, 300));
    expect(after > before.level + 0.05, 'the ink did not move');
  });
  await s.check('the whole field in one view stays within the draw call budget', async () => {
    await stand(-150, 200, 2.5);
    const r = await page.evaluate(() => {
      const g = creasefall, f = g.player, H = g.sim.level.heightAt, seen = (g as unknown as { fighters: { shown: number } }).fighters, yaw = f.yaw;
      const crowd = g.match!.field.filter((b) => b !== f && b.alive).map((b) => ({ b, x: b.pos.x, y: b.pos.y, z: b.pos.z, away: b.away, flight: b.flight, motion: b.motion }));
      const line = (from: number): void => crowd.forEach(({ b }, n) => {
        const ahead = from + Math.floor(n / 11) * 4, side = ((n % 11) - 5) * 1.2, x = f.pos.x - Math.sin(yaw) * ahead + Math.cos(yaw) * side, z = f.pos.z - Math.cos(yaw) * ahead - Math.sin(yaw) * side;
        b.away = b.flight = false; b.motion = 'ground'; b.place(x, H(x, z) + 0.05, z, 0);
      });
      const drawn = (): number => { g.camera.snap(); g.advance(1); g.advance(0, true); return seen.shown; };
      line(8); const shown = drawn(), draws = g.view.stats().calls;
      // Close ones are kept even out of view, for the shadow they may throw into it. At 60 m they are not.
      line(60); const far = drawn();
      // Decoys and those just unfolded lie where they fell, which may be in view. They are put aside, so that only you may be left.
      const rest = g.sim.fighters.filter((b) => b !== f && !b.away && !crowd.some((c) => c.b === b));
      for (const b of rest) b.away = true;
      f.yaw = yaw + Math.PI; const turned = drawn();
      for (const b of rest) b.away = false;
      for (const c of crowd) { c.b.away = c.away; c.b.flight = c.flight; c.b.motion = c.motion; c.b.place(c.x, c.y, c.z, c.b.yaw); }
      return { crowd: crowd.length, shown, draws, far, turned, aside: rest.length };
    });
    expect(r.crowd >= 70 && r.shown >= r.crowd, `${r.shown} of ${r.crowd} drawn`);
    expect(r.draws < 300, `${r.draws} draw calls`);
    expect(r.far >= r.crowd && r.turned === 1, `${r.far} drawn at 60 m, ${r.turned} with them behind the camera`);
    return `${r.shown} drawn in ${r.draws} calls, ${r.turned} after turning away, ${r.aside} fallen or decoys put aside`;
  });
  await s.check('the news tells of your own fights and of those nearby, not of all 99', async () => {
    const r = await page.evaluate(() => {
      const g = creasefall, f = g.player, others = g.match!.field.filter((b) => b !== f && b.alive), off = (b: typeof f): number => Math.hypot(b.pos.x - f.pos.x, b.pos.z - f.pos.z);
      const far = others.filter((b) => off(b) > 260).slice(0, 2), mine = others.find((b) => !far.includes(b))!;
      g.sim.damage(far[0]!, 900, far[1]!.id, 'band', { ...far[0]!.pos }, { x: 0, y: 0, z: 1 }, false, 9);
      g.sim.damage(mine, 900, f.id, 'band', { ...mine.pos }, { x: 0, y: 0, z: 1 }, false, 9);
      g.advance(2);
      return { far: far[0]!.name, mine: mine.name, feed: document.querySelector('.feed')!.textContent! };
    });
    expect(r.feed.includes(r.mine), 'your own is missing');
    expect(!r.feed.includes(r.far), 'a defeat across the island is in the news');
  });
  if (s.label === 'webgpu') await s.check('ninety-nine opponents fight, fold and flee by themselves', async () => {
    const r = await page.evaluate(async () => {
      const g = creasefall, none = new Map(), t0 = performance.now();
      g.playMatch();
      const { sim } = g, m = g.match!, told = { shots: 0, folds: 0, downs: 0, ink: 0 };
      let worst = 0;
      for (let n = 0; n < 60 * 150; n++) {
        const a = performance.now(); sim.step(none);
        for (const ev of sim.drain()) { if (ev.type === 'shot') told.shots++; else if (ev.type === 'fold') told.folds++; else if (ev.type === 'out') { told.downs++; if (ev.cause === 'ink') told.ink++; } }
        worst = Math.max(worst, performance.now() - a);
        if (n % 1500 === 0) await new Promise((done) => setTimeout(done));
      }
      const left = m.left, tick = (performance.now() - t0) / 9000;
      // The player only stood there, so the next check starts afresh.
      g.playMatch();
      return { ...told, left, tick, worst };
    });
    expect(r.shots > 500 && r.folds > 40 && r.downs > 15, JSON.stringify(r));
    expect(r.ink < r.downs / 3, `${r.ink} of ${r.downs} lost to the ink`);
    return `after 150 s: ${r.left} left, ${r.shots} shots, ${r.folds} folds, ${r.ink} lost to the ink, ${r.tick.toFixed(2)} ms a tick, ${r.worst.toFixed(0)} ms at worst`;
  });
  await s.check('a defeat says who, with what and from where', async () => {
    await page.evaluate(() => { delete (creasefall.sim as Partial<typeof creasefall.sim>).damage; });
    await stand(-150, 200, 2.5);
    const by = await page.evaluate(() => {
      const g = creasefall, f = g.player, b = g.match!.field.find((q) => q !== f && q.alive)!;
      b.away = b.flight = false; b.motion = 'air'; b.place(f.pos.x - Math.sin(f.yaw) * 12, g.sim.level.heightAt(f.pos.x - Math.sin(f.yaw) * 12, f.pos.z - Math.cos(f.yaw) * 12) + 0.1, f.pos.z - Math.cos(f.yaw) * 12, 0);
      g.sim.damage(f, 900, b.id, 'compass', { ...f.pos }, { x: 0, y: 0, z: 1 }, false, 12);
      return b.name;
    });
    await s.advance(150);
    expect((await s.state()).state === 'replay', `the state is ${(await s.state()).state}`);
    const reel = await text('.replay');
    await s.shot('replay-match');
    expect(reel.includes(by) && /Compass/.test(reel) && /12 m away/.test(reel), reel.slice(0, 160));
    await page.keyboard.press('Escape'); await s.advance(3);
    expect((await s.state()).state === 'result', `the state is ${(await s.state()).state}`);
    const said = await text('.result');
    await s.shot('defeat');
    expect(said.includes(by) && /Compass/.test(said) && /in front, 12 m away/.test(said), said.slice(0, 160));
    // In a short window the buttons keep clear of the words above them.
    const now = await page.evaluate(() => [innerWidth, innerHeight]);
    await page.setViewportSize({ width: 844, height: 390 }); await s.advance(2);
    const short = await page.evaluate(() => {
      const story = document.querySelector('.story')!.getBoundingClientRect(), all = [...document.querySelectorAll('.result nav button')].map((b) => b.getBoundingClientRect());
      return { n: all.length, out: all.filter((r) => r.top < story.bottom - 1 || r.bottom > innerHeight || r.right > innerWidth).length, hidden: Math.round(document.querySelector('.story')!.scrollHeight - story.height) };
    });
    await page.setViewportSize({ width: now[0]!, height: now[1]! }); await s.advance(2);
    expect(short.n >= 3 && short.out === 0 && short.hidden <= 2, JSON.stringify(short));
  });
  await s.check('starts the next match within 10 seconds, and wins it', async () => {
    const t0 = Date.now(), n = await page.evaluate(() => creasefall.records.wins);
    await page.click('text=Play again'); await s.advance(30); await page.keyboard.press('Space'); await s.advance(2);
    const took = (Date.now() - t0) / 1000;
    expect((await s.state()).motion === 'glide', 'not flying');
    expect(took < 10, `took ${took.toFixed(1)} s`);
    await page.evaluate(() => { const g = creasefall, f = g.player; for (const b of g.match!.field) if (b !== f) { b.away = false; g.sim.damage(b, 900, f.id, 'band', { ...b.pos }, { x: 0, y: 0, z: 1 }, false, 9); } });
    // First the moment itself: nothing on the screen but the winner, seen from the front.
    await s.advance(150);
    const joy = await page.evaluate(() => { const g = creasefall, f = g.player, c = g.view.camera.position; return { state: g.state as string, facing: (Math.sin(f.yaw) * (c.x - f.pos.x) + Math.cos(f.yaw) * (c.z - f.pos.z)) / Math.hypot(c.x - f.pos.x, c.z - f.pos.z), bare: getComputedStyle(document.querySelector('.vitals')!).visibility === 'hidden' }; });
    expect(joy.state === 'playing' && joy.facing < -0.6 && joy.bare, JSON.stringify(joy));
    await s.shot('win');
    await s.advance(80);
    expect((await s.state()).state === 'result', `the state is ${(await s.state()).state}`);
    expect(/last one folded/i.test(await text('.result')), await text('.result'));
    await s.shot('victory');
    expect(await page.evaluate(() => creasefall.records.wins) === n + 1, 'the win is not recorded');
    expect(/new stamp/i.test(await text('.earned')), 'the first win earned nothing');
    await page.click('text=Back to the title'); await s.advance(3);
    expect((await s.state()).state === 'title', 'not back at the title');
    return `flying again ${took.toFixed(1)} s after the click`;
  });
  await s.check('what was earned can be worn, what was not cannot, and it is kept', async () => {
    const look = (): Promise<{ crest: string; paper: string }> => page.evaluate(() => ({ ...creasefall.records.look })), saved = (): Promise<string> => page.evaluate(() => Object.entries(localStorage).map(([k, v]) => (k.includes('records') ? (JSON.parse(v) as { look: { crest: string } }).look.crest : '')).join(''));
    await page.click('text=Your look'); await s.advance(40);
    await page.click('role=tab[name="Crest"]'); await page.click('[data-look="crest.crown"]'); await s.advance(20);
    expect((await look()).crest === 'crown', 'the crown is not worn');
    expect(/Earned/.test(await text('.about')), await text('.about'));
    await s.shot('look');
    await page.click('role=tab[name="Paper"]'); await page.click('[data-look="paper.moss"]'); await s.advance(5);
    expect((await look()).paper === 'milk', 'an unearned paper is worn');
    expect(/250/.test(await text('.about')), `it does not say how to earn it: ${await text('.about')}`);
    await page.keyboard.press('Escape'); await s.advance(3);
    expect((await s.state()).state === 'title', 'not back at the title');
    expect(await saved() === 'crown', `saved as ${await saved()}`);
    return `${await page.evaluate(() => creasefall.records.album.length)} earned in this session`;
  });
  // The rules are the same on both; once is enough for something this long.
  if (s.label === 'webgpu') await s.check('a whole match runs to its end behind the title', async () => {
    const r = await page.evaluate(async () => {
      const g = creasefall, sim = g.sim, m = g.match!, none = new Map(), t0 = performance.now();
      let n = 0, worst = 0;
      while (!m.over && n < 60 * 900) { const a = performance.now(); sim.step(none); sim.drain(); worst = Math.max(worst, performance.now() - a); n++; if (n % 3000 === 0) await new Promise((done) => setTimeout(done)); }
      return { over: m.over, minutes: n / 3600, tick: (performance.now() - t0) / n, worst };
    });
    expect(r.over, 'nobody won in 15 minutes');
    return `${r.minutes.toFixed(1)} minutes, ${r.tick.toFixed(2)} ms a tick, ${r.worst.toFixed(1)} ms at worst`;
  });
}

/** Plays on a phone-sized touch screen. Taps are the browser's own; several fingers at once are pointer events. */
async function thumbs(s: Session): Promise<void> {
  const { page } = s;
  const centre = (sel: string): Promise<[number, number]> => page.evaluate((q) => { const r = document.querySelector(q)!.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] as [number, number]; }, sel);
  const finger = (type: string, id: number, x = 0, y = 0): Promise<void> => page.evaluate(([t, i, a, b]) => {
    const held = ((globalThis as unknown as { fingers?: Map<number, Element> }).fingers ??= new Map());
    if (t === 'pointerdown') held.set(i, document.elementFromPoint(a, b)!);
    held.get(i)!.dispatchEvent(new PointerEvent(t, { pointerId: i, pointerType: 'touch', clientX: a, clientY: b, bubbles: true, cancelable: true }));
  }, [type, id, x, y] as [string, number, number, number]);
  const tap = async (sel: string): Promise<void> => { const [x, y] = await centre(sel); await page.touchscreen.tap(x, y); await page.waitForTimeout(60); };
  const tapWord = async (word: string): Promise<void> => {
    const [x, y] = await page.evaluate((w) => { const r = [...document.querySelectorAll('button')].find((b) => b.textContent!.trim() === w && b.getClientRects().length > 0)!.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] as [number, number]; }, word);
    await page.touchscreen.tap(x, y); await page.waitForTimeout(60);
  };
  const view = (): Promise<{ yaw: number; pitch: number; sprint: boolean; crouch: boolean; ads: number }> => page.evaluate(() => { const f = creasefall.player; return { yaw: f.yaw, pitch: f.pitch, sprint: f.sprinting, crouch: f.crouched, ads: f.ads }; });

  await s.open('webgl&q=low&fixed');
  await s.check('one tap from the title to playing', async () => {
    await tapWord('Practice yard'); await s.advance(80);
    expect((await s.state()).state === 'playing', 'not playing');
    expect(await page.isVisible('.tb-fire') && await page.isVisible('.tb-jump'), 'no buttons');
  });
  await s.check('one thumb runs while the other looks and fires', async () => {
    await s.place(3, 2, 20, 0);
    const a = await s.state(), v = await view(), [fx, fy] = await centre('.tb-fire');
    await finger('pointerdown', 1, 150, 250); await finger('pointermove', 1, 150, 180); await s.advance(24);
    expect((await view()).sprint, 'not sprinting');
    await finger('pointerdown', 2, fx, fy); await s.advance(1);
    expect((await s.state()).mag === a.mag - 1, 'the shot did not leave on the first frame');
    await finger('pointermove', 2, fx - 60, fy - 10); await s.advance(8);
    await finger('pointerup', 2); await finger('pointerup', 1); await s.advance(20);
    const b = await s.state(), w = await view();
    expect(a.z - b.z > 2, `moved ${(a.z - b.z).toFixed(1)} m`);
    expect(w.yaw - v.yaw > 0.2 && w.pitch > v.pitch, 'dragging the fire button did not turn the view');
  });
  await s.check('tapping aims, slides, swaps weapons and uses things', async () => {
    await tap('.tb-aim'); await s.advance(30); expect((await view()).ads === 1, 'not aiming');
    await tap('.tb-aim'); await s.advance(30); expect((await view()).ads === 0, 'still aiming');
    await tap('[data-slot="2"]'); await s.advance(40); expect((await s.state()).weapon === 'punch', `holding ${(await s.state()).weapon}`);
    await s.place(-20, 2, 22, 1.3); await finger('pointerdown', 1, 150, 250); await finger('pointermove', 1, 150, 180); await s.advance(24);
    const [cx, cy] = await centre('.tb-crouch'); await finger('pointerdown', 2, cx, cy); await s.advance(2); await finger('pointerup', 2); await s.advance(3);
    expect((await s.state()).motion === 'slide', 'no slide');
    await s.advance(80); expect((await view()).sprint, 'did not run on after the slide');
    await finger('pointerup', 1);
    await s.place(3.4, 2, -1.6, 0); await s.advance(20);
    await s.shot('touch'); await tap('.prompt'); await s.advance(3);
    expect(await page.evaluate(() => creasefall.yard!.drill.running), 'the prompt did nothing');
    expect(await page.evaluate(() => creasefall.input.device === 'touch'), 'the browser invented a mouse');
  });
  await s.check('folds, cuts and changes paper with taps', async () => {
    if (await page.evaluate(() => creasefall.yard!.drill.running)) { await tap('.prompt'); await s.advance(3); }
    const folded = (): Promise<{ mine: number; cut: number; folding: number; stock: number }> => page.evaluate(() => {
      const f = creasefall.player, own = [...creasefall.sim.folds.pieces.values()].filter((q) => q.owner === f.id);
      return { mine: own.length, cut: own.filter((q) => q.cut > 0).length, folding: f.folding, stock: f.stock };
    });
    await s.place(-26, 2, -10, 0); await s.advance(40);
    const [x, y] = await centre('.tb-panel');
    await finger('pointerdown', 1, x, y); await s.advance(1);
    expect((await folded()).mine === 1, 'no wall on the first frame');
    await finger('pointerup', 1); await s.advance(45);
    expect((await folded()).folding === -1, 'the weapon did not come back');
    const w = await page.evaluate(() => { const q = [...creasefall.sim.folds.pieces.values()].find((p) => p.owner === creasefall.player.id)!; return { x: q.x, y: q.y, z: q.z }; });
    await s.aim(w.x, w.y + 1.9, w.z); await s.advance(2);
    await s.shot('touch-fold');
    await tap('.tb-refold'); await s.advance(3);
    expect((await folded()).cut === 1, 'the refold button did nothing');
    await tap('[data-do="stock"]'); await s.advance(3);
    expect((await folded()).stock === 1, 'the paper did not change');
  });
  await s.check('swings the fan, swaps to the blotter and lays it down with taps', async () => {
    await s.place(3, 2, 20, 0); await s.advance(10);
    const [x, y] = await centre('.tb-gadget');
    await finger('pointerdown', 1, x, y); await s.advance(1);
    expect(await page.evaluate(() => creasefall.player.sinceGadget < 0.05), 'no gust on the first frame');
    await finger('pointerup', 1); await s.advance(6);
    const left = await page.evaluate(() => document.querySelector<HTMLElement>('.tb-gadget')!.dataset.left);
    expect(left === '2', `the button says ${left}`);
    await tap('.tb-gadgetNext'); await s.advance(40); await tap('.tb-gadget'); await s.advance(3);
    expect(await page.evaluate(() => creasefall.sim.ink.blots.length === 1), 'no blotter laid down');
    await s.shot('touch-gadget');
  });
  await s.check('no two buttons overlap on any phone', async () => {
    // A window that fills the screen cannot be given another size.
    await page.evaluate(() => (document.fullscreenElement ? document.exitFullscreen() : undefined)); await page.waitForTimeout(200);
    for (const [w, h] of [[667, 375], [844, 390], [932, 430], [1180, 820]] as const) {
      await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(60);
      const bad = await page.evaluate(() => {
        const thumbs = document.querySelector('.thumbs')!; thumbs.classList.add('cutting');
        const all = [...document.querySelectorAll<HTMLElement>('.tb, .lesson, .vitals, .rose, .gun, .tabs .tab')].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').map((e) => ({ n: e.className.replace(/^(tb|sheet) /, ''), r: e.getBoundingClientRect() }));
        const hits: string[] = [];
        all.forEach((a, i) => all.slice(i + 1).forEach((b) => {
          const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
          if (x > 3 && y > 3 && /tb-|^tb/.test(a.n + b.n)) hits.push(`${a.n} on ${b.n}`);
        }));
        for (const a of all) if (a.n.startsWith('tb') && (a.r.left < 0 || a.r.top < 0 || a.r.right > innerWidth || a.r.bottom > innerHeight)) hits.push(`${a.n} off screen`);
        return hits;
      });
      expect(bad.length === 0, `${w} by ${h}: ${bad.join(', ')}`);
    }
    await page.setViewportSize({ width: 844, height: 390 });
  });
  await s.check('pauses with a tap and offers touch settings', async () => {
    await tap('.tb-pause'); await s.advance(1);
    expect((await s.state()).state === 'paused', 'not paused');
    await tap('.menus nav .card:nth-child(2)'); await page.click('role=tab[name="Touch"]');
    expect(await page.isVisible('#set-touchSensitivity'), 'no touch settings');
    await page.evaluate(() => { creasefall.menus.back(); });
  });
  await s.check('plays a match with taps: leap, land, map, mend', async () => {
    await tapWord('Leave the yard'); await s.advance(2); await tapWord('Launch a match'); await s.advance(100);
    expect(await page.evaluate(() => creasefall.player.away), 'not in the lamp');
    expect(!(await page.isVisible('.tb-fire')) && await page.isVisible('.tb-jump'), 'the lamp shows more than the button to leap');
    await tap('.tb-jump'); await s.advance(3);
    expect((await s.state()).motion === 'glide', 'not flying');
    await s.shot('touch-flight');
    await page.evaluate(() => { const g = creasefall, f = g.player; f.flight = false; f.motion = 'air'; f.place(-150, g.sim.level.heightAt(-150, 200) + 0.1, 200, 2.5); f.sleeves = 2; f.laminate = 0; g.camera.snap(); });
    await s.advance(30); await s.shot('touch-island');
    await tap('.mini'); await s.advance(3); expect(await page.isVisible('.map-sheet'), 'no map');
    await s.shot('touch-map'); await tap('.map-sheet'); await s.advance(2); expect(!(await page.isVisible('.map-sheet')), 'the map stays up');
    await tap('[data-slot="3"]'); await s.advance(200);
    expect(await page.evaluate(() => creasefall.player.laminate) > 0, 'the sleeve did nothing');
  });
  await s.check('after a defeat, one tap skips the replay and the next starts another match', async () => {
    await page.evaluate(() => { const g = creasefall, f = g.player, b = g.match!.field[9]!; g.sim.damage(f, 900, b.id, 'band', { ...f.pos }, { x: 0, y: 0, z: 1 }, true, 20); });
    await s.advance(150); expect((await s.state()).state === 'replay', `the state is ${(await s.state()).state}`);
    await tapWord('Skip'); await s.advance(40); expect((await s.state()).state === 'result', `the state is ${(await s.state()).state}`);
    await s.shot('touch-result');
    const out = await page.evaluate(() => [...document.querySelectorAll('.result nav button')].filter((b) => { const r = b.getBoundingClientRect(); return r.top < 0 || r.bottom > innerHeight || r.right > innerWidth; }).map((b) => b.textContent));
    expect(out.length === 0, `off the screen: ${out.join(', ')}`);
    await tapWord('Play again'); await s.advance(5); expect((await s.state()).state === 'playing', 'no new match');
  });
  await s.check('no errors or warnings in the console', async () => { expect(s.errors.length === 0, s.errors.join(' | ')); });
}

/**
 * Counts what a frame costs at full quality. What is drawn depends on the shape of the window and not on its size, so a
 * quarter of 1080p gives the same counts in a fraction of the time. Drawing speed is left out: there is no graphics card here.
 */
async function measureYard(browser: Browser): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  await page.addInitScript(INIT);
  const s = new Session(page, 'measure');
  await s.open('q=high&fixed');
  await s.enter();
  const views: Array<[string, number, number, number, number, number]> = [['range', 0, 2, 19, 0, 0], ['course', 24, 2, 21, -0.5, 0], ['aerial', 0, 19, 44, 0.1, -0.35]];
  for (const [name, x, y, z, yaw, pitch] of views) {
    await s.place(x, y, z, yaw);
    // The engine draws the scene once in each frame of the browser. A second picture in the same one would count nothing.
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    const r = await page.evaluate((p) => { creasefall.player.pitch = p; creasefall.advance(1); creasefall.player.pitch = p; creasefall.advance(0, true); const v = creasefall.view.stats(); return { draws: v.calls, triangles: v.triangles, size: `${v.width}x${v.height}` }; }, pitch);
    if (r.draws < 50) throw new Error(`${name} was not drawn: ${JSON.stringify(r)}`);
    out[name] = r;
    if (name !== 'course') await page.screenshot({ path: `${OUT}high-${name}.png` });
  }
  // A fort of 320 pieces in all three papers, seen whole from outside.
  await s.place(-10, 2, 14, 0.62);
  out.fort = await page.evaluate(() => {
    const g = creasefall, folds = g.sim.folds;
    let n = 0;
    for (let j = 0; j < 4; j++) for (let k = -9; k < -3; k++) for (let i = -11; i < -5; i++) for (const [kind, dir] of [[0, 0], [0, 1], [2, 0]] as const) {
      if (n < 320 && typeof folds.put({ kind, i, j, k, dir }, ((i + k + j) % 3 + 3) % 3 as 0 | 1 | 2, g.player.id) !== 'string') n++;
    }
    g.advance(30); g.advance(0, true);
    const v = g.view.stats();
    return { pieces: folds.pieces.size, draws: v.calls, triangles: v.triangles };
  });
  await page.screenshot({ path: `${OUT}high-fort.png` });
  out.cpu = await page.evaluate(() => {
    const t0 = performance.now(); creasefall.advance(1200); const frame = (performance.now() - t0) / 1200;
    const g = creasefall, t1 = performance.now();
    for (let i = 0; i < 1200; i++) { g.sim.step(new Map()); g.sim.drain(); }
    return { frameLogicMs: +frame.toFixed(3), simTickMs: +((performance.now() - t1) / 1200).toFixed(3) };
  });
  // The whole field on fire, and the fort with it.
  out.blaze = await page.evaluate(() => {
    const g = creasefall, { fire, folds, fighters } = g.sim;
    g.sim.weather.pin(0, 6);
    for (let i = 0; i < fire.dry.length; i++) if (fire.dry[i]) fire.ignite({ x: fire.xOf(i), y: fire.ground[i]!, z: fire.zOf(i) }, 0.8, fighters[0]!.id);
    for (const p of folds.pieces.values()) if (p.stock !== 1) fire.lightPiece(p, fighters[0]!.id);
    g.advance(90); g.advance(0, true);
    const v = g.view.stats(), t0 = performance.now(); g.advance(120);
    return { squares: fire.burning.length, pieces: fire.pieces.size, draws: v.calls, triangles: v.triangles, frameLogicMs: +((performance.now() - t0) / 120).toFixed(3) };
  });
  await page.screenshot({ path: `${OUT}high-blaze.png` });
  await page.close();
  return out;
}

/** The island: from the lamp in four directions, in flight, and on the ground at each landmark. */
async function measureIsland(browser: Browser): Promise<Record<string, unknown>> {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  await page.addInitScript(INIT);
  const s = new Session(page, 'measure');
  await s.open('q=high&fixed');
  await page.evaluate(() => { creasefall.playMatch(); creasefall.advance(110); });
  const shown: Record<string, unknown> = {};
  const look = async (name: string, go: (a: readonly number[]) => void, a: readonly number[]): Promise<void> => {
    await page.evaluate(go, a);
    shown[name] = await page.evaluate(async () => { await new Promise(requestAnimationFrame); creasefall.advance(0, true); const v = creasefall.view.stats(); return { draws: v.calls, triangles: v.triangles }; });
  };
  for (const [n, yaw] of [['lamp north', 0], ['lamp east', -1.57], ['lamp south', 3.14], ['lamp west', 1.57]] as const) await look(n, ([y]) => { creasefall.player.yaw = y!; creasefall.player.pitch = -0.25; creasefall.advance(2); }, [yaw]);
  await page.screenshot({ path: `${OUT}high-lamp.png` });
  await look('flight', () => { const g = creasefall, f = g.player; f.yaw = 0.7; f.command.buttons = 0; g.match!.flood.left = 90; for (let i = 0; i < 9 && f.away; i++) g.advance(60); f.pitch = -0.2; g.advance(150); }, []);
  await page.screenshot({ path: `${OUT}high-flight.png` });
  for (const [n, ...a] of [['harbor', -240, 250, 2.4], ['index', 222, -222, -0.78], ['orchard', -262, -196, 0.8], ['marsh', -290, 26, 1.57], ['lanterns', 8, 278, 3.1], ['quarry', 322, 22, -1.57], ['corrugate', 240, 236, -2.3], ['roost', -18, -240, 0]] as const) {
    await look(n, ([x, z, yaw]) => { const g = creasefall, f = g.player; f.away = f.flight = false; f.motion = 'air'; f.health = 100; f.place(x!, g.sim.level.heightAt(x!, z!) + 0.2, z!, yaw!); f.pitch = f.prevPitch = 0; g.camera.snap(); g.advance(20); }, a);
    if (n === 'index' || n === 'lanterns') await page.screenshot({ path: `${OUT}high-${n}.png` });
  }
  await page.close();
  return shown;
}

const started = Date.now();
const only = process.argv[2];
const server = await serve();
const browsers = await Promise.all([launch(), launch()]);
let failed = 0;
try {
  const make = async (b: Browser, label: string, phone = false): Promise<Session> => {
    const page = await b.newPage(phone ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 640, height: 360 } });
    await page.addInitScript(INIT);
    return new Session(page, label);
  };
  const [gpu, gl] = [await make(browsers[0]!, 'webgpu'), await make(browsers[1]!, 'webgl2')];
  let touch: Session | null = null;
  if (only !== 'measure') {
    touch = await make(browsers[1]!, 'touch', true);
    if (only === 'touch') await thumbs(touch);
    else if (only === 'island') await Promise.all([thumbs(touch), gpu.open('q=low&fixed').then(() => island(gpu))]);
    else {
      await load(gl, 'WebGL 2', 'webgl&q=low&fixed');
      await gl.page.goto('about:blank');
      await load(gpu, 'WebGPU', 'q=low&fixed');
      await Promise.all([journey(gpu, 'q=low&fixed'), thumbs(touch).then(() => gl.open('webgl&q=low&fixed', false)).then(() => journey(gl, 'webgl&q=low&fixed'))]);
    }
    failed = [...gpu.results, ...gl.results, ...touch!.results].filter((r) => !r.ok).length;
  }
  const save = (part: string, data: object): void => writeFileSync(`${OUT}report-${part}.json`, JSON.stringify({ when: new Date().toISOString(), ...data }, null, 2));
  if (!only || only === 'play') save('play', { webgpu: gpu.results, webgl2: gl.results, touch: touch!.results });
  if (only !== 'measure') console.log(`\n${gpu.results.length + gl.results.length + touch!.results.length - failed} passed, ${failed} failed, ${Math.round((Date.now() - started) / 1000)} s`);
  if (!only || only === 'measure') {
    const [yard, land] = await Promise.all([measureYard(browsers[0]!), measureIsland(browsers[1]!)]), cost = { ...yard, island: land };
    console.log('\ncost at high quality:', JSON.stringify(cost));
    save('measure', { cost });
  }
} finally {
  await Promise.all(browsers.map((b) => b.close()));
  if (server.pid) try { process.kill(-server.pid); } catch { /* already gone */ }
}
process.exitCode = failed ? 1 : 0;
