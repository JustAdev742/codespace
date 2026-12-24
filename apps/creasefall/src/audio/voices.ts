/** How many sounds play at once, and which ones give way. */
const MOST = 44, MOST_IMPORTANT = 72;
/** Beyond this a sound is part of the distance. Those share a few voices, so a battle far away never drowns the steps behind you. */
const DISTANT = 60, MOST_DISTANT = 12;
/** Below this nobody could tell whether it played. */
const FAINT = 0.015;
export const ROLLOFF = 1.15;

export type Place = 'near' | 'distant';

export class Voices {
  private near = 0;
  private distant = 0;

  get count(): number { return this.near + this.distant; }

  /**
   * Whether a sound gets a voice, and of which sort: `far` metres away, at full level up to `full` metres. `gain` is its
   * own level. Null means it is left out.
   */
  take(far: number, full: number, gain: number, important: boolean): Place | null {
    const loud = gain * (full / (full + ROLLOFF * Math.max(0, far - full)));
    if (loud < FAINT) return null;
    if (far > DISTANT) {
      if (this.distant >= MOST_DISTANT) return null;
      this.distant++;
      return 'distant';
    }
    if (this.near >= (important ? MOST_IMPORTANT : MOST)) return null;
    this.near++;
    return 'near';
  }

  free(place: Place): void { if (place === 'near') this.near--; else this.distant--; }
}
