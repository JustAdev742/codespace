// The night, sewn on a strip of linen: a picture for everything they said, and who said it.

import type * as THREE from 'three';
import type { Detail, ThingId } from '../sim/tale.ts';
import { Press, sheet } from '../render/draft.ts';
import { FEET, OVER, keepsake, satin, type Hoop, type Keepsake, type Span } from '../render/hoop.ts';
import { heightFor, type Likeness } from '../render/likeness.ts';
import { Capital, extent, nameFor, strongest } from '../sim/sayings.ts';
import { LongCloth } from '../render/longcloth.ts';
import { CRIES } from '../sim/cries.ts';
import { eyesBy } from '../sim/eyes.ts';
import { wears } from '../sim/past.ts';
import type { CryId, Deed, Eyes, World } from '../sim/types.ts';
import { clamp, smooth } from '../sim/vec.ts';
import { ITS_HER } from '../sim/words/again.ts';
import { wrapLines } from '../ui/font.ts';
import { capSize, lowTop } from '../ui/menu.ts';
import { fingers, page } from '../ui/page.ts';
import { INK, RED, archway, bare, sprig, tape } from '../ui/sewn.ts';
import type { Kept } from './film.ts';
import type { Show } from './show.ts';
import { CUSHION, byThen, closing, fromHere, overTheHill, trusted, whatBecame } from './witness.ts';

/** More than this and nobody could make any of them out. */
const MOST = 6;
/** One picture to a bar. */
const EACH = 1.5;
/** Before the first of them. */
const LEAD = 0.75;

interface Page {
  cry: CryId;
  who: number;
  deed: Deed | undefined;
  keep: Keepsake;
  /** And the same thing, painted: what was there. */
  paint: THREE.WebGLRenderTarget;
}

/** And the last word on it: what they had made of her by the time she got there. */
interface Fame {
  hero: number;
  name: string;
  thing: ThingId;
  keep: Keepsake;
  /** What goes under it, if it isn't only who said so. */
  under?: string;
}

/** Everything about where things go, in pixels. */
interface Plan {
  /** Where each picture has the middle of her, and where the cloth can be rolled up to once it has been sewn. */
  at: number[];
  ends: number[];
  /** How big each is. */
  d: number;
  /** The middle of the cloth, how high it is, and the line they all stand on. */
  mid: number;
  high: number;
  ground: number;
}

export class Album {
  readonly cloth = new LongCloth();
  readonly el = document.createElement('div');
  /** One more picture is being sewn. */
  onSew: (cry: CryId | ThingId, n: number) => void = () => undefined;
  /** The last line is being sewn. */
  onLine: (told: boolean) => void = () => undefined;
  private pages: Page[] = [];
  private fame: Fame[] = [];
  private figures: HTMLElement[] = [];
  private trees: HTMLElement[] = [];
  private last: HTMLElement | null = null;
  private words: { night: number; line: string } | null = null;
  private plan: Plan = { at: [], ends: [], d: 1, mid: 0, high: 1, ground: 0 };
  /** Things that were seen without anybody saying so. They don't go in it. */
  private odd: { prop: string; keep: Keepsake | null; paint: THREE.WebGLRenderTarget }[] = [];
  private t = -1;
  private edge = 0;
  private sewn = 0;
  private told = false;
  private lined = false;
  /** Which of the two of them it is. */
  private as: 0 | 1 = 0;

  constructor() {
    this.el.style.cssText = 'position:absolute;inset:0;z-index:3;pointer-events:none;overflow:hidden;transition:opacity .3s ease';
  }

  /** Keeps what the shouter saw, at the moment they said so, of whichever of them it was. */
  add(show: Show, world: World, cry: CryId, who: number, of = 0, deed: Deed | undefined = world.record.at(-1)): void {
    const p = eyesBy(world, who);
    const h = world.heroes[of];
    const told = show.told[of];
    if (!p || !h || !told) return;
    this.as = wears(world.past);
    const hoop: Hoop = show.hoop;
    const keep = hoop.keep(show.r, world, h, told, cry, p);
    const cam = hoop.cam.clone();
    if (cry === 'giant') {
      // The two things that made one of her are at the top and the bottom of it: a light on the ground, and what it did to the wall.
      cam.fov = (2 * Math.atan(Math.tan((cam.fov * Math.PI) / 360) * 1.24) * 180) / Math.PI;
      cam.rotateX(-0.07);
    }
    this.pages.push({ cry, who, deed, keep, paint: show.truly(cam, who, fingers() ? 512 : 768, of) });
  }

