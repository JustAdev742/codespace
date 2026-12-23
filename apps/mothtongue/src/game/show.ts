// Everything a world looks like. It reads the simulation and never writes to it.

import * as THREE from 'three';
import { FolkActor, HeroActor } from '../render/act.ts';
import { night, paint } from '../render/paint.ts';
import { Print } from '../render/post.ts';
import { FieldSet, SHADE_LAYER } from '../render/set.ts';
import { Told } from '../render/told.ts';
import type { Made, Puppet } from '../sculpt/jobs.ts';
import type { ThingName } from '../sculpt/things.ts';
import type { SimEvent, World } from '../sim/types.ts';
import { lerp, wrap } from '../sim/vec.ts';
import type { Eye } from './camera.ts';

export interface Cast {
  things: Record<ThingName, Made>;
  hero: Puppet & { seam?: readonly (readonly [number, number, number])[] };
  folk: Puppet[];
}

interface Track {
  x: number;
  y: number;
  z: number;
  yaw: number;
  px: number;
  py: number;
  pz: number;
  pyaw: number;
}

const track = (p: { x: number; y: number; z: number }, yaw: number): Track => ({ x: p.x, y: p.y, z: p.z, yaw, px: p.x, py: p.y, pz: p.z, pyaw: yaw });
const follow = (t: Track, p: { x: number; y: number; z: number }, yaw: number): void => {
  t.px = t.x;
  t.py = t.y;
  t.pz = t.z;
  t.pyaw = t.yaw;
  t.x = p.x;
  t.y = p.y;
  t.z = p.z;
  t.yaw = yaw;
  // Things that jump further than anyone can run have been moved, not moving.
  if (Math.hypot(t.x - t.px, t.z - t.pz) > 2) {
    t.px = t.x;
    t.py = t.y;
    t.pz = t.z;
    t.pyaw = t.yaw;
  }
};

export class Show {
  readonly r: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly cam = new THREE.PerspectiveCamera(52, 16 / 9, 0.1, 500);
  readonly print: Print;
  readonly set: FieldSet;
  readonly heroes: HeroActor[] = [];
  readonly folk: FolkActor[] = [];
  readonly told: Told[] = [];
  private readonly heroTrack: Track[] = [];
  private readonly folkTrack: Track[] = [];
  /** Draw calls and triangles in the last picture, shadows and all. */
  stats = { calls: 0, triangles: 0 };
  private readonly wind = new THREE.Vector3();

  constructor(r: THREE.WebGLRenderer, cast: Cast, w: number, h: number, samples = 4) {
    this.r = r;
    r.toneMapping = THREE.NoToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.info.autoReset = false;
    this.print = new Print(r, w, h, samples);
    this.print.uniforms.uStuff.value = night.uStuff.value;
    this.cam.aspect = w / h;
    this.set = new FieldSet(cast.things);
    this.scene.add(this.set.group);
    const clay = paint({ key: 'puppet' });
    const she = new HeroActor(cast.hero, clay, SHADE_LAYER);
    this.heroes.push(she);
    this.told.push(new Told(cast.hero, she.body, SHADE_LAYER));
    this.scene.add(...this.told.map((t) => t.group));
    cast.folk.forEach((p, i) => this.folk.push(new FolkActor(p, clay, i, SHADE_LAYER)));
    for (const a of [...this.heroes, ...this.folk]) this.scene.add(...a.body.parts);
  }

  resize(w: number, h: number): void {
    this.print.resize(w, h);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
  }

  /** A new night. */
  begin(world: World): void {
    this.heroTrack.length = 0;
    this.folkTrack.length = 0;
    world.heroes.forEach((h, i) => {
      this.heroTrack[i] = track(h.pos, h.yaw);
      this.heroes[i]?.body.reset();
    });
    this.folk.forEach((f) => f.body.reset());
  }

