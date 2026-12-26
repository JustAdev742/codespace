// Whoever told it, where they were sitting when they did, by whatever light they had: cut out in flat colours,
// ready to be sewn. They are the real ones, made from the same clay, with the same stool under them.

import * as THREE from 'three';
import { JARS } from '../sculpt/clutter.ts';
import { BONE } from '../sculpt/rig.ts';
import type { ThingName } from '../sculpt/things.ts';
import { geometryOf } from './freight.ts';
import type { Made } from '../sculpt/jobs.ts';
import { lampAt } from '../sim/country.ts';
import { DROVERS } from '../sim/drove.ts';
import { hearthOf, LOG, RING } from '../sim/fire.ts';
import { SAYINGS } from '../sim/sayings.ts';
import { NIGHT_POST, STOPS, makeSoul, type AnyKey, type Post, type Soul, type SoulKey } from '../sim/souls.ts';
import { HABITS, type Doing, type Size, type Telling, type ThingId } from '../sim/tale.ts';
import type { World } from '../sim/types.ts';
import { uplandY } from '../sim/upland.ts';
import { ARCH, GATE, OUT, SQUARE, beside, inTown, townYaw, treadY } from '../sim/valley.ts';
import { HEADS, Press, SILK, blaze, flat, plain, putFace, silk, under, type Sheet } from './draft.ts';
import { GROUND } from './likeness.ts';
import type { Locals } from './locals.ts';
import { Rig } from './rig.ts';
import { GOLD_LAYER } from './set.ts';
import { habitMark } from './signs.ts';
import type { SoulActor } from './souls.ts';
import { Embroidery } from './stitch.ts';

const V = THREE.Vector3;

/** How each of them is best seen: how far round to one side from straight in front of them, how much there is to get in, and how far to one side of the middle they are. */
interface View {
  turn: number;
  tall: number;
  at: number;
  /** Where what they do to a story hangs: so many metres out in front of their mouth, on the way to whoever it is about. */
  mark: number;
}
const VIEW: Partial<Record<SoulKey, View>> = {
  mump: { turn: 0.2, tall: 2.6, at: -0.1, mark: 0.66 },
  comfit: { turn: 0.2, tall: 2.6, at: 0.3, mark: 0.66 },
  tib: { turn: 0.6, tall: 2.6, at: -0.05, mark: 0.66 },
  marrow: { turn: 0.75, tall: 2.6, at: -0.05, mark: 0.66 },
  crake: { turn: 0.4, tall: 3.25, at: 0.36, mark: 0.66 },
  tunnock: { turn: 0.4, tall: 2.6, at: -0.1, mark: 0.66 },
};
const CROWD_VIEW: View = { turn: 0.6, tall: 2.6, at: 0, mark: 0 };
/** Anybody at all, with their feet to a fire. */
const FIRE_VIEW: View = { turn: 0.75, tall: 2.6, at: -0.05, mark: 0.66 };
/** Somebody who isn't from here: the child, and whichever of the two of them it isn't about. */
export type Guest = 'friend' | 'hood';
/** Whoever that was, and whether they were sitting at a fire. */
export type Teller = Pick<Telling, 'teller' | 'habit' | 'fire'>;
type Anybody = AnyKey | Guest;
/** How far off anybody stands to draw them, and how high up their own eyes are: low, so that whatever stands on the ground stands on a line. */
const FAR = 12;
const EYE = 0.42;
/** How many times as wide as it is high one of these is. */
export const TELLER_WIDE = 1.3;

