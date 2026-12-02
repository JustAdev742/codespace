// Menu, manual, settings persistence, campaign locks and an Endless Night start/quit.
export default async function ({ page: newPage, base, check, log, outline }) {
  const page = await newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(base + "/");
  await page.getByText("HEIST").first().waitFor();
  const items = await page.locator(".menu-item strong").allTextContents();
  log("menu:", items.join(" · "));
  check(items.length >= 5, "menu lists every mode");
  await outline(page, "menu");

  await page.locator(".menu-item", { hasText: "Operator manual" }).click();
  await page.getByRole("heading", { level: 1 }).waitFor();
  await outline(page, "operator manual");
  await page.getByRole("button", { name: /Back|Menu/ }).first().click();

  // settings persist across a reload
  await page.locator(".menu-item", { hasText: "Settings" }).click();
  await page.fill("#s-name", "Test Desk");
  await page.selectOption("#s-fps", "24");
  await page.reload();
  await page.locator(".menu-item", { hasText: "Settings" }).click();
  check((await page.inputValue("#s-name")) === "Test Desk", "operator name saved");
  check((await page.inputValue("#s-fps")) === "24", "frame rate saved");
  await page.getByRole("button", { name: "← Back" }).click();

  // a fresh profile has night 1 open and night 2 locked
  await page.locator(".menu-item", { hasText: "Campaign" }).click();
  const n1 = page.getByRole("button", { name: /Night 1: First Night/ });
  check(await n1.isEnabled(), "night 1 open");
  const n2 = page.getByRole("button", { name: /Night 2: .*\(locked\)/ });
  check((await n2.count()) === 1 && (await n2.isDisabled()), "night 2 locked");
  await outline(page, "campaign");
  await n1.click();
  await page.getByRole("button", { name: /Start shift/ }).waitFor();
  await outline(page, "briefing");
  await page.getByRole("button", { name: "← Campaign" }).click();
  await page.getByRole("button", { name: /Menu/ }).first().click();

  // endless: start night 1, then abandon through the menu
  await page.locator(".menu-item", { hasText: "Endless" }).click();
  await outline(page, "endless");
  await page.getByRole("button", { name: "Start night 1" }).click();
  await page.locator(".ws").waitFor();
  await outline(page, "workstation");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor();
  await page.getByRole("button", { name: "Abandon shift" }).click();
  // back on the Endless screen, with the run still resumable
  await page.getByRole("button", { name: /Start night 1/ }).waitFor();
  await page.getByRole("button", { name: "← Menu" }).click();
  await page.locator(".menu-item").first().waitFor();
}