  /** Before there was ever a night: what one person saw, across a river, with the sun in her eyes. */
  ferry(show: Show, world: World, who: number, cry: CryId): void {
    const s = world.first?.souls.find((q) => q.id === who);
    const h = world.heroes[0];
    const told = show.told[0];
    if (!s || !h || !told) return;
    const p: Eyes = { id: s.id, name: s.name, pos: s.pos, yaw: s.yaw };
    const keep = show.hoop.keep(show.r, world, h, told, cry, p, true);
    this.pages.push({ cry, who, deed: world.record.at(-1), keep, paint: show.truly(show.hoop.cam, who, fingers() ? 512 : 768) });
  }

  /** If nobody said anything all night, there is still what the last of them saw from where he was lying. */
  lying(show: Show, world: World, who: number): void {
    const p = world.people.find((q) => q.id === who);
    const h = world.heroes[0];
    const told = show.told[0];
    if (!p || !h || !told || p.spent.length > 0) return;
    const down = { ...p, pos: { ...p.pos, y: p.pos.y - 1.05 } };
    const keep = show.hoop.keep(show.r, world, h, told, 'giant', down);
    this.odd.push({ prop: 'back', keep, paint: show.truly(show.hoop.cam, who, fingers() ? 512 : 768) });
  }

  /** And if all of them went home without her, there is what nobody saw. */
  alone(show: Show, world: World): void {
    const h = world.heroes[0];
    if (!h || world.ending !== 'dead') return;
    const cam = show.hoop.cam.clone();
    const far = Math.max(0.1, Math.hypot(h.pos.x, h.pos.z));
    const a = Math.atan2(h.pos.x / far, h.pos.z / far) + 0.3;
    cam.position.set(h.pos.x + Math.sin(a) * 4.4, h.pos.y + 1.2, h.pos.z + Math.cos(a) * 4.4);
    cam.lookAt(h.pos.x, h.pos.y + 0.95, h.pos.z);
    cam.fov = 36;
    cam.aspect = 1;
    this.odd.push({ prop: 'up', keep: null, paint: show.truly(cam, -1, fingers() ? 512 : 768) });
  }

  /** What was sewn when that was first said, and what was there. */
  find(d: Detail): Kept | null {
    const { truth } = d;
    if (truth.deed === 'ferry') {
      const p = this.pages.find((q) => q.deed?.prop === 'goat');
      if (!p) return null;
      // Nobody ever sewed the river. It was only ever there.
      return { keep: truth.prop === 'goat' ? p.keep : null, paint: p.paint.texture, broad: p.paint.width / p.paint.height };
    }
    if (truth.deed !== 'bonfire' && truth.deed !== 'pass') return null;
    // He was asleep at the time.
    if (truth.prop === 'asleep' || truth.prop === 'scroll' || truth.prop === 'stood' || truth.prop === 'rolled') return { keep: null, paint: null, broad: 1 };
    const o = this.odd.find((q) => q.prop === truth.prop);
    if (o) return { keep: o.keep, paint: o.paint.texture, broad: 1 };
    const p = this.pages.find((q) => q.deed !== undefined && q.deed.at === truth.at && q.deed.prop === truth.prop);
    return p ? { keep: p.keep, paint: p.paint.texture, broad: p.paint.width / p.paint.height } : null;
  }

  private static drop(p: Page): void {
    p.keep.dispose();
    p.paint.dispose();
  }

  /** Everybody, as they were called over breakfast, from in front, with all of it on. */
  private became(show: Show, world: World): void {
    const { country } = world;
    if (!country || (!country.town.fed && !world.fair)) return;
    this.as = wears(world.past);
    world.heroes.forEach((h, i) => {
      const it = country.life[i]?.known.at(-1);
      const her = show.likenessOf(i);
      if (!it?.name || it.said.length === 0 || !her) return;
      this.fame.push({ hero: h.id, name: it.name, thing: (strongest(it.said)[0] as Detail).thing, keep: Album.worn(show, her, it.said, it.gaps) });
    });
  }