/** Light, as anybody would draw it: so many strokes of gold going out from a middle. */
function rays(from: number, to: number, n: number): THREE.BufferGeometry {
  const p: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + 0.2;
    const far = i % 2 ? to : from + (to - from) * 0.66;
    const [x, y] = [Math.cos(a), Math.sin(a)];
    const w = 0.03 + 0.04 * to;
    p.push(x * from - y * w, y * from + x * w, 0, x * from + y * w, y * from - x * w, 0, x * far, y * far, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  return g;
}

/** Water, as anybody would draw it: a long strip of it that goes up and down. */
function ripple(wide: number, high: number): THREE.BufferGeometry {
  const n = 60;
  const p: number[] = [];
  const at: number[] = [];
  for (let i = 0; i <= n; i++) {
    const x = (i / n - 0.5) * wide;
    const y = 0.035 * Math.sin((i / n) * 6.2832 * 6);
    const h = high * Math.min(1, 8 * Math.min(i / n, 1 - i / n)) * 0.5;
    p.push(x, y - h, 0, x, y + h, 0);
    if (i < n) at.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
  g.setIndex(at);
  return g;
}

/** Somebody in it, and whatever they have in their hand. */
interface Sitter {
  actor: SoulActor;
  soul: Soul;
  thing: THREE.Mesh;
}
interface Stand {
  view: View;
  scene: THREE.Scene;
  /** Whoever is telling it first; or if nobody is, everybody who believes it. */
  people: Sitter[];
  mark: Embroidery | null;
  rig: Rig;
  /** Whatever always has its face to whoever is drawing. */
  faces: THREE.Object3D[];
  /** And whatever is never the same twice. */
  flicker: THREE.Object3D[];
  /** The mark, as it lies in the picture, if it isn't always the same one. */
  lies?: THREE.Object3D;
  /** What they are all standing on. */
  ground: (x: number, z: number) => number;
}

/** Whoever happened to be in the square: how far along, how far back, and who. */
const CROWD: readonly (readonly [AnyKey, number, number])[] = [
  ['bannock', 0.02, 0],
  ['reeve', -0.98, -0.3],
  ['wick', 0.72, 0.3],
];
/** And in the other one. */
const OTHERS: readonly (readonly [AnyKey, number, number])[] = [
  ['mab', 0.02, 0],
  ['fell', -1.06, -0.3],
  ['nettle', 0.74, 0.3],
];

/** Everything that somebody may turn out to have to draw, some night or other, long after it was all put up. */
export const DRAWN: ReadonlySet<ThingName> = new Set<ThingName>([
  'lamplow', 'lamphigh', 'lampcart', 'stump', 'pedlar', 'keg', 'jars', 'keelup', 'hearthring', 'tollhut', 'log', 'hurdle', 'sheep',
  'goatslung', 'logs', 'brazier', 'thorn', 'lantern', 'scythes', 'scarecrow', 'leftboot', 'piedish', 'lamb', 'stagehorns', 'oldgate',
  'townwall', 'inn', 'cottage', 'leafL', 'leafR', 'countwall', 'lowhouse', 'lowinn', 'countstool',
]);

export class Tellers {
  readonly views = VIEW;
  readonly cam = new THREE.PerspectiveCamera(20, TELLER_WIDE, 0.4, 260);
  private made: Record<ThingName, Made>;
  private readonly pieces: ReadonlyMap<ThingName, THREE.BufferGeometry>;
  private readonly locals: Locals;
  private readonly marks: readonly Embroidery[];
  private readonly stands = new Map<string, Stand>();
  /** Whoever has got the Tongue on their back when they tell it. */
  private readonly guests = new Map<Guest, SoulActor>();
  private readonly habits = new Map<Doing, Embroidery>();
  private readonly pixel = { value: 0.002 };
  private readonly world: World;
  private readonly wind = new V(0.2, 0, 0.1);
  private readonly speech = { changed: false };
  private now: Stand | null = null;
  private fresh = true;
  private turn = 0;

  constructor(made: Record<ThingName, Made>, pieces: ReadonlyMap<ThingName, THREE.BufferGeometry>, locals: Locals, marks: readonly Embroidery[]) {
    this.made = made;
    this.pieces = pieces;
    this.locals = locals;
    this.marks = marks;
    // As much of a world as anybody needs to tell a story in.
    this.world = { t: 0, ground: treadY, country: { speech: this.speech } } as unknown as World;
  }

  /** There is another side to the hill. */
  uphill(made: Record<ThingName, Made>): void {
    this.made = { ...made, ...Object.fromEntries([...DRAWN].filter((n) => this.made[n]).map((n) => [n, this.made[n]])) };
  }

  private set(key: SoulKey): Stand {
    const had = this.stands.get(key);
    if (had) return had;
    const { made } = this;
    const scene = new THREE.Scene();
    const stop = STOPS.findIndex((s) => s.key === key);
    const post = NIGHT_POST[key] as Post;
    const lamp = lampAt(stop);
    const faces: THREE.Object3D[] = [];
    const flicker: THREE.Object3D[] = [];
    const put = (name: ThingName, p: { x: number; z: number }, id: number, yaw = 0, size = 1): THREE.Mesh => {
      const m = new THREE.Mesh(geometryOf(made[name].skin), flat(id, -1, { color: true, stuff: true }));
      m.position.set(p.x, treadY(p.x, p.z), p.z);
      m.rotation.y = yaw;
      m.scale.setScalar(size);
      scene.add(m);
      return m;
    };
    const shine = (x: number, y: number, z: number, r: number): void => {
      const g = new THREE.Group();
      const ball = new THREE.Mesh(new THREE.CircleGeometry(r, 18), flat(12, SILK.cream));
      const beams = new THREE.Mesh(rays(r * 2.1, r * 4.2, 10), flat(13, SILK.gold));
      // In front of whatever it is in: nobody draws the glass.
      ball.position.z = beams.position.z = 0.24;
      g.add(ball, beams);
      g.position.set(x, y, z);
      faces.push(g);
      scene.add(g);
    };
    if (key === 'mump') {
      put('lamplow', lamp, 4);
      put('stump', post, 3, post.x);
      shine(lamp.x, lamp.y, lamp.z, 0.075);
    } else if (key === 'comfit') {
      const cart = beside(18.7, 4.3);
      put('pedlar', cart, 5, cart.yaw + Math.PI + 0.25);
      put('lampcart', lamp, 4, cart.yaw + 0.6);
      put('keg', post, 3, post.x, 1.04);
      shine(lamp.x, lamp.y, lamp.z, 0.075);
    } else if (key === 'tib') {
      put('jars', lamp, 4, 0.8);
      const [c, s] = [Math.cos(0.8), Math.sin(0.8)];
      for (const [x, z, k] of JARS) shine(lamp.x + c * x + s * z, lamp.y - 0.08, lamp.z - s * x + c * z, 0.045 * k);
    } else if (key === 'marrow') {
      const boat = beside(35.7, -5.6);
      put('keelup', boat, 6, boat.yaw);
      put('hearthring', lamp, 4);
      put('keg', post, 3, post.x);
      const fire = new THREE.Group();
      for (const seed of [3, 4]) {
        const m = new THREE.Mesh(blaze(0.27, 0.78, seed), flat(7, -1, { color: true }));
        flicker.push(m);
        fire.add(m);
      }
      fire.position.set(lamp.x, treadY(lamp.x, lamp.z) + 0.05, lamp.z);
      faces.push(fire);
      scene.add(fire);
    } else if (key === 'crake') {
      const hut = beside(42.4, -4.15);
      const f = hut.yaw - Math.PI / 2;
      put('tollhut', hut, 5, f);
      const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.46), flat(6, SILK.gold));
      pane.position.set(hut.x + Math.sin(f) * 0.89, treadY(hut.x, hut.z) + 1.72, hut.z + Math.cos(f) * 0.89);
      pane.rotation.y = f;
      scene.add(pane);
    } else if (key === 'tunnock') {
      put('lamphigh', lamp, 4, 2.2);
      put('stump', post, 3, post.x, 1.08);
      shine(lamp.x, lamp.y, lamp.z, 0.075);
    }
    const rig = new Rig([[0, 0, 0]]);
    const mark = new Embroidery(this.marks[stop] as Embroidery, rig.skeleton, GOLD_LAYER, { shadow: false });
    scene.add(silk(mark, 9, this.pixel), under(GROUND));
    const st: Stand = { view: VIEW[key] as View, scene, people: [this.sitter(scene, key, makeSoul(key, post, 'tell'), 1)], mark, rig, faces, flicker, ground: treadY };
    this.stands.set(key, st);
    return st;
  }

  /** `id` keeps the line round one of them from getting lost in the next. */
  private sitter(scene: THREE.Scene, key: Anybody, soul: Soul, id: number, ground: Stand['ground'] = treadY): Sitter {
    const actor = this.guests.get(key as Guest) ?? this.locals.double(key as SoulKey);
    const thing = new THREE.Mesh(undefined, flat(id + 1, -1, { color: true }));
    thing.matrixAutoUpdate = false;
    scene.add(plain(actor.body, id), thing);
    soul.pos.y = ground(soul.pos.x, soul.pos.z);
    return { actor, soul, thing };
  }

  /** There is another of them who could be telling it. */
  guest(name: Guest, actor: SoulActor): void {
    this.guests.set(name, actor);
    this.stands.delete(`fire/${name}`);
    this.stands.delete(`drove/${name}`);
  }

  /** The same fire, whoever is sitting at it. */
  private byTheFire(key: Anybody, habit: Doing, over: boolean): Stand | null {
    const name = `${over ? 'drove' : 'fire'}/${key}`;
    let st = this.stands.get(name);
    if (!st) {
      if (!this.guests.has(key as Guest) && !this.locals.knows(key as SoulKey)) return null;
      const { made } = this;
      const scene = new THREE.Scene();
      const ground = over ? uplandY : treadY;
      const f = hearthOf(over ? DROVERS : STOPS);
      f.y = ground(f.x, f.z);
      const faces: THREE.Object3D[] = [];
      const flicker: THREE.Object3D[] = [];
      const put = (what: ThingName, p: { x: number; z: number }, id: number, yaw = 0, size = 1): void => {
        const m = new THREE.Mesh(geometryOf(made[what].skin), flat(id, -1, { color: true, stuff: true }));
        m.position.set(p.x, ground(p.x, p.z), p.z);
        m.rotation.y = yaw;
        m.scale.setScalar(size);
        scene.add(m);
      };
      if (over) {
        // Something to keep the sheep off, and a sheep.
        put('hurdle', f.at(-3.1, 1.5), 6, f.yaw + 1.1);
        put('sheep', f.at(-3.4, 0.1), 8, f.yaw + 0.9, 0.95);
      } else {
        const boat = beside(35.7, -5.6);
        put('keelup', boat, 6, boat.yaw);
      }
      put('hearthring', f, 4);
      const [a, r] = RING.first;
      const seat = f.at(a, r);
      const yaw = Math.atan2(f.x - seat.x, f.z - seat.z);
      put('log', seat, 3, yaw + Math.PI / 2);
      const fire = new THREE.Group();
      for (const seed of [3, 4]) {
        const m = new THREE.Mesh(blaze(0.27, 0.78, seed), flat(7, -1, { color: true }));
        flicker.push(m);
        fire.add(m);
      }
      fire.position.set(f.x, f.y + 0.05, f.z);
      faces.push(fire);
      scene.add(fire, under(GROUND));
      const soul = makeSoul((this.guests.has(key as Guest) ? 'pell' : key) as SoulKey, { ...seat, yaw, seat: LOG }, 'tell');
      st = { view: FIRE_VIEW, scene, people: [this.sitter(scene, key, soul, 1, ground)], mark: null, rig: new Rig([[0, 0, 0]]), faces, flicker, ground };
      this.stands.set(name, st);
    }
    // One of them may do one thing to it on one night, and something else on the next.
    const mark = this.sewnMark(habit);
    if (st.mark !== mark.e) {
      if (st.lies) st.scene.remove(st.lies);
      st.mark = mark.e;
      st.rig = mark.rig;
      st.lies = mark.flat;
      st.scene.add(mark.flat);
    }
    return st;
  }

  private readonly rigs = new Map<Doing, { rig: Rig; flat: THREE.Object3D }>();
  private sewnMark(habit: Doing): { e: Embroidery; rig: Rig; flat: THREE.Object3D } {
    let e = this.habits.get(habit);
    let at = this.rigs.get(habit);
    if (!e || !at) {
      const rig = new Rig([[0, 0, 0]]);
      e = new Embroidery(habitMark(habit), rig.skeleton, GOLD_LAYER, { shadow: false });
      at = { rig, flat: silk(e, 9, this.pixel) };
      this.habits.set(habit, e);
      this.rigs.set(habit, at);
    }
    return { e, ...at };
  }

  /** Nobody is telling it. This is who believes it; and they are doing whatever anybody does who believes that. */
  crowd(said: readonly { thing: ThingId; size: Size }[], over = false): void {
    const all = over && this.locals.knows('mab') ? OTHERS : CROWD;
    const name = all === OTHERS ? 'others' : 'crowd';
    let st = this.stands.get(name);
    if (!st) {
      const scene = new THREE.Scene();
      scene.add(under(GROUND));
      const people = all.map(([key, along, back], i) => {
        const p = inTown(along, back);
        return this.sitter(scene, key, makeSoul(key, { x: p.x, z: p.z, yaw: townYaw(0), seat: 0 }), 1 + i * 2);
      });
      st = { view: CROWD_VIEW, scene, people, mark: null, rig: new Rig([[0, 0, 0]]), faces: [], flicker: [], ground: treadY };
      this.stands.set(name, st);
    }
    const most = [...said].sort((a, b) => b.size - a.size)[0];
    const rule = most ? SAYINGS[most.thing] : null;
    st.people.forEach(({ soul }, i) => {
      soul.act = rule && (i < rule.many || rule.act === 'kneel') ? rule.act : 'gape';
      soul.has = i === 0 && rule ? (rule.bring as Soul['has']) : null;
      if (most?.thing === 'unseen') soul.act = 'stand';
      soul.st = 2;
    });
    this.face(st, rule?.stare === 'feet' ? 0.2 : rule?.stare === 'up' ? 2.4 : 1.5);
  }

  /** Somebody else is going to tell it. */
  sit(by: Teller, over = false): void {
    const st = by.fire ? this.byTheFire(by.teller as Anybody, by.habit, over) : this.set(by.teller as SoulKey);
    if (st) this.face(st, 1.35);
    else this.crowd([]);
  }

  /** Everybody looks at whoever it is about, who is over there. */
  private face(st: Stand, up: number): void {
    const v = st.view;
    const { cam } = this;
    const { soul: who } = st.people[0] as Sitter;
    const at = who.pos;
    const a = who.yaw - v.turn;
    this.now = st;
    this.fresh = true;
    const eye = at.y + EYE;
    cam.position.set(at.x + Math.sin(a) * FAR, eye, at.z + Math.cos(a) * FAR);
    cam.fov = (2 * Math.atan(v.tall / 2 / FAR) * 180) / Math.PI;
    cam.aspect = TELLER_WIDE;
    cam.lookAt(at.x, eye, at.z);
    cam.updateProjectionMatrix();
    cam.projectionMatrix.elements[8] = -v.at;
    cam.projectionMatrix.elements[9] = (v.tall / 2 - GROUND * v.tall - EYE) / (v.tall / 2);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld(true);
    for (const { soul } of st.people) soul.eyes = { x: at.x + Math.cos(a) * 2.1 + Math.sin(a) * 1.9, y: at.y + up, z: at.z - Math.sin(a) * 2.1 + Math.cos(a) * 1.9 };
    for (const f of st.faces) f.rotation.y = Math.atan2(cam.position.x - f.position.x, cam.position.z - f.position.z);
  }

  /** What they say, so that their mouth goes. */
  say(text: string): void {
    this.now?.people[0]?.actor.face.say(text, 0.7);
  }

  /** `telling`: they have got to the good bit. */
  update(dt: number, telling: boolean): void {
    const st = this.now;
    if (!st) return;
    this.speech.changed = telling;
    // Anybody who has only just been drawn has been there for some time.
    const n = this.fresh ? 40 : 1;
    const step = this.fresh ? 0.05 : dt;
    if (this.fresh) for (const p of st.people) p.actor.body.reset();
    (this.world as { ground: Stand['ground'] }).ground = st.ground;
    this.fresh = false;
    for (let i = 0; i < n; i++) {
      this.world.t += step;
      for (const { actor, soul } of st.people) actor.update(this.world, soul, soul.pos, soul.yaw, step, this.wind);
    }
    for (const { actor, thing } of st.people) {
      actor.show(true, 4);
      thing.visible = actor.thing.visible;
      if (actor.thing.geometry) thing.geometry = actor.thing.geometry;
      thing.matrix.copy(actor.thing.matrix);
      thing.matrixWorldNeedsUpdate = true;
    }
    if (st.mark) {
      // Over their head it was a hat.
      const m = this.lips().addScaledVector(new V().setFromMatrixColumn(this.cam.matrixWorld, 0), st.view.mark);
      st.rig.at(0).makeRotationY(Math.atan2(this.cam.position.x - m.x, this.cam.position.z - m.z)).scale(new V(0.5, 0.5, 0.5)).setPosition(m.x, m.y + 0.2 + 0.012 * Math.sin(this.world.t * 1.6), m.z);
    }
    this.turn++;
    st.flicker.forEach((f, i) => (f.visible = (this.turn >> 1) % 2 === i));
  }

  private lips(): THREE.Vector3 {
    const { body } = ((this.now as Stand).people[0] as Sitter).actor;
    const e = body.boneMatrix(BONE.head).elements;
    return body.joint(BONE.jaw, new V()).addScaledVector(new V(e[8], e[9], e[10]).normalize(), 0.1);
  }

  /** Where their mouth is in the picture: −1 to 1 across it, and up it. */
  mouth(): THREE.Vector3 {
    return this.lips().project(this.cam);
  }

  /** Everybody's eyes, and their mouths, for whoever sews them. */
  features(m: THREE.ShaderMaterial): void {
    for (let i = 0; i < HEADS; i++) putFace(m, i, this.now?.people[i]?.actor.body ?? null, this.cam, TELLER_WIDE);
  }

  /**
   * What was really there, whatever anybody had to say about it: put beside her, or on her, as she stands in a likeness of her own.
   * Null if there was nothing there at all.
   */
  really(prop: string): { it: THREE.Object3D; tall: number } | null {
    const g = new THREE.Group();
    const put = (name: ThingName, x: number, y: number, z: number, yaw = 0, size = 1): void => {
      const m = new THREE.Mesh(geometryOf(this.made[name].skin), flat(4, -1, { color: true, stuff: true }));
      m.position.set(x, y, z);
      m.rotation.y = yaw;
      m.scale.setScalar(size);
      g.add(m);
    };
    const burn = (wide: number, high: number, x: number, y: number, z: number): void => {
      const m = new THREE.Mesh(blaze(wide, high, 1), flat(5, -1, { color: true }));
      m.position.set(x, y, z);
      g.add(m);
    };
    switch (prop) {
      case 'goat':
        put('goatslung', 0, 1.37, 0);
        return { it: g, tall: 2.5 };
      case 'river':
        for (const [y, z, silk, high] of [[0.13, -0.5, SILK.indigo, 0.09], [0.05, 0.42, SILK.indigo, 0.1], [0.13, 0.4, SILK.cream, 0.024]] as const) {
          const m = new THREE.Mesh(ripple(3.4, high), flat(6, silk));
          m.position.set(0, y, z);
          g.add(m);
        }
        return { it: g, tall: 2.5 };
      case 'bonfire':
        put('logs', 0.2, 0, -1.2);
        burn(1.1, 3.1, 0.2, 0.12, -1.2);
        return { it: g, tall: 3.9 };
      case 'brazier':
        put('brazier', 0.9, 0, -0.7);
        burn(0.36, 1.2, 0.9, 0.72, -0.7);
        return { it: g, tall: 2.9 };
      case 'thorn':
        put('thorn', 0.5, 0, -2.2, 0.4);
        return { it: g, tall: 4.6 };
      case 'lantern':
        put('lantern', 0.95, 0, 0.5);
        return { it: g, tall: 2.6 };
      case 'scythes':
        put('scythes', 0.2, 0, -0.9);
        return { it: g, tall: 2.9 };
      case 'moon': {
        const m = new THREE.Mesh(new THREE.CircleGeometry(0.5, 40), flat(5, SILK.cream));
        m.position.set(1.15, 2.75, -2.5);
        g.add(m);
        return { it: g, tall: 3.7 };
      }
      case 'crows':
        put('scarecrow', 1.25, 0, -0.9, -0.3);
        return { it: g, tall: 2.9 };
      // And up on the hill.
      case 'boot':
        put('leftboot', 0.86, 0, 0.2, 1.05);
        return { it: g, tall: 2.5 };
      case 'ounce':
        put('piedish', 0.92, 0, 0.25, 0.3);
        return { it: g, tall: 2.5 };
      case 'lamb':
        put('lamb', 0.86, 0, 0.3, -0.95, 1.12);
        return { it: g, tall: 2.5 };
      case 'antlers':
        put('stagehorns', 0.1, 0, -1.1);
        return { it: g, tall: 3.6 };
      case 'oldgate':
        put('oldgate', 0.1, 0, -1.4);
        return { it: g, tall: 3.4 };
      case 'mist':
      case 'ford':
        for (const [y, z, silk, high] of prop === 'ford' ? ([[0.09, -0.4, SILK.indigo, 0.1], [0.03, 0.4, SILK.cream, 0.022]] as const) : ([[0.5, -0.5, SILK.cream, 0.05], [0.3, 0.5, SILK.cream, 0.06], [0.1, 0.52, SILK.cream, 0.05]] as const)) {
          const m = new THREE.Mesh(ripple(prop === 'ford' ? 2.1 : 3, high), flat(6, silk));
          m.position.set(0, y, z);
          g.add(m);
        }
        return { it: g, tall: 2.5 };
      default:
        return null;
    }
  }

  /** Where their feet are, across it. */
  get middle(): number {
    return this.now?.view.at ?? 0;
  }

  draw(r: THREE.WebGLRenderer, press: Press, to: Sheet): void {
    const st = this.now;
    if (!st) return;
    st.mark?.skeleton.update();
    this.pixel.value = (2 * Math.tan((this.cam.fov * Math.PI) / 360)) / press.rough.height;
    press.pull(r, st.scene, this.cam, to);
  }

  /** The way in at the gate, from outside, with the roofs showing over it. It is drawn once: it isn't going anywhere. */
  town(r: THREE.WebGLRenderer, press: Press, to: Sheet, wide: number, tall: number, over = false): void {
    const scene = new THREE.Scene();
    const o = inTown(0, 0);
    const town = new THREE.Group();
    town.position.set(o.x, SQUARE, o.z);
    town.rotation.y = townYaw(0);
    const all: THREE.Material[] = [];
    const add = (name: ThingName, id: number, u = 0, v = 0, yaw = 0): void => {
      const mat = flat(id, -1, { color: true, stuff: true });
      all.push(mat);
      const m = new THREE.Mesh(this.pieces.get(name) ?? geometryOf(this.made[name].skin), mat);
      m.position.set(u, 0, v);
      m.rotation.y = yaw;
      town.add(m);
    };
    if (over) {
      // A wall you can see over, a gap in it, and the roofs of whoever counts.
      add('countwall', 3);
      add('lowhouse', 4, -2.7, 2.6, 0.12);
      add('lowinn', 5, 3.1, 1.6, -0.1);
      add('countstool', 6, 1.75, GATE.v + 0.9, 0.4);
    } else {
      add('townwall', 3);
      add('inn', 4);
      add('cottage', 5);
      add('leafL', 6, -ARCH.half + 0.005, GATE.v - 0.32, 1.3);
      add('leafR', 6, ARCH.half - 0.005, GATE.v - 0.32, -1.3);
    }
    scene.add(town, under(GROUND));
    const cam = new THREE.PerspectiveCamera(20, wide, 1, 260);
    const at = inTown(0, GATE.v);
    const far = 34;
    cam.position.set(at.x + OUT.x * far, SQUARE + EYE, at.z + OUT.z * far);
    cam.fov = (2 * Math.atan(tall / 2 / far) * 180) / Math.PI;
    cam.lookAt(at.x, SQUARE + EYE, at.z);
    cam.updateProjectionMatrix();
    cam.projectionMatrix.elements[9] = (tall / 2 - GROUND * tall - EYE) / (tall / 2);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateMatrixWorld(true);
    press.pull(r, scene, cam, to);
    for (const m of all) m.dispose();
  }

  /** Everything any of them will be drawn with, before it is wanted. */
  async ready(r: THREE.WebGLRenderer, press: Press): Promise<void> {
    const all: (Teller | null)[] = [null, ...STOPS.map((s) => ({ teller: s.key, habit: s.habit })), { teller: 'pell', habit: 'true', fire: true }, ...HABITS.map((habit) => ({ teller: 'marrow', habit, fire: true as const }))];
    for (const s of all) {
      if (s) this.sit(s);
      else this.crowd([]);
      this.update(0.05, false);
      await press.ready(r, (this.now as Stand).scene, this.cam);
      await new Promise((go) => setTimeout(go, 4));
    }
  }
}
