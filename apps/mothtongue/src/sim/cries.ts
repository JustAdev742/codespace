import type { CryId, PartId } from './types.ts';

export interface CryRule {
  id: CryId;
  part: PartId;
  /** Exactly what the one who sees it screams. */
  shout: string;
}

/** The six lies that field had in it, and the four there were in other places. */
export const CRIES: Record<CryId, CryRule> = {
  fire: { id: 'fire', part: 'back', shout: 'She’s on fire!' },
  wings: { id: 'wings', part: 'back', shout: 'It’s got wings!' },
  horns: { id: 'horns', part: 'head', shout: 'Horns!' },
  giant: { id: 'giant', part: 'shadow', shout: 'Look at the size of it!' },
  arms: { id: 'arms', part: 'hands', shout: 'It’s got ten arms!' },
  crows: { id: 'crows', part: 'back', shout: 'He’s all crows!' },
  iron: { id: 'iron', part: 'back', shout: 'He’s made of iron!' },
  ghost: { id: 'ghost', part: 'feet', shout: 'It’s a ghost!' },
  water: { id: 'water', part: 'feet', shout: 'She’s walking on it!' },
  twin: { id: 'twin', part: 'head', shout: 'It’s got two heads!' },
};

export const CRY_IDS = Object.keys(CRIES) as CryId[];

/** How long one person goes on believing one thing. */
export const BELIEF_TIME = 9;
/** Belief jumps to somebody new about this often, if they are near enough to hear it. */
export const BELIEF_JUMP = 0.25;
/** And if it is something that somebody before her was, they have been expecting it since they were six. */
export const KNOWN_FOR_IT = 0.62;
export const EARSHOT = 9.5;
/** The Tongue carries across the whole field. */
export const TONGUE_CARRIES = 30;
/** Hold still for this long after the clank. */
export const HOLD = 0.6;
/** And how long, once somebody who has done it for a living has shown her how. */
export const QUICKER = 0.42;
export const SWING = 0.16;
/** After a legend has worn off, everybody feels foolish for a moment, and no knots tie themselves. */
export const SHY = 3.4;

/** How much of a legend this many believers make: a flicker, solid, magnificent. */
export function might(believers: number): number {
  const steps = [0, 0.14, 0.24, 0.38, 0.52, 0.62, 0.71, 0.8, 0.88, 0.95, 1];
  if (believers >= 10) return 1 + Math.min(0.1, (believers - 10) * 0.03);
  const i = Math.floor(believers);
  const a = steps[i] ?? 0;
  const b = steps[i + 1] ?? 1;
  return a + (b - a) * (believers - i);
}
