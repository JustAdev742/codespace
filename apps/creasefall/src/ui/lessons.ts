import type { Fighter } from '../sim/fighter.ts';
import type { SimEvent } from '../sim/types.ts';
import type { Action, Records, Settings } from '../game/settings.ts';
import { inputName, saveRecords } from '../game/settings.ts';
import type { Device } from '../input/input.ts';
import { h, replay } from './dom.ts';
import { sign } from './glyphs.ts';
import type { Sign } from './glyphs.ts';

interface Lesson {
  id: string;
  title: string;
  /** Words with {action} placeholders, filled with whatever the player has bound. */
  text: string;
  pad?: string;
  touch?: string;
  done(ev: SimEvent | null, f: Fighter, dt: number, memo: { t: number }): boolean;
}

const LESSONS: readonly Lesson[] = [
  { id: 'walk', title: 'Stretch your legs', text: '{forward} {left} {back} {right} to walk. The mouse looks around.', pad: 'Left stick to walk. Right stick to look around.', touch: 'Left thumb walks, right thumb looks. Push further forward to run.',
    done: (_, f, dt, m) => (m.t += Math.hypot(f.vel.x, f.vel.z) * dt) > 5 },
  { id: 'shoot', title: 'Shoot a practice figure', text: '{fire} fires. Hold {aim} first for a steadier shot. They wait beyond the counters.', touch: '{fire} fires, and turns the view when you drag it. {aim} steadies the shot.',
    done: (ev, f) => ev?.type === 'damage' && ev.source === f.id && ev.target !== f.id },
  { id: 'panel', title: 'Fold a wall', text: '{panel} folds one in front of you at once. Hold it and turn to fold all the way round.', touch: '{panel} folds one in front of you at once. Hold it and turn to fold all the way round.',
    done: (ev, f) => ev?.type === 'fold' && ev.fighter === f.id && ev.kind === 0 },
  { id: 'slope', title: 'Run up your own slope', text: 'Hold {slope} and keep running forward. Each slope starts where the last one ends.', touch: 'Hold {slope} and keep running forward. Each slope starts where the last one ends.',
    done: (ev, f) => ev?.type === 'fold' && ev.fighter === f.id && ev.kind === 1 && f.pos.y > 4.4 },
  { id: 'cut', title: 'Cut a window', text: 'Look at a sheet you folded and press {refold}. Aim low for a door, higher for a window.', touch: 'Look at a sheet you folded and tap {refold}. Aim low for a door, higher for a window.',
    done: (ev, f) => ev?.type === 'cut' && ev.fighter === f.id && ev.cut > 0 },
  { id: 'paper', title: 'Pick your paper', text: '{stock} swaps it. Card is quick, foil is strong but slow, and you can see through vellum.', pad: 'While folding, {reload} swaps it. Card is quick, foil is strong but slow, and you can see through vellum.', touch: 'Tap {stock} beside your weapons. Card is quick, foil is strong but slow, and you can see through vellum.',
    done: (ev, f) => ev?.type === 'sheet' && ev.fighter === f.id },
  { id: 'fan', title: 'Swing your fan', text: '{gadget} throws a gust. It shoves people, blows out flames and turns wax shots round. Aim it at your feet to hop.', touch: '{gadget} throws a gust. It shoves people, blows out flames and turns wax shots round. Aim it at your feet to hop.',
    done: (ev, f) => ev?.type === 'gust' && ev.fighter === f.id },
  { id: 'fire', title: 'Set the straw on fire', text: 'The matches lie by the straw field, right of the range. Fire runs with the wind, and so does the smoke.',
    done: (ev) => ev?.type === 'match' },
  { id: 'tide', title: 'Call the tide', text: 'Ring the bell at the jetty, past the folding floor. Ink makes paper weak, but wet paper cannot burn.',
    done: (ev) => ev?.type === 'tide' && ev.phase === 'rise' },
  { id: 'blot', title: 'Lay down a blotter', text: '{gadgetNext} swaps to it and {gadget} lays it down. It drinks the ink around you and dries wet paper.', pad: '{interact} swaps to it when there is nothing to use, and {gadget} lays it down. It drinks the ink around you and dries wet paper.', touch: '{gadgetNext} swaps to it, and the button beside it lays it down. It drinks the ink around you and dries wet paper.',
    done: (ev, f) => ev?.type === 'blot' && ev.fighter === f.id },
  { id: 'topple', title: 'Bring down the tower', text: 'Left of the range stands a tower on a single sheet. Shoot that sheet and watch the rest.',
    done: (ev) => ev?.type === 'tower' && ev.phase === 'cut' },
  { id: 'swap', title: 'Try another weapon', text: '{slot1} to {slot5} or the wheel. Each has its own range and kick.', pad: '{prev} and {next} change weapons. Each has its own range and kick.', touch: 'Tap one at the bottom of the screen. Each has its own range and kick.',
    done: (ev, f) => ev?.type === 'equip' && ev.fighter === f.id },
  { id: 'reload', title: 'Reload before you need to', text: '{reload} reloads.',
    done: (ev, f) => ev?.type === 'reload' && ev.fighter === f.id && (ev.phase === 'start') },
  { id: 'slide', title: 'Slide', text: 'Hold {sprint} to sprint, then press {crouch}. You keep your speed and make a small target.', pad: 'Click {sprint} to sprint, then press {crouch}. You keep your speed and make a small target.', touch: 'Push the left thumb forward to run, then tap {crouch}. You keep your speed and make a small target.',
    done: (ev, f) => ev?.type === 'slide' && ev.fighter === f.id },
  { id: 'climb', title: 'Climb', text: 'Run at a wall and press {jump}. Anything you can reach, you can pull yourself onto.',
    done: (ev, f) => ev?.type === 'mantle' && ev.fighter === f.id },
  { id: 'plane', title: 'Fold into a plane', text: 'Take the spindle stairs behind the plaza, jump off, and press {jump} again in the air.',
    done: (ev, f) => ev?.type === 'glide' && ev.fighter === f.id && ev.open },
  { id: 'use', title: 'Ring the bell', text: '{interact} uses things. The desk bell by the counters starts a 45 second drill.',
    done: (ev, f) => ev?.type === 'interact' && ev.fighter === f.id },
];

