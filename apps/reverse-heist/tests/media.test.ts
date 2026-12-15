// Video is streamed in byte ranges: phones will not play an MP4 from a server that cannot answer one.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { byteRange, serveMedia } from "../src/server/media";

describe("byteRange", () => {
  it("reads the forms a browser sends", () => {
    expect(byteRange(undefined, 1000)).toBeNull();
    expect(byteRange("bytes=0-99", 1000)).toEqual({ start: 0, end: 99 });
    expect(byteRange("bytes=900-", 1000)).toEqual({ start: 900, end: 999 });
    expect(byteRange("bytes=-100", 1000)).toEqual({ start: 900, end: 999 });
    expect(byteRange("bytes=0-5000", 1000)).toEqual({ start: 0, end: 999 });
    expect(byteRange("bytes=-5000", 1000)).toEqual({ start: 0, end: 999 });
  });
  it("refuses a range the file cannot satisfy", () => {
    expect(byteRange("bytes=1000-", 1000)).toBe("bad");
    expect(byteRange("bytes=5-2", 1000)).toBe("bad");
    expect(byteRange("bytes=-0", 1000)).toBe("bad");
  });
  it("ignores what it does not understand and sends the whole file", () => {
    expect(byteRange("items=0-5", 1000)).toBeNull();
    expect(byteRange("bytes=0-1,5-9", 1000)).toBeNull();
    expect(byteRange("bytes=-", 1000)).toBeNull();
  });
});

describe("serveMedia", () => {
  let dir = "";
  let server: Server;
  let base = "";
  const data = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "heist-media-"));
    const file = join(dir, "clip.mp4");
    writeFileSync(file, data);
    server = createServer((req, res) => serveMedia(req, res, file, data.length, { "X-Test": "1" }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const a = server.address();
    base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  });
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    rmSync(dir, { recursive: true, force: true });
  });

  it("sends the whole file, saying ranges are welcome", async () => {
    const r = await fetch(`${base}/clip.mp4`);
    expect(r.status).toBe(200);
    expect(r.headers.get("accept-ranges")).toBe("bytes");
    expect(r.headers.get("content-type")).toBe("video/mp4");
    expect(r.headers.get("x-test")).toBe("1");
    expect(Buffer.from(await r.arrayBuffer()).equals(data)).toBe(true);
  });
  it("sends just the bytes asked for", async () => {
    const r = await fetch(`${base}/clip.mp4`, { headers: { Range: "bytes=10-19" } });
    expect(r.status).toBe(206);
    expect(r.headers.get("content-range")).toBe("bytes 10-19/1000");
    expect(r.headers.get("content-length")).toBe("10");
    expect(Buffer.from(await r.arrayBuffer()).equals(data.subarray(10, 20))).toBe(true);
  });
  it("answers 416 for a range past the end", async () => {
    const r = await fetch(`${base}/clip.mp4`, { headers: { Range: "bytes=2000-" } });
    expect(r.status).toBe(416);
    expect(r.headers.get("content-range")).toBe("bytes */1000");
  });
  it("asks the browser to save it when ?download is on the link", async () => {
    const r = await fetch(`${base}/clip.mp4?download`);
    expect(r.headers.get("content-disposition")).toBe('attachment; filename="clip.mp4"');
    await r.arrayBuffer();
  });
  it("sends headers only for HEAD", async () => {
    const r = await fetch(`${base}/clip.mp4`, { method: "HEAD" });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-length")).toBe("1000");
  });
});
