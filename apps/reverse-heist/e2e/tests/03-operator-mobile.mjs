// The phone layout: bottom navigation between the CCTV, map, controls and log,
// swipe to change camera, no horizontal overflow.
export default async function ({ page: newPage, base, check, log, outline }) {
  const page = await newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await page.goto(base + "/?debug");
  await page.locator(".menu-item", { hasText: "Campaign" }).click();
  await page.getByRole("button", { name: /Night 1: First Night/ }).click();
  await page.getByRole("button", { name: /Start shift/ }).click();
  await page.locator(".ws").waitFor();
  await outline(page, "workstation (phone)");
  const nav = page.locator(".mobile-nav");
  check(await nav.isVisible(), "bottom navigation visible on a phone");
  for (const tab of ["Map", "Controls", "Log", "CCTV"]) {
    const b = nav.getByRole("tab", { name: new RegExp(tab, "i") });
    if (!(await b.count())) continue;
    await b.click();
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    log(`${tab}: data-tab=${await page.locator(".ws").getAttribute("data-tab")} overflow=${overflow}px`);
    check(overflow <= 1, `no horizontal overflow on ${tab}`);
  }
  const before = await page.evaluate(() => window.__heist.sim.op.focus);
  const box = await page.locator(".main-monitor canvas").first().boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => window.__heist.sim.op.focus);
    log("swipe:", before, "→", after);
    check(after !== before, "swiping the main monitor changes camera");
  } else check(false, "main monitor canvas found");
}