  /** Called after every step of the simulation. */
  stepped(world: World): void {
    world.heroes.forEach((h, i) => {
      const t = this.heroTrack[i];
      if (t) follow(t, h.pos, h.yaw);
      else this.heroTrack[i] = track(h.pos, h.yaw);
    });
    for (const p of world.people) {
      const t = this.folkTrack[p.id];
      if (t) follow(t, p.pos, p.yaw);
      else this.folkTrack[p.id] = track(p.pos, p.yaw);
    }
  }

  event(world: World, e: SimEvent): void {
    this.set.on(e);
    world.heroes.forEach((h, i) => this.told[i]?.event(world, h, e));
    if (e.type === 'say') {
      const loud = e.how === 'shout' ? 1 : e.how === 'mutter' ? 0.25 : 0.55;
      if (e.how === 'hero') this.heroes[-1 - e.who]?.face.say(e.text, loud);
      else this.folk[e.who]?.face.say(e.text, loud);
    } else if (e.type === 'pose') {
      const a = this.heroes[e.hero];
      if (a) a.aimFor = e.cry;
    }
  }

  /** Where the hero is between two steps. */
  heroAt(i: number, alpha: number, out: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
    const t = this.heroTrack[i] as Track;
    out.x = lerp(t.px, t.x, alpha);
    out.y = lerp(t.py, t.y, alpha);
    out.z = lerp(t.pz, t.z, alpha);
    return out;
  }

  /** Poses everybody. `dt` is real time; the world's own pace is applied where it belongs. */
  animate(world: World, dt: number, alpha: number): void {
    night.uTime.value += dt;
    night.uBoil.value = Math.floor(night.uTime.value * 8);
    this.print.uniforms.uTime.value = night.uTime.value;
    const slow = dt * world.pace;
    const at = { x: 0, y: 0, z: 0 };
    this.wind.copy(night.uWind.value);
    world.heroes.forEach((h, i) => {
      const a = this.heroes[i];
      const t = this.heroTrack[i];
      if (!a || !t) return;
      this.heroAt(i, alpha, at);
      a.update(world, h, at, t.pyaw + wrap(t.yaw - t.pyaw) * alpha, dt, this.wind);
      const told = this.told[i];
      if (told) {
        told.view = h.view;
        told.update(world, h, slow, dt);
        a.body.mesh.visible = a.body.shade.visible = told.hidden < 0.5;
        const l = this.set.herLight;
        l.position.copy(told.light.pos);
        l.color.copy(told.light.color);
        l.intensity = told.light.power * 13;
      }
    });
    for (const f of this.folk) {
      const p = world.people.find((q) => q.id === f.id);
      const t = this.folkTrack[f.id];
      const here = p !== undefined && t !== undefined && p.state !== 'gone';
      if (!here) {
        f.body.show(false, 0);
        continue;
      }
      at.x = lerp(t.px, t.x, alpha);
      at.y = lerp(t.py, t.y, alpha);
      at.z = lerp(t.pz, t.z, alpha);
      f.body.shade.visible = true;
      f.update(world, p, at, t.pyaw + wrap(t.yaw - t.pyaw) * alpha, slow, this.wind);
    }
    this.set.update(world, dt, new THREE.Vector3());
  }

  draw(eye: Eye): void {
    const c = this.cam;
    c.position.set(eye.pos.x, eye.pos.y, eye.pos.z);
    c.lookAt(eye.look.x, eye.look.y, eye.look.z);
    if (Math.abs(c.fov - eye.fov) > 0.01) {
      c.fov = eye.fov;
      c.updateProjectionMatrix();
    }
    this.print.uniforms.uFocus.value = eye.focus;
    night.uPixel.value = (2 * Math.tan((c.fov * Math.PI) / 360)) / this.print.target.height;
    for (const f of this.folk) if (f.body.shade.visible) f.body.show(true, f.body.pos.distanceTo(c.position));
    this.r.info.reset();
    this.r.setRenderTarget(this.print.target);
    this.r.clear();
    this.r.render(this.scene, c);
    this.stats.calls = this.r.info.render.calls;
    this.stats.triangles = this.r.info.render.triangles;
    this.print.print(c);
  }
}
