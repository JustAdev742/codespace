// The Unravelling, to look at. The cloth she has got hold of the end of is wound back from one roll on to
// another, and she is walked backwards in front of it, out of the town and down the road. Whoever told it comes
// in at one side with their own lamp, and what they did to it goes back into their mouth. At the end of it there
// is only what somebody saw; and then the threads are parted, and that isn't sewn at all.

import * as THREE from 'three';
import { Press, SILK, flat as inSilk, sheet, silk, under, type Sheet } from '../render/draft.ts';
import { FEET, satin, type Keepsake } from '../render/hoop.ts';
import { GROUND, heightFor, type Likeness } from '../render/likeness.ts';
import { HOLES, LongCloth } from '../render/longcloth.ts';
import { hash } from '../render/noise.ts';
import { Rig } from '../render/rig.ts';
import { GOLD_LAYER } from '../render/set.ts';
import { Embroidery } from '../render/stitch.ts';
import { TELLER_WIDE, type Tellers } from '../render/teller.ts';
import type { Detail } from '../sim/tale.ts';
import type { PartId } from '../sim/types.ts';
import { FILM, beatAt, changed, type Look, type Pull, type Reel } from '../sim/unravel.ts';
import { clamp, lerp, smooth } from '../sim/vec.ts';
import { AS_THEY_HAVE_IT, FROM_THERE } from '../sim/words/unravel.ts';
import { wrapLines } from '../ui/font.ts';
import { capSize } from '../ui/menu.ts';
import { fingers, page } from '../ui/page.ts';
import { INK, RED, bare, sprig } from '../ui/sewn.ts';

const V = THREE.Vector3;

/** Everybody on it is drawn again this many times a second. */
const BEATS = 12;
/** How fast a thing comes off her, in wholes a second: all of it has to be gone between one line of the film and the next. */
const OFF = 1.95;
/** How long it takes to come up, and to be opened; and to be shut again, and go. */
const UP = 0.24;
const OPENS = 0.52;
const SHUTS = 0.22;
const AWAY = 0.2;
/** How far she is turned from whoever is looking: towards the town, which she is being taken away from. */
const ASIDE = 0.72;
/** How fast she goes, backwards, in metres a second. */
const BACK = 2.3;
/** Pieces of thread between her and a mouth. */
const DASHES = 9;
/** How high up from the ground anybody's picture goes, in heights of the cloth: over the border, if it has to. Nobody has sewn them down. */
const PICTURE = 0.652;

/** What was sewn of what somebody saw, if anybody did; and what was painted, or nothing if there wasn't any light. */
export interface Kept {
  keep: Keepsake | null;
  paint: THREE.Texture | null;
  broad: number;
}

/** A picture on the cloth: one high, and so many times that across. */
interface Plate {
  sheet: Sheet;
  pic: THREE.ShaderMaterial;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  wide: number;
}

/** Something that is only drawn once, laid on the cloth behind everybody. */
interface Scrap {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  x: number;
  n: number;
  wide: number;
  high: number;
}

/** Everything about where things go, in pixels. */
interface Plan {
  mid: number;
  high: number;
  ground: number;
  /** How high a picture of somebody is. */
  pic: number;
  /** Where she is, and where they are. */
  her: number;
  them: number;
  /** How far the rolls are from the middle, wide open and shut. */
  half: number;
  least: number;
  /** How far it is from one of them to the next. */
  leaf: number;
  /** How big what somebody saw is, and where each of them goes. */
  d: number;
  at: number[];
}

const PARTS_AT: Record<PartId, readonly [number, number]> = { head: [0, 1.8], hands: [0.3, 0.95], back: [0.1, 1.35], feet: [0, 0.12], shadow: [0.2, 0.3] };

