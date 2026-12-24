import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { createRequire } from 'node:module';

/** The few parts of Playwright these tests use. */
export interface Page {
  goto(url: string): Promise<unknown>;
  reload(): Promise<unknown>;
  evaluate<R, A = undefined>(fn: ((arg: A) => R | Promise<R>) | string, arg?: A): Promise<R>;
  waitForFunction(fn: (() => unknown) | string, arg?: unknown, o?: { timeout: number }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  screenshot(o: { path: string }): Promise<unknown>;
  click(selector: string): Promise<void>;
  selectOption(selector: string, value: string): Promise<unknown>;
  textContent(selector: string): Promise<string | null>;
  isVisible(selector: string): Promise<boolean>;
  addInitScript(fn: () => void): Promise<void>;
  close(): Promise<void>;
  on(event: string, fn: (x: { type(): string; text(): string; message: string }) => void): void;
  keyboard: { down(k: string): Promise<void>; up(k: string): Promise<void>; press(k: string): Promise<void> };
  touchscreen: { tap(x: number, y: number): Promise<void> };
  setViewportSize(o: { width: number; height: number }): Promise<void>;
  mouse: { down(o?: { button: 'left' | 'right' }): Promise<void>; up(o?: { button: 'left' | 'right' }): Promise<void> };
}
export interface Browser {
  newPage(o: { viewport: { width: number; height: number }; deviceScaleFactor?: number; hasTouch?: boolean; isMobile?: boolean }): Promise<Page>;
  close(): Promise<void>;
}

/** Uses Playwright from wherever it is installed; it is not a dependency of the game. */
export async function launch(): Promise<Browser> {
  const places = [import.meta.url, new URL('../../../', import.meta.url).href, process.env.PLAYWRIGHT_HOME ?? '/opt/node-tools/'];
  for (const from of places) {
    try {
      const { chromium } = createRequire(from)('playwright') as { chromium: { launch(o: { args: string[] }): Promise<Browser> } };
      // Software Vulkan, so WebGPU works on machines without a graphics card.
      return await chromium.launch({ args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-angle=vulkan'] });
    } catch (e) { if ((e as { code?: string }).code !== 'MODULE_NOT_FOUND') throw e; }
  }
  throw new Error('Playwright is not installed. Run "npm install" in the repository root, or set PLAYWRIGHT_HOME.');
}

export const PORT = 4178;

/** Serves the built game. */
export async function serve(): Promise<ChildProcess> {
  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: new URL('..', import.meta.url), stdio: 'ignore', detached: true });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`http://localhost:${PORT}/`)).ok) return server; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('The built game could not be served. Run "npm run build" first.');
}
