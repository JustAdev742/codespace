// The camera: five metres back, never through a wall, and always interested in who is looking at her.

import { onStage } from '../sim/fairground.ts';
import { noise3 } from '../render/noise.ts';
import { outOfIt } from '../sim/harm.ts';
import { over, wide } from '../sim/solids.ts';
import { WAKE } from '../sim/step.ts';
import type { CryId, Hero, Solid, World } from '../sim/types.ts';
import { blocked } from '../sim/glimpse.ts';
import { STREAM, hillY } from '../sim/hill.ts';
import { WATER } from '../sim/lie.ts';
import { PLACE } from '../sim/place.ts';
import { ARCH, DOCK, GATE, PORT, ROOM, SQUARE, STEPS, inTown, quayAt, toTown, townYaw } from '../sim/valley.ts';
import { clamp, flat, forward, lerp, rightOf, smooth, wrap, yawTo, type Vec3 } from '../sim/vec.ts';
import { SEAT } from '../sim/gap.ts';
import { gap } from '../sim/upland.ts';
import { about } from './floor.ts';
import { looms, sideOf } from './loom.ts';
import { still } from './still.ts';

const BACK = 5;
/** Nobody has built any of this to last. */
/** Which way that is, from out here. */
const FRONT = townYaw(Math.PI);
/** And which way it is down the steps to the boats. */
const DOWN = yawTo(inTown(STEPS.u1, 0), inTown(PORT.u, 0));
const SCENERY: ReadonlySet<string> = new Set(['stagemoon', 'stagefire', 'stageshears', 'stagehorns', 'footlight', 'stall']);
const NOTHING = 0;
const WAGON = 1;
const WALL = 2;
const HIGH = 1.4;
/** It looks up a little when there is something enormous to look at. */
const TIP = -0.17;
/** How far down it looks: low enough that people stand up against the sky, and high enough to see the ground between them. */
const LEVEL = 0.115;
/** How far to one side of her the closing picture is taken from. */
const SHOULDER = 1.2;
export const FOV = 52;
/** The corner of the country that has a village in it. */
const HILL = [-134, -62] as const;
/** What gets out of its way when it is on the other side of it from her. */
const HOUSE: ReadonlySet<string> = new Set(['gable', 'hearth', 'joists', 'corner0', 'corner1']);
/** How finely it looks about for somewhere to stand. */
const STEP = 0.2;
/** How far round from behind the witness each lie looks its best. Wings and arms are nothing from the side; a giant is mostly side. */
const FROM: Record<CryId, number> = { fire: 1, wings: 0.62, horns: 0.85, giant: 1.18, arms: 0.66, crows: 0.95, iron: 0.62, ghost: 0.8, water: 0.95, twin: 0.6 };
/** And how far off, while everybody is still finding out. */
const WIDE: Record<CryId, number> = { fire: 7.6, wings: 8, horns: 7.4, giant: 10.8, arms: 7.2, crows: 7.8, iron: 7.2, ghost: 7.6, water: 7.8, twin: 7.2 };

export class Eye {
  yaw: number;
  pitch = LEVEL;
  dist = BACK;
  fov = FOV;
  /** How much wider than that somebody with only half a page needs it, in degrees. */
  more = 0;
  readonly at: Vec3 = { x: 0, y: 0, z: 0 };
  readonly pos: Vec3 = { x: 0, y: 2, z: 5 };
  readonly look: Vec3 = { x: 0, y: 1, z: 0 };
  /** How sharp the picture is and where. */
  focus = BACK;
  /** How far the sharpness lasts beyond that. */
  deep = 1;
  /** Nearer than this, things go soft. */
  soft = BACK * 0.36;
  private want = BACK;
  private room = BACK;
  /** Having been squeezed, it waits to be sure before it goes back out. */
  private wary = 0;
  private trauma = 0;
  private t = 0;
  private side = 0.34;
  /** Which side of somebody enormous she was last on. */
  private past: 1 | -1 = 1;
  /** Looks up a little when there is something enormous to look at. */
  private tip = 0;
  /** Raised to see over something. */
  private lift = 0;
  /** Seconds since the player last moved the camera themselves. */
  private idle = 9;
  /** How much it drifts round behind her as she runs, for anybody without a hand on the mouse. */
  helps = 0;
  private started = false;
  /** Something enormous that ought to be in the picture along with her, and how high it goes. */
  tall: { x: number; y: number; z: number; high: number } | null = null;
  /** How far the camera has tilted up from her to fit it in. */
  private crane = 0;
  /** And how far it has turned to one side of her. */
  private pan = 0;
  /** What it would be looking at if it hadn't. */
  private readonly hub: Vec3 = { x: 0, y: 1, z: 0 };
  /** How much wider the picture is than it is high. */
  aspect = 16 / 9;
  /** How far it has stepped aside from where it was put, for want of room. */
  swing = 0;
  private aside = 0;
  /** Which way it was put a moment ago. */
  private was: number;
  /** How much the mouse has moved lately. A hand resting on one is never quite still. */
  private fidget = 0;
  /** An angle the story would like, and how much. */
  private hint: { yaw: number; pull: number; left: number } | null = null;
  /** How much of the picture belongs to the story, once the fight is done. */
  private tale = 0;
  /** Seconds since he was let go, or wasn't. */
  private gone = 0;
  /** Which of her shoulders he is over. */
  private over = 0;
  /** How far round from straight behind her it has to stand to have room to rise. */
  private round: number | null = null;
  private rise = 0.36;
  /** How near the bonfire it will go: nearer when she does. */
  private hot = 1.5;
  /** She has gone in at the cottage door, and somebody else is looking after the pictures. */
  private indoors = false;
  /** What there is near her to be got in the way of. */
  private close: readonly Solid[] = [];
  /** For how long she has been stood on the way down to the boats with the wall of it between her and the picture. */
  private walled = 0;
  /** How much further down it looks from up there. */
  private dip = 0;
  /** Once she is out on the road it comes down from wherever the story had it, unless the player has other ideas. */
  private lower: number | null = null;