const SCRAP_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec2 uClip;
varying vec2 vUv;
void main() {
  if (vUv.x < uClip.x || vUv.x > uClip.y) discard;
  vec4 c = texture2D(uMap, vUv);
  gl_FragColor = vec4(c.rgb * 0.9, c.a);
}`;

export class Film {
  readonly cloth = new LongCloth(true);
  readonly el = document.createElement('div');
  /** One more of them is on; and the rolls have come together. */
  private readonly strip = document.createElement('div');
  private readonly voice = document.createElement('p');
  private readonly r: THREE.WebGLRenderer;
  private her: Likeness;
  private readonly tellers: Tellers;
  /** Which of the towns has been drawn. */
  private over = false;
  /** What each of the six does with their breath. */
  private readonly n = fingers() ? 384 : 512;
  private readonly press = new Press(this.n, TELLER_WIDE);
  private hers: Plate | null = null;
  private wide: Press | null = null;
  private readonly theirs: readonly [Plate, Plate];
  /** Which page of it each of those two is on. */
  private readonly on: [number, number] = [-1, -1];
  /** And where in it whoever it is of has their feet. */
  private readonly middles: [number, number] = [0, 0];
  private town: Plate | null = null;
  private scraps: Scrap[] = [];
  private pages: HTMLElement[] = [];
  private lines: HTMLElement[] = [];
  private shouts: HTMLElement[] = [];
  private truths: HTMLElement[] = [];
  private kept: (Kept | null)[] = [];
  private readonly find: (d: Detail) => Kept | null;
  private reel: Reel | null = null;
  private plan: Plan = { mid: 0, high: 1, ground: 0, pic: 1, her: 0, them: 0, half: 0, least: 0, leaf: 1, d: 1, at: [] };
  /** Seconds into it; since it was sent away; and how many times each of them has been due. */
  private t = 0;
  private gone = -1;
  private due = 0;
  private dueThem = 0;
  /** Whether anybody is going to look at this one; and what was thought of and never drawn, because nobody was. */
  private seen = true;
  private readonly owed = { her: false, them: -1 };
  private look: Look | null = null;
  private said = -1;
  private read = -1;
  private tall = 2.4;
  /** The thread they pull it back by, and what comes with it. */
  private readonly thread: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly wings = new Rig([[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
  private readonly moth: THREE.Mesh;
  private readonly mothed: Embroidery;
  private readonly floor = under(GROUND);
  /** What there was, for when nobody kept a picture of it. */
  private really: { it: THREE.Object3D; tall: number }[] = [];
  /** Where whoever is telling it has their mouth, in pixels on the cloth, from where they are and from the ground. */
  private readonly lips = new THREE.Vector2(20, 100);

  constructor(r: THREE.WebGLRenderer, her: Likeness, tellers: Tellers, moth: Embroidery, find: (d: Detail) => Kept | null) {
    this.r = r;
    this.her = her;
    this.tellers = tellers;
    this.find = find;
    this.theirs = [this.plate(TELLER_WIDE), this.plate(TELLER_WIDE)];
    this.mothed = new Embroidery(moth, this.wings.skeleton, GOLD_LAYER, { shadow: false });
    this.moth = silk(this.mothed, 8, her.pixel);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(DASHES * 12), 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(DASHES * 12).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
    g.setIndex(Array.from({ length: DASHES }, (_, i) => [0, 1, 2, 1, 3, 2].map((k) => i * 4 + k)).flat());
    this.thread = new THREE.Mesh(g, inSilk(7, SILK.gold));
    this.thread.frustumCulled = false;
    this.el.style.cssText = 'position:absolute;inset:0;z-index:3;pointer-events:none;overflow:hidden;visibility:hidden';
    this.strip.style.cssText = 'position:absolute;inset:0;will-change:transform';
    this.voice.className = 'sr';
    this.voice.setAttribute('aria-live', 'polite');
    this.el.append(this.strip, this.voice);
  }

  private plate(wide: number): Plate {
    const s = sheet(this.n, wide);
    const pic = satin(s);
    const u = pic.uniforms;
    u.uBare!.value = 1;
    u.uBroad!.value = wide;
    u.uHem!.value = 0.05;
    u.uRows!.value = 122;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(wide, 1), pic);
    mesh.layers.set(GOLD_LAYER);
    mesh.visible = false;
    mesh.frustumCulled = false;
    this.cloth.on.add(mesh);
    return { sheet: s, pic, mesh, wide };
  }

  private toss(p: Plate): void {
    this.cloth.on.remove(p.mesh);
    p.sheet.dispose();
    p.pic.dispose();
    p.mesh.geometry.dispose();
  }

  /** Whether there is any of it to be seen. */
  get running(): boolean {
    return this.reel !== null;
  }

  /** How dark it has got behind it, from 0 to 1. */
  get dark(): number {
    if (!this.reel) return 0;
    return this.gone < 0 ? smooth(this.t / 0.3) : 1 - smooth(this.gone / (SHUTS + AWAY));
  }

  /** Everything it will ever be drawn with, before it is wanted. */
  async ready(): Promise<void> {
    await this.tellers.ready(this.r, this.press);
  }

  // ---------------------------------------------------------------- where everything goes

  private open(reel: Reel, t: number): void {
    this.reel = reel;
    this.t = t;
    this.gone = -1;
    this.look = null;
    this.said = this.read = -1;
    this.on[0] = this.on[1] = -1;
    this.due = this.dueThem = 9;
    this.kept = reel.sights.map((s) => this.find(s.detail));
    this.her.sews = OFF;
    this.her.only = null;
    this.her.scene.add(this.thread, this.moth, this.floor);
    this.really = this.kept.some(Boolean) ? [] : reel.sights.flatMap((s) => this.tellers.really(s.truth.prop) ?? []);
    for (const { it } of this.really) {
      it.visible = false;
      this.her.scene.add(it);
    }
    this.layout();
    this.cloth.group.visible = true;
    this.el.style.visibility = 'visible';
    this.tall = heightFor(this.state(beatAt(reel, t)).details);
    this.her.h.pos.x = this.her.h.pos.z = 0;
    this.her.cut();
  }

  private shut(): void {
    for (const k of this.kept)
      if (k?.keep) {
        this.cloth.on.remove(k.keep.mesh);
        const u = k.keep.mesh.material.uniforms;
        u.uDone!.value = 1;
        (u.uClip!.value as THREE.Vector2).set(-99, 99);
      }
    for (let i = 0; i < HOLES; i++) this.cloth.part(i, { x: 0, y: 0, r: 1, open: 0, paint: null });
    this.clearScraps();
    this.kept = [];
    this.reel = null;
    this.her.scene.remove(this.thread, this.moth, this.floor, ...this.really.map((w) => w.it));
    this.really = [];
    this.cloth.group.visible = false;
    this.el.style.visibility = 'hidden';
    this.voice.textContent = '';
    this.strip.replaceChildren();
    for (const p of [...this.theirs, this.hers, this.town]) if (p) p.mesh.visible = false;
  }

  private clearScraps(): void {
    for (const s of this.scraps) {
      this.cloth.on.remove(s.mesh);
      (s.mesh.material.uniforms.uMap!.value as THREE.Texture).dispose();
      s.mesh.material.dispose();
      s.mesh.geometry.dispose();
    }
    this.scraps = [];
  }

  /** Works out where everything goes, and writes on it. */
  layout(): void {
    const { reel } = this;
    if (!reel) return;
    const px = Math.min(2, devicePixelRatio);
    const [W, H] = [page.w, page.h];
    const size = Math.min(capSize() * 1.08, H * 0.034 + 3);
    const high = Math.min(H * 0.82, W * 0.95);
    const mid = H * 0.485;
    const ground = mid + high * 0.182;
    // A tenth of it is under their feet.
    const pic = (high * PICTURE) / (1 - GROUND);
    // On anything wider than it is high there is room for whoever it was on one side and what they made of her on the other, each over their own words.
    const broad = W > high * 1.5;
    const gap = Math.min(W * (broad ? 0.41 : 0.385), high * 1.2);
    const her = W * 0.5 + gap * (broad ? 0.42 : 0.29);
    const them = her - gap;
    const least = high * 0.056;
    const half = Math.min(W * 0.5 - high * 0.075, W * 0.47);
    const leaf = half * 2 + high * 0.26;
    const n = reel.undoings.length;

    // Hers goes from their mouths to a good way past her.
    const [left, right] = [gap + pic * 0.16, pic * 0.98];
    const wide = Math.round(((left + right) / pic) * 20) / 20;
    if (!this.hers || Math.abs(this.hers.wide - wide) > 0.01) {
      if (this.hers) this.toss(this.hers);
      this.wide?.dispose();
      this.hers = this.plate(wide);
      this.wide = new Press(this.n, wide);
      this.due = 9;
    }
    this.stands = (left / (left + right)) * 2 - 1;
    // The town only has to be drawn once.
    if (!this.town || this.over !== reel.over) {
      this.over = reel.over;
      this.town ??= this.plate(1);
      // The wall goes on; whoever was sewing it didn't.
      this.town.pic.uniforms.uHem!.value = 0.24;
      const p = new Press(this.n, 1);
      this.tellers.town(this.r, p, this.town.sheet, 1, 8.6, reel.over);
      p.dispose();
    }

    // As many as somebody saw, side by side, as big as there is room for.
    const seen = this.kept.filter((k) => k !== null);
    const between = high * 0.05;
    const across = seen.reduce((w, k) => w + k.broad, 0);
    const d = Math.min((high * 0.6) / 0.91, (half * 2 - high * 0.14 - between * (seen.length - 1)) / Math.max(1, across));
    let x = W * 0.5 - (d * across + between * (seen.length - 1)) / 2;
    const at = this.kept.map((k, i) => {
      if (!k) return seen.length ? W * 0.5 : her + (i - (this.kept.length - 1) / 2) * gap * 0.6;
      const mine = x + (d * k.broad) / 2;
      x += d * k.broad + between;
      return mine;
    });
    this.plan = { mid, high, ground, pic, her, them, half, least, leaf, d, at };
    const edge = W * 0.5 + half - high * 0.075;
    this.cloth.hang({ mid, high, ground });
    this.cloth.lies(W * 0.5 + half - leaf * (n + 1) + high * 0.05, W * 0.5 + half * 0.36);

    // Everything there is to read, where it is on the cloth.
    const put = (n: number, x: number, y: number, c: HTMLCanvasElement, label: string | null): HTMLElement => {
      const f = document.createElement('div');
      const s = this.cloth.sag(x);
      f.style.cssText = `position:absolute;left:${x - n * leaf}px;top:${y + s.down}px;transform:translateX(-50%) rotate(${s.turn}rad);clip-path:inset(-10% -4% -10% -4%)`;
      if (label) f.setAttribute('aria-label', label);
      f.append(c);
      return f;
    };
    const fit = (text: string, s: number, w: number): string[] => wrapLines(text, (w * 14) / s);
    const under = ground + high * 0.026;
    const room = high * (0.3985 - 0.182 - 0.03);
    this.pages = [];
    this.lines = [];
    // Who they say she is.
    const name = reel.name ?? '';
    let big = size * 1.75;
    const whole = broad ? (edge - her) * 2 : half * 1.7;
    while (name && big > size && (fit(name, big, whole).length > 1 || (big + size * 0.98) * 1.62 > room)) big *= 0.96;
    const title = bare([...(name ? fit(name, big, whole).map((text) => ({ text, size: big, thread: { ...RED, weight: 2.35 } })) : []), { text: AS_THEY_HAVE_IT.replace('*', reel.town), size: size * 0.98, thread: INK }], px, 3);
    this.pages.push(put(0, broad ? her : W * 0.5, under, title, null));
    reel.undoings.forEach((u, i) => {
      const middle = broad ? her : (them + her) / 2;
      const most = broad ? Math.min(gap * 1.12, (edge - her) * 2) : Math.min(half * 1.72, (middle - W * 0.5 + half - high * 0.09) * 2);
      // As big as it can be and still go in two rows.
      let s = size * 1.06;
      while (s > size * 0.7 && (fit(u.line, s, most).length > 2 || fit(u.line, s, most).length * s * 1.62 + size * 0.82 * 1.62 > room)) s *= 0.97;
      const line = bare(fit(u.line, s, most).map((text) => ({ text, size: s, thread: { ...RED, weight: 2.15 } })), px, i * 7 + 5);
      const theirs = fit(`${u.who}, ${u.where}`, size * 0.86, broad ? gap * 0.8 : half * 1.72);
      const who = bare(theirs.map((text) => ({ text, size: size * 0.86, thread: INK })), px, i * 5 + 2);
      const l = put(i + 1, middle, under, line, null);
      this.lines.push(l);
      this.pages.push(l, broad ? put(i + 1, them, under + s * 0.2, who, null) : put(i + 1, middle, under + line.height / px - size * 0.2, who, null));
    });
    this.shouts = [];
    this.truths = [];
    // The thing she has over her shoulder hangs down past the line, and nobody can read through iron.
    const hangs = Math.max(0, ...this.kept.map((k) => (k?.keep ? k.keep.spans().under * d - high * 0.014 : 0)));
    reel.sights.forEach((s, i) => {
      const k = this.kept[i];
      const w = k ? d * k.broad * 1.04 : gap;
      const from = `${s.who}, ${FROM_THERE[s.place] ?? s.place}`;
      // Nobody has to be told twice who it was.
      const again = this.really.length > 0 && i > 0 && !s.shout;
      const rows = [...(s.shout ? fit(s.shout, size * 1.02, w).map((text) => ({ text, size: size * 1.02, thread: { ...RED, weight: 2.2 } })) : []), ...(again ? [] : fit(from, size * 0.8, w)).map((text) => ({ text, size: size * 0.8, thread: INK }))];
      const shout = bare(rows, px, i * 9 + 4);
      const a = put(n + 1, this.really.length > 0 ? W * 0.5 : (at[i] as number), under + Math.max(0, Math.min(hangs, room - shout.height / px)), shout, null);
      // On one line if it will go on one; and never over the border.
      let plain = size * 1.1;
      while (plain > size * 0.8 && fit(s.really, plain, w).length > 1) plain *= 0.96;
      while (plain > size * 0.6 && fit(s.really, plain, w).length * plain * 1.62 > room - high * 0.02) plain *= 0.96;
      const really = bare(fit(s.really, plain, w).map((text) => ({ text, size: plain, thread: INK })), px, i * 9 + 8);
      const b = put(n + 1, at[i] as number, under + high * 0.034, really, null);
      this.shouts.push(a);
      this.truths.push(b);
      this.pages.push(a, b);
    });
    if (this.really.length > 0) {
      // It is all one picture, and it only wants the one line.
      for (const t of this.truths) this.pages.splice(this.pages.indexOf(t), 1);
      const all = reel.sights.map((s) => s.really).filter(Boolean).join(' ');
      const c = bare(fit(all, size * 1.2, half * 1.5).map((text) => ({ text, size: size * 1.2, thread: INK })), px, 31);
      const one = put(n + 1, W * 0.5, under + high * 0.03, c, null);
      this.truths = [one];
      this.pages.push(one);
    }
    this.strip.replaceChildren(...this.pages);

    // Something growing beside the road, so that there is a road for it to be beside.
    this.clearScraps();
    for (let i = 1; i <= n; i++) {
      const tall = high * (0.33 + 0.05 * hash(i));
      const c = sprig(tall, px, i * 3 + 1);
      const map = new THREE.CanvasTexture(c);
      map.colorSpace = THREE.SRGBColorSpace;
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uMap: { value: map }, uClip: { value: new THREE.Vector2(0, 1) } }, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: SCRAP_FRAG }),
      );
      mesh.layers.set(GOLD_LAYER);
      mesh.renderOrder = 92;
      mesh.frustumCulled = false;
      this.cloth.on.add(mesh);
      const w = c.width / px;
      this.scraps.push({ mesh, x: W * 0.5 + half - high * 0.1 - w * 0.62, n: i, wide: w, high: tall });
    }
  }
  /** Where she comes in her own picture, from −1 to 1. */
  private stands = 0;

  // ---------------------------------------------------------------- what is on it

  /** What she looks like by now. */
  private state(b: { n: number; s: number }): Look {
    const reel = this.reel as Reel;
    if (b.n === 0) return reel.believed;
    const u = reel.undoings[b.n - 1];
    if (u) return b.s < FILM.undoes ? u.was : u.is;
    // If nobody kept a picture of it, all that can be done is to take it off her.
    return b.s >= FILM.parts && !this.kept.some(Boolean) ? NOTHING : reel.first;
  }

  /** One of the two that belong to other people, on to somebody else. */
  private seat(n: number): void {
    const reel = this.reel as Reel;
    const u = reel.undoings[n - 1];
    const i = this.on[0] <= this.on[1] ? 0 : 1;
    this.on[i] = n;
    if (u) this.tellers.sit(u.telling, reel.over);
    else this.tellers.crowd(reel.believed.details, reel.over);
    this.middles[i] = this.tellers.middle;
    this.tellers.update(0.05, false);
    this.drawThem(i, true);
    this.dueThem = 0;
  }

  private drawThem(i: number, now = this.seen): void {
    const p = this.theirs[i] as Plate;
    if (now) {
      this.tellers.draw(this.r, this.press, p.sheet);
      this.tellers.features(p.pic);
    }
    this.owed.them = now ? -1 : i;
    const m = this.tellers.mouth();
    const { pic } = this.plan;
    // Up from the ground, and across from their feet.
    this.lips.set(((m.x - this.tellers.middle) * p.wide * pic) / 2, ((m.y + 1) / 2 - GROUND) * pic);
  }

  /** `at`: how far through giving it back they are, or nothing if they aren't. */
  private drawHer(dt: number, winding: number, at: number | null, b: { n: number; s: number }): void {
    const { her, plan } = this;
    const p = this.hers as Plate;
    const { h } = her;
    const now = this.state(b);
    // The moment there is nothing left on her, there is whatever there was.
    const bare = now === NOTHING;
    for (const { it } of this.really) {
      it.visible = bare;
      it.position.set(h.pos.x, 0, h.pos.z);
      it.rotation.y = h.yaw;
    }
    const least = bare ? this.really.reduce((t, w) => Math.max(t, w.tall), 2.6) : 0;
    if (now !== this.look) {
      const first = this.look === null;
      this.look = now;
      her.wear(now.details, now.gaps);
      if (first) this.tall = heightFor(now.details);
    }
    this.tall += ((least || heightFor(now.details)) - this.tall) * (1 - Math.exp(-dt * 7));
    her.look(this.tall, 0, p.wide, this.stands);
    const m = her.cam.matrixWorld.elements;
    const right = new V(m[0], m[1], m[2]);
    const near = new V(m[8], 0, m[10]);
    const each = this.tall / plan.pic;
    const to = new V(h.pos.x, (this.lips.y * this.tall) / plan.pic, h.pos.z).addScaledVector(right, -(plan.her - plan.them - this.lips.x) * each).addScaledVector(near, 0.35);
    her.mouth.value.set(to.x, to.y, to.z, 0.42);
    // Backwards, out of it, with her face to where she was going.
    const v = -BACK * winding;
    her.update(Math.min(0.2, dt), her.facing + ASIDE + 0.05 * Math.sin(her.world.t * 0.9), { x: right.x * v, z: right.z * v });
    this.pull(to, near, at, b);
    if (this.seen) her.draw(this.r, this.wide as Press, p.sheet);
    this.owed.her = !this.seen;
    const eyes = (at: readonly [THREE.Vector3, THREE.Vector3] | null, least: number, u: THREE.Vector4): void => {
      if (!at) {
        u.set(9, 9, 9, 9);
        return;
      }
      const [a, b] = at;
      const [x, y, out] = [((a.x + b.x) / 2) * p.wide, (a.y + b.y) / 2, Math.max(least, (Math.abs(b.x - a.x) / 2) * p.wide)];
      u.set(x - out, y, x + out, y);
    };
    her.face(p.pic, p.wide);
    eyes(her.bigEyes(), 0.034, p.pic.uniforms.uEyes!.value as THREE.Vector4);
  }

  /** A gold thread, and a moth on the end of it, going back where they came from. */
  private pull(to: THREE.Vector3, near: THREE.Vector3, at: number | null, b: { n: number; s: number }): void {
    const on = at !== null && at > 0 && at < 1;
    this.thread.visible = this.moth.visible = on;
    if (!on) return;
    const { her } = this;
    const u = (this.reel as Reel).undoings[b.n - 1];
    const [x, y] = PARTS_AT[u ? changed(u.was, u.is) : 'back'];
    const m = her.cam.matrixWorld.elements;
    const right = new V(m[0], m[1], m[2]);
    const from = new V(her.h.pos.x, y, her.h.pos.z).addScaledVector(right, -x).addScaledVector(near, 0.5);
    const mid = from.clone().lerp(to, 0.5);
    mid.y = Math.max(from.y, to.y) + 0.28 + 0.12 * from.distanceTo(to);
    const curve = (k: number, out: THREE.Vector3): THREE.Vector3 => out.copy(from).multiplyScalar((1 - k) ** 2).addScaledVector(mid, 2 * k * (1 - k)).addScaledVector(to, k * k);
    // The first of it gets there early, and the last of it leaves late.
    const [tail, head] = [smooth((at - 0.22) / 0.78), Math.min(1, at * 3.4)];
    const pos = this.thread.geometry.getAttribute('position') as THREE.BufferAttribute;
    const long = from.distanceTo(to) * 1.2;
    const w = 0.0062 * this.tall;
    const [p, q, side, up] = [new V(), new V(), new V(), new V(0, 1, 0)];
    for (let i = 0; i < DASHES; i++) {
      const s = ((i + ((at * 5) % 1)) / DASHES) % 1;
      const [k0, k1] = [clamp(s, tail, head), clamp(s + 0.62 / DASHES, tail, head)];
      curve(k0, p);
      curve(k1, q);
      side.subVectors(q, p);
      if (side.length() < 0.02 * long) q.copy(p);
      const run = side.dot(right);
      const rise = side.dot(up);
      const l = Math.hypot(run, rise) || 1;
      side.copy(right).multiplyScalar((-rise / l) * w).addScaledVector(up, (run / l) * w);
      const shut = k1 - k0 < 0.01 ? 0 : 1;
      pos.setXYZ(i * 4, p.x + side.x * shut, p.y + side.y * shut, p.z + side.z * shut);
      pos.setXYZ(i * 4 + 1, p.x - side.x * shut, p.y - side.y * shut, p.z - side.z * shut);
      pos.setXYZ(i * 4 + 2, q.x + side.x * shut, q.y + side.y * shut, q.z + side.z * shut);
      pos.setXYZ(i * 4 + 3, q.x - side.x * shut, q.y - side.y * shut, q.z - side.z * shut);
    }
    pos.needsUpdate = true;
    // It goes home tail first, like everything else here.
    curve(tail, p).addScaledVector(near, 0.1);
    const size = 0.17 * this.tall * (1 - 0.75 * smooth((tail - 0.75) / 0.25)) * smooth(at * 6);
    const face = Math.atan2(near.x, near.z);
    const beat = 0.62 + 0.62 * Math.sin(her.world.t * 27);
    const body = this.wings.at(0);
    body.makeRotationFromEuler(new THREE.Euler(0.1, face - 0.3, 0.5 - 0.7 * tail, 'YXZ')).scale(new V(size, size, size)).setPosition(p.x, p.y + 0.03 * Math.sin(her.world.t * 19), p.z);
    for (const [i, s] of [[1, 1], [2, -1]] as const) this.wings.at(i).copy(body).multiply(new THREE.Matrix4().makeRotationY(-s * beat));
    this.mothed.skeleton.update();
  }

  // ---------------------------------------------------------------- every picture

  update(dt: number, cam: THREE.PerspectiveCamera, pull: Pull | null, seen = true, whose: Likeness = this.her): void {
    this.seen = seen;
    if (pull && (!this.reel || this.gone >= 0 || this.reel !== pull.reel)) {
      if (this.reel) this.shut();
      this.her = whose;
      this.open(pull.reel, pull.t);
    }
    const { reel } = this;
    if (!reel) return;
    if (pull) {
      // Its own clock, so that it goes as smoothly as the glass will let it; but never far from hers.
      this.t += dt;
      const off = pull.t - this.t;
      this.t = Math.abs(off) > 0.12 ? pull.t : this.t + off * Math.min(1, dt * 6);
    } else {
      this.gone = this.gone < 0 ? 0 : this.gone + dt;
      if (this.gone > SHUTS + AWAY) {
        this.shut();
        return;
      }
    }
    const { t, plan } = this;
    const b = beatAt(reel, t);
    const n = reel.undoings.length;
    const truth = b.n === n + 1;
    const { half, least, leaf, high, mid, ground } = plan;

    // Up from under everything, and open; and shut, and gone.
    const up = this.gone < 0 ? 1 - (1 - clamp(t / UP, 0, 1)) ** 3 : 1 - smooth((this.gone - SHUTS) / AWAY);
    const wide = this.gone < 0 ? 1 - (1 - clamp((t - UP * 0.72) / OPENS, 0, 1)) ** 3 : 1 - smooth(this.gone / SHUTS);
    const low = (1 - up) * (page.h - mid + high * 0.62);
    const apart = lerp(least, half, wide);
    const [from, edge] = [page.w * 0.5 - apart, page.w * 0.5 + apart];
    // On to the next of them, with a run at it.
    const winds = b.n === 0 ? 1 : clamp(b.s / FILM.winds, 0, 1);
    const eased = winds < 0.5 ? 4 * winds ** 3 : 1 - (2 - 2 * winds) ** 3 / 2;
    const wound = b.n === 0 ? 0 : (b.n - 1 + eased) * leaf;
    const speed = b.n > 0 && winds < 1 ? Math.min(1, Math.sin(Math.PI * winds) * 1.5) : 0;
    this.cloth.hang({ mid: mid + low, high, ground: ground + low });
    this.cloth.update(cam, edge, from, wound);

    // Whoever is next has to be there before they come in.
    if (!truth && !this.on.includes(b.n)) this.seat(b.n);
    const giving = b.n > 0 && !truth ? (b.s - FILM.undoes) / (FILM.undone - FILM.undoes) : null;
    if (giving !== null && b.s > FILM.winds * 0.6 && this.said !== b.n) {
      this.said = b.n;
      this.tellers.say((reel.undoings[b.n - 1] as Reel['undoings'][number]).line);
    }
    this.due += dt * BEATS;
    this.dueThem += dt * BEATS;
    // Never both of them at once.
    if (this.due >= 1 && (truth || this.due >= this.dueThem - 0.5)) {
      this.drawHer(Math.min(0.2, this.due / BEATS), speed, giving, b);
      this.due = this.due > 2 ? 0 : this.due - 1;
    } else if (this.dueThem >= 1 && !truth) {
      this.tellers.update(Math.min(0.2, this.dueThem / BEATS), giving !== null && giving > -0.15);
      this.drawThem(this.on.indexOf(b.n));
      this.dueThem = this.dueThem > 2 ? 0 : this.dueThem - 1;
    }
    if (seen && this.owed.her) {
      this.her.draw(this.r, this.wide as Press, (this.hers as Plate).sheet);
      this.owed.her = false;
    }
    if (seen && this.owed.them >= 0) this.drawThem(this.owed.them, true);

    const lay = (m: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>, x: number, y: number, scale: number, z: number): void => {
      const s = this.cloth.sag(x);
      m.position.set(x - page.w / 2, page.h / 2 - (y + low + s.down), z);
      m.rotation.z = -s.turn;
      m.scale.setScalar(scale);
      (m.material.uniforms.uClip!.value as THREE.Vector2).set((from - x) / scale / 0.5, (edge - x) / scale / 0.5);
    };
    const feet = ground - (0.5 - GROUND) * plan.pic;
    // Her, until there is something better to look at.
    const hers = this.hers as Plate;
    const pictured = truth && this.kept.some(Boolean);
    const left = pictured ? 1 - smooth((b.s - 0.12) / 0.5) : 1;
    hers.pic.uniforms.uDone!.value = left;
    hers.mesh.visible = left > 0.01;
    // She comes to the middle of it by herself, once there is nobody left to tell it.
    const by = truth && !pictured ? lerp(plan.her, page.w * 0.5, eased) : plan.her;
    lay(hers.mesh, by - ((this.stands * hers.wide) / 2) * plan.pic, feet, plan.pic, 0.9);
    this.theirs.forEach((p, i) => {
      const k = this.on[i] as number;
      const x = plan.them + wound - k * leaf;
      p.mesh.visible = k >= 0 && Math.abs(x - page.w / 2) < half + plan.pic;
      p.pic.uniforms.uDone!.value = 1;
      lay(p.mesh, x - (((this.middles[i] as number) * p.wide) / 2) * plan.pic, feet, plan.pic, 0);
    });
    if (this.town) {
      const x = page.w * 0.5 + half - high * 0.05 - plan.pic * 0.42 + wound;
      this.town.mesh.visible = x < page.w * 0.5 + half + plan.pic;
      this.town.pic.uniforms.uDone!.value = 1;
      lay(this.town.mesh, x, feet, plan.pic, -0.9);
    }
    for (const s of this.scraps) {
      const x = s.x + wound - s.n * leaf;
      s.mesh.visible = Math.abs(x - page.w / 2) < half + s.wide;
      const g = this.cloth.sag(x);
      s.mesh.position.set(x - page.w / 2, page.h / 2 - (ground + low + g.down - s.high * 0.485), -0.6);
      s.mesh.scale.set(s.wide, s.high, 1);
      (s.mesh.material.uniforms.uClip!.value as THREE.Vector2).set((from - x) / s.wide + 0.5, (edge - x) / s.wide + 0.5);
    }

    // What somebody saw; and what there was.
    const parting = truth ? (b.s - FILM.parts) / (FILM.parted - FILM.parts) : 0;
    const shown = this.kept.filter((k) => k !== null).length;
    let i = 0;
    this.kept.forEach((k, j) => {
      if (!k) return;
      const nth = i++;
      const m = k.keep?.mesh;
      if (b.n < n || (b.n === n && b.s < FILM.telling - 0.1)) {
        if (m) this.cloth.on.remove(m);
        return;
      }
      const x = (plan.at[j] as number) + wound - (n + 1) * leaf;
      const y = ground + (FEET / 2 + (k.keep?.spans().over ?? 0)) * plan.d;
      const each = parting * (1 + 0.22 * (shown - 1)) - 0.22 * nth;
      if (m) {
        if (m.parent !== this.cloth.on) this.cloth.on.add(m);
        m.renderOrder = 92;
        lay(m, x, y, plan.d, 0.4);
        m.material.uniforms.uDone!.value = 1 - smooth(each / 0.8);
        m.visible = each < 0.85;
      }
      this.cloth.part(nth, { x, y: y + low, r: plan.d * 0.5, open: smooth((each - 0.12) / 0.88), broad: k.broad, paint: k.paint });
    });

    // And everything there is to read.
    this.strip.style.transform = `translate3d(${wound.toFixed(2)}px,${low.toFixed(2)}px,0)`;
    const inset = high * 0.05;
    this.el.style.clipPath = `inset(0 ${Math.max(0, page.w - edge + inset).toFixed(1)}px 0 ${Math.max(0, from + inset).toFixed(1)}px)`;
    this.lines.forEach((l, i) => sewnTo(l, b.n > i + 1 ? 0 : b.n === i + 1 ? 1 - smooth((b.s - FILM.undone) / 0.45) : 1));
    this.shouts.forEach((s, i) => sewnTo(s, 1 - smooth((parting - 0.2 * i) / 0.45)));
    this.truths.forEach((s, i) => sewnTo(s, smooth((parting - 0.55 - 0.2 * i) / 0.5)));
    this.aloud(b.n);
  }

  /** For anybody who is listening to it instead. */
  private aloud(n: number): void {
    if (this.read === n || !this.reel) return;
    this.read = n;
    const { reel } = this;
    const plain = (s: string): string => s.replaceAll('*', '');
    const u = reel.undoings[n - 1];
    this.voice.textContent =
      n === 0
        ? `${plain(reel.name ?? '')} ${AS_THEY_HAVE_IT.replace('*', reel.town)}.`
        : u
          ? `${u.who}, ${u.where}: “${plain(u.line)}”`
          : reel.sights.map((s) => `${s.shout ? `“${plain(s.shout)}” ` : ''}${s.who}, ${FROM_THERE[s.place] ?? s.place}. ${s.really}`).join(' ');
  }
}

const NOTHING: Look = { details: [], gaps: [] };

/** Sewn from the left, and unpicked from the right. */
function sewnTo(el: HTMLElement, k: number): void {
  const to = k >= 1 ? 'inset(-10% -4% -10% -4%)' : `inset(-10% ${((1 - k) * 100).toFixed(1)}% -10% -4%)`;
  if (el.style.clipPath !== to) el.style.clipPath = to;
}
