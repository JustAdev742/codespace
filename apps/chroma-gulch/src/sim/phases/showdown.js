// placeholder - replaced by the real phase
import { PHASE } from '../../shared/constants.js';
import { runWorld, FREE, debugAction } from './common.js';
export default {
  enter(game) { game.debugSkip = () => { game.phaseT = 1e9; }; },
  update(game, dt) { runWorld(game, dt, FREE); },
  actions: { dbg: debugAction },
};
