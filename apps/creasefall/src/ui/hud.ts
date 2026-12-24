import { KINDS } from '../looks/looks.ts';
import type { LookItem } from '../looks/looks.ts';
import type { Camera, Vector3 } from 'three/webgpu';
import { Vector3 as V3 } from 'three/webgpu';
import { BALANCE, GADGETS, PLACES, RARITIES, STOCKS, WEAPONS } from '../config/balance.ts';
import type { PlaceId, WeaponId } from '../config/balance.ts';
import { DEG, clamp01, wrapAngle, yawOf } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Records, Settings } from '../game/settings.ts';
import { inputName, inputShort } from '../game/settings.ts';
import type { Action } from '../game/settings.ts';
import type { CutTarget } from '../sim/build.ts';
import type { Fighter } from '../sim/fighter.ts';
import { LANDMARKS } from '../sim/island/plan.ts';
import type { MatchMode } from '../sim/matchMode.ts';
import { KIND_NAMES, cutStyle } from '../sim/pieceShapes.ts';
import type { CutStyle } from '../sim/pieceShapes.ts';
import type { Sim } from '../sim/sim.ts';
import type { FoldWhy, GadgetId, SimEvent } from '../sim/types.ts';
import { currentSpreadDeg } from '../sim/weapons.ts';
import { GROUND, YARD } from '../sim/yard.ts';
import type { YardMode } from '../sim/yardMode.ts';
import { PIECES } from '../input/input.ts';
import type { Device } from '../input/input.ts';
import { Flag, Slot, Style, h, replay, svg } from './dom.ts';
import { sign } from './glyphs.ts';
import type { Sign } from './glyphs.ts';
import { weaponIcon } from './icons.ts';
import type { MapSheet } from './map.ts';
import { lastWords, minutes } from './result.ts';

export interface HudFrame {
  sim: Sim; match: MatchMode | null; yard: YardMode | null; f: Fighter; alpha: number; dt: number; camera: Camera;
  yaw: number; pitch: number; fov: number; scope: number; width: number; height: number;
  device: Device; range: number;
  /** What pressing refold would cut. */
  opening: CutTarget | null;
}

const v = new V3();
const PAD_WAYS: Record<string, string> = { '^': 'up', v: 'down', '<': 'left', '>': 'right' };

/** A label on a tab. On a gamepad the d-pad's directions are drawn as arrows. */
class KeyTag {
  private last = '';
  private readonly el: HTMLElement;
  constructor(el: HTMLElement) { this.el = el; }
  set(code: string): void {
    if (code === this.last) return;
    this.last = code;
    const short = inputShort(code), way = code.startsWith('Pad') ? PAD_WAYS[short] : undefined;
    this.el.textContent = way ? '' : short;
    if (way) this.el.dataset.way = way; else delete this.el.dataset.way;
  }
}
const WHY: Record<FoldWhy, string> = { taken: 'Already folded there', floating: 'Nothing to hold it up', buried: 'Ground in the way', blocked: 'Someone in the way', sheets: 'Not enough sheets' };
/** What a cut does, by kind of piece. */
const CUT_WORDS: ReadonlyArray<Record<CutStyle, string>> = [
  { door: 'Fold a door', window: 'Fold a window', gap: 'Fold it low' },
  { door: 'Fold a door', window: 'Fold a hatch', gap: 'Fold half away' },
  { door: 'Fold a hatch', window: 'Fold a hatch', gap: 'Fold half away' },
  { door: 'Fold a door', window: 'Fold a window', gap: 'Fold the top open' },
];
export const clock = (t: number): string => `${t.toFixed(2)} s`;

const NO_GADGET: Record<GadgetId, string> = { fan: 'Your arm needs a moment', blotter: 'No dry sheet left yet', decoy: 'The next copy is not cut yet', ribbon: 'Nothing in reach to hold on to' };
/** Below this the ink of the next phase will be over your head. */
const HEAD = 0.5;

interface Num { el: HTMLElement; x: number; y: number; z: number; age: number; life: number; target: number; total: number; big: boolean }

/** The heads-up display. Reads the simulation once a frame and touches the page only where something changed. */
export class Hud {
  readonly root: HTMLElement;
  private readonly settings: Settings;
  private readonly records: Records;
  private readonly health: Slot; private readonly healthBar: Style;
  private readonly laminate: Slot; private readonly laminateBar: Style;
  private readonly low: Flag;
  private readonly bleed: Style;
  private readonly mag: Slot; private readonly reserve: Slot; private readonly name: Slot; private readonly stock: Slot;
  private readonly empty: Flag;
  private readonly folds: Array<{ on: Flag; key: KeyTag }> = [];
  private readonly sheetKey: KeyTag; private readonly sheetTab: HTMLElement; private readonly folding: Flag; private sheetShown = -1;
  private readonly meter: Style; private readonly meterOn: Flag; private readonly meterText: Slot; private meterHold = 0;
  private readonly why: HTMLElement; private readonly whyText: Slot; private readonly whyOn: Flag; private whyHold = 0;
  private readonly magBox: HTMLElement;
  private readonly tools: Array<{ el: HTMLElement; on: Flag; key: KeyTag; fill: Style; empty: Flag }> = [];
  private readonly toolSigns: string[] = ['', ''];
  private readonly states: Array<{ on: Flag; text: Slot }> = [];
  private readonly wind: Style; private readonly windNext: Style; private readonly windText: Slot; private readonly windOn: Flag;
  private readonly tabs: Array<{ el: HTMLElement; img: HTMLImageElement; on: Flag; key: KeyTag; shown: string }> = [];
  private readonly cross: HTMLElement; private readonly crossGap: Style; private readonly crossOff: Flag; private kind = '';
  private readonly marker: HTMLElement;
  private readonly prompt: HTMLElement; private readonly promptKey: Slot; private readonly promptBox: HTMLElement; private readonly promptText: Slot; private readonly promptOn: Flag; private readonly promptSmall: Flag;
  private readonly plane: Style; private readonly planeOn: Flag;
  private readonly slip: HTMLElement; private readonly slipOn: Flag; private readonly slipTitle: Slot; private readonly slipBig: Slot; private readonly slipSmall: Slot;
  private readonly scope: Style; private readonly scopeRange: Slot; private readonly drops: Style[] = [];
  private readonly arrows: Array<{ el: Style; node: SVGElement; at: Vec3; t: number }> = [];
  private arrowNext = 0;
  private readonly nums: Num[] = [];
  private readonly numLayer: HTMLElement;
  private readonly way: Style; private readonly wayOn: Flag; private readonly wayText: Slot;
  private readonly card: HTMLElement; private readonly cardOn: Flag;
  private readonly live: HTMLElement;
  /** Told when a stamp is shown, for its sound. */
  hooks: { stamped(): void } | null = null;
  private slipHold = 0;
  private readonly stamps: LookItem[] = [];
  private slipMode = '';
  private leftWas = Infinity;
  private lastMag = -1;
  private low2 = 0;
  private readonly map: MapSheet;
  private readonly inMatch: Flag; private readonly aloft: Flag; private readonly inLamp: Flag;
  private readonly timer: Slot; private readonly timerWord: Slot; private readonly timerOn: Flag; private readonly pips: Flag[] = [];
  private readonly left: Slot; private readonly defeats: Slot;
  private readonly chips: Array<{ el: HTMLElement; count: Slot; none: Flag }> = [];
  private readonly feed: HTMLElement; private readonly finds: HTMLElement;
  /** The lesson card: names of places do not show from under it. */
  lesson: HTMLElement | null = null;
  private readonly signs: Array<{ style: Style; far: Slot }> = [];
  private readonly under: { on: Flag; text: Slot };
  private place: PlaceId | null = null;
  private placeFor = 0;
  private dryIn = 0;
  private dryAt: { x: number; z: number; far: number } | null = null;
  private mendTotal = 1;
  private yard = false;