  /** Somebody, with that on, from in front. */
  private static worn(show: Show, her: Likeness, said: readonly Detail[], gaps: Parameters<Likeness['wear']>[1]): Keepsake {
      // As far up the cloth as anything else that is sewn on it, and as wide as it has to be.
      const tall = clamp((heightFor(said, 2.1) * 0.875) / (0.94 - FEET) / (0.5 / OVER), 2.6, 9);
      const broad = clamp(Math.max(...said.map((s) => (extent(s)?.[0] ?? 0.4) * 2.3)) / tall, 1, 1.8);
      her.wear(said, gaps);
      her.only = null;
      her.look(tall, 0.12, broad, 0, 0.5 + (0.5 * FEET) / OVER);
      her.cut();
      her.update(1 / 60, her.facing);
      const press = new Press(512, broad);
      const to = sheet(512, broad);
      her.draw(show.r, press, to);
      press.dispose();
      const m = satin(to);
      her.face(m, OVER * broad, OVER);
      const big = her.bigEyes();
      if (big) {
        const [a, b] = big;
        const out = Math.max(0.034, (Math.abs(b.x - a.x) * OVER * broad) / 2);
        const mid = ((a.x + b.x) / 2) * OVER * broad;
        (m.uniforms.uEyes!.value as THREE.Vector4).set(mid - out, a.y * OVER, mid + out, b.y * OVER);
      }
      return keepsake(show.r, to, m, broad);
  }

  clear(): void {
    for (const p of [...this.pages, ...this.fame]) this.cloth.on.remove(p.keep.mesh);
    for (const p of this.pages) Album.drop(p);
    for (const f of this.fame) f.keep.dispose();
    this.fame = [];
    for (const o of this.odd) {
      o.keep?.dispose();
      o.paint.dispose();
    }
    this.pages = [];
    this.odd = [];
    this.figures = [];
    this.trees = [];
    this.last = null;
    this.words = null;
    this.hushed = false;
    this.el.replaceChildren();
    this.cloth.group.visible = false;
    this.t = -1;
  }

  /** It was the other side of the hill. */
  private market = false;

  get running(): boolean {
    return this.t >= 0 && !this.finished;
  }

  get finished(): boolean {
    return this.t > this.length;
  }

  private get length(): number {
    return LEAD + this.many * EACH + 1.2;
  }

  /** How many pictures there are on it, of one sort and the other. */
  private get many(): number {
    return this.pages.length + this.fame.length;
  }

  skip(): void {
    if (this.running) this.t = Math.max(this.t, this.length - 0.05);
  }

  open(show: Show, world: World, last: number | null): void {
    this.became(show, world);
    // Too many to go in a row: keep the ones most people believed.
    const most = MOST - this.fame.length;
    if (this.pages.length > most) {
      const best = [...this.pages].sort((a, b) => (b.deed?.believed ?? 0) - (a.deed?.believed ?? 0)).slice(0, most);
      for (const p of this.pages) if (!best.includes(p)) Album.drop(p);
      this.pages = this.pages.filter((p) => best.includes(p));
    }
    const town = world.country?.town;
    const name = (i: number): string | null => world.country?.life[i]?.known.at(-1)?.name ?? null;
    const known = town?.fed ? name(0) : undefined;
    const { fair, upland } = world;
    this.market = fair !== null;
    this.words = { night: world.seed, line: world.country?.snipped.length ? CUSHION : fair && upland ? overTheHill({ hem: upland.hem.lit, hers: fair.won !== 1 }, name(0), world.seed) : closing(world.ending ?? 'silent', last, world.seed, this.pages.length, known, town?.fed && world.heroes.length > 1 ? name(1) : null) };
    this.hang(world);
  }

  /** And all of it, when there isn't going to be any more: what each of them was, and what has become of it, and where she is from. */
  whole(show: Show, world: World): void {
    const c = world.cost;
    if (!c) return;
    const { pieces, given } = c.kept;
    pieces.forEach((p, i) => {
      const her = show.likenessOf(p.hero) ?? show.likenessOf(0);
      if (!her) return;
      const to = given.find((g) => g.part === p.said.part)?.to ?? null;
      this.fame.push({ hero: p.hero, name: nameFor([p.said]) ?? '', thing: p.said.thing, under: whatBecame(p.said.truth.prop, i, to), keep: Album.worn(show, her, [p.said], []) });
    });
    // Nobody has got anything to add to that, and nobody is to make a sound.
    this.hushed = true;
    this.words = { night: world.seed, line: fromHere(c.hands?.names.filter(Boolean) ?? [], given.length, pieces.length) };
    this.hang(world);
  }
  private hushed = false;

