import { KINDS, LOOKS, lookKey, owned, progress } from '../looks/looks.ts';
import type { Deeds, Look, LookItem, LookKind } from '../looks/looks.ts';
import { h } from './dom.ts';
import { lookIcon } from './lookIcons.ts';

export interface LooksHooks {
  /** Shows a look on the figure. What is only tried on is not kept. */
  show(look: Look, kind: LookKind): void;
  wear(kind: LookKind, id: string): void;
  back(): void;
  page(): void;
}

const count = (n: number): string => n.toLocaleString('en-GB');
/** "7 of 10", or nothing for goals that are either done or not. */
export function standing(i: LookItem, d: Deeds): string {
  if (!i.goal || i.goal.of <= 1) return '';
  const u = i.goal.unit ? ` ${i.goal.unit}` : '';
  return `${count(progress(i, d))} of ${count(i.goal.of)}${u}`;
}

/** One postage stamp with the item's picture on it. */
export function stamp(i: LookItem, got: boolean): HTMLElement {
  const img = h('img', { src: lookIcon(i), alt: '', draggable: false });
  return h('span', { class: `postage k-${i.kind}${got ? '' : ' blank'}` }, h('span', { class: 'print' }, img));
}

/** The album and the wardrobe are one page: every look is a stamp, and a stamp that has been earned can be worn. */
export class LooksPage {
  readonly root: HTMLElement;
  kind: LookKind;
  private readonly look: Look;
  private readonly album: readonly string[];
  private readonly deeds: Deeds;
  private readonly hooks: LooksHooks;
  private readonly grid = h('div', { class: 'stamps', role: 'group' });
  private readonly say = h('div', { class: 'about', 'aria-live': 'polite' });
  private picked: LookItem;

  constructor(kind: LookKind, look: Look, album: readonly string[], deeds: Deeds, hooks: LooksHooks) {
    this.kind = kind; this.look = look; this.album = album; this.deeds = deeds; this.hooks = hooks;
    this.picked = this.worn();
    const tabs = h('div', { class: 'folder', role: 'tablist', 'aria-label': 'Kinds of looks' }, ...KINDS.map(([k, name]) => h('button', {
      type: 'button', role: 'tab', id: `look-${k}`, 'aria-selected': String(k === kind), 'aria-controls': 'look-panel', tabIndex: k === kind ? 0 : -1, 'data-first': k === kind, 'data-kind': k,
    }, name)));
    const all = LOOKS.filter((i) => i.goal).length, got = album.length;
    this.root = h('main', { class: 'looks sheet' },
      h('header', {}, h('h1', {}, 'Your look'), h('button', { type: 'button', class: 'card small', onclick: hooks.back }, 'Back')),
      h('p', { class: 'lead' }, got === all ? 'You have earned every one.' : got === 0 ? 'Every stamp is earned by playing. Then it is yours to wear.' : `${got} of ${all} stamps earned.`),
      tabs, h('div', { class: 'album', role: 'tabpanel', id: 'look-panel', 'aria-labelledby': `look-${kind}` }, this.grid), this.say);
    this.fill();
    hooks.show(look, kind);
  }

  private worn(): LookItem { return LOOKS.find((i) => i.kind === this.kind && i.id === this.look[this.kind])!; }

  private fill(): void {
    const items = LOOKS.filter((i) => i.kind === this.kind);
    this.grid.replaceChildren(...items.map((i) => {
      const got = owned(this.album, i), on = this.look[this.kind] === i.id, how = standing(i, this.deeds);
      return h('button', {
        type: 'button', class: `look${on ? ' on' : ''}${i === this.picked ? ' picked' : ''}`, 'aria-pressed': String(on), 'data-look': lookKey(i),
        'aria-label': got ? `${i.name}${on ? ', worn now' : ''}` : `${i.name}, not earned yet. ${i.goal!.text}${how ? `, ${how}` : ''}`, onclick: () => this.pick(i),
      }, stamp(i, got), h('span', { class: 'name' }, i.name));
    }));
    this.about();
  }

  private pick(i: LookItem): void {
    const got = owned(this.album, i);
    this.picked = i;
    if (got) { (this.look as unknown as Record<LookKind, string>)[this.kind] = i.id; this.hooks.wear(this.kind, i.id); }
    this.hooks.show(got ? this.look : { ...this.look, [this.kind]: i.id } as Look, this.kind);
    this.fill();
    (this.grid.querySelector(`[data-look="${lookKey(i)}"]`) as HTMLElement).focus({ preventScroll: true });
  }

  /** What the picked stamp is, and how to come by it. */
  private about(): void {
    const i = this.picked, got = owned(this.album, i), how = standing(i, this.deeds);
    const bar = h('i', { class: 'goal' });
    if (i.goal) bar.style.setProperty('--v', String(progress(i, this.deeds) / i.goal.of));
    this.say.replaceChildren(
      h('strong', {}, i.name),
      h('span', {}, !i.goal ? 'Everybody starts with this one.' : got ? `Earned: ${i.goal.text.charAt(0).toLowerCase()}${i.goal.text.slice(1)}.` : `${i.goal.text} to earn it.`),
      ...(got || !i.goal ? [] : [h('span', { class: 'how-far' }, bar, h('b', {}, how || 'Not yet'))]));
  }
}
