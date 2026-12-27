// One night in one field, in real time: hands in, sixtieths of a second through the rules, pictures out.

import type { Hands, Input } from '../input/input.ts';
import { preview } from '../sim/belief.ts';
import { evening } from '../sim/country.ts';
import { eyesBy } from '../sim/eyes.ts';
import { idle, step } from '../sim/step.ts';
import { DT, type Hero, type Intent, type SimEvent, type World } from '../sim/types.ts';
import { GATE, inTown } from '../sim/valley.ts';
import { flat, lerp, smooth, type Vec3 } from '../sim/vec.ts';
import { Eye } from './camera.ts';
import { Ear } from './ear.ts';
import { Evening } from './evening.ts';
import { City } from './city.ts';
import { FrontRoom } from './frontroom.ts';
import { UpTheLane } from './upthelane.ts';
import { Visits } from './visits.ts';
import { FairShow } from './fairshow.ts';
import { Company } from './company.ts';
import { Pass } from './pass.ts';
import { Arrival } from './gate.ts';
import { Last } from './last.ts';
import type { Shot, Show } from './show.ts';
import { Cut, compose, type Take } from './take.ts';

export interface Listener {
  event(world: World, e: SimEvent): void;
}

const OVER_THE_BRIDGE = inTown(GATE.u, GATE.v);
/** How long somebody else's picture takes to become hers again, when she walks out of it. */
const HANDS_OVER = 1.35;

/** How much wider a picture has to be when it is only half a page across, in degrees. */
const HALF_A_PAGE = 9;

/** Part of the way from one picture to another. */
function between(a: Shot, b: Shot, k: number): Shot {
  const mix = (p: Vec3, q: Vec3): Vec3 => ({ x: lerp(p.x, q.x, k), y: lerp(p.y, q.y, k), z: lerp(p.z, q.z, k) });
  const soft = (s: Shot): number => s.soft ?? s.focus * 0.36;
  return { pos: mix(a.pos, b.pos), look: mix(a.look, b.look), fov: lerp(a.fov, b.fov, k), focus: lerp(a.focus, b.focus, k), deep: lerp(a.deep ?? 1, b.deep ?? 1, k), soft: lerp(soft(a), soft(b), k) };
}

export class Night {
  world: World;
  /** One for everybody who is playing. */
  eyes: Eye[] = [];
  readonly show: Show;
  readonly input: Input;
  /** Whoever else has sat down. */
  friend: Hands | null = null;
  /** Both of them are looking at the same thing, whether or not anybody arranged it. */
  together = false;
  /** Anybody else who wants to hear about it: subtitles, sound, the album. */
  readonly listeners: Listener[] = [];
  /** Called once a frame, when everybody is where they are going to be. */
  readonly after: ((dt: number) => void)[] = [];
  paused = false;
  /** Somebody else has a better idea of where to put the camera. */
  shot: ((eye: Eye, dt: number) => Shot) | null = null;
  /** The picture of somebody about to say it, while there is one. */
  cut: Cut | null = null;
  /** And the ones it all ends with. */
  readonly last = new Last();
  /** And the ones a town has of her. */
  readonly arrival = new Arrival();
  /** And the ones there were before there was anybody to have any. */
  readonly evening = new Evening();
  /** And the ones round a fire. */
  readonly company = new Company();
  /** The top of the hill, when there is something going on there that isn't her. */
  readonly pass = new Pass();
  /** And the ones there are of market day. */
  readonly market = new FairShow();
  /** And of everything after that. */
  readonly city = new City();
  readonly visits = new Visits();
  readonly room = new FrontRoom();
  readonly hill = new UpTheLane();
  /** And one for when she stops to listen. */
  readonly ear = new Ear();
  /** While this is true nobody's hands are on her. */
  hands = true;
  /** The last picture that was somebody else's idea, and how long ago it stopped being. */
  private given: { shot: Shot; t: number } | null = null;
  private left = 0;
  private readonly at = { x: 0, y: 0, z: 0 };

  constructor(show: Show, input: Input, seed: number) {
    this.show = show;
    this.input = input;
    this.world = evening(seed);
    this.open();
    this.show.begin(this.world);
  }

