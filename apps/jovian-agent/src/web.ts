import path from "node:path";
import { createHmac } from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import QRCode from "qrcode";
import type { Bot, GroupInfo } from "./bot.js";
import { keySource } from "./claude.js";
import type { Config } from "./config.js";
import { stripHeader } from "./format.js";
import { converse, WEB_CHAT, type Inbox } from "./inbox.js";
import { handleMcp } from "./mcp.js";
import { isValidTimeZone, parseNumbers, safeEqual, verifyPassword, type Settings } from "./settings.js";
import type { Image, Store } from "./store.js";
import type { WhatsAppStatus } from "./whatsapp.js";

/** What the website can do with the WhatsApp connection. */
export interface WhatsAppControl {
  status(): WhatsAppStatus;
  link(phone?: string): Promise<{ pairingCode?: string }>;
  reconnect(): Promise<void>;
  unlink(): Promise<void>;
  listGroups(): Promise<GroupInfo[]>;
}

export interface WebDeps {
  config: Config;
  settings: Settings;
  store: Store;
  bot: Bot;
  inbox: Inbox;
  whatsapp: WhatsAppControl;
  /** Returns undefined when the key works, else what's wrong. */
  testKey: (apiKey: string) => Promise<string | undefined>;
  /** Called after settings change (re-applies them, re-learns admin ids). */
  onSettingsChanged: () => void;
  /** e.g. https://jovian-agent.onrender.com; worked out from each request when not set. */
  publicUrl?: string;
  env?: NodeJS.ProcessEnv;
  log?: (message: string) => void;
}

const COOKIE = "jovian_session";
const SESSION_DAYS = 30;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Counts failed password or setup-code attempts per IP. */
class Limiter {
  private readonly hits = new Map<string, { count: number; reset: number }>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}
  check(key: string): void {
    const entry = this.hits.get(key);
    if (entry && entry.reset > Date.now() && entry.count >= this.max) {
      throw new HttpError(429, "Too many wrong attempts. Wait 15 minutes and try again.");
    }
  }
  fail(key: string): void {
    const now = Date.now();
    const entry = this.hits.get(key);
    if (!entry || entry.reset <= now) this.hits.set(key, { count: 1, reset: now + this.windowMs });
    else entry.count++;
  }
}

