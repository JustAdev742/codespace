// What comes out when somebody asks her where she is from. It is a moth: the first anybody has seen of it. It goes
// across the river with them, because everybody is going across the river, and the goat takes an interest.
//
// And what comes out when they have all got it wrong, and she opens her mouth to say how it went.

import * as THREE from 'three';
import { onDeck, type First } from '../sim/first.ts';
import { FERRY, STREAM } from '../sim/hill.ts';
import type { World } from '../sim/types.ts';
import { clamp, lerp, smooth } from '../sim/vec.ts';
import { noise3 } from './noise.ts';
import { night } from './paint.ts';
import { Rig } from './rig.ts';
import { GOLD_LAYER } from './set.ts';
import { Embroidery, Pattern } from './stitch.ts';
import { mothPattern } from './title.ts';
import { Trail } from './trail.ts';

const V = THREE.Vector3;
/** When it gets its feet out past her teeth, when it has the rest of itself out, and when it is off. */
const OUT = [0.5, 1.0, 1.28] as const;
/** How long after she has said that it isn't so she tries to say what is; and when that gets to what they are all looking at, and when it has eaten as much as it wants. */
const SWEARS = 2.6;
const LANDS = 3.75;
const FULL = 5.5;
/** When he notices, and when it has had enough of being noticed. */
const SEEN = 7.6;
const HAD = 12.4;

