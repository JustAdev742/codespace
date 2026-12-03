// Following a tagged intruder on the main monitor. While they are on a feed
// the wall is showing, the monitor cuts to the best of those feeds; once they
// slip off every feed on the wall it hands off, one camera at a time, to the
// cameras covering where the track has them or, once it goes stale, where they
// were heading. It uses only what the operator already has: the feeds on
// screen, the track on the schematic and the camera plan.

import { getMap } from "../../sim/map/build";
import { inCone, losClear } from "../../sim/geom";
import type { FloorId } from "../../sim/types";
import type { OpView } from "../../sim/views";

/** What the follow keeps between view updates. */
export interface FollowMemory {
  /** last two sightings, for a heading */
  last: { x: number; y: number; at: number } | null;
  hx: number;
  hy: number;
  /** when the monitor last cut, in sim seconds */
  cutAt: number;
  /** cameras already tried since the intruder was last in view */
  tried: Set<string>;
}

export function followMemory(): FollowMemory {
  return { last: null, hx: 0, hy: 0, cutAt: -99, tried: new Set() };
}

/** Is a door blocking sight right now, as the operator sees it? */
function doorOpaque(v: OpView, i: number): boolean {
  const d = getMap().doors[i].def;
  const dv = v.doors[i];
  if (!dv) return true;
  if (d.kind === "shutter") return dv.down || dv.moving;
  if (d.kind === "vault") return !dv.vaultOpen;
  if (d.glass || dv.forced) return false;
  return !dv.open;
}

const USABLE = new Set(["ok", "interference"]);

/** Fixed cameras that can see a point now, nearest first. */
export function camsCovering(v: OpView, f: FloorId, x: number, y: number): string[] {
  const map = getMap();
  const out: { id: string; d: number }[] = [];
  for (const c of map.cameras) {
    if (c.floor !== f) continue;
    const cv = v.cams[c.index];
    if (!cv || !USABLE.has(cv.status)) continue;
    if (!inCone(c.x, c.y, cv.yaw, (c.def.fov * Math.PI) / 180, c.def.range, x, y)) continue;
    if (!losClear(map, f, c.x, c.y, x, y, (i) => doorOpaque(v, i))) continue;
    out.push({ id: c.id, d: Math.hypot(x - c.x, y - c.y) });
  }
  return out.sort((a, b) => a.d - b.d).map((c) => c.id);
}

/**
 * Where the main monitor should go for the followed intruder, or null to stay.
 * `wall` is the feeds on the wall, `focus` the one on the main monitor.
 */
export function followStep(v: OpView, id: string, focus: string | null, wall: string[], mem: FollowMemory): string | null {
  const track = v.tracks.find((t) => t.id === id);
  if (!track) return null;
  // a heading from successive sightings
  if (!mem.last || track.at > mem.last.at) {
    if (mem.last && Math.hypot(track.x - mem.last.x, track.y - mem.last.y) > 0.3) {
      const d = Math.hypot(track.x - mem.last.x, track.y - mem.last.y);
      mem.hx = (track.x - mem.last.x) / d;
      mem.hy = (track.y - mem.last.y) / d;
    }
    if (!mem.last || Math.hypot(track.x - mem.last.x, track.y - mem.last.y) > 0.3 || track.at - mem.last.at > 2) mem.last = { x: track.x, y: track.y, at: track.at };
  }
  const seen = v.actors.find((a) => a.id === id);
  const feeds = seen?.feeds ?? [];
  if (feeds.length) {
    mem.tried.clear();
    if (focus && feeds.includes(focus)) return null;
    // don't flick between two feeds at the edge of both
    if (v.t - mem.cutAt < 0.8) return null;
    const map = getMap();
    const cams = feeds.filter((f) => map.cameraById.has(f));
    const pick = (cams.length ? cams : feeds)
      .map((f) => {
        const c = map.cameraById.get(f);
        return { f, d: c ? Math.hypot(c.x - track.x, c.y - track.y) : 50 };
      })
      .sort((a, b) => a.d - b.d)[0];
    return pick ? pick.f : null;
  }
  // off every feed on the wall: hand off to a camera where they are (a live
  // track: some camera has them) or where they were going
  if (v.t - mem.cutAt < (track.live ? 0.8 : 2.2)) return null;
  const ahead = track.live ? [0, 1.5] : mem.hx || mem.hy ? [3, 1.5, 5, 0] : [0];
  for (const k of ahead) {
    const x = track.x + mem.hx * k;
    const y = track.y + mem.hy * k;
    for (const c of camsCovering(v, track.f, x, y)) {
      // a feed already on the wall would be showing them
      if (c === focus || wall.includes(c) || mem.tried.has(c)) continue;
      mem.tried.add(c);
      return c;
    }
  }
  return null;
}
