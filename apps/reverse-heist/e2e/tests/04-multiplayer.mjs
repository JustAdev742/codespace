// Two players on two devices through the real server: host at the operator's
// desk on a laptop, guest as the crew leader on a phone via the invite link.
// Covers room codes, seats, ready/start, countdown, commands both ways, radio,
// reconnection after a reload, the end of the match and the rematch lobby.
export default async function ({ page: newPage, base, check, log, shots, outline }) {
  const host = await newPage({ viewport: { width: 1440, height: 900 } });
  const guest = await newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  await host.goto(base + "/");
  await host.locator(".menu-item", { hasText: "Multiplayer" }).click();
  await host.getByText("Connected to the match server").waitFor({ timeout: 10000 });

  // a wrong code is reported, not swallowed
  await host.fill("#mp-code", "ZZZZZ");
  await host.getByRole("button", { name: "Join", exact: true }).click();
  await host.getByText(/No room ZZZZZ/).waitFor();

  await host.fill("#mp-name", "Desk");
  await host.getByRole("button", { name: "Create room" }).click();
  await host.locator(".room-code").waitFor();
  const code = (await host.locator(".room-code").textContent()).trim();
  log("room", code);

  await guest.goto(base + "/?room=" + code);
  await guest.getByText("Connected to the match server").waitFor({ timeout: 10000 });
  check((await guest.inputValue("#mp-code")) === code, "invite link fills in the code");
  await guest.fill("#mp-name", "Runner");
  await guest.getByRole("button", { name: "Join", exact: true }).click();
  await guest.locator(".seat.mine").waitFor();
  check((await guest.locator(".seat.mine").innerText()).includes("Leader"), "guest seated as the crew leader");
  await outline(host, "lobby (host)");
  await outline(guest, "lobby (guest)");

  // the host shrinks the crew: everyone sees it, ready flags reset
  await host.getByRole("group", { name: "Crew size" }).getByRole("button", { name: "2", exact: true }).click();
  await guest.waitForFunction(() => document.querySelectorAll(".seat").length === 3);
  await host.getByRole("group", { name: "Shift length" }).getByRole("button", { name: "6:00" }).click();

  const start = host.getByRole("button", { name: "Start match" });
  check(await start.isDisabled(), "cannot start before the guest is ready");
  await guest.getByRole("button", { name: "Ready up" }).click();
  await host.waitForFunction(() => !document.querySelector(".lobby-actions button")?.disabled);
  await start.click();
  await guest.locator(".countdown").waitFor();
  await host.locator(".ws").waitFor({ timeout: 15000 });
  await guest.locator(".crew").waitFor({ timeout: 15000 });

  // operator command goes through the server and comes back in the next snapshot
  const lock = host.getByRole("group", { name: "Stairwell North (L0) mode" }).getByRole("button", { name: "L" });
  await lock.click();
  await host.waitForFunction(() =>
    [...document.querySelectorAll('[role="group"]')].some((g) => g.getAttribute("aria-label") === "Stairwell North (L0) mode" && g.querySelector('button[aria-pressed="true"]')?.textContent === "L"),
  );

  // the crew waits for its planning window, then moves on the guest's tap
  await guest.waitForFunction(() => !document.querySelector(".tac-banner"), null, { timeout: 20000 });
  // the map follows the guest, who starts outside at the building's edge: tap
  // in a few directions until one lands somewhere walkable
  const box = await guest.locator(".tac canvas").boundingBox();
  let moved = false;
  for (const [dx, dy] of [[-0.3, 0], [0, -0.25], [0, 0.25], [0.3, 0], [-0.25, -0.2]]) {
    await guest.touchscreen.tap(box.x + box.width * (0.5 + dx), box.y + box.height * (0.5 + dy));
    await guest.waitForTimeout(500);
    const toasts = await guest.locator(".toast").allTextContents();
    if (!toasts.length) {
      moved = true;
      break;
    }
    log("tap refused:", toasts.join(" | "));
    await guest.waitForFunction(() => !document.querySelector(".toast"), null, { timeout: 5000 });
  }
  check(moved, "the server accepted a move order from a tap");

  // radio: quick phrase from the sheet
  await guest.getByRole("button", { name: /Team · Objective · Radio/ }).click();
  await guest.getByRole("button", { name: "In position" }).click();
  await guest.locator(".chat ul", { hasText: "In position" }).waitFor();
  if (shots) await guest.screenshot({ path: shots + "/e2e-guest.png" });

  // reload mid-match: same seat, back in the crew screen
  await guest.reload();
  await guest.locator(".crew canvas").waitFor({ timeout: 15000 });
  log("guest reconnected after reload");

  // the server runs fast in tests: wait for the end of the match on both sides
  await host.locator(".results").waitFor({ timeout: 90000 });
  await guest.locator(".results").waitFor({ timeout: 30000 });
  const hh = await host.locator(".results h1").innerText();
  const gh = await guest.locator(".results h1").innerText();
  log("host debrief:", hh, "· guest debrief:", gh);
  check(["BUILDING SECURE", "BREACH"].includes(hh), "operator debrief");
  check(["CLEAN GETAWAY", "JOB BLOWN"].includes(gh), "crew debrief from the crew's side");
  await outline(host, "results (operator)");
  await outline(guest, "results (crew)");
  check((hh === "BUILDING SECURE") === (gh === "JOB BLOWN"), "both sides agree on the outcome");
  for (const [who, pg] of [["host", host], ["guest", guest]]) {
    const max = Number(await pg.getByRole("slider", { name: "Replay time" }).getAttribute("max"));
    check(max > 10, `${who} has the night replay from the server (${max} s)`);
  }

  // rematch: the host reopens the lobby for both
  await host.getByRole("button", { name: "Back to the lobby" }).click();
  await host.locator(".room-code").waitFor();
  await guest.locator(".room-code").waitFor();
  check((await guest.getByRole("button", { name: "Ready up" }).count()) === 1, "guest can ready up again");
}
