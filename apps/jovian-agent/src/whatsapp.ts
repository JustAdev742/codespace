import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  generateMessageIDV2,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isJidStatusBroadcast,
  isLidUser,
  jidNormalizedUser,
  normalizeMessageContent,
  useMultiFileAuthState,
  type GroupMetadata,
  type WAMessage,
  type WAMessageKey,
  type WASocket,
} from "@whiskeysockets/baileys";
import pino from "pino";
import qrcode from "qrcode-terminal";
import type { GroupInfo, Incoming, Transport } from "./bot.js";
import type { Image } from "./store.js";

export interface WhatsAppOptions {
  /** Folder that keeps the linked-device session (keep it private). */
  authDir: string;
  onMessage: (msg: Incoming) => Promise<void>;
  /** Called every time the connection opens. */
  onReady?: () => void;
  /** Called when the session can't continue (logged out, replaced). */
  onFatal?: (reason: string) => void;
  log?: (message: string) => void;
}

/** Reasons after which reconnecting with the same session cannot work. */
const FATAL: Record<number, string> = {
  [DisconnectReason.loggedOut]:
    "WhatsApp logged this device out. Delete the data/auth folder and start again to link it with a new QR code.",
  [DisconnectReason.connectionReplaced]:
    "Another copy of the bot opened this WhatsApp session, so this one stopped. Run only one copy at a time.",
  [DisconnectReason.forbidden]: "WhatsApp refused the connection (forbidden).",
  [DisconnectReason.multideviceMismatch]: "WhatsApp reported a multi-device mismatch. Delete data/auth and link again.",
};

const logger = pino({ level: process.env.WA_LOG_LEVEL || "silent" });

/** Talks to WhatsApp as a linked device (like WhatsApp Web), using Baileys. */
export class WhatsAppTransport implements Transport {
  private sock?: WASocket;
  private ownIds: string[] = [];
  /** Ids of messages this bot sent, so it never answers itself in the "Message yourself" chat. */
  private readonly sentIds = new Set<string>();
  private attempts = 0;
  private stopped = false;
  private readonly log: (message: string) => void;

  constructor(private readonly opts: WhatsAppOptions) {
    this.log = opts.log ?? ((m) => console.log(m));
  }

  async start(): Promise<void> {
    const { state, saveCreds } = await useMultiFileAuthState(this.opts.authDir);

    const connect = () => {
      const sock = makeWASocket({
        auth: state,
        logger,
        browser: Browsers.macOS("Jovian Agent"),
        // Stay "offline" so the phone that owns this number still gets notifications.
        markOnlineOnConnect: false,
      });
      this.sock = sock;
      sock.ev.on("creds.update", saveCreds);

      sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
        if (qr) {
          this.log("\nScan this QR code in WhatsApp: Settings > Linked devices > Link a device\n");
          qrcode.generate(qr, { small: true });
        }
        if (connection === "open") {
          this.attempts = 0;
          this.ownIds = [sock.user?.id, sock.user?.lid]
            .filter((id): id is string => Boolean(id))
            .map((id) => jidNormalizedUser(id));
          this.log(`Connected to WhatsApp as ${this.ownIds.join(" / ")}.`);
          this.opts.onReady?.();
        }
        if (connection === "close" && !this.stopped) {
          const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
          const fatal = code !== undefined ? FATAL[code] : undefined;
          if (fatal) {
            this.stopped = true;
            this.opts.onFatal?.(fatal);
            return;
          }
          // 515 (restart required) comes right after scanning the QR code: reconnect at once.
          const delay = code === DisconnectReason.restartRequired ? 0 : Math.min(30_000, 1000 * 2 ** this.attempts++);
          this.log(`WhatsApp connection closed (${code ?? "no code"}); reconnecting in ${Math.round(delay / 1000)}s.`);
          setTimeout(connect, delay);
        }
      });

