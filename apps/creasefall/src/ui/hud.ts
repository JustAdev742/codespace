import type { Camera, Vector3 } from 'three/webgpu';
import { Vector3 as V3 } from 'three/webgpu';
import { BALANCE, RARITIES, WEAPONS } from '../config/balance.ts';
import type { WeaponId } from '../config/balance.ts';
import { DEG, clamp01, wrapAngle, yawOf } from '../core/math.ts';
import type { Vec3 } from '../core/math.ts';
import type { Records, Settings } from '../game/settings.ts';
import { inputName } from '../game/settings.ts';
import type { Action } from '../game/settings.ts';
import type { Fighter } from '../sim/fighter.ts';
import type { Sim } from '../sim/sim.ts';
import type { SimEvent } from '../sim/types.ts';
import { currentSpreadDeg } from '../sim/weapons.ts';
import { GROUND, YARD } from '../sim/yard.ts';
import type { YardMode } from '../sim/yardMode.ts';
import type { Device } from '../input/input.ts';
import { Flag, Slot, Style, h, replay, svg } from './dom.ts';
import { weaponIcon } from './icons.ts';

export interface HudFrame {
  sim: Sim; mode: YardMode; f: Fighter; alpha: number; dt: number; camera: Camera;
  yaw: number; pitch: number; fov: number; scope: number; width: number; height: number;
  device: Device; range: number;
}

