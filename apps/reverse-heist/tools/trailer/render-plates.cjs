// Renders every plate the edit needs into out/plates/<id>/NNNN.jpg (1920x1080, 30 fps).
// ONLY=p01,p02 renders just those; FORCE=1 renders plates that already exist.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const PORT = process.env.PORT || 5174;
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;
const OUT = path.join(__dirname, "out", "plates");
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 800, height: 600 } });
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  await p.goto(`http://localhost:${PORT}/tools/trailer/director.html?gl=force`);
  await p.waitForFunction(() => window.director, null, { timeout: 60000 });
  let plates = await p.evaluate(() => window.director.plates());
  if (ONLY) plates = plates.filter((x) => ONLY.includes(x.id));
  plates.sort((a, b) => (JSON.stringify(a.spec.night) < JSON.stringify(b.spec.night) ? -1 : JSON.stringify(a.spec.night) > JSON.stringify(b.spec.night) ? 1 : a.spec.t0 - b.spec.t0));
  // the first frame starts the model downloads; wait for them
  await p.evaluate((s) => window.director.plate(s, 0, 0.5, 320, 180), plates[0].spec);
  console.log("models", await p.evaluate(() => window.director.warmUp()));
  const t0 = Date.now();
  let n = 0;
  for (const pl of plates) {
    const dir = path.join(OUT, pl.id);
    if (!process.env.FORCE && fs.existsSync(path.join(dir, String(pl.frames - 1).padStart(4, "0") + ".jpg"))) continue;
    fs.mkdirSync(dir, { recursive: true });
    // half a second of pre-roll lets doors, lights and walk cycles settle into the shot
    for (let f = -15; f < 0; f++) await p.evaluate(([s, f]) => window.director.plate(s, f, 0.5, 1920, 1080).length, [pl.spec, f]);
    for (let f = 0; f < pl.frames; f++) {
      const url = await p.evaluate(([s, f]) => window.director.plate(s, f, 0.93, 1920, 1080), [pl.spec, f]);
      fs.writeFileSync(path.join(dir, String(f).padStart(4, "0") + ".jpg"), Buffer.from(url.split(",")[1], "base64"));
      n++;
    }
    console.log(pl.id, pl.frames, "frames", ((Date.now() - t0) / Math.max(1, n)).toFixed(0), "ms/frame");
  }
  console.log("done", n, "frames; errors", errs.slice(0, 5));
  await b.close();
})();
