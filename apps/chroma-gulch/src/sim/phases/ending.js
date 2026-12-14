// The session is over: hold on the result, then return everyone to the lobby.
import { runWorld, STILL } from './common.js';
export default {
  enter(game) { game.state = { result: game.result, hold: game.opts.endingTime ?? 45 }; game.debugSkip = () => game.backToLobby(); },
  update(game, dt) {
    runWorld(game, dt, STILL);
    if (game.phaseT > (game.opts.endingTime ?? 45)) game.backToLobby();
  },
  actions: { again(game, p) { p.again = true; if (game.list().every((q) => q.again || q.bot || !q.connected)) game.backToLobby(); } },
};
