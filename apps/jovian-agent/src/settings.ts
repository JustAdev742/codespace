import fs from "node:fs";
import path from "node:path";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Config } from "./config.js";

/** What the website saves. Kept in the data folder (the Render disk), readable by this app only. */
export interface SavedSettings {
  /** Claude API key pasted on the website. Takes priority over ANTHROPIC_API_KEY. */
  apiKey?: string;
  /** scrypt hash of the website password. */
  passwordHash?: string;
  /** Signs login cookies. Replaced when the password changes, which logs everyone out. */
  sessionSecret: string;
  /** Secret part of the Claude connector URL (/mcp/<token>). */
  mcpToken: string;
  /** One-time code in the setup link, used until a password is set. */
  setupCode: string;
  timezone?: string;
  adminNumbers?: string[];
  autoPublish?: boolean;
}

const token = (bytes: number) => randomBytes(bytes).toString("base64url");

export class Settings {
  private data: SavedSettings;
  private readonly file: string;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.file = path.join(dataDir, "settings.json");
    const saved = fs.existsSync(this.file) ? (JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<SavedSettings>) : {};
    this.data = { sessionSecret: token(32), mcpToken: token(24), setupCode: token(9), ...saved };
    this.save();
  }

  get(): Readonly<SavedSettings> {
    return this.data;
  }

  update(patch: Partial<SavedSettings>): void {
    const next: Record<string, unknown> = { ...this.data, ...patch };
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
    this.data = next as unknown as SavedSettings;
    this.save();
  }

  setPassword(password: string): void {
    this.update({ passwordHash: hashPassword(password), sessionSecret: token(32) });
  }

  rotateConnector(): string {
    const mcpToken = token(24);
    this.update({ mcpToken });
    return mcpToken;
  }

  private save(): void {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString("hex")}:${scryptSync(password, salt, 32).toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, hash] = stored.split(":");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(password, Buffer.from(salt, "hex"), expected.length);
  return timingSafeEqual(actual, expected);
}

export function safeEqual(a: string, b: string): boolean {
  const x = createHmac("sha256", "compare").update(a).digest();
  const y = createHmac("sha256", "compare").update(b).digest();
  return timingSafeEqual(x, y);
}

/** Website settings override the .env / Render environment values. */
export function applySettings(config: Config, saved: Readonly<SavedSettings>): void {
  if (saved.timezone) config.timezone = saved.timezone;
  if (saved.adminNumbers) config.adminNumbers = [...saved.adminNumbers];
  if (saved.autoPublish !== undefined) config.autoPublish = saved.autoPublish;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** "+44 7700 900123, 1 555 0100" -> ["447700900123", "15550100"] */
export function parseNumbers(input: string | string[]): string[] {
  const parts = Array.isArray(input) ? input : input.split(/[,\n;]/);
  return [...new Set(parts.map((n) => n.replace(/\D/g, "")).filter((n) => n.length >= 7 && n.length <= 15))];
}
