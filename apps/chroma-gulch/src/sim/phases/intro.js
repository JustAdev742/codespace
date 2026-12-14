// The posse gathers in Dusty Fork. Everybody learns their role; one may learn something else.
import { PHASE } from '../../shared/constants.js';
import { runWorld, STILL, debugAction } from './common.js';
import * as Players from '../players.js';

export default {
  enter(game) {
    const w = game.world;
    Players.placeRing(game, game.list(), w.townCamp.x, w.townCamp.z, 3.4);
    for (const p of game.list()) {
      p.seated = true;
      game.emit('role', { role: p.role, cuckoo: p.cuckoo ? 1 : 0, posse: game.players.size }, { to: p.id });
    }
    game.state = { cuckooInPlay: game.priv.cuckooId ? 1 : 0 };
    game.debugSkip = () => game.setPhase(PHASE.TRAIL);
  },
  update(game, dt) {
    runWorld(game, dt, STILL);
    if (game.phaseT >= game.rules.introTime) game.setPhase(PHASE.TRAIL);
  },
  exit(game) { for (const p of game.list()) p.seated = false; },
  actions: {
    dbg: debugAction,
    skipIntro(game, p) {
      // everyone agreeing they have read their card moves things along
      p.introReady = true;
      if (game.list().every((q) => q.introReady || q.bot || !q.connected) && game.phaseT > 3) game.setPhase(PHASE.TRAIL);
    },
  },
};
