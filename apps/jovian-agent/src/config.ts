import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

dotenv.config({ quiet: true });

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface Config {
  /** Line put at the top of every message the agent sends. */
  header: string;
  orgName: string;
  model: string;
  effort: Effort;
  /** IANA time zone used to read and write dates, e.g. "Europe/London". */
  timezone: string;
  /** Phone numbers (digits only, with country code) allowed to send updates. */
  adminNumbers: string[];
  /** Optional: any chat that sends "claim <passcode>" becomes an admin chat. */
  adminPasscode: string;
  /** Let the account owner use WhatsApp's "Message yourself" chat as the admin chat. */
  allowSelfChat: boolean;
  /** Post without waiting for "send". */
  autoPublish: boolean;
  /** Group to post in. Optional: you can pick one from WhatsApp with "groups" then "use N". */
  groupJid: string;
  /** Scheduled posts more than this late (bot was offline) are skipped, not posted. */
  lateGraceMinutes: number;
  dataDir: string;
  styleGuide: string;
}

const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const timezone = env.TIMEZONE?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: timezone });
  } catch {
    throw new Error(`TIMEZONE "${timezone}" is not a valid IANA time zone (e.g. Europe/London, America/New_York).`);
  }

  const effort = (env.AGENT_EFFORT?.trim() || "medium") as Effort;
  if (!EFFORTS.includes(effort)) {
    throw new Error(`AGENT_EFFORT must be one of ${EFFORTS.join(", ")}.`);
  }

  const dataDir = path.resolve(env.DATA_DIR?.trim() || "data");
  const stylePath = path.resolve(env.STYLE_GUIDE?.trim() || "style-guide.md");
  const styleGuide = fs.existsSync(stylePath) ? fs.readFileSync(stylePath, "utf8").trim() : "";

  return {
    header: env.HEADER?.trim() || "🪐 *Jovian Games Informational Agent*",
    orgName: env.ORG_NAME?.trim() || "Jovian Games",
    model: env.AGENT_MODEL?.trim() || "claude-haiku-5-5",
    effort,
    timezone,
    adminNumbers: (env.ADMIN_NUMBERS ?? "")
      .split(",")
      .map((n) => n.replace(/\D/g, ""))
      .filter(Boolean),
    adminPasscode: env.ADMIN_PASSCODE?.trim() ?? "",
    allowSelfChat: bool(env.ALLOW_SELF_CHAT, true),
    autoPublish: bool(env.AUTO_PUBLISH, false),
    groupJid: env.GROUP_JID?.trim() ?? "",
    lateGraceMinutes: Number(env.LATE_GRACE_MINUTES ?? 30) || 30,
    dataDir,
    styleGuide,
  };
}
