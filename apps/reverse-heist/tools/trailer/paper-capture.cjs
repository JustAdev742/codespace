// Prints the morning paper for the data centre night and saves it as out/paper.png.
const { chromium } = require("playwright");
const path = require("path");
const PORT = process.env.PORT || 5174;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1240, height: 900 }, deviceScaleFactor: 2.5 });
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  await p.goto(`http://localhost:${PORT}/tools/trailer/paper.html?gl=force`);
  await p.waitForFunction(() => window.paper, null, { timeout: 60000 });
  const r = await p.evaluate(() =>
    window.paper.show({ mission: "cold-aisle", seed: 2, skill: 0.6 }, [
      { kind: "tag", cam: "C19", t: 32.5, caption: "Tagged: Intruder 1" },
      { kind: "police", cam: "C01", t: 158.3, caption: "Police: On site" },
      { kind: "custody", cam: "C09", t: 166.5, caption: "Detained: 2 of 4 in custody" },
    ]),
  );
  console.log("night", r);
  await p.waitForSelector(".paper img");
  await p.waitForTimeout(500);
  await p.locator(".paper").screenshot({ path: path.join(__dirname, "out", "paper.png") });
  console.log("saved; errors", errs.slice(0, 5));
  await b.close();
})();
