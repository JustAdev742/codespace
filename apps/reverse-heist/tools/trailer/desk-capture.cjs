// Films the real operator desk on a replayed night, frame by frame on a virtual clock.
// CSS animations are stepped on the same clock, so the UI moves at true speed in the film.
const { chromium } = require("playwright");
const fs = require("fs");
const SPEC = JSON.parse(process.env.SPEC);
const FRAMES = +(process.env.FRAMES || 30);
const OUT = process.env.OUT || "desk";
const SETTLE = +(process.env.SETTLE || 1500);
const SCALE = +(process.env.SCALE || 2.5);
const ACTIONS = JSON.parse(process.env.ACTIONS || "[]"); // [[frame, "select"|"click", selector, value?]]
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1536, height: 864 }, deviceScaleFactor: SCALE });
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  await p.clock.install({ time: new Date("2026-12-15T02:00:00Z") });
  await p.goto("http://localhost:" + (process.env.PORT || 5174) + "/tools/trailer/desk.html?gl=force&debug");
  await p.waitForFunction(() => window.desk, null, { timeout: 60000 });
  await p.clock.pauseAt(new Date("2026-12-15T02:00:30Z"));
  console.log("started at", await p.evaluate((s) => window.desk.start(s), SPEC));
  await p.evaluate(() => {
    window.__vt = () => {
      const now = performance.now();
      for (const a of document.getAnimations()) {
        if (a.__t0 === undefined) a.__t0 = now;
        const t = now - a.__t0;
        const end = a.effect && a.effect.getComputedTiming().endTime;
        if (Number.isFinite(end) && t >= end) {
          if (a.playState !== "finished") a.finish();
        } else {
          a.pause();
          a.currentTime = t;
        }
      }
    };
  });
  // let the desk boot and the models arrive (real time for the downloads, virtual time for the desk)
  for (let i = 0; i < SETTLE / 100; i++) {
    await p.clock.runFor(100);
    await new Promise((r) => setTimeout(r, 60));
  }
  fs.mkdirSync(OUT, { recursive: true });
  let acc = 0;
  const t0 = Date.now();
  for (let f = 0; f < FRAMES; f++) {
    for (const [af, kind, sel, val] of ACTIONS) {
      if (af !== f) continue;
      if (kind === "select") await p.selectOption(sel, val);
      else if (kind === "click") await p.click(sel);
    }
    acc += 1000 / 30;
    const ms = Math.round(acc);
    acc -= ms;
    await p.clock.runFor(ms);
    await p.evaluate(() => window.__vt());
    await p.screenshot({ path: `${OUT}/${String(f).padStart(4, "0")}.jpg`, type: "jpeg", quality: 92 });
    if (f % 30 === 0) console.log("frame", f, "sim", (await p.evaluate(() => window.desk.t())).toFixed(1), ((Date.now() - t0) / (f + 1)).toFixed(0), "ms/frame");
  }
  console.log("errors", errs.slice(0, 5));
  await b.close();
})();