  get hero(): Hero {
    return this.world.heroes[0] as Hero;
  }
  get eye(): Eye {
    return this.eyes[0] as Eye;
  }

  /** Everybody opens their eyes, looking whichever way they are facing. */
  private open(): void {
    this.eyes = this.world.heroes.map((h) => new Eye(h.view));
  }

  /** Whoever has just sat down opens theirs; or whoever has gone shuts them. */
  joined(): void {
    const { heroes } = this.world;
    this.eyes.length = Math.min(this.eyes.length, heroes.length);
    for (const h of heroes.slice(this.eyes.length)) {
      this.eyes.push(new Eye(h.view));
      this.show.sat(this.world, h.id);
    }
  }

  private handsOf(n: number): Hands | null {
    return n === 0 ? this.input : this.friend;
  }

  /** Which of them it is about, whatever it is. When there is only one picture, it is a picture of them. */
  private subject(): Hero {
    const { world, hero } = this;
    const { country, heroes } = world;
    if (heroes.length < 2) return hero;
    const looking = heroes.find((h) => h.pull);
    if (looking) return looking;
    // It is the first of them who has been seen before.
    if (world.fair && world.phase !== 'town') return hero;
    const fire = country?.camp?.part === 'fire' ? country.camp.fire : null;
    if (fire) return heroes[fire.about] ?? hero;
    const b = country?.town.becoming;
    if (b && (world.phase === 'gate' || world.phase === 'town')) return heroes[b.hero] ?? hero;
    if (world.phase === 'over') return heroes.find((h) => h.state === 'sit') ?? hero;
    // Whoever has got to him first, or to the gate.
    const last = world.phase === 'word' || world.phase === 'after' ? world.people.find((p) => p.state === 'beaten' || p.state === 'cold' || p.state === 'released') : undefined;
    const to = last?.pos ?? (country?.open ? OVER_THE_BRIDGE : null);
    return to ? heroes.reduce((a, q) => (flat(q.pos, to) < flat(a.pos, to) ? q : a)) : hero;
  }

  again(seed: number, waiting = false): void {
    this.enter(evening(seed), waiting);
  }

  /** Whatever sort of evening it is. */
  enter(world: World, waiting = false): void {
    this.world = world;
    this.world.waiting = waiting;
    this.shot = null;
    this.given = null;
    this.cut = null;
    this.last.again();
    this.arrival.again();
    this.evening.again();
    this.company.again();
    this.pass.again();
    this.market.again();
    this.city.again();
    this.visits.again();
    this.room.again();
    this.hill.again();
    this.hill.clay = this.show.white?.clay ?? null;
    this.ear.again();
    this.paused = false;
    this.hands = true;
    this.together = false;
    this.open();
    this.left = 0;
    this.show.begin(this.world);
  }

