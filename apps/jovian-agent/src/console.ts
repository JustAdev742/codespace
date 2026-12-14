/**
 * Try the agent in your terminal, without WhatsApp: you play the admin, and
 * what would be posted to the group is printed instead. Uses the real model.
 *
 *   npm run try
 *
 * Type updates as you would on WhatsApp. To attach a picture:
 *   image ./poster.png New poster for the winter event!
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import Anthropic from "@anthropic-ai/sdk";
import { Agent } from "./agent.js";
import { Bot, type GroupInfo, type Transport } from "./bot.js";
import { loadConfig } from "./config.js";
import { Store, type Image } from "./store.js";

const ADMIN = "you@console";
const GROUP: GroupInfo = { jid: "demo@g.us", name: "Jovian Games Community (demo)", kind: "admins-only group", canPost: true };

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const cyan = (s: string) => `\x1b[36m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;

function print(label: string, text: string, color: (s: string) => string, image?: Image): void {
  const attachment = image ? dim(` [image, ${Math.round(image.data.length / 1024)} KB]`) : "";
  console.log(`\n${color(label)}${attachment}\n${text.split("\n").map((l) => `  ${l}`).join("\n")}\n`);
}

class ConsoleTransport implements Transport {
  private nextId = 1;
  async sendText(jid: string, text: string) {
    return this.show(jid, text);
  }
  async sendImage(jid: string, image: Image, caption: string) {
    return this.show(jid, caption, image);
  }
  async deleteMessage(jid: string, ref: unknown) {
    console.log(dim(`\n(deleted message ${String(ref)} from ${jid})\n`));
  }
  async listGroups() {
    return [GROUP];
  }
  async getGroup(jid: string) {
    return jid === GROUP.jid ? GROUP : undefined;
  }
  private show(jid: string, text: string, image?: Image) {
    if (jid === GROUP.jid) print(`📣 Posted to ${GROUP.name}:`, text, green, image);
    else print("🤖 Agent → you:", text, cyan, image);
    return `msg-${this.nextId++}`;
  }
}

const config = loadConfig();
const store = new Store(path.join(config.dataDir, "try"));
if (!store.target) store.setTarget({ jid: GROUP.jid, name: GROUP.name });
const bot = new Bot({
  config,
  store,
  agent: new Agent(new Anthropic(), config),
  transport: new ConsoleTransport(),
  log: (m) => console.log(dim(m)),
});
bot.addAdminIds([ADMIN]);
setInterval(() => void bot.tick(), 5_000).unref();

console.log(`${config.orgName} Informational Agent, terminal mode (${config.model}). Type an update, "help", or Ctrl+C to quit.`);
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "you › " });
rl.prompt();
// Reading lines as a stream queues anything typed (or pasted) while the agent is still working.
for await (const raw of rl) {
  const line = raw.trim();
  if (line) await handleLine(line);
  rl.prompt();
}
process.exit(0);

async function handleLine(line: string): Promise<void> {
  let text = line;
  let image: Image | undefined;
  const match = /^image\s+(\S+)\s*(.*)$/i.exec(line);
  if (match) {
    const file = match[1]!;
    if (!fs.existsSync(file)) {
      console.log(`No such file: ${file}`);
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const mimetype = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : ext === ".gif" ? "image/gif" : "image/jpeg";
    image = { data: fs.readFileSync(file), mimetype };
    text = match[2] ?? "";
  }
  await bot.handle({ chatId: ADMIN, senderIds: [ADMIN], fromSelf: false, text, image });
}
