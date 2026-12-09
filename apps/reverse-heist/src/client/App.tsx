// Screen flow: menu → campaign → briefing → shift → debrief, plus Endless
// Night, multiplayer, the manual and settings.

import { useCallback, useEffect, useState } from "react";
import { campaignConfig, endlessConfig, MISSIONS, missionById } from "../sim/missions";
import type { MatchConfig } from "../sim/config";
import type { MatchResult } from "../sim/scoring";
import type { OperatorProfile } from "../sim/crew/memory";
import type { UnlockId } from "../sim/types";
import { audio } from "./lib/audio";
import { levelOf, load, recordResult, update, type Settings } from "./lib/store";
import { useSave } from "./lib/useSave";
import { LocalMatch } from "./game/source";
import { Workstation } from "./game/Workstation";
import { Menu, type MenuTarget } from "./screens/Menu";
import { Campaign, Briefing } from "./screens/Campaign";
import { Results } from "./screens/Results";
import { Endless } from "./screens/Endless";
import { Settings as SettingsScreen } from "./screens/Settings";
import { HowTo } from "./screens/HowTo";
import { ServiceRecord } from "./screens/Record";
import { Multiplayer } from "./net/Multiplayer";

type Play =
  | { kind: "campaign"; missionId: string }
  | { kind: "endless"; night: number; runSeed: number };

type Screen =
  | { id: "menu" }
  | { id: "campaign" }
  | { id: "briefing"; missionId: string }
  | { id: "endless" }
  | { id: "settings" }
  | { id: "howto" }
  | { id: "record" }
  | { id: "multiplayer" }
  | { id: "game"; play: Play; cfg: MatchConfig; run: number }
  | { id: "results"; play: Play; result: MatchResult; granted: UnlockId[]; levelUp: string | null };

function buildConfig(play: Play): MatchConfig {
  const d = load();
  const p = { difficulty: d.settings.difficulty, unlocks: d.unlocks, memory: d.memory };
  return play.kind === "campaign" ? campaignConfig(play.missionId, p) : endlessConfig(play.night, play.runSeed, p);
}

function GameScreen({
  cfg,
  play,
  onEnd,
  onQuit,
  onRestart,
}: {
  cfg: MatchConfig;
  play: Play;
  onEnd: (r: MatchResult, m: OperatorProfile | null) => void;
  onQuit: () => void;
  onRestart: () => void;
}) {
  const save = useSave();
  const [source, setSource] = useState<LocalMatch | null>(null);
  useEffect(() => {
    const s = new LocalMatch(cfg);
    setSource(s);
    return () => s.dispose();
  }, [cfg]);
  const onSettings = useCallback((patch: Partial<Settings>) => update((d) => void Object.assign(d.settings, patch)), []);
  if (!source) return null;
  const m = play.kind === "campaign" ? missionById(play.missionId) : null;
  return (
    <Workstation
      key={cfg.seed}
      source={source}
      settings={save.settings}
      onSettings={onSettings}
      title={cfg.title}
      subtitle={m ? `Night ${m.index + 1} · ${cfg.difficulty}` : `Endless · ${cfg.difficulty}`}
      tutorial={cfg.tutorial}
      onEnd={onEnd}
      onQuit={onQuit}
      onRestart={onRestart}
    />
  );
}

export function App() {
  const save = useSave();
  // an invite link (?room=CODE) opens straight into multiplayer
  const [screen, setScreen] = useState<Screen>(() => (new URLSearchParams(window.location.search).has("room") ? { id: "multiplayer" } : { id: "menu" }));

  // sound follows the settings; the audio context needs a user gesture first
  useEffect(() => audio.configure(save.settings), [save.settings]);
  useEffect(() => {
    const unlock = () => {
      audio.unlock();
      audio.configure(load().settings);
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("reduced-motion", save.settings.reducedMotion);
  }, [save.settings.reducedMotion]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen.id]);

  const start = useCallback((play: Play) => {
    setScreen({ id: "game", play, cfg: buildConfig(play), run: Date.now() });
  }, []);

  const finish = useCallback((play: Play, r: MatchResult, memory: OperatorProfile | null) => {
    const before = levelOf(load().profile.xp);
    const granted = recordResult(r, {
      mode: play.kind,
      missionId: play.kind === "campaign" ? play.missionId : undefined,
      memory: memory ?? undefined,
      endlessNight: play.kind === "endless" ? play.night : undefined,
    });
    const after = levelOf(load().profile.xp);
    setScreen({ id: "results", play, result: r, granted, levelUp: after.level > before.level ? `Level ${after.level}, ${after.rank}` : null });
  }, []);

  const menu = () => setScreen({ id: "menu" });

  switch (screen.id) {
    case "menu":
      return <Menu go={(t: MenuTarget) => setScreen({ id: t })} />;
    case "campaign":
      return <Campaign onBack={menu} onPick={(id) => setScreen({ id: "briefing", missionId: id })} />;
    case "briefing":
      return (
        <Briefing
          id={screen.missionId}
          onBack={() => setScreen({ id: "campaign" })}
          onStart={() => start({ kind: "campaign", missionId: screen.missionId })}
        />
      );
    case "endless":
      return <Endless onBack={menu} onStart={(night, runSeed) => start({ kind: "endless", night, runSeed })} />;
    case "settings":
      return <SettingsScreen onBack={menu} />;
    case "howto":
      return <HowTo onBack={menu} />;
    case "record":
      return <ServiceRecord onBack={menu} />;
    case "multiplayer":
      return <Multiplayer onBack={menu} />;
    case "game": {
      const play = screen.play;
      return (
        <GameScreen
          key={screen.run}
          cfg={screen.cfg}
          play={play}
          onEnd={(r, m) => finish(play, r, m)}
          onQuit={() => setScreen(play.kind === "campaign" ? { id: "briefing", missionId: play.missionId } : { id: "endless" })}
          onRestart={() => start(play)}
        />
      );
    }
    case "results": {
      const { play, result } = screen;
      let onNext: (() => void) | undefined;
      let nextLabel: string | undefined;
      if (play.kind === "campaign") {
        const m = missionById(play.missionId)!;
        const next = MISSIONS[m.index + 1];
        if (result.won && next) {
          onNext = () => setScreen({ id: "briefing", missionId: next.id });
          nextLabel = `Next: ${next.title}`;
        } else if (result.won) {
          onNext = () => setScreen({ id: "campaign" });
          nextLabel = "Campaign complete";
        }
      } else if (result.won) {
        onNext = () => start({ kind: "endless", night: play.night + 1, runSeed: play.runSeed });
        nextLabel = `Night ${play.night + 1}`;
      } else {
        onNext = () => setScreen({ id: "endless" });
        nextLabel = "New run";
      }
      return (
        <Results
          result={result}
          granted={screen.granted}
          levelUp={screen.levelUp}
          onNext={onNext}
          nextLabel={nextLabel}
          onRetry={play.kind === "campaign" ? () => start(play) : undefined}
          onMenu={menu}
        />
      );
    }
  }
}
