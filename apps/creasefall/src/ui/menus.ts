import { SKILLS } from '../config/balance.ts';
import type { Difficulty } from '../config/balance.ts';
import type { Input } from '../input/input.ts';
import { ACTIONS, DEFAULT_BINDINGS, DEFAULT_SETTINGS, inputName, rebind, saveRecords, saveSettings } from '../game/settings.ts';
import type { Action, Records, Settings } from '../game/settings.ts';
import { touchPossible } from '../input/touch.ts';
import { ACCENTS } from '../render/palette.ts';
import { KINDS } from '../looks/looks.ts';
import type { Look, LookKind } from '../looks/looks.ts';
import { LooksPage, stamp, standing } from './looksPage.ts';
import { h } from './dom.ts';
import { clock } from './hud.ts';
import { ordinal } from './result.ts';
import type { Result } from './result.ts';

export interface MenuHooks {
  match(): void;
  yard(): void;
  resume(): void;
  /** Ends the replay, and shows it once more. */
  skip(): void;
  again(): void;
  quit(): void;
  resetLessons(): void;
  changed(key: keyof Settings): void;
  /** Shows a look on the figure beside the album, or puts away the figure. */
  fit(look: Look | null, kind: LookKind): void;
  /** Turns that figure, in pixels of a drag. */
  spin(by: number): void;
  /** The map as it is now, or null where there is none. */
  map(): HTMLElement | null;
  sound(kind: 'move' | 'press' | 'page'): void;
}

type Page = 'title' | 'pause' | 'settings' | 'looks' | 'replay' | 'result';
type Tab = 'Controls' | 'Touch' | 'Aiming' | 'Sound' | 'Picture' | 'Comfort';
const TABS: readonly Tab[] = ['Controls', ...(touchPossible() ? ['Touch' as const] : []), 'Aiming', 'Sound', 'Picture', 'Comfort'];

const i2 = (r: Result): string => { const i = r.stamps[0]!, t = i.goal!.text; return `“${t}”`; };

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select';

/** Title, pause and settings. Plain, focusable HTML: mouse, keyboard and gamepad all drive the same controls. */
export class Menus {
  readonly root = h('div', { class: 'menus' });
  page: Page | null = null;
  result: Result | null = null;
  replay: HTMLElement | null = null;
  private from: Exclude<Page, 'settings' | 'looks'> = 'title';
  private kind: LookKind = 'paper';
  private tab: Tab = 'Controls';
  private readonly s: Settings;
  private readonly records: Records;
  private readonly input: Input;
  private readonly hooks: MenuHooks;

  constructor(settings: Settings, records: Records, input: Input, hooks: MenuHooks) {
    this.s = settings; this.records = records; this.input = input; this.hooks = hooks;
    this.root.addEventListener('keydown', (ev) => { this.root.classList.add('by-keys'); this.key(ev); });
    this.root.addEventListener('pointermove', () => this.root.classList.remove('by-keys'));
    // Beside the album a drag turns the figure round.
    this.root.addEventListener('pointerdown', (ev) => { if (this.page === 'looks' && ev.target === this.root) this.root.setPointerCapture(ev.pointerId); });
    this.root.addEventListener('pointermove', (ev) => { if (this.page === 'looks' && this.root.hasPointerCapture(ev.pointerId)) hooks.spin(ev.movementX); });
    this.root.addEventListener('pointerover', (ev) => { if ((ev.target as Element).closest?.('button')) hooks.sound('move'); });
    this.root.addEventListener('click', (ev) => { if ((ev.target as Element).closest?.('button')) hooks.sound('press'); });
  }

  open(page: Page): void {
    if (page !== 'settings' && page !== 'looks') this.from = page;
    if (this.page === 'looks' && page !== 'looks') this.hooks.fit(null, this.kind);
    this.page = page;
    this.root.dataset.page = page;
    this.root.replaceChildren(page === 'title' ? this.title() : page === 'pause' ? this.pause() : page === 'result' ? this.outcome(this.result!) : page === 'replay' ? this.replay! : page === 'looks' ? this.looks() : this.settings());
    this.root.hidden = false;
    (this.root.querySelector('[data-first]') as HTMLElement | null)?.focus({ preventScroll: true });
  }

