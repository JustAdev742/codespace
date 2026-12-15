// Renders "plates": real nights, replayed tick for tick with the scripted operator, filmed from
// the game's own cameras by the game's own 3D engine at any frame rate. Nothing here is staged:
// a plate shows what the camera saw on that night at that moment.

import { Sim } from "../../src/sim/sim";
import { OperatorBot } from "../../src/sim/opbot";
import { campaignConfig, skirmishConfig } from "../../src/sim/missions";
import type { SkirmishSettings } from "../../src/sim/maps";
import { operatorView, type OpView } from "../../src/sim/views";
import { getMap } from "../../src/sim/map/build";
import { buildInput, zoomRig, type FeedSurface } from "../../src/client/game/feeds";
import { renderFeedGL } from "../../src/client/render/gl";
import { renderFeed, type FeedInput } from "../../src/client/render/cctv";
import { modelsLoaded, requestCharacters } from "../../src/client/render/characters";
import type { CameraMode } from "../../src/sim/types";

export interface NightSpec {
  mission: string;
  seed: number;
  skill: number;
  difficulty?: string;
  /** a Quick Play night instead of a campaign mission (night events such as storms are on there) */
  quick?: SkirmishSettings;
}

export interface PlateSpec {
  night: NightSpec;
  cam: string;
  /** seconds into the night of the plate's first frame */
  t0: number;
  /** seconds of plate */
  dur: number;
  mode?: CameraMode;
  /** digital zoom (1..3) and where it looks (-1..1), at the start and the end of the plate */
  zoom?: [number, number];
  panX?: [number, number];
  panY?: [number, number];
  /** no title, clock or status on the picture */
  bare?: boolean;
  /** the camera turned a little (radians), start and end: a slow pan across the scene */
  yaw?: [number, number];
  /** false: draw the night as it looked before anyone was tagged (no brackets or labels) */
  tags?: boolean;
}

export const FPS = 30;
export const W = 1920;
export const H = 1080;

const ease = (k: number) => k * k * (3 - 2 * k);
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

class Night {
  sim!: Sim;
  bot!: OperatorBot;
  /** views kept for the last few ticks, per camera */
  private views = new Map<string, OpView>();
  /** the tick each intruder was first tagged */
  tagged = new Map<string, number>();
  constructor(readonly spec: NightSpec) {
    this.reset();
  }
  key() {
    return `${this.spec.mission}/${this.spec.seed}/${this.spec.skill}`;
  }
  reset() {
    const s = this.spec;
    const cfg = s.quick ? skirmishConfig(s.quick, s.seed) : campaignConfig(s.mission, { difficulty: (s.difficulty ?? "operator") as never, unlocks: [], memory: null, seed: s.seed });
    this.sim = new Sim(cfg);
    this.bot = new OperatorBot(this.sim, s.skill);
    this.views.clear();
    this.tagged.clear();
  }
  tick() {
    return Math.round(this.sim.t * 10);
  }
  /** what the desk would see on this camera now, had it been on the wall */
  viewOf(cam: string): OpView {
    const sim = this.sim;
    const saved = sim.op.viewing;
    sim.op.viewing = saved.includes(cam) ? saved : [...saved, cam];
    try {
      return operatorView(sim);
    } finally {
      sim.op.viewing = saved;
    }
  }
  /** steps the night until tick n has been reached, keeping each camera's view at n-1 and n */
  reach(n: number, cam: string) {
    if (this.tick() > n) this.reset();
    while (this.tick() < n) {
      // a finished night stops its clock: hold its last picture
      if (this.sim.outcome) {
        n = this.tick();
        break;
      }
      if (this.tick() >= n - 1) this.views.set(`${cam}@${this.tick()}`, this.viewOf(cam));
      if (!this.sim.outcome) this.bot.tick();
      this.sim.step();
      for (const a of this.sim.actors) if (a.kind === "criminal" && a.tagged && !this.tagged.has(a.id)) this.tagged.set(a.id, this.tick());
    }
    if (!this.views.has(`${cam}@${n}`)) this.views.set(`${cam}@${n}`, this.viewOf(cam));
    if (!this.views.has(`${cam}@${n - 1}`)) this.views.set(`${cam}@${n - 1}`, this.views.get(`${cam}@${n}`)!);
    for (const k of this.views.keys()) {
      const at = +k.split("@")[1];
      if (at < n - 1) this.views.delete(k);
    }
    return { cur: this.views.get(`${cam}@${n}`)!, prev: this.views.get(`${cam}@${n - 1}`)! };
  }
}

