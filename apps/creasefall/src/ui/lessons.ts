import { BALANCE, DT } from '../config/balance.ts';
import { hypot } from '../core/math.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { Sim } from '../sim/sim.ts';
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
  /** A match teaches a thing when it comes up. Without this the card waits its turn in the list. */
  when?(f: Fighter, sim: Sim): boolean;
  done(ev: SimEvent | null, f: Fighter, dt: number, memo: { t: number }): boolean;
}

const YARD: readonly Lesson[] = [
  { id: 'walk', title: 'Stretch your legs', text: '{forward} {left} {back} {right} to walk. The mouse looks around.', pad: 'Left stick to walk. Right stick to look around.', touch: 'Left thumb walks, right thumb looks. Push further forward to run.',
    done: (_, f, dt, m) => (m.t += hypot(f.vel.x, f.vel.z) * dt) > 5 },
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

/** Seconds a card stays up in a match when nobody does what it says. */
const PATIENCE = 40;
const down = (f: Fighter): boolean => f.here && !f.flight;
const MATCH: readonly Lesson[] = [
  { id: 'leap', title: 'Leap from the lamp', text: 'Look towards the place you want, then press {jump}. You fold into a plane on the way out.', touch: 'Drag to look towards the place you want, then tap {jump}. You fold into a plane on the way out.',
    when: (f) => f.away, done: (ev, f) => ev?.type === 'launch' && ev.fighter === f.id },
  { id: 'steer', title: 'Steer with your eyes', text: 'You fly where you look. Look down to dive, look level to glide far. Landing unfolds you.',
    when: (f) => f.flight, done: (_, f, dt, m) => f.here && !f.flight && (m.t += dt) > 0.3 },
  { id: 'find', title: 'Find a weapon', text: 'Walk over things to pick them up. The tall sealed envelopes hold the best, and {interact} tears them open.', touch: 'Walk over things to pick them up. The tall sealed envelopes hold the best: tap the slip that comes up beside one.',
    when: down, done: (ev, f) => ev?.type === 'pickup' && ev.fighter === f.id && ev.kind === 'weapon' },
  { id: 'laminate', title: 'Slip on laminate', text: '{slot4} puts on a sleeve. Laminate is torn before you are, and it slows the ink.', pad: '{reload} puts on a sleeve when there is nothing to reload. Laminate is torn before you are, and it slows the ink.', touch: 'Tap the sleeve at the bottom of the screen. Laminate is torn before you are, and it slows the ink.',
    when: (f) => down(f) && f.sleeves > 0 && f.laminate < BALANCE.body.maxLaminate && f.sinceHurt > 2, done: (ev, f) => ev?.type === 'mend' && ev.fighter === f.id && ev.what === 'sleeve' && ev.phase === 'end' },
  { id: 'mend', title: 'Paste your tears', text: '{slot5} mends your health. It takes three seconds, so find cover first.', pad: '{reload} mends your health when there is nothing to reload. Find cover first, it takes three seconds.', touch: 'Tap the paste at the bottom of the screen. It takes three seconds, so find cover first.',
    when: (f) => down(f) && f.pastes > 0 && f.health < 65 && f.sinceHurt > 2, done: (ev, f) => ev?.type === 'mend' && ev.fighter === f.id && ev.what === 'paste' && ev.phase === 'end' },
  { id: 'cover', title: 'Fold your own cover', text: '{panel} folds a wall in front of you, and holding {slope} while you run folds a way up.', touch: '{panel} folds a wall in front of you, and holding {slope} while you run folds a way up.',
    when: (f, sim) => down(f) && (f.sinceHurt < 6 || sim.tick * DT > 60), done: (ev, f) => ev?.type === 'fold' && ev.fighter === f.id },
  { id: 'map', title: 'Read the map', text: '{map} opens it. Whatever is hatched goes under ink next, so be on the plain part by then.', pad: 'It is on the pause page. Whatever is hatched goes under ink next, so be on the plain part by then.', touch: 'Tap the small map. Whatever is hatched goes under ink next, so be on the plain part by then.',
    when: (f, sim) => down(f) && sim.tick * DT > 40, done: () => false },
  { id: 'gadget', title: 'Use what you found', text: '{gadget} uses it. Every gadget recovers by itself, so do not save it up.', touch: '{gadget} uses it. Every gadget recovers by itself, so do not save it up.',
    when: (f) => down(f) && f.tool !== null, done: (ev, f) => ev !== null && (ev.type === 'gust' || ev.type === 'blot' || (ev.type === 'ribbon' && ev.phase === 'throw') || (ev.type === 'decoy' && ev.phase === 'out')) && ev.fighter === f.id },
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
  /** Seconds this card has been up while a match goes on, and the cards that were passed over in this one. */
  private up = 0;
  private readonly passed = new Set<string>();
  private device: Device = 'keys';
  private list: readonly Lesson[] = YARD;
  /** Whether anything in this list is waiting for its moment. */
  private waiting = false;

  constructor(settings: Settings, records: Records) {
    this.settings = settings; this.records = records;
    this.root = h('section', { class: 'lesson sheet', 'aria-live': 'polite' }, this.title, this.text, this.pips);
    this.advance();
  }

  get active(): string | null { return this.current?.id ?? null; }

  /** Picks the cards for where the player is about to be. */
  use(where: 'yard' | 'match'): void { this.passed.clear(); this.list = where === 'match' ? MATCH : YARD; this.leave = 0; this.current = null; this.waiting = where === 'match'; if (!this.waiting) this.advance(); else this.render(this.device); }

  /** For things the simulation knows nothing of. */
  did(id: string): void {
    if (this.records.lessons.includes(id)) return;
    this.records.lessons.push(id);
    saveRecords(this.records);
    if (this.current?.id === id) { this.root.classList.add('done'); this.leave = 1.1; }
  }

  reset(): void { this.records.lessons = []; saveRecords(this.records); this.leave = 0; if (this.waiting) this.current = null; else this.advance(); }

  private advance(sim?: Sim, f?: Fighter): void {
    this.up = 0;
    this.current = this.list.find((l) => !this.records.lessons.includes(l.id) && !this.passed.has(l.id) && (!l.when || (sim && f && l.when(f, sim)))) ?? null;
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
    this.pips.replaceChildren(...this.list.map((x) => h('i', { class: this.records.lessons.includes(x.id) ? 'full' : x === l ? 'now' : '' })));
    this.pips.setAttribute('aria-label', `Lesson ${this.list.indexOf(l) + 1} of ${this.list.length}`);
    this.pips.setAttribute('role', 'img');
  }

  handle(ev: SimEvent | null, f: Fighter, dt = 0): void {
    const l = this.current;
    if (!this.settings.lessons) return;
    // A lesson done before its card is up, or while another is being put away, counts too.
    for (const x of this.list) {
      if (x !== l && ev && !this.records.lessons.includes(x.id) && x.done(ev, f, dt, { t: 0 })) this.records.lessons.push(x.id);
    }
    if (!l || this.leave > 0) return;
    if (!l.done(ev, f, dt, this.memo)) return;
    this.records.lessons.push(l.id);
    saveRecords(this.records);
    this.root.classList.add('done');
    this.leave = 1.1;
  }

  update(sim: Sim, f: Fighter, dt: number): void {
    // The defeat card has the page to itself.
    this.root.classList.toggle('away', !f.alive);
    if (this.leave > 0) { this.leave -= dt; if (this.leave <= 0) this.advance(sim, f); return; }
    if (this.waiting) {
      const l = this.current;
      // A card stays while its moment lasts, then makes room for whatever matters now.
      // Nobody has to do as a card says. Left alone for long enough it makes room, and comes back in the next match.
      if (l && l.id !== 'leap' && l.id !== 'steer' && (this.up += dt) > PATIENCE) { this.passed.add(l.id); this.advance(sim, f); return; }
      if (!l || (l.id !== 'steer' && l.when && !l.when(f, sim))) { const next = this.list.find((x) => !this.records.lessons.includes(x.id) && !this.passed.has(x.id) && x.when!(f, sim)) ?? null; if (next !== l) this.advance(sim, f); }
      if (!this.current) return;
    }
    this.handle(null, f, dt);
  }
}