  close(): void {
    this.input.capture = null;
    this.page = null;
    this.root.hidden = true;
    this.root.replaceChildren();
  }

  /** One step back: settings to where they were opened from, pause to the game. */
  back(): void {
    if (this.page === 'settings' || this.page === 'looks') { this.hooks.sound('page'); this.open(this.from); } else if (this.page === 'pause') this.hooks.resume(); else if (this.page === 'replay') this.hooks.skip();
  }

  private button(label: string, act: () => void, extra: Record<string, unknown> = {}): HTMLButtonElement {
    return h('button', { type: 'button', class: 'card', onclick: act, ...extra }, label);
  }

  goLooks = (): void => { this.hooks.sound('page'); this.open('looks'); };

  /** The share of the picture, from the left, that the open sheet lies over. A sheet across nearly all of it does not count. */
  taken(): number {
    const sheet = this.root.querySelector<HTMLElement>('.sheet'), k = sheet ? (sheet.offsetLeft + sheet.offsetWidth) / Math.max(1, this.root.offsetWidth) : 0;
    return k > 0.8 ? 0 : k;
  }

  private looks(): HTMLElement {
    const r = this.records, page = new LooksPage(this.kind, r.look, r.album, r, {
      show: (look, kind) => this.hooks.fit(look, kind), wear: () => saveRecords(r), back: () => this.back(), page: () => this.hooks.sound('page'),
    });
    page.root.addEventListener('click', (ev) => {
      const k = (ev.target as Element).closest<HTMLElement>('[data-kind]')?.dataset.kind as LookKind | undefined;
      if (k && k !== this.kind) { this.kind = k; this.open('looks'); }
    });
    return page.root;
  }

  private goSettings = (): void => { this.hooks.sound('page'); this.open('settings'); };

  private title(): HTMLElement {
    const r = this.records, bests = h('dl', { class: 'bests' });
    const add = (k: string, v: string): void => { bests.append(h('dt', {}, k), h('dd', {}, v)); };
    if (r.matches > 0) {
      add('Matches won', `${r.wins} of ${r.matches}`);
      if (r.wins === 0) add('Best place', ordinal(r.best));
      if (r.defeats > 0) add('Most others unfolded', String(r.defeats));
    }
    if (r.drill > 0) add('Best ring drill', String(r.drill));
    if (r.course > 0) add('Best course', clock(r.course));
    if (r.climb > 0) add('Best climb', clock(r.climb));
    return h('main', { class: 'title' },
      h('h1', { class: 'sr' }, 'Creasefall'),
      h('nav', { 'aria-label': 'Main menu' },
        this.button('Launch a match', this.hooks.match, { class: 'card main', 'data-first': true }),
        this.skills(),
        h('div', { class: 'pair' }, this.button('Practice yard', this.hooks.yard), this.button('Your look', this.goLooks), this.button('Settings', this.goSettings))),
      bests.childElementCount ? bests : null);
  }

  /** How good the others are. It changes their eyes and judgement, never what they can take. */
  private skills(): HTMLElement {
    const note = h('p', { class: 'skill-note', 'aria-live': 'polite' }, SKILLS[this.s.difficulty].note);
    const group = h('div', { class: 'skills', role: 'group', 'aria-label': 'How good the others are' });
    for (const id of Object.keys(SKILLS) as Difficulty[]) {
      const b = h('button', { type: 'button', class: 'skill', 'aria-pressed': String(id === this.s.difficulty) }, SKILLS[id].name);
      b.addEventListener('click', () => {
        this.s.difficulty = id;
        this.commit('difficulty');
        note.textContent = SKILLS[id].note;
        for (const o of group.children) o.setAttribute('aria-pressed', String(o === b));
      });
      group.append(b);
    }
    return h('div', { class: 'skill-row' }, group, note);
  }