  constructor(yaw: number) {
    this.yaw = this.was = yaw;
  }

  jolt(amount: number): void {
    if (still.on) return;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  turn(dx: number, dy: number): void {
    this.fidget += Math.abs(dx) + Math.abs(dy);
    if (this.fidget > 0.035) {
      this.idle = 0;
      this.hint = null;
    }
    this.yaw = wrap(this.yaw - dx);
    this.pitch = clamp(this.pitch + dy, -0.32, 0.95);
    if (this.lower !== null) this.lower = Math.max(0, this.lower - Math.abs(dy) * 12);
  }

  /** Put round to look this way while nobody is looking through it. */
  face(yaw: number): void {
    this.yaw = yaw;
    this.hint = null;
  }

  /** Swings gently round to look at somebody, unless whoever it is would sooner look at something else. */
  mind(from: Vec3, to: Vec3): void {
    if (this.idle < 0.35) return;
    this.hint = { yaw: yawTo(from, to), pull: 2.4, left: 0.9 };
  }

  /** And holds on to them, for as long as they are being looked for. */
  watch(from: Vec3, to: Vec3): void {
    this.hint = { yaw: yawTo(from, to), pull: 5, left: 0.12 };
  }

  /** Swings gently round until the witness, the hero and the thing behind her are all in the picture. */
  frame(world: World, h: Hero, witness: Vec3, cry: CryId): void {
    if (this.idle < 0.35) return;
    this.gather(world, h.pos);
    const line = yawTo(witness, h.pos);
    // From behind one shoulder of the line between them: the nearer, unless there is no room to stand there.
    const good = (y: number): number => Math.min(5, this.reach(world, forward(y), this.pitch, 5)) - Math.abs(wrap(y - this.yaw)) * 1.1;
    const a = wrap(line + FROM[cry]);
    const b = wrap(line - FROM[cry]);
    const c = good(a) > good(b) ? a : b;
    this.hint = { yaw: c, pull: 1.7, left: 1.5 };
  }

  /**
   * While the player is being shown something else: goes round behind her to look over her shoulder at whoever has just
   * shouted and everybody who is about to believe it, from somewhere with room for what is now true of her. She had her
   * back to the thing and her face to them; when the player gets their eyes back, that is what they want to be looking at.
   */
  settle(world: World, h: Hero, cry: CryId, shouter: number): void {
    this.gather(world, h.pos);
    const wide = WIDE[cry] * 0.8;
    const look = { x: h.pos.x, y: h.pos.y + HIGH, z: h.pos.z };
    const pitch = clamp(this.pitch, 0.04, 0.3);
    const crowd = world.people.filter((p) => !outOfIt(p) && flat(p.pos, h.pos) < 16);
    const lamp = world.props.find((p) => p.id === h.cry?.prop);
    const lit = lamp && lamp.shape !== 'sky' ? lamp : null;
    // All of a giant, from far enough off to be all of it, with no house in the way.
    const big = (yaw: number, f: { x: number; z: number }): number => {
      const size = 5.4;
      const spot = looms(world.solids, h.pos, lit, yaw, size, sideOf(h.pos, lit, yaw, 0), wide);
      const from = { x: h.pos.x - f.x * wide, z: h.pos.z - f.z * wide };
      const off = flat(spot, from);
      const edge = Math.abs(wrap(yawTo(from, spot) - yaw)) + Math.atan2(size * 0.42, off);
      const hidden = blocked(world.solids, from.x, h.pos.y + 2.4, from.z, spot.x, h.pos.y + 3.4, spot.z, null);
      return (1 - smooth((edge - 0.72) / 0.4)) * smooth((off - 5) / 4) * (hidden ? 0.3 : 1);
    };
    const worth = (yaw: number): number => {
      const f = forward(yaw);
      let seen = 0;
      let all = 0;
      for (const p of crowd) {
        const dx = p.pos.x - h.pos.x;
        const dz = p.pos.z - h.pos.z;
        const much = p.id === shouter ? 2.5 : 1;
        all += much;
        const ahead = dx * f.x + dz * f.z + wide;
        // Somebody's back, as big as she is, is no use to anybody.
        if (ahead < wide * 0.6) continue;
        seen += much * (1 - smooth((Math.atan2(Math.abs(dx * f.z - dz * f.x), ahead) - 0.44) / 0.24));
      }
      // With a wall behind her it will go up and look over the top of it.
      let room = 0;
      for (const up of [0, 0.22, 0.44]) room = Math.max(room, this.reach(world, f, clamp(pitch + (cry === 'giant' ? TIP : 0) + up, 0, 0.8), wide, look, 0.28) / wide - up * 0.5);
      return 3 * (all > 0 ? seen / all : 0) + 1.5 * room + (cry === 'giant' ? 2.4 * big(yaw, f) : 0);
    };
    let best = worth(this.heading) + 0.3;
    let to = this.heading;
    for (let a = 0.2; a < Math.PI; a += 0.2)
      for (const s of [1, -1]) {
        const yaw = wrap(this.yaw + a * s);
        const score = worth(yaw) - a * 0.16;
        if (score > best) [best, to] = [score, yaw];
      }
    this.yaw = to;
    this.pitch = pitch;
    this.swing = this.aside = 0;
    this.hint = null;
  }

  private little = 1;

  update(world: World, h: Hero, p: Vec3, dt: number): void {
    this.t += dt;
    this.idle += dt;
    this.gather(world, p);
    this.fidget = Math.max(0, Math.min(0.07, this.fidget) - dt * 0.05);
    const k = (rate: number): number => (this.started ? 1 - Math.exp(-dt * rate) : 1);
    this.at.x += (p.x - this.at.x) * k(20);
    this.at.z += (p.z - this.at.z) * k(20);
    this.at.y += (p.y - this.at.y) * k(h.grounded ? 9 : 5);

    if (this.hint) {
      const d = wrap(this.hint.yaw - this.yaw);
      this.yaw = wrap(this.yaw + clamp(d * this.hint.pull * dt, -1.5 * dt, 1.5 * dt));
      this.hint.left -= dt;
      if (this.hint.left <= 0) this.hint = null;
    }

    if (world.country?.open) {
      this.lower ??= 1;
      this.pitch += (LEVEL - this.pitch) * (1 - Math.exp(-dt * 1.5 * this.lower));
      if (Math.abs(this.pitch - LEVEL) < 0.01) this.lower = 0;
    }

    const pace = Math.hypot(h.vel.x, h.vel.z);
    if (world.phase === 'stage' && onStage(h.pos)) {
      // There is a front to it, and that is where everybody has paid to be.
      if (!this.hint && this.idle > 0.7) this.yaw = wrap(this.yaw + clamp(wrap(FRONT - this.yaw) * 1.5, -1.3, 1.3) * dt * Math.min(1, this.idle - 0.7));
      this.pitch += (0.025 - this.pitch) * (1 - Math.exp(-dt * 0.9 * clamp(this.idle - 0.4, 0, 1)));
    } else if (this.helps && !this.hint && this.idle > 0.9 && pace > 2 && h.state !== 'dodge') {
      const d = wrap(Math.atan2(h.vel.x, h.vel.z) - this.yaw);
      this.yaw = wrap(this.yaw + Math.sin(d) * 1.05 * this.helps * dt * Math.min(1, this.idle - 0.9) * (Math.abs(d) > 2.5 ? 0 : 1));
      this.pitch += (LEVEL - this.pitch) * (1 - Math.exp(-dt * 0.7));
    }

    // Further back while something is true, so that the people believing it are in the picture.
    let want = BACK;
    let fov = FOV;
    let side = 0.34;
    // On a stage, from over the backs of whoever it is all for.
    if (world.phase === 'stage' && onStage(h.pos)) [want, fov] = [9.4, 41];
    if (h.ring?.phase === 'hold') want = Math.max(want, 6);
    if (h.cry && world.phase !== 'stage') {
      const since = world.t - h.cry.since;
      const wide = WIDE[h.cry.id];
      // Then in again, once everybody has it who is going to, to be near her when it starts to go.
      want = lerp(wide, wide * (h.cry.id === 'giant' ? 0.96 : 0.76), smooth((since - 2.4) / 2.6));
      side = 0.1;
      if (!still.on) fov = h.cry.id === 'giant' ? FOV + 9 : FOV + 2;
    }
    this.tip += ((h.cry?.id === 'giant' ? TIP : h.cry?.id === 'wings' && !h.grounded ? 0.1 : 0) - this.tip) * k(2.2);
    const last = world.people.find((q) => q.state === 'beaten' || q.state === 'cold' || q.state === 'released');
    const s = this.story(world, h, last?.pos ?? null, dt);
    if (s) {
      want = s.dist;
      side = s.side;
      fov = s.fov;
      // It is still the player's camera. It only goes where the story is when nobody is holding it.
      const mind = smooth((this.idle - 0.35) / 0.9);
      const d = wrap(s.yaw - this.yaw);
      this.yaw = wrap(this.yaw + clamp(d * 2.6, -1.9, 1.9) * mind * dt);
      this.pitch += (s.pitch - this.pitch) * (1 - Math.exp(-dt * 1.15 * mind));
      this.tale += (s.tale * mind - this.tale) * (1 - Math.exp(-dt * 1.5));
    } else {
      this.tale += (0 - this.tale) * k(4);
      this.gone = this.over = 0;
      this.round = null;
    }
    // He is the whole of the way ahead: they are neither of them to stand in front of the other.
    const him = world.upland;
    if (him && !s && h.cry?.id !== 'giant' && world.phase === 'pass' && him.grutch.k > 0.4) {
      const at = gap(SEAT.s, SEAT.q);
      const off = wrap(yawTo(this.at, at) - this.yaw);
      const far = flat(this.at, at);
      if (Math.abs(off) > 0.12) this.past = off > 0 ? -1 : 1;
      const much = 1.9 * smooth((1.2 - Math.abs(off)) / 0.5) * smooth((22 - far) / 7) * smooth((far - 2.2) / 2);
      const r = rightOf(this.yaw);
      for (const k of [1, 0.5]) {
        const m = this.past * much * k;
        if (this.solid(world, this.at.x + r.x * m, this.at.y + HIGH, this.at.z + r.z * m, 0.4) !== NOTHING) continue;
        if (Math.abs(m) > 0.34) side = m;
        break;
      }
      want = Math.max(want, lerp(want, 6.2, smooth((20 - far) / 8)));
    }
    if (h.state === 'down' && !s) want = 5.8;
    // Down where she is, if there is any less of her than there was.
    this.little += (h.size - this.little) * k(5);
    want *= lerp(0.56, 1, clamp((this.little - 0.38) / 0.62, 0, 1));
    this.want += (want - this.want) * k(want > this.want && !still.on ? 4.6 : 1.7);
    this.side += (side - this.side) * k(3);
    this.fov += (fov - this.fov) * k(3);

    this.hot = clamp(Math.hypot(this.at.x, this.at.z) - 0.9, 1.25, 1.9);
    const { u, v } = toTown(this.at.x, this.at.z);
    this.indoors = !world.upland && u > ROOM.u0 && u < ROOM.u1 && v > ROOM.v0 && v < ROOM.v1;
    // Running down there it is only a wall going by. If she stops it comes round, to look over her down the steps at whatever she is looking at.
    const below = world.country?.open === true && !world.upland && u > DOCK.u0 && u < STEPS.u1 && v > DOCK.v0 && v < DOCK.v0 + DOCK.landing && this.at.y < SQUARE - 0.4;
    this.walled = !below ? 0 : this.walled > 0.35 ? 1 : this.started && this.unseen() ? this.walled + dt : 0;
    if (this.walled > 0.35 && this.idle > 0.35 && (Math.abs(wrap(DOWN - this.yaw)) > 0.5 || this.unseen())) this.hint = { yaw: DOWN, pull: 2.8, left: 0.2 };
    // The steps come up behind her as steep as a ladder. It has to be up over them already, or it would go round the side.
    this.dip += ((below ? 0.42 : 0) - this.dip) * k(below ? 7 : 2);
    // With a wall or a fire at its back it steps to whichever side has room, rather than be squeezed.
    this.aside = s ? 0 : this.sidestep(world, h);
    // Leaning on the corner of something it stays there, however fast it is being turned into it.
    if (this.aside !== 0 && Math.abs(this.aside) > Math.abs(this.swing)) this.swing = wrap(this.swing - clamp(wrap(this.yaw - this.was), -0.3, 0.3));
    this.was = this.yaw;
    this.swing += (this.aside - this.swing) * k(Math.abs(this.aside) > Math.abs(this.swing) ? lerp(13, 7.5, clamp((this.dist - 1.6) / 2, 0, 1)) : 1.8);
    const f = forward(this.heading);
    const r = rightOf(this.heading);
    this.look.x = this.at.x + r.x * this.side;
    this.look.z = this.at.z + r.z * this.side;
    this.look.y = this.at.y + HIGH * lerp(0.3, 1, this.little) - this.tip * Math.min(9, this.dist * 1.1);
    // Nothing to stand on back there? Then up, and look over the top of it, before coming in close.
    // (Not while the story has it: then it would rather look over her shoulder than down on her hood.)
    // Nor with a giant in front of her: from up there it would be all hem.
    const enough = this.tall ? 2.4 : Math.min(this.want, 3.9);
    let lift = 0;
    let free = 0;
    // It starts to rise before it has to, or it would go through the thing first.
    const soon = [0.16, 0.34].map((t): Vec3 => ({ x: this.look.x + h.vel.x * t, y: this.look.y, z: this.look.z + h.vel.z * t }));
    for (const more of s ? [0] : [0, 0.22, 0.44, 0.66, 0.88, 1.1, 1.3]) {
      // At the bottom of a stair there is only the one way out, and it is nearly straight up.
      if (more > 0.9 && free > 1.6) break;
      const up = Math.min(more > 0.9 ? 1.42 : 1.25, this.pitch + this.tip + this.dip + more);
      let got = this.reach(world, f, up);
      if (!s) for (const q of soon) if (got > 0.9 && more < 0.9 && this.solid(world, q.x, q.y, q.z) === NOTHING) got = Math.min(got, this.reach(world, f, up, this.want, q));
      if (got > free + 0.35) {
        free = got;
        lift = more;
      }
      if (free >= enough) break;
    }
    this.lift += (lift - this.lift) * k(lift > this.lift ? (lift > 0.9 ? 12 : 7) : 2.2);
    const pitch = clamp(this.pitch + this.tip + this.dip + this.lift, -0.32, lift > 0.9 ? 1.42 : 1.25);
    const cp = Math.cos(pitch);
    const bx = -f.x * cp;
    const by = Math.sin(pitch);
    const bz = -f.z * cp;
    free = this.reach(world, f, pitch);
    this.wary = Math.max(this.wary - dt, Math.min(0.5, (this.room - free) * 0.14));
    this.room += (free - this.room) * (free < this.room ? k(30) : this.wary > 0 ? 0 : k(3.2));
    // From high up it doesn't need to be far off as well.
    this.dist = Math.min(this.room, lerp(this.want, Math.min(this.want, 7), smooth(this.lift / 0.6)));
    this.pos.x = this.look.x + bx * this.dist;
    this.pos.y = this.look.y + by * this.dist;
    this.pos.z = this.look.z + bz * this.dist;
    const floor = (world.first ? Math.max(hillY(this.pos.x, this.pos.z), STREAM) : Math.max(world.ground(this.pos.x, this.pos.z), WATER)) + 0.32;
    if (this.pos.y < floor) this.pos.y = floor;

    // Tilted up, as far as it takes to get all of something enormous in, and no further than she can spare.
    const half = ((this.fov + this.more) * Math.PI) / 360;
    const flatTo = (q: { x: number; z: number }): number => Math.max(0.8, Math.hypot(q.x - this.pos.x, q.z - this.pos.z));
    let up = 0;
    if (this.tall) {
      const now = Math.atan2(this.look.y - this.pos.y, flatTo(this.look));
      const top = Math.atan2(this.tall.y + this.tall.high - this.pos.y, flatTo(this.tall)) - half * 0.86;
      const low = Math.atan2(this.at.y + 0.55 - this.pos.y, flatTo(this.at)) + half * 0.93;
      up = clamp(Math.min(top, low) - now, 0, 0.9);
    }
    this.crane += (up - this.crane) * k(up > this.crane ? 5 : 2.4);
    if (this.crane > 0.001) {
      const d = flatTo(this.look);
      this.look.y = this.pos.y + Math.tan(Math.min(1.3, Math.atan2(this.look.y - this.pos.y, d) + this.crane)) * d;
    }
    Object.assign(this.hub, this.look);
    // Turned towards it as well, if the edge of the picture would have cut it in half, for as long as she is well inside.
    let across = 0;
    if (this.tall) {
      const wide = Math.atan(Math.tan(half) * this.aspect);
      const axis = yawTo(this.pos, this.look);
      const it = wrap(yawTo(this.pos, this.tall) - axis);
      const hem = Math.atan2(this.tall.high * 0.24, flatTo(this.tall));
      const she = wrap(yawTo(this.pos, this.at) - axis) * Math.sign(it);
      if (Math.abs(it) < 1.5) across = Math.sign(it) * clamp(Math.abs(it) + hem - wide * 0.94, 0, clamp(wide * 0.62 + she, 0, 0.5));
    }
    this.pan += (across - this.pan) * k(Math.abs(across) > Math.abs(this.pan) ? 4.5 : 2.2);
    if (Math.abs(this.pan) > 0.001) {
      const d = Math.hypot(this.look.x - this.pos.x, this.look.z - this.pos.z);
      const f = forward(yawTo(this.pos, this.look) + this.pan);
      this.look.x = this.pos.x + f.x * d;
      this.look.z = this.pos.z + f.z * d;
    }

    this.trauma = Math.max(0, this.trauma - dt * 1.9);
    const shake = this.trauma * this.trauma;
    if (shake > 0.0005) {
      const n = (i: number): number => noise3(this.t * 17, i * 9.7, 3) * shake;
      this.pos.x += n(1) * 0.34;
      this.pos.y += n(2) * 0.34;
      this.look.x += n(3) * 0.3;
      this.look.y += n(4) * 0.3;
    }
    this.focus = Math.hypot(this.pos.x - this.at.x, this.pos.y - this.at.y - 1, this.pos.z - this.at.z);
    // There is somebody at the top of the hill who doesn't care to be out of focus; and anywhere else, it is hard to walk to a place nobody can make out.
    const deep = world.upland ? 4.2 : 2.4;
    this.deep = deep;
    this.soft = this.focus * 0.36;
    if (s && this.tale > 0.001) {
      // Over her head and out along the road, with the sky in the top third and her at the bottom of it.
      const w = smooth(this.tale);
      const far = 9;
      // Never so level that she drops out of the bottom of it.
      const down = Math.atan2(this.pos.y - this.at.y - (world.ending === 'dead' ? 0.3 : 1), Math.max(0.6, Math.hypot(this.pos.x - this.at.x, this.pos.z - this.at.z)));
      const tilt = clamp(Math.max(s.tilt, down - this.fov * 0.0071), -0.1, Math.max(0.3, s.tilt));
      // Nor so far round that she drops out of the side.
      const her = wrap(yawTo(this.pos, this.at) - s.view);
      const v = forward(s.view + Math.sign(her) * Math.max(0, Math.abs(her) - 0.44));
      this.look.x = lerp(this.look.x, this.pos.x + v.x * far, w);
      this.look.y = lerp(this.look.y, this.pos.y - Math.tan(tilt) * far, w);
      this.look.z = lerp(this.look.z, this.pos.z + v.z * far, w);
      this.focus = lerp(this.focus, s.focus, w);
      this.deep = deep + 3.4 * smooth((this.gone - 3) / 4) * w;
      // Whatever else is being looked at, she stays sharp.
      this.soft = Math.min(this.focus * 0.36, 0.85 * Math.hypot(this.pos.x - this.at.x, this.pos.z - this.at.z));
    }
    this.started = true;
  }

  /** Put down somewhere new, with room behind it: looking the way she is, or as near to that as there is room for. */
  open(world: World, h: Hero): void {
    this.gather(world, h.pos);
    const at = { x: h.pos.x, y: h.pos.y + HIGH, z: h.pos.z };
    let most = 0;
    for (const off of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05, 1.4, -1.4, 1.75, -1.75, 2.1, -2.1]) {
      const got = this.reach(world, forward(h.yaw + off), LEVEL, BACK, at);
      if (got > most + 0.5) {
        most = got;
        this.yaw = wrap(h.yaw + off);
      }
      if (most > BACK - 0.4) break;
    }
    this.was = this.yaw;
    this.pitch = LEVEL;
    this.swing = this.aside = this.lift = 0;
    this.started = false;
  }

