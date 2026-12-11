// Screen flow: menu → campaign → briefing → (planner) → shift → debrief, plus
// Quick Play, Endless Night, multiplayer, the service record, leaderboards,
// the manual and settings.

import { useCallback, useEffect, useState } from "react";
import { campaignConfig, endlessConfig, MISSIONS, missionById } from "../sim/missions";
import { DEFAULT_MAP, type SkirmishSettings } from "../sim/maps";
import type { PrepPlan } from "../sim/prep";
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
import { Prep, prepContext } from "./screens/Prep";
import { QuickPlay } from "./screens/QuickPlay";
import { buildSkirmish } from "./screens/skirmish";
import { AccountScreen } from "./account/AccountScreen";
import { LeaderboardScreen } from "./account/LeaderboardScreen";
import { Settings as SettingsScreen } from "./screens/Settings";
import { HowTo } from "./screens/HowTo";
import { ServiceRecord } from "./screens/Record";
import { Multiplayer } from "./net/Multiplayer";

/** What is being played. `prep` is the operator's pre-shift plan when they made one. */
type Play =
  | { kind: "campaign"; missionId: string; prep?: PrepPlan }
  | { kind: "endless"; night: number; runSeed: number; prep?: PrepPlan }
  | { kind: "quick"; settings: SkirmishSettings; seed: number; prep?: PrepPlan };

type Screen =
  | { id: "menu" }
  | { id: "campaign" }
  | { id: "briefing"; missionId: string }
  | { id: "quickplay" }
  | { id: "prep"; play: Play; cfg: MatchConfig }
  | { id: "endless" }
  | { id: "settings" }
  | { id: "howto" }
  | { id: "record" }
  | { id: "account" }
  | { id: "leaderboard" }
  | { id: "multiplayer" }
  | { id: "game"; play: Play; cfg: MatchConfig; run: number }
  | { id: "results"; play: Play; result: MatchResult; granted: UnlockId[]; levelUp: string | null };

/** The night's configuration, or null when the simulation cannot build it (Quick Play before skirmishes exist). */
function buildConfig(play: Play): MatchConfig | null {
  const d = load();
  const p = { difficulty: d.settings.difficulty, unlocks: d.unlocks, memory: d.memory };
  let cfg: MatchConfig | null;
  if (play.kind === "campaign") cfg = campaignConfig(play.missionId, p);
  else if (play.kind === "endless") cfg = endlessConfig(play.night, play.runSeed, p);
  else cfg = buildSkirmish({ ...play.settings }, play.seed);
  if (!cfg) return null;
  // name the building outright: a config without one plays whichever building was drawn last
  cfg = { ...cfg, mapId: cfg.mapId ?? DEFAULT_MAP };
  if (play.kind === "quick") cfg = { ...cfg, difficulty: d.settings.difficulty };
  return play.prep ? { ...cfg, prep: play.prep } : cfg;
}

function subtitleFor(play: Play, cfg: MatchConfig): string {
  if (play.kind === "campaign") {
    const m = missionById(play.missionId);
    return m ? `Night ${m.index + 1} · ${cfg.difficulty}` : cfg.difficulty;
  }
  if (play.kind === "quick") return `Quick Play · ${cfg.difficulty}`;
  return `Endless · ${cfg.difficulty}`;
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
  return (
    <Workstation
      key={cfg.seed}
      source={source}
      settings={save.settings}
      onSettings={onSettings}
      title={cfg.title}
      subtitle={subtitleFor(play, cfg)}
      initialFeeds={cfg.prep?.wall.length ? cfg.prep.wall : undefined}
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
    const cfg = buildConfig(play);
    if (cfg) setScreen({ id: "game", play, cfg, run: Date.now() });
  }, []);

  /** the planner, before a night: the plan comes back and the night starts with it */
  const plan = useCallback((play: Play) => {
    const cfg = buildConfig({ ...play, prep: undefined });
    if (cfg) setScreen({ id: "prep", play, cfg });
  }, []);

  const finish = useCallback((play: Play, r: MatchResult, memory: OperatorProfile | null) => {
    const before = levelOf(load().profile.xp);
    const granted = recordResult(r, {
      // a Quick Play night counts with the campaign nights in the career totals but has no campaign record
      mode: play.kind === "endless" ? "endless" : "campaign",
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
          onPlan={() => plan({ kind: "campaign", missionId: screen.missionId })}
        />
      );
    case "quickplay":
      return (
        <QuickPlay
          onBack={menu}
          onStart={(settings) => start({ kind: "quick", settings, seed: Date.now() & 0x7fffffff })}
          onPlan={(settings) => plan({ kind: "quick", settings, seed: Date.now() & 0x7fffffff })}
        />
      );
    case "prep": {
      const play = screen.play;
      const ctx = prepContext(play.kind === "campaign" ? { kind: "campaign", missionId: play.missionId } : play.kind === "endless" ? { kind: "endless", night: play.night } : { kind: "quick", mapId: play.settings.mapId }, screen.cfg);
      return (
        <Prep
          cfg={screen.cfg}
          title={ctx.title}
          kicker={ctx.kicker}
          memoryKey={ctx.key}
          intel={ctx.intel}
          onBack={() => setScreen(play.kind === "campaign" ? { id: "briefing", missionId: play.missionId } : play.kind === "quick" ? { id: "quickplay" } : { id: "endless" })}
          onStart={(prep) => start({ ...play, prep })}
        />
      );
    }
    case "endless":
      return <Endless onBack={menu} onStart={(night, runSeed) => start({ kind: "endless", night, runSeed })} onPlan={(night, runSeed) => plan({ kind: "endless", night, runSeed })} />;
    case "settings":
      return <SettingsScreen onBack={menu} />;
    case "howto":
      return <HowTo onBack={menu} />;
    case "record":
      return <ServiceRecord onBack={menu} />;
    case "account":
      return <AccountScreen onBack={menu} />;
    case "leaderboard":
      return <LeaderboardScreen onBack={menu} />;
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
          onQuit={() => setScreen(play.kind === "campaign" ? { id: "briefing", missionId: play.missionId } : play.kind === "quick" ? { id: "quickplay" } : { id: "endless" })}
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
      } else if (play.kind === "quick") {
        onNext = () => setScreen({ id: "quickplay" });
        nextLabel = "Another night";
      } else if (result.won) {
        onNext = () => plan({ kind: "endless", night: play.night + 1, runSeed: play.runSeed });
        nextLabel = `Plan night ${play.night + 1}`;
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
          onRetry={play.kind === "campaign" ? () => start(play) : play.kind === "quick" ? () => start({ ...play, seed: Date.now() & 0x7fffffff }) : undefined}
          onMenu={menu}
        />
      );
    }
  }
}
