// The operator's desk, exactly as the game draws it, on a real night played by the scripted operator.
// The trailer's capture script drives time (Playwright's clock) and screenshots each frame.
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
import { Workstation } from "../../src/client/game/Workstation";
import { LocalMatch } from "../../src/client/game/source";
import { DEFAULT_SETTINGS, type Settings } from "../../src/client/lib/store";
import { OperatorBot } from "../../src/sim/opbot";
import { campaignConfig, skirmishConfig } from "../../src/sim/missions";
import type { NightSpec } from "./plates";

let match: LocalMatch | null = null;

const desk = {
  /** mounts the workstation on a night and plays it, unseen, up to `from` seconds */
  start(spec: NightSpec & { title: string; subtitle?: string; feeds?: string[]; from: number; settings?: Partial<Settings> }) {
    const cfg = spec.quick ? skirmishConfig(spec.quick, spec.seed) : campaignConfig(spec.mission, { difficulty: (spec.difficulty ?? "operator") as never, unlocks: [], memory: null, seed: spec.seed });
    const m = new LocalMatch(cfg);
    match = m;
    const sim = m.sim;
    const bot = new OperatorBot(sim, spec.skill);
    const step = sim.step.bind(sim);
    sim.step = () => {
      if (!sim.outcome) bot.tick();
      step();
    };
    // play the night unseen up to the start of the shot (the match's own clock is held while we do)
    const held = m as unknown as { isPaused: boolean; publish(): void };
    held.isPaused = true;
    while (sim.t < spec.from - 1e-6 && !sim.outcome) sim.step();
    held.publish();
    held.publish();
    m.setPaused(false);
    const settings: Settings = { ...DEFAULT_SETTINGS, muted: true, hints: false, feedFps: 30, ...spec.settings };
    createRoot(document.getElementById("root")!).render(
      <Workstation
        source={m}
        settings={settings}
        onSettings={() => {}}
        title={spec.title}
        subtitle={spec.subtitle}
        tutorial={false}
        initialFeeds={spec.feeds}
        onEnd={() => {}}
        onQuit={() => {}}
      />,
    );
    return sim.t;
  },
  t() {
    return match?.sim.t ?? 0;
  },
};
(window as unknown as { desk: typeof desk }).desk = desk;
document.title = "desk ready";