export class Word {
  readonly group = new THREE.Group();
  readonly moth: Embroidery;
  private readonly body = new Rig([[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
  private readonly trail = new Trail();
  private readonly at = new V();
  private readonly was = new V();
  private readonly vel = new V();
  private readonly to = new V();
  private readonly out = new V();
  private there = 0;
  private t = 0;
  /** Seconds since it was said. */
  private age = -1;

  constructor() {
    const p = new Pattern();
    mothPattern(p, 1);
    this.moth = new Embroidery(p, this.body.skeleton, GOLD_LAYER, { shadow: false });
    this.moth.shade.visible = false;
    this.moth.fly.value = 0.2;
    this.moth.thread.layers.set(GOLD_LAYER);
    this.moth.cloth.layers.set(GOLD_LAYER);
    this.group.add(this.moth.group, this.trail.group);
    this.group.visible = false;
  }

  begin(): void {
    this.age = -1;
    this.there = 0;
    this.group.visible = false;
    this.moth.clear();
    this.trail.clear();
  }

  /** `mouth` is where it is said from, and `ahead` which way that is facing. `cloth` is whatever has got it wrong, if anything has: where, and which way that faces. */
  update(world: World, dt: number, mouth: THREE.Vector3, ahead: THREE.Vector3, cam: THREE.PerspectiveCamera, cloth: { at: THREE.Vector3; face: THREE.Vector3 } | null = null): void {
    const f = world.first;
    const fire = world.country?.camp?.fire;
    const swears = fire?.stage === 'swear' ? fire.t - SWEARS : -1;
    if (!f && this.age > FULL + 2.4) this.begin();
    if (f ? f.uttered === null || f.part === 'ashore' || f.part === 'away' : !cloth || (swears < 0 && this.age < 0)) {
      if (this.group.visible) this.begin();
      return;
    }
    this.t += dt;
    const age = f ? f.clock - (f.uttered as number) : swears >= 0 ? swears : this.age + dt;
    const first = this.age < 0;
    this.age = age;
    const on = age > OUT[0] && (f ? !(f.part === 'overboard' && f.t > 3.4) : age < FULL + 1.6);
    this.group.visible = on || this.there > 0.02;
    if (!this.group.visible) return;
    // Eating.
    const sat = !f && cloth ? smooth((age - LANDS) / 0.25) * (1 - smooth((age - FULL) / 0.3)) : 0;
    if (f) this.wants(f, age, mouth, ahead);
    else if (cloth) this.eats(age, mouth, ahead, cloth);
    if (first || !on || age < OUT[1]) this.at.copy(this.to);
    this.was.copy(this.at);
    // It never flies straight at anything.
    const w = 0.16 * smooth((age - OUT[1]) / 1.4) * (1 - sat);
    this.to.x += w * noise3(this.t * 1.7, 3, 1);
    this.to.y += w * 1.4 * noise3(this.t * 2.1, 7, 5);
    this.to.z += w * noise3(this.t * 1.6, 11, 9);
    this.at.lerp(this.to, 1 - Math.exp(-dt * (age < OUT[2] + 0.4 ? 9 : f ? 3.2 : 7)));
    if (dt > 0) this.vel.lerp(this.was.sub(this.at).divideScalar(-dt), 1 - Math.exp(-dt * 6));
    this.there += ((on ? 1 : 0) - this.there) * (1 - Math.exp(-dt * (on ? 9 : 5)));

    const e = cam.position;
    const far = e.distanceTo(this.at);
    // It has to have fitted. After that it is as big as it likes.
    const size = lerp(0.045, lerp(0.095, 0.34, smooth((age - OUT[2]) / 2.4)), smooth((age - OUT[0]) / 0.7)) * clamp(far / 8, 1, 2) * this.there;
    const flying = smooth((age - OUT[1]) / 0.3) * (1 - 0.94 * sat);
    const beat = lerp(1.32 - 0.2 * Math.sin(this.t * 9) ** 2, 0.62 + 0.62 * Math.sin(this.t * 25), flying);
    const turn = Math.atan2(e.x - this.at.x, e.z - this.at.z);
    const right = new V().setFromMatrixColumn(cam.matrixWorld, 0);
    const lean = clamp(this.vel.dot(right) * 0.09, -0.7, 0.7);
    const base = this.body.at(0);
    base
      .makeRotationFromEuler(new THREE.Euler(lerp(0.5, 0.12, flying), turn - lean * 0.5, -lean + 0.14 * Math.sin(this.t * 3.1), 'YXZ'))
      .scale(new V(size, size, size))
      .setPosition(this.at.x, this.at.y + 0.03 * Math.sin(this.t * 12.5) * flying, this.at.z);
    for (const [i, s] of [[1, 1], [2, -1]] as const) this.body.at(i).copy(base).multiply(new THREE.Matrix4().makeRotationY(-s * beat));
    this.moth.glow.value = 0.9 + 0.35 * flying;
    this.moth.update(dt, on ? 1 : 0, 14, 5);
    // Nothing trails across anybody's face, hers or whoever's this is. It only starts to once it is well past them both.
    const clear = smooth((far - 2.3) / 1.2) * smooth((age - OUT[2]) / 1.1);
    this.trail.update(dt, this.at, flying * smooth(this.there) * clear, size * 0.8);
    // It lights up the inside of her hood a little on the way out, though.
    if (clear < 1) night.uMoth.value.set(this.at.x, this.at.y, this.at.z, flying * smooth(this.there) * lerp(0.12, 0.9, clear));
  }

  /** Up to where they have got it wrong, and into it. */
  private eats(age: number, mouth: THREE.Vector3, ahead: THREE.Vector3, cloth: { at: THREE.Vector3; face: THREE.Vector3 }): void {
    const { to } = this;
    if (age < OUT[2]) {
      this.out.copy(ahead);
      to.copy(mouth).addScaledVector(ahead, lerp(-0.015, 0.05, smooth((age - OUT[0]) / (OUT[1] - OUT[0]))) + 0.13 * smooth((age - OUT[1]) / 0.28));
      to.y -= lerp(0.034, 0.058, smooth((age - OUT[0]) / 0.4)) * (1 - 0.4 * smooth((age - OUT[1]) / 0.28));
      return;
    }
    // Round in front of it, to see which bit; and then on.
    const k = smooth((age - OUT[2]) / (LANDS - OUT[2]));
    const near = this.was.copy(cloth.at).addScaledVector(cloth.face, 0.04 + 0.5 * (1 - smooth((age - LANDS + 0.55) / 0.55)));
    to.copy(mouth).addScaledVector(this.out, 0.18 + 0.5 * Math.min(1, age - OUT[2]));
    to.lerp(near, k);
    to.y += 0.35 * Math.sin(Math.PI * k);
    if (age > LANDS && age < FULL) {
      // It works its way along.
      to.x += 0.07 * Math.sin(this.t * 1.9) * -cloth.face.z;
      to.z += 0.07 * Math.sin(this.t * 1.9) * cloth.face.x;
      to.y += 0.06 * Math.sin(this.t * 2.7);
    } else if (age > FULL) {
      const off = age - FULL;
      to.addScaledVector(cloth.face, 0.9 * off);
      to.y += 1.7 * off * off;
    }
  }

  /** Where it is trying to be. */
  private wants(f: First, age: number, mouth: THREE.Vector3, ahead: THREE.Vector3): void {
    const { to } = this;
    if (age < OUT[2]) {
      // It climbs out over her lip, and stops there to see where it is.
      this.out.copy(ahead);
      to.copy(mouth).addScaledVector(ahead, lerp(-0.015, 0.05, smooth((age - OUT[0]) / (OUT[1] - OUT[0]))) + 0.13 * smooth((age - OUT[1]) / 0.28));
      to.y -= lerp(0.034, 0.058, smooth((age - OUT[0]) / 0.4)) * (1 - 0.4 * smooth((age - OUT[1]) / 0.28));
      return;
    }
    const s = this.t * 0.9;
    const crossing = f.part === 'crossing';
    if (f.part === 'overboard') {
      // Off, to wherever it is that they go.
      to.set(f.ferry.x - 6 - f.t * 3.4, STREAM + 2.6 + f.t * 1.7, f.ferry.z - 5 - f.t * 2.2);
      return;
    }
    const round = age - OUT[2];
    if (!crossing && round < 1.5) {
      // Straight out, under everybody's nose, and only then up.
      to.copy(mouth).addScaledVector(this.out, 0.18 + 1.6 * round);
      to.y += -0.034 + 0.85 * Math.max(0, round - 0.3);
      return;
    }
    // Over the ferry, waiting to be off, like anybody else.
    const mid = onDeck(f.ferry, 0.55 * Math.sin(s), 0.9 * Math.cos(s * 0.7));
    to.set(mid.x, mid.y + 2.35 + 0.25 * Math.sin(s * 1.3), mid.z);
    if (!crossing || f.t < SEEN) return;
    // Down to have a look at him; and out over the side, which is where he goes to have a look at it.
    const k = smooth((f.t - SEEN) / 1.8);
    const lead = smooth((f.t - 10) / 2.4);
    const nose = onDeck(f.ferry, lerp(0.35, FERRY.hx + 0.5, lead), 0.35 + 0.25 * Math.sin(s * 2));
    to.lerp(this.was.set(nose.x, nose.y + lerp(1.18, 1.75, lead) + 0.1 * Math.sin(s * 5), nose.z), k);
    if (f.t > HAD) to.y += 0.5 * smooth((f.t - HAD) / 2);
  }
}
