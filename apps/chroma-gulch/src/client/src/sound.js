// The one place the game reaches the audio engine. If audio fails to start (no device,
// blocked context) the game carries on silent rather than breaking.
const noop = () => {};
function silent() {
  return { ready: false, unlock: noop, setVolumes: noop, setListener: noop, play: noop, loop: noop, stopLoop: noop, setMusic: noop, setMusicParam: noop, setAmbience: noop, setSlowMo: noop, duck: noop, update: noop, suspend: noop, resume: noop, stats: () => ({ voices: 0, loops: 0 }) };
}
export function createSound(settings, factory) {
  if (!factory) return silent();
  try { return factory(settings); } catch (err) { console.warn('audio unavailable', err); return silent(); }
}
