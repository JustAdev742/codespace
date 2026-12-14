// The title screen's monitor: a real night at the branch, played out by the
// crew AI against the scripted operator while the menu is open. A director
// cuts between the building's cameras to whichever one has the action, the
// way a tired operator would, and the strip under the picture carries the
// latest line from the event log. Nothing here is recorded or staged: every
// visit shows a different job.

import { useEffect, useRef, useState } from "react";
import { Sim } from "../../sim/sim";
import { OperatorBot } from "../../sim/opbot";
import type { MatchConfig } from "../../sim/config";
import { campaignConfig, MISSIONS } from "../../sim/missions";
import { DEFAULT_MAP, MAP_LIST, DEFAULT_SKIRMISH, type MapInfo } from "../../sim/maps";
import { hasMap, setActiveMap } from "../../sim/map/build";
import { buildSkirmish, skirmishReady } from "./skirmish";
import { crewLabel, operatorView, type OpView } from "../../sim/views";
import { feedSees } from "../../sim/detection";
import { TICK_HZ } from "../../sim/types";
import { cameraRig, renderFeed, type FeedActor, type FeedInput } from "../render/cctv";
import { renderFeedGL } from "../render/gl";

/** nights the demo draws from in the original bank: enough crew and systems in play to be worth watching */
const NIGHTS = ["adaptive-crew", "maximum-security", "false-signals", "power-failure"];

/** Buildings the title screen can show: any with a night to play there that the simulation can build. */
export function demoBuildings(): MapInfo[] {
  const ok = MAP_LIST.filter((m) => hasMap(m.id) && (m.id === DEFAULT_MAP || skirmishReady() || MISSIONS.some((x) => x.mapId === m.id && x.crew.length >= 3)));
  return ok.length ? ok : MAP_LIST.slice(0, 1);
}

/** A different building each visit. */
export function pickBuilding(random: () => number = Math.random): MapInfo {
  const list = demoBuildings();
  return list[Math.floor(random() * list.length)] ?? MAP_LIST[0];
}

/** The night shown in a building: a campaign night played there, or a skirmish when it has none. */
function demoConfig(mapId: string, n: number, seed: number): MatchConfig {
  const p = { difficulty: "operator" as const, unlocks: [], memory: null, seed };
  // the building is named outright: a config without one would play whichever building was drawn last
  const bank = () => ({ ...campaignConfig(NIGHTS[(seed + n) % NIGHTS.length], p), mapId: DEFAULT_MAP });
  if (mapId === DEFAULT_MAP) return bank();
  const here = MISSIONS.filter((m) => m.mapId === mapId && m.crew.length >= 3);
  if (here.length) return { ...campaignConfig(here[(seed + n) % here.length].id, p), mapId };
  const cfg = buildSkirmish({ ...DEFAULT_SKIRMISH, mapId, crewSize: 4, events: true }, seed);
  return cfg ? { ...cfg, mapId } : bank();
}
const HOLD_MIN = 3.6;
const TOUR_EVERY = 7;

interface Pos {
  x: number;
  y: number;
  facing: number;
}

/** The night behind the title screen and the director choosing its camera. Exported for tests. */
export class AttractDemo {
  sim!: Sim;
  bot!: OperatorBot;
  view!: OpView;
  cam = "";
  /** how many times the picture has changed camera */
  cuts = 0;
  cutAt = -99;
  emptySince = 0;
  tourI = 0;
  endedAt = -1;
  line = "";
  private cursor = 0;
  private prev = new Map<string, Pos>();
  private cur = new Map<string, Pos>();
  private tickAt = 0;
  private acc = 0;

  /** `fixedSeed` pins the night for tests; the title screen leaves it out and gets a different job every visit. `mapId` is the building (the original bank by default). */
  constructor(
    private n: number,
    private fixedSeed?: number,
    readonly mapId: string = DEFAULT_MAP,
  ) {
    this.start();
  }

  private start() {
    const seed = (this.fixedSeed ?? Date.now() % 100000) + this.n * 7919;
    this.sim = new Sim(demoConfig(this.mapId, this.n, seed));
    this.bot = new OperatorBot(this.sim, 0.42, seed + 1);
    // skip the quiet minute before the crew comes in
    for (let i = 0; i < 900 && !this.sim.criminals().some((a) => a.status === "active"); i++) this.step();
    this.cursor = 0;
    if (!this.sim.map.cameraById.has(this.cam)) this.cam = this.sim.map.showcase[0] ?? this.sim.map.cameras[0].id;
    this.view = operatorView(this.sim, 0);
    if (this.view.events.length) this.cursor = this.view.events[this.view.events.length - 1].id;
    this.line = "";
    this.endedAt = -1;
    this.cutAt = -99;
    this.snapshot();
    this.prev = this.cur;
    this.direct(true);
  }

  private step() {
    this.bot.tick();
    this.sim.step();
  }

  private snapshot() {
    this.prev = this.cur;
    this.cur = new Map();
    for (const a of this.sim.actors) this.cur.set(a.id, { x: a.x, y: a.y, facing: a.facing });
    this.tickAt = performance.now();
  }

