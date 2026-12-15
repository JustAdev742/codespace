// Composes the trailer frame by frame and encodes it.
//   FRAMES=100,450,900 node render-trailer.cjs   -> out/preview/NNNN.jpg for a look at single frames
//   node render-trailer.cjs                       -> out/trailer-video.mp4 (video only; mix.sh adds the sound)
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const PORT = process.env.PORT || 5174;
const OUT = path.join(__dirname, "out");
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 800, height: 600 } });
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  await p.goto(`http://localhost:${PORT}/tools/trailer/director.html`);
  await p.waitForFunction(() => window.director, null, { timeout: 60000 });
  const edl = await p.evaluate(() => window.director.loadEdl());
  const total = Math.round(edl.length * edl.fps);
  if (process.env.FRAMES) {
    fs.mkdirSync(path.join(OUT, "preview"), { recursive: true });
    for (const f of process.env.FRAMES.split(",").map(Number)) {
      const url = await p.evaluate((f) => window.director.frame(f, 0.9), f);
      fs.writeFileSync(path.join(OUT, "preview", String(f).padStart(4, "0") + ".jpg"), Buffer.from(url.split(",")[1], "base64"));
    }
    console.log("preview done; errors", errs.slice(0, 5));
    await b.close();
    return;
  }
  const from = +(process.env.FROM || 0);
  const to = Math.min(total, +(process.env.TO || total));
  const dest = process.env.DEST || path.join(OUT, "trailer-video.mp4");
  const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(edl.fps), "-c:v", "mjpeg", "-i", "-", "-c:v", "libx264", "-preset", "slow", "-crf", process.env.CRF || "14", "-pix_fmt", "yuv420p", "-r", String(edl.fps), dest], { stdio: ["pipe", "inherit", "inherit"] });
  const t0 = Date.now();
  for (let f = from; f < to; f++) {
    const url = await p.evaluate((f) => window.director.frame(f, 0.95), f);
    const buf = Buffer.from(url.split(",")[1], "base64");
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
    if (f % 150 === 0) console.log("frame", f, "/", to, ((Date.now() - t0) / (f - from + 1)).toFixed(0), "ms/frame");
  }
  ff.stdin.end();
  await new Promise((r) => ff.on("close", r));
  console.log("encoded", dest, "errors", errs.slice(0, 5));
  await b.close();
})();
