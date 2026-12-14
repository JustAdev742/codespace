// Player settings: defaults, persistence and URL overrides (used by tests and shared links).
const KEY = 'chroma-gulch.settings.v1';
export const DEFAULTS = {
  name: '', quality: 'medium', fov: 58, sensitivity: 1, invertY: false, dynamicRes: true,
  master: 0.8, music: 0.6, sfx: 0.9, ambience: 0.7,
  shake: true, reduceMotion: false, bigText: false, camoAssist: true, holdToggle: false, showFps: false, tips: true,
};
export function loadSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { s = {}; }
  const out = { ...DEFAULTS, ...s };
  const q = new URLSearchParams(location.search);
  if (q.get('q')) out.quality = q.get('q');
  if (q.get('name')) out.name = q.get('name').slice(0, 16);
  if (q.get('fps')) out.showFps = true;
  if (q.get('mute')) { out.master = 0; }
  return out;
}
export function saveSettings(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: settings last for the session */ }
}
export const query = () => new URLSearchParams(location.search);
