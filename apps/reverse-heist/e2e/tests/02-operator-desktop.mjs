// A full campaign night at the desk: pick feeds, lock doors, tag an intruder on
// camera, call it in, then fast-forward to the debrief and check progression.
const step = (page, n) => page.evaluate((n) => { const { sim } = window.__heist; for (let i = 0; i < n && !sim.outcome; i++) sim.step(); }, n);

export default async function ({ page: newPage, base, check, log }) {
  const page = await newPage({ viewport: { width: 1600, height: 950 } });
  await page.goto(base + "/?debug");
  await page.locator(".menu-item", { hasText: "Campaign" }).click();
  await page.getByRole("button", { name: /Night 1: First Night/ }).click();
  await page.getByRole("button", { name: /Start shift/ }).click();
  await page.locator(".ws").waitFor();
  const thumbs = await page.locator(".thumbs canvas").count();
  log("wall thumbnails:", thumbs);
  check(thumbs >= 4, "CCTV wall shows feeds");

  // main monitor follows the picker, and the server-side view knows it
  await page.selectOption("#feed-pick", "C03");
  await page.waitForTimeout(400);
  const focus = await page.evaluate(() => window.__heist.sim.op.focus);
  check(focus === "C03", `focused feed is C03 (got ${focus})`);

  // lockdown from the control deck changes the simulated door
  await page.getByRole("group", { name: "Stairwell North (L0) mode" }).getByRole("button", { name: "L" }).click();
  await page.waitForTimeout(300);
  const mode = await page.evaluate(() => { const { sim } = window.__heist; return sim.doors[sim.map.doorById.get("d_stairs_l0_n").index].mode; });
  check(mode === "lockdown", `stairwell locked down (got ${mode})`);

  // wait for the crew to show up on a camera, then tag them by clicking the picture
  let target = null;
  for (let i = 0; i < 80 && !target; i++) {
    await step(page, 15);
    await page.waitForTimeout(120);
    target = await page.evaluate(() => {
      const v = window.__heist.match.current().view;
      const a = v.actors.find((x) => x.kind === "person" && x.look === "crew" && x.feeds.length && !x.tagged);
      return a ? { id: a.id, feed: a.feeds[0] } : null;
    });
  }
  check(target, "an intruder appeared on a camera");
  await page.selectOption("#feed-pick", target.feed);
  await page.getByRole("button", { name: /Pause \(Space\)/ }).click();
  await page.waitForTimeout(500);
  const pt = await page.evaluate((t) => {
    const s = [...window.__heistFeeds].find((x) => x.large);
    const hit = s.hits.find((h) => h.id === t.id) || s.hits[0];
    if (!hit) return null;
    const r = s.canvas.getBoundingClientRect();
    return { x: r.left + hit.x + hit.w / 2, y: r.top + hit.y + hit.h / 2 };
  }, target);
  check(pt, "intruder is clickable on the main monitor");
  await page.mouse.click(pt.x, pt.y);
  await page.getByRole("button", { name: /Resume \(Space\)/ }).click();
  await page.waitForTimeout(500);
  const tracks = await page.evaluate(() => window.__heist.match.current().view.tracks.length);
  log("tracks after tagging:", tracks);
  check(tracks > 0, "tagging created a track");

  await page.keyboard.press("p");
  await page.waitForTimeout(400);
  const police = await page.evaluate(() => window.__heist.sim.police.called);
  check(police, "police called with P");

  // to the end of the night
  await page.evaluate(() => { const { sim } = window.__heist; for (let i = 0; i < 12000 && !sim.outcome; i++) sim.step(); });
  await page.locator(".results").waitFor({ timeout: 15000 });
  const head = await page.locator(".results h1").innerText();
  log("debrief:", head);
  check(["BUILDING SECURE", "BREACH"].includes(head), "debrief verdict");
  // the night replay: scrub to the middle, then play
  const scrub = page.getByRole("slider", { name: "Replay time" });
  const end = Number(await scrub.getAttribute("max"));
  check(end > 30, `replay covers the night (${end} s)`);
  await scrub.fill(String(Math.round(end / 2)));
  const at = await page.locator(".replay-canvas").getAttribute("aria-label");
  check(/^Replay at \d+:\d\d of /.test(at ?? ""), "replay describes the moment shown");
  await page.getByRole("button", { name: "Play replay" }).click();
  await page.waitForTimeout(600);
  const later = Number(await scrub.inputValue());
  check(later > Math.round(end / 2), `replay plays (${Math.round(end / 2)} → ${later} s)`);
  log("replay:", (await page.locator(".replay-jump").count()) + " key moments");
  const save = await page.evaluate(() => JSON.parse(localStorage.getItem("reverse-heist/save/v1")));
  check(save.profile.matches === 1, "match recorded in the profile");
  check(save.campaign["first-night"]?.attempts === 1, "campaign attempt recorded");
}
