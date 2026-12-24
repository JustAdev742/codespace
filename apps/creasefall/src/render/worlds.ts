import { Group, Vector3 } from 'three/webgpu';
import { buildIsland } from '../sim/island/island.ts';
import { LIGHTHOUSE } from '../sim/island/plan.ts';
import type { Sim } from '../sim/sim.ts';
import type { Level } from '../sim/types.ts';
import { buildYard } from '../sim/yard.ts';
import { makeIslandScene } from './islandScene.ts';
import type { PaperWorld } from './paper.ts';
import type { GrassField, Undergrowth } from './plants.ts';
import { Scorch } from './scorch.ts';
import { Backdrop } from './sky.ts';
import type { Setting } from './sky.ts';
import { TitleLetters } from './title.ts';
import type { LetterPlace } from './title.ts';
import { makeYardScene } from './yardScene.ts';

/** Where the title screen looks from, and which way the letters stand there. */
interface TitleView { camera: Vector3; look: Vector3; letters: LetterPlace }

/** One of the two places the game is played in, drawn once and kept for every visit. */
export interface World {
  setting: Setting;
  level: Level;
  group: Group;
  scorch: Scorch;
  backdrop: Backdrop;
  /** Only the island is large enough to need its grass laid down around the player. */
  grass: GrassField | null;
  undergrowth: Undergrowth | null;
  /** Thickness of the air, one over metres. */
  air: number;
  letters: TitleLetters | null;
  title: TitleView | null;
}

export const levelFor = (setting: Setting): Level => (setting === 'island' ? buildIsland() : buildYard());

const LAGOON: TitleView = {
  camera: new Vector3(LIGHTHOUSE.x + 24.5, 9.4, LIGHTHOUSE.z + 64),
  look: new Vector3(LIGHTHOUSE.x + 19.5, 4.2, LIGHTHOUSE.z + 30),
  letters: { x: LIGHTHOUSE.x + 21, y: 0.1, z: LIGHTHOUSE.z + 33.5, yaw: 0.12, scale: 1.5 },
};

export function makeWorld(setting: Setting, level: Level, paper: PaperWorld, sim: Sim): World {
  const group = new Group(), backdrop = new Backdrop(paper, setting);
  group.add(backdrop.group);
  if (setting === 'yard') {
    const scorch = new Scorch(sim.fire);
    group.add(makeYardScene(level, paper, scorch));
    return { setting, level, group, scorch, backdrop, grass: null, undergrowth: null, air: 0.0021, letters: null, title: null };
  }
  const { group: land, grass, undergrowth, scorch } = makeIslandScene(level, paper, sim.fire), letters = new TitleLetters(paper, LAGOON.letters);
  group.add(land, letters.group);
  return { setting, level, group, scorch, backdrop, grass, undergrowth, air: 0.00115, letters, title: LAGOON };
}
