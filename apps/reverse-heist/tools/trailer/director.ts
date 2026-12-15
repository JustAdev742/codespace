import "@fontsource/barlow-condensed/500.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-sans/400.css";
import { drawPlate, survey, warmUp, type NightSpec, type PlateSpec } from "./plates";
import { compose, loadEdl } from "./compose";

interface PlateClip {
  id: string;
  kind: string;
  dur: number;
  night: string;
  cam: string;
  t0: number;
  mode?: PlateSpec["mode"];
  zoom?: [number, number];
  panX?: [number, number];
  panY?: [number, number];
  tags?: boolean;
  bare?: boolean;
}

const api = {
  warmUp,
  survey,
  /** one plate frame as a JPEG data URL */
  plate(p: PlateSpec, frame: number, quality = 0.94, w = 1920, h = 1080) {
    const c = drawPlate(p, frame / 30, w, h);
    return c.toDataURL("image/jpeg", quality);
  },
  loadEdl,
  /** every plate the edit needs: the footage clips and the end card's backdrop */
  async plates() {
    const edl = (await loadEdl()) as unknown as {
      nights: Record<string, NightSpec>;
      clips: PlateClip[];
      logo: { backdrop: { night: string; cam: string; t0: number; dur: number } };
    };
    const out: { id: string; spec: PlateSpec; frames: number }[] = [];
    for (const c of edl.clips) {
      if (c.kind !== "plate") continue;
      const spec: PlateSpec = { night: edl.nights[c.night], cam: c.cam, t0: c.t0, dur: c.dur, mode: c.mode, zoom: c.zoom, panX: c.panX, panY: c.panY, tags: c.tags, bare: c.bare };
      out.push({ id: c.id, spec, frames: Math.round(c.dur * 30) + 2 });
    }
    const b = edl.logo.backdrop;
    out.push({ id: "logo-bg", spec: { night: edl.nights[b.night], cam: b.cam, t0: b.t0, dur: b.dur, bare: true, zoom: [1.15, 1.25] }, frames: Math.round(b.dur * 30) + 2 });
    return out;
  },
  /** one finished frame of the trailer as a JPEG data URL */
  async frame(f: number, quality = 0.93) {
    const c = await compose(f);
    return c.toDataURL("image/jpeg", quality);
  },
};
(window as unknown as { director: typeof api }).director = api;
document.title = "director ready";
