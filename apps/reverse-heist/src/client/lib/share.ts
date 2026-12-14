// A night as a few lines someone can paste to a friend: what it was, how it
// ended, a row of squares with one per intruder, the morning paper's headline
// and where to play. Built from the result alone.

import type { MatchResult } from "../../sim/scoring";
import { frontPage } from "./evidence";

export interface ShareContext {
  /** the building, its street and what a crew is after there, for the headline; any may be empty */
  building?: string;
  place?: string;
  target?: string;
  /** a Daily Shift: its number, and the streak it took the player to */
  daily?: { number: number; streak: number };
  /** where to play */
  url: string;
}

/** one square per intruder: held, got away with the take, seen but got away, never identified */
function squares(r: MatchResult): string {
  return r.crew
    .map((c) => (c.status === "apprehended" ? "🟩" : c.loot > 0 && !r.won ? "🟥" : c.tagged ? "🟨" : "⬛"))
    .join("");
}

export function shareText(r: MatchResult, ctx: ShareContext): string {
  const what = ctx.daily ? `Daily Shift #${ctx.daily.number}` : r.title;
  const page = frontPage(r, ctx.building ?? "", ctx.place ?? "", ctx.target ?? "");
  const lines = [
    `REVERSE-HEIST · ${what}`,
    `${r.won ? "🟢 Building secure" : "🔴 Breach"} · Rating ${r.rating} · ${r.score} pts`,
    `${squares(r)} ${r.apprehended}/${r.crew.length} held · ${r.crewOps.lootExtracted} bag${r.crewOps.lootExtracted === 1 ? "" : "s"} lost`,
  ];
  if (ctx.daily && ctx.daily.streak > 1) lines.push(`🔥 ${ctx.daily.streak}-day streak`);
  lines.push(`“${page.headline}”`, ctx.url);
  return lines.join("\n");
}

export type ShareOutcome = "shared" | "copied" | "failed";

/** Hands the text to the device's share sheet where there is one, otherwise copies it. */
export async function share(text: string): Promise<ShareOutcome> {
  const nav = navigator as Navigator & { share?: (d: { text: string }) => Promise<void> };
  // a share sheet on phones and tablets; a desktop's is more trouble than a paste
  if (nav.share && /Mobi|Android|iPhone|iPad/i.test(nav.userAgent)) {
    try {
      await nav.share({ text });
      return "shared";
    } catch (e) {
      // closed without sharing: nothing went wrong, and nothing should be copied behind their back
      if (e instanceof DOMException && e.name === "AbortError") return "failed";
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch {
    return "failed";
  }
}
