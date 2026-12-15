// The next morning's front page for a real night, exactly as the debrief prints it.
import "@fontsource/barlow-condensed/500.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "../../src/client/styles.css";
import { createRoot } from "react-dom/client";
import { NightOnCamera } from "../../src/client/screens/Evidence";
import { addStill, beginReel, sealReel, type StillKind } from "../../src/client/lib/evidence";
import { Sim } from "../../src/sim/sim";
import { OperatorBot } from "../../src/sim/opbot";
import { campaignConfig, skirmishConfig } from "../../src/sim/missions";
import { computeResult } from "../../src/sim/scoring";
import { MAP_LIST } from "../../src/sim/maps";
import { feedTitle } from "../../src/client/game/feeds";
import { operatorView } from "../../src/sim/views";
import { drawPlate, warmUp, type NightSpec } from "./plates";

const paper = {
  async show(night: NightSpec, stills: { kind: StillKind; cam: string; t: number; caption: string }[]) {
    // the photographs first: stills from the cameras at those moments, at the desk's still size
    drawPlate({ night, cam: stills[0].cam, t0: stills[0].t, dur: 0 }, 0, 640, 360);
    await warmUp();
    const shots = stills.map((s) => {
      const c = drawPlate({ night, cam: s.cam, t0: s.t, dur: 0 }, 0, 640, 360);
      return { ...s, url: c.toDataURL("image/jpeg", 0.9) };
    });
    // then the night itself, played to its end, for the result the paper is written from
    const cfg = night.quick ? skirmishConfig(night.quick, night.seed) : campaignConfig(night.mission, { difficulty: (night.difficulty ?? "operator") as never, unlocks: [], memory: null, seed: night.seed });
    const sim = new Sim(cfg);
    const bot = new OperatorBot(sim, night.skill);
    const clocks = new Map<number, { clock: string; title: string }>();
    while (!sim.outcome && sim.t < sim.cfg.duration) {
      bot.tick();
      sim.step();
      for (const s of shots) if (!clocks.has(s.t) && sim.t >= s.t) {
        const v = operatorView(sim);
        clocks.set(s.t, { clock: v.clock, title: feedTitle(s.cam, v) });
      }
    }
    const result = computeResult(sim);
    const info = MAP_LIST.find((m) => m.id === sim.map.id)!;
    beginReel(info.name, info.place, info.target);
    for (const s of shots) {
      const k = clocks.get(s.t)!;
      addStill({ kind: s.kind, clock: k.clock, camera: k.title, caption: s.caption, url: s.url });
    }
    sealReel(result);
    createRoot(document.getElementById("root")!).render(
      <div style={{ width: 1180, padding: 24 }}>
        <NightOnCamera result={result} />
      </div>,
    );
    return { won: result.won, held: result.apprehended };
  },
};
(window as unknown as { paper: typeof paper }).paper = paper;
document.title = "paper ready";
