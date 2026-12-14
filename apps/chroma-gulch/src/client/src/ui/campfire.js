// Campfire screens: the count, the vote and the would-you-rather poll.
import { h, show } from './dom.js';

export function buildCampfire(ui) {
  const el = h('div.campui', { hidden: true });
  let active = false;
  return {
    el,
    get wantsMouse() { return active; },
    setActive(on) { active = on; show(el, on); },
    hide() { active = false; show(el, false); },
    update() {},
    onEvent() {},
  };
}
