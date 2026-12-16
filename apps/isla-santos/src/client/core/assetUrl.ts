/**
 * Address of a file shipped under public/ (`path` is relative to it, e.g.
 * "models/vehicles/halden_civica.glb").
 *
 * Normally that is the page's own folder. Some hosts cannot serve every file type from there and
 * keep those files somewhere else; the page then lists them in `window.__ISLA_ASSETS__`
 * (path → address) before the game starts, and that address wins.
 */
export function assetUrl(path: string, base: string = import.meta.env.BASE_URL): string {
  const hosted = (globalThis as { __ISLA_ASSETS__?: Record<string, string> }).__ISLA_ASSETS__?.[path];
  if (typeof hosted === 'string' && hosted) return hosted;
  return `${base.endsWith('/') ? base : `${base}/`}${path}`;
}
