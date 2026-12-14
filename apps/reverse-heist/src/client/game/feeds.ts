// One animation loop draws every CCTV surface on screen. Each surface renders
// from the latest operator snapshot, with people interpolated between the last
// two snapshots so movement stays smooth at any feed frame rate.

import { getMap } from "../../sim/map/build";
import { renderFeedGL } from "../render/gl";
import { cameraRig, renderFeed, robotRig, type FeedActor, type FeedInput, type HitBox } from "../render/cctv";
import type { CamView, OpView, SeenActor } from "../../sim/views";
import type { OpSource, Snapshot } from "./source";

export interface FeedSurface {
  canvas: HTMLCanvasElement;
  /** camera or robot id currently shown, null for an empty slot */
  feed: string | null;
  large: boolean;
  hover: string | null;
  hits: HitBox[];
  lastDraw: number;
  /** shown on top of the main monitor while the picture changes */
  switchedAt: number;
  /** when this screen powers on at the start of the shift (set by the loop) */
  bootAt?: number;
  /** digital zoom on the main monitor: 1 (off) to 3, and where in the full picture it looks (-1..1 each way) */
  zoom?: number;
  panX?: number;
  panY?: number;
}

export interface FeedLoopOptions {
  fps: number;
  crt: boolean;
  reducedMotion: boolean;
  /** performance picture (the Settings switch off) */
  lite?: boolean;
}

export const ZOOM_MAX = 3;

/**
 * Digital zoom: the same camera, a narrower field of view, turned within the
 * full picture so it never shows more than the camera itself sees. Only the
 * picture changes; what the camera detects is the simulation's business.
 */
export function zoomRig(rig: FeedInput["cam"], zoom: number, panX: number, panY: number, aspect: number): FeedInput["cam"] {
  const z = Math.max(1, Math.min(ZOOM_MAX, zoom));
  if (z <= 1.001) return rig;
  const th = Math.tan(rig.fov / 2);
  const fov = 2 * Math.atan(th / z);
  const vHalf = Math.atan(th / aspect);
  const vHalfZ = Math.atan(th / aspect / z);
  return {
    ...rig,
    fov,
    yaw: rig.yaw + Math.max(-1, Math.min(1, panX)) * (rig.fov / 2 - fov / 2),
    pitch: rig.pitch + Math.max(-1, Math.min(1, panY)) * (vHalf - vHalfZ),
  };
}

const SNAP_MS = 100;

function lerpAngle(a: number, b: number, t: number) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

/** Interpolated positions of what the operator can see, keyed by actor id. */
function blendActors(cur: Snapshot, prev: Snapshot | null, now: number): Map<string, SeenActor> {
  const out = new Map<string, SeenActor>();
  const k = Math.max(0, Math.min(1, (now - cur.at) / SNAP_MS));
  const before = new Map<string, SeenActor>();
  if (prev) for (const a of prev.view.actors) before.set(a.id, a);
  for (const a of cur.view.actors) {
    const p = before.get(a.id);
    if (!p || p.f !== a.f || Math.hypot(p.x - a.x, p.y - a.y) > 3) {
      out.set(a.id, a);
      continue;
    }
    // render one snapshot behind so we always interpolate, never extrapolate
    out.set(a.id, { ...a, x: p.x + (a.x - p.x) * k, y: p.y + (a.y - p.y) * k, facing: lerpAngle(p.facing, a.facing, k) });
  }
  return out;
}

export function feedTitle(id: string, v: OpView): string {
  const cam = getMap().cameraById.get(id);
  if (cam) return `${cam.id}  ${cam.def.name.toUpperCase()}`;
  const r = v.robots.find((x) => x.id === id);
  return r ? `${r.name.toUpperCase()}  ONBOARD` : id;
}

export function feedStatus(id: string, v: OpView): CamView["status"] {
  const cam = v.cams.find((c) => c.id === id);
  if (cam) return cam.status;
  const r = v.robots.find((x) => x.id === id);
  if (!r || r.status !== "active" || !v.nvr.up) return "offline";
  return "ok";
}

/** The signal quality the feed shows in its OSD; mirrors the sim's quality factors. */
export function feedQuality(id: string, v: OpView): number {
  let q = 1;
  const cam = v.cams.find((c) => c.id === id);
  if (cam?.status === "interference") q *= 0.5;
  if (v.res.bandwidthUse > v.res.bandwidth) q *= 0.6;
  if (v.op.focus !== id && v.op.viewing.length > 4) q *= 0.75;
  return q;
}

