/**
 * The jobs the player can take in single-player, written as scripts for the mission runner.
 * Each stop stands where the catalogue's checkpoint is (src/shared/services/catalogMissions.ts),
 * which the server checks online and the payout reads; the script adds who gives the job, what
 * is said and the objective lines. Names and story are invented for Isla Santos.
 */
import { catalog } from '../../../shared/services/catalog';
import type { PersonSpec } from '../../people/person';
import type { MissionScript, Stop } from './runner';

/** A stop at a catalogue checkpoint. */
function at(missionId: string, index: number, rest: Omit<Stop, 'x' | 'z' | 'label'> & { label?: string }): Stop {
  const cp = catalog.mission(missionId)?.checkpoints[index];
  if (!cp) throw new Error(`${missionId} has no checkpoint ${index}`);
  return { x: cp.position[0], z: cp.position[1], label: rest.label ?? cp.label, ...rest };
}

/**
 * The people of Paper Trail, dressed from the people kit (public/models/humans/kit.json): a
 * fixer in a suit, a thin young bank clerk in a suit and tie, an older launderer in overalls.
 */
const MARISOL: PersonSpec = {
  sex: 'f', age: 44, weight: 0.02, muscle: 0.15, shape: [0.18, 0.17, 0.65], skin: 'middle-caucasian-f', skinTint: '#e3d5c7', eyes: 'brown', height: 1.01,
  wear: [{ id: 'curled-bob', colour: '#16110e' }, { id: 'brows-2', colour: '#0d0a08' }, { id: 'lashes-2', colour: '#1a1410' }, { id: 'eyes' }, { id: 'f-suit' }, { id: 'oxfords' }],
};
const TEDDY: PersonSpec = {
  sex: 'm', age: 31, weight: -0.45, muscle: 0.05, shape: [0.03, 0.02, 0.95], skin: 'young-caucasian-m', skinTint: '#fbf4ee', eyes: 'blue', height: 0.99,
  wear: [{ id: 'short-2', colour: '#6b4a2e' }, { id: 'brows-1', colour: '#5b3f27' }, { id: 'lashes-1', colour: '#1a1410' }, { id: 'eyes' }, { id: 'm-suit-tie' }, { id: 'oxfords' }],
};
const RAY: PersonSpec = {
  sex: 'm', age: 58, weight: 0.55, muscle: 0.2, shape: [0.88, 0.02, 0.1], skin: 'old-african-m', skinTint: '#f3ece6', eyes: 'brown', height: 1.0,
  wear: [{ id: 'short-1', colour: '#8d8a85' }, { id: 'brows-6', colour: '#54524f' }, { id: 'lashes-1', colour: '#1a1410' }, { id: 'eyes' }, { id: 'm-overalls' }, { id: 'boots' }],
};

export const PAPER_TRAIL: MissionScript = {
  id: 'mission:paper_trail',
  title: 'Paper Trail',
  // Marisol Vega's office: the lobby door of the tower on Saltillo Ave, 16 m from the spawn.
  start: { x: 172.5, z: -245.2, label: 'Marisol Vega' },
  // Beside her lobby door (the tower is south of the pavement, its door faces the street),
  // looking across the pavement at the marker to her north-west.
  giver: { name: 'Marisol', x: 174.4, z: -244.4, heading: -1.1, spec: MARISOL },
  brief: [
    ['Marisol', "A clerk at Pacific Trust owes me a favour. He's leaving a ledger out back, at the loading bay.", 5],
    ['Marisol', "Take it to Suds & Sons in Mission Row. Don't open it, and don't hang about.", 4.5],
  ],
  stops: [
    at('mission:paper_trail', 0, {
      radius: 4,
      stop: true,
      objective: 'Go to the *Pacific Trust* loading bay.',
      // On the apron between the bank and 13th St, facing the street he is watching.
      who: { name: 'Teddy', x: -180, z: 309.8, heading: Math.PI, spec: TEDDY },
      arrive: [
        ['Teddy', "Take it, take it. I was never here, okay?", 3.5],
        ['Marisol', 'Security is pulling the camera footage. Move.', 3],
      ],
    }),
    at('mission:paper_trail', 1, {
      radius: 4,
      stop: true,
      objective: 'Take the ledger to *Suds & Sons* in Mission Row.',
      // In his doorway, looking out at Mission Avenue.
      who: { name: 'Ray', x: 1329.1, z: 1491.9, heading: (3 * Math.PI) / 2, spec: RAY },
      arrive: [['Ray', 'Dryer number four. And you were never here either.', 3.5]],
    }),
  ],
};

/** Every job, in the order the map lists them. */
export const JOBS: readonly MissionScript[] = [PAPER_TRAIL];
