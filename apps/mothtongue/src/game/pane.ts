// What one of the people playing can see: where they are looking from, the stitched picture that only they are holding,
// and what has been taken out of their way. There is only one scarecrow, and it may be in front of one of them and
// nowhere near the other; so how much of it there is has to be put away for each of them, and got out again.

import * as THREE from 'three';
import type { Hoop } from '../render/hoop.ts';
import { GOLD_LAYER, ONLY } from '../render/set.ts';

/** How much of something isn't there. */
export interface Worn {
  value: number;
}

/** How long anything that has got out of the way stays there after it need not, in seconds. */
export const AWAY_FOR = 0.7;

export class Pane {
  readonly cam = new THREE.PerspectiveCamera(52, 16 / 9, 0.1, 500);
  /** Whichever hero this is the back of. */
  readonly who: 0 | 1;
  hoop!: Hoop;
  /** Where she was in the last picture of her: nothing may come between that and the camera. */
  readonly her = new THREE.Vector3();
  /** Whether everybody who ought to be out of the way already is. */
  settled = true;
  /** How far we have been walked into by a giant. */
  swallowed = 0;
  /** How long each of the things that could be in the way has been out of it. */
  readonly clearFor: number[];
  /** How much of each hero there isn't, from here: whoever is backed up against the glass thins out. */
  readonly thin: number[] = [0, 0];
  /** What is sharp, how far beyond it, and how near. */
  focus = 6;
  deep = 1;
  soft = 2.16;
  private readonly kept = new Map<Worn, number>();

  constructor(who: 0 | 1, things: number) {
    this.who = who;
    this.clearFor = Array.from({ length: things }, () => AWAY_FOR);
    this.cam.layers.enable(GOLD_LAYER);
    this.cam.layers.enable(ONLY[who]);
  }

  /** Puts away how much there is of everything, for this one. */
  keep(all: Iterable<Worn>): void {
    for (const u of all) this.kept.set(u, u.value);
  }

  /** And gets it out again. */
  lend(all: Iterable<Worn>): void {
    for (const u of all) u.value = this.kept.get(u) ?? u.value;
  }
}