  /** Whether somebody has hold of it. */
  get held(): boolean {
    return this.idle < 0.3;
  }

  /** The way the picture faces, which is where the player put it unless there was something in the way. */
  get heading(): number {
    return wrap(this.yaw + this.swing);
  }

  /** The least it has to step aside to have room behind her, now and where she will be in a moment. */
  private sidestep(world: World, h: Hero): number {
    const pitch = clamp(this.pitch + this.tip + this.dip, 0, 0.6);
    // A giant wants a good deal more of it than she does.
    const enough = this.tall ? 8.6 : 4.2;
    const step = this.tall ? 0.28 : 0.14;
    const soon = [0.22, 0.45].map((t): Vec3 => ({ x: this.hub.x + h.vel.x * t, y: this.hub.y, z: this.hub.z + h.vel.z * t }));
    const room = (yaw: number): number => {
      const f = forward(yaw);
      let least = this.reach(world, f, pitch, enough, this.hub, step);
      for (const p of soon) if (least > 0.9 && this.solid(world, p.x, p.y, p.z) === NOTHING) least = Math.min(least, this.reach(world, f, pitch, enough, p, step));
      return least;
    };
    const here = room(this.yaw);
    // Right on the edge of something is no place to stand: it wants as much again to either side.
    const edgy = this.tall !== null || this.aside !== 0;
    if (here >= enough && (!edgy || (room(this.yaw + STEP) >= enough && room(this.yaw - STEP) >= enough))) return 0;
    // Down in the dock with a wall at her back there may be nothing for it but to go nearly all the way round.
    const wide = Math.round((this.tall ? 2.2 : (world.country?.open || world.first) && here < 1.4 ? 2.1 : 1.4) / STEP);
    const all: number[] = [];
    for (let i = -wide - 1; i <= wide + 1; i++) all.push(i === 0 ? here : room(this.yaw + i * STEP));
    const snug = (i: number): number => Math.min(all[i + wide] as number, all[i + wide + 1] as number, all[i + wide + 2] as number);
    let best = snug(0);
    let to = 0;
    for (let i = 1; i <= wide; i++)
      for (const s of [1, -1]) {
        // Having started one way, it would rather go on that way.
        const score = snug(i * s) - i * STEP * 1.2 - (this.aside * s < 0 ? 0.9 : 0);
        if (score > best + 0.2) {
          best = score;
          to = i * STEP * s;
        }
      }
    return to;
  }

