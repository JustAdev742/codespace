// A static server for the examples and tests: node tools/serve.mjs [port] [--isolated]
// --isolated sends the two headers that make a page cross-origin isolated, which the build with threads needs.
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.map': 'application/json', '.png': 'image/png' };
/** Serves a folder and resolves with the server once it listens. Port 0 takes any free one. */
export function serve(root, port = 0, isolated = false) {
  const server = createServer((q, a) => {
    let f = join(root, normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '')); if (!f.startsWith(root)) { a.writeHead(403).end(); return; }
    try { if (statSync(f).isDirectory()) f = join(f, 'index.html'); statSync(f); } catch { a.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found'); return; }
    a.writeHead(200, { 'Content-Type': types[extname(f)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache', ...(isolated ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } : {}) }); createReadStream(f).pipe(a);
  });
  return new Promise(done => server.listen(port, '127.0.0.1', () => done(server)));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv.find(x => /^\d+$/.test(x)) ?? 8080), s = await serve(fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, ''), port, process.argv.includes('--isolated'));
  console.log(`http://127.0.0.1:${s.address().port}/examples/three/   and   /examples/babylon/`);
}
