// Video is streamed from disk in byte ranges rather than read whole into memory: phones will not
// play an MP4 from a server that cannot answer a range request, and a seek asks for one too.

import { createReadStream } from "node:fs";
import { basename } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

/** files served this way, with their content types */
export const STREAMED: Record<string, string> = {
  ".mp4": "video/mp4",
};

/**
 * The byte range a `Range` header asks for in a file of `size` bytes: null to send the whole file,
 * "bad" when the range cannot be satisfied (answer 416). A header this server does not understand
 * (another unit, several ranges, a typo) is ignored and the whole file sent, as the HTTP spec allows.
 */
export function byteRange(header: string | undefined, size: number): { start: number; end: number } | null | "bad" {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start: number;
  let end: number;
  if (m[1] === "") {
    // the last N bytes
    const n = Number(m[2]);
    if (n === 0) return "bad";
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return "bad";
  return { start, end };
}

/** Streams a file, whole or in the range asked for; `?download` in the URL makes the browser save it. */
export function serveMedia(req: IncomingMessage, res: ServerResponse, file: string, size: number, headers: Record<string, string>) {
  const url = new URL(req.url ?? "/", "http://x");
  const type = STREAMED[file.slice(file.lastIndexOf(".")).toLowerCase()] ?? "application/octet-stream";
  const base: Record<string, string> = { ...headers, "Content-Type": type, "Accept-Ranges": "bytes" };
  if (url.searchParams.has("download")) base["Content-Disposition"] = `attachment; filename="${basename(file).replace(/[^\w.-]/g, "_")}"`;
  const r = byteRange(req.headers.range, size);
  if (r === "bad") {
    res.writeHead(416, { ...base, "Content-Range": `bytes */${size}` }).end();
    return;
  }
  const { start, end } = r ?? { start: 0, end: size - 1 };
  res.writeHead(r ? 206 : 200, {
    ...base,
    "Content-Length": String(size === 0 ? 0 : end - start + 1),
    ...(r ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
  });
  if (req.method === "HEAD" || size === 0) {
    res.end();
    return;
  }
  const stream = createReadStream(file, { start, end });
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}