const v = new V3();
const CAUSE: Record<string, string> = { fall: 'a long fall', ink: 'the ink' };
export const clock = (t: number): string => `${t.toFixed(2)} s`;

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
  private readonly magBox: HTMLElement;
  private readonly tabs: Array<{ el: HTMLElement; img: HTMLImageElement; on: Flag; key: Slot; shown: string }> = [];
  private readonly cross: HTMLElement; private readonly crossGap: Style; private readonly crossOff: Flag; private kind = '';
  private readonly marker: HTMLElement;
  private readonly prompt: HTMLElement; private readonly promptKey: Slot; private readonly promptBox: HTMLElement; private readonly promptText: Slot; private readonly promptOn: Flag;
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
  private slipHold = 0;
  private slipMode = '';
  private lastMag = -1;
  private low2 = 0;

  constructor(settings: Settings, records: Records) {
    this.settings = settings; this.records = records;
    const s = (el: Element): Slot => new Slot(el);
    const el = (cls: string, ...c: Array<Node | string>): HTMLElement => h('div', { class: cls }, ...c);

    // Vitals: a ruler with a strip of laminate lying over it.
    const hp = el('hp-num'), lam = el('lam-num'), hpBar = el('hp-fill'), lamBar = el('lam-fill');
    const ticks = svg('svg', { class: 'ticks', viewBox: '0 0 100 10', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    for (let i = 1; i < 50; i++) ticks.append(svg('rect', { x: i * 2 - 0.12, y: 0, width: 0.24, height: i % 5 === 0 ? (i % 25 === 0 ? 7 : 5) : 2.6 }));
    const vitals = el('vitals sheet', el('lam-row', el('lam-track', lamBar), lam), el('hp-row', el('hp-track', hpBar, ticks as unknown as Node), hp));
    this.health = s(hp); this.laminate = s(lam); this.healthBar = new Style(hpBar); this.laminateBar = new Style(lamBar);
    this.low = new Flag(vitals, 'low');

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
      this.tabs.push({ el: tab, img, on: new Flag(tab, 'on'), key: s(key), shown: '' });
    }
    const weapon = el('weapon', el('gun sheet', el('gun-words', name, stock), this.magBox), tabs);

    this.cross = el('cross', ...['t', 'r', 'b', 'l'].map((k) => el(`tick ${k}`)), el('dot'), el('ring'));
    this.crossGap = new Style(this.cross); this.crossOff = new Flag(this.cross, 'off');
    this.marker = el('hit', el('h1'), el('h2'), el('h3'), el('h4'));

    const pk = el('key'), pt = el('prompt-text');
    this.prompt = el('prompt sheet', pk, pt);
    this.prompt.dataset.do = 'interact';
    this.promptBox = pk;
    this.promptKey = s(pk); this.promptText = s(pt); this.promptOn = new Flag(this.prompt, 'on');

    const wing = svg('svg', { viewBox: '0 0 120 26', 'aria-hidden': 'true' }, svg('path', { d: 'M4 20 L60 5 L116 20', class: 'plane-back' }), svg('path', { d: 'M4 20 L60 5 L116 20', class: 'plane-left', pathLength: 100 }));
    const plane = el('plane', wing as unknown as Node);
    this.plane = new Style(plane); this.planeOn = new Flag(plane, 'on');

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
    this.root = el('hud', bleed, scope, this.numLayer, arrowSvg as unknown as Node, way, this.cross, this.marker, plane, this.prompt, this.slip, vitals, weapon, this.card, this.live);
  }

  private keyFor(a: Action, device: Device): string {
    const b = this.settings.bindings[a];
    return inputName(device === 'pad' ? b[2] : b[0] || b[1]) || 'Not set';
  }

  // ---------------------------------------------------------------- events

  handle(ev: SimEvent, sim: Sim, me: number): void {
    switch (ev.type) {
      case 'damage': {
        if (ev.target === me) {
          if (ev.source !== me) {
            const a = this.arrows[this.arrowNext = (this.arrowNext + 1) % this.arrows.length]!;
            const by = sim.fighters[ev.source]!;
            a.at = { x: by.pos.x, y: by.pos.y, z: by.pos.z }; a.t = 1.5;
          }
          this.low2 = Math.min(1, this.low2 + ev.amount / 55);
          if (ev.defeated) this.showDefeat(ev, sim);
        } else if (ev.source === me) {
          this.mark(ev.defeated ? 'down' : ev.headshot ? 'head' : ev.toHealth > 0 ? 'body' : 'film');
          if (this.settings.damageNumbers) this.number(ev.point, ev.amount, ev.headshot ? 'head' : ev.toHealth > 0 ? 'body' : 'film', ev.target);
        }
        break;
      }
      case 'disc': if (ev.fighter === me) { this.mark(ev.bull ? 'head' : 'body'); this.number(ev.point, ev.points, ev.bull ? 'head' : 'body', -2 - ev.disc, '+'); } break;
      case 'refold': if (ev.fighter === me) this.cardOn.set(false); break;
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

  private note(title: string, big: string, small: string, hold = 2.6): void {
    this.slipMode = 'note'; this.slipHold = hold;
    this.slipTitle.set(title); this.slipBig.set(big); this.slipSmall.set(small);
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
    const f = sim.fighters[ev.target]!, r = f.report!;
    const self = r.by === f.id;
    const by = sim.fighters[r.by]!;
    const weapon = ev.cause in WEAPONS ? WEAPONS[ev.cause as WeaponId] : null;
    const who = self ? (weapon ? 'Your own shot' : CAUSE[ev.cause] ?? ev.cause) : by.name;
    const facts = h('dl', {});
    const fact = (k: string, val: string): void => { facts.append(h('dt', {}, k), h('dd', {}, val)); };
    if (weapon) fact('With', weapon.name);
    if (!self) {
      const side = wrapAngle(r.bearing - f.yaw) / DEG;
      const from = Math.abs(side) < 35 ? 'in front' : Math.abs(side) > 145 ? 'behind' : side > 0 ? 'your left' : 'your right';
      fact('From', `${from}, ${Math.max(1, Math.round(r.distance))} m away`);
      fact('They had left', `${Math.ceil(by.health)} health, ${Math.ceil(by.laminate)} laminate`);
    }
    fact('Last hit', `${ev.amount}${ev.headshot ? ', to the head' : ''}`);
    this.card.replaceChildren(h('h2', {}, 'Unfolded'), h('p', { class: 'by' }, self ? 'By ' : 'By ', h('strong', {}, who)), facts, h('div', { class: 'refold' }, h('span', {}, 'Folding you back up'), h('i', {})));
    (this.card.querySelector('.refold i') as HTMLElement).style.animationDuration = `${BALANCE.yard.playerRefold}s`;
    this.cardOn.set(true);
  }

  // ---------------------------------------------------------------- frame

  update(o: HudFrame): void {
    const { f, sim } = o;
    const hp = Math.ceil(f.health), lam = Math.ceil(f.laminate);
    this.health.set(String(hp)); this.laminate.set(lam > 0 ? String(lam) : '');
    this.healthBar.set('--v', (f.health / BALANCE.body.maxHealth).toFixed(3));
    this.laminateBar.set('--v', (f.laminate / BALANCE.body.maxLaminate).toFixed(3));
    const danger = f.alive && f.health <= 35;
    this.low.set(danger);
    this.low2 = Math.max(0, this.low2 - o.dt * 1.3);
    this.bleed.set('opacity', clamp01(this.low2 * 0.75 + (danger ? 0.42 : 0) + (f.inInk && f.alive ? 0.35 : 0)).toFixed(2));

    this.weapons(o);
    this.aim(o);
    this.objective(o);
    this.waypoint(o);

    // Out of the way while aiming; the binding still works.
    const it = f.alive && f.ads < 0.3 ? sim.nearestInteractable(f) : null;
    this.promptOn.set(it !== null);
    if (it) {
      this.promptBox.hidden = o.device === 'touch';
      this.promptKey.set(this.keyFor('interact', o.device)); this.promptText.set(it.label);
    }

    const gliding = f.motion === 'glide';
    this.planeOn.set(gliding);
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
      t.key.set(o.device !== 'keys' ? '' : inputName(this.settings.bindings[`slot${i + 1}` as Action][0]));
    });
    const w = f.weapon;
    if (!w) return;
    this.name.set(WEAPONS[w.id].name);
    this.stock.set(f.reloadLeft > 0 ? 'Reloading' : RARITIES[w.rarity]!.name);
    this.mag.set(String(w.mag));
    this.reserve.set(f.infiniteReserve ? 'no limit' : String(w.reserve));
    this.empty.set(w.mag === 0);
    if (w.mag !== this.lastMag) { if (w.mag < this.lastMag) replay(this.magBox, 'tick'); this.lastMag = w.mag; }
  }

  private aim(o: HudFrame): void {
    const { f } = o;
    const w = f.weapon, spec = w ? WEAPONS[w.id] : null;
    const hidden = !f.alive || f.motion === 'glide' || f.motion === 'mantle' || o.scope > 0.5 || !spec;
    this.crossOff.set(hidden);
    if (spec && !hidden) {
      const kind = spec.splash ? 'lob' : spec.pellets > 1 ? 'spray' : spec.scoped ? 'pin' : 'plus';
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
    const { drill, course } = o.mode;
    this.slipHold = Math.max(0, this.slipHold - o.dt);
    // The defeat card has the top of the page to itself.
    if (!o.f.alive) { this.slipHold = 0; this.slipOn.set(false); return; }
    if (this.slipHold > 0) { this.slipOn.set(true); return; }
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
    } else { this.slipMode = ''; this.slipOn.set(false); return; }
    this.slipOn.set(true);
  }

  /** Points at the next course gate, on screen or at its edge. */
  private waypoint(o: HudFrame): void {
    const c = o.mode.course;
    this.wayOn.set(c.running);
    if (!c.running) return;
    const g = YARD.gates[c.gate]!;
    const at: Vector3 = v.set(g.x, GROUND + g.h + 3.9, g.z);
    const far = Math.hypot(g.x - o.f.pos.x, g.z - o.f.pos.z);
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

  hideNumbers(): void { for (const n of this.nums) { n.age = 9; n.life = 0; n.el.style.opacity = '0'; } }
}
