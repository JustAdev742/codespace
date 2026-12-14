// Waiting room. The server layer handles joining; here players pick a chameleon and ready up.
import { ROLES } from '../../shared/constants.js';

export default {
  update() {},
  actions: {
    role(game, p, m) {
      if (!ROLES.includes(m.role)) return false;
      p.role = m.role; game.rosterDirty = true;
    },
    ready(game, p, m) { p.ready = !!m.on; game.rosterDirty = true; },
  },
};
