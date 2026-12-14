import assert from "node:assert/strict";
import { test } from "node:test";
import { stripHeader, toWhatsApp, withHeader } from "../src/format.js";
import { describeNow, formatDateTime, parseLocalDateTime } from "../src/time.js";

const HEADER = "🪐 *Jovian Games Informational Agent*";

test("withHeader puts the header on top, once", () => {
  assert.equal(withHeader(HEADER, "Hello"), `${HEADER}\n\nHello`);
  for (const dupe of [
    HEADER,
    "*Jovian Games Informational Agent*",
    "Jovian games informational agent",
    "🪐 JOVIAN GAMES INFORMATIONAL AGENT:",
  ]) {
    assert.equal(withHeader(HEADER, `${dupe}\n\nHello`), `${HEADER}\n\nHello`, dupe);
  }
  assert.equal(withHeader(HEADER, ""), HEADER);
  // A mention further down is left alone.
  assert.equal(stripHeader(HEADER, "Hi\nJovian Games Informational Agent"), "Hi\nJovian Games Informational Agent");
});

test("toWhatsApp converts Markdown to WhatsApp markup", () => {
  assert.equal(toWhatsApp("## Big news\n**Frostbite** is out"), "*Big news*\n*Frostbite* is out");
  assert.equal(toWhatsApp("* one\n* two"), "- one\n- two");
  assert.equal(toWhatsApp("Join [our Discord](https://discord.gg/x)"), "Join our Discord: https://discord.gg/x");
  assert.equal(toWhatsApp("~~old~~ new"), "~old~ new");
  assert.equal(toWhatsApp("a\n\n\n\nb\n---\n"), "a\n\nb");
  // Already-correct WhatsApp markup is untouched.
  const ok = "*Bold* _italic_ ~gone~\n- item\n1. step\n> quote";
  assert.equal(toWhatsApp(ok), ok);
});

test("parseLocalDateTime reads wall-clock times in the configured zone", () => {
  // London in winter is UTC+0, in summer UTC+1.
  assert.equal(parseLocalDateTime("2026-12-18 18:00", "Europe/London")?.toISOString(), "2026-12-18T18:00:00.000Z");
  assert.equal(parseLocalDateTime("2026-07-03T18:00", "Europe/London")?.toISOString(), "2026-07-03T17:00:00.000Z");
  assert.equal(parseLocalDateTime("2026-12-18 09:30", "America/New_York")?.toISOString(), "2026-12-18T14:30:00.000Z");
  assert.equal(parseLocalDateTime("2026-12-18 09:30", "Asia/Kolkata")?.toISOString(), "2026-12-18T04:00:00.000Z");
  // Right after the spring-forward change (02:00 -> 03:00 on 29 March 2026 in London).
  assert.equal(parseLocalDateTime("2026-03-29 03:30", "Europe/London")?.toISOString(), "2026-03-29T02:30:00.000Z");
  for (const bad of ["Friday 6pm", "2026-02-30 10:00", "2026-13-01 10:00", "2026-12-18 25:00", ""]) {
    assert.equal(parseLocalDateTime(bad, "Europe/London"), null, bad);
  }
});

test("dates are written in the configured zone", () => {
  const at = new Date("2026-12-18T18:00:00Z");
  assert.equal(formatDateTime(at, "Europe/London"), "Fri 18 Dec 2026, 18:00");
  assert.match(describeNow(at, "America/New_York"), /^Friday 18 December 2026, 13:00 (EST|GMT-5) \(America\/New_York\)$/);
});
