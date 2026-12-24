import { BALANCE, DT } from '../config/balance.ts';
import { clamp01, hypot } from '../core/math.ts';
import { Vector3 } from 'three/webgpu';
import type { PerspectiveCamera } from 'three/webgpu';
import type { Side, Show } from '../replay/show.ts';
import { tally } from '../replay/show.ts';
import { Flag, Slot, Style, h } from './dom.ts';

const v = new Vector3();

export interface ReplayText {
  title: string;
  /** What the lead says after the names: the weapon, and from where. */
  how: string;
  /** Written beside the two of them in the picture. */
  target: string;
  by: string;
  /** What the buttons for the two sides say. */
  sides: Record<Side, string>;
}

/**
 * The strip under a replay: a ruler of the last five seconds with a notch for every hit, what the target
 * had left, and who and what it was. The two names float beside the people they belong to.
 */
export class ReplaySheet {
  readonly root: HTMLElement;
  private readonly show: Show;
  private readonly needle: Style;
  private readonly health: Style; private readonly laminate: Style;
  private readonly healthNum: Slot; private readonly laminateNum: Slot; private readonly time: Slot;
  private readonly tags: Array<{ el: HTMLElement; at: Style; on: Flag; far: Slot; id: number }> = [];
  private readonly turnLabel: Slot;
  private readonly turn: HTMLButtonElement;
  private readonly slow: Flag;
  private readonly notches: Array<{ tick: number; flag: Flag }> = [];
  private readonly text: ReplayText;

  constructor(show: Show, text: ReplayText, go: { skip(): void; turn(): void }) {
    this.show = show; this.text = text;
    const span = show.to - show.from, x = (tick: number): string => `${((tick - show.from) / span) * 100}%`;
    const strip = h('div', { class: 'reel' }), needle = h('i', { class: 'needle' });
    for (let s = 0; show.cue - s / DT >= show.from; s++) {
      const mark = h('span', { class: 'second' }, s === 0 ? 'Last hit' : `${s} s`);
      mark.style.left = x(show.cue - s / DT);
      strip.append(mark);
    }
    // Pellets of one shot make one notch.
    const blows = new Map<number, { amount: number; by: number }>();
    for (const t of show.hits) { const b = blows.get(t.tick); if (b) b.amount += t.amount; else blows.set(t.tick, { amount: t.amount, by: t.by }); }
    for (const [tick, { amount, by }] of blows) {
      const n = h('b', { class: `notch${by === show.by?.id ? '' : ' other'}` });
      n.style.left = x(tick); n.style.setProperty('--h', String(0.35 + 0.65 * clamp01(amount / 60)));
      strip.append(n);
      this.notches.push({ tick, flag: new Flag(n, 'struck') });
    }
    strip.append(needle);
    this.needle = new Style(needle);
    const hp = h('i', { class: 'left-health' }), lam = h('i', { class: 'left-laminate' }), hpNum = h('b'), lamNum = h('b', { class: 'lam' }), time = h('span', { class: 'when' });
    this.health = new Style(hp); this.laminate = new Style(lam); this.healthNum = new Slot(hpNum); this.laminateNum = new Slot(lamNum); this.time = new Slot(time);
    const label = h('span'), turn = h('button', { type: 'button', class: 'card', onclick: go.turn }, label);
    this.turn = turn; this.turnLabel = new Slot(label);
    turn.hidden = show.by === null;
    const sum = show.by ? tally(show.hits, show.by.id) : null;
    const sheet = h('div', { class: 'reel-sheet sheet' },
      h('div', { class: 'reel-head' },
        h('div', {}, h('h1', {}, text.title), h('p', {}, [text.how, sum].filter(Boolean).join('. '))),
        h('div', { class: 'had', role: 'img', 'aria-label': 'Laminate and health at this moment' }, h('div', { class: 'bar' }, lam), lamNum, h('div', { class: 'bar' }, hp), hpNum)),
      strip);
    this.root = h('main', { class: 'replay', 'aria-label': 'Replay' },
      h('div', { class: 'bars', 'aria-hidden': 'true' }), time, sheet,
      h('nav', { 'aria-label': 'Replay' }, h('button', { type: 'button', class: 'card main', 'data-first': true, onclick: go.skip }, 'Skip'), turn));
    this.slow = new Flag(this.root, 'slow');
    for (const [f, name, cls] of [[show.target, text.target, 'mine'], [show.by, text.by, 'theirs']] as const) {
      if (!f) continue;
      const far = h('small'), el = h('div', { class: `who ${cls}`, 'aria-hidden': 'true' }, h('b', {}, name), far);
      this.root.append(el);
      this.tags.push({ el, at: new Style(el), on: new Flag(el, 'on'), far: new Slot(far), id: f.id });
    }
  }

  update(camera: PerspectiveCamera, width: number, height: number): void {
    const { show } = this, f = show.target, t = show.stage.tick - 1 + show.alpha;
    this.needle.set('left', `${(((t - show.from) / (show.to - show.from)) * 100).toFixed(2)}%`);
    this.health.set('--v', (f.health / BALANCE.body.maxHealth).toFixed(3));
    this.laminate.set('--v', (f.laminate / BALANCE.body.maxLaminate).toFixed(3));
    this.healthNum.set(String(Math.ceil(f.health))); this.laminateNum.set(String(Math.ceil(f.laminate)));
    this.time.set(show.left > 0.05 ? `${show.left.toFixed(1)} s before` : 'The last hit');
    this.slow.set(show.speed < 0.7);
    this.turn.hidden = show.by === null;
    this.turnLabel.set(this.text.sides[show.side === 'theirs' ? 'mine' : 'theirs']);
    for (const n of this.notches) n.flag.set(show.stage.tick >= n.tick);
    for (const tag of this.tags) {
      const who = show.stage.fighter(tag.id)!;
      // Nobody needs a name on the shoulder they are looking over.
      const own = (show.side === 'theirs') === (tag.id === show.by?.id);
      v.set(who.prevPos.x + (who.pos.x - who.prevPos.x) * show.alpha, who.prevPos.y + (who.pos.y - who.prevPos.y) * show.alpha + (who.alive ? 2.25 : 0.9), who.prevPos.z + (who.pos.z - who.prevPos.z) * show.alpha);
      const d = show.by ? hypot(show.by.pos.x - f.pos.x, show.by.pos.y - f.pos.y, show.by.pos.z - f.pos.z) : 0;
      v.project(camera);
      const on = !own && !who.away && v.z < 1 && Math.abs(v.x) < 0.96 && v.y < 0.93 && v.y > -0.6;
      tag.on.set(on);
      if (!on) continue;
      tag.at.set('transform', `translate(${(((v.x + 1) / 2) * width).toFixed(1)}px, ${(((1 - v.y) / 2) * height).toFixed(1)}px)`);
      tag.far.set(d > 0 ? `${Math.max(1, Math.round(d))} m` : '');
    }
  }
}