  /** Where the story would like to be watched from, once there is nobody left to fight. */
  private story(world: World, h: Hero, last: Vec3 | null, dt: number): { yaw: number; view: number; pitch: number; dist: number; side: number; fov: number; tilt: number; tale: number; focus: number } | null {
    const lost = world.ending === 'dead';
    if (world.country?.open) return null;
    if ((!last && !lost) || (world.phase !== 'word' && world.phase !== 'after' && world.phase !== 'over')) return null;
    if (lost || !last) return this.wake(world, h, dt);
    const d = flat(last, h.pos);
    const to = d > 0.6 ? yawTo(h.pos, last) : h.yaw;
    if (this.over === 0) {
      // Whichever side of the two of them there is more room to stand on; failing that, the nearer.
      const room = (o: number): number => this.reach(world, forward(to + 1.05 * o), 0.1) - Math.abs(wrap(to + 1.05 * o - this.yaw)) * 0.35;
      this.over = room(1) >= room(-1) ? 1 : -1;
    }
    // Him on the ground and her standing over him, side on, both in the picture.
    if (world.phase === 'word') return { yaw: wrap(to + (d < 7 ? 1.05 : 0.3) * this.over), view: to, pitch: 0.09, dist: d < 7 ? 3.7 + d * 0.3 : BACK, side: Math.min(1.5, d * 0.42) * this.over, fov: FOV - 4, tilt: 0, tale: 0, focus: 4 };
    this.gone += dt;
    const up = smooth(this.gone / 5.5);
    // Away he goes. After him while he is near, and then along the road he is on.
    // Or he doesn't, and it looks along the empty road without him.
    const quiet = world.ending === 'silent';
    const g = world.road[Math.max(0, world.road.length - 14)] ?? world.gate;
    const town = yawTo(h.pos, g);
    const view = wrap(to + wrap(town - to) * (quiet ? smooth((this.gone - 0.7) / 3) : smooth((this.gone - 3) / 3.5)));
    if (this.round === null) this.round = this.place(world, h, town, [0, 0.2, -0.2, 0.4, -0.4, 0.6, -0.6, 0.8, -0.8]);
    const aside = Math.min(1, Math.abs(this.round) / 0.4);
    return {
      yaw: wrap(view + this.round * smooth(this.gone / 2.2)),
      view,
      pitch: lerp(0.12, this.rise, smooth(this.gone / 3.6)),
      dist: lerp(4.2, 6.8, up),
      side: lerp(SHOULDER * this.over, 0, aside),
      fov: lerp(FOV, FOV - 6, up),
      tilt: lerp(0.05, 0.09, up),
      tale: smooth((this.gone - (quiet ? 1 : 0.5)) / 2),
      focus: quiet ? 24 : clamp(d * 0.55, 6, 24),
    };
  }

