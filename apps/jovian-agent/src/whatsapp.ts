import fs from "node:fs";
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

export type WhatsAppState =
  | "not_linked"
  | "starting"
  | "waiting_for_scan"
  | "waiting_for_code"
  | "connected"
  | "reconnecting"
  | "stopped";

export interface WhatsAppStatus {
  state: WhatsAppState;
  /** QR payload to show while waiting_for_scan. */
  qr?: string;
  /** 8-character code to type on the phone while waiting_for_code. */
  pairingCode?: string;
  /** "+447700900123" once connected. */
  account?: string;
  /** Why it stopped, or what went wrong last. */
  note?: string;
}

export interface WhatsAppOptions {
  /** Folder that keeps the linked-device session (keep it private). */
  authDir: string;
  onMessage: (msg: Incoming) => Promise<void>;
  /** Called every time the connection opens. */
  onReady?: () => void;
  /** Called whenever the status changes. */
  onStatus?: (status: WhatsAppStatus) => void;
  log?: (message: string) => void;
}

const logger = pino({ level: process.env.WA_LOG_LEVEL || "silent" });

type Creds = Awaited<ReturnType<typeof useMultiFileAuthState>>["state"]["creds"];

/** True once a QR scan or a pairing code has finished linking this device. */
function isLinked(creds: Creds): boolean {
  return Boolean(creds.me?.id) && (creds.registered || !creds.pairingCode);
}