export function createWebApp(deps: WebDeps): express.Express {
  const { config, settings, store, bot, inbox, whatsapp } = deps;
  const env = deps.env ?? process.env;
  const log = deps.log ?? ((m: string) => console.log(m));
  const limiter = new Limiter(10, 15 * 60_000);
  const publicDir = path.resolve(import.meta.dirname, "../public");

  const envPassword = () => env.DASHBOARD_PASSWORD?.trim() || "";
  const setupDone = () => Boolean(envPassword() || settings.get().passwordHash);
  const checkPassword = (password: string) => {
    if (envPassword()) return safeEqual(password, envPassword());
    const hash = settings.get().passwordHash;
    return hash ? verifyPassword(password, hash) : false;
  };
  const sign = (value: string) => createHmac("sha256", settings.get().sessionSecret).update(value).digest("base64url");
  const sessionToken = () => {
    const expires = String(Date.now() + SESSION_DAYS * 86_400_000);
    return `${expires}.${sign(expires)}`;
  };
  const validSession = (token: string | undefined) => {
    if (!token || !setupDone()) return false;
    const [expires, signature] = token.split(".");
    return Boolean(expires && signature && Number(expires) > Date.now() && safeEqual(signature, sign(expires)));
  };
  const baseUrl = (req: Request) => deps.publicUrl || `${req.protocol}://${req.get("host")}`;
  const connectorUrl = (req: Request) => `${baseUrl(req)}/mcp/${settings.get().mcpToken}`;

  const app = express();
  app.set("trust proxy", 1); // Render (and most hosts) put a proxy in front
  app.disable("x-powered-by");

  app.use((_req, res, next) => {
    res.set({
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    next();
  });

  app.get("/healthz", (_req, res) => {
    res.type("text").send("ok");
  });

  // --- Claude connector (MCP). The secret token in the URL is the password. ---
  app.post("/mcp/:token", express.json({ limit: "1mb" }), async (req, res) => {
    if (!safeEqual(String(req.params.token), settings.get().mcpToken)) {
      res.status(404).json({ error: "Unknown connector link. Copy the current one from the website." });
      return;
    }
    await handleMcp(req, res, {
      config,
      bot,
      inbox,
      whatsappSummary: () => describeWhatsApp(whatsapp.status()),
    });
  });
  app.all("/mcp/:token", (_req, res) => {
    res.set("Allow", "POST").status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
  });

  app.use(express.static(publicDir, { index: false }));
  const page = (_req: Request, res: Response) => res.sendFile(path.join(publicDir, "index.html"));
  app.get("/", page);
  app.get("/setup/:code", page);

  // --- JSON API -------------------------------------------------------------
  const api = express.Router();
  api.use(express.json({ limit: "12mb" }));
  // Only the website's own scripts send this header, and browsers won't let other sites add it.
  api.use((req, _res, next) => {
    if (req.method !== "GET" && req.get("x-jovian") !== "1") throw new HttpError(403, "Missing request header.");
    next();
  });

  const login = (res: Response) =>
    res.cookie(COOKIE, sessionToken(), {
      httpOnly: true,
      sameSite: "lax",
      secure: res.req.secure,
      maxAge: SESSION_DAYS * 86_400_000,
      path: "/",
    });

  api.post("/setup", async (req, res) => {
    const ip = req.ip ?? "unknown";
    limiter.check(ip);
    const { code, password, apiKey, timezone } = req.body as Record<string, string | undefined>;
    if (setupDone()) throw new HttpError(409, "This agent is already set up. Log in instead.");
    if (!code || !safeEqual(code, settings.get().setupCode)) {
      limiter.fail(ip);
      throw new HttpError(403, "This setup link isn't valid. Copy the latest one from the logs.");
    }
    if (!password || password.length < 8) throw new HttpError(400, "Choose a password of at least 8 characters.");
    if (apiKey?.trim()) {
      const problem = await deps.testKey(apiKey.trim());
      if (problem) throw new HttpError(400, `Claude API key: ${problem}`);
      settings.update({ apiKey: apiKey.trim() });
    }
    if (timezone && isValidTimeZone(timezone)) settings.update({ timezone });
    settings.setPassword(password);
    deps.onSettingsChanged();
    log("Setup finished: website password set.");
    login(res).json({ ok: true });
  });

  api.post("/login", (req, res) => {
    const ip = req.ip ?? "unknown";
    limiter.check(ip);
    const { password } = req.body as { password?: string };
    if (!setupDone()) throw new HttpError(409, "Set the agent up first, with the setup link from the logs.");
    if (!password || !checkPassword(password)) {
      limiter.fail(ip);
      throw new HttpError(401, "Wrong password.");
    }
    login(res).json({ ok: true });
  });

  api.post("/logout", (_req, res) => {
    res.clearCookie(COOKIE, { path: "/" }).json({ ok: true });
  });

  // Everything below needs a login.
  api.use((req, res, next) => {
    if (validSession(readCookie(req, COOKIE))) return next();
    res.status(401).json({ error: "Log in first.", setupDone: setupDone() });
  });

  let qrCache: { qr: string; image: string } | undefined;
  const qrImage = async (qr: string) => {
    if (qrCache?.qr !== qr) qrCache = { qr, image: await QRCode.toDataURL(qr, { margin: 2, width: 288, errorCorrectionLevel: "L" }) };
    return qrCache.image;
  };

  api.get("/state", async (req, res) => {
    const after = Number(req.query.after ?? 0) || 0;
    const wa = whatsapp.status();
    const key = keySource(settings.get().apiKey, env);
    res.json({
      whatsapp: { ...wa, qr: undefined, qrImage: wa.state === "waiting_for_scan" && wa.qr ? await qrImage(wa.qr) : undefined },
      claude: { ...key, model: config.model },
      group: store.target ?? null,
      draft: Boolean(store.getDraft(WEB_CHAT)),
      scheduled: store.scheduled.length,
      settings: {
        timezone: config.timezone,
        adminNumbers: config.adminNumbers,
        autoPublish: config.autoPublish,
        passwordFromEnv: Boolean(envPassword()),
      },
      connectorUrl: connectorUrl(req),
      header: config.header,
      messages: inbox.since(WEB_CHAT, after).map((m) => ({ ...m, text: m.from === "agent" ? stripHeader(config.header, m.text) : m.text })),
    });
  });

  api.post("/key", async (req, res) => {
    const { apiKey } = req.body as { apiKey?: string };
    const key = apiKey?.trim() ?? "";
    const problem = await deps.testKey(key);
    if (problem) throw new HttpError(400, problem);
    settings.update({ apiKey: key });
    log("Claude API key saved from the website.");
    res.json({ ok: true });
  });

  api.delete("/key", (_req, res) => {
    settings.update({ apiKey: undefined });
    res.json({ ok: true });
  });

  api.post("/whatsapp/link", async (req, res) => {
    const { phone } = req.body as { phone?: string };
    res.json(await whatsapp.link(phone?.trim() ? phone : undefined));
  });

  api.post("/whatsapp/reconnect", async (_req, res) => {
    await whatsapp.reconnect();
    res.json({ ok: true });
  });

  api.post("/whatsapp/unlink", async (_req, res) => {
    await whatsapp.unlink();
    res.json({ ok: true });
  });

  api.get("/groups", async (_req, res) => {
    if (whatsapp.status().state !== "connected") throw new HttpError(409, "Link WhatsApp first.");
    res.json({ groups: await whatsapp.listGroups(), current: store.target?.jid ?? null });
  });

  api.post("/group", async (req, res) => {
    const { jid } = req.body as { jid?: string };
    const group = (await whatsapp.listGroups()).find((g) => g.jid === jid);
    if (!group) throw new HttpError(404, "This WhatsApp account isn't in that group.");
    store.setTarget({ jid: group.jid, name: group.name });
    res.json({ ok: true, group });
  });

  api.post("/settings", (req, res) => {
    const body = req.body as { timezone?: string; adminNumbers?: string | string[]; autoPublish?: boolean };
    if (body.timezone !== undefined) {
      if (!isValidTimeZone(body.timezone)) throw new HttpError(400, `"${body.timezone}" isn't a time zone. Try one like Europe/London.`);
      settings.update({ timezone: body.timezone });
    }
    if (body.adminNumbers !== undefined) settings.update({ adminNumbers: parseNumbers(body.adminNumbers) });
    if (body.autoPublish !== undefined) settings.update({ autoPublish: Boolean(body.autoPublish) });
    deps.onSettingsChanged();
    res.json({ ok: true });
  });

  api.post("/chat", async (req, res) => {
    const { text, image } = req.body as { text?: string; image?: { data?: string; mimetype?: string } };
    let picture: Image | undefined;
    if (image?.data) {
      if (!image.mimetype || !IMAGE_TYPES.includes(image.mimetype)) throw new HttpError(400, "Send a JPEG, PNG, GIF or WebP picture.");
      picture = { data: Buffer.from(image.data, "base64"), mimetype: image.mimetype };
    }
    if (!text?.trim() && !picture) throw new HttpError(400, "Type a message first.");
    await converse(bot, inbox, { text: text?.trim() ?? "", from: "you", image: picture });
    res.json({ ok: true });
  });

  api.post("/chat/clear", (_req, res) => {
    inbox.clear(WEB_CHAT);
    res.json({ ok: true });
  });

  api.post("/connector/rotate", (req, res) => {
    settings.rotateConnector();
    res.json({ ok: true, connectorUrl: connectorUrl(req) });
  });

  api.use((_req, _res, next) => next(new HttpError(404, "Not found.")));
  app.use("/api", api);

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    const status = (error as { status?: number; type?: string }).status;
    if (status === 413) {
      res.status(413).json({ error: "That picture is too big. Send one under 8 MB." });
      return;
    }
    if (status === 400 && (error as { type?: string }).type === "entity.parse.failed") {
      res.status(400).json({ error: "Bad request." });
      return;
    }
    log(`Website error: ${error instanceof Error ? error.stack : error}`);
    if (!res.headersSent) res.status(500).json({ error: error instanceof Error ? error.message : "Something went wrong." });
  });

  return app;
}

export function describeWhatsApp(status: WhatsAppStatus): string {
  switch (status.state) {
    case "connected":
      return `connected as ${status.account}`;
    case "not_linked":
      return "not linked yet (link it on the website)";
    case "waiting_for_scan":
    case "waiting_for_code":
      return "waiting for the phone to finish linking";
    case "reconnecting":
    case "starting":
      return "connecting";
    case "stopped":
      return `stopped: ${status.note ?? "unknown reason"}`;
  }
}

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.get("cookie") ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return decodeURIComponent(value.join("="));
  }
  return undefined;
}
