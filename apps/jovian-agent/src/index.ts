import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { Agent } from "./agent.js";
import { Bot } from "./bot.js";
import { loadConfig } from "./config.js";
import { Store } from "./store.js";
import { WhatsAppTransport } from "./whatsapp.js";

const config = loadConfig();
const store = new Store(config.dataDir);
const agent = new Agent(new Anthropic(), config);

let bot: Bot | undefined;
let ticker: NodeJS.Timeout | undefined;

const transport = new WhatsAppTransport({
  authDir: path.join(config.dataDir, "auth"),
  onMessage: async (msg) => bot?.handle(msg),
  onReady: () => void onReady(),
  onFatal: (reason) => {
    console.error(`\n${reason}`);
    process.exit(1);
  },
});
bot = new Bot({ config, store, agent, transport });

async function onReady(): Promise<void> {
  if (!bot) return;
  // WhatsApp often addresses people by an anonymous LID instead of their number; learn the admins' LIDs.
  const lids = await transport.lidsFor(config.adminNumbers.map((n) => `${n}@s.whatsapp.net`));
  bot.addAdminIds(lids);

  if (config.groupJid && !store.target) {
    const group = await transport.getGroup(config.groupJid).catch(() => undefined);
    if (group) store.setTarget({ jid: group.jid, name: group.name });
    else console.warn(`GROUP_JID ${config.groupJid} isn't a group this account is in. Pick one in chat with "groups".`);
  }

  console.log(
    store.target
      ? `Announcements go to: ${store.target.name}`
      : 'No group chosen yet: message the bot "groups", then "use N".',
  );
  ticker ??= setInterval(() => {
    bot?.tick().catch((error) => console.error("Scheduler error:", error));
  }, 15_000);
}

const who = [
  config.adminNumbers.length ? `admins ${config.adminNumbers.map((n) => `+${n}`).join(", ")}` : "",
  config.allowSelfChat ? `this account's "Message yourself" chat` : "",
  config.adminPasscode ? `anyone who sends "claim <passcode>"` : "",
].filter(Boolean);
console.log(`${config.orgName} Informational Agent · ${config.model} · time zone ${config.timezone}`);
console.log(`Takes updates from: ${who.join("; ") || "nobody! Set ADMIN_NUMBERS or ADMIN_PASSCODE in .env"}`);

process.on("SIGINT", () => {
  transport.stop();
  process.exit(0);
});

await transport.start();
