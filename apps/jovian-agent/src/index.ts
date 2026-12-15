/**
 * Runs the agent: the WhatsApp connection, the scheduler, and the website
 * (setup, API key, pairing, chat and the Claude connector).
 *
 *   npm start
 */
import path from "node:path";
import { Agent } from "./agent.js";
import { Bot } from "./bot.js";
import { ClaudeClient, testKey } from "./claude.js";
import { loadConfig } from "./config.js";
import { Inbox, RoutingTransport } from "./inbox.js";
import { applySettings, Settings } from "./settings.js";
import { Store } from "./store.js";
import { createWebApp } from "./web.js";
import { WhatsAppTransport } from "./whatsapp.js";

const config = loadConfig();
const settings = new Settings(config.dataDir);
applySettings(config, settings.get());

const store = new Store(config.dataDir);
const inbox = new Inbox(path.join(config.dataDir, "inbox.json"));
const agent = new Agent(new ClaudeClient(() => settings.get().apiKey), config);

let bot: Bot | undefined;
const whatsapp = new WhatsAppTransport({
  authDir: path.join(config.dataDir, "auth"),
  onMessage: async (msg) => bot?.handle(msg),
  onReady: () => void onReady(),
});
bot = new Bot({ config, store, agent, transport: new RoutingTransport(whatsapp, inbox) });

/** WhatsApp often addresses people by an anonymous LID instead of their number; learn the admins' LIDs. */
async function learnAdminLids(): Promise<void> {
  if (whatsapp.status().state !== "connected") return;
  bot?.setAdminLids(await whatsapp.lidsFor(config.adminNumbers.map((n) => `${n}@s.whatsapp.net`)));
}

async function onReady(): Promise<void> {
  await learnAdminLids();
  if (config.groupJid && !store.target) {
    const group = await whatsapp.getGroup(config.groupJid).catch(() => undefined);
    if (group) store.setTarget({ jid: group.jid, name: group.name });
    else console.warn(`GROUP_JID ${config.groupJid} isn't a group this account is in. Pick one on the website.`);
  }
  console.log(store.target ? `Announcements go to: ${store.target.name}` : "No group chosen yet: pick one on the website.");
}

const publicUrl = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "").replace(/\/$/, "") || undefined;
const port = Number(process.env.PORT) || 3000;
// On a host like Render the site must be reachable from outside; on your own computer keep it local.
const host = process.env.HOST || (process.env.RENDER ? "0.0.0.0" : "127.0.0.1");

const app = createWebApp({
  config,
  settings,
  store,
  bot,
  inbox,
  whatsapp,
  testKey: (key) => testKey(key, config.model),
  onSettingsChanged: () => {
    applySettings(config, settings.get());
    void learnAdminLids();
  },
  publicUrl,
});

const server = app.listen(port, host, () => {
  const base = publicUrl ?? `http://localhost:${port}`;
  console.log(`${config.orgName} Informational Agent · ${config.model} · time zone ${config.timezone}`);
  if (process.env.DASHBOARD_PASSWORD || settings.get().passwordHash) {
    console.log(`Website: ${base}`);
  } else {
    console.log(`\nSetup link (open it to finish setting up): ${base}/setup/${settings.get().setupCode}\n`);
  }
});

const ticker = setInterval(() => {
  bot?.tick().catch((error) => console.error("Scheduler error:", error));
}, 15_000);

function shutdown(): void {
  clearInterval(ticker);
  whatsapp.stop();
  server.close();
  setTimeout(() => process.exit(0), 500).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await whatsapp.start();
