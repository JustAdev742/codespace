// The whole evening: the title being sewn while the clay dries, the field, stopping, and what was said.

import * as THREE from 'three';
import { homeLine, lineIn } from '../audio/chorus.ts';
import { ahead } from '../player/ahead.ts';
import { Sound } from '../audio/sound.ts';
import { arrange } from '../input/glass.ts';
import { Input, waysOf, type Nav } from '../input/input.ts';
import { asTheyWere, binds, rebind, repress, type Act, type Board, type Press } from '../input/keys.ts';
import { Seat, type Kind } from '../input/seat.ts';
import { night as light } from '../render/paint.ts';
import { pocket } from '../render/pocket.ts';
import { Print } from '../render/post.ts';
import { GOLD_LAYER } from '../render/set.ts';
import { mixed } from '../render/stuff.ts';
import { Title } from '../render/title.ts';
import { maySwear, whoLeans } from '../sim/fire.ts';
import { joins, leaves, mayLeave, roomForOne } from '../sim/join.ts';
import { PYM, isTruth } from '../sim/lines.ts';
import type { CryId, Deed, SimEvent, World } from '../sim/types.ts';
import { AWAY, START, ground } from '../sim/bonfire.ts';
import { NOTHING, homeIndex, type ClayEvent } from '../sim/clay.ts';
import { pressed } from '../sim/linen.ts';
import { IT } from '../sim/reckon.ts';
import { duskRoad, evening } from '../sim/country.ts';
import { idOf } from '../sim/souls.ts';
import { songOf } from '../sim/town.ts';
import { clamp, forward, lerp, rightOf, smooth, wrap, yawTo } from '../sim/vec.ts';
import { POURED } from '../sim/words/home.ts';
import { NAMES } from '../sim/words/names.ts';
import { growing } from '../sim/words/since.ts';
import { Captions, sample, type Box, type Spot } from '../ui/captions.ts';
import { ROWS, glassCard, handsPage, type Asked, type Column } from '../ui/hands.ts';
import { Menu, capSize, type Page } from '../ui/menu.ts';
import { fingers, lay, onTurn, page, spot } from '../ui/page.ts';
import { Leans, type Keys } from '../ui/leaning.ts';
import { Patches, hat, patch } from '../ui/patches.ts';
import { Seam } from '../ui/seam.ts';
import { LINEN, PALE, badge, bare, cap, clapper, tape, weave, wideOf } from '../ui/sewn.ts';
import { keepSettings, readSettings, wordsAt, type Settings } from '../ui/settings.ts';
import { sorry } from '../ui/sorry.ts';
import { Album } from './album.ts';
import { FOV, type Eye } from './camera.ts';
import { ClayRoom, makeClay } from './clay.ts';
import { Film } from './film.ts';
import { furtherBy, makeCast, makeCountry, makeFriend, makeFurther, makeHome, makePlayer, makeUphill, uphillBy, type Country, type Which } from './cast.ts';
import { Hearth } from './hearth.ts';
import { afterwards, byMorning, onward, remember, since, soFar, tonight, unheardOf, whereNext, type Nights, type Where } from '../sim/nights.ts';
import { after as lived, finished, pastsOf, tuneOf, wears, type Past } from '../sim/past.ts';
import { keepLife, leaveWord, lostLately, readLife, type Kept } from './keep.ts';
import { nameOf } from './names.ts';
import { keepStill, still } from './still.ts';
import { Night } from './night.ts';
import { heard } from './pass.ts';
import { Show, type Cast, type Shot } from './show.ts';
import type { Take } from './take.ts';

/** What it says under the name, until it has something to ask. */
const MOTTO = 'You are what they say you are.';
const WHERRY = idOf('wherry');
const MARL = idOf('marl');
/** The first time anybody calls her anything: how long after that it begins to be sewn, how long that takes, and when it comes undone again. */
const CROWN = { from: 1.25, sewn: 1.7, off: 5.6, gone: 10 } as const;
/** How long it takes the camera to come round behind her when the night begins. */
const ROUND = 3;
/** What there is to go on to, if it isn't only another night. */
const NEXT: Partial<Record<Where, string>> = { hills: 'Over the hill', city: 'The big road' };
/** And for anybody who would sooner have another go at what they have just had. */
const AGAIN: Partial<Record<Where, string>> = { market: 'Start the morning again', city: 'Go back a little' };

/** A scrap of cloth with what to press on it, and what happens if you do. */
const ringTag = (key: string): HTMLCanvasElement =>
  tape([key], { size: 46, padX: 24, padY: 24, fray: 9, left: 62, mark: (c, h) => (c.translate(44, h * 0.14), clapper(c, h * 0.68)) }, 2, 5);

/** When there are two of them it isn't the Tongue that does it, it is whoever is looking. */
const shoutTag = (key: string): HTMLCanvasElement => {
  const wide = Math.max(62, wideOf(key, 40) + 34);
  return tape(['*Shout!*'], { size: 46, padX: 26, padY: 26, fray: 9, left: wide + 22, mark: (c, h) => cap(c, key, 6, h / 2, wide, 40) }, 2, 9);
};

/** And one for the thread: there is nothing on it but the key, and a length of the thread itself. */
const pullTag = (key: string): HTMLCanvasElement =>
  tape([key], {
    size: 46, padX: 26, padY: 26, fray: 9, left: 40,
    mark: (c, h) => {
      c.lineCap = 'round';
      for (const [d, w, style] of [[2, 7, 'rgba(20,10,6,.5)'], [0, 6, '#a8701c'], [-1, 2.4, '#ffd98a']] as const) {
        c.strokeStyle = style;
        c.lineWidth = w;
        c.beginPath();
        c.moveTo(34 + d * 0.5, h * 0.12 + d);
        c.bezierCurveTo(16 + d * 0.5, h * 0.36 + d, 52 + d * 0.5, h * 0.52 + d, 33 + d * 0.5, h * 0.74 + d);
        c.stroke();
      }
      // An arrow would be an arrow. This is a needle, going the way the thread goes.
      c.fillStyle = '#5c6273';
      c.beginPath();
      c.moveTo(33, h * 0.72);
      c.lineTo(38, h * 0.74);
      c.lineTo(31, h * 0.93);
      c.closePath();
      c.fill();
    },
  }, 2, 9);

/** Whatever anybody can be told to do with whatever is in front of them, and what they do it with. */
const TAGS = [['lift', 'ring'], ['drop', 'ring'], ['say', 'ring'], ['throw', 'strike'], ['strike', 'strike'], ['jump', 'jump'], ['dodge', 'dodge'], ['cut', 'strike'], ['ring', 'ring'], ['pull', 'glimpse'], ['sew', 'ring'], ['hang', 'ring']] as const;
const WITH = new Map<string, (typeof TAGS)[number][1]>(TAGS);

export type Stage = 'dark' | 'clay' | 'sewing' | 'title' | 'play' | 'stopped' | 'closing' | 'album';

/** How many pairs of hands can be at the clay at once. They need a good hundred megabytes each while they are at it. */
const HANDS = (): number => (fingers() ? 4 : 6);
/** Sharpness gives way before smoothness does, and smooth edges after that. How many dots there are for each of the page's, and how many times the edges are gone over. */
const DESK = [[1, 4], [0.85, 4], [0.72, 4], [0.6, 4], [0.52, 2]] as const;
/** The dots on a telephone are smaller, and there is less inside it to draw them with. It starts one from the top, and goes up if that is no trouble. */
const PALM = [[1.9, 4], [1.5, 4], [1.25, 4], [1.05, 2], [0.85, 0]] as const;

/** Out among them, looking at what they are looking at: somebody standing in front of a fire, exactly in front of it. */
export function titleShot(t: number): Shot {
  const f = forward(AWAY);
  const s = rightOf(AWAY);
  const back = 8;
  if (still.on) t = 0;
  const side = 0.12 * Math.sin(t * 0.17);
  const x = START.x + f.x * back + s.x * side;
  const z = START.z + f.z * back + s.z * side;
  const y = ground(x, z) + 1.35 + 0.025 * Math.sin(t * 0.23);
  return { pos: { x, y, z }, look: { x: START.x, y: y + back * 0.026, z: START.z }, fov: 33, focus: back, soft: 3 };
}

/** Between two of them, up to her, and round to where she can see what they are standing in front of. It was only ever behind her. */
function round(from: Shot, eye: Eye, k: number): Shot {
  const polar = (p: { x: number; z: number }): { a: number; r: number } => ({ a: Math.atan2(p.x - eye.at.x, p.z - eye.at.z), r: Math.hypot(p.x - eye.at.x, p.z - eye.at.z) });
  const a = polar(from.pos);
  const b = polar(eye.pos);
  const near = smooth(k / 0.42);
  const turn = smooth((k - 0.24) / 0.76);
  // Whichever way it is going to have to stand in the end.
  let sweep = wrap(b.a - a.a);
  if (Math.abs(sweep) > Math.PI * 0.92 && Math.sign(sweep) !== Math.sign(eye.swing || sweep)) sweep -= Math.sign(sweep) * Math.PI * 2;
  const ang = a.a + sweep * turn;
  const far = lerp(lerp(a.r, 4.3, near), b.r, turn);
  return {
    pos: { x: eye.at.x + Math.sin(ang) * far, y: lerp(from.pos.y, eye.pos.y, turn) + 0.25 * Math.sin(turn * Math.PI), z: eye.at.z + Math.cos(ang) * far },
    look: { x: lerp(from.look.x, eye.look.x, turn), y: lerp(from.look.y, eye.look.y, near), z: lerp(from.look.z, eye.look.z, turn) },
    fov: lerp(from.fov, eye.fov, near),
    focus: lerp(far, eye.focus, turn),
    soft: lerp(1.4, eye.soft, turn),
  };
}

/** Nights on which nobody walks in front of the title. The first is the first anybody plays. */
export const CLEAR = [84, 136, 88, 46, 68, 146];

