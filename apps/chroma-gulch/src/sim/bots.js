// Bot players. Placeholder brain: votes and idles. Replaced by the full implementation.
import { PHASE } from '../shared/constants.js';

export function installBots(game) {
  game.botThink = (g) => {
    for (const p of g.players.values()) {
      if (!p.bot && !p.autopilot) continue;
      p.inp = { s: 0, mx: 0, mz: 0, yaw: null, b: 0, ax: 0, az: 0 };
      if (g.phase === PHASE.TRAIL && g.sub === 'plan' && !g.state.votes[p.id] && g.subT > 1.5) g.handleAction(p.id, { a: 'dest', nest: g.state.options[0] });
    }
  };
}
