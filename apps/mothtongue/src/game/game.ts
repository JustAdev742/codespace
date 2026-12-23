// The whole evening: the title being sewn while the clay dries, the field, stopping, and what was said.

import * as THREE from 'three';
import { Sound } from '../audio/sound.ts';
import { Input, type Nav } from '../input/input.ts';
import { night as light } from '../render/paint.ts';
import { Print } from '../render/post.ts';
import { GOLD_LAYER } from '../render/set.ts';
import { mixed } from '../render/stuff.ts';
import { Title } from '../render/title.ts';
import { HERALD, RECRUITS } from '../sim/folk.ts';
import type { SimEvent, World } from '../sim/types.ts';
import { clamp, lerp, smooth } from '../sim/vec.ts';
import { Captions } from '../ui/captions.ts';
import { handsCard } from '../ui/hands.ts';
import { Menu, type Page } from '../ui/menu.ts';
import { INK, LINEN, tape, weave } from '../ui/sewn.ts';
import { keepSettings, readSettings, type Settings } from '../ui/settings.ts';
import { Album } from './album.ts';
import { FOV, type Eye } from './camera.ts';
import { makeCast } from './cast.ts';
import { Night } from './night.ts';
import { Show, type Shot } from './show.ts';

export type Stage = 'sewing' | 'title' | 'play' | 'stopped' | 'closing' | 'album';

/** Sharpness gives way before smoothness does. */
const SHARP = [1, 0.85, 0.72, 0.6] as const;

const mixShot = (a: Shot, b: Shot, k: number): Shot => ({
  pos: { x: lerp(a.pos.x, b.pos.x, k), y: lerp(a.pos.y, b.pos.y, k), z: lerp(a.pos.z, b.pos.z, k) },
  look: { x: lerp(a.look.x, b.look.x, k), y: lerp(a.look.y, b.look.y, k), z: lerp(a.look.z, b.look.z, k) },
  fov: lerp(a.fov, b.fov, k),
  focus: lerp(a.focus, b.focus, k),
});

/** Out among them, looking back at what they are looking at. */
export function titleShot(t: number): Shot {
  const pos = { x: 4.4 + 0.35 * Math.sin(t * 0.11), y: 1.5 + 0.05 * Math.sin(t * 0.23), z: 9.8 };
  const look = { x: 2.75, y: 2.75, z: 0 };
  return { pos, look, fov: FOV, focus: Math.hypot(pos.x - 3.7, pos.z - 1.9) };
}

/** Nights on which nobody walks in front of the title. The first is the first anybody plays. */
export const CLEAR = [84, 136, 88, 46, 68, 146];

export class Game {
  stage: Stage = 'sewing';
  readonly input: Input;
  readonly menu = new Menu();
  readonly words: Captions;
  readonly album = new Album();
  readonly title = new Title();
  readonly set: Settings = readSettings();
  night: Night | null = null;
  show: Show | null = null;
  readonly sound = new Sound();
  private readonly r: THREE.WebGLRenderer;
  private readonly print: Print;
  /** Just the cloth, with things lying on it. */
  private readonly cloth = new THREE.Scene();
  private readonly over = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
  private readonly root: HTMLElement;
  private readonly motto = document.createElement('p');
  private fade = 1;
  private linen = 0;
  private t = 0;
  private opened = 9;
  private seed: number;
  private last: number | null = null;
  private crier = -1;
  private made = 0;
  private learned = 0;
  private scale = 0;
  private slow = 0;
  private quick = 0;
  /** How long a picture takes these days, how long it took before the last change, and how long until that can be judged. */
  private usual = 1 / 60;
  private before = 1;
  private trial = 0;
  private cap = Infinity;

