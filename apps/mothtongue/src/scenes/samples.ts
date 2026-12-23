// A sampler: every letter, and what people's words look like on cloth.  ?scene=samples

import { INDIGO, PALE, RED, tape } from '../ui/sewn.ts';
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
  document.title = 'ready samples';
}