  private pause(): HTMLElement {
    const map = this.hooks.map();
    return h('main', { class: `pause sheet${map ? ' with-map' : ''}` },
      h('div', {},
        h('h1', {}, 'Paused'),
        h('nav', { 'aria-label': 'Pause menu' },
          this.button('Resume', this.hooks.resume, { class: 'card main', 'data-first': true }),
          this.button('Settings', this.goSettings),
          this.button('Show the lessons again', () => { this.hooks.resetLessons(); this.hooks.resume(); }),
          this.button(map ? 'Leave the match' : 'Leave the yard', this.hooks.quit))),
      map);
  }

  /** What happened, why, and the way straight back in. */
  private outcome(r: Result): HTMLElement {
    const list = (facts: ReadonlyArray<readonly [string, string]>, cls: string): HTMLElement => h('dl', { class: cls }, ...facts.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
    const again = r.replay ? this.button(r.won ? 'Watch the last one' : 'Watch it again', this.hooks.again, { class: 'card small again' }) : null;
    return h('main', { class: `result sheet${r.won ? ' won' : ''}` }, h('div', { class: 'story' },
      h('h1', {}, r.won ? 'The last one folded' : r.place === 1 ? 'Nobody is left' : `You came ${ordinal(r.place)}`),
      h('p', { class: 'lead' }, r.won ? `You outlasted all ${r.of - 1} of them.` : r.place === 1 ? 'You and the last of the others went in the same instant.' : `Out of ${r.of}. ${r.skill} opponents.`),
      h('div', { class: 'half' },
        r.won ? null : h('section', { class: 'last-words' }, h('p', { class: 'by' }, 'Unfolded by ', h('strong', {}, r.who)), list(r.facts, 'facts'), again),
        r.won && again ? h('p', {}, again) : null),
      h('div', { class: 'half' }, r.bests.length ? h('p', { class: 'stamp' }, r.bests.join('. ')) : null,
        list(r.stats, 'stats'),
        this.earned(r))),
      h('nav', { 'aria-label': 'After the match' },
        this.button('Play again', this.hooks.match, { class: 'card main', 'data-first': true }),
        h('div', { class: 'pair' }, this.button('Back to the title', this.hooks.quit), this.button('Settings', this.goSettings))));
  }

  /** Stamps from this match, or else the goals that are nearest. */
  private earned(r: Result): HTMLElement | null {
    if (r.stamps.length) return h('section', { class: 'earned' },
      h('div', { class: 'row-of' }, ...r.stamps.slice(0, 5).map((i) => h('figure', {}, stamp(i, true), h('figcaption', {}, i.name)))),
      h('p', {}, r.stamps.length === 1 ? `New stamp, for ${i2(r)}.` : `${r.stamps.length} new stamps. All of them can be worn now.`));
    if (!r.next.length) return null;
    return h('section', { class: 'nearly' }, h('h2', {}, 'Nearly earned'), h('dl', {}, ...r.next.flatMap((i) => [h('dt', {}, i.goal!.text), h('dd', {}, standing(i, this.records))])));
  }

  // ---------------------------------------------------------------- settings

  private settings(): HTMLElement {
    const body = h('div', { class: 'rows', role: 'tabpanel', id: 'settings-panel', 'aria-labelledby': `tab-${this.tab}` });
    const tabs = h('div', { class: 'folder', role: 'tablist', 'aria-label': 'Settings' }, ...TABS.map((t) => h('button', {
      type: 'button', role: 'tab', id: `tab-${t}`, 'aria-selected': String(t === this.tab), 'aria-controls': 'settings-panel', tabIndex: t === this.tab ? 0 : -1,
      'data-first': t === this.tab, onclick: () => { if (this.tab !== t) { this.tab = t; this.open('settings'); } },
    }, t)));
    if (this.tab === 'Controls') this.controls(body);
    else if (this.tab === 'Touch') body.append(
      this.range('Thumb sensitivity', 'touchSensitivity', 0.3, 2.5, 0.05, (v) => v.toFixed(2)),
      this.range('Button size', 'touchSize', 0.75, 1.4, 0.05, (v) => `${Math.round(v * 100)}%`),
      this.toggle('Fire by itself when aimed at someone', 'autoFire', 'You still do the aiming.'),
      this.toggle('Take the weapon back after folding', 'touchWeaponBack', 'Off keeps the sheet in hand until you tap a weapon.'));
    else if (this.tab === 'Aiming') body.append(
      this.range('Mouse sensitivity', 'sensitivity', 0.1, 4, 0.05, (v) => v.toFixed(2)),
      this.range('While aiming', 'aimSensitivity', 0.2, 2, 0.05, (v) => v.toFixed(2)),
      this.range('Stick sensitivity', 'padSensitivity', 0.3, 2.5, 0.05, (v) => v.toFixed(2)),
      this.toggle('Slow down over targets', 'aimSlowdown', 'Gamepad and touch. Never moves your aim for you.'),
      this.toggle('Swap sticks', 'swapSticks'),
      this.toggle('Invert up and down', 'invertY'),
      this.toggle('Press to aim, press again to stop', 'toggleAim'),
      this.toggle('Press to crouch, press again to stand', 'toggleCrouch'),
      this.toggle('Press to sprint, until you stop', 'toggleSprint'),
      this.toggle('Fold as soon as a piece key is pressed', 'instantFold', 'Off shows where it would go first, and Fire folds it.'),
      this.toggle('Take the weapon back when the piece key is let go', 'weaponBack'));
    else if (this.tab === 'Sound') {
      const pct = (v: number): string => `${Math.round(v * 100)}%`;
      body.append(
        this.range('Everything', 'master', 0, 1, 0.05, pct), this.range('Effects', 'effects', 0, 1, 0.05, pct),
        this.range('Music', 'music', 0, 1, 0.05, pct), this.range('Wind and sea', 'ambience', 0, 1, 0.05, pct),
        this.range('Menus', 'interfaceVolume', 0, 1, 0.05, pct));
    } else if (this.tab === 'Picture') body.append(
      this.choice('Quality', 'quality', [['auto', 'Automatic'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], 'Automatic measures your computer and settles within a few seconds.'),
      this.toggle('Lower the resolution to keep it smooth', 'dynamicResolution'),
      this.range('Field of view', 'fov', 50, 80, 1, (v) => `${v.toFixed(0)}°`, 'Vertical. 62° is about 94° across on a wide screen.'));
    else body.append(
      this.choice('Accent colours', 'colours', (Object.keys(ACCENTS) as Array<keyof typeof ACCENTS>).map((k) => [k, ACCENTS[k].name] as const), 'Danger and laminate change colour. Nothing is told by colour alone.'),
      this.choice('Motion', 'motion', [['system', 'Follow the system'], ['full', 'Full'], ['reduced', 'Reduced']], 'Reduced stops camera shake, zoom kicks and card animations.'),
      this.range('Camera shake', 'shake', 0, 1, 0.1, (v) => `${Math.round(v * 100)}%`),
      this.toggle('Show how it ended', 'replay', 'The last five seconds again after every defeat.'),
      this.toggle('Damage numbers', 'damageNumbers'),
      this.toggle('Lesson cards', 'lessons'));

    return h('main', { class: 'settings sheet' },
      h('header', {}, h('h1', {}, 'Settings'), this.button('Back', () => this.back(), { class: 'card small' })),
      tabs, body,
      h('footer', {}, this.button(`Restore ${this.tab.toLowerCase()} defaults`, () => this.restore(), { class: 'card small' })));
  }

  private commit(key: keyof Settings): void { saveSettings(this.s); this.hooks.changed(key); }

  private row(label: string, id: string, control: HTMLElement, hint?: string): HTMLElement {
    return h('div', { class: 'row' }, h('label', { htmlFor: id }, label, hint ? h('small', { id: `${id}-hint` }, hint) : null), control);
  }

  private range(label: string, key: 'sensitivity' | 'aimSensitivity' | 'padSensitivity' | 'touchSensitivity' | 'touchSize' | 'master' | 'effects' | 'music' | 'ambience' | 'interfaceVolume' | 'fov' | 'shake', min: number, max: number, step: number, show: (v: number) => string, hint?: string): HTMLElement {
    const id = `set-${key}`, out = h('output', { htmlFor: id } as never, show(this.s[key]));
    const fill = (el: HTMLInputElement): void => el.style.setProperty('--v', String((Number(el.value) - min) / (max - min)));
    const el = h('input', { type: 'range', id, min: String(min), max: String(max), step: String(step), 'aria-valuetext': show(this.s[key]), 'aria-describedby': hint ? `${id}-hint` : undefined });
    el.value = String(this.s[key]);
    fill(el);
    el.addEventListener('input', () => { this.s[key] = Number(el.value); fill(el); out.textContent = show(this.s[key]); el.setAttribute('aria-valuetext', show(this.s[key])); this.commit(key); });
    el.addEventListener('change', () => this.hooks.sound('press'));
    return this.row(label, id, h('div', { class: 'range' }, el, out), hint);
  }

  private toggle(label: string, key: 'autoFire' | 'invertY' | 'aimSlowdown' | 'swapSticks' | 'toggleAim' | 'toggleCrouch' | 'toggleSprint' | 'instantFold' | 'weaponBack' | 'touchWeaponBack' | 'dynamicResolution' | 'damageNumbers' | 'lessons' | 'replay', hint?: string): HTMLElement {
    const id = `set-${key}`;
    const el = h('input', { type: 'checkbox', id, class: 'switch', role: 'switch', checked: this.s[key], 'aria-describedby': hint ? `${id}-hint` : undefined });
    el.addEventListener('change', () => { this.s[key] = el.checked; this.hooks.sound('press'); this.commit(key); });
    return this.row(label, id, el, hint);
  }

  private choice<K extends 'quality' | 'colours' | 'motion'>(label: string, key: K, options: ReadonlyArray<readonly [Settings[K], string]>, hint?: string): HTMLElement {
    const id = `set-${key}`;
    const el = h('select', { id, 'aria-describedby': hint ? `${id}-hint` : undefined }, ...options.map(([v, t]) => h('option', { value: v }, t)));
    el.value = this.s[key];
    el.addEventListener('change', () => { this.s[key] = el.value as Settings[K]; this.hooks.sound('press'); this.commit(key); });
    return this.row(label, id, el, hint);
  }

  private controls(body: HTMLElement): void {
    body.classList.add('keys');
    const status = h('p', { class: 'hint', 'aria-live': 'polite' }, 'Pick a box, then press the new key or button. Escape keeps the old one, Delete clears it.');
    body.append(status, h('div', { class: 'keyhead', 'aria-hidden': 'true' }, h('span'), h('span', {}, 'Key'), h('span', {}, 'Second key'), h('span', {}, 'Gamepad')));
    for (const [action, label] of ACTIONS) {
      const cells = ([0, 1, 2] as const).map((col) => {
        const name = inputName(this.s.bindings[action][col]);
        const what = ['key', 'second key', 'gamepad button'][col]!;
        const b = h('button', { type: 'button', class: 'bind', 'data-bind': `${action}-${col}`, 'aria-label': `${label}, ${what}: ${name || 'not set'}` }, name || '–');
        b.addEventListener('click', () => this.listen(b, action, col, status, label));
        return b;
      });
      body.append(h('div', { class: 'keyrow' }, h('span', {}, label), ...cells));
    }
  }

  private listen(b: HTMLButtonElement, action: Action, col: 0 | 1 | 2, status: HTMLElement, label: string): void {
    b.classList.add('listening');
    b.textContent = col === 2 ? 'Press a button' : 'Press a key';
    status.textContent = `${label}: waiting for the new ${col === 2 ? 'gamepad button' : 'key'}.`;
    const done = (code: string | null): void => {
      if (code !== null) { rebind(this.s.bindings, action, col, code); this.commit('bindings'); }
      this.open('settings');
      (this.root.querySelector(`[data-bind="${action}-${col}"]`) as HTMLElement | null)?.focus();
    };
    const arm = (): void => {
      // Wait a moment, so the press that chose this box is not taken as the answer.
      this.input.capture = (code) => {
        if (code === 'Escape') { done(null); return; }
        if (code === 'Delete') { done(''); return; }
        if (code.startsWith('Pad') !== (col === 2)) { arm(); return; }
        done(code);
      };
    };
    setTimeout(arm, 60);
  }

  private restore(): void {
    const keys: Record<Tab, Array<keyof Settings>> = {
      Controls: ['bindings'],
      Touch: ['touchSensitivity', 'touchSize', 'autoFire', 'touchWeaponBack'],
      Aiming: ['sensitivity', 'aimSensitivity', 'padSensitivity', 'aimSlowdown', 'swapSticks', 'invertY', 'toggleAim', 'toggleCrouch', 'toggleSprint', 'instantFold', 'weaponBack'],
      Sound: ['master', 'effects', 'music', 'ambience', 'interfaceVolume'],
      Picture: ['quality', 'dynamicResolution', 'fov'],
      Comfort: ['colours', 'motion', 'shake', 'replay', 'damageNumbers', 'lessons'],
    };
    for (const k of keys[this.tab]) {
      // Others hold on to the bindings object, so refill it instead of replacing it.
      if (k === 'bindings') for (const [a] of ACTIONS) this.s.bindings[a] = [...DEFAULT_BINDINGS[a]];
      else (this.s as unknown as Record<string, unknown>)[k] = DEFAULT_SETTINGS[k];
      this.commit(k);
    }
    this.open('settings');
  }

  // ---------------------------------------------------------------- moving around

  private key(ev: KeyboardEvent): void {
    if (this.input.capture) return;
    if (ev.code === 'Escape') { ev.preventDefault(); ev.stopPropagation(); this.back(); return; }
    const at = document.activeElement as HTMLElement | null;
    const isTab = at?.getAttribute('role') === 'tab';
    if (this.page === 'looks' && !isTab && (ev.code === 'ArrowLeft' || ev.code === 'ArrowRight')) { ev.preventDefault(); this.move(ev.code === 'ArrowRight' ? 1 : -1); return; }
    if (isTab && (ev.code === 'ArrowLeft' || ev.code === 'ArrowRight')) { ev.preventDefault(); this.turn(ev.code === 'ArrowRight' ? 1 : -1); return; }
    if ((ev.code === 'ArrowDown' || ev.code === 'ArrowUp') && !(at instanceof HTMLSelectElement) && !(at instanceof HTMLInputElement && at.type === 'range')) {
      ev.preventDefault();
      this.move(ev.code === 'ArrowDown' ? 1 : -1);
    }
  }

  private turn(by: number): void {
    if (this.page === 'looks') {
      const n = KINDS.length, at = KINDS.findIndex(([k]) => k === this.kind);
      this.kind = KINDS[(at + by + n) % n]![0];
      this.hooks.sound('page');
      this.open('looks');
      return;
    }
    this.tab = TABS[(TABS.indexOf(this.tab) + by + TABS.length) % TABS.length]!;
    this.hooks.sound('page');
    this.open('settings');
  }

  private move(by: number): void {
    const all = [...this.root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((e) => e.tabIndex >= 0);
    if (all.length === 0) return;
    const i = all.indexOf(document.activeElement as HTMLElement);
    const next = all[(i + by + all.length) % all.length]!;
    next.focus();
    next.scrollIntoView({ block: 'nearest' });
    this.hooks.sound('move');
  }

  /** Gamepad buttons while a menu is open. */
  pad(button: number): void {
    if (!this.page) return;
    this.root.classList.add('by-keys');
    const at = document.activeElement as HTMLElement | null;
    if (button === 12) this.move(-1);
    else if (button === 13) this.move(1);
    else if (button === 1) this.back();
    else if (button === 4 || button === 5) { if (this.page === 'settings' || this.page === 'looks') this.turn(button === 5 ? 1 : -1); } else if (button === 0) at?.click();
    else if (button === 14 || button === 15) {
      const d = button === 15 ? 1 : -1;
      if (at instanceof HTMLInputElement && at.type === 'range') { at.value = String(Number(at.value) + d * Number(at.step) * 2); at.dispatchEvent(new Event('input')); } else if (at instanceof HTMLSelectElement) {
        at.selectedIndex = (at.selectedIndex + d + at.options.length) % at.options.length;
        at.dispatchEvent(new Event('change'));
      } else if (at?.getAttribute('role') === 'tab') this.turn(d); else if (this.page === 'looks') this.move(d);
    }
  }
}