  private hear(e: SimEvent): void {
    const { world, show } = this;
    // Whoever it happened to feels it, and nobody else does.
    const n = 'hero' in e && typeof e.hero === 'number' ? e.hero : 0;
    const h = world.heroes[n] ?? this.hero;
    const eye = this.eyes[n] ?? this.eye;
    const input = { thump: (a: number, b: number, ms: number): void => this.handsOf(n)?.thump(a, b, ms) };
    show.event(world, e);
    for (const l of this.listeners) l.event(world, e);
    if (e.type === 'say') for (const d of [this.city, this.visits, this.room]) d.hears(world, e.who, e.text, e.was);
    switch (e.type) {
      case 'pose': {
        // Whoever is about to say it, and her, and what is behind her. If there is nowhere to see all that from, the camera goes round as far as it can.
        const s = preview(world, h);
        const prop = s && world.props.find((p) => p.id === s.sight.prop);
        const take = s && prop && world.heroes.length === 1 ? compose(world, h, s.who, s.sight.cry, prop, show.cam.aspect, eye.pos) : null;
        this.cut = s && take ? new Cut(take, () => this.eye.settle(world, h, s.sight.cry, s.who.id)) : null;
        if (s && !take) eye.frame(world, h, s.who.pos, s.sight.cry);
        break;
      }
      case 'cry': {
        const w = eyesBy(world, e.shouter);
        if (this.cut) this.cut.shout();
        else if (w) eye.frame(world, h, w.pos, e.cry);
        input.thump(0.5, 0.8, 260);
        // Whoever said it wants to see what they have done.
        const by = world.heroes[-1 - e.shouter];
        if (by) {
          this.eyes[by.id]?.mind(by.pos, h.pos);
          this.handsOf(by.id)?.thump(0.25, 0.5, 180);
        }
        break;
      }
      case 'fizzle':
        this.cut = null;
        break;
      case 'clank':
        eye.jolt(0.3);
        input.thump(0.8, 0.5, 130);
        break;
      case 'hit':
        eye.jolt(e.heavy ? 0.5 : 0.28);
        input.thump(e.heavy ? 0.7 : 0.35, 0.3, e.heavy ? 120 : 70);
        break;
      case 'hurt':
        this.cut = null;
        eye.jolt(0.55);
        input.thump(1, 0.6, 180);
        break;
      case 'slam':
        eye.jolt(0.85);
        input.thump(1, 1, 240);
        break;
      case 'power':
        eye.jolt(e.act === 'stamp' ? 0.75 : e.act === 'wave' || e.act === 'toss' || e.act === 'clang' ? 0.3 : 0.15);
        if (e.act === 'stamp' || e.act === 'clang') input.thump(1, 0.7, 200);
        break;
      case 'giant':
        // It is felt through the soles of the feet first, by anybody who has got theirs on the right way round.
        if (e.act === 'slap') {
          const far = e.x !== undefined && e.z !== undefined ? Math.hypot(e.x - h.pos.x, e.z - h.pos.z) : 0;
          eye.jolt(1.05 / (1 + far * 0.08));
          input.thump(1, 1, 260);
        } else if (e.act === 'breathe') input.thump(0.1, 0.45, 1200);
        else if (e.act === 'hurt' || e.act === 'struck') {
          eye.jolt(e.act === 'hurt' ? 0.55 : 0.3);
          input.thump(0.8, 0.5, 140);
        } else if (e.act === 'knee') input.thump(0.5, 0.3, 1500);
        break;
      case 'curse':
        eye.jolt(0.16);
        input.thump(0.3, 0.6, 220);
        break;
      case 'land':
        if (e.speed > 9) eye.jolt(0.35);
        break;
      case 'swat':
        eye.jolt(0.12);
        input.thump(0.2, 0.35, 60);
        break;
      case 'lamp':
        if (e.hers) input.thump(0.15, 0.3, 50);
        break;
      case 'shade':
        // It is felt before it is seen, by anybody holding anything that can shake.
        input.thump(0.12, 0.5, 900);
        break;
      case 'become':
        eye.jolt(e.n === 0 ? 0.42 : 0.3);
        input.thump(1, 0.8, 340);
        break;
      case 'heave':
        eye.jolt(0.26);
        input.thump(0.6, 0.35, 110);
        break;
      case 'door':
        eye.jolt(e.act === 'free' || e.act === 'off' ? 0.6 : e.act === 'jam' ? 0.42 : 0.18);
        input.thump(e.act === 'shut' ? 0.2 : 0.9, 0.5, 200);
        break;
      case 'port':
        input.thump(0.5, 0.7, 900);
        break;
      case 'mishap':
        eye.jolt(e.what === 'landing' || e.what === 'floor' ? 0.55 : 0.16);
        input.thump(0.45, 0.4, 120);
        break;
      case 'thump':
        eye.jolt(0.22);
        input.thump(0.4, 0.2, 70);
        break;
      case 'heft':
        input.thump(e.what === 'hen' ? 0.15 : 0.45, 0.2, 90);
        break;
      case 'putdown':
      case 'throw':
      case 'clings':
        input.thump(0.3, 0.25, 70);
        break;
      case 'landed':
        if (e.what === 'tongue') eye.jolt(0.1 + 0.3 * Math.min(1, e.hard / 9));
        break;
      case 'wedge':
        eye.jolt(0.34);
        input.thump(0.8, 0.4, 130);
        break;
      case 'tied':
        input.thump(0.5, 0.3, 160);
        break;
      case 'shove':
        eye.jolt(0.3);
        input.thump(0.6, 0.4, 140);
        break;
      case 'utter':
        input.thump(0.05, 0.4, 900);
        break;
      case 'tip':
        eye.jolt(0.8);
        input.thump(1, 0.8, 420);
        break;
      case 'splash':
        if (e.big) input.thump(0.5, 0.3, 160);
        break;
      case 'sight':
        // Once, on the top of her head.
        input.thump(0.3, 0.2, 90);
        break;
      case 'cost': {
        const hard = { stoops: 0.35, grab: 0.7, out: 0.3, falls: 0.75, hangs: 0.3, shutter: 0.25 }[e.act] ?? 0;
        if (hard > 0) {
          eye.jolt(hard);
          input.thump(Math.min(1, hard * 1.3), 0.6, e.act === 'falls' ? 900 : 260);
        } else if (e.act === 'seen') input.thump(0.2, 0.7, 1600);
        else if (e.act === 'given' || e.act === 'fast' || e.act === 'says' || e.act === 'laughs') input.thump(0.2, 0.3, 160);
        break;
      }
      default:
    }
  }

