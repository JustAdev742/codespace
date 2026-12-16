/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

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

export default defineConfig({
  plugins: [react(), katexWoff2Only()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    // The page is served with font-src 'self': fonts must stay files, never data: URLs.
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 700,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/api': proxy, '/v1': proxy },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