  /** Low down beside her, looking up at the people deciding; then over them, and after them, as they go home with it. */
  private wake(world: World, h: Hero, dt: number): { yaw: number; view: number; pitch: number; dist: number; side: number; fov: number; tilt: number; tale: number; focus: number } {
    this.gone += dt;
    const town = yawTo(h.pos, world.road[Math.max(0, world.road.length - 14)] ?? world.gate);
    if (this.over === 0) this.over = wrap(town - this.yaw) > 0 ? 1 : -1;
    // They have left this side of the ring open.
    if (this.round === null) this.round = this.place(world, h, town, [0, 0.2, -0.2, 0.4, -0.4, 0.6, -0.6]);
    const up = smooth((this.gone - WAKE.first - 3.4 * WAKE.line) / 5);
    const away = smooth((this.gone - WAKE.home - 0.4) / 2.6);
    const aside = Math.min(1, Math.abs(this.round) / 0.4);
    return {
      yaw: wrap(town + this.round),
      view: town,
      pitch: lerp(0.07, this.rise, up),
      dist: lerp(4.3, 6.8, up),
      side: lerp(0.5 * this.over, 0, aside),
      fov: lerp(FOV - 4, FOV - 6, up),
      tilt: lerp(0.06, 0.09, away),
      tale: smooth((this.gone - 0.25) / 1.5),
      // On the faces, just the other side of her.
      focus: lerp(Math.hypot(this.pos.x - h.pos.x, this.pos.z - h.pos.z) + 1.8, 24, away),
    };
  }