/** One index card at a time. It waits for the thing to be done, not for a button that says "next". */
export class Lessons {
  readonly root: HTMLElement;
  private readonly title = h('h2');
  private readonly text = h('p');
  private readonly pips = h('div', { class: 'pips' });
  private readonly settings: Settings;
  private readonly records: Records;
  private current: Lesson | null = null;
  private memo = { t: 0 };
  private leave = 0;
  private device: Device = 'keys';

  constructor(settings: Settings, records: Records) {
    this.settings = settings; this.records = records;
    this.root = h('section', { class: 'lesson sheet', 'aria-live': 'polite' }, this.title, this.text, this.pips);
    this.advance();
  }

  get active(): string | null { return this.current?.id ?? null; }

  reset(): void { this.records.lessons = []; saveRecords(this.records); this.leave = 0; this.advance(); }

  private advance(): void {
    this.current = LESSONS.find((l) => !this.records.lessons.includes(l.id)) ?? null;
    this.memo = { t: 0 };
    this.render(this.device);
    this.root.classList.remove('done');
    if (this.current) replay(this.root, 'deal');
  }

  /** Rewrites the card; call when bindings or the input device change. */
  render(device: Device): void {
    this.device = device;
    const l = this.current;
    this.root.hidden = !l || !this.settings.lessons;
    if (!l) return;
    this.title.textContent = l.title;
    this.text.replaceChildren();
    const words = (device === 'pad' ? l.pad : device === 'touch' ? l.touch : undefined) ?? l.text;
    for (const part of words.split(/(\{\w+\})/)) {
      if (!part.startsWith('{')) { this.text.append(part); continue; }
      const action = part.slice(1, -1) as Action;
      if (device === 'touch') { this.text.append(h('kbd', { class: 'finger', role: 'img', 'aria-label': action }, sign(action as Sign))); continue; }
      const b = this.settings.bindings[action];
      this.text.append(h('kbd', {}, inputName(device === 'pad' ? b[2] : b[0] || b[1]) || 'Not set'));
    }
    this.pips.replaceChildren(...LESSONS.map((x) => h('i', { class: this.records.lessons.includes(x.id) ? 'full' : x === l ? 'now' : '' })));
    this.pips.setAttribute('aria-label', `Lesson ${LESSONS.indexOf(l) + 1} of ${LESSONS.length}`);
    this.pips.setAttribute('role', 'img');
  }

  handle(ev: SimEvent | null, f: Fighter, dt = 0): void {
    const l = this.current;
    if (!l || !this.settings.lessons || this.leave > 0) return;
    // A later lesson done early counts too.
    for (const x of LESSONS) {
      if (x !== l && ev && !this.records.lessons.includes(x.id) && x.done(ev, f, dt, { t: 0 })) this.records.lessons.push(x.id);
    }
    if (!l.done(ev, f, dt, this.memo)) return;
    this.records.lessons.push(l.id);
    saveRecords(this.records);
    this.root.classList.add('done');
    this.leave = 1.1;
  }

  update(f: Fighter, dt: number): void {
    // The defeat card has the page to itself.
    this.root.classList.toggle('away', !f.alive);
    if (this.leave > 0) { this.leave -= dt; if (this.leave <= 0) this.advance(); return; }
    this.handle(null, f, dt);
  }
}
