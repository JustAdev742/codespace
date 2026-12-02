// Two tabs of the same browser share one saved player. The newer tab takes the
// seat; the older one must stop reconnecting (no tug of war) and offer to take
// the seat back.
export default async function ({ browser, base, check, log }) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  const watch = (p) => {
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  };
  const a = await ctx.newPage();
  watch(a);
  await a.goto(base + "/");
  await a.locator(".menu-item", { hasText: "Multiplayer" }).click();
  await a.getByText("Connected to the match server").waitFor({ timeout: 10000 });
  await a.getByRole("button", { name: "Create room" }).click();
  await a.locator(".room-code").waitFor();
  const code = (await a.locator(".room-code").textContent()).trim();

  const b = await ctx.newPage();
  watch(b);
  await b.goto(base + "/");
  await b.locator(".menu-item", { hasText: "Multiplayer" }).click();
  await b.locator(".room-code").waitFor({ timeout: 10000 });
  check((await b.locator(".room-code").textContent()).trim() === code, "second tab resumes the same room");
  await a.getByText("Playing somewhere else").waitFor({ timeout: 10000 });

  // no tug of war: both stay where they are
  await a.waitForTimeout(4000);
  check(await a.getByText("Playing somewhere else").isVisible(), "first tab stays parked");
  check(await b.locator(".room-code").isVisible(), "second tab keeps the seat");
  const health = await (await fetch(base + "/api/health")).json();
  log("server players connected:", health.players);

  await a.getByRole("button", { name: "Play here instead" }).click();
  await a.locator(".room-code").waitFor({ timeout: 10000 });
  await b.getByText("Playing somewhere else").waitFor({ timeout: 10000 });
  log("seat moved back to the first tab");
  if (errors.length) throw new Error("console errors:\n  " + errors.join("\n  "));
  await ctx.close();
}