  /** Straight behind her if there is room there; if there is a wall, as little to one side as will do. */
  private place(world: World, h: Hero, town: number, angles: readonly number[]): number {
    let round = 0;
    let most = 0;
    const was = this.over;
    for (const p of [0.36, 0.46, 0.56])
      for (const a of angles)
        for (const o of [was, -was]) {
          const r = rightOf(town + a);
          const s = SHOULDER * o * (1 - Math.min(1, Math.abs(a) / 0.4));
          const room = this.reach(world, forward(town + a), p, 6.8, { x: h.pos.x + r.x * s, y: h.pos.y + HIGH, z: h.pos.z + r.z * s }) - Math.abs(a) * 1.7 - (p - 0.36) * 9 - (o === was ? 0 : 0.6);
          if (room > most + 0.05) [most, round, this.rise, this.over] = [room, a, p, o];
        }
    return round;
  }

  /** How far back the camera can go at this angle before it meets something. */
  private reach(world: World, f: { x: number; z: number }, pitch: number, most = this.want, from: Vec3 = this.look, step = 0.14): number {
    const p = Math.max(-0.32, pitch);
    const cp = Math.cos(p);
    const sp = Math.sin(p);
    let clear = 0.5;
    for (let d = 0.5; d <= most + 0.001; d += step) {
      // Close to her it can squeeze past a wall. Further back it wants more room, or half of what it sees is wall.
      const what = this.solid(world, from.x - f.x * cp * d, from.y + sp * d, from.z - f.z * cp * d, lerp(0.24, 0.62, clamp((d - 1.6) / 1.8, 0, 1)));
      if (what === WALL) return Math.max(0.9, Math.min(clear, d - 0.24));
      if (what === NOTHING) clear = d;
    }
    return clear > most - step ? most : Math.max(0.9, clear - 0.1);
  }

