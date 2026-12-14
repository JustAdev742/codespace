// The Daily Shift: the same night for everyone on a date, this browser's streak, the day's
// leaderboard on the server, and the lines a result is shared as.
import { describe, expect, it } from "vitest";
import { DAILY_EPOCH, dailyFor, dailyNumber, dateMs, daysBefore, msToNextDaily, utcDate } from "../src/sim/daily";
import { MAP_LIST } from "../src/sim/maps";
import { skirmishConfig } from "../src/sim/missions";
import { Sim } from "../src/sim/sim";
import { applyDaily, liveStreak, type DailyRecord } from "../src/client/lib/daily";
import { boardById, boardList, dailyBoard } from "../src/server/accounts/validate";
import { shareText } from "../src/client/lib/share";
import type { MatchResult } from "../src/sim/scoring";

const at = (date: string, h = 12) => dateMs(date) + h * 3_600_000;

describe("the night of the day", () => {
  it("counts days from the first one, in UTC", () => {
    expect(dailyNumber(DAILY_EPOCH)).toBe(1);
    expect(dailyNumber("2026-12-14")).toBe(14);
    expect(dailyNumber("2027-01-01")).toBe(32);
    expect(dailyNumber("2026-11-30")).toBe(0);
    expect(Number.isNaN(dailyNumber("2026-02-31"))).toBe(true);
    expect(Number.isNaN(dailyNumber("yesterday"))).toBe(true);
    expect(utcDate(at("2026-12-14", 23.9))).toBe("2026-12-14");
    expect(daysBefore("2027-01-01", 1)).toBe("2026-12-31");
    expect(daysBefore("2026-12-31", -1)).toBe("2027-01-01");
    expect(msToNextDaily(at("2026-12-14", 23))).toBe(3_600_000);
  });

  it("is the same for everyone on a date and different the next day", () => {
    const a = dailyFor("2026-12-14");
    expect(dailyFor("2026-12-14")).toEqual(a);
    const b = dailyFor("2026-12-15");
    expect(b.seed).not.toBe(a.seed);
    expect(b.settings.mapId).not.toBe(a.settings.mapId);
    expect(a.settings.difficulty).toBe("operator");
  });

  it("gives every building its turn and keeps the crew a fair size", () => {
    const maps = new Set<string>();
    const sizes = new Set<number>();
    const goals = new Set<string>();
    for (let i = 0; i < 60; i++) {
      const d = dailyFor(daysBefore(DAILY_EPOCH, -i));
      expect(d.number).toBe(i + 1);
      expect(MAP_LIST.some((m) => m.id === d.settings.mapId)).toBe(true);
      expect(d.settings.crewSize).toBeGreaterThanOrEqual(3);
      expect(d.settings.crewSize).toBeLessThanOrEqual(5);
      expect(d.seed).toBeGreaterThan(0);
      maps.add(d.settings.mapId);
      sizes.add(d.settings.crewSize);
      goals.add(d.settings.objective);
    }
    expect(maps.size).toBe(MAP_LIST.length);
    expect(sizes.size).toBe(3);
    expect(goals).toEqual(new Set(["vault", "datacore"]));
    // three days running are three different buildings
    expect(new Set([0, 1, 2].map((i) => dailyFor(daysBefore(DAILY_EPOCH, -i)).settings.mapId)).size).toBe(Math.min(3, MAP_LIST.length));
  });

  it("builds a night the simulation can run, the same one twice", () => {
    for (const date of ["2026-12-14", "2026-12-15", "2026-12-16"]) {
      const d = dailyFor(date);
      const run = () => {
        const sim = new Sim(skirmishConfig(d.settings, d.seed));
        for (let i = 0; i < 400; i++) sim.step();
        return sim.criminals().map((c) => `${c.id}:${c.x.toFixed(3)},${c.y.toFixed(3)}`).join("|");
      };
      const once = run();
      expect(once.length).toBeGreaterThan(0);
      expect(run()).toBe(once);
    }
  });
});

describe("the streak", () => {
  const blank: DailyRecord = { last: null, streak: 0, best: 0, results: {} };
  const r = (score: number) => ({ score, rating: "B", won: true });

  it("starts at one, grows a day at a time and starts again after a day missed", () => {
    let rec = applyDaily(blank, "2026-12-10", r(50));
    expect([rec.streak, rec.last, rec.best]).toEqual([1, "2026-12-10", 1]);
    rec = applyDaily(rec, "2026-12-11", r(60));
    rec = applyDaily(rec, "2026-12-12", r(70));
    expect([rec.streak, rec.best]).toEqual([3, 3]);
    // the 13th missed
    rec = applyDaily(rec, "2026-12-14", r(40));
    expect([rec.streak, rec.best]).toEqual([1, 3]);
  });

  it("counts a day once and keeps its best score", () => {
    let rec = applyDaily(blank, "2026-12-10", r(50));
    rec = applyDaily(rec, "2026-12-10", r(80));
    rec = applyDaily(rec, "2026-12-10", r(30));
    expect(rec.streak).toBe(1);
    expect(rec.results["2026-12-10"].score).toBe(80);
  });

  it("is over, as shown, once a day has been missed, and forgets old days", () => {
    let rec = applyDaily(blank, "2026-12-10", r(50));
    expect(liveStreak(rec, "2026-12-10")).toBe(1);
    expect(liveStreak(rec, "2026-12-11")).toBe(1);
    expect(liveStreak(rec, "2026-12-12")).toBe(0);
    expect(liveStreak(blank, "2026-12-12")).toBe(0);
    rec = applyDaily(rec, "2027-01-20", r(10));
    expect(Object.keys(rec.results)).toEqual(["2027-01-20"]);
    // a clock set back does not rewrite the streak
    const back = applyDaily(rec, "2027-01-01", r(99));
    expect([back.streak, back.last]).toEqual([rec.streak, rec.last]);
  });
});