export function buildInput(id: string, snap: Snapshot, prev: Snapshot | null, now: number, s: FeedSurface, o: FeedLoopOptions): FeedInput | null {
  const v = snap.view;
  const map = getMap();
  const camView = v.cams.find((c) => c.id === id);
  let rig: FeedInput["cam"] | null = null;
  if (camView) rig = cameraRig(map, id, camView.yaw);
  else {
    const r = v.robots.find((x) => x.id === id);
    if (r) rig = robotRig(r);
  }
  if (!rig) return null;
  const zoom = s.large ? Math.max(1, Math.min(ZOOM_MAX, s.zoom ?? 1)) : 1;
  if (zoom > 1.001) rig = zoomRig(rig, zoom, s.panX ?? 0, s.panY ?? 0, Math.max(0.5, s.canvas.clientWidth / Math.max(1, s.canvas.clientHeight)));
  const outdoor = !!camView && !!map.cameraById.get(id)?.def.outdoor;
  const status = feedStatus(id, v);
  let actors: FeedActor[];
  let lights: ArrayLike<number> = v.lights;
  if (camView?.frozen) {
    // a looped feed replays the recording the crew captured
    actors = camView.frozen.map((a) => ({
      id: a.id,
      kind: a.look === "robot" ? "robot" : a.look === "police" ? "police" : "person",
      look: a.look,
      f: a.f,
      x: a.x,
      y: a.y,
      facing: a.facing,
      moving: false,
      running: false,
      flashlight: a.flashlight,
      tagged: false,
      label: "",
      busy: null,
    }));
    if (camView.frozenLights) lights = camView.frozenLights;
  } else {
    const blended = blendActors(snap, prev, now);
    actors = [];
    for (const a of blended.values()) {
      if (!a.feeds.includes(id)) continue;
      // when this desk first saw them tagged, for the lock-on; forgotten once they are seen untagged (a new shift)
      let tagAge: number | undefined;
      if (a.tagged) {
        let since = tagSeen.get(a.id);
        if (since === undefined) tagSeen.set(a.id, (since = now));
        tagAge = (now - since) / 1000;
      } else tagSeen.delete(a.id);
      actors.push({
        id: a.id,
        kind: a.kind,
        look: a.look,
        f: a.f,
        x: a.x,
        y: a.y,
        facing: a.facing,
        moving: a.moving,
        running: a.running,
        flashlight: a.flashlight,
        tagged: a.tagged,
        tagAge,
        label: a.label,
        busy: a.busy,
        loot: a.loot,
        crouch: a.crouch,
      });
    }
  }
  return {
    id,
    cam: rig,
    mode: v.op.modes[id] ?? "normal",
    status,
    lights,
    doors: v.doors,
    actors,
    title: feedTitle(id, v),
    clock: v.clock,
    motion: !!camView && camView.motionAt > 0 && v.t - camView.motionAt < 1.6,
    quality: feedQuality(id, v),
    large: s.large,
    time: now / 1000,
    crt: o.crt,
    hover: s.hover,
    lite: o.lite,
    rain: outdoor && (v.conditions ?? []).some((c) => c.id.startsWith("storm")),
    zoom,
  };
}

/** when each tagged intruder was first seen tagged on a feed, in the page's clock (ms) */
const tagSeen = new Map<string, number>();

export class FeedLoop {
  private surfaces = new Set<FeedSurface>();
  private raf = 0;
  private running = false;
  /** the desk powers up once, when its first screens are mounted */
  private bootFrom = 0;
  private bootCount = 0;

  constructor(
    private source: OpSource,
    private opts: () => FeedLoopOptions,
  ) {}

  add(s: FeedSurface) {
    this.surfaces.add(s);
    // screens mounted with the desk come on one after another: the main monitor first, then along the wall
    const now = performance.now();
    if (!this.bootFrom) this.bootFrom = now;
    if (now - this.bootFrom < 500) s.bootAt = this.bootFrom + (s.large ? 380 : 700 + this.bootCount++ * 120);
    if (new URLSearchParams(window.location.search).has("debug")) (window as unknown as { __heistFeeds: Set<FeedSurface> }).__heistFeeds = this.surfaces;
    if (!this.running) {
      this.running = true;
      this.raf = requestAnimationFrame(this.frame);
    }
    return () => {
      this.surfaces.delete(s);
    };
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.surfaces.clear();
  }

  private frame = (now: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    const cur = this.source.current();
    if (!cur) return;
    const prev = this.source.previous();
    const o = this.opts();
    if (this.lastFrame) this.frameMs += (Math.min(100, now - this.lastFrame) - this.frameMs) * 0.1;
    this.lastFrame = now;
    // the big monitor draws when due; the wall's thumbnails share the frames between their
    // draws, oldest first, so no single frame has to paint the whole wall
    const due: FeedSurface[] = [];
    let small = 0;
    for (const s of this.surfaces) {
      if (!s.large) small++;
      const fps = s.large ? Math.max(o.fps, 24) : o.fps;
      if (now - s.lastDraw < 1000 / fps - 2) continue;
      if (s.large) {
        s.lastDraw = now;
        this.draw(s, cur, prev, now, o);
      } else due.push(s);
    }
    const framesPerDraw = Math.max(1, Math.floor(1000 / o.fps / Math.max(4, this.frameMs)));
    const budget = Math.ceil(small / framesPerDraw);
    due.sort((a, b) => a.lastDraw - b.lastDraw);
    for (let i = 0; i < due.length && i < budget; i++) {
      due[i].lastDraw = now;
      this.draw(due[i], cur, prev, now, o);
    }
  };
  private lastFrame = 0;
  private frameMs = 16.7;