  private beat(all: readonly Intent[]): void {
    step(this.world, all);
    this.show.stepped(this.world);
    // Things that happen may ask for more things to happen; those can wait for the next step.
    const now = this.world.events.splice(0);
    for (const e of now) this.hear(e);
  }

  /** Whichever of those there is. */
  get staged(): Take | null {
    return this.cut?.on ? this.cut.take : (this.last.take ?? this.arrival.take ?? this.evening.take ?? this.pass.take ?? this.market.take ?? this.city.take ?? this.visits.take ?? this.room.take ?? this.hill.take ?? this.company.take);
  }

  /** What to look at: whatever somebody has arranged, and otherwise what the player is looking at. She walks out of a picture on the road; she doesn't blink out of it. */
  private view(theirs: Shot | null, dt: number, eye: Eye): Shot {
    const own = this.hers(theirs, dt, eye);
    return theirs ? own : (this.ear.shot ?? own);
  }

  private hers(theirs: Shot | null, dt: number, eye: Eye): Shot {
    if (theirs || (!this.world.country?.open && !this.world.first)) {
      this.given = theirs && { shot: theirs, t: 0 };
      return theirs ?? eye;
    }
    if (!this.given) return eye;
    this.given.t += dt;
    const k = smooth(this.given.t / HANDS_OVER);
    if (k < 1) return between(this.given.shot, eye, k);
    this.given = null;
    return eye;
  }

  /** A sixtieth of a second with somebody else's hands on her, and nobody looking. */
  push(i: Intent): void {
    const { world, eye, show } = this;
    this.beat([i, ...world.heroes.slice(1).map((h) => idle(h.view))]);
    eye.tall = show.told[0]?.towering ?? null;
    eye.update(world, this.hero, this.hero.pos, DT);
    show.look(eye);
    show.animate(world, DT, 1);
  }

  /** What the one of them sees who has only half the page to see it on. */
  private halfOf(n: number): Shot {
    const eye = this.eyes[n] as Eye;
    return { pos: eye.pos, look: eye.look, fov: eye.fov + eye.more, focus: eye.focus, deep: eye.deep, soft: eye.soft };
  }