  private hang(world: World): void {
    for (const p of [...this.pages, ...this.fame]) this.cloth.on.add(p.keep.mesh);
    this.cloth.group.visible = this.many > 0;
    this.t = 0;
    this.edge = -page.w * 0.12;
    this.sewn = 0;
    this.lined = false;
    this.told = world.ending === 'told';
    this.layout();
  }

  layout(): void {
    if (!this.words) return;
    const px = Math.min(2, devicePixelRatio);
    const [W, H] = [page.w, page.h];
    const size = capSize();
    const all = [...this.pages, ...this.fame];
    const n = all.length;
    // The widest any of the writing may be.
    const slot = Math.min((W * 0.92) / Math.max(n, 1), H * 0.5);
    const seen = new Map<number, number>();
    const small = size * Math.min(0.74, 0.44 + slot / H / 1.5);
    const fit = (text: string, s: number): string[] => wrapLines(text, (slot * 0.86 * 14) / s);
    // The words first, because the cloth has to be big enough for them.
    const said = (p: Page | Fame): [string, string] => {
      if ('name' in p) return [Capital(p.name), p.under ?? byThen(p.hero, this.fame.length, this.words?.night ?? 0, this.market, this.as)];
      const before = seen.get(p.who) ?? 0;
      seen.set(p.who, before + 1);
      const knew = p.deed?.shout?.endsWith(ITS_HER) ? ITS_HER : '';
      return [CRIES[p.cry].shout + knew, trusted(p.who, this.words?.night ?? 0, before, this.as)];
    };
    const words = all.map((p, i) => {
      const [shout, who] = said(p);
      const c = bare([...fit(shout, size * 0.96).map((text) => ({ text, size: size * 0.96, thread: { ...RED, weight: 2.2 } })), ...fit(who, small).map((text) => ({ text, size: small, thread: INK }))], px, i * 9 + 4);
      return { c, label: `“${shout}” ${who}.`, wide: c.width / px, high: c.height / px };
    });
    const text = Math.max(0, ...words.map((w) => w.high));
    // A tenth of it, top and bottom, is border.
    const spans = all.map((p) => p.keep.spans());
    /** From the middle of her to the edge of everything that belongs with her. */
    const box = (i: number, d: number): Span => {
      const half = (words[i] as (typeof words)[number]).wide / 2 + size * 0.2;
      const { all } = spans[i] as (typeof spans)[number];
      return [Math.min(all[0] * d, -half), Math.max(all[1] * d, half)];
    };
    const width = (d: number): number => all.reduce((sum, _, i) => sum + box(i, d)[1] - box(i, d)[0], 0);
    // As big as there is height for, or as big as will fit side by side with a finger's breadth between.
    const finger = size * 0.7;
    const room = W * 0.9;
    // The last line goes between the cloth and whatever there is to press.
    const big = size * 1.08;
    const strip = tape(wrapLines(this.words.line, ((W * (H < 560 ? 0.93 : 0.8) - big * 2) * 14) / big), { size: big }, px, 77);
    const floor = lowTop();
    const top = Math.max(H * 0.052 - Math.max(0, 560 - H) * 0.05, 6);
    const most = Math.min(H * 0.655, floor - strip.height / px - size * 0.5 - top);
    // The writing goes under whatever hangs down furthest.
    const hang = Math.max(0, ...spans.map((s) => s.under));
    const drop = (d: number): number => Math.max(size * 0.8, hang * d + size * 0.3);
    let d = H * 0.47;
    while (d > H * 0.12 && (width(d) + (n - 1) * finger > room || d * 0.9 + text + drop(d) + size * 0.7 > most * 0.79)) d *= 0.99;
    const least = text + drop(d) + size * 0.7;
    const high = (d * 0.9 + least) / 0.79;
    const mid = Math.max(high / 2 + top, Math.min(H * 0.375, top + most - high / 2));
    const ground = mid - high / 2 + high * 0.105 + d * 0.9;
    // Whatever is left over goes between them, up to a point, and the rest at the two ends.
    const between = n > 1 ? Math.min((room - width(d)) / (n - 1), H * (n < 4 ? 0.3 : 0.2)) : 0;
    let x = W * 0.47 - (width(d) + between * (n - 1)) / 2;
    const at: number[] = [];
    const ends: number[] = [];
    all.forEach((_, i) => {
      const [a, b] = box(i, d);
      at.push(x - a);
      x += b - a;
      ends.push(x + (i < n - 1 ? between * 0.75 + size * 0.6 : Math.min(high * 0.06 + size * 2.2, Math.max(high * 0.06 + size * 0.5, W * 0.965 - x))));
      x += between;
    });
    this.plan = { at, ends, d, mid, high, ground };
    this.cloth.hang({ mid, high, ground });

    this.figures = all.map((_, i) => {
      const { c, label } = words[i] as (typeof words)[number];
      const x = at[i] as number;
      const s = this.cloth.sag(x);
      const f = document.createElement('figure');
      f.style.cssText = `position:absolute;left:${x}px;top:${ground + s.down + drop(d)}px;transform:translateX(-50%) rotate(${s.turn}rad);margin:0;clip-path:inset(-10% 100% -10% 0);transition:clip-path .6s ease-out`;
      f.setAttribute('role', 'img');
      f.setAttribute('aria-label', label);
      f.append(c);
      return f;
    });
    this.trees = Array.from({ length: Math.max(0, n - 1) }, (_, i) => {
      const from = (at[i] as number) + (spans[i] as (typeof spans)[number]).low[1] * d;
      const to = (at[i + 1] as number) + (spans[i + 1] as (typeof spans)[number]).low[0] * d;
      const x = (from + to) / 2;
      const tall = Math.min(d * 0.5, (to - from - size * 0.5) / 0.6);
      // Two of them can be too close together for anything to grow there.
      if (tall < d * 0.24) return document.createElement('i');
      const gate = i === this.pages.length - 1;
      const c = (gate ? archway : sprig)(tall, px, i * 3 + (this.words?.night ?? 0));
      c.style.cssText += `;position:absolute;left:${x}px;top:${ground + this.cloth.sag(x).down - tall + 2}px;margin-left:${-tall * (gate ? 0.43 : 0.28)}px;clip-path:inset(100% 0 0 0);transition:clip-path .55s ease-out`;
      return c;
    });
    const end = document.createElement('p');
    const low = mid + high / 2;
    // With no cloth to go under it goes up in the sky, and leaves her in the field.
    const line = n > 0 ? low + (floor - low) * 0.5 : H * 0.17;
    end.style.cssText = `position:absolute;left:50%;top:${line}px;transform:translate(-50%,-50%) rotate(-.25deg);margin:0;opacity:0;transition:opacity .8s ease`;
    end.setAttribute('aria-label', this.words.line);
    end.append(strip);
    this.last = end;
    this.el.replaceChildren(...this.trees, ...this.figures, end);
  }

