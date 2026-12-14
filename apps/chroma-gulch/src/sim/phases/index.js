import { PHASE } from '../../shared/constants.js';
import lobby from './lobby.js';
import intro from './intro.js';
import trail from './trail.js';
import raid from './raid.js';
import showdown from './showdown.js';
import campfire from './campfire.js';
import boss from './boss.js';
import getaway from './getaway.js';
import ending from './ending.js';

export const PHASES = {
  [PHASE.LOBBY]: lobby, [PHASE.INTRO]: intro, [PHASE.TRAIL]: trail, [PHASE.RAID]: raid, [PHASE.SHOWDOWN]: showdown,
  [PHASE.CAMPFIRE]: campfire, [PHASE.BOSS]: boss, [PHASE.GETAWAY]: getaway, [PHASE.ENDING]: ending,
};