describe("the day's leaderboard", () => {
  const now = at("2026-12-14");

  it("lists today's and yesterday's boards after the standing ones", () => {
    const ids = boardList(now).map((b) => b.id);
    expect(ids.slice(-2)).toEqual(["daily.2026-12-14", "daily.2026-12-13"]);
    expect(ids).toContain("endless");
    expect(boardById("daily.2026-12-14", now)).toMatchObject({ title: "Daily Shift #14", max: 100 });
  });

  it("takes scores for today, yesterday and (for a clock ahead) tomorrow, and only reads older days", () => {
    expect(dailyBoard("2026-12-14", now)!.closed).toBe(false);
    expect(dailyBoard("2026-12-13", now)!.closed).toBe(false);
    expect(dailyBoard("2026-12-15", now)!.closed).toBe(false);
    expect(dailyBoard("2026-12-12", now)!.closed).toBe(true);
    expect(dailyBoard("2026-12-01", now)!.closed).toBe(true);
  });

  it("has no board for a day too far ahead, too long ago, before the first, or that is not a day", () => {
    expect(dailyBoard("2026-12-16", now)).toBeUndefined();
    expect(dailyBoard("2026-11-30", now)).toBeUndefined();
    expect(dailyBoard("2026-11-01", at("2026-12-01"))).toBeUndefined();
    expect(boardById("daily.2026-13-40", now)).toBeUndefined();
    expect(boardById("daily.", now)).toBeUndefined();
    expect(boardById("daily.2026-12-14; drop table", now)).toBeUndefined();
    expect(dailyBoard("2026-12-14", at("2027-01-05"))).toBeUndefined();
  });
});

describe("sharing a night", () => {
  const night = (over: Omit<Partial<MatchResult>, "crew"> & { crew: { status: string; tagged: boolean; loot: number }[] }): MatchResult =>
    ({
      won: true,
      title: "First Night",
      rating: "A",
      score: 84,
      apprehended: over.crew.filter((c) => c.status === "apprehended").length,
      escaped: 0,
      outcome: { winner: "security", reason: "intercepted", summary: "" },
      crewOps: { lootExtracted: 0 },
      detection: { detections: 3, unseenSeconds: 12 },
      security: { policeCalledAt: 60, policeVerified: true, doorsLocked: 3 },
      ...over,
    }) as unknown as MatchResult;

  it("says what it was, how it ended, who was held, the headline and where to play", () => {
    const text = shareText(night({ crew: [{ status: "apprehended", tagged: true, loot: 0 }, { status: "apprehended", tagged: true, loot: 0 }, { status: "escaped", tagged: true, loot: 0 }] }), {
      building: "Meridian Trust",
      place: "1180 Halverson Avenue",
      target: "the vault",
      url: "https://example.test/",
    });
    expect(text.split("\n")).toEqual([
      "REVERSE-HEIST · First Night",
      "🟢 Building secure · Rating A · 84 pts",
      "🟩🟩🟨 2/3 held · 0 bags lost",
      "“TWO HELD AS MERIDIAN TRUST RAID FAILS”",
      "https://example.test/",
    ]);
  });

  it("marks who got away with the take and who was never seen, and carries a Daily Shift's number and streak", () => {
    const text = shareText(
      night({ won: false, rating: "D", score: 20, outcome: { winner: "crew", reason: "extracted", summary: "" } as MatchResult["outcome"], crewOps: { lootExtracted: 1 } as MatchResult["crewOps"], crew: [{ status: "escaped", tagged: false, loot: 1 }, { status: "escaped", tagged: false, loot: 0 }, { status: "escaped", tagged: true, loot: 0 }] }),
      { daily: { number: 14, streak: 5 }, url: "https://example.test/" },
    );
    const lines = text.split("\n");
    expect(lines[0]).toBe("REVERSE-HEIST · Daily Shift #14");
    expect(lines[1]).toBe("🔴 Breach · Rating D · 20 pts");
    expect(lines[2]).toBe("🟥⬛🟨 0/3 held · 1 bag lost");
    expect(lines[3]).toBe("🔥 5-day streak");
    // no building given: the night's own title stands in
    expect(lines[4]).toBe("“THIEVES WALK OUT OF FIRST NIGHT WITH ONE BAG”");
    // a streak of one is not worth a line
    expect(shareText(night({ crew: [{ status: "apprehended", tagged: true, loot: 0 }] }), { daily: { number: 2, streak: 1 }, url: "u" })).not.toContain("streak");
  });
});
