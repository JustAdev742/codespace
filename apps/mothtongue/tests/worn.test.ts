// "Every habit has to show on the body", and not only to people who can tell green from gold.
import { expect, test } from 'vitest';
import { arms, crowCloak, flames, giant, wings } from '../src/render/forms.ts';
import { dance, dead, frost, gold, green, honest, nightfall, pinch, rain, tail, turnip, wolf } from '../src/render/more.ts';
import { mist, otherHead, plates } from '../src/render/others.ts';
import { bull, church, goat, grip, hooves, hot, king, river, strides, unseen } from '../src/render/pieces.ts';
import type { Pattern } from '../src/render/stitch.ts';
import { run, type Puppet } from '../src/sculpt/jobs.ts';
import { extent } from '../src/sim/sayings.ts';
import { THINGS, type ThingId } from '../src/sim/tale.ts';

const made = run({ kind: 'hero' }) as Puppet;
const her = { skin: made.skin, shade: made.shade, rest: made.rest.joint, seam: made.seam };
const it: Record<ThingId, () => unknown> = {
  goat, bull, king, turnip, honest, arms, wings, church, tail, rain, river, dead, wolf,
  twin: () => otherHead(her.skin), grip: () => grip(her.rest), hot: () => hot(her.skin, her.rest), green: () => green(her.skin, her.rest),
  gold: () => gold(her.skin, her.rest), pinch: () => pinch(her.rest), fire: flames, iron: () => plates(her.skin, her.rest),
  strides: () => strides(her.rest), hooves: () => hooves(her.rest), ghost: mist, frost: () => frost(her.rest), dance: () => dance(her.rest),
  giant: () => giant(her.skin, her.skin, her.rest, her.seam), crows: crowCloak, unseen: () => unseen(her.shade, her.rest), night: nightfall,
};

/** How much thread there is on it of each sort: anybody's, somebody else's, and the sort that only comes out with a good word. */
function thread(thing: ThingId): { count: number; good: number; lent: number; gilt: number } {
  const made = it[thing]() as Pattern & { pattern?: Pattern };
  const p = made.pattern ?? made;
  let [all, theirs, gold, good] = [0, 0, 0, 0];
  for (let i = 0; i < p.count; i++) {
    const at = i * 4;
    const kind = Math.floor(p.nor[at + 3] as number) % 4;
    const much = (p.pos[at + 3] as number) * Math.hypot(p.dir[at] as number, p.dir[at + 1] as number, p.dir[at + 2] as number);
    if (kind >= 2) (good++, (gold += much));
    else all += much;
    if (kind === 1) theirs += much;
  }
  return { count: p.count, good, lent: theirs / all, gilt: gold / all };
}

test('every one of the thirty has edging put by for a good word, and thread for somebody else’s', () => {
  const short: string[] = [];
  for (const thing of THINGS) {
    const t = thread(thing);
    if (t.good < 40 || t.gilt < 0.012) short.push(`${thing}: a good word hardly shows (${t.good} stitches, ${(t.gilt * 100).toFixed(1)}%)`);
    if (t.lent < 0.25 || t.lent > 0.65) short.push(`${thing}: ${(t.lent * 100).toFixed(0)}% of it is somebody else’s`);
  }
  expect(short).toEqual([]);
});

test('and when it grows, it grows', () => {
  for (const thing of THINGS) {
    const of = [1, 2, 3, 4].map((size) => extent({ thing, size } as Parameters<typeof extent>[0]));
    if (of[0]) for (let i = 1; i < 4; i++) expect((of[i] as readonly number[])[0], `${thing} at ${i + 1}`).toBeGreaterThan((of[i - 1] as readonly number[])[0] as number);
  }
});
