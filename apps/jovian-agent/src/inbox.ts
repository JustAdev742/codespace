import fs from "node:fs";
import type { Bot, GroupInfo, Transport } from "./bot.js";
import type { Image } from "./store.js";

/** The website and the Claude connector share this chat with the agent. */
export const WEB_CHAT = "web:dashboard";
export const isWebChat = (jid: string) => jid.startsWith("web:");

export type Author = "you" | "claude" | "agent";

export interface ChatMessage {
  id: number;
  chatId: string;
  from: Author;
  text: string;
  /** data: URL, kept in memory only. */
  image?: string;
  hadImage?: boolean;
  at: string;
}

const LIMIT = 150;

/** Messages of the website chat. Text is kept on disk so the chat survives restarts; pictures are not. */
export class Inbox {
  private messages: ChatMessage[] = [];
  private nextId = 1;

  constructor(private readonly file?: string) {
    if (file && fs.existsSync(file)) {
      try {
        this.messages = JSON.parse(fs.readFileSync(file, "utf8")) as ChatMessage[];
        this.nextId = (this.messages.at(-1)?.id ?? 0) + 1;
      } catch {
        this.messages = [];
      }
    }
  }

  get lastId(): number {
    return this.nextId - 1;
  }

  add(chatId: string, from: Author, text: string, image?: Image): ChatMessage {
    const message: ChatMessage = {
      id: this.nextId++,
      chatId,
      from,
      text,
      image: image ? `data:${image.mimetype};base64,${image.data.toString("base64")}` : undefined,
      hadImage: image ? true : undefined,
      at: new Date().toISOString(),
    };
    this.messages.push(message);
    if (this.messages.length > LIMIT) this.messages.splice(0, this.messages.length - LIMIT);
    this.save();
    return message;
  }

  since(chatId: string, after: number): ChatMessage[] {
    return this.messages.filter((m) => m.chatId === chatId && m.id > after);
  }

  clear(chatId: string): void {
    this.messages = this.messages.filter((m) => m.chatId !== chatId);
    this.save();
  }

  private save(): void {
    if (!this.file) return;
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.messages.map(({ image: _image, ...rest }) => rest)));
    fs.renameSync(tmp, this.file);
  }
}

/** Sends replies for website chats to the inbox and everything else to WhatsApp. */
export class RoutingTransport implements Transport {
  constructor(
    private readonly whatsapp: Transport,
    private readonly inbox: Inbox,
  ) {}

  async sendText(jid: string, text: string): Promise<unknown> {
    if (isWebChat(jid)) return this.inbox.add(jid, "agent", text).id;
    return this.whatsapp.sendText(jid, text);
  }

  async sendImage(jid: string, image: Image, caption: string): Promise<unknown> {
    if (isWebChat(jid)) return this.inbox.add(jid, "agent", caption, image).id;
    return this.whatsapp.sendImage(jid, image, caption);
  }

  deleteMessage(jid: string, ref: unknown): Promise<void> {
    return this.whatsapp.deleteMessage(jid, ref);
  }

  listGroups(): Promise<GroupInfo[]> {
    return this.whatsapp.listGroups();
  }

  getGroup(jid: string): Promise<GroupInfo | undefined> {
    return this.whatsapp.getGroup(jid);
  }
}

/**
 * Puts a message from the website or from Claude into the shared chat, lets
 * the bot handle it, and returns the agent's replies.
 */
export async function converse(
  bot: Bot,
  inbox: Inbox,
  input: { text: string; from: Exclude<Author, "agent">; image?: Image; commands?: boolean },
): Promise<ChatMessage[]> {
  const before = inbox.lastId;
  inbox.add(WEB_CHAT, input.from, input.text, input.image);
  await bot.handle({
    chatId: WEB_CHAT,
    senderIds: [],
    fromSelf: false,
    trusted: true,
    noCommands: input.commands === false,
    text: input.text,
    image: input.image,
  });
  return inbox.since(WEB_CHAT, before).filter((m) => m.from === "agent");
}
