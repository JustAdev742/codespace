// The crew role offline: tactical map, keyboard, tap to move, pings, then the job to the end.
export default async function ({ page: newPage, base, check, log, outline }) {
  const page = await newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(base + "/?debug");
  await page.locator(".menu-item", { hasText: "Multiplayer" }).click();
  await page.selectOption("#mp-role", "technician");
  await page.getByRole("button", { name: "Start practice" }).click();
  await page.locator(".crew canvas").waitFor();
  await outline(page, "crew screen");
  const me = () =>
    page.evaluate(() => {
      const { sim, match } = window.__heist;
      const a = sim.actorById.get(match.me);
      return { x: a.x, y: a.y, status: a.status, move: a.move, controller: a.controller, role: a.role };
    });
  const start = await me();
  check(start.role === "technician" && start.controller === "human", "playing the technician");
  await page.evaluate(() => {
    const { sim } = window.__heist;
    for (let i = 0; i < 400 && sim.criminals().some((a) => a.status === "staging"); i++) sim.step();
  });
  await page.keyboard.press("3");
  await page.waitForTimeout(300);
  check((await me()).move === "run", "3 switches to running");
  const box = await page.locator(".tac canvas").boundingBox();
  // the practice night is seeded from the clock, so the crew does not always start at the same door:
  // a point that is a short walk from one start can be out of reach from another. Try a few.
  let moved = start;
  for (const [fx, fy] of [[0.3, 0.5], [0.6, 0.4], [0.5, 0.7]]) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.waitForTimeout(2500);
    moved = await me();
    if (Math.hypot(moved.x - start.x, moved.y - start.y) > 1) break;
  }
  log("moved from", start.x.toFixed(1), start.y.toFixed(1), "to", moved.x.toFixed(1), moved.y.toFixed(1));
  check(Math.hypot(moved.x - start.x, moved.y - start.y) > 1, "click to move");

  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.4, { button: "right" });
  await page.getByRole("menuitem", { name: "Danger" }).click();
  await page.locator(".chat ul", { hasText: "Danger:" }).waitFor();

  await page.keyboard.press("?");
  await page.getByRole("dialog", { name: "Crew controls" }).waitFor();
  await page.keyboard.press("Escape");

  await page.evaluate(() => {
    const { sim } = window.__heist;
    for (let i = 0; i < 12000 && !sim.outcome; i++) sim.step();
  });
  await page.locator(".results").waitFor({ timeout: 15000 });
  const head = await page.locator(".results h1").innerText();
  log("debrief:", head);
  check(["CLEAN GETAWAY", "JOB BLOWN"].includes(head), "crew debrief");
  await page.getByRole("button", { name: "Back to multiplayer" }).click();
  await page.getByRole("button", { name: "Start practice" }).waitFor();
}