  /** What there is overhead in the town, which feet know nothing about: the room over the gate, and the roof of the cottage. */
  private under(x: number, y: number, z: number): boolean {
    const { u, v } = toTown(x, z);
    const up = y - SQUARE;
    if (Math.abs(v - GATE.v) < 1 && Math.abs(u) < 2.8 && up > ARCH.high - 0.35 && up < 7) return true;
    return !this.indoors && up < 4.7 && u > ROOM.u0 - 0.8 && u < ROOM.u1 + 0.8 && v > ROOM.v0 - 0.8 && v < ROOM.v1 + 0.8;
  }

  /** The two long stone arms the boats come in between. They stand in the river, where the ground is a long way down. */
  private pier(x: number, y: number, z: number): boolean {
    if (y > SQUARE + 0.35) return false;
    const { u, v } = toTown(x, z);
    if (u < -10.5 || u > quayAt(v) + 0.4) return false;
    return (v > DOCK.v0 - 0.75 && v < DOCK.v0 + 0.22) || (v > DOCK.v1 - 0.22 && v < DOCK.v1 + 0.75);
  }

  /** The wall up the side of the steps. It is only the thickness of itself, with nothing but air the other side of it. */
  private stair(x: number, y: number, z: number): boolean {
    if (y > SQUARE + 0.35) return false;
    const { u, v } = toTown(x, z);
    const inner = DOCK.v0 + DOCK.landing;
    return u > STEPS.u0 - 0.2 && u < STEPS.u1 + 0.2 && v > inner - 0.24 && v < inner + 0.32;
  }

