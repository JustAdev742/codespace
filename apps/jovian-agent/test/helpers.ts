import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { Agent, type MessagesClient } from "../src/agent.js";
import { Bot, type GroupInfo, type Incoming, type Transport } from "../src/bot.js";
import { loadConfig, type Config } from "../src/config.js";
import { Store, type Image } from "../src/store.js";

export const HEADER = "🪐 *Jovian Games Informational Agent*";
export const ADMIN_NUMBER = "447700900123";
export const ADMIN_JID = `${ADMIN_NUMBER}@s.whatsapp.net`;
export const GROUP: GroupInfo = { jid: "120363000000000001@g.us", name: "Jovian Games Community", kind: "community announcements", canPost: true };

type Reply = (params: Anthropic.MessageCreateParamsNonStreaming) => Partial<Anthropic.Message> | Error;

/** A stand-in for client.messages.create that plays back scripted replies and records every request. */
export class FakeClaude implements MessagesClient {
  readonly requests: Anthropic.MessageCreateParamsNonStreaming[] = [];
  private readonly script: Reply[] = [];

  readonly messages = {
    create: async (params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> => {
      this.requests.push(structuredClone(params));
      const next = this.script.shift();
      if (!next) throw new Error("FakeClaude: no scripted reply left");
      const reply = next(params);
      if (reply instanceof Error) throw reply;
      return {
        id: `msg_${this.requests.length}`,
        type: "message",
        role: "assistant",
        model: params.model,
        stop_reason: "end_turn",
        stop_sequence: null,
        content: [],
        usage: { input_tokens: 10, output_tokens: 10 },
        ...reply,
      } as Anthropic.Message;
    },
  };

  then(reply: Reply): this {
    this.script.push(reply);
    return this;
  }

  /** The model calls one tool. */
  callsTool(name: string, input: Record<string, unknown>): this {
    return this.then(() => ({
      stop_reason: "tool_use",
      content: [
        { type: "thinking", thinking: "", signature: "sig" },
        { type: "tool_use", id: `toolu_${this.script.length}_${name}`, name, input },
      ] as Anthropic.ContentBlock[],
    }));
  }

  /** The model ends its turn with text. */
  says(text: string): this {
    return this.then(() => ({ content: [{ type: "text", text, citations: null }] as Anthropic.ContentBlock[] }));
  }

  get pending(): number {
    return this.script.length;
  }
}

export interface Sent {
  jid: string;
  text: string;
  image?: Image;
  ref: string;
}

export class FakeWhatsApp implements Transport {
  readonly sent: Sent[] = [];
  readonly deleted: { jid: string; ref: unknown }[] = [];
  groups: GroupInfo[] = [GROUP];

  async sendText(jid: string, text: string) {
    const ref = `ref-${this.sent.length + 1}`;
    this.sent.push({ jid, text, ref });
    return ref;
  }
  async sendImage(jid: string, image: Image, caption: string) {
    const ref = `ref-${this.sent.length + 1}`;
    this.sent.push({ jid, text: caption, image, ref });
    return ref;
  }
  async deleteMessage(jid: string, ref: unknown) {
    this.deleted.push({ jid, ref });
  }
  async listGroups() {
    return this.groups;
  }
  async getGroup(jid: string) {
    return this.groups.find((g) => g.jid === jid);
  }

  to(jid: string): Sent[] {
    return this.sent.filter((s) => s.jid === jid);
  }
  last(jid: string): Sent | undefined {
    return this.to(jid).at(-1);
  }
}

export function setup(env: Record<string, string> = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "jovian-test-"));
  const config: Config = loadConfig({
    ADMIN_NUMBERS: `+44 7700 900123`,
    TIMEZONE: "Europe/London",
    DATA_DIR: dataDir,
    STYLE_GUIDE: path.join(dataDir, "none.md"),
    ...env,
  });
  let now = new Date("2026-12-14T15:00:00Z");
  const claude = new FakeClaude();
  const whatsapp = new FakeWhatsApp();
  const store = new Store(dataDir);
  const agent = new Agent(claude, config);
  const logs: string[] = [];
  const bot = new Bot({ config, store, agent, transport: whatsapp, now: () => now, log: (m) => logs.push(m) });
  return {
    config,
    claude,
    whatsapp,
    store,
    bot,
    logs,
    dataDir,
    setNow: (iso: string) => {
      now = new Date(iso);
    },
    /** A direct message from the admin. */
    admin: (text: string, image?: Image): Promise<void> =>
      bot.handle({ chatId: ADMIN_JID, senderIds: [ADMIN_JID], fromSelf: false, text, image }),
    message: (msg: Incoming) => bot.handle(msg),
  };
}