  /** `real` seconds have gone by since the last picture. */
  frame(real: number, draw = true): void {
    const { world, show } = this;
    const dt = Math.min(0.1, real);
    if (!this.paused) {
      if (this.eyes.length !== world.heroes.length) this.joined();
      const { aspect } = show;
      const looks: { x: number; y: number }[] = [];
      const all = this.eyes.map((e, n): Intent => {
        const by = this.handsOf(n);
        looks[n] = by?.turned(dt) ?? { x: 0, y: 0 };
        return this.hands && by ? by.intent(e.heading) : idle(e.heading);
      });
      const busy = all.map((i, n) => Math.hypot(i.mx, i.my) > 0.3 || i.jump || i.dodge || Math.abs(looks[n]!.x) + Math.abs(looks[n]!.y) > 0.6 * dt);
      const h = this.subject();
      const eye = this.eyes[h.id] ?? this.eye;
      const about = this.hands && busy.some(Boolean);
      if (this.cut && (!this.cut.update(dt, this.hands && (busy[0] === true || all[0]!.strike)) || world.phase === 'word')) this.cut = null;
      // Whoever isn't standing over him can look about them as much as they like.
      this.last.update(world, h, dt, this.hands && busy[h.id] === true, aspect, eye.pos);
      this.arrival.update(world, h, dt, aspect);
      this.evening.sun = show.sun;
      this.evening.update(world, h, dt, about, aspect);
      this.company.update(world, h, dt, false, aspect);
      this.pass.update(world, h, dt, about, aspect);
      this.market.update(world, h, dt, about, aspect);
      this.city.update(world, h, dt, about, aspect);
      this.visits.update(world, h, dt, about, aspect);
      this.room.update(world, h, dt, about, aspect);
      this.hill.update(world, h, dt, about, aspect);
      for (const d of [this.pass, this.market, this.city, this.visits, this.room, this.hill]) if (d.then !== null) eye.face(d.then);
      if (this.evening.then !== null) eye.face(this.evening.then);
      if (this.evening.cuts || this.pass.cuts || this.market.cuts || this.city.cuts || this.visits.cuts || this.room.cuts || this.hill.cuts) this.given = null;
      const { staged } = this;
      if (staged) staged.hero = h.id;
      this.eyes.forEach((e, n) => {
        // Nobody turns a camera they aren't looking through.
        const look = looks[n] as { x: number; y: number };
        if (this.hands && !staged) e.turn(look.x, look.y);
        // When they get it back it will be looking the way the picture was, so that away is still away.
        if (this.last.facing !== null) e.face(this.last.facing);
        if (this.room.steer !== null) e.face(this.room.steer);
        e.helps = this.hands ? (this.handsOf(n)?.helped ?? 0) : 0;
      });
      this.left += dt;
      let n = 0;
      while (this.left >= DT) {
        this.left -= DT;
        this.beat(all);
        n++;
      }
      if (n > 0) for (const k of world.heroes.keys()) this.handsOf(k)?.spent();
      if (this.eyes.length !== world.heroes.length) this.joined();
      const a = this.left / DT;
      const two = world.heroes.length > 1 && !this.staged && !this.together && show.able && !world.heroes.some((q) => q.pull);
      // Let go of in a town, they each start with somewhere to go, and with nothing behind them but room.
      if (two && show.views.length < 2 && world.phase === 'town') this.eyes.forEach((e, k) => e.open(world, world.heroes[k] as Hero));
      show.split(two);
      this.eyes.forEach((e, k) => {
        show.heroAt(k, a, this.at);
        e.tall = show.told[k]?.towering ?? null;
        e.aspect = show.cam.aspect;
        e.more = two ? HALF_A_PAGE : 0;
        // Holding up a picture of somebody, anybody would look to see where they were.
        const you = world.heroes[1 - k];
        if (two && you && all[k]?.glimpse && Math.abs(looks[k]?.x ?? 0) < 0.4 * dt) e.watch(this.at, you.pos);
        e.update(world, world.heroes[k] as Hero, this.at, dt);
      });
      const shot = this.shot?.(eye, dt);
      this.ear.update(world, h, dt, about || this.staged !== null || world.heroes.length > 1, aspect, eye);
      show.stage(this.staged, world);
      if (show.rumour) show.rumour.between = this.ear.shot && this.ear.stop !== null ? { stop: this.ear.stop, at: this.ear.disc, size: this.ear.size } : null;
      if (two) {
        this.given = null;
        for (const k of this.eyes.keys()) show.look(this.halfOf(k), k);
      } else show.look(this.view((this.cut?.on ? this.cut.shot() : null) ?? this.last.shot() ?? this.arrival.shot() ?? this.evening.take ?? this.pass.take ?? this.market.take ?? this.city.take ?? this.visits.take ?? this.room.take ?? this.hill.take ?? this.company.take ?? shot ?? null, dt, eye));
      show.animate(world, dt, a);
      for (const f of this.after) f(dt);
    }
    if (draw) show.draw(world);
  }
}