  /** Whether that wall is all there is to be seen of her. */
  private unseen(): boolean {
    const head = this.at.y + 1.4;
    for (let k = 1; k < 24; k++) {
      const t = k / 24;
      if (this.stair(lerp(this.at.x, this.pos.x, t), lerp(head, this.pos.y, t) + 0.15, lerp(this.at.z, this.pos.z, t))) return true;
    }
    return false;
  }

  /** Whether the camera could be here. A wagon or a house it can look through, thanks to the moths, but not from the middle of. */
  private solid(world: World, x: number, y: number, z: number, room = 0.24): typeof NOTHING | typeof WAGON | typeof WALL {
    if (world.first) return y < Math.max(about(hillY, x, z, HILL), STREAM) + 0.28 ? WALL : this.among(x, y, z, room);
    const abroad = world.country?.open === true;
    const ground = abroad ? about(world.ground, x, z) : world.ground(x, z);
    if (y < ground + 0.28) return WALL;
    if (abroad && y < WATER + 0.3) return WALL;
    // Other towns stand on the same square, and haven't got the same things on it.
    if (abroad && !world.upland && (this.under(x, y, z) || this.pier(x, y, z) || this.barred(x, y, z))) return WALL;
    if (abroad && !world.upland && this.stair(x, y, z)) return WAGON;
    // Round the outside runs a wall, and the fire is nowhere to put a camera.
    const d = Math.hypot(x, z);
    // Once the fighting is over it can go by a hand's breadth above.
    if (d > world.radius - 0.1 && d < world.radius + 1.6 && y < ground + (this.round === null ? 1.75 : 1.5) && !(abroad && Math.hypot(x - PLACE.gate.x, z - PLACE.gate.z) < 1.7)) return WALL;
    if (d < this.hot && y < 3.6) return WALL;
    return this.among(x, y, z, room);
  }

  /** On the other side of the water-gate from her, all there is to be seen of anybody is iron. */
  private barred(x: number, y: number, z: number): boolean {
    const { u, v } = toTown(x, z);
    if (y > SQUARE + 1.3 || v < DOCK.v0 - 0.3 || v > DOCK.v1 + 0.3 || Math.abs(u - PORT.u) > 6) return false;
    const line = PORT.u + 0.35;
    return u < line !== toTown(this.hub.x, this.hub.z).u < line;
  }

  /** Whatever there is anywhere near her that it would mind being in the middle of. It is going to ask a great many times. */
  private gather(world: World, at: { x: number; z: number }): void {
    this.close = world.solids.filter((s) => {
      if (s.low || Math.hypot(s.x - at.x, s.z - at.z) > 13.5 + Math.max(s.r, Math.hypot(s.hx, s.hz))) return false;
      // Posts, sheaves and scarecrows are too slight to stop a camera, and the moths see to them.
      // The brazier isn't: nobody wants to look out of the middle of a fire.
      // It can go round behind the scenes, and see through them.
      return !(SCENERY.has(s.id) || (s.id !== 'brazier' && (s.r > 0 ? s.r < 0.6 : !s.blocks && !s.stand)));
    });
  }

  /** And whatever has been put there. */
  private among(x: number, y: number, z: number, room: number): typeof NOTHING | typeof WAGON | typeof WALL {
    let what: typeof NOTHING | typeof WAGON = NOTHING;
    const most = Math.max(room, 0.24);
    for (const s of this.close) {
      if (y > s.y1 + 0.2 || y < s.y0 - 0.2 || wide(s, x, z, most)) continue;
      const through = s.stand || HOUSE.has(s.id);
      if (!over(s, x, z, through || s.r > 0 ? 0.24 : room)) continue;
      if (!through) return WALL;
      what = WAGON;
    }
    return what;
  }
}
