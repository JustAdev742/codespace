/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { sitePath, waystoneWebApp } from './build/web-app.ts';

// The backend refuses requests from a foreign origin by design. In dev the proxy presents
// the backend's own origin, so the backend never has to be weakened for development.
const backend = process.env.WAYSTONE_BACKEND ?? 'http://127.0.0.1:18490';

const proxy = {
  target: backend,
  changeOrigin: true,
  configure(server: { on(event: 'proxyReq', cb: (req: { setHeader(name: string, value: string): void }) => void): void }) {
    server.on('proxyReq', (req) => {
      req.setHeader('origin', backend);
      req.setHeader('sec-fetch-site', 'same-origin');
    });
  },
};

/** KaTeX lists woff2, woff and ttf for every face. Every browser that runs this app reads
 *  woff2, so the other two formats would only add ~1 MB to the folder the server embeds. */
function katexWoff2Only(): Plugin {
  return {
    name: 'waystone:katex-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      if (!/katex[\\/]dist[\\/]katex(\.min)?\.css/.test(id)) return null;
      return code
        .replace(/,\s*url\([^)]+\.woff\)\s*format\(["']woff["']\)/g, '')
        .replace(/,\s*url\([^)]+\.ttf\)\s*format\(["']truetype["']\)/g, '');
    },
  };
}

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig(({ mode }) => {
  // `vite build --mode web` or VITE_WAYSTONE_TARGET=web: the installable web app.
  const target = process.env.VITE_WAYSTONE_TARGET === 'web' || mode === 'web' ? 'web' : 'desktop';
  const web = target === 'web';
  // The desktop server serves the app at its root. The web app is published at the root of a host
  // name of its own (VITE_BASE=/), and can also live under a sub-path, e.g.
  // VITE_BASE=/codespace/app/ (WAYSTONE_WEB_BASE is the older name).
  const base = web ? sitePath(process.env.VITE_BASE ?? process.env.WAYSTONE_WEB_BASE) : '/';
  // A label for this particular build (CI passes the commit), shown in Settings.
  const buildId = web ? (process.env.WAYSTONE_BUILD_ID ?? '').trim() : '';
  return {
    plugins: [react(), katexWoff2Only(), ...(web ? [waystoneWebApp({ base, buildLabel: buildId ? `${pkg.version} (${buildId})` : pkg.version })] : [])],
    base,
    define: {
      // Fixed at build time, so the desktop bundle drops the in-browser API and wllama entirely.
      'import.meta.env.VITE_WAYSTONE_TARGET': JSON.stringify(target),
      'import.meta.env.VITE_WAYSTONE_VERSION': JSON.stringify(pkg.version),
      ...(web ? { 'import.meta.env.VITE_WAYSTONE_BUILD': JSON.stringify(buildId) } : {}),
    },
    build: {
      // Never the desktop's folder: the server embeds ui/dist.
      outDir: web ? 'dist-web' : 'dist',
      emptyOutDir: true,
      target: 'es2022',
      // The page is served with font-src 'self': fonts must stay files, never data: URLs.
      assetsInlineLimit: 0,
      // The web build's main chunk is slightly larger: it loads the in-browser API and the web app's modules on demand.
      chunkSizeWarningLimit: web ? 720 : 700,
      // The web end-to-end test finds the in-browser API's chunk through the manifest.
      manifest: web,
    },
    worker: { format: 'es' as const },
    server: {
      host: '127.0.0.1',
      port: 5173,
      proxy: web ? undefined : { '/api': proxy, '/v1': proxy },
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts', 'build/**/*.test.ts', 'scripts/**/*.test.mjs'],
    },
  };
});
