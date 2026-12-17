/**
 * The people of a job, made with the customisable character system (src/client/people): the
 * one who gives it waits by its marker, and the one the player meets at a stop stands there
 * while that stop is the target. They are built only while the player is within SHOW metres and
 * let go of beyond HIDE, so a phone carries one or two extra people at most. They stand idle,
 * turn their head to a player who comes close, and turn to face one who stays in front of them.
 *
 * The mission system says who is wanted (sync); the cast does the rest. Anyone no longer wanted
 * stays where they are until the player has walked away from them, so nobody vanishes in view.
 */
import * as THREE from 'three';
import { Animator } from '../character/animator';
import type { PeopleService, Person } from '../../people';
import type { PersonSpec } from '../../people/person';

export interface CastMember {
  /** Unique within the job, and the speaker's name in the subtitles. */
  name: string;
  /** Where they stand (m, ground plane). */
  x: number;
  z: number;
  /** Facing (radians, 0 = north, clockwise). */
  heading: number;
  spec: PersonSpec;
}

/** Built when the player comes this close (m) ... */
export const SHOW = 120;
/** ... and let go of beyond this, or when no longer wanted and out of view. */
export const HIDE = 150;
/** A player this close has the head turn to them (m). */
const LOOK = 9;
/** A player this close and in front for a moment has the body turn to them (m). */
const FACE = 4.5;
const TURN_SPEED = 2.2;
const MAX_LOOK_YAW = 1.25;

interface Actor {
  member: CastMember;
  wanted: boolean;
  person: Person | null;
  loading: boolean;
  anim: Animator | null;
  position: THREE.Vector3;
  heading: number;
  lookYaw: number;
}

const ZERO = new THREE.Vector3();

export class MissionCast {
  readonly group = new THREE.Group();
  readonly #actors = new Map<string, Actor>();
  /** The people kit failed to load: nobody is built. */
  #broken = false;
  readonly #groundAt: (x: number, z: number, yHint: number) => number | null;

  constructor(
    /** The people service, once it exists (it is registered after gameplay). */
    private readonly people: () => PeopleService | null,
    /** Walkable height under a point, or null before its ground has streamed in. */
    private readonly ground: (x: number, z: number) => number | null,
  ) {
    this.group.name = 'mission-cast';
    this.#groundAt = (x, z) => ground(x, z);
  }

  /** Who should be there now; anyone else leaves once the player is far enough away. */
  sync(wanted: readonly CastMember[]): void {
    const names = new Set(wanted.map((m) => m.name));
    for (const a of this.#actors.values()) a.wanted = names.has(a.member.name);
    for (const m of wanted) {
      const a = this.#actors.get(m.name);
      if (a) a.member = m;
      else this.#actors.set(m.name, { member: m, wanted: true, person: null, loading: false, anim: null, position: new THREE.Vector3(m.x, 0, m.z), heading: m.heading, lookYaw: 0 });
    }
  }

  /** Builds, poses and lets go of people; `dt` in seconds, `player` where the player stands. */
  update(dt: number, player: { x: number; z: number }): void {
    for (const [name, a] of this.#actors) {
      const d = Math.hypot(player.x - a.member.x, player.z - a.member.z);
      if (!a.wanted && (d > HIDE || !a.person)) {
        this.#release(a);
        this.#actors.delete(name);
        continue;
      }
      if (a.person && d > HIDE) {
        this.#release(a);
        continue;
      }
      if (!a.person && !a.loading && d < SHOW) this.#build(a);
      if (a.person && a.anim) this.#pose(a, dt, player, d);
    }
  }

  /** The people standing in the world now, and where (debug and tests). */
  present(): Array<{ name: string; x: number; y: number; z: number; heading: number }> {
    return [...this.#actors.values()]
      .filter((a) => a.person)
      .map((a) => ({ name: a.member.name, x: +a.position.x.toFixed(2), y: +a.position.y.toFixed(2), z: +a.position.z.toFixed(2), heading: +a.heading.toFixed(2) }));
  }

  dispose(): void {
    for (const a of this.#actors.values()) this.#release(a);
    this.#actors.clear();
  }

  #build(a: Actor): void {
    const people = this.people();
    if (!people || this.#broken) return;
    const ground = this.ground(a.member.x, a.member.z);
    // Wait for the ground under them, so nobody stands in the air or under a pavement.
    if (ground === null) return;
    a.loading = true;
    people.factory([a.member.spec.sex]).then(
      (f) => {
        a.loading = false;
        // Let go of before the kit was ready (or replaced by a newer entry of the same name).
        if (this.#actors.get(a.member.name) !== a || a.person) return;
        const person = f.create(a.member.spec);
        a.person = person;
        a.position.set(a.member.x, ground, a.member.z);
        a.heading = a.member.heading;
        a.lookYaw = 0;
        a.anim = new Animator(person.rig);
        a.anim.reset(a.position, a.heading, this.#groundAt);
        this.group.add(person.root);
      },
      () => {
        a.loading = false;
        this.#broken = true;
      },
    );
  }

  #pose(a: Actor, dt: number, player: { x: number; z: number }, d: number): void {
    const person = a.person!, anim = a.anim!;
    // The player's bearing from them, against their body's facing.
    const bearing = Math.atan2(player.x - a.position.x, -(player.z - a.position.z));
    let rel = wrap(bearing - a.heading);
    if (d < FACE && Math.abs(rel) > 0.35) {
      const step = Math.sign(rel) * Math.min(Math.abs(rel), TURN_SPEED * dt);
      a.heading = wrap(a.heading + step);
      rel -= step;
    } else if (d > LOOK * 1.5 && Math.abs(wrap(a.member.heading - a.heading)) > 0.05) {
      // Back to where they stood facing once the player has gone.
      const back = wrap(a.member.heading - a.heading);
      a.heading = wrap(a.heading + Math.sign(back) * Math.min(Math.abs(back), TURN_SPEED * 0.5 * dt));
    }
    const lookTarget = d < LOOK ? THREE.MathUtils.clamp(rel, -MAX_LOOK_YAW, MAX_LOOK_YAW) : 0;
    a.lookYaw += (lookTarget - a.lookYaw) * Math.min(1, dt * 4);
    const pose = anim.update({
      dt, position: a.position, heading: a.heading, velocity: ZERO, grounded: true, swimming: false,
      crouch: 0, lookYaw: a.lookYaw, lookPitch: 0, ground: this.#groundAt,
    });
    person.applyPose(pose);
    person.root.position.set(a.position.x, anim.rootY, a.position.z);
    person.root.rotation.y = -a.heading;
  }

  #release(a: Actor): void {
    if (!a.person) return;
    this.group.remove(a.person.root);
    a.person.dispose();
    a.person = null;
    a.anim = null;
  }
}

function wrap(a: number): number {
  return a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
}