  update(dt: number, cam: THREE.PerspectiveCamera): void {
    if (this.t < 0) return;
    this.t += dt;
    const { d, at, ends, ground } = this.plan;
    const n = this.many;
    // On to the next one as each is finished, and a little way past the last. The rest is for some other night.
    const next = Math.min(n, Math.floor((this.t - LEAD + 0.55) / EACH) + 1);
    const to = this.t < LEAD - 0.55 ? -page.w * 0.1 : (ends[Math.max(1, next) - 1] ?? 0);
    this.edge += (to - this.edge) * (1 - Math.exp(-dt * 6.5));
    this.cloth.update(cam, this.edge);
    [...this.pages, ...this.fame].forEach((p, i) => {
      const x = at[i] as number;
      const s = this.cloth.sag(x);
      const from = LEAD + i * EACH;
      if (this.t > from && this.sewn <= i) {
        this.sewn = i + 1;
        if (this.t < from + 0.5 && !this.hushed) this.onSew('name' in p ? p.thing : p.cry, i);
      }
      const m = p.keep.mesh;
      m.renderOrder = 92;
      // Nothing floats.
      m.position.set(x - page.w / 2, page.h / 2 - (ground + s.down) - (FEET / 2 + p.keep.spans().over) * d, 0);
      m.rotation.z = -s.turn;
      m.scale.setScalar(d);
      m.material.uniforms.uDone!.value = smooth((this.t - from) / 1.35);
      const [f, tree] = [this.figures[i], this.trees[i]];
      if (f && this.t > from + 0.62) f.style.clipPath = 'inset(-10% -4% -10% 0)';
      if (tree && this.t > from + 1.15) tree.style.clipPath = 'inset(0)';
    });
    if (this.last && this.t > this.length - 1) {
      this.last.style.opacity = '1';
      if (!this.lined && !this.hushed) this.onLine(this.told);
      this.lined = true;
    }
  }
}