  constructor(root: HTMLElement, seed: number) {
    this.root = root;
    this.seed = seed;
    const r = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    r.toneMapping = THREE.NoToneMapping;
    r.setPixelRatio(1);
    const c = r.domElement;
    c.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;display:block;opacity:0;transition:opacity .5s ease';
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', 'A field at night, with a bonfire in it');
    this.r = r;
    root.style.background = `#cfc5aa url(${weave(LINEN, 4, 2).toDataURL()})`;
    const h1 = document.createElement('h1');
    h1.className = 'sr';
    h1.textContent = 'Mothtongue';
    this.motto.style.cssText = 'position:fixed;left:50%;top:0;margin:0;transform:translateX(-50%);opacity:0;transition:opacity .9s ease;z-index:3;pointer-events:none';
    this.motto.setAttribute('aria-label', 'You are what they say you are.');
    this.input = new Input(c);
    this.words = new Captions((id) => (id < 0 ? 'Her' : ([...RECRUITS, HERALD][id]?.name ?? '')));
    root.append(h1, c, this.words.el, this.album.el, this.motto, this.menu.el);
    const { w, h } = this.pixels();
    r.setSize(w, h, false);
    this.print = new Print(r, w, h);
    this.over.aspect = w / h;
    this.over.updateProjectionMatrix();
    this.over.layers.enable(GOLD_LAYER);
    this.over.updateMatrixWorld(true);
    this.cloth.background = new THREE.Color(1.3, 1.2, 0.95);
    this.cloth.add(this.title.group, this.album.group);
    this.album.onSew = (cry, n) => this.sound.sew(cry, n);
    this.album.onLine = (told) => this.sound.closing(told);
    this.menu.onMove = () => this.sound.move();
    this.menu.onPick = () => this.sound.choose();
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('keydown', () => this.album.skip());
    window.addEventListener('pointerdown', () => this.album.skip());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.stage === 'play') this.stop();
    });
    this.input.onNav = (n) => this.nav(n);
    this.input.onLost = () => this.stop();
    this.input.onDevice = () => this.tag();
    this.apply();
  }

  /** How many real pixels to draw. */
  private pixels(): { w: number; h: number } {
    const k = Math.min(devicePixelRatio, 1.5) * (SHARP[this.scale] as number);
    let w = innerWidth * k;
    let h = innerHeight * k;
    // A great big screen gets the same picture, a little larger.
    const most = Math.sqrt(Math.min(this.cap, 2_800_000) / Math.max(1, w * h));
    if (most < 1) {
      w *= most;
      h *= most;
    }
    return { w: Math.max(2, Math.round(w)), h: Math.max(2, Math.round(h)) };
  }

  resize(): void {
    const { w, h } = this.pixels();
    this.r.setSize(w, h, false);
    if (this.show) this.show.resize(w, h);
    else this.print.resize(w, h);
    this.over.aspect = w / h;
    this.over.updateProjectionMatrix();
    this.album.layout();
    if (this.motto.childElementCount) this.sewMotto();
  }

  private apply(): void {
    this.input.speed = 0.35 + this.set.look * 0.13;
    this.input.flip = this.set.flip;
    this.sound.settings(this.set.sound, this.set.music);
  }

  private to(s: Stage): void {
    this.stage = s;
    this.sound.to(s);
  }

  /** Mixes the paint, sews the title, sculpts everybody, and opens. */
  async load(): Promise<void> {
    light.uStuff.value = await mixed();
    this.print.uniforms.uStuff.value = light.uStuff.value;
    this.r.domElement.style.opacity = '1';
    const cast = await makeCast((n, of) => (this.made = n / of));
    this.made = 1;
    const { w, h } = this.pixels();
    const show = new Show(this.r, cast, w, h, this.print);
    this.show = show;
    const night = new Night(show, this.input, this.seed);
    this.night = night;
    night.listeners.push({ event: (world, e) => this.hear(world, e) });
    night.after.push((dt) => this.after(dt));
    night.again(this.seed, true);
    this.tag();
    // Everything is drawn once behind the cloth, so that nothing has to be made ready in front of anybody.
    await this.r.compileAsync(show.scene, show.cam).catch(() => undefined);
    this.toTitle();
  }

  /** The opening picture, with the title hung over it. */
  private toTitle(): void {
    const { night, show } = this;
    if (!night || !show) return;
    night.again(this.seed, true);
    this.sound.again();
    night.shot = () => titleShot(this.t);
    this.album.clear();
    this.words.clear();
    this.input.live = false;
    this.linen = 0;
    this.title.done = 1;
    this.to('title');
    if (!this.motto.childElementCount) this.sewMotto();
    this.menu.open(this.front());
  }

  private sewMotto(): void {
    const size = Math.max(14, Math.min(30, innerHeight * 0.0235));
    const c = tape(['You are what they say you are.'], { size, thread: INK, padX: size * 1.2 }, Math.min(2, devicePixelRatio), 21);
    this.motto.replaceChildren(c);
    this.motto.style.top = `${innerHeight * 0.462}px`;
  }

  // ------------------------------------------------------------------ pages

  private front(first = 0): Page {
    return {
      name: 'Mothtongue',
      at: 'low',
      across: true,
      first,
      items: [
        { kind: 'go', label: 'Begin', act: () => this.begin() },
        { kind: 'go', label: 'Controls', act: () => this.menu.open(this.hands(() => this.menu.open(this.front(1)), 'lower')) },
        { kind: 'go', label: 'Sound and camera', act: () => this.menu.open(this.dials(() => this.menu.open(this.front(2)), 'lower')) },
      ],
    };
  }

  /** Both of these keep clear of the title when they are opened under it. */
  private hands(back: () => void, at: Page['at'] = 'middle'): Page {
    return { name: 'Controls', at, top: handsCard(), back, items: [{ kind: 'go', label: 'Back', act: back }] };
  }

  private dials(back: () => void, at: Page['at'] = 'middle'): Page {
    const s = this.set;
    const keep = (f: () => void) => (): void => {
      f();
      keepSettings(s);
      this.apply();
    };
    return {
      name: 'Sound and camera',
      at,
      back,
      items: [
        { kind: 'dial', label: 'Everything you hear', value: s.sound, set: (v) => keep(() => (s.sound = v))() },
        { kind: 'dial', label: 'The ballad', value: s.music, set: (v) => keep(() => (s.music = v))() },
        { kind: 'dial', label: 'How fast you look', value: s.look, set: (v) => keep(() => (s.look = v))() },
        { kind: 'flip', label: 'Push up to look', on: s.flip, yes: 'down', no: 'up', set: (v) => keep(() => (s.flip = v))() },
        { kind: 'go', label: 'Back', act: back },
      ],
    };
  }

  private rest(first = 0): Page {
    return {
      name: 'Stopped',
      first,
      back: () => this.carryOn(),
      items: [
        { kind: 'go', label: 'Carry on', act: () => this.carryOn() },
        { kind: 'go', label: 'Start the night again', act: () => this.anew() },
        { kind: 'go', label: 'Controls', act: () => this.menu.open(this.hands(() => this.menu.open(this.rest(2)))) },
        { kind: 'go', label: 'Sound and camera', act: () => this.menu.open(this.dials(() => this.menu.open(this.rest(3)))) },
        { kind: 'go', label: 'Put it down', act: () => this.toTitleAgain() },
      ],
    };
  }

  private nav(n: Nav): void {
    if (this.stage === 'play') {
      if (n === 'pause') this.stop();
      return;
    }
    if (this.album.running && (n === 'ok' || n === 'back' || n === 'pause')) this.album.skip();
    else if (this.menu.isOpen) this.menu.nav(n);
  }

  // ------------------------------------------------------------------ going from one thing to the next

  private hold(): void {
    this.menu.close();
    this.motto.style.opacity = '0';
    this.input.live = true;
    if (this.input.device === 'keys') this.input.grab();
  }

  /** The title comes undone, and the camera walks round behind her. */
  begin(): void {
    const { night } = this;
    if (!night) return;
    this.hold();
    night.world.waiting = false;
    this.opened = 0;
    const from = titleShot(this.t);
    night.shot = (eye: Eye) => {
      const k = smooth(this.opened / 1.9);
      if (k >= 1) night.shot = null;
      return mixShot(from, eye, k);
    };
    this.to('play');
  }

  /** Straight into another night. */
  anew(): void {
    const { night } = this;
    if (!night) return;
    this.seed = 1 + Math.floor(Math.random() * 1_000_000);
    this.album.clear();
    this.words.clear();
    night.again(this.seed);
    this.sound.again();
    this.hold();
    this.linen = 0;
    this.opened = 9;
    this.to('play');
  }

  stop(): void {
    if (this.stage !== 'play' || !this.night) return;
    this.night.paused = true;
    this.input.live = false;
    this.input.release();
    this.to('stopped');
    this.menu.open(this.rest());
  }

  carryOn(): void {
    if (this.stage !== 'stopped' || !this.night) return;
    this.hold();
    this.night.paused = false;
    this.to('play');
  }

  private toTitleAgain(): void {
    this.seed = CLEAR[Math.floor(Math.random() * CLEAR.length)] as number;
    this.fade = 1;
    this.toTitle();
  }

  // ------------------------------------------------------------------ what happens

  /** The key that rings the Tongue, until it has been used often enough to know. */
  private tag(): void {
    this.show?.hoop.label(this.learned >= 2 ? null : tape([this.input.ringKey], { size: 46, padX: 26, padY: 22, fray: 9 }, 2, 5));
  }

  private hear(world: World, e: SimEvent): void {
    this.sound.event(world, e);
    switch (e.type) {
      case 'clank':
        this.title.shake();
        break;
      case 'cry':
        this.crier = e.shouter;
        this.learned++;
        if (this.learned === 2) this.tag();
        if (this.show) this.album.add(this.show, world, e.cry, e.shouter);
        break;
      case 'say':
        this.words.say(e.who, e.text, e.how, e.how === 'shout' && e.who === this.crier);
        this.crier = -1;
        break;
      case 'last':
        this.last = e.who;
        break;
      case 'end':
        this.input.live = false;
        this.input.release();
        if (this.night) this.night.hands = false;
        this.to('closing');
        break;
      default:
    }
  }

  private after(dt: number): void {
    const { show } = this;
    if (!show) return;
    const hoop = show.hoopOn();
    this.words.only(this.night?.cut?.take.witness ?? null);
    this.words.update(
      dt,
      (id) => {
        const off = id === this.last && this.night?.world.ending === 'told';
        const p = show.headOf(id, off);
        if (!p) return null;
        const her = off ? show.headOf(-1, true) : null;
        return {
          x: p.x * innerWidth,
          y: p.y * innerHeight,
          behind: p.behind,
          under: p.under && { y: p.under.y * innerHeight, far: p.under.far },
          past: her?.under && !her.behind ? { x: her.x * innerWidth, y: her.y * innerHeight, r: her.under.r * innerHeight } : undefined,
        };
      },
      hoop && { x: hoop.x * innerHeight, y: hoop.y * innerHeight, r: hoop.r * innerHeight, low: hoop.low * innerHeight },
      this.night ? show.herOn(this.night.world).map((b) => ({ x: b.x * innerWidth, y: b.y * innerHeight, w: b.w * innerHeight, h: b.h * innerHeight })) : [],
    );
  }

  // ------------------------------------------------------------------ every picture

  frame(real: number, draw = true): void {
    const dt = Math.min(0.1, real);
    this.t += dt;
    this.opened += dt;
    this.input.poll(dt);
    const { night, show, print, title, album, stage } = this;
    const u = print.uniforms;

    if (stage === 'sewing') {
      // It is only as finished as they are, but it never stands quite still.
      title.done += clamp(this.made * 0.97 + 0.03 - title.done, 0, dt * 0.85);
    }
    const bare = stage === 'sewing' || (stage === 'title' && title.done < 0.999);
    if (bare) this.fade = 1;
    else if (stage === 'closing') {
      this.fade = Math.min(1, this.fade + dt / 2.1);
      if (this.fade >= 1) {
        if (night) night.paused = true;
        this.words.clear();
        if (night) album.open(night.world, this.last);
        this.to('album');
      }
    } else if (stage !== 'album') this.fade = Math.max(0, this.fade - dt / (stage === 'title' ? 2.6 : 0.9));
    if (stage === 'album' && album.finished && !this.menu.isOpen)
      this.menu.open({
        name: 'What they said',
        at: 'low',
        across: true,
        items: [
          { kind: 'go', label: 'Again', act: () => this.anew() },
          { kind: 'go', label: 'Put it down', act: () => this.toTitleAgain() },
        ],
      });
    if (stage === 'title') {
      const words = this.fade < 0.6 && this.menu.name === 'Mothtongue' ? '1' : '0';
      if (this.motto.style.opacity !== words) this.motto.style.opacity = words;
    }

    const whole = this.fade >= 1;
    this.linen += ((stage === 'stopped' ? 1 : 0) - this.linen) * (1 - Math.exp(-dt * 9));
    this.words.hidden = stage === 'stopped';
    if (night && show && !whole) night.frame(real, false);
    else if (night && show && stage === 'title') night.frame(real, false);

    // The title hangs in front of whichever camera is looking.
    const cam = night && show && !whole ? show.cam : this.over;
    const hung = stage === 'sewing' || stage === 'title' || this.opened < 3;
    title.group.visible = hung;
    if (hung) {
      const home = cam === this.over ? this.cloth : (show as Show).scene;
      if (title.group.parent !== home) home.add(title.group);
      title.update(dt, cam, stage === 'play');
    }
    album.group.visible = stage === 'album';
    if (stage === 'album') album.update(dt, this.over);

    u.uFade.value = this.fade;
    u.uKeep.value = stage === 'album' ? album.near : hung ? title.keep : 0;
    u.uLinen.value = Math.max(show?.fx.linen ?? 0, 0.8 * this.linen);
    u.uDrain.value = 0.7 * this.linen;
    this.listen(dt);
    if (!draw) return;
    if (whole) {
      u.uTime.value = light.uTime.value = this.t;
      if (stage === 'sewing' || !show) light.uFire.value.set(-2.6, 1.4, 0.4, 0.42);
      u.uFocus.value = title.far;
      light.uPixel.value = (2 * Math.tan((FOV * Math.PI) / 360)) / print.target.height;
      this.r.setRenderTarget(print.target);
      this.r.clear();
      this.r.render(this.cloth, this.over);
      print.print(this.over);
    } else if (show && night) show.draw(night.world);
    this.pace(real);
  }

  private readonly way = new THREE.Vector3();
  private listen(dt: number): void {
    const { night, show } = this;
    if (!night || !show) return;
    const c = show.cam;
    c.getWorldDirection(this.way);
    const h = night.hero.pos;
    this.sound.frame(night.world, { x: c.position.x, z: c.position.z, yaw: Math.atan2(this.way.x, this.way.z), hx: h.x, hz: h.z }, dt);
  }

  /** Draws fewer pixels if this machine is struggling, and more again if it was only a hiccup. */
  private pace(real: number): void {
    if (this.stage !== 'play' || this.opened < 3 || real > 0.25) return;
    this.slow = clamp(this.slow + (real > 1 / 47 ? real : -real * 0.7), 0, 3);
    this.quick = real < 1 / 57 ? this.quick + real : 0;
    this.usual += (real - this.usual) * (1 - Math.exp(-real * 2));
    this.trial = Math.max(0, this.trial - real);
    if (this.slow > 1.6 && this.trial === 0 && this.scale < SHARP.length - 1) {
      // A screen that is only ever given thirty pictures a second is no quicker for being blurred.
      if (this.scale > 0 && this.usual > this.before * 0.93) {
        this.scale--;
        this.trial = 60;
      } else {
        this.before = this.usual;
        this.scale++;
        this.trial = 2.5;
      }
      this.slow = 0;
      this.quick = -20;
      this.resize();
    } else if (this.quick > 25 && this.scale > 0) {
      this.scale--;
      this.quick = -40;
      this.resize();
    }
  }

  run(): void {
    let was = performance.now();
    const go = (now: number): void => {
      const real = Math.max(0, (now - was) / 1000);
      was = now;
      this.frame(real);
      requestAnimationFrame(go);
    };
    requestAnimationFrame(go);
  }

  get canvas(): HTMLCanvasElement {
    return this.r.domElement;
  }

  /** What was in the last picture. */
  get stats(): { calls: number; triangles: number } {
    return this.show?.stats ?? { calls: 0, triangles: 0 };
  }

  get where(): HTMLElement {
    return this.root;
  }
}