  /** Advance real time; returns true when the building changed. */
  advance(dt: number): boolean {
    if (this.endedAt >= 0) {
      // hold on the last picture for a moment, then a new night
      if (performance.now() - this.endedAt > 7000) {
        this.n++;
        this.start();
        return true;
      }
      return false;
    }
    this.acc += Math.min(0.25, dt);
    let stepped = false;
    while (this.acc >= 1 / TICK_HZ) {
      this.acc -= 1 / TICK_HZ;
      this.step();
      stepped = true;
      if (this.sim.outcome) break;
    }
    if (!stepped) return false;
    this.snapshot();
    this.view = operatorView(this.sim, this.cursor);
    const ev = this.view.events;
    if (ev.length) {
      this.cursor = ev[ev.length - 1].id;
      // the log line under the picture: the newest thing that is more than routine motion
      for (let i = ev.length - 1; i >= 0; i--)
        if (ev[i].cat !== "motion") {
          this.line = ev[i].text;
          break;
        }
    }
    if (this.sim.outcome) {
      this.endedAt = performance.now();
      return true;
    }
    this.direct(false);
    return true;
  }

  private usable(id: string): boolean {
    const c = this.view.cams.find((x) => x.id === id);
    return !!c && (c.status === "ok" || c.status === "interference") && !c.frozen;
  }

  /** How much is going on in front of a camera. */
  private score(id: string): number {
    if (!this.usable(id)) return 0;
    const cam = this.sim.map.cameraById.get(id)!;
    const yaw = this.sim.cams[cam.index].yaw;
    const half = ((cam.def.fov / 2) * Math.PI) / 180;
    let s = 0;
    for (const aid of feedSees(this.sim, id)) {
      const a = this.sim.actorById.get(aid);
      if (!a || a.status !== "active") continue;
      // someone at the edge of the cone, under the lens or far down the room makes a poor picture
      let off = Math.atan2(a.y - cam.y, a.x - cam.x) - yaw;
      while (off > Math.PI) off -= 2 * Math.PI;
      while (off < -Math.PI) off += 2 * Math.PI;
      const d = Math.hypot(a.x - cam.x, a.y - cam.y);
      const edge = Math.min(1, Math.abs(off) / half);
      const framing = (1 - 0.75 * edge * edge) * (d < 2.2 ? 0.25 : d > cam.def.range * 0.8 ? 0.6 : 1);
      let w = 0.3;
      if (a.kind === "criminal") w = 3 + (a.action ? 2 : 0) + (a.loot ? 1 : 0);
      else if (a.kind === "police") w = 2.5;
      else if (a.kind !== "robot") w = 0.6;
      s += w * framing;
    }
    return s;
  }

  private direct(force: boolean) {
    const TOUR = this.sim.map.showcase;
    const t = this.sim.t;
    const here = this.score(this.cam);
    if (here >= 2) this.emptySince = t;
    const held = t - this.cutAt;
    if (!force && held < HOLD_MIN) return;
    let best = this.cam;
    let bs = here;
    for (const c of this.sim.map.cameras) {
      const s = this.score(c.id);
      // staying put is worth something: a cut needs a clearly better picture
      if (s > bs + 1.5) {
        bs = s;
        best = c.id;
      }
    }
    if (best !== this.cam) return this.cut(best);
    // nobody in front of this camera for a while: move on round the building
    const stale = here < 2 && t - this.emptySince > 2.5;
    if (force || (stale && held >= TOUR_EVERY) || !this.usable(this.cam)) {
      for (let k = 0; k < TOUR.length; k++) {
        this.tourI = (this.tourI + 1) % TOUR.length;
        if (this.usable(TOUR[this.tourI]) && TOUR[this.tourI] !== this.cam) return this.cut(TOUR[this.tourI]);
      }
    }
  }

  private cut(id: string) {
    this.cam = id;
    this.cuts++;
    this.cutAt = this.sim.t;
    this.emptySince = this.sim.t;
    this.switchedAt = performance.now();
  }
  switchedAt = 0;

  /** The people in front of the current camera, placed between the last two ticks. */
  actors(now: number): FeedActor[] {
    const k = Math.max(0, Math.min(1, (now - this.tickAt) / (1000 / TICK_HZ)));
    const out: FeedActor[] = [];
    for (const aid of feedSees(this.sim, this.cam)) {
      const a = this.sim.actorById.get(aid);
      if (!a || (a.status !== "active" && a.status !== "apprehended")) continue;
      const p = this.prev.get(aid);
      const c = this.cur.get(aid) ?? a;
      const near = p && Math.hypot(p.x - c.x, p.y - c.y) < 3;
      let facing = c.facing;
      if (near) {
        let d = c.facing - p.facing;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        facing = p.facing + d * k;
      }
      const tagged = a.kind === "criminal" && a.tagged;
      out.push({
        id: a.id,
        kind: a.kind === "robot" ? "robot" : a.kind === "police" ? "police" : "person",
        look: a.look,
        f: a.f,
        x: near ? p.x + (c.x - p.x) * k : c.x,
        y: near ? p.y + (c.y - p.y) * k : c.y,
        facing,
        moving: a.speed > 0.05,
        running: a.speed > 2,
        flashlight: a.flashlight,
        tagged,
        label: tagged ? crewLabel(this.sim, a.id) : "",
        busy: a.action ? a.action.type : null,
        loot: a.loot,
        crouch: a.kind === "criminal" && (a.move === "sneak" || a.move === "crawl" || a.action?.type === "hide"),
      });
    }
    return out;
  }
}