export class Game {
  stage: Stage = 'sewing';
  readonly input: Input;
  readonly patches: Patches;
  /** What she can do about whatever they are saying. */
  readonly leans = new Leans();
  readonly menu = new Menu();
  readonly words: Captions;
  readonly album = new Album();
  /** The story of how she got to be what she is, whenever she wants to see it. */
  film: Film | null = null;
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
  private line = MOTTO;
  private fade = 1;
  private linen = 0;
  /** How far the lamp is turned down behind the Long Cloth, and how nearly shut the eye is between one scene and the next. */
  private dim = 0;
  private shut = 0;
  private turning: (() => void) | null = null;
  /** How long it takes to shut, and to open again; and whether it is being kept shut until something is ready. */
  private lids: readonly [number, number] = [0.34, 0.8];
  private asleep = false;
  /** How long there has been nothing to look at. */
  private dark = 0;
  /** At the bench it is somebody else who shuts it: how many seconds that takes, or how many it takes to open. */
  private shutting = 0;
  /** Whether it was being held shut, a moment ago, until there was somewhere to go. */
  private waited = false;
  /** When the rest of the country is finished. */
  private abroad: Promise<void> = Promise.resolve();
  /** And the village, from when anybody first asked for it. */
  private built: Promise<void> | null = null;
  /** The bench that everything starts at, while there is anybody sitting at it, and the dark on either side of that. */
  room: ClayRoom | null = null;
  readonly hearth = new Hearth();
  /** Which life this is, if it is one that anybody would want back. */
  private life: Kept | null = null;
  /** Everybody, out of clay; from when anybody first asked for them. */
  private sculpted: Promise<Cast> | null = null;
  /** How long since they first called her something. */
  private crown = -1;
  /** Whoever is waiting for so many seconds to have gone by. */
  private waits: { t: number; go: () => void }[] = [];
  /** A scrap of cloth with a key on it, for the bench: nothing there is big enough to tie one to. */
  private readonly scrap = document.createElement('div');
  private village: Country | null = null;
  private cast: Cast | null = null;
  private closed = 0;
  private t = 0;
  private opened = 9;
  private seed: number;
  private last: number | null = null;
  private crier: number | null = null;
  /** Which of the last pictures was up a moment ago. */
  private scene: Take | string | null = null;
  private made = 0;
  private learned: [number, number] = [0, 0];
  private readonly sharps = fingers() ? PALM : DESK;
  private scale = fingers() ? 1 : 0;
  /** What that was before the night was over. */
  private sharp = 0;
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
    pocket.is = fingers();
    const r = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    r.toneMapping = THREE.NoToneMapping;
    r.setPixelRatio(1);
    const c = r.domElement;
    c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;opacity:0;transition:opacity .5s ease;touch-action:none';
    c.setAttribute('role', 'img');
    c.setAttribute('aria-label', 'A field at night, with a bonfire in it');
    this.r = r;
    root.style.background = `#cfc5aa url(${weave(LINEN, 4, 2).toDataURL()})`;
    const h1 = document.createElement('h1');
    h1.className = 'sr';
    h1.textContent = 'Mothtongue';
    this.motto.style.cssText = 'position:absolute;left:50%;margin:0;transform:translateX(-50%);opacity:0;transition:opacity .9s ease;z-index:3;pointer-events:none';
    this.motto.setAttribute('aria-label', MOTTO);
    const sheet = lay(root);
    this.input = new Input(c);
    this.input.spot = spot;
    this.patches = new Patches(this.input.glass);
    this.lie();
    this.words = new Captions(nameOf);
    // On her own there is no need to be told whose words they are.
    this.words.portrait = (id) => (id < 0 && id !== IT && this.night?.world.heroes.length !== 2 ? null : (this.show?.portrait(id) ?? null));
    this.scrap.style.cssText = 'position:absolute;left:0;top:0;z-index:2;opacity:0;transition:opacity .25s ease;pointer-events:none;transform-origin:50% 0';
    this.scrap.setAttribute('aria-hidden', 'true');
    sheet.append(h1, c, this.seam.el, this.scrap, this.hearth.el, this.words.el, this.album.el, this.patches.el, this.leans.el, this.motto, this.menu.el);
    const { w, h } = this.pixels();
    r.setSize(w, h, false);
    this.print = new Print(r, w, h);
    this.over.aspect = w / h;
    this.over.updateProjectionMatrix();
    this.over.layers.enable(GOLD_LAYER);
    this.over.updateMatrixWorld(true);
    this.cloth.background = new THREE.Color(1.3, 1.2, 0.95);
    this.cloth.add(this.title.group);
    this.album.onSew = (cry, n) => this.sound.sew(cry, n);
    this.album.onLine = (told) => this.sound.closing(told);
    this.menu.onMove = () => this.sound.move();
    this.menu.onPick = () => this.sound.choose();
    onTurn(() => this.resize());
    window.addEventListener('keydown', () => this.album.skip());
    window.addEventListener('pointerdown', () => this.album.skip());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.stage === 'play') this.stop();
    });
    // Most of what the card was given, nobody kept a copy of. If it forgets, it will all have to be made again.
    c.addEventListener('webglcontextlost', () => this.forgotten());
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement && this.input.device === 'touch') this.stop();
    });
    this.input.onNav = (n) => this.nav(n);
    this.input.onLost = () => this.stop();
    this.input.onSeat = (kind, index) => this.knock(kind, index);
    this.input.onDevice = () => this.tag();
    this.apply();
  }

  /** Everything there was to see has gone. They haven't lost their place, only their picture of it. */
  private forgotten(): void {
    if (this.stage === 'play') this.stop();
    const again = (): void => {
      if (!document.hidden) location.reload();
      else document.addEventListener('visibilitychange', again, { once: true });
    };
    // Unless that is what happened the last time as well, and then it had better wait until it is asked.
    if (lostLately()) return sorry(['That was more than this machine could hold.', 'Press here to try it again.'], again);
    this.menu.close();
    this.hearth.light();
    setTimeout(again, 900);
  }

  /** How many real pixels to draw. */
  private pixels(): { w: number; h: number } {
    const [by] = this.sharps[this.scale] as readonly [number, number];
    const k = this.sharps === PALM ? Math.min(devicePixelRatio, by) : Math.min(devicePixelRatio, 1.5) * by;
    let w = page.w * k;
    let h = page.h * k;
    // A great big screen gets the same picture, a little larger.
    const most = Math.sqrt(Math.min(this.cap, this.sharps === PALM ? 2_000_000 : 2_800_000) / Math.max(1, w * h));
    if (most < 1) {
      w *= most;
      h *= most;
    }
    return { w: Math.max(2, Math.round(w)), h: Math.max(2, Math.round(h)) };
  }

  /** Sews everything a thumb presses on where thumbs are. */
  private lie(): void {
    this.input.glass.letGo();
    this.input.glass.sewn = arrange(page.w, page.h, page.safe);
    if (this.patches.el.childElementCount) this.patches.sew();
  }

  resize(): void {
    this.lie();
    const { w, h } = this.pixels();
    this.print.samples = (this.sharps[this.scale] as readonly [number, number])[1];
    this.r.setSize(w, h, false);
    if (this.show) this.show.resize(w, h);
    else this.print.resize(w, h);
    this.room?.resize(w / h);
    this.asking?.room.resize(w / h);
    this.over.aspect = w / h;
    this.over.updateProjectionMatrix();
    this.album.layout();
    this.film?.layout();
    if (this.motto.childElementCount) this.sewMotto();
  }

  private apply(): void {
    const { set } = this;
    for (const i of [this.input, this.input.other]) if (i) [i.speed, i.flip, i.latch.wanted] = [0.35 + set.look * 0.13, set.flip, set.once];
    this.sound.settings(set.sound, set.music);
    this.words.scale = wordsAt(set.words);
    Object.assign(binds, set.keys);
    keepStill(set.still);
  }

  private to(s: Stage): void {
    this.stage = s;
    this.sound.to(s);
  }

  private async mix(): Promise<void> {
    light.uStuff.value = await mixed();
    this.print.uniforms.uStuff.value = light.uStuff.value;
  }

  private people(most = HANDS()): Promise<Cast> {
    return (this.sculpted ??= makeCast((n, of) => (this.made = n / of), most, this.as));
  }

  /** Whoever it is only wants to look at one thing, and hasn't come to pick up where they left off. */
  private loose = false;
  /** Which of the two of them the clay has been made into. */
  private as: Which = 0;

  /** Mixes the paint, sews the title, sculpts everybody, and opens. `past` is whoever there was before her. */
  async load(loose = false, past: readonly Past[] | null = null): Promise<void> {
    this.loose = loose;
    const life = readLife();
    this.as = wears(past ?? (life ? pastsOf(life) : []));
    await this.mix();
    this.r.domElement.style.opacity = '1';
    await this.prepare();
    this.toTitle();
    const { cast, show } = this;
    if (!cast || !show) return;
    // Somebody who stopped in the village will be wanting the village.
    const first = !loose && readLife()?.chapter === 'home' ? this.raise() : Promise.resolve();
    this.abroad = first.then(() => this.outside(cast, show));
  }

  /** Stands everybody up in the field, and has a look at all of it, with nobody watching. */
  private async prepare(): Promise<void> {
    const cast = await this.people();
    this.cast = cast;
    this.made = 1;
    const { w, h } = this.pixels();
    const show = new Show(this.r, cast, w, h, this.print);
    this.show = show;
    show.hoop.likeness = (id) => {
      const face = show.portrait(id);
      return face && badge(face, 128, 1, id);
    };
    const night = new Night(show, this.input, this.seed);
    this.night = night;
    night.listeners.push({ event: (world, e) => this.hear(world, e) });
    night.after.push((dt) => this.after(dt));
    night.again(this.seed, true);
    show.scene.add(this.album.cloth.group);
    this.tag();
    // Everything is drawn once behind the cloth, so that nothing has to be made ready in front of anybody.
    show.scene.add(this.title.group);
    await show.warm(night.world);
  }

  // ------------------------------------------------------------------ somebody else

  /** Where the one half of it has been sewn to the other. */
  private readonly seam = new Seam();
  /** Somebody who would like to sit down, as soon as there is anybody for them to be. */
  private guest: Seat | null = null;

  private knock(kind: Kind, index: number): boolean {
    const { night } = this;
    if (this.stage !== 'play' || !night || this.turning || this.guest || fingers() || !roomForOne(night.world)) return false;
    this.guest = new Seat(kind, index);
    return true;
  }

  /** They have a log to sit on, and a face, and something to hold on to. */
  private sit(seat: Seat): void {
    const { night, input } = this;
    if (!night) return;
    input.other = night.friend = seat;
    this.guest = null;
    this.apply();
    this.words.cut();
    // Whatever anybody has learnt, they haven't.
    this.learned = [0, 0];
    this.tag();
    if (seat.kind === 'keys') input.grab();
  }

  /** And they have to go home. */
  private goodnight(): void {
    const { night } = this;
    if (!night) return;
    const gone = leaves(night.world);
    this.alone();
    if (gone) night.joined();
    this.words.cut();
    this.tag();
  }
  /** Nobody is holding the other end of anything. */
  private alone(): void {
    this.guest = this.input.other = null;
    if (!this.night) return;
    this.night.friend = null;
    this.show?.left(1);
  }

  /** The village, and everybody in it. Nobody makes it until somebody is going there. */
  private raise(): Promise<void> {
    return (this.built ??= (async () => {
      if (!this.cast || !this.show) return;
      await this.show.house(await this.homely(Math.min(HANDS(), navigator.hardwareConcurrency || 4)));
    })());
  }
  /** What it will be made of. Somebody may have started on it already, with fewer hands, and it is quicker to wait for them than to do it all again. */
  private homely(most: number): Promise<Country> {
    return (this.moulded ??= this.people(most).then(async (cast) => (this.village = await makeHome(cast, most))));
  }
  private moulded: Promise<Country> | null = null;

  // ------------------------------------------------------------------ before any of it

  /** Whoever there has been already, for whoever is about to be. */
  private past: readonly Past[] = [];

  /** From the very beginning: the dark, and somebody to light the lamp. */
  async fresh(past: readonly Past[] = [], loose = this.loose): Promise<void> {
    // Everything in the place has been made to fit the other one. It is quicker to go out and come in again.
    if (this.sculpted && wears(past) !== this.as && leaveWord(past, loose)) {
      this.to('dark');
      this.hearth.light();
      return location.reload();
    }
    this.loose = loose;
    this.past = past;
    this.as = wears(past);
    this.sound.again();
    this.album.clear();
    this.to('dark');
    this.hearth.light();
    if (!light.uStuff.value) await this.mix();
    const room = new ClayRoom(await makeClay(() => undefined), false, growing({ past }));
    room.resize(page.w / page.h);
    room.waiting = true;
    await room.warm(this.r, this.print);
    this.room = room;
    this.shut = 0;
    this.r.domElement.style.opacity = '1';
    this.hearth.out(2.2);
    // While somebody is busy with that, everything else there is gets made, by as many hands as can be spared.
    const spare = clamp((navigator.hardwareConcurrency || 4) - 1, 1, 4);
    void this.homely(spare);
    this.menu.open(this.inTheDark());
  }

  /** Tied to the lamp itself, so that anybody can see which lamp it is. */
  private inTheDark(): Page {
    const key = (): string | null => (this.input.device === 'touch' || fingers() ? null : this.input.keyFor(this.input.device === 'pad' ? 'jump' : 'ring'));
    return { name: 'In the dark', hung: () => this.room?.lantern ?? { x: 0.5, y: 0.8 }, items: [{ kind: 'go', label: 'Light the lamp', key, act: () => this.lamp() }] };
  }

  private lamp(): void {
    this.menu.close();
    this.hearth.out(0.5);
    if (this.room) this.room.waiting = false;
    this.fade = this.linen = this.dim = this.shut = 0;
    this.input.live = this.input.free = true;
    if (this.input.device === 'touch') this.fill();
    this.to('clay');
  }

  /** So many seconds, by the clock on the wall. */
  private wait(t: number): Promise<void> {
    return new Promise((go) => this.waits.push({ t, go }));
  }

  /** She is poured, and has to be left alone. That takes as long as it takes to make everything else. */
  private async pour(home: number): Promise<void> {
    const life: Kept = { ...unheardOf(CLEAR[home % CLEAR.length] as number), chapter: 'home', part: 'yard', home, ...(this.past.length ? { past: this.past } : {}) };
    this.keep(life);
    this.input.live = this.input.free = false;
    this.menu.close();
    // She has to dry first. Nobody wants to watch that.
    this.shutting = 0.55;
    await this.wait(1.1);
    this.room?.pour();
    this.shutting = -1.3;
    this.to('dark');
    let ready = false;
    const talk = (async () => {
      await this.wait(0.6);
      for (const text of POURED.first) {
        this.mutter(text);
        await this.wait(3.6);
      }
      for (let i = 0; !ready; i++) {
        await this.wait(1.9);
        if (ready) break;
        this.mutter(POURED.waiting[i % POURED.waiting.length] as string);
        for (let k = 0; k < 9 && !(ready && k > 5); k++) await this.wait(0.6);
      }
      this.mutter(POURED.cold);
      await this.wait(3.1);
    })();
    await this.wait(1.5);
    this.sound.pour();
    // Whatever holds everybody up for a moment had better not do it while that is running.
    await this.wait(8.4);
    if (!this.show) await this.prepare();
    await this.raise();
    const { cast, show } = this;
    ready = true;
    await talk;
    const world = ahead('yard', NAMES[home] as string, life.seed, 'helpful', 0, this.past);
    this.shutting = 0.7;
    await this.wait(0.8);
    this.room?.dispose();
    this.room = null;
    this.shutting = 0;
    await this.skipTo(world);
    this.shut = 1;
    this.lids = [0.34, 1.6];
    if (cast && show) this.abroad = this.outside(cast, show);
  }

  /** So that it is still there tomorrow; unless it was only somebody having a look round. */
  private keep(life: Kept): void {
    this.life = life;
    if (!this.loose) keepLife(life);
  }

  /** Whichever of them it is that has got this far, even if nobody saw how. */
  private get so(): Kept {
    return this.life ?? { ...unheardOf(this.seed), chapter: 'night', part: 'yard', home: 0 };
  }

  /** What that night will have come to, once it has been and gone. */
  private by(world: World): Kept {
    return { ...this.so, ...afterwards(world, this.so, 1 + Math.floor(Math.random() * 1_000_000)), chapter: 'night' };
  }

  /** Marl, from somewhere in the dark. */
  private mutter(text: string): void {
    this.room?.say(text);
    this.words.say(MARL, text, 'talk', 'tape', null, []);
    this.sound.mutter(MARL, text);
  }

  private heed(room: ClayRoom, e: ClayEvent): void {
    switch (e.type) {
      case 'say':
        room.say(e.text);
        this.words.say(MARL, e.text, 'talk', 'tape', null, []);
        this.sound.mutter(MARL, e.text);
        break;
      case 'hum': {
        const line = homeLine('', e.text, false, tuneOf(this.past));
        this.words.say(MARL, e.text, 'sing', 'tape', line, []);
        this.sound.mutter(MARL, e.text, line);
        break;
      }
      case 'stage':
        if (e.stage === 'ask' || e.stage === 'look') this.sound.clay('turned');
        if (e.stage === 'over') void this.pour(homeIndex(room.clay));
        break;
      default:
        this.sound.clay(e.type);
        if (e.type === 'lean') this.input.thump(0.25, 0.15, 500);
        if (e.type === 'pressed') this.input.thump(0.7, 0.5, 220);
    }
  }

  /** All of the pictures there are before there is anything to take a picture of. */
  private bench(real: number, draw: boolean): void {
    const dt = Math.min(0.1, real);
    const { room, stage, print } = this;
    if (room && stage === 'clay') {
      room.update(dt, room.touch(this.input));
      this.input.spent();
      for (const e of room.clay.events.splice(0)) this.heed(room, e);
    } else if (room && stage === 'dark') room.update(dt, NOTHING);
    if (this.shutting) this.shut = clamp(this.shut + dt / this.shutting, 0, 1);
    this.linen += ((stage === 'stopped' ? 1 : 0) - this.linen) * (1 - Math.exp(-dt * 9));
    this.words.hidden = stage === 'stopped';
    this.words.calm = true;
    const face = room?.face();
    const names = room?.names();
    this.words.update(
      dt,
      (id) => {
        const p = room?.headOf(id) ?? null;
        return p && { x: p.x * page.w, y: p.y * page.h, r: p.r * page.h, mouth: p.mouth && { x: p.mouth.x * page.w, y: p.mouth.y * page.h }, far: p.far, behind: p.behind };
      },
      null,
      [],
      [],
      room?.scrap ? [{ x: room.scrap.x + room.scrap.w / 2, y: room.scrap.y + room.scrap.h, w: room.scrap.w, h: room.scrap.h }] : [],
      [
        ...(face ? [{ x: face.x * page.w, y: face.y * page.h, w: face.r * 2.4 * page.h, h: face.r * 3.4 * page.h }] : []),
        // From the bottom of it, like everything else that is a box.
        ...(names ? [{ x: names.x * page.w, y: (names.y + names.h / 2) * page.h, w: names.w * page.w, h: names.h * page.h }] : []),
      ],
    );
    this.tie(room);
    this.sound.bench(room && stage !== 'dark' ? room.noise : null, dt);
    if (!draw || !room) return;
    const u = print.uniforms;
    u.uFade.value = u.uDim.value = 0;
    u.uShut.value = Math.max(smooth(this.shut), stage === 'dark' ? 0 : room.shut);
    u.uLinen.value = 0.8 * this.linen;
    u.uDrain.value = 0.7 * this.linen;
    room.draw(this.r, print);
  }

  private tied = '';
  private scrapped = { w: 0, h: 0 };
  /** What there is to do about it, in as few words as there are, for whatever they are doing it with. */
  private bid(how: 'rub' | 'pick' | 'take' | 'hold'): string {
    const { input } = this;
    const touch = input.device === 'touch';
    const key = touch || input.pointing ? null : input.keyFor('ring');
    if (how === 'rub') return 'Up and down';
    if (how === 'pick') return touch ? 'Tap one' : 'Pick one';
    if (how === 'take') return touch ? 'Tap it again' : (key ?? 'Click');
    return key === null ? 'Hold' : `Hold ${key}`;
  }
  /** Says so, for anybody who has been looking at it for a while without doing it. */
  private tie(room: ClayRoom | null): void {
    const at = room && (this.stage === 'clay' || this.asking) ? room.wants : null;
    const key = at ? this.bid(at.how) : '';
    this.scrap.style.opacity = key ? '1' : '0';
    if (room && !at) room.scrap = null;
    if (!key || !room || !at) return;
    if (key !== this.tied) {
      this.tied = key;
      const size = capSize() * (this.input.device === 'touch' ? 1.05 : 1.3);
      const cloth = tape([key], { size, padX: size * 0.6, padY: size * 0.5, fray: 6 }, Math.min(2, devicePixelRatio), 5 + key.length);
      this.scrap.replaceChildren(cloth);
      this.scrapped = { w: Number.parseFloat(cloth.style.width), h: Number.parseFloat(cloth.style.height) };
    }
    const { w, h } = this.scrapped;
    room.scrap = { x: at.x * page.w - w / 2, y: at.y * page.h, w, h };
    this.scrap.style.transform = `translate(${(at.x * page.w).toFixed(1)}px, ${(at.y * page.h).toFixed(1)}px) translateX(-50%) rotate(${(2.4 * Math.sin(this.t * 1.9)).toFixed(2)}deg)`;
  }

  // ------------------------------------------------------------------ somewhere else

  /** Somewhere further on, with no title and no waiting for the rest of the world to be made on the way there. */
  /** Somebody has come in at the end of a life by its address, and it isn't to be kept. This is whose it is. */
  suppose(so: Nights): void {
    this.life = { ...so, chapter: 'night', part: 'yard', home: so.home ?? 0 };
  }

  async skipTo(world: World): Promise<void> {
    this.hurries++;
    this.bound = world;
    this.nudge();
    await (world.cost ? this.furthest() : world.first ? this.raise() : world.upland ? this.hills() : this.abroad);
    this.hurries--;
    const { night } = this;
    if (!night) return;
    this.words.clear();
    this.recall(world);
    this.alone();
    this.asking = null;
    // If she is going to walk past it, it had better be there; and if it is three nights off, they can be getting on with it.
    const stone = this.show?.commission(world);
    if (world.first || world.cost) await stone;
    night.enter(world);
    this.sound.again();
    this.hold();
    // If there are two of them already, whoever is at the other end of the keyboard is the other one.
    if (world.heroes.length > 1) this.sit(new Seat('half'));
    this.fade = this.linen = this.dim = 0;
    this.title.done = 0;
    if (this.show) this.show.posing = this.show.turning = false;
    this.opened = 9;
    this.to('play');
  }

  /** How many things there are that somebody is only waiting for. */
  private hurries = 0;

  /** Whatever nobody is going to start on until something has happened. */
  private readonly later: { when: () => boolean; go: () => void }[] = [];
  private nudge(): void {
    for (const l of this.later.splice(0)) l.when() ? l.go() : this.later.push(l);
  }
  /** Where somebody is waiting to be, if they are in the dark and it is because of that. */
  private bound: World | null = null;
  /** On a telephone there isn't room for the whole country at once: it is put up a day ahead of whoever is walking through it. */
  private until(is: (world: World) => boolean): Promise<void> {
    const when = (): boolean => !fingers() || [this.bound, this.night?.world].some((w) => !!w && is(w));
    return when() ? Promise.resolve() : new Promise((go) => this.later.push({ when, go }));
  }

  /** While somebody is busy in the field, everything on the other side of the gate is made, by as many hands as can be spared. It is only ever made once, whoever asks. */
  private outside(cast: Cast, show: Show): Promise<void> {
    return (this.begun ??= this.beyond(cast, show));
  }
  private begun: Promise<void> | null = null;
  private async beyond(cast: Cast, show: Show): Promise<void> {
    const most = (navigator.hardwareConcurrency || 4) > 5 && !fingers() ? 3 : 2;
    const town = await makeCountry(cast, most, this.village);
    await show.settle(town);
    const { rumour, tellers } = show;
    if (!rumour || !tellers) return;
    const film = new Film(this.r, rumour.spare, tellers, rumour.moth, (d) => this.album.find(d));
    await film.ready();
    show.scene.add(film.cloth.group);
    this.album.el.after(film.el);
    this.film = film;
    // There isn't room for two people's thumbs on one telephone.
    if (!fingers()) await show.join(await makeFriend(most), town);
    // And what there is after tomorrow, for whenever it is tomorrow. Nobody has to wait for it to have tonight.
    let up = town;
    this.raising = (async (): Promise<void> => {
      if (fingers()) await uphillBy(most);
      await this.until((w) => !!w.country?.camp || !!w.upland || !!w.cost);
      up = await makeUphill(cast, most, town);
      await show.uphill(up);
      await show.understudy(await makePlayer(most));
      this.raised = true;
    })();
    this.going = this.raising.then(async () => {
      if (fingers()) await furtherBy(most);
      await this.until((w) => !!w.upland || !!w.cost);
      const all = await makeFurther(cast, most, up);
      await show.further(all);
      const clay = await makeClay(() => undefined, most);
      // The last of it is on the same hill as the first of it, and somebody who came in half way through hasn't got one yet.
      await this.raise();
      await show.lastly(all, clay);
      this.gone = true;
    });
  }
  /** And what there is at the end of the big road. */
  private going: Promise<void> = Promise.resolve();
  private gone = false;
  private async furthest(): Promise<void> {
    await this.hills();
    await this.raise();
    await this.going;
  }
  private raising: Promise<void> = Promise.resolve();
  private raised = false;
  private async hills(): Promise<void> {
    await this.abroad;
    await this.raising;
  }

  /** Somebody who comes in half way through has still got to have been there for the beginning of it. */
  private recall(world: World): void {
    const { show } = this;
    this.album.clear();
    if (!show) return;
    for (const d of world.record) {
      const w = evening(world.seed);
      const h = w.heroes[0];
      const who = w.people.find((p) => p.id === d.witness);
      if (!h || !who) continue;
      Object.assign(h.pos, d.heroPos);
      who.pos.x = d.eye.x;
      who.pos.z = d.eye.z;
      who.pos.y = w.ground(d.eye.x, d.eye.z);
      h.yaw = h.view = h.aim = yawTo(h.pos, who.pos);
      who.yaw = yawTo(who.pos, h.pos);
      h.state = 'ring';
      h.st = 1;
      h.ring = { phase: 'hold', t: 0.5, knot: null, from: { ...h.pos }, to: { ...h.pos }, drift: 0 };
      show.begin(w);
      show.event(w, { type: 'pose', hero: 0, cry: d.cry });
      const back = forward(h.yaw);
      show.look({ pos: { x: h.pos.x - back.x * 6, y: h.pos.y + 2, z: h.pos.z - back.z * 6 }, look: h.pos, fov: FOV, focus: 6 });
      for (let i = 0; i < 50; i++) {
        if (i === 36 && d.cry === 'crows') show.event(w, { type: 'crows', prop: 'crows' });
        show.stepped(w);
        show.animate(w, 1 / 30, 1);
      }
      show.set.shade(0);
      show.set.shade(1);
      show.r.setRenderTarget(this.print.target);
      show.r.render(show.scene, show.cam);
      show.r.setRenderTarget(null);
      w.record.push(d);
      this.album.add(show, w, d.cry, d.witness);
    }
    const first = world.country?.life[0]?.tales[0]?.first[0]?.truth;
    if (first?.prop !== 'back' && first?.prop !== 'up') return;
    // Nobody said anything; but he was lying there, or she was.
    const w = evening(world.seed);
    const h = w.heroes[0];
    const last = w.people.find((p) => p.name === first.witness);
    if (!h || !last) return;
    for (const p of w.people) if (p !== last || first.prop === 'up') p.state = 'gone';
    if (first.prop === 'back') {
      last.state = 'beaten';
      h.pos.x = last.pos.x + 1.5;
      h.pos.z = last.pos.z + 0.6;
      h.yaw = h.view = h.aim = yawTo(h.pos, last.pos);
    } else {
      w.ending = 'dead';
      h.state = 'rise';
    }
    show.begin(w);
    show.look({ pos: { x: h.pos.x, y: h.pos.y + 2, z: h.pos.z + 6 }, look: h.pos, fov: FOV, focus: 6 });
    for (let i = 0; i < 40; i++) {
      h.st = 0.4 + i * 0.01;
      show.stepped(w);
      show.animate(w, 1 / 30, 1);
    }
    show.set.shade(0);
    show.set.shade(1);
    show.r.setRenderTarget(this.print.target);
    show.r.render(show.scene, show.cam);
    show.r.setRenderTarget(null);
    if (first.prop === 'back') this.album.lying(show, w, last.id);
    else this.album.alone(show, w);
  }

  /** She has got to the gate before anybody has finished what is on the other side of it. */
  private get early(): boolean {
    const w = this.night?.world;
    return this.stage === 'play' && !!w && ((w.country?.open === true && !this.show?.valley) || (w.upland !== null && !this.show?.upland) || (w.first !== null && !this.show?.home) || (this.guest !== null && !this.show?.able));
  }

  /** The opening picture, with the title hung over it. */
  private toTitle(): void {
    const { night, show } = this;
    if (!night || !show) return;
    this.life = null;
    this.crown = -1;
    this.alone();
    night.again(this.seed, true);
    this.sound.again();
    night.shot = () => titleShot(this.t);
    show.posing = show.turning = true;
    this.album.clear();
    this.words.clear();
    this.input.live = false;
    this.linen = 0;
    this.title.done = 1;
    this.to('title');
    if (!this.motto.childElementCount) this.sewMotto();
    this.menu.open(this.front());
  }

  /** Straight on to the picture, over the tapes: it isn't something to press. */
  private sewMotto(line = this.line): void {
    this.line = line;
    const size = capSize() * (line === MOTTO ? 1.12 : 1.4);
    const c = bare([{ text: line, size, thread: PALE }], Math.min(2, devicePixelRatio), 21);
    this.motto.replaceChildren(c);
    this.motto.setAttribute('aria-label', line);
    this.motto.style.bottom = `${page.h * 0.032 + capSize() * 2.62}px`;
  }

  // ------------------------------------------------------------------ pages

  private front(first = 0): Page {
    const life = this.loose ? null : readLife();
    // Nobody can carry on with one that has been told all the way to the end.
    const from = (past: readonly Past[]) => (): void => this.turn(() => void this.fresh(past));
    if (this.line !== MOTTO) this.sewMotto(MOTTO);
    const start: Page['items'] = !life
      ? [{ kind: 'go', label: 'Begin', act: () => this.begin() }]
      : [
          finished(life) ? { kind: 'go', label: 'The next life', act: from(lived(life)) } : { kind: 'go', label: 'Carry on', act: () => this.resume(life) },
          { kind: 'go', label: 'Start over', act: () => this.menu.open(this.sure(from, life)) },
        ];
    const n = start.length;
    return {
      name: 'Mothtongue',
      at: 'foot',
      across: true,
      first,
      items: [
        ...start,
        { kind: 'go', label: 'Controls', act: () => this.menu.open(this.hands(() => this.menu.open(this.front(n)), 'lower')) },
        { kind: 'go', label: 'Sound and sight', act: () => this.menu.open(this.dials(() => this.menu.open(this.front(n + 1)), 'lower')) },
      ],
    };
  }

  /** There is somebody in it by now, and it would be a pity to lose her by accident, or whoever came before her. */
  private sure(from: (past: readonly Past[]) => () => void, life: Kept): Page {
    const back = (): void => this.menu.open(this.front(1));
    const name = finished(life) ? 'Forget the life you finished?' : 'Forget the life you are in the middle of?';
    const both = !finished(life) && pastsOf(life).length > 0;
    this.sewMotto(name);
    return {
      name,
      at: 'foot',
      across: true,
      back,
      first: both ? 2 : 1,
      items: [
        ...(both ? [{ kind: 'go' as const, label: 'Only that one', act: from(pastsOf(life)) }] : []),
        { kind: 'go', label: both ? 'That, and all before it' : 'Yes, forget it', act: from([]) },
        { kind: 'go', label: 'No', act: back },
      ],
    };
  }

  /** Wherever she had got to. */
  private resume(life: Kept): void {
    this.life = life;
    // The field that was behind the title all along is as good as any other, if that is all there is to tonight.
    if (life.chapter === 'night' && this.stage === 'title' && whereNext(life) === 'road') {
      if (this.night) remember(this.night.world, life);
      return this.begin();
    }
    this.turn(() => {
      const go = async (): Promise<void> => {
        this.asleep = true;
        await (life.chapter === 'home' ? this.raise() : this.abroad);
        await this.skipTo(life.chapter === 'home' ? ahead(life.part, NAMES[life.home] as string, life.seed, 'helpful', 0, pastsOf(life)) : life.chapter === 'dusk' ? since(duskRoad(life.seed), life) : tonight(life));
        this.asleep = false;
      };
      void go();
    });
  }

  /** What somebody is in the middle of saying ought to be done with something else, and which side of the page they are on. */
  private asked: Asked | null = null;
  private readonly column = { at: 0 };

  /** Both of these keep clear of the title when they are opened under it. */
  private hands(back: () => void, at: Page['at'] = 'side'): Page {
    const { input } = this;
    if (input.device === 'touch') return { name: 'Controls', at, top: glassCard(), again: glassCard, back, items: [{ kind: 'go', label: 'Back', act: back }] };
    const on: readonly Column[] = ['keys', input.other?.kind === 'half' ? 'half' : 'pad'];
    this.column.at = input.device === 'pad' ? 1 : 0;
    const { top, items } = handsPage({ on, alone: !input.other, col: this.column, asked: () => this.asked, make: () => input.make, held: () => !this.set.once, theirs: (code) => input.other?.kind === 'half' && input.other.takes(code), act: (row, c) => this.change(row, c) });
    const undo = (): void => {
      asTheyWere();
      this.changed();
    };
    return { name: 'Controls', at, top: top(), again: top, back, snug: true, items: [...items, { kind: 'go', label: 'Put them back as they were', act: undo }, { kind: 'go', label: 'Back', act: back }] };
  }

  /** Something is done with something else from now on. */
  private changed(): void {
    this.set.keys = structuredClone(binds);
    keepSettings(this.set);
    this.tag();
    this.menu.retop();
    this.menu.refresh();
  }

  /** They would sooner that were something else. Then it is whatever they press next. */
  private change(row: number, on: Column): void {
    const { acts } = ROWS[row] as (typeof ROWS)[number];
    if (on === 'pad' && acts.length > 1) {
      binds.crossed = !binds.crossed;
      return this.changed();
    }
    const a: Asked = (this.asked = { row, on, n: 0 });
    const ask = (): void =>
      this.input.choose(on, (what) => {
        const act = acts[a.n] as Act;
        const ok = what !== null && (typeof what === 'number' ? repress(act as Press, what) : rebind(on as Board, act, what));
        a.no = what !== null && !ok;
        if (ok) a.n++;
        if (what === null || a.n >= acts.length) this.asked = null;
        else ask();
        if (ok) return this.changed();
        this.menu.refresh();
      });
    ask();
    this.menu.refresh();
  }

  private dials(back: () => void, at: Page['at'] = 'side'): Page {
    const s = this.set;
    // Somebody saying something, as big as they would be saying it: next to where that is chosen, if there is room there.
    const roomy = (): boolean => page.w / page.h > 1.25;
    const beside = (): HTMLElement | null => (roomy() ? sample(wordsAt(s.words)) : null);
    const says = (): HTMLElement => {
      const el = sample(wordsAt(s.words));
      if (roomy()) el.style.display = 'none';
      return el;
    };
    const keep = (f: () => void) => (): void => {
      f();
      keepSettings(s);
      this.apply();
    };
    return {
      name: 'Sound and sight',
      at,
      back,
      top: says(),
      again: says,
      snug: true,
      items: [
        { kind: 'dial', label: 'Everything you hear', value: s.sound, set: (v) => keep(() => (s.sound = v))() },
        { kind: 'dial', label: 'The ballad', value: s.music, set: (v) => keep(() => (s.music = v))() },
        { kind: 'dial', label: 'How big the words are', value: s.words, beside, set: (v) => keep(() => ((s.words = v), this.menu.retop()))() },
        { kind: 'dial', label: 'How fast you look', value: s.look, set: (v) => keep(() => (s.look = v))() },
        { kind: 'flip', label: 'Looking up and down', on: s.flip, yes: 'upside down', no: 'as usual', set: (v) => keep(() => (s.flip = v))() },
        { kind: 'flip', label: 'See what they see', on: s.once, yes: 'press it once', no: 'hold it down', set: (v) => keep(() => (s.once = v))() },
        { kind: 'flip', label: 'Keep the picture still', on: s.still, yes: 'yes', no: 'no', set: (v) => keep(() => (s.still = v))() },
        { kind: 'go', label: 'Back', act: back },
      ],
    };
  }

  private rest(first = 0): Page {
    return {
      name: 'Stopped',
      at: 'side',
      first,
      back: () => this.carryOn(),
      items: [
        { kind: 'go', label: 'Carry on', act: () => this.carryOn() },
        ...this.back(),
        ...(this.night && mayLeave(this.night.world) ? [{ kind: 'go' as const, label: 'Goodnight to the one in the hat', act: () => (this.goodnight(), this.carryOn()) }] : []),
        { kind: 'go', label: 'Controls', act: () => this.menu.open(this.hands(() => this.menu.open(this.rest(this.night?.world.heroes[1] ? 3 : 2)))) },
        { kind: 'go', label: 'Sound and sight', act: () => this.menu.open(this.dials(() => this.menu.open(this.rest(this.night?.world.heroes[1] ? 4 : 3)))) },
        { kind: 'go', label: 'Quit', act: () => this.turn(() => this.toTitleAgain()) },
      ],
    };
  }

  /** For anybody who would like another go at it. */
  private back(): Page['items'] {
    const life = this.life;
    if (!life || life.chapter === 'night') return [{ kind: 'go', label: AGAIN[life ? whereNext(life) : 'road'] ?? 'Start the night again', act: () => this.turn(() => this.anew()) }];
    return [{ kind: 'go', label: life.chapter === 'dusk' ? 'Start the road again' : 'Go back a little', act: () => this.resume(life) }];
  }

  private nav(n: Nav): void {
    if (this.turning) return;
    if (this.stage === 'clay') {
      if (n === 'pause') this.pause();
      return;
    }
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
    if (!this.asking && (this.input.device === 'keys' || this.input.other?.kind === 'keys')) this.input.grab();
    if (this.input.device === 'touch') this.fill();
  }

  /** All of the glass, on anything that will allow it, and no turning round when it is tilted. */
  private fill(): void {
    const root = document.documentElement;
    if (document.fullscreenElement || !root.requestFullscreen) return;
    root
      .requestFullscreen({ navigationUI: 'hide' })
      .then(() => (screen.orientation as unknown as { lock?: (way: string) => Promise<void> }).lock?.('landscape'))
      .catch(() => undefined);
  }

  /** The title comes undone, and the camera walks round behind her. */
  begin(): void {
    const { night } = this;
    if (!night) return;
    this.hold();
    night.world.waiting = false;
    if (this.show) this.show.posing = false;
    this.opened = 0;
    const from = titleShot(this.t);
    let k = 0;
    night.shot = (eye: Eye, dt: number) => {
      const w = night.world;
      // Anybody who has seen it before can be on their way.
      const keen = Math.hypot(night.hero.vel.x, night.hero.vel.z) > 0.6 || w.cries > 0 || night.hero.state !== 'move' || eye.held;
      k = still.on ? 1 : Math.min(1, k + (dt / ROUND) * (keen ? 2.6 : 1));
      if (k >= 1) night.shot = null;
      if (this.show) this.show.turning = k < 0.86;
      return round(from, eye, k);
    };
    this.to('play');
  }

  /** The eye shuts, and when it opens there is something else in front of it. */
  private turn(then: () => void, shuts = 0.34, opens = 0.8): void {
    if (this.turning) return;
    this.menu.close();
    this.turning = then;
    this.lids = [shuts, opens];
  }

  /** Stops for a minute, at the bench. */
  private pause(): void {
    const { input } = this;
    input.live = input.free = false;
    this.to('stopped');
    const again = (first: number) => (): void => this.menu.open(rest(first));
    const on = (): void => {
      this.menu.close();
      input.live = input.free = true;
      this.to('clay');
    };
    const rest = (first = 0): Page => ({
      name: 'Stopped',
      at: 'side',
      first,
      back: on,
      items: [
        { kind: 'go', label: 'Carry on', act: on },
        { kind: 'go', label: 'Controls', act: () => this.menu.open(this.hands(again(1))) },
        { kind: 'go', label: 'Sound and sight', act: () => this.menu.open(this.dials(again(2))) },
      ],
    });
    this.menu.open(rest());
  }

  /** She has walked out of the last evening, and it is later, and there is a road. */
  private dusk(): void {
    const { night } = this;
    if (!night) return;
    const seed = this.life?.seed ?? this.seed;
    this.keep({ ...this.so, chapter: 'dusk' });
    this.words.clear();
    this.scene = null;
    night.enter(since(duskRoad(seed), this.so));
    this.sound.again();
    this.opened = 9;
  }

  /** Straight into another night. */
  anew(lingers = this.so.lingers ?? false): void {
    const { night } = this;
    if (!night) return;
    this.crown = -1;
    this.keep({ ...this.so, chapter: 'night', lingers });
    this.album.clear();
    this.words.clear();
    const next = tonight(this.so, night.friend ? 2 : 1);
    if ((next.upland && !this.raised) || (next.cost && !this.gone)) {
      // It is a big hill. It might not have been finished yet.
      this.asleep = true;
      this.bound = next;
      this.nudge();
      void (next.cost ? this.furthest() : this.hills()).then(() => {
        this.asleep = false;
        this.into(next);
      });
    } else this.into(next);
  }

  private into(next: World): void {
    const { night } = this;
    if (!night) return;
    this.asking = null;
    // Nobody's words come along with her.
    this.words.clear();
    night.enter(next);
    this.sound.again();
    this.hold();
    this.linen = this.dim = 0;
    if (this.stage === 'album') this.scale = this.sharp;
    this.resize();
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
    this.fade = this.dim = 0;
    this.toTitle();
  }

  // ------------------------------------------------------------------ what happens

  /** How many times somebody has to do it before they know which key it is. Shouting for somebody else is odder than ringing for yourself. */
  private get enough(): number {
    return this.input.other ? 3 : 2;
  }

  /** The key that rings the Tongue, until it has been used often enough to know. */
  private tag(): void {
    const seat = this.input.other;
    const cue = (i: 0 | 1, key: string | null): HTMLCanvasElement | null => (key === null || this.learned[i] >= this.enough ? null : seat ? shoutTag(key) : ringTag(key));
    this.show?.hoop.label(cue(0, this.input.ringKey));
    const pull = this.input.glimpseKey;
    this.show?.thread.label(pull === null ? null : pullTag(pull));
    // And the same again for whoever has the other half of it.
    this.show?.hoops[1]?.label(seat && cue(1, seat.keyFor('ring')));
    this.show?.threads[1]?.label(seat && pullTag(seat.keyFor('glimpse')));
    const free = this.input.unheld ? 'Start' : 'Enter';
    this.show?.spare.sew('sit', tape([free], { size: 46, padX: 26, padY: 26, fray: 9, left: 96, mark: (c, h) => c.drawImage(hat(38, 2), 2, h / 2 - 46, 92, 92) }, 2, 8));
    // What to press, and what comes of it. On glass there is a picture on the thing itself, and that is the one to look for.
    for (const [does, act] of TAGS) {
      const k = act === 'glimpse' ? this.input.glimpseKey : this.input.keyFor(act);
      this.show?.tags.sew(does, k === null ? patch(act, 40, 2) : tape([k], { size: 46, padX: 26, padY: 26, fray: 9, left: 96, mark: (c, h) => c.drawImage(patch(does, 38, 2), 2, h / 2 - 46, 92, 92) }, 2, 5 + act.length));
    }
    if (this.menu.name === 'In the dark') this.menu.open(this.inTheDark());
  }

  private hear(world: World, e: SimEvent): void {
    this.sound.event(world, e);
    switch (e.type) {
      case 'clank':
        this.title.shake();
        break;
      case 'call':
        // It is no good to anybody but the one who has to do it.
        this.toward.set(-1 - e.hero, this.t + 1.6);
        break;
      case 'cry':
        this.crier = e.shouter;
        if (++this.learned[e.shouter === -2 ? 1 : 0] === this.enough) this.tag();
        this.pose = { world, cry: e.cry, who: e.shouter, of: e.hero, deed: world.record.at(-1), t: 0.6 };
        this.keepsake(0);
        break;
      case 'say':
        // There are people a long way off up here, and they are talking to each other.
        if (!heard(world, e.who, e.how === 'shout')) break;
        this.words.say(e.who, e.text, e.how, e.who === PYM && isTruth(e.was ?? e.text) ? 'board' : e.how === 'shout' && e.who === this.crier ? 'banner' : 'tape', e.how !== 'sing' ? null : world.first ? homeLine(world.first.home, e.text, (e.with?.length ?? 0) > 0, tuneOf(world.past)) : lineIn(songOf(world), e.text)?.line, e.with);
        this.crier = null;
        break;
      case 'sight':
        // Before anybody else ever did.
        this.crier = WHERRY;
        if (this.show) this.album.ferry(this.show, world, e.who, e.cry);
        break;
      case 'part':
        if (this.life?.chapter === 'home') this.keep({ ...this.life, part: e.part });
        break;
      case 'named':
        if (world.country?.dusk) this.crown = 0;
        // That is who she is now. Anybody who gets up and goes home before breakfast has still been called it.
        if (!this.loose) keepLife(this.by(world));
        break;
      case 'fire':
        // It is a long way up there and down again. Nobody should have to do it twice.
        if (e.act === 'morning' && world.upland && !this.loose) this.keep({ ...this.so, ...byMorning(world, this.so) });
        break;
      case 'cost':
        this.leads(world, e);
        break;
      case 'hush':
        // The tune goes on until there is nobody humming it. Then it is where it is.
        this.words.stop(MARL);
        break;
      case 'last':
        this.last = e.who;
        // Whatever anybody was shouting over their shoulder, they have gone.
        this.words.hush();
        break;
      case 'released':
        if (this.show && world.country) this.album.lying(this.show, world, e.who);
        break;
      case 'road':
        if (this.show) this.album.alone(this.show, world);
        break;
      case 'hit':
        if (world.ending === 'silent') this.words.hush();
        break;
      case 'become':
        // What they said about the last one was about the last one.
        this.words.hush();
        break;
      case 'pull':
        if (e.on) this.words.hush();
        // Once is enough to know what it does.
        else if (this.show) this.show.pulled = true;
        break;
      case 'end':
        this.input.live = false;
        this.input.release();
        if (this.night) this.night.hands = false;
        this.keep(this.by(world));
        this.words.hush();
        this.closed = 0;
        this.to('closing');
        break;
      default:
    }
  }

  /** One thing leads to another, and nobody is asked whether they would like to go to bed. */
  private leads(world: World, e: Extract<SimEvent, { type: 'cost' }>): void {
    if (e.act !== 'kept' && e.act !== 'go') return;
    const so = { ...this.so, ...soFar(world, this.so) };
    if (!this.loose) this.keep(so);
    else this.life = so;
    if (e.part === 'clay') return this.asks(e.n ?? 0);
    if (e.act === 'kept') return;
    if (e.part === 'over') return this.finish();
    const part = e.part && !['road', 'dusk', 'chair', 'linen'].includes(e.part) ? e.part : null;
    const heroes = world.heroes.length;
    this.turn(() => this.into(onward(this.so, heroes, part)), 0.5, 1.1);
  }

  /** She has rung it. There is only one thing left to look at, and nobody is to make a sound. */
  private finish(): void {
    this.input.live = false;
    this.input.release();
    if (this.night) this.night.hands = false;
    this.words.hush();
    this.closed = 0;
    this.to('closing');
  }

  /** The wheel on the hill, and whose hands are on it, while somebody's are. */
  private asking: { room: ClayRoom; who: number } | null = null;

  /** All forty of them, out where it was. She is on her own with it. */
  private asks(who: number): void {
    const room = this.show?.white?.clay;
    if (!this.night) return;
    // They will just have to look at each other until it has been made.
    if (!room) return void this.furthest().then(() => this.show?.white && this.asks(who));
    room.resize(page.w / page.h);
    room.ask();
    this.asking = { room, who };
    this.night.hands = false;
    // Whoever has got the mouse wants it on the page.
    this.input.free = true;
    this.input.release();
  }
  /** What she is doing about it. Whoever is over the other side of the wheel hasn't got a word to say. */
  private presses(dt: number): void {
    const { asking, night, input } = this;
    if (!asking || !night) return;
    if (this.stage !== 'play' || night.paused || this.turning) return this.tie(null);
    const { room, who } = asking;
    const their = who > 0 ? night.friend?.intent(0) : null;
    const touch = room.touch(input);
    if (their) Object.assign(touch, { up: their.my, across: their.mx, hold: touch.hold || their.ring || their.strike || their.jump });
    room.update(dt, touch);
    for (const e of room.clay.events.splice(0)) {
      if (e.type === 'say' || e.type === 'hum' || e.type === 'stage') continue;
      this.sound.clay(e.type);
      const by = who > 0 ? (night.friend ?? input) : input;
      if (e.type === 'lean') by.thump(0.25, 0.15, 500);
      if (e.type === 'pressed') by.thump(0.7, 0.5, 220);
    }
    this.tie(room);
    // Long enough to have a look at it.
    if (!(room.clay.stage === 'done' && room.clay.t > 3.4) && room.clay.stage !== 'over') return;
    this.asking = null;
    this.tie(null);
    night.hands = true;
    input.free = false;
    pressed(night.world, homeIndex(room.clay));
    // And up it goes: over the gate, and round the bell that hangs there. If there were two of them asked, both.
    const said = night.world.cost?.hands?.names.filter(Boolean) ?? [];
    if (said.length) this.show?.home?.name(said);
    if (!this.asking) this.hold();
  }

  /** Something has just come true, and the picture of it has yet to be taken. */
  private pose: { world: World; cry: CryId; who: number; of: number; deed: Deed | undefined; t: number } | null = null;

  /** Nobody wants to be remembered head over heels. If somebody else did the shouting, it waits until she is on her feet. */
  private keepsake(dt: number): void {
    const p = this.pose;
    if (!p) return;
    p.t -= dt;
    const h = p.world.heroes[p.of];
    if (h && p.t > 0 && ['dodge', 'down', 'rise', 'stagger', 'air'].includes(h.state) && h.cry?.id === p.cry) return;
    this.pose = null;
    if (this.show && this.night?.world === p.world) this.album.add(this.show, p.world, p.cry, p.who, p.of, p.deed);
  }

  /** Which half of the picture each of them was last seen talking in. */
  private readonly half = new Map<number, number>();
  /** Who is talking to the one in the other half, and until when. */
  private readonly toward = new Map<number, number>();

  private after(dt: number): void {
    const { show, night, words } = this;
    if (!show || !night) return;
    const { world, cut } = night;
    const n = show.views.length;
    this.keepsake(dt);
    words.only(cut?.on ? cut.take.witness : night.last.alone);
    const seen = night.last.take ?? night.arrival.key ?? night.evening.key ?? night.pass.key ?? night.market.key ?? night.city.key ?? night.visits.key ?? night.room.key ?? night.hill.key ?? night.company.key ?? null;
    if (seen !== this.scene || words.split !== n > 1) words.cut();
    this.scene = seen;
    words.calm = seen !== null;
    words.split = n > 1;
    // Each half of the page, and whatever is in it; and none of it is in the way of anything in the other one.
    const { h: H } = page;
    const W = page.w / n;
    const boxes = (i: number, all: Box[]): Box[] =>
      n === 1
        ? all
        : all.flatMap((b) => {
            const [l, r] = [Math.max(b.x - b.w / 2, 0), Math.min(b.x + b.w / 2, W)];
            return r > l ? [{ ...b, x: (l + r) / 2 + i * W, w: r - l }] : [];
          });
    const halves = show.each((i) => ({
      hoop: show.hoopOn(),
      her: boxes(i, show.herOn(world).map((b) => ({ x: b.x * W, y: b.y * H, w: b.w * H, h: b.h * H }))),
      poles: boxes(i, show.polesOn(world).map(([x, y]) => ({ x: x * W, y: y * H + 15, w: 30, h: 30 }))),
      tags: boxes(i, show.tagsOn().map((b) => ({ x: b.x * H, y: (b.y + b.h / 2) * H, w: b.w * H, h: b.h * H }))),
      faces: boxes(i, show.faces().map((f) => ({ x: f.x * W, y: (f.y + f.r) * H, w: f.r * 2.2 * H, h: f.r * 2.6 * H }))),
    }));
    const [{ hoop }] = halves as [(typeof halves)[number]];
    const hung = show.hungOn();
    words.update(
      dt,
      (id) => this.found(show, id, W),
      n === 1 && hoop ? { x: hoop.x * H, y: hoop.y * H, r: hoop.r * H, low: hoop.low * H } : null,
      halves.flatMap((p) => p.her),
      halves.flatMap((p) => p.poles),
      [
        ...this.patches.boxes(),
        ...this.leans.boxes(),
        // Whatever is sewn over the top of everything is there to be read.
        ...(this.crown > 0 && this.crown < CROWN.off + 0.6 ? [{ x: page.w * 0.5, y: page.h * 0.3, w: page.w * 0.68, h: page.h * 0.3 }] : []),
        ...(hung ? [{ x: hung.x * page.w, y: (hung.y + hung.r * 1.05) * H, w: hung.r * 2.1 * H, h: hung.r * 2.1 * H, round: true }] : []),
        ...(n > 1 ? halves.flatMap((p, i) => (p.hoop ? [{ x: p.hoop.x * H + i * W, y: (p.hoop.y + p.hoop.low) * H, w: p.hoop.r * 2 * H, h: (p.hoop.r + p.hoop.low) * H }] : [])) : []),
      ],
      halves.flatMap((p) => p.faces),
      halves.flatMap((p) => p.tags),
    );
  }

  /** Where on the page somebody is talking; and if they are in both halves of it, in whichever has the better view of them. */
  private found(show: Show, id: number, W: number): Spot | null {
    const { h: H } = page;
    const { half } = this;
    let best: { at: number; n: number; spot: Spot } | null = null;
    const across = (this.toward.get(id) ?? 0) > this.t;
    show.each((i, of) => {
      const p = show.headOf(id);
      // What she shouts is said by whoever is holding her, and what she calls out is for whoever has to do it.
      if (!p || (of > 1 && id < 0 && (i === -1 - id) === across)) return;
      const behind = p.behind || this.hid(show, id, i);
      // Nobody's words jump from one side of the page to the other because they have taken a step.
      const n = p.far + (behind ? 100 : 0) - (half.get(id) === i ? 3 : 0);
      if (best && n >= best.n) return;
      const x = of > 1 ? clamp(p.x, 0.02, 0.98) : p.x;
      best = { at: i, n, spot: { x: (x + i) * W, y: p.y * H, r: p.r * H, mouth: p.mouth && { x: (p.mouth.x + i) * W, y: p.mouth.y * H }, far: p.far, behind } };
    });
    const it = best as { at: number; spot: Spot } | null;
    if (it) half.set(id, it.at);
    return it?.spot ?? null;
  }

  /** Who was behind something the last time anybody looked, and when that was: people go by. */
  private readonly behind = new Map<number, { at: number; hid: boolean; scene: Take | string | null }>();

  private hid(show: Show, id: number, i: number): boolean {
    if (!this.night) return false;
    if (this.night.staged?.aside && id >= 0) return true;
    const key = id * 2 + i;
    let was = this.behind.get(key);
    if (!was || was.scene !== this.scene || Math.abs(this.t - was.at) > 0.4) this.behind.set(key, (was = { at: this.t, hid: show.hid(this.night.world, id), scene: this.scene }));
    return was.hid;
  }

  // ------------------------------------------------------------------ every picture

  frame(real: number, draw = true): void {
    const dt = Math.min(0.1, real);
    this.t += dt;
    this.opened += dt;
    this.input.poll(dt);
    if (this.waits.length > 0) {
      for (const w of this.waits) w.t -= real;
      const over = this.waits.filter((w) => w.t <= 0);
      this.waits = this.waits.filter((w) => w.t > 0);
      for (const w of over) w.go();
    }
    if (this.later.length > 0) this.nudge();
    if (this.stage === 'dark' || this.room) return this.bench(real, draw);
    const { night, show, print, title, album, stage } = this;
    const u = print.uniforms;
    if (show) {
      if (this.drew) show.pictureTime += (Math.min(1.5, real) - show.pictureTime) * 0.12;
      show.rush = this.hurries > 0 || this.waited;
    }
    // Whoever has been waiting for somewhere to sit has got it.
    if (this.guest && show?.able && night && stage === 'play') {
      if (joins(night.world)) this.sit(this.guest);
      this.guest = null;
    }
    if (show && night) show.room = this.guest === null && !fingers() && roomForOne(night.world);
    if (this.input.unheld !== this.free) {
      this.free = this.input.unheld;
      this.tag();
    }

    if (stage === 'sewing') {
      // It is only as finished as they are, but it never stands quite still.
      title.done += clamp(this.made * 0.97 + 0.03 - title.done, 0, dt * 0.85);
    }
    const bare = stage === 'sewing' || (stage === 'title' && title.done < 0.999);
    if (bare) this.fade = 1;
    else this.fade = Math.max(0, this.fade - dt / (stage === 'title' ? 2.6 : 0.9));
    // It gets dark, for that. But not when there is a sun coming up that everybody has been waiting for.
    if (stage === 'closing' || stage === 'album') this.dim = Math.min(night?.world.cost ? 0.42 : 1, this.dim + dt / 1.6);
    if (stage === 'closing' && (this.closed += dt) > 0.7 && night) {
      this.words.clear();
      // Everything on it is small, and nothing is in a hurry any more.
      this.sharp = this.scale;
      this.scale = Math.min(this.scale, 1);
      this.resize();
      if (show && night.world.cost) album.whole(show, night.world);
      else if (show) album.open(show, night.world, this.last);
      this.to('album');
    }
    if (stage === 'play' && night?.world.first?.part === 'away' && !night.world.cost) this.turn(() => this.dusk(), 2.2, 2.6);
    if (this.turning) {
      this.shut = Math.min(1, this.shut + dt / this.lids[0]);
      if (this.shut >= 1) {
        const then = this.turning;
        this.turning = null;
        then();
      }
    } else if (this.early || this.asleep) {
      this.shut = Math.min(1, this.shut + dt / 0.34);
      if (this.shut >= 1 && night) night.paused = true;
    } else {
      // Nobody will know how nearly it wasn't there.
      if (this.waited && night && stage === 'play') night.paused = false;
      this.shut = Math.max(0, this.shut - dt / this.lids[1]);
    }
    this.waited = this.early || this.asleep;
    // If it is going to be a while, there had better be something in the dark to look at.
    this.dark = this.waited && this.shut >= 1 ? this.dark + dt : 0;
    if (this.dark > 1.1) this.hearth.light(1.4);
    else if (this.dark === 0) this.hearth.out(0.5);
    if (stage === 'album' && album.finished && !this.menu.isOpen && !this.turning && !this.asleep)
      this.menu.open({
        name: 'What they said',
        at: 'low',
        across: true,
        items: [
          night?.world.cost
            ? { kind: 'go', label: 'The next life', act: () => this.turn(() => void this.fresh(lived(this.so))) }
            : { kind: 'go', label: NEXT[whereNext(this.so)] ?? 'Another night', act: () => this.turn(() => this.anew()) },
          // The hill will still be there.
          ...(!night?.world.cost && whereNext(this.so) === 'hills' ? [{ kind: 'go' as const, label: 'One more night', act: () => this.turn(() => this.anew(true)) }] : []),
          { kind: 'go', label: 'Quit', act: () => this.turn(() => this.toTitleAgain()) },
        ],
      });
    if (stage === 'title') {
      // What it says there is either what it is about, or what has just been asked.
      const words = this.fade < 0.6 && (this.menu.name === 'Mothtongue' || this.menu.name === this.line) ? '1' : '0';
      if (this.motto.style.opacity !== words) this.motto.style.opacity = words;
    }

    this.presses(dt);
    const whole = this.fade >= 1;
    this.linen += ((stage === 'stopped' ? 1 : 0) - this.linen) * (1 - Math.exp(-dt * 9));
    this.words.hidden = stage === 'stopped' || (this.film?.running ?? false);
    // It moves over to make room for the menu, so that there is still something to look at while you think.
    show?.slide(page.w / page.h > 1.25 ? 0.15 * smooth(this.linen) : 0);
    if (night && show && !whole) night.frame(real, false);
    else if (night && show && stage === 'title') night.frame(real, false);

    const cam = night && show && !whole ? show.cam : this.over;
    // It hangs in front of whatever camera is looking, but not in front of the first thing that anybody shouts.
    if (this.crown >= 0 && stage === 'play' && !night?.paused) this.crown = this.crown + dt > CROWN.gone ? -1 : this.crown + dt;
    const named = this.crown >= 0;
    const hung = stage === 'sewing' || stage === 'title' || (this.opened < 4 && !night?.cut?.on) || named;
    title.group.visible = hung;
    if (hung) {
      const home = cam === this.over ? this.cloth : (show as Show).scene;
      if (title.group.parent !== home) home.add(title.group);
      // On something small there isn't room for that and a page of anything else.
      const up = stage === 'title' && this.menu.isOpen && this.menu.name !== 'Mothtongue' && page.h < 560 ? 1.15 : 0;
      title.lift += (up - title.lift) * (1 - Math.exp(-dt * 10));
      if (named) title.done = clamp((this.crown - CROWN.from) / CROWN.sewn, 0, 1);
      title.update(dt, cam, named ? this.crown > CROWN.off : stage === 'play');
    }
    if (this.stage === 'album' && show) album.update(dt, show.cam);
    const { film } = this;
    if (film && show && night && !night.paused) {
      // Whichever of them has hold of the thread, it is their picture that both of them look at.
      const who = night.world.heroes.findIndex((h) => h.pull);
      film.update(dt, show.cam, stage === 'play' ? (night.world.heroes[who]?.pull ?? null) : null, draw, (who < 0 ? null : show.likenessOf(who)) ?? undefined);
    }
    const reel = film?.running ?? false;
    if (night) night.together = reel || hung || stage === 'closing' || stage === 'album';
    this.seam.update(dt, !!show && show.views.length > 1 && !whole && (stage === 'play' || stage === 'stopped'));
    if (show) show.still = (film?.dark ?? 0) > 0.98;
    // It hangs very close, and nothing out there had better be any closer.
    if (show) show.front = reel || this.stage === 'album' ? album.cloth.near : 0;

    u.uFade.value = this.fade;
    u.uKeep.value = this.stage === 'album' || reel ? album.cloth.near : hung ? title.keep : 0;
    u.uDim.value = Math.max(smooth(this.dim), 0.93 * (film?.dark ?? 0));
    u.uShut.value = smooth(this.shut);
    u.uLinen.value = 0.8 * this.linen * (1 - smooth(this.dim));
    if (show) [show.stopped.linen, show.stopped.lit] = [0.8 * this.linen, 1 - smooth(this.dim)];
    u.uDrain.value = 0.7 * this.linen;
    const h = night?.hero;
    this.patches.update(dt, {
      on: stage === 'play' && this.input.device === 'touch' && (this.opened > 1.5 || this.input.glass.stick.on),
      away: !night?.hands || reel || night.staged !== null || night.world.phase === 'after' || night.world.phase === 'over',
      faint: !!night?.ear.shot,
      ready: !!show && show.hoop.shown && show.hoop.cry !== null,
      iron: !h?.tongue,
      hanging: show?.thread.asking ?? false,
      wanted: WITH.get(show?.tags.says ?? '') ?? null,
    });
    this.leaning(dt);
    this.listen(dt);
    this.drew = draw && !this.unseen();
    if (!this.drew) return;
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

  /** Whether the last picture was one. */
  private drew = true;
  /** How many there would have been since there stopped being any point. */
  private blind = 0;

  /**
   * There is nothing to be seen through a shut eye. And a title that nobody can get past until something has been made
   * needn't be painted any oftener than it takes to see that it is still there, on anything that finds painting hard:
   * whatever they are waiting for will come the sooner.
   */
  private unseen(): boolean {
    const dark = this.waited && this.shut >= 1;
    const slow = this.hurries > 0 && this.stage === 'title' && (this.show?.pictureTime ?? 0) > 0.08;
    this.blind = dark || slow ? this.blind + 1 : 0;
    return this.blind > 3 && this.blind % 40 !== 0;
  }

  /** Somebody has got to the good bit, and is looking at her. */
  private leaning(dt: number): void {
    const { night, show, leans, input } = this;
    const c = (this.stage === 'play' && night?.world.country?.camp) || null;
    const f = c?.part === 'fire' ? c.fire : null;
    // Or somebody has stopped talking, and is looking at her, and it isn't about her at all.
    const m = (this.stage === 'play' && night?.world.cost?.company) || null;
    const asks = m ? m.asking : f ? f.stage === 'wait' : c?.part === 'field' && c.asking;
    const who = f ? whoLeans(f) : 0;
    // Whoever does the telling, only the one it is about can take any of it back.
    if (c || m) leans.sew(page.w, page.h, { ...this.signs(who), moth: this.signs(f ? f.about : who).moth });
    const at = asks && !(m && night?.room.key !== 'by the fire') ? show?.middleOf(who) : null;
    leans.update(dt, {
      // Over her head and at her feet, and no further out to the side than there is room for before it is somebody else's.
      round: at ? { x: at.x * page.w, y: at.y * page.h, out: clamp(at.m * 0.6, 0.155, 0.24) * page.h, up: clamp(at.m * 0.94, 0.17, 0.31) * page.h } : null,
      lean: (asks && (m ?? f ?? c)?.lean) || null,
      give: f !== null && who !== f.about,
      send: f !== null && who === f.about && f.hill && f.sent.length === 0,
      swear: f !== null && maySwear(f, f.about) && f.stage !== 'answer',
    });
    input.glass.badges = input.device === 'touch' ? leans.badges() : [];
    input.glass.bare = (c !== null || (m !== null && m.asking)) && night?.staged != null;
  }

  /** What is written on each thing there is to do, if there is anything to write it on. */
  private signs(who = 0): Keys {
    const { other, device } = this.input;
    const by = who > 0 ? other : this.input;
    if (!by || (who === 0 && device === 'touch')) return {};
    const [give, moth] = [by.keyFor('ring') ?? '', by.keyFor('glimpse') ?? ''];
    // A stick has nothing written on it.
    const on: Board | null = who > 0 ? (other?.kind === 'pad' ? null : (other?.kind ?? null)) : device === 'keys' ? 'keys' : null;
    if (!on) return { give, send: give, moth };
    const { up, down, left, right } = waysOf(on);
    return { laugh: up, wince: left, pour: right, boots: down, give, send: give, moth };
  }

  private readonly way = new THREE.Vector3();
  /** Whether there was a gamepad that nobody had hold of, when anybody last looked. */
  private free = false;
  private listen(dt: number): void {
    const { night, show } = this;
    if (!night || !show) return;
    const [view, other] = show.each((i, of) => {
      const { cam } = show;
      cam.getWorldDirection(this.way);
      const { pos } = night.world.heroes[of > 1 ? i : (night.staged?.hero ?? 0)] ?? night.hero;
      return { x: cam.position.x, z: cam.position.z, yaw: Math.atan2(this.way.x, this.way.z), hx: pos.x, hz: pos.z };
    });
    if (view) this.sound.frame(night.world, other ? { ...view, other } : view, dt);
  }

  /** Draws fewer pixels if this machine is struggling, and more again if it was only a hiccup. */
  private pace(real: number): void {
    if (this.stage !== 'play' || this.opened < 3 || real > 0.25) return;
    this.slow = clamp(this.slow + (real > 1 / 47 ? real : -real * 0.7), 0, 3);
    this.quick = real < 1 / 57 ? this.quick + real : 0;
    this.usual += (real - this.usual) * (1 - Math.exp(-real * 2));
    this.trial = Math.max(0, this.trial - real);
    if (this.slow > 1.6 && this.trial === 0 && this.scale < this.sharps.length - 1) {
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

  /** How sharp the picture is, and how many steps down from the best that is. */
  get sharpness(): { w: number; h: number; step: number; of: number } {
    return { w: this.print.target.width, h: this.print.target.height, step: this.scale, of: this.sharps.length };
  }

  /** What was in the last picture. */
  get stats(): { calls: number; triangles: number } {
    return this.show?.stats ?? { calls: 0, triangles: 0 };
  }

  get where(): HTMLElement {
    return this.root;
  }
}
