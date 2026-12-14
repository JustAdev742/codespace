// The debrief's record of the night: which stills are kept, which one leads, and what the
// front page says for each way a night can end.
import { beforeEach, describe, expect, it } from "vitest";
import type { MatchResult } from "../src/sim/scoring";
import { addStill, beginReel, frontPage, leadStill, reelFor, sealReel, type Still, type StillKind } from "../src/client/lib/evidence";

const still = (kind: StillKind, n = 0): Still => ({ kind, clock: `02:1${n}:00`, camera: "C01  MAIN ENTRANCE", caption: `${kind} ${n}`, url: `data:image/jpeg;base64,${kind}${n}` });

/** a result with only what the front page reads */
function night(over: { won: boolean; crew?: number; held?: number; out?: number; tagged?: number; escaped?: number; reason?: string; police?: number | null; verified?: boolean; first?: number | null; locked?: number }): MatchResult {
  const crew = over.crew ?? 3;
  return {
    won: over.won,
    title: "First Night",
    outcome: { winner: over.won ? "security" : "crew", reason: over.reason ?? (over.won ? "intercepted" : "extracted"), summary: "" },
    crew: Array.from({ length: crew }, () => ({})),
    apprehended: over.held ?? 0,
    escaped: over.escaped ?? 0,
    crewOps: { lootExtracted: over.out ?? 0 },
    detection: { detections: over.tagged ?? 0, unseenSeconds: over.first === undefined ? 30 : over.first },
    security: { policeCalledAt: over.police === undefined ? 120 : over.police, policeVerified: over.verified ?? false, doorsLocked: over.locked ?? 2 },
  } as unknown as MatchResult;
}

describe("the reel", () => {
  beforeEach(() => beginReel("Meridian Trust", "1180 Halverson Avenue", "the vault"));
  const r = night({ won: true });

  it("belongs to the night it was sealed for and no other", () => {
    addStill(still("tag"));
    expect(reelFor(r)).toBeNull();
    sealReel(r);
    expect(reelFor(r)!.stills).toHaveLength(1);
    expect(reelFor(night({ won: true }))).toBeNull();
    // a sealed reel takes no more
    addStill(still("custody"));
    expect(reelFor(r)!.stills).toHaveLength(1);
  });

  it("starts empty for a new shift", () => {
    addStill(still("tag"));
    sealReel(r);
    beginReel("Ashcombe Auction House", "", "the strongroom");
    expect(reelFor(r)).toBeNull();
  });

  it("keeps a handful of tags, and when full gives up its oldest tag for anything else", () => {
    for (let i = 0; i < 7; i++) addStill(still("tag", i));
    for (let i = 0; i < 4; i++) addStill(still("custody", i));
    addStill(still("vault"));
    addStill(still("police"));
    addStill(still("end"));
    sealReel(r);
    const kinds = reelFor(r)!.stills.map((s) => s.kind);
    expect(kinds).toHaveLength(8);
    expect(kinds.filter((k) => k === "tag").length).toBe(1);
    expect(kinds.filter((k) => k === "custody").length).toBe(4);
    expect(kinds).toContain("vault");
    expect(kinds).toContain("end");
    // the tag that survives is the latest of the four that were kept
    expect(reelFor(r)!.stills.find((s) => s.kind === "tag")!.caption).toBe("tag 3");
  });

  it("leads a won night with an arrest and a lost one with the open vault", () => {
    for (const k of ["tag", "vault", "custody", "end"] as StillKind[]) addStill(still(k));
    addStill(still("custody", 1));
    sealReel(r);
    const reel = reelFor(r)!;
    expect(leadStill(reel, true)!.caption).toBe("custody 1");
    expect(leadStill(reel, false)!.kind).toBe("vault");
    expect(leadStill({ ...reel, stills: [] }, true)).toBeNull();
    expect(leadStill({ ...reel, stills: [still("end")] }, false)!.kind).toBe("end");
  });
});

describe("the front page", () => {
  const page = (r: MatchResult) => frontPage(r, "Meridian Trust", "1180 Halverson Avenue", "the vault");

  it("reports a whole crew in custody", () => {
    const p = page(night({ won: true, crew: 3, held: 3, tagged: 3, verified: true }));
    expect(p.headline).toBe("WHOLE GANG HELD IN FAILED MERIDIAN TRUST RAID");
    expect(p.deck).toBe("All three intruders were in custody before dawn, and nothing left the building.");
    expect(p.body.join(" ")).toContain("tagged all three intruders on camera, the first within a minute of the break-in");
    expect(p.body.join(" ")).toContain("Police, acting on a verified call, detained three at the scene.");
  });

  it("reports some held and some away", () => {
    const p = page(night({ won: true, crew: 3, held: 1, tagged: 2, escaped: 2 }));
    expect(p.headline).toBe("ONE HELD AS MERIDIAN TRUST RAID FAILS");
    expect(p.deck).toBe("One of the three intruders was detained, and nothing left the building.");
    expect(p.body).toContain("The night operator on duty tagged two of the three intruders on camera, the first within a minute of the break-in.");
    expect(p.body).toContain("Police detained one at the scene.");
    expect(p.body).toContain("Two got away without the takings.");
  });

  it("reports a raid that came to nothing", () => {
    const p = page(night({ won: true, crew: 2, held: 0, tagged: 0, reason: "held", police: null, first: null }));
    expect(p.headline).toBe("RAIDERS FLEE MERIDIAN TRUST EMPTY-HANDED");
    expect(p.deck).toBe("The building was still secure at dawn, and nothing left it.");
    expect(p.body).toContain("Nobody was identified on camera.");
    expect(p.body).toContain("Police were not called.");
  });

  it("reports a clean getaway, and says both rather than all two", () => {
    const p = page(night({ won: false, crew: 2, held: 0, out: 2, tagged: 2, police: null, first: 4, locked: 0 }));
    expect(p.headline).toBe("THIEVES WALK OUT OF MERIDIAN TRUST WITH TWO BAGS");
    expect(p.deck).toBe("Cameras picked out both intruders, but the gang reached the vault and got clear.");
    expect(p.body[0]).toBe("Thieves raided Meridian Trust, 1180 Halverson Avenue, in the early hours of this morning and escaped with two bags of valuables.");
    expect(p.body).toContain("The night operator on duty tagged both intruders on camera, the first within seconds of the break-in.");
    expect(p.body).toContain("No door in the building was locked against them.");
  });

  it("reports a raid that lost people but still got out with the take", () => {
    const p = page(night({ won: false, crew: 4, held: 1, out: 1, tagged: 1, first: 200 }));
    expect(p.headline).toBe("MERIDIAN TRUST RAIDED: ONE BAG GONE, ONE HELD");
    expect(p.deck).toBe("Cameras picked out one of the four intruders, but the gang reached the vault and got clear.");
    // spotted late: no boast about how fast
    expect(p.body).toContain("The night operator on duty tagged one of the four intruders on camera.");
  });

  it("never says more people were tagged than came, and reads without a place or a building", () => {
    const p = frontPage(night({ won: true, crew: 2, held: 2, tagged: 5 }), "", "", "");
    expect(p.headline).toBe("WHOLE GANG HELD IN FAILED FIRST NIGHT RAID");
    expect(p.body.join(" ")).toContain("tagged both intruders");
    expect(p.body[0]).toBe("An attempted raid on First Night ended with the whole gang in custody in the early hours of this morning.");
    for (const line of [p.headline, p.deck, ...p.body]) expect(line).not.toMatch(/undefined|NaN|  /);
  });
});