/**
 * The live picture. As a `backdrop` it fills whatever holds it, at a resolution capped for a
 * full-screen canvas, and leaves the camera's name and clock off the picture: they are shown
 * in the strip instead, where the title screen can place them.
 */
export function AttractMonitor({ crt, reducedMotion, building, backdrop = false }: { crt: boolean; reducedMotion: boolean; building?: MapInfo; backdrop?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [line, setLine] = useState("");
  const [camName, setCamName] = useState("");
  const [clock, setClock] = useState("");
  const mapId = building?.id ?? DEFAULT_MAP;
  useEffect(() => {
    const demo = new AttractDemo(0, undefined, mapId);
    let raf = 0;
    let last = performance.now();
    let drawn = 0;
    let shown = "";
    let shownCam = "";
    let shownClock = "";
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      // a hidden tab stops the animation; don't replay the gap when it comes back
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      demo.advance(dt);
      if (demo.line !== shown) {
        shown = demo.line;
        setLine(shown);
      }
      if (now - drawn < (reducedMotion ? 240 : 66)) return;
      drawn = now;
      const c = ref.current;
      if (!c) return;
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (w < 8 || h < 8) return;
      // a full-screen backdrop sits behind the menu, softened: it does not need every pixel
      const dpr = backdrop ? Math.min(window.devicePixelRatio || 1, 1.5, 960 / w) : Math.min(window.devicePixelRatio || 1, 1.5);
      const pw = Math.round(w * dpr);
      const ph = Math.round(h * dpr);
      if (c.width !== pw || c.height !== ph) {
        c.width = pw;
        c.height = ph;
      }
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const map = demo.sim.map;
      const cam = map.cameraById.get(demo.cam);
      if (!cam) return;
      const v = demo.view;
      const cv = v.cams.find((x) => x.id === demo.cam);
      const rig = cameraRig(map, demo.cam, cv?.yaw ?? (cam.def.yaw * Math.PI) / 180);
      if (!rig) return;
      if (backdrop) {
        const name = `${cam.id} ${cam.def.name}`;
        if (name !== shownCam) setCamName((shownCam = name));
        // the clock ticks in whole seconds: one state change a second
        if (v.clock !== shownClock) setClock((shownClock = v.clock));
      }
      const input: FeedInput = {
        bare: backdrop,
        id: demo.cam,
        cam: rig,
        mode: "normal",
        status: cv?.status ?? "ok",
        lights: v.lights,
        doors: v.doors,
        actors: demo.actors(now),
        title: `${cam.id}  ${cam.def.name.toUpperCase()}`,
        clock: v.clock,
        motion: !!cv && cv.motionAt > 0 && v.t - cv.motionAt < 1.6,
        quality: 1,
        large: true,
        time: now / 1000,
        crt,
        hover: null,
      };
      // the 3D engine where the machine can run it, the canvas renderer otherwise
      if (!renderFeedGL(ctx, map, w, h, input)) renderFeed(ctx, w, h, input);
      if (backdrop) {
        // a night camera is dark, and the shade over it darker: lift the picture so the room reads
        // behind the menu. Dodging with a grey g multiplies by 1 / (1 - g); done here, in the canvas,
        // because a CSS filter on a full-screen canvas is repainted by the compositor every frame.
        ctx.save();
        ctx.globalCompositeOperation = "color-dodge";
        ctx.fillStyle = "rgb(79,79,79)";
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
      // a camera cut: a short roll of static over the new picture
      const since = now - demo.switchedAt;
      if (since < 260 && !reducedMotion) {
        const k = 1 - since / 260;
        ctx.fillStyle = `rgba(200,210,205,${0.35 * k})`;
        for (let y = 0; y < h; y += 3) if (Math.random() < 0.6) ctx.fillRect(0, y, w, 1 + Math.random() * 2);
        ctx.fillStyle = `rgba(0,0,0,${0.5 * k})`;
        ctx.fillRect(0, ((since / 260) * h) % h, w, h * 0.18);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      // the demo's building was the one the renderers drew; leave the bank active for the screens that follow
      setActiveMap(DEFAULT_MAP);
    };
  }, [crt, reducedMotion, mapId, backdrop]);
  return (
    <>
      <canvas ref={ref} aria-hidden="true" />
      <p className="attract-strip" aria-hidden="true">
        <span className="attract-live">Live</span>
        {building && <span className="attract-where">{building.name}</span>}
        {backdrop && camName && <span className="attract-cam">{camName}</span>}
        {backdrop && clock && <span className="attract-clock">{clock}</span>}
        <span className="attract-line">{line || "An AI crew is working the building. Every visit is a different job."}</span>
      </p>
    </>
  );
}