const nights = new Map<string, Night>();
function nightFor(spec: NightSpec) {
  const k = JSON.stringify(spec);
  let n = nights.get(k);
  if (!n) nights.set(k, (n = new Night(spec)));
  return n;
}

const feed = document.createElement("canvas");
feed.width = W;
feed.height = H;
const fctx = feed.getContext("2d")!;

/** The picture of a plate at a time (seconds from the plate's start), drawn into the feed canvas at w x h. */
export function drawPlate(p: PlateSpec, at: number, w = W, h = H): HTMLCanvasElement {
  if (!Number.isFinite(p.t0)) p = { ...p, t0: 1, dur: p.dur ?? 0 };
  if (feed.width !== w || feed.height !== h) {
    feed.width = w;
    feed.height = h;
  }
  const night = nightFor(p.night);
  const T = p.t0 + at;
  const n = Math.floor(T * 10 + 1e-6);
  const { cur, prev } = night.reach(n, p.cam);
  const nowMs = T * 1000;
  const surface: FeedSurface = { canvas: feed, feed: p.cam, large: true, hover: null, hits: [], lastDraw: 0, switchedAt: 0 };
  const input = buildInput(p.cam, { view: cur, at: n * 100 }, { view: prev, at: (n - 1) * 100 }, nowMs, surface, { fps: 30, crt: false, reducedMotion: true, lite: false }) as FeedInput;
  const k = p.dur > 0 ? ease(Math.max(0, Math.min(1, at / p.dur))) : 0;
  const z = p.zoom ? lerp(p.zoom[0], p.zoom[1], k) : 1;
  const px = p.panX ? lerp(p.panX[0], p.panX[1], k) : 0;
  const py = p.panY ? lerp(p.panY[0], p.panY[1], k) : 0;
  let cam = input.cam;
  if (p.yaw) cam = { ...cam, yaw: cam.yaw + lerp(p.yaw[0], p.yaw[1], k) };
  if (z > 1.001) cam = zoomRig(cam, z, px, py, w / h);
  input.cam = cam;
  input.zoom = 1;
  if (p.mode) input.mode = p.mode;
  input.bare = !!p.bare;
  for (const a of input.actors) {
    const tt = night.tagged.get(a.id);
    if (a.tagged && tt !== undefined) a.tagAge = Math.max(0, T - tt / 10);
    if (p.tags === false) {
      a.tagged = false;
      a.label = "";
      a.tagAge = undefined;
    }
  }
  // the picture is laid out as the main monitor's 960 x 540, scaled to the plate
  const sc = w / 960;
  fctx.setTransform(sc, 0, 0, sc, 0, 0);
  if (!renderFeedGL(fctx, getMap(), 960, h / sc, input)) renderFeed(fctx, 960, h / sc, input);
  fctx.setTransform(1, 0, 0, 1, 0, 0);
  return feed;
}

/** The engine's models arrive over the network: draw once, then wait for all of them. */
export async function warmUp() {
  requestCharacters("/");
  for (let i = 0; i < 200 && modelsLoaded() < 8; i++) await new Promise((r) => setTimeout(r, 50));
  return modelsLoaded();
}

/** A night's director's log, for choosing shots: where every intruder is, every second, and which cameras see them. */
export function survey(spec: NightSpec) {
  const night = new Night(spec);
  const sim = night.sim;
  const out: { t: number; who: string; f: number; x: number; y: number; act: string; cams: string[]; tagged: boolean; loot: number }[] = [];
  const looped = (id: string) => !!sim.cams[sim.map.cameraById.get(id)!.index]?.looped;
  while (!sim.outcome && sim.t < sim.cfg.duration) {
    night.bot.tick();
    sim.step();
    if (night.tick() % 10) continue;
    for (const a of sim.actors) {
      if (a.kind !== "criminal" && a.kind !== "police") continue;
      if (a.status !== "active") continue;
      const cams = sim.map.cameras.filter((c) => sim.cams[c.index]?.sees?.includes(a.id) && !looped(c.id)).map((c) => c.id);
      out.push({ t: sim.t, who: a.kind === "police" ? "police:" + a.id : a.name, f: a.f, x: a.x, y: a.y, act: a.action?.type ?? "", cams, tagged: a.tagged, loot: a.loot });
    }
  }
  return out;
}