  /**
   * A still from one camera as the desk would show it at this moment, drawn at its own size
   * rather than copied off a screen: the debrief's record of the night. Null when the camera has
   * nothing to show.
   */
  still(feed: string, w = 640, h = 360): { url: string; camera: string; clock: string } | null {
    const cur = this.source.current();
    if (!cur) return null;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const o = this.opts();
    const surface: FeedSurface = { canvas, feed, large: true, hover: null, hits: [], lastDraw: 0, switchedAt: 0 };
    const input = buildInput(feed, cur, this.source.previous(), performance.now(), surface, o);
    if (!input || input.status !== "ok") return null;
    if (!(o.lite ? null : renderFeedGL(ctx, getMap(), w, h, input))) renderFeed(ctx, w, h, input);
    try {
      return { url: canvas.toDataURL("image/jpeg", 0.8), camera: input.title, clock: input.clock };
    } catch {
      return null;
    }
  }

  draw(s: FeedSurface, cur: Snapshot, prev: Snapshot | null, now: number, o: FeedLoopOptions) {
    const c = s.canvas;
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (w < 4 || h < 4) return;
    const dpr = s.large ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (c.width !== pw || c.height !== ph) {
      c.width = pw;
      c.height = ph;
    }
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!s.feed) {
      ctx.fillStyle = "#050606";
      ctx.fillRect(0, 0, w, h);
      s.hits = [];
      return;
    }
    const boot = s.bootAt !== undefined && !o.reducedMotion ? now - s.bootAt : BOOT_MS;
    if (boot < 0) {
      // not powered yet: dark glass and a standby lamp
      ctx.fillStyle = "#040505";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#3a1512";
      ctx.fillRect(w - 9, h - 9, 3, 3);
      s.hits = [];
      // come back as soon as it is due, whatever the feed frame rate
      s.lastDraw = 0;
      return;
    }
    const input = buildInput(s.feed, cur, prev, now, s, o);
    if (!input) return;
    // the 3D engine when the picture is set to high detail and the machine can run it, else the canvas renderer
    s.hits = (o.lite ? null : renderFeedGL(ctx, getMap(), w, h, input)) ?? renderFeed(ctx, w, h, input);
    if (boot < BOOT_MS) {
      powerOn(ctx, w, h, boot / BOOT_MS);
      s.lastDraw = 0;
      return;
    }
    // switching animation: a short roll of static over the new picture
    const since = now - s.switchedAt;
    if (since < 260 && !o.reducedMotion) {
      const k = 1 - since / 260;
      ctx.fillStyle = `rgba(200,210,205,${0.35 * k})`;
      for (let y = 0; y < h; y += 3) {
        if (Math.random() < 0.6) ctx.fillRect(0, y, w, 1 + Math.random() * 2);
      }
      ctx.fillStyle = `rgba(0,0,0,${0.5 * k})`;
      ctx.fillRect(0, ((since / 260) * h) % h, w, h * 0.18);
    }
  }
}

const BOOT_MS = 620;

/** A tube coming on over the picture: a line across the middle, opening to the full frame through a wash of white. */
function powerOn(ctx: CanvasRenderingContext2D, w: number, h: number, k: number) {
  const line = Math.min(1, k / 0.22);
  const open = k < 0.22 ? 0 : 1 - (1 - (k - 0.22) / 0.78) ** 3;
  const half = Math.max(1, (h / 2) * open);
  const cx = w / 2;
  const hw = (w / 2) * (0.15 + 0.85 * line);
  ctx.fillStyle = "#040505";
  ctx.fillRect(0, 0, w, h / 2 - half);
  ctx.fillRect(0, h / 2 + half, w, h / 2 - half);
  if (hw < w / 2) {
    ctx.fillRect(0, h / 2 - half, cx - hw, half * 2);
    ctx.fillRect(cx + hw, h / 2 - half, cx - hw, half * 2);
  }
  // the picture starts overexposed and settles
  ctx.fillStyle = `rgba(225,240,232,${(0.85 * (1 - open) ** 1.5).toFixed(3)})`;
  ctx.fillRect(cx - hw, h / 2 - half, hw * 2, half * 2);
}

export function hitAt(s: FeedSurface, x: number, y: number): string | null {
  // topmost (last drawn) first; pad small targets so they stay clickable
  for (let i = s.hits.length - 1; i >= 0; i--) {
    const b = s.hits[i];
    const pad = Math.max(0, (18 - b.w) / 2);
    if (x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - 4 && y <= b.y + b.h + 4) return b.id;
  }
  return null;
}