function errorCode(error: unknown): number | undefined {
  return (error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
}

/** Talks to WhatsApp as a linked device (like WhatsApp Web), using Baileys. */
export class WhatsAppTransport implements Transport {
  private sock?: WASocket;
  private ownIds: string[] = [];
  /** Ids of messages this bot sent, so it never answers itself in the "Message yourself" chat. */
  private readonly sentIds = new Set<string>();
  private attempts = 0;
  /** Bumped on every new socket, so events from an old one are ignored. */
  private generation = 0;
  private linked = false;
  private current: WhatsAppStatus = { state: "starting" };
  /** Gives up on a link attempt nobody finished, instead of showing new QR codes forever. */
  private linkDeadline?: NodeJS.Timeout;
  private pairing?: { phone: string; requested: boolean; resolve: (code: string) => void; reject: (error: Error) => void };
  private readonly log: (message: string) => void;

  constructor(private readonly opts: WhatsAppOptions) {
    this.log = opts.log ?? ((m) => console.log(m));
  }

  status(): WhatsAppStatus {
    return { ...this.current };
  }

  /** Connects if this device is already linked; otherwise waits for link(). */
  async start(): Promise<void> {
    const { state } = await useMultiFileAuthState(this.opts.authDir);
    this.linked = isLinked(state.creds);
    if (this.linked) await this.connect();
    else this.setStatus({ state: "not_linked" });
  }

  /**
   * Starts linking this server to a WhatsApp account. Without a phone number it
   * shows a QR code (see status().qr); with one it returns the code to type on that phone.
   */
  async link(phone?: string): Promise<{ pairingCode?: string }> {
    if (this.linked) throw new Error("WhatsApp is already linked. Unlink it first to use another account.");
    const digits = phone?.replace(/\D/g, "");
    if (phone !== undefined && (!digits || digits.length < 8 || digits.length > 15)) {
      throw new Error("Enter the full number with its country code, e.g. +44 7700 900123.");
    }
    this.pairing?.reject(new Error("A new link attempt replaced this one."));
    this.pairing = undefined;
    // Start from a clean session so a half-finished attempt can't get in the way.
    this.generation++;
    this.sock?.end(undefined);
    fs.rmSync(this.opts.authDir, { recursive: true, force: true });
    clearTimeout(this.linkDeadline);
    this.linkDeadline = setTimeout(() => {
      if (this.linked) return;
      this.generation++;
      this.sock?.end(undefined);
      this.pairing = undefined;
      this.setStatus({ state: "not_linked", note: "The code expired before it was used. Start again when your phone is ready." });
    }, 3 * 60_000);
    if (!digits) {
      await this.connect();
      return {};
    }
    const code = new Promise<string>((resolve, reject) => {
      this.pairing = { phone: digits, requested: false, resolve, reject };
    });
    const timeout = setTimeout(() => this.pairing?.reject(new Error("WhatsApp didn't answer in time. Try again.")), 30_000);
    try {
      await this.connect();
      return { pairingCode: await code };
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Reconnects a linked session that stopped (e.g. after another copy took over). */
  async reconnect(): Promise<void> {
    if (!this.linked) throw new Error("WhatsApp isn't linked yet.");
    this.attempts = 0;
    await this.connect();
  }

  /** Logs this device out of WhatsApp and forgets the session. */
  async unlink(): Promise<void> {
    clearTimeout(this.linkDeadline);
    const sock = this.sock;
    this.generation++;
    this.sock = undefined;
    if (sock?.user) await sock.logout().catch(() => {});
    sock?.end(undefined);
    fs.rmSync(this.opts.authDir, { recursive: true, force: true });
    this.linked = false;
    this.ownIds = [];
    this.setStatus({ state: "not_linked", note: "Unlinked. If the phone still lists this device under Linked devices, remove it there." });
  }

  stop(): void {
    clearTimeout(this.linkDeadline);
    this.generation++;
    this.sock?.end(undefined);
    this.sock = undefined;
  }

  private setStatus(status: WhatsAppStatus): void {
    this.current = status;
    this.opts.onStatus?.(this.status());
  }

  private async connect(): Promise<void> {
    const generation = ++this.generation;
    this.sock?.end(undefined);
    const { state, saveCreds } = await useMultiFileAuthState(this.opts.authDir);
    if (generation !== this.generation) return;
    const live = () => generation === this.generation;
    if (this.current.state !== "reconnecting") this.setStatus({ state: "starting" });

    const sock = makeWASocket({
      auth: state,
      logger,
      browser: Browsers.macOS("Jovian Agent"),
      // Stay "offline" so the phone that owns this number still gets notifications.
      markOnlineOnConnect: false,
    });
    this.sock = sock;
    sock.ev.on("creds.update", () => {
      if (live()) void saveCreds();
    });

    sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
      if (!live()) return;
      if (qr) this.onQr(sock, qr);
      if (connection === "open") {
        clearTimeout(this.linkDeadline);
        this.attempts = 0;
        this.linked = true;
        this.ownIds = [sock.user?.id, sock.user?.lid]
          .filter((id): id is string => Boolean(id))
          .map((id) => jidNormalizedUser(id));
        const account = `+${jidNormalizedUser(sock.user?.id ?? "").split("@")[0]}`;
        this.setStatus({ state: "connected", account });
        this.log(`Connected to WhatsApp as ${account}.`);
        this.opts.onReady?.();
      }
      if (connection === "close") this.onClose(state.creds, errorCode(lastDisconnect?.error));
    });

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify" || !live()) return;
      for (const m of messages) {
        try {
          await this.receive(m);
        } catch (error) {
          this.log(`Couldn't handle a message: ${error instanceof Error ? error.stack : error}`);
        }
      }
    });
  }

  private onQr(sock: WASocket, qr: string): void {
    const pairing = this.pairing;
    if (!pairing) {
      this.setStatus({ state: "waiting_for_scan", qr });
      if (process.stdout.isTTY) {
        this.log("\nScan this QR code in WhatsApp: Settings > Linked devices > Link a device\n");
        qrcode.generate(qr, { small: true });
      }
      return;
    }
    if (pairing.requested) return; // WhatsApp keeps sending QR codes; one pairing code is enough
    pairing.requested = true;
    sock.requestPairingCode(pairing.phone).then(
      (code) => {
        this.setStatus({ state: "waiting_for_code", pairingCode: code });
        pairing.resolve(code);
      },
      (error: unknown) => {
        this.pairing = undefined;
        pairing.reject(new Error(`WhatsApp refused to give a code: ${error instanceof Error ? error.message : error}`));
        this.generation++;
        sock.end(undefined);
        this.setStatus({ state: "not_linked", note: "WhatsApp refused the pairing code request. Wait a few minutes, or use the QR code." });
      },
    );
  }

  private onClose(creds: Creds, code: number | undefined): void {
    this.ownIds = [];
    if (code === DisconnectReason.loggedOut) {
      fs.rmSync(this.opts.authDir, { recursive: true, force: true });
      this.linked = false;
      this.setStatus({ state: "not_linked", note: "WhatsApp logged this device out (it was removed from Linked devices). Link it again." });
      return;
    }
    if (code === DisconnectReason.connectionReplaced) {
      this.setStatus({
        state: "stopped",
        note: "Another copy of this agent opened the same WhatsApp session, so this one stopped. Run only one copy, then press Reconnect.",
      });
      return;
    }
    if (!isLinked(creds)) {
      // A QR code or pairing code ran out before anyone used it.
      this.pairing?.reject(new Error("The pairing attempt ended. Try again."));
      this.pairing = undefined;
      this.linked = false;
      this.setStatus({
        state: "not_linked",
        note: code === DisconnectReason.timedOut ? "The code expired before it was used. Start again when your phone is ready." : `Linking stopped (code ${code ?? "none"}). Try again.`,
      });
      return;
    }
    this.pairing = undefined;
    this.linked = true;
    if (code === DisconnectReason.forbidden || code === DisconnectReason.multideviceMismatch) {
      this.setStatus({ state: "stopped", note: `WhatsApp refused the connection (code ${code}). Unlink and link again.` });
      return;
    }
    // 515 (restart required) comes right after linking: reconnect at once.
    const delay = code === DisconnectReason.restartRequired ? 0 : Math.min(60_000, 1000 * 2 ** this.attempts++);
    this.setStatus({ state: "reconnecting", note: `Connection closed (code ${code ?? "none"}); retrying in ${Math.round(delay / 1000)}s.` });
    if (code !== DisconnectReason.restartRequired) this.log(`WhatsApp connection closed (${code ?? "no code"}); reconnecting in ${Math.round(delay / 1000)}s.`);
    const generation = this.generation;
    setTimeout(() => {
      if (generation === this.generation) void this.connect();
    }, delay);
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
    if (!this.sock?.user) throw new Error("WhatsApp isn't connected right now");
    return this.sock;
  }
}
