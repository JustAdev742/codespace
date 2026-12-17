import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';

/**
 * This build's label, shown on the loading and title screens so a player can say which build
 * they ran (a host may keep serving an older page for a few minutes): the commit and the time it
 * was built, in UTC. A commit with changes on top gets a +.
 */
function buildLabel(): string {
  let commit = (process.env.RENDER_GIT_COMMIT ?? '').slice(0, 7);
  let dirty = false;
  if (!commit) {
    try {
      commit = execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      dirty = execSync('git status --porcelain --untracked-files=no .', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() !== '';
    } catch {
      commit = 'local';
    }
  }
  const at = new Date().toISOString().slice(0, 16).replace('T', ' ');
  return `${commit}${dirty ? '+' : ''} · ${at} UTC`;
}

export default defineConfig({
  define: { __ISLA_BUILD__: JSON.stringify(buildLabel()) },
  server: { port: 5173, host: true, strictPort: true },
  preview: { port: 4173, strictPort: true },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    // Safari 16.0-16.3 (the iPhone 14 shipped with 16.0) parse ES2022 but not class static
    // blocks, which three.js uses; naming it lowers them.
    target: ['es2022', 'safari16'],
    outDir: 'dist/client',
    sourcemap: true,
    chunkSizeWarningLimit: 6000,
  },
  worker: { format: 'es' },
});