  constructor(settings: Settings, records: Records, map: MapSheet) {
    this.settings = settings; this.records = records; this.map = map;
    const s = (el: Element): Slot => new Slot(el);
    const el = (cls: string, ...c: Array<Node | string>): HTMLElement => h('div', { class: cls }, ...c);

    // Vitals: a ruler with a strip of laminate lying over it.
    const hp = el('hp-num'), lam = el('lam-num'), hpBar = el('hp-fill'), lamBar = el('lam-fill');
    const ticks = svg('svg', { class: 'ticks', viewBox: '0 0 100 10', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    for (let i = 1; i < 50; i++) ticks.append(svg('rect', { x: i * 2 - 0.12, y: 0, width: 0.24, height: i % 5 === 0 ? (i % 25 === 0 ? 7 : 5) : 2.6 }));
    const chips = el('states');
    for (const k of ['fire', 'ink', 'wet', 'under']) { const c = el(`state ${k}`); chips.append(c); this.states.push({ on: new Flag(c, 'on'), text: s(c) }); }
    const vitals = el('vitals sheet', chips, el('lam-row', el('lam-track', lamBar), lam), el('hp-row', el('hp-track', hpBar, ticks as unknown as Node), hp));
    this.health = s(hp); this.laminate = s(lam); this.healthBar = new Style(hpBar); this.laminateBar = new Style(lamBar);
    this.low = new Flag(vitals, 'low');
    this.under = this.states[3]!;

    // Weapons: index tabs, the active one pulled up.
    const mag = el('mag'), reserve = el('reserve'), name = el('gun-name'), stock = el('gun-stock');
    this.mag = s(mag); this.reserve = s(reserve); this.name = s(name); this.stock = s(stock);
    this.magBox = el('ammo', mag, reserve);
    this.empty = new Flag(this.magBox, 'empty');
    const tabs = el('tabs');
    for (let i = 0; i < 5; i++) {
      const img = h('img', { alt: '', draggable: false }), key = el('tab-key');
      const tab = el('tab', img, key);
      tab.dataset.slot = String(i);
      tabs.append(tab);
      if (i > 2) {
        // In a match the last two hold laminate and paste.
        const count = el('tab-count');
        tab.append(sign(i === 3 ? 'sleeve' : 'paste'), count);
        this.chips.push({ el: tab, count: s(count), none: new Flag(tab, 'none') });
      }
      this.tabs.push({ el: tab, img, on: new Flag(tab, 'on'), key: new KeyTag(key), shown: '' });
    }
    // Beside them the four pieces, and the pad of paper they are torn from.
    const pieces = el('pieces');
    const padKey = el('tab-key');
    this.sheetTab = el('tab pad', sign('stock') as HTMLElement, padKey);
    this.sheetTab.dataset.do = 'stock';
    this.sheetKey = new KeyTag(padKey);
    pieces.append(this.sheetTab);
    for (const a of PIECES) {
      const key = el('tab-key'), tab = el('tab piece', sign(a as Sign) as HTMLElement, key);
      pieces.append(tab);
      this.folds.push({ on: new Flag(tab, 'on'), key: new KeyTag(key) });
    }
    // Fan and blotter, each with a strip that empties and fills up again.
    const tools = el('tools');
    for (let i = 0; i < 2; i++) {
      const key = el('tab-key'), fill = el('charge'), tab = el('tab tool', fill, key);
      tools.append(tab);
      this.tools.push({ el: tab, on: new Flag(tab, 'on'), key: new KeyTag(key), fill: new Style(fill), empty: new Flag(tab, 'spent') });
    }
    const weapon = el('weapon', el('gun sheet', el('gun-words', name, stock), this.magBox), el('rack', tools, pieces, tabs));
    this.folding = new Flag(weapon, 'folding');
    const mt = el('meter-text'), fill = el('i'), meter = el('meter', mt, el('meter-track', fill));
    this.meter = new Style(fill); this.meterOn = new Flag(meter, 'on'); this.meterText = s(mt);
    const wy = el('why');
    this.why = wy; this.whyText = s(wy); this.whyOn = new Flag(wy, 'on');

    this.cross = el('cross', ...['t', 'r', 'b', 'l'].map((k) => el(`tick ${k}`)), el('dot'), el('ring'));
    this.crossGap = new Style(this.cross); this.crossOff = new Flag(this.cross, 'off');
    this.marker = el('hit', el('h1'), el('h2'), el('h3'), el('h4'));

    const pk = el('key'), pt = el('prompt-text');
    this.prompt = el('prompt sheet', pk, pt);
    this.prompt.dataset.do = 'interact';
    this.promptBox = pk;
    this.promptKey = s(pk); this.promptText = s(pt); this.promptOn = new Flag(this.prompt, 'on'); this.promptSmall = new Flag(this.prompt, 'small');

    const wing = svg('svg', { viewBox: '0 0 120 26', 'aria-hidden': 'true' }, svg('path', { d: 'M4 20 L60 5 L116 20', class: 'plane-back' }), svg('path', { d: 'M4 20 L60 5 L116 20', class: 'plane-left', pathLength: 100 }));
    const plane = el('plane', wing as unknown as Node);
    this.plane = new Style(plane); this.planeOn = new Flag(plane, 'on');

    // A printed wind rose. The arrow flies where the wind goes, as you look at it.
    const now = svg('path', { d: 'M0 -33 L15 21 L0 11 L-15 21 Z', class: 'rose-now' }), next = svg('path', { d: 'M0 -44 L9 -29 L0 -33 L-9 -29 Z', class: 'rose-next' });
    const dialArt = svg('svg', { viewBox: '-50 -50 100 100', 'aria-hidden': 'true' });
    for (let i = 0; i < 24; i++) { const a = i * 15 * DEG, l = i % 6 === 0 ? 9 : 5; dialArt.append(svg('line', { x1: Math.sin(a) * 47, y1: -Math.cos(a) * 47, x2: Math.sin(a) * (47 - l), y2: -Math.cos(a) * (47 - l) })); }
    dialArt.append(now, next);
    const roseText = el('rose-text'), rose = el('rose', dialArt as unknown as Node, roseText);
    this.wind = new Style(now); this.windNext = new Style(next); this.windText = s(roseText); this.windOn = new Flag(rose, 'turning');

    // Everything about the match itself: a map of what is near, the clock of the ink, and who is left.
    const tw = el('clock-word'), tn = el('clock-num'), pips = el('clock-pips'), clock = el('clock', tw, tn, pips);
    for (let i = 0; i < BALANCE.flood.phases.length; i++) { const p = h('i', {}); pips.append(p); this.pips.push(new Flag(p, 'full')); }
    const ln = el('count-num'), dn = el('count-num');
    const counts = el('counts', el('count', sign('left') as HTMLElement, ln, h('span', { class: 'sr' }, 'left in the match')), el('count', sign('defeats') as HTMLElement, dn, h('span', { class: 'sr' }, 'unfolded by you')));
    const board = el('board sheet', el('mini', map.mini), clock, counts);
    this.timer = s(tn); this.timerWord = s(tw); this.timerOn = new Flag(clock, 'now'); this.left = s(ln); this.defeats = s(dn);
    this.feed = el('feed'); this.finds = el('finds');
    const names = el('signs');
    for (const l of LANDMARKS) {
      const far = el('sign-far'), tag = el('place-sign', el('sign-name', PLACES[l.id].name), far);
      names.append(tag);
      this.signs.push({ style: new Style(tag), far: s(far) });
    }

    const st = el('slip-title'), sb = el('slip-big'), ss = el('slip-small');
    this.slip = el('slip sheet', st, sb, ss);
    this.slipTitle = s(st); this.slipBig = s(sb); this.slipSmall = s(ss); this.slipOn = new Flag(this.slip, 'on');

    const arrowSvg = svg('svg', { class: 'arrows', viewBox: '-100 -100 200 200', 'aria-hidden': 'true' });
    for (let i = 0; i < 5; i++) {
      const node = svg('path', { d: 'M-15 -70 L0 -84 L15 -70 L11 -65 L0 -74 L-11 -65 Z', class: 'arrow' });
      arrowSvg.append(node);
      this.arrows.push({ el: new Style(node), node, at: { x: 0, y: 0, z: 0 }, t: 0 });
    }

    // The scope is a protractor printed on the lens.
    const dial = svg('svg', { class: 'dial', viewBox: '-100 -100 200 200', 'aria-hidden': 'true' });
    for (let i = 0; i < 180; i++) {
      const a = i * 2 * DEG, l = i % 15 === 0 ? 9 : i % 5 === 0 ? 5.5 : 3;
      dial.append(svg('line', { x1: Math.cos(a) * 96, y1: Math.sin(a) * 96, x2: Math.cos(a) * (96 - l), y2: Math.sin(a) * (96 - l) }));
    }
    dial.append(svg('line', { x1: -88, y1: 0, x2: -5, y2: 0 }), svg('line', { x1: 5, y1: 0, x2: 88, y2: 0 }), svg('line', { x1: 0, y1: 5, x2: 0, y2: 88 }), svg('circle', { r: 0.7, class: 'pip' }));
    const drops = [100, 150, 200].map((d, i) => { const n = el(i === 1 ? 'drop left' : 'drop', String(d)); this.drops.push(new Style(n)); return n; });
    const range = el('sight');
    this.scopeRange = s(range);
    const scope = el('scope', dial as unknown as Node, ...drops, range);
    this.scope = new Style(scope);

    const bleed = el('bleed');
    this.bleed = new Style(bleed);
    this.numLayer = el('nums');
    for (let i = 0; i < 26; i++) { const n = el('num'); this.numLayer.append(n); this.nums.push({ el: n, x: 0, y: 0, z: 0, age: 9, life: 0, target: -1, total: 0, big: false }); }

    const wt = el('way-text');
    const way = el('way', svg('svg', { viewBox: '0 0 30 30', 'aria-hidden': 'true' }, svg('path', { d: 'M15 2 L27 24 L15 18 L3 24 Z' })) as unknown as Node, wt);
    this.way = new Style(way); this.wayOn = new Flag(way, 'on'); this.wayText = s(wt);

    this.card = h('div', { class: 'defeat sheet', 'aria-live': 'polite' });
    this.cardOn = new Flag(this.card, 'on');
    this.live = h('div', { class: 'sr', 'aria-live': 'polite' });
    this.root = el('hud', bleed, scope, names, this.numLayer, arrowSvg as unknown as Node, way, this.cross, this.marker, meter, wy, plane, this.prompt, this.slip, rose, board, this.feed, this.finds, vitals, weapon, this.card, map.root, this.live);
    this.inMatch = new Flag(this.root, 'match'); this.aloft = new Flag(this.root, 'aloft'); this.inLamp = new Flag(this.root, 'lamp');
  }

  private codeFor(a: Action, device: Device): string { const b = this.settings.bindings[a]; return device === 'touch' ? '' : device === 'pad' ? b[2] : b[0] || b[1]; }
  private keyFor(a: Action, device: Device): string { return inputName(this.codeFor(a, device)) || 'Not set'; }

  /** Forgets the last match before the next one starts. */
  clear(): void {
    this.slipHold = 0; this.slipMode = ''; this.slipOn.set(false); this.stamps.length = 0;
    this.cardOn.set(false);
    for (const a of this.arrows) { a.t = 0; a.el.set('opacity', '0'); }
    this.hideNumbers();
    this.feed.replaceChildren(); this.finds.replaceChildren();
    this.meterHold = this.whyHold = this.low2 = 0;
    this.place = null; this.placeFor = this.dryIn = 0; this.dryAt = null;
    this.lastMag = -1; this.leftWas = Infinity;
  }

  /** A line that is added to a short list and leaves again by itself. */
  private line(list: HTMLElement, cls: string, most: number, ...parts: Array<Node | string>): void {
    const row = h('div', { class: `line ${cls}` }, ...parts);
    list.append(row);
    while (list.childElementCount > most) list.firstElementChild!.remove();
    row.addEventListener('animationend', (ev) => { if (ev.animationName === 'line-out') row.remove(); });
  }

  // ---------------------------------------------------------------- events

  handle(ev: SimEvent, sim: Sim, me: number): void {
    switch (ev.type) {
      case 'damage': {
        if (ev.target === me) {
          if (ev.source !== me && ev.cause in WEAPONS) {
            const a = this.arrows[this.arrowNext = (this.arrowNext + 1) % this.arrows.length]!;
            const by = sim.fighters[ev.source]!;
            a.at = { x: by.pos.x, y: by.pos.y, z: by.pos.z }; a.t = 1.5;
          }
          this.low2 = Math.min(1, this.low2 + ev.amount / 55);
          if (ev.defeated && this.yard) this.showDefeat(ev, sim);
        } else if (ev.source === me) {
          if (ev.cause !== 'fire' || ev.defeated) this.mark(ev.defeated ? 'down' : ev.headshot ? 'head' : ev.toHealth > 0 ? 'body' : 'film');
          if (this.settings.damageNumbers) this.number(ev.point, ev.amount, ev.headshot ? 'head' : ev.toHealth > 0 ? 'body' : 'film', ev.target);
        }
        break;
      }
      case 'disc': if (ev.fighter === me) { this.mark(ev.bull ? 'head' : 'body'); this.number(ev.point, ev.points, ev.bull ? 'head' : 'body', -2 - ev.disc, '+'); } break;
      case 'refold': if (ev.fighter === me) this.cardOn.set(false); break;
      case 'nofold': if (ev.fighter === me) { this.whyText.set(WHY[ev.why]); this.whyHold = 1.2; replay(this.why, 'go'); } break;
      case 'fold': if (ev.fighter === me) this.whyHold = 0; break;
      case 'nogadget': if (ev.fighter === me) {
        const t = sim.fighters[me]!.tool!;
        this.whyText.set(t.charge >= 1 - 1e-6 ? (t.id === 'ribbon' ? NO_GADGET.ribbon : 'No room for it here') : t.id === 'ribbon' ? 'The ribbon is still winding up' : NO_GADGET[t.id]);
        this.whyHold = 1.2; replay(this.why, 'go');
      } break;
      case 'mend': if (ev.fighter === me) { if (ev.phase === 'start') this.mendTotal = ev.duration; else this.meterHold = 0; } break;
      case 'launch': if (ev.fighter === me) this.slipHold = 0; break;
      case 'pickup': if (ev.fighter === me) {
        const name = ev.kind === 'weapon' ? WEAPONS[ev.what as WeaponId].name : ev.kind === 'gadget' ? GADGETS[ev.what as GadgetId].name : ev.kind === 'refill' ? `${WEAPONS[ev.what as WeaponId].name} rounds` : ev.kind === 'sheets' ? `${STOCKS[ev.what as 0 | 1 | 2].name} sheets` : ev.kind === 'sleeve' ? 'Laminate sleeve' : 'Paste';
        this.line(this.finds, '', 3, name, h('b', {}, ev.kind === 'weapon' ? RARITIES[ev.rarity]!.name : ev.kind === 'gadget' ? '' : String(ev.amount)));
      } break;
      case 'decoy': if (ev.fighter === me && ev.phase === 'gone' && ev.by >= 0) this.note('Your decoy fooled', sim.fighters[ev.by]!.name, 'They show on your map for a moment', 3); break;
      case 'out': {
        const who = sim.fighters[ev.fighter]!, by = ev.by >= 0 && ev.by !== ev.fighter ? sim.fighters[ev.by]! : null, mine = ev.by === me && ev.fighter !== me;
        const how = ev.cause in WEAPONS ? WEAPONS[ev.cause as WeaponId].name : ev.cause === 'ink' ? 'the ink' : ev.cause === 'fire' ? 'fire' : 'a fall';
        const { marks, newsLeft, newsReach } = BALANCE.match, self = sim.fighters[me]!.pos, off = Math.hypot(who.pos.x - self.x, who.pos.z - self.z);
        // With a hundred in the match, most of it is somebody else's story.
        if (mine || ev.fighter === me || ev.left <= newsLeft || off < newsReach) this.line(this.feed, mine || ev.fighter === me ? 'mine' : '', 4, ...(by ? [h('b', {}, by.name), ' unfolded ', h('b', {}, who.name), `, ${how}`] : [h('b', {}, who.name), ` lost to ${ev.cause in WEAPONS ? 'their own shot' : how}`]));
        const mark = marks.find((n) => ev.left <= n && this.leftWas > n);
        this.leftWas = ev.left;
        if (!mine && mark !== undefined && sim.fighters[me]!.alive && ev.fighter !== me) this.note('Still standing', String(ev.left), ev.left <= 10 ? 'Every sound counts now' : 'You are one of them', 2.6);
        if (mine && ev.left > 1) this.note('You unfolded', who.name, `${ev.left - 1} ${ev.left === 2 ? 'other' : 'others'} left`, 2.4);
        break;
      }
      case 'over': if (ev.winner === me) this.note('The last one folded', 'You won', 'Nobody else is left', 9); break;
      case 'flood': if (ev.phase > 0 || ev.stage !== 'calm') {
        if (ev.stage === 'rise') this.note('The ink', 'Rising', 'Get above the hatched line on your map', 4.5);
        else if (ev.stage === 'calm') this.note('The ink', 'Holding', `It rises again in ${minutes(ev.seconds)}`, 3.6);
        else this.note('The ink', 'No dry land left', 'Fold upwards and outlast them', 6);
      } break;
      case 'tide':
        if (ev.phase === 'warn') this.note('Tide', 'Coming in', 'Ink soaks paper: weak, but it cannot burn', 4.5);
        else if (ev.phase === 'fall') this.note('Tide', 'Going out', 'What it leaves stays wet for a while', 3);
        break;
      case 'pieceHit': if (ev.fighter === me) {
        this.meterHold = ev.left > 0 ? 1.1 : 0.12;
        this.meter.set('--v', (ev.left / ev.max).toFixed(3));
        this.meterText.set(ev.left > 0 ? `${STOCKS[ev.stock].name}, ${Math.ceil(ev.left)} left` : 'Torn down');
      } break;
      case 'climb': if (ev.phase === 'end') {
        const was = this.records.climb, best = was === 0 || ev.time < was;
        this.note(best ? 'New best' : 'The high ring', clock(ev.time), was > 0 ? (best ? `${(was - ev.time).toFixed(2)} s faster` : `Best ${clock(was)}`) : 'Now beat it', 6);
      } break;
      case 'stock': this.note('Paper stock', RARITIES[ev.rarity]!.name, ev.rarity === 4 ? 'The finest there is' : 'Steadier hands with every step up'); break;
      case 'drill': if (ev.phase === 'end') {
        const best = ev.score > this.records.drill;
        const rate = ev.shots > 0 ? Math.round((ev.hits / ev.shots) * 100) : 0;
        this.note(best ? 'New best' : 'Ring drill', String(ev.score), best && this.records.drill > 0 ? `Beat ${this.records.drill}. ${rate}% of shots hit` : `${ev.hits} rings, ${rate}% of shots hit`, 6);
      } break;
      case 'course': if (ev.phase === 'end') {
        const was = this.records.course, best = was === 0 || ev.time < was;
        this.note(best ? 'New best' : 'Course', clock(ev.time), was > 0 ? (best ? `${(was - ev.time).toFixed(2)} s faster` : `Best ${clock(was)}`) : 'Now beat it', 6);
      } break;
    }
  }

  /** A look has been earned: told once there is a quiet moment. */
  stamp(i: LookItem): void { this.stamps.push(i); }

  private note(title: string, big: string, small: string, hold = 2.6): void {
    this.slipMode = 'note'; this.slipHold = hold;
    this.slipTitle.set(title); this.slipBig.set(big); this.slipSmall.set(small);
    // A long word is set smaller, so that it stays on the paper.
    this.slip.style.setProperty('--fit', String(Math.min(1, 7.6 / Math.max(...big.split(' ').map((w) => w.length)))));
    replay(this.slip, 'pop');
    this.live.textContent = `${title}: ${big}. ${small}`;
  }

  private mark(kind: 'body' | 'head' | 'film' | 'down'): void {
    this.marker.className = `hit ${kind}`;
    replay(this.marker, 'go');
  }

  private number(at: Vec3, amount: number, kind: string, target: number, sign = ''): void {
    // Rapid hits on one target add up in place instead of raining digits.
    let n = this.nums.find((q) => q.target === target && q.age < 0.42 && target >= 0);
    if (n) n.total += amount;
    else {
      n = this.nums.reduce((a, b) => (b.age - b.life > a.age - a.life ? b : a));
      n.total = amount; n.target = target;
    }
    n.x = at.x; n.y = at.y + 0.35; n.z = at.z; n.age = 0; n.life = 0.85; n.big = kind === 'head';
    n.el.textContent = `${sign}${n.total}`;
    n.el.className = `num ${kind}`;
    replay(n.el, 'go');
  }

  private showDefeat(ev: Extract<SimEvent, { type: 'damage' }>, sim: Sim): void {
    const { who, facts } = lastWords(sim, sim.fighters[ev.target]!), list = h('dl', {});
    for (const [k, val] of [...facts, ['Last hit', String(ev.amount)] as const]) list.append(h('dt', {}, k), h('dd', {}, val));
    this.card.replaceChildren(h('h2', {}, 'Unfolded'), h('p', { class: 'by' }, 'By ', h('strong', {}, who)), list, h('div', { class: 'refold' }, h('span', {}, 'Folding you back up'), h('i', {})));
    (this.card.querySelector('.refold i') as HTMLElement).style.animationDuration = `${BALANCE.yard.playerRefold}s`;
    this.cardOn.set(true);
  }

  // ---------------------------------------------------------------- frame

  update(o: HudFrame): void {
    const { f, sim } = o;
    this.yard = o.yard !== null;
    this.inMatch.set(o.match !== null);
    const hp = Math.ceil(f.health), lam = Math.ceil(f.laminate);
    this.health.set(String(hp)); this.laminate.set(lam > 0 ? String(lam) : '');
    this.healthBar.set('--v', (f.health / BALANCE.body.maxHealth).toFixed(3));
    this.laminateBar.set('--v', (f.laminate / BALANCE.body.maxLaminate).toFixed(3));
    const danger = f.alive && f.health <= 35;
    this.low.set(danger);
    this.low2 = Math.max(0, this.low2 - o.dt * 1.3);
    this.bleed.set('opacity', clamp01(this.low2 * 0.75 + (danger ? 0.42 : 0) + ((f.inInk || f.alight > 0) && f.alive ? 0.35 : 0)).toFixed(2));

    this.weapons(o);
    this.weather(o);
    this.aim(o);
    if (o.match) this.matchBoard(o, o.match); else { this.aloft.set(false); this.inLamp.set(false); }
    this.objective(o);
    this.waypoint(o);

    // Out of the way while aiming; the binding still works.
    const it = f.here && !f.flight && f.ads < 0.3 ? sim.nearestInteractable(f) : null;
    // Refolding shares the prompt, and waits its turn behind things that can be used.
    const cut = it ? null : o.opening;
    this.promptOn.set(it !== null || cut !== null);
    this.prompt.dataset.do = cut ? 'refold' : 'interact';
    this.promptSmall.set(cut !== null);
    this.prompt.style.setProperty('--hold', f.refoldPiece >= 0 ? String(clamp01(f.refoldTime / BALANCE.fold.refoldOthers)) : '0');
    if (cut) {
      this.promptBox.hidden = o.device === 'touch';
      this.promptKey.set(this.keyFor('refold', o.device));
      const own = cut.piece.owner === f.id, what = cut.cut === 0 ? 'Fold it shut' : CUT_WORDS[cut.piece.kind]![cutStyle(cut.piece.kind, cut.cut)];
      this.promptText.set(own ? what : `Hold: ${what.charAt(0).toLowerCase()}${what.slice(1)}`);
    }
    if (f.mending) {
      this.meterHold = 0.1;
      this.meter.set('--v', clamp01(1 - f.mendLeft / this.mendTotal).toFixed(3));
      this.meterText.set(f.mending === 'sleeve' ? 'Slipping on laminate' : 'Pasting tears');
    }
    this.meterHold = Math.max(0, this.meterHold - o.dt); this.meterOn.set(this.meterHold > 0);
    this.whyHold = Math.max(0, this.whyHold - o.dt); this.whyOn.set(this.whyHold > 0);
    if (it) {
      this.promptBox.hidden = o.device === 'touch';
      this.promptKey.set(this.keyFor('interact', o.device)); this.promptText.set(it.label);
    }

    const gliding = f.motion === 'glide';
    this.planeOn.set(gliding && !f.flight);
    if (gliding) this.plane.set('--left', String(Math.round(clamp01(f.glideLeft / BALANCE.glide.charge) * 100)));

    for (const a of this.arrows) {
      if (a.t <= 0) { a.el.set('opacity', '0'); continue; }
      a.t -= o.dt;
      const turn = wrapAngle(yawOf(a.at.x - f.pos.x, a.at.z - f.pos.z) - o.yaw);
      a.el.set('transform', `rotate(${(-turn / DEG).toFixed(1)}deg)`);
      a.el.set('opacity', clamp01(a.t * 1.6).toFixed(2));
    }

    for (const n of this.nums) {
      if (n.age > n.life) { if (n.el.style.opacity !== '0') n.el.style.opacity = '0'; continue; }
      n.age += o.dt;
      v.set(n.x, n.y, n.z).project(o.camera);
      if (v.z > 1) { n.el.style.opacity = '0'; continue; }
      const k = n.age / n.life;
      n.el.style.opacity = String(clamp01((1 - k) * 3).toFixed(2));
      n.el.style.transform = `translate(${((v.x * 0.5 + 0.5) * o.width + 26).toFixed(1)}px, ${((0.5 - v.y * 0.5) * o.height - 30 - k * 22).toFixed(1)}px)`;
    }
  }

  private weapons(o: HudFrame): void {
    const { f } = o;
    f.slots.forEach((w, i) => {
      const t = this.tabs[i]!;
      t.on.set(i === f.active);
      const shown = w ? `${w.id}${w.rarity}` : '';
      if (t.shown !== shown) { t.shown = shown; t.img.src = w ? weaponIcon(w.id, w.rarity) : ''; t.el.dataset.rarity = w ? String(w.rarity) : ''; }
      t.key.set(this.codeFor(`slot${i + 1}` as Action, o.device));
    });
    const packed = f.slots.length < 5;
    if (packed) [f.sleeves, f.pastes].forEach((n, i) => {
      const t = this.tabs[i + 3]!, c = this.chips[i]!;
      if (t.shown !== 'pack') { t.shown = 'pack'; t.img.src = ''; t.el.dataset.rarity = ''; t.el.classList.add('pack'); }
      t.on.set(f.mending === (i ? 'paste' : 'sleeve'));
      t.key.set(this.codeFor(i ? 'slot5' : 'slot4', o.device));
      c.count.set(n > 0 ? String(n) : ''); c.none.set(n === 0);
    }); else for (const c of this.chips) c.el.classList.remove('pack');
    this.tools.forEach((t, i) => {
      const g = f.gadgets[i], id = g?.id ?? '';
      if (this.toolSigns[i] === id) return;
      this.toolSigns[i] = id;
      t.el.querySelector('.sign')?.remove();
      t.el.classList.toggle('vacant', !g);
      if (g) { t.el.prepend(sign(g.id)); t.el.querySelector<HTMLElement>('.charge')!.style.setProperty('--n', String(GADGETS[g.id].charges)); }
    });
    f.gadgets.forEach((g, i) => {
      const t = this.tools[i]!, on = i === f.gadget, use = this.codeFor('gadget', o.device);
      // On a gamepad the use button swaps them while there is nothing to use.
      const swap = this.codeFor('gadgetNext', o.device) || (o.device === 'pad' ? this.codeFor('interact', 'pad') : '');
      t.on.set(on);
      t.key.set(on ? use : swap);
      t.fill.set('--v', (Math.floor((g.charge / GADGETS[g.id].charges) * 40) / 40).toFixed(3));
      t.empty.set(g.charge < 1 - 1e-6);
    });
    const paper = f.folding >= 0;
    this.folding.set(paper);
    PIECES.forEach((a, i) => { const t = this.folds[i]!; t.on.set(f.folding === i); t.key.set(this.codeFor(a, o.device)); });
    this.sheetKey.set(this.codeFor('stock', o.device));
    if (this.sheetShown !== f.stock) { this.sheetShown = f.stock; this.sheetTab.dataset.stock = String(f.stock); replay(this.sheetTab, 'dealt'); }
    if (paper) {
      this.name.set(KIND_NAMES[f.folding]!);
      this.stock.set(STOCKS[f.stock].name);
      this.mag.set(f.infiniteSheets ? '' : String(f.sheets[f.stock]));
      this.reserve.set(f.infiniteSheets ? 'no limit' : 'sheets');
      this.empty.set(!f.infiniteSheets && f.sheets[f.stock]! < BALANCE.fold.cost);
      this.lastMag = -1;
      return;
    }
    const w = f.weapon;
    if (!w) { this.name.set('Empty hands'); this.stock.set(f.slots.some(Boolean) ? 'Nothing in this place' : 'Find a weapon'); this.mag.set(''); this.reserve.set(''); this.empty.set(false); this.lastMag = -1; return; }
    this.name.set(WEAPONS[w.id].name);
    this.stock.set(f.reloadLeft > 0 ? 'Reloading' : RARITIES[w.rarity]!.name);
    this.mag.set(String(w.mag));
    this.reserve.set(f.infiniteReserve ? 'no limit' : String(f.refills[w.id]));
    this.empty.set(w.mag === 0);
    if (w.mag !== this.lastMag) { if (w.mag < this.lastMag) replay(this.magBox, 'tick'); this.lastMag = w.mag; }
  }

  /** The wind rose, and what fire and ink are doing to you. */
  private weather(o: HudFrame): void {
    const { f, sim } = o, w = sim.weather;
    const heading = (yaw: number): string => `rotate(${(-wrapAngle(yaw - o.yaw) / DEG).toFixed(0)}deg) scale(${(0.72 + clamp01(w.speed / BALANCE.wind.maxSpeed) * 0.34).toFixed(2)})`;
    this.wind.set('transform', heading(w.yaw));
    const soon = w.next !== null && w.turnsIn > 0;
    this.windOn.set(soon);
    if (soon) this.windNext.set('transform', `rotate(${(-wrapAngle(w.next! - o.yaw) / DEG).toFixed(0)}deg)`);
    this.windText.set(soon ? `Wind turns in ${Math.ceil(w.turnsIn)} s` : '');
    const [fire, ink, wet] = this.states as [{ on: Flag; text: Slot }, { on: Flag; text: Slot }, { on: Flag; text: Slot }];
    fire.on.set(f.alive && f.alight > 0); fire.text.set('On fire. Slide to put it out');
    ink.on.set(f.alive && f.inInk && f.alight <= 0); ink.text.set('In the ink. Get to higher ground');
    wet.on.set(f.alive && f.soaked > 0 && !f.inInk); wet.text.set('Soaked. You cannot catch fire');
  }

  private aim(o: HudFrame): void {
    const { f } = o;
    const w = f.weapon, spec = w ? WEAPONS[w.id] : null;
    const hidden = !f.alive || f.motion === 'glide' || f.motion === 'mantle' || o.scope > 0.5 || !spec;
    this.crossOff.set(hidden);
    if (spec && !hidden) {
      const kind = f.folding >= 0 ? 'pin' : spec.splash ? 'lob' : spec.pellets > 1 ? 'spray' : spec.scoped ? 'pin' : 'plus';
      if (kind !== this.kind) { this.kind = kind; for (const k of ['lob', 'spray', 'pin', 'plus']) this.cross.classList.toggle(k, k === kind); }
      const cone = currentSpreadDeg(f) + (spec.pellets > 1 ? spec.patternDeg * RARITIES[w!.rarity]!.spread : 0);
      const px = (Math.tan(cone * DEG) / Math.tan((o.fov * DEG) / 2)) * o.height * 0.5;
      this.crossGap.set('--gap', `${Math.max(3.5, px).toFixed(1)}px`);
      this.crossGap.set('opacity', f.sprinting ? '0.45' : '1');
    }
    this.scope.set('opacity', o.scope.toFixed(2));
    this.scope.set('visibility', o.scope > 0.01 ? 'visible' : 'hidden');
    if (o.scope > 0.01 && spec?.projectile) {
      this.scopeRange.set(o.range > 300 ? 'Out of range' : `${Math.round(o.range)} m`);
      const p = spec.projectile;
      [100, 150, 200].forEach((d, i) => {
        const angle = Math.atan((0.5 * p.gravity * d) / (p.speed * p.speed));
        this.drops[i]!.set('top', `calc(50% + ${((Math.tan(angle) / Math.tan((o.fov * DEG) / 2)) * o.height * 0.5).toFixed(1)}px)`);
      });
    }
  }

  private objective(o: HudFrame): void {
    this.slipHold = Math.max(0, this.slipHold - o.dt);
    // The defeat card has the top of the page to itself.
    if (!o.f.alive) { this.slipHold = 0; this.slipOn.set(false); return; }
    if (this.slipHold <= 0 && this.stamps.length && o.f.sinceHurt > 5 && o.f.sinceShot > 3 && !(o.yard?.drill.running || o.yard?.course.running || o.yard?.climb.running)) {
      const i = this.stamps.shift()!;
      this.note('New stamp', i.name, `${KINDS.find(([k]) => k === i.kind)![1]}, to wear from the title page`, 3);
      this.hooks?.stamped();
    }
    if (this.slipHold > 0) { this.slipOn.set(true); return; }
    if (o.match && o.f.away) {
      if (this.slipMode !== 'lamp') { this.slipMode = 'lamp'; replay(this.slip, 'pop'); }
      this.slipTitle.set('You leave in'); this.slipBig.set(String(Math.max(0, Math.ceil(BALANCE.flight.latest - o.sim.tick / 60)))); this.slipSmall.set('Or whenever you like');
      this.slipOn.set(true);
      return;
    }
    if (!o.yard) { this.slipMode = ''; this.slipOn.set(false); return; }
    const { drill, course, climb } = o.yard;
    if (drill.running) {
      if (this.slipMode !== 'drill') { this.slipMode = 'drill'; replay(this.slip, 'pop'); }
      this.slipTitle.set(drill.countdown > 0 ? 'Get ready' : `${Math.ceil(drill.left)} s left`);
      this.slipBig.set(String(drill.score));
      this.slipSmall.set(drill.streak > 1 ? `${drill.streak} in a row` : this.records.drill > 0 ? `Best ${this.records.drill}` : 'Hit the rings');
    } else if (course.running) {
      if (this.slipMode !== 'course') { this.slipMode = 'course'; replay(this.slip, 'pop'); }
      this.slipTitle.set(`Gate ${course.gate} of ${YARD.gates.length - 1}`);
      this.slipBig.set(course.time.toFixed(1));
      this.slipSmall.set(this.records.course > 0 ? `Best ${clock(this.records.course)}` : 'Follow the arrow');
    } else if (climb.running) {
      if (this.slipMode !== 'climb') { this.slipMode = 'climb'; replay(this.slip, 'pop'); }
      this.slipTitle.set('Fold your way up');
      this.slipBig.set(climb.time.toFixed(1));
      this.slipSmall.set(this.records.climb > 0 ? `Best ${clock(this.records.climb)}` : 'Reach the ring');
    } else { this.slipMode = ''; this.slipOn.set(false); return; }
    this.slip.style.setProperty('--fit', '1');
    this.slipOn.set(true);
  }

  /** Points at the next course gate or the high ring, or at dry ground, on screen or at its edge. */
  private waypoint(o: HudFrame): void {
    const c = o.yard?.course, up = !!o.yard && !c!.running && o.yard.climb.running;
    const g = up ? YARD.ring : c?.running ? YARD.gates[c.gate]! : null, dry = o.match && this.dryAt && this.dryAt.far > 0 && o.f.here ? this.dryAt : null;
    this.wayOn.set(g !== null || dry !== null);
    if (!g && !dry) return;
    const at: Vector3 = g ? v.set(g.x, GROUND + g.h + (up ? 2.2 : 3.9), g.z) : v.set(dry!.x, Math.max(o.sim.level.heightAt(dry!.x, dry!.z) + 4, o.f.pos.y - 8), dry!.z);
    const far = Math.hypot(at.x - o.f.pos.x, at.z - o.f.pos.z);
    at.applyMatrix4(o.camera.matrixWorldInverse);
    const behind = at.z > -0.1;
    if (!behind) at.applyMatrix4(o.camera.projectionMatrix);
    const rx = 0.42, ry = 0.36;
    let x = behind ? at.x : at.x * 0.5, y = behind ? -Math.abs(at.y) - Math.abs(at.x) * 0.2 : at.y * 0.5;
    const edge = Math.max(Math.abs(x) / rx, Math.abs(y) / ry);
    let turn = 180;
    if (behind || edge > 1) { const k = 1 / Math.max(edge, 1e-3); x *= k; y *= k; turn = Math.atan2(x, y) / DEG; }
    this.way.set('transform', `translate(${((0.5 + x) * o.width).toFixed(1)}px, ${((0.5 - y) * o.height).toFixed(1)}px)`);
    this.way.set('--turn', `${turn.toFixed(0)}deg`);
    this.wayText.set(`${Math.round(far)} m`);
  }

  /** What belongs to a match and to nothing else: the ink's clock, who is left, where you are and where to go. */
  private matchBoard(o: HudFrame, match: MatchMode): void {
    const { f, sim, dt } = o, { flood } = match;
    const high = f.away || (f.flight && f.pos.y > sim.level.heightAt(f.pos.x, f.pos.z) + 26);
    this.inLamp.set(f.away); this.aloft.set(high);
    this.map.update(match, sim, f, o.yaw, dt);
    this.timerWord.set(flood.stage === 'calm' ? 'Ink rises in' : flood.stage === 'rise' ? 'Ink rising' : 'Last hill sinking');
    this.timer.set(flood.stage === 'sink' && flood.left <= 0 ? '' : minutes(Math.max(0, Math.ceil(flood.left))));
    this.timerOn.set(flood.stage !== 'calm');
    this.pips.forEach((p, i) => p.set(i < flood.phase));
    this.left.set(String(match.left)); this.defeats.set(String(f.tally.defeats));

    // Names of the places stand over them until you are down.
    const c = high && this.lesson && !this.lesson.hidden ? this.lesson : null, em = c ? parseFloat(getComputedStyle(this.root).fontSize) : 0, cx = c ? c.offsetLeft : 0, cy = c ? c.offsetTop : 0, cw = c ? c.offsetWidth : 0, ch = c ? c.offsetHeight : 0;
    LANDMARKS.forEach((l, i) => {
      const { style, far } = this.signs[i]!;
      if (!high) { style.set('opacity', '0'); return; }
      const d = Math.hypot(l.x - f.pos.x, l.z - f.pos.z);
      v.set(l.x, Math.max(18, sim.level.heightAt(l.x, l.z)) + 22, l.z).project(o.camera);
      const x = (v.x * 0.5 + 0.5) * o.width, y = (0.5 - v.y * 0.5) * o.height, under = c !== null && x > cx - em * 5 && x < cx + cw + em * 5 && y > cy - em && y < cy + ch + em * 4;
      const seen = v.z < 1 && Math.abs(v.x) < 1.15 && Math.abs(v.y) < 1.1 && !under;
      style.set('opacity', seen ? '1' : '0');
      if (!seen) return;
      style.set('transform', `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`);
      far.set(`${Math.round(d)} m`);
    });

    // Where you are, said once you have been there for a moment.
    const here = f.here && !high ? match.place(f) : null;
    if (here && here !== 'wilds' && here !== this.place) {
      this.placeFor += dt;
      if (this.placeFor > 0.8 && this.slipHold <= 0) { this.place = here; this.placeFor = 0; this.note('Welcome to', PLACES[here].name, PLACES[here].note, 3.4); }
    } else this.placeFor = 0;

    // Under the next line, dry ground is worth an arrow. Early in a phase it is only a word.
    this.dryIn -= dt;
    const low = f.here && !f.flight && flood.stage !== 'sink' && f.pos.y < flood.nextAt(f.pos.x, f.pos.z) + HEAD, soon = flood.stage === 'rise' || flood.left < 45;
    if (this.dryIn <= 0) { this.dryIn = 0.5; this.dryAt = low && soon ? this.map.dry(match, f) : null; }
    if (!low) this.dryAt = null;
    this.under.on.set(low && !f.inInk && f.alight <= 0);
    this.under.text.set(flood.stage === 'rise' ? 'The ink is coming here. Go up' : 'This goes under next');
  }

  hideNumbers(): void { for (const n of this.nums) { n.age = 9; n.life = 0; n.el.style.opacity = '0'; } }
}
