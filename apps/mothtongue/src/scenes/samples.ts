// A sampler: every letter, and what people's words look like on cloth.  ?scene=samples

import { stepsOf, type SungLine } from '../audio/chorus.ts';
import { SONG, SONG_FIRST, SONG_LAST } from '../sim/words/town.ts';
import { staveOf } from '../ui/captions.ts';
import { INDIGO, PALE, RED, bead, stave, tape } from '../ui/sewn.ts';
import { wrapLines } from '../ui/font.ts';

export function samples(): void {
  document.body.style.cssText = 'background:#1b2036;padding:20px;overflow:auto;display:block';
  const px = devicePixelRatio;
  const put = (e: HTMLElement): void => {
    e.style.display = 'inline-block';
    e.style.margin = '6px';
    document.body.append(e);
  };
  put(tape(['ABCDEFGHIJKLM', 'NOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz', '0123456789 .,!?’‘“”-–—…:;()/&+△×'], { size: 30 }, px, 4));
  for (const t of ['You go first.', 'She’s *on fire!*', 'We could all go at once. After you.', 'My mother said there’d be pay.', 'It’s only a *man* in a *coat!*', 'I don’t like hitting people. They go down so *sudden*.']) put(tape(wrapLines(t, 260), { size: 15 }, px, t.length));
  put(tape(['She’s *on fire!*'], { size: 30, thread: RED }, px, 9));
  put(tape(['Begin'], { size: 26, thread: PALE, cloth: INDIGO }, px, 7));
  const line = (text: string, thing: SungLine['thing'], half: 0 | 1, last: boolean, mood: SungLine['mood']): SungLine => ({ text, thing, half, last, mood });
  for (const [i, l] of [line(SONG_FIRST[0], null, 0, false, 'plain'), line(SONG.goat[0], 'goat', 0, false, 'sour'), line(SONG.bull[1], 'bull', 1, false, 'sweet'), line(SONG.crows[0], 'crows', 0, false, 'sour'), line(SONG_LAST[1], null, 1, true, 'plain')].entries()) {
    const size = i === 3 ? 13 : 17;
    const s = stave(staveOf(l), size, i === 2 ? 300 : 900, px, i * 7 + 3);
    const box = document.createElement('div');
    box.style.position = 'relative';
    box.append(s.el);
    for (const [k, p] of [s.start, ...s.spots].entries()) {
      const b = bead(size * 0.62, px);
      b.style.cssText += `;position:absolute;left:${p.x}px;top:${p.y}px;transform:translate(-50%,-50%);opacity:${k === stepsOf(l).findIndex((q) => q.slot === 3) + 1 ? 1 : 0.18}`;
      box.append(b);
    }
    put(box);
  }
  document.title = 'ready samples';
}