      sock.ev.on("messages.upsert", async ({ messages, type }) => {
        if (type !== "notify") return;
        for (const m of messages) {
          try {
            await this.receive(m);
          } catch (error) {
            this.log(`Couldn't handle a message: ${error instanceof Error ? error.stack : error}`);
          }
        }
      });
    };

    connect();
  }

  stop(): void {
    this.stopped = true;
    this.sock?.end(undefined);
  }

  /** Looks up the LIDs of phone-number JIDs, so admins match however WhatsApp addresses them. */
  async lidsFor(pnJids: string[]): Promise<string[]> {
    if (!this.sock || pnJids.length === 0) return [];
    try {
      const mappings = await this.sock.signalRepository.lidMapping.getLIDsForPNs(pnJids);
      return (mappings ?? []).map((m) => jidNormalizedUser(m.lid));
    } catch (error) {
      this.log(`Couldn't look up admin LIDs: ${error instanceof Error ? error.message : error}`);
      return [];
    }
  }

  // --- incoming --------------------------------------------------------------

  private async receive(m: WAMessage): Promise<void> {
    const sock = this.socket();
    const jid = m.key.remoteJid;
    if (!jid || isJidGroup(jid) || isJidBroadcast(jid) || isJidStatusBroadcast(jid) || isJidNewsletter(jid)) return;
    if (m.key.id && this.sentIds.has(m.key.id)) return;

    const ids = new Set<string>([jidNormalizedUser(jid)]);
    if (m.key.remoteJidAlt) ids.add(jidNormalizedUser(m.key.remoteJidAlt));
    for (const id of [...ids]) {
      if (isLidUser(id)) {
        const pn = await sock.signalRepository.lidMapping.getPNForLID(id).catch(() => null);
        if (pn) ids.add(jidNormalizedUser(pn));
      }
    }
    const senderIds = [...ids];
    const fromSelf = Boolean(m.key.fromMe) && senderIds.some((id) => this.ownIds.includes(id));
    // The owner messaging other people from their phone is none of our business.
    if (m.key.fromMe && !fromSelf) return;

    const content = normalizeMessageContent(m.message);
    if (!content) return;
    const text = content.conversation ?? content.extendedTextMessage?.text ?? content.imageMessage?.caption ?? "";

    let image: Image | undefined;
    if (content.imageMessage) {
      const data = await downloadMediaMessage(m, "buffer", {}, { logger, reuploadRequest: sock.updateMediaMessage });
      image = { data, mimetype: content.imageMessage.mimetype?.split(";")[0] ?? "image/jpeg" };
    }
    if (!text.trim() && !image) return;

    await this.opts.onMessage({ chatId: jid, senderIds, fromSelf, text, image });
  }

  // --- Transport ---------------------------------------------------------------

  async sendText(jid: string, text: string): Promise<unknown> {
    return this.sendWithId(jid, (messageId) => this.socket().sendMessage(jid, { text }, { messageId }));
  }

  async sendImage(jid: string, image: Image, caption: string): Promise<unknown> {
    return this.sendWithId(jid, (messageId) =>
      this.socket().sendMessage(jid, { image: image.data, mimetype: image.mimetype, caption }, { messageId }),
    );
  }

  async deleteMessage(jid: string, ref: unknown): Promise<void> {
    await this.socket().sendMessage(jid, { delete: ref as WAMessageKey });
  }

  async listGroups(): Promise<GroupInfo[]> {
    const all = await this.socket().groupFetchAllParticipating();
    return Object.values(all)
      .filter((g) => !g.isCommunity) // a community's parent can't hold messages; its announcement group can
      .map((g) => this.describeGroup(g))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async getGroup(jid: string): Promise<GroupInfo | undefined> {
    const all = await this.socket().groupFetchAllParticipating();
    const group = all[jid];
    return group ? this.describeGroup(group) : undefined;
  }

  // --- helpers -------------------------------------------------------------------

  private describeGroup(g: GroupMetadata): GroupInfo {
    const me = g.participants.find((p) =>
      [p.id, p.lid, p.phoneNumber].some((id) => id !== undefined && this.ownIds.includes(jidNormalizedUser(id))),
    );
    const isAdmin = Boolean(me?.admin || me?.isAdmin || me?.isSuperAdmin);
    const adminsOnly = Boolean(g.announce || g.isCommunityAnnounce);
    const kind = g.isCommunityAnnounce ? "community announcements" : g.announce ? "admins-only group" : "group";
    return { jid: g.id, name: g.subject || g.id, kind, canPost: !adminsOnly || isAdmin };
  }

  private async sendWithId(jid: string, send: (messageId: string) => Promise<WAMessage | undefined>): Promise<unknown> {
    // Choose the id up front so the echo of this message is ignored even if it arrives before send() returns.
    const messageId = generateMessageIDV2(this.sock?.user?.id);
    this.sentIds.add(messageId);
    if (this.sentIds.size > 500) this.sentIds.delete(this.sentIds.values().next().value!);
    const sent = await send(messageId);
    return sent?.key ?? { remoteJid: jid, id: messageId, fromMe: true };
  }

  private socket(): WASocket {
    if (!this.sock?.user) throw new Error("WhatsApp isn't connected yet.");
    return this.sock;
  }
}
