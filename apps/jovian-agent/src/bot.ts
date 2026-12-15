import { timingSafeEqual } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import type { Agent, ToolHost } from "./agent.js";
import type { Config } from "./config.js";
import { stripHeader, toWhatsApp, withHeader } from "./format.js";
import type { Draft, Image, PostedAnnouncement, Store, Target } from "./store.js";
import { describeNow, formatDateTime, parseLocalDateTime } from "./time.js";

export interface GroupInfo {
  jid: string;
  name: string;
  /** e.g. "group", "admins-only group", "community announcements" */
  kind: string;
  /** False when only admins may post and this account is not one. */
  canPost: boolean;
}

/** How the bot reaches WhatsApp (or the console, in try-it mode). */
export interface Transport {
  /** Returns a handle for the sent message that deleteMessage accepts. */
  sendText(jid: string, text: string): Promise<unknown>;
  sendImage(jid: string, image: Image, caption: string): Promise<unknown>;
  deleteMessage(jid: string, ref: unknown): Promise<void>;
  listGroups(): Promise<GroupInfo[]>;
  getGroup(jid: string): Promise<GroupInfo | undefined>;
}

export interface Incoming {
  /** Chat to reply in. */
  chatId: string;
  /** Every id the sender is known by (WhatsApp sends a phone-number id and/or a LID). */
  senderIds: string[];
  /** True for the account owner's own "Message yourself" chat. */
  fromSelf: boolean;
  text: string;
  image?: Image;
  /** Set by the website and the Claude connector, which check the password or token themselves. */
  trusted?: boolean;
  /** Pass the text to the agent even if it looks like a command (e.g. "send"). */
  noCommands?: boolean;
}

const CAPTION_LIMIT = 1000;
const BODY_LIMIT = 3000;
const RULE = "┈┈┈┈┈┈┈┈┈┈┈┈";

const COMMANDS: Record<string, string> = {
  send: "send",
  post: "post",
  "✅": "send",
  cancel: "cancel",
  discard: "cancel",
  "❌": "cancel",
  groups: "groups",
  status: "status",
  scheduled: "scheduled",
  schedule: "scheduled",
  queue: "scheduled",
  unsend: "unsend",
  reset: "reset",
  help: "help",
  menu: "help",
  commands: "help",
};

function parseCommand(text: string): { name: string; arg?: string } | undefined {
  const t = text.trim().toLowerCase().replace(/^\//, "").replace(/[.!]+$/, "");
  const use = /^use\s+(\d+)$/.exec(t);
  if (use) return { name: "use", arg: use[1] };
  const name = COMMANDS[t];
  if (!name) return undefined;
  return { name: name === "post" ? "send" : name };
}

function describeError(error: unknown): string {
  if (error instanceof Anthropic.CredentialsError) {
    return "I have no Claude API key yet. Paste one on my website (Claude API key), or set ANTHROPIC_API_KEY, then try again.";
  }
  if (error instanceof Anthropic.AuthenticationError) {
    return "Claude rejected my API key. Paste a new one on my website, or check ANTHROPIC_API_KEY.";
  }
  if (error instanceof Anthropic.RateLimitError) return "Claude is rate limiting me right now. Try again in a minute.";
  if (error instanceof Anthropic.APIConnectionError) return "I couldn't reach Claude (network problem). Try again.";
  if (error instanceof Anthropic.APIError) return `Claude returned an error (${error.status ?? "unknown"}): ${error.message}`;
  return `Something went wrong: ${error instanceof Error ? error.message : String(error)}`;
}

function firstLine(body: string, max = 60): string {
  const line = body.split("\n").find((l) => l.trim()) ?? "";
  const clean = line.replace(/[*_~`]/g, "").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

export interface BotDeps {
  config: Config;
  store: Store;
  agent: Agent;
  transport: Transport;
  now?: () => Date;
  log?: (message: string) => void;
}

/** The announcement workflow: admin commands, the agent, drafts, posting and the schedule. */
export class Bot {
  private readonly config: Config;
  private readonly store: Store;
  private readonly agent: Agent;
  private readonly transport: Transport;
  private readonly now: () => Date;
  private readonly log: (message: string) => void;
  /** Extra ids that count as admins (e.g. the terminal user in try-it mode). */
  private readonly adminIds = new Set<string>();
  /** WhatsApp's anonymous ids (LIDs) for the admin numbers. */
  private adminLids = new Set<string>();
  private readonly groupChoices = new Map<string, GroupInfo[]>();
  private readonly queues = new Map<string, Promise<void>>();
  private ticking = false;

  constructor(deps: BotDeps) {
    this.config = deps.config;
    this.store = deps.store;
    this.agent = deps.agent;
    this.transport = deps.transport;
    this.now = deps.now ?? (() => new Date());
    this.log = deps.log ?? ((m) => console.log(m));
  }

  /** Adds ids (phone-number JIDs, LIDs) that count as admins. */
  addAdminIds(ids: string[]): void {
    for (const id of ids) this.adminIds.add(id);
  }

  /** Replaces the LIDs learned for the admin numbers (call again when the numbers change). */
  setAdminLids(lids: string[]): void {
    this.adminLids = new Set(lids);
  }

  isAdmin(msg: Incoming): boolean {
    if (msg.trusted) return true;
    if (msg.fromSelf) return this.config.allowSelfChat;
    if (this.store.isClaimedAdmin(msg.chatId)) return true;
    // Read the numbers on every message: they can be changed on the website while running.
    const numbers = new Set(this.config.adminNumbers.map((n) => `${n}@s.whatsapp.net`));
    return msg.senderIds.some((id) => numbers.has(id) || this.adminLids.has(id) || this.adminIds.has(id));
  }

  get target(): Target | undefined {
    return this.store.target;
  }

  /** Entry point for every direct message the transport receives. */
  async handle(msg: Incoming): Promise<void> {
    if (!this.isAdmin(msg)) {
      const claim = /^claim\s+(\S+)$/i.exec(msg.text.trim());
      if (claim && this.passcodeMatches(claim[1]!)) {
        this.store.addAdminChat(msg.chatId);
        this.log(`Chat ${msg.chatId} claimed admin access with the passcode.`);
        await this.say(msg.chatId, "✅ You're set up as an admin. Send me an update to announce, or *help* to see what I can do.");
      } else {
        this.log(
          `Ignored a message from ${msg.senderIds.join(" / ") || msg.chatId}: not an admin. ` +
            `If that's you, add your number under Admin numbers on the website (or ADMIN_NUMBERS), or send "claim <ADMIN_PASSCODE>".`,
        );
      }
      return;
    }
    await this.serialize(msg.chatId, () => this.handleAdmin(msg));
  }

  /** Posts scheduled announcements that are due. Call it every few seconds. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const post of this.store.scheduled) {
        const now = this.now();
        const at = new Date(post.postAt);
        if (at > now) break;
        const lateMinutes = Math.round((now.getTime() - at.getTime()) / 60000);
        const when = formatDateTime(at, this.config.timezone);
        if (lateMinutes > this.config.lateGraceMinutes) {
          this.store.removeScheduled(post.id);
          await this.say(
            post.chatId,
            `⚠️ I skipped the post scheduled for *${when}* because I was offline and it's now ${lateMinutes} minutes late:\n\n_${firstLine(post.body)}_\n\nSend me the update again if it's still relevant.`,
          );
          continue;
        }
        const target = this.target;
        if (!target) continue; // retried next tick; skipped with a notice once it is too late
        try {
          const problem = await this.postingProblem(target);
          if (problem) {
            this.store.removeScheduled(post.id);
            await this.say(post.chatId, `${problem}\n\nThe post scheduled for ${when} was not sent:\n_${firstLine(post.body)}_`);
            continue;
          }
          await this.publish(post, target);
          this.store.removeScheduled(post.id);
          await this.say(post.chatId, `✅ Posted the announcement scheduled for ${when} to *${target.name}*.`);
        } catch (error) {
          this.log(`Scheduled post ${post.id} failed, will retry: ${error instanceof Error ? error.message : error}`);
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  // --- admin messages -----------------------------------------------------

  private async handleAdmin(msg: Incoming): Promise<void> {
    try {
      await this.dispatch(msg);
    } catch (error) {
      // e.g. WhatsApp dropped mid-command: tell the admin instead of going quiet.
      this.log(`Error handling "${msg.text.slice(0, 40)}": ${error instanceof Error ? error.stack : error}`);
      const reason = (error instanceof Error ? error.message : String(error)).replace(/\.$/, "");
      await this.say(msg.chatId, `⚠️ That didn't work: ${reason}. Try again in a moment.`).catch(() => {});
    }
  }

  private async dispatch(msg: Incoming): Promise<void> {
    const command = msg.image || msg.noCommands ? undefined : parseCommand(msg.text);
    switch (command?.name) {
      case "send":
        return this.confirm(msg.chatId);
      case "cancel":
        return this.cancel(msg.chatId);
      case "groups":
        return this.showGroups(msg.chatId);
      case "use":
        return this.useGroup(msg.chatId, Number(command.arg));
      case "status":
        return this.showStatus(msg.chatId);
      case "scheduled":
        return this.say(msg.chatId, `⏰ *Scheduled posts*\n\n${this.scheduledList()}`);
      case "unsend":
        return this.unsend(msg.chatId);
      case "reset":
        this.agent.reset(msg.chatId);
        return this.say(msg.chatId, "🧹 Cleared our chat history. Any pending draft is still there; send *status* to check.");
      case "help":
        return this.say(msg.chatId, this.helpText());
      default:
        return this.runAgent(msg);
    }
  }

  private async runAgent(msg: Incoming): Promise<void> {
    const context = this.context(msg.chatId, msg.image !== undefined);
    let result;
    try {
      result = await this.agent.run(msg.chatId, msg.text, msg.image, context, this.toolHost(msg.chatId));
    } catch (error) {
      const detail = error instanceof Anthropic.AnthropicError ? error.message : error instanceof Error ? error.stack : error;
      this.log(`Agent error: ${detail}`);
      await this.say(msg.chatId, `⚠️ ${describeError(error)}`);
      return;
    }
    const draft = this.store.getDraft(msg.chatId);
    if (result.proposed && draft) {
      if (this.config.autoPublish) {
        if (result.reply) await this.say(msg.chatId, `💬 ${result.reply}`);
        await this.confirm(msg.chatId);
      } else {
        await this.showPreview(msg.chatId, draft, result.reply);
      }
      return;
    }
    await this.say(msg.chatId, result.reply || "👍");
  }

  private async showPreview(chatId: string, draft: Draft, note: string): Promise<void> {
    const target = this.target;
    const lines = [
      `📝 *Draft for ${target?.name ?? "your group"}*`,
      draft.postAt
        ? `⏰ Goes out *${formatDateTime(new Date(draft.postAt), this.config.timezone)}* once you reply *send*`
        : "Goes out as soon as you reply *send*",
      "",
      RULE,
      draft.body,
      RULE,
    ];
    const controls: string[] = [];
    if (note) controls.push(`💬 ${note}`, "");
    controls.push(`Reply *send* to ${draft.postAt ? "schedule" : "post"} it, *cancel* to drop it, or tell me what to change.`);
    if (!target) controls.push("", "⚠️ No group chosen yet: send *groups*, then *use N*.");

    const image = draft.imagePath ? this.store.loadImage(draft.imagePath, draft.imageMime ?? "image/jpeg") : undefined;
    if (image) {
      // The picture goes first with exactly the caption the group will see; the controls follow.
      await this.say(chatId, draft.body, image);
      await this.say(chatId, [lines[0]!, lines[1]!, "", ...controls].join("\n"));
      return;
    }
    await this.say(chatId, [...lines, "", ...controls].join("\n"));
  }

  private async confirm(chatId: string): Promise<void> {
    const draft = this.store.getDraft(chatId);
    if (!draft) {
      await this.say(chatId, "There's no draft to send. Message me an update first.");
      return;
    }
    const target = this.target;
    if (!target) {
      await this.say(chatId, "I don't know which group to post in yet. Send *groups*, then *use N*. Your draft is kept.");
      return;
    }

    const now = this.now();
    if (draft.postAt && new Date(draft.postAt).getTime() > now.getTime() + 60_000) {
      this.store.addScheduled({ ...draft, postAt: draft.postAt, chatId });
      this.store.clearDraft(chatId, { keepImage: true });
      const when = formatDateTime(new Date(draft.postAt), this.config.timezone);
      await this.say(chatId, `⏰ Scheduled for *${when}* in *${target.name}*. Send *scheduled* to see the queue.`);
      return;
    }

    const problem = await this.postingProblem(target);
    if (problem) {
      await this.say(chatId, `${problem} Your draft is kept; reply *send* to try again.`);
      return;
    }
    try {
      await this.publish(draft, target);
    } catch (error) {
      this.log(`Publish failed: ${error instanceof Error ? error.stack : error}`);
      await this.say(chatId, `⚠️ Posting failed: ${error instanceof Error ? error.message : error}. Your draft is kept; reply *send* to try again.`);
      return;
    }
    this.store.clearDraft(chatId);
    const late = draft.postAt && new Date(draft.postAt) < now ? " (its scheduled time had already passed)" : "";
    await this.say(chatId, `✅ Posted to *${target.name}*${late}. Reply *unsend* if you need to take it down.`);
  }

  private async cancel(chatId: string): Promise<void> {
    const draft = this.store.clearDraft(chatId);
    await this.say(chatId, draft ? "🗑️ Draft dropped. Nothing was posted." : "There's no draft to cancel.");
  }

  private async showGroups(chatId: string): Promise<void> {
    const groups = await this.transport.listGroups();
    this.groupChoices.set(chatId, groups);
    if (groups.length === 0) {
      await this.say(
        chatId,
        "I'm not in any groups yet. Add this WhatsApp number to your announcement group (as an admin if only admins can post), then send *groups* again.",
      );
      return;
    }
    const current = this.target?.jid;
    const lines = groups.map((g, i) => {
      const flags = [g.jid === current ? "✅ current" : "", g.canPost ? "" : "⚠️ I'm not an admin here, so I can't post"]
        .filter(Boolean)
        .join(" · ");
      return `${i + 1}. *${g.name}* (${g.kind})${flags ? ` ${flags}` : ""}`;
    });
    await this.say(chatId, `👥 *My groups*\n\n${lines.join("\n")}\n\nReply *use N* to choose where announcements go.`);
  }

  private async useGroup(chatId: string, n: number): Promise<void> {
    const choice = this.groupChoices.get(chatId)?.[n - 1];
    if (!choice) {
      await this.say(chatId, "Send *groups* first, then *use N* with a number from that list.");
      return;
    }
    this.store.setTarget({ jid: choice.jid, name: choice.name });
    const warning = choice.canPost ? "" : "\n\n⚠️ I'm not an admin there yet, so posts will fail until you make this number an admin.";
    await this.say(chatId, `✅ Announcements will go to *${choice.name}*.${warning}`);
  }

  private async showStatus(chatId: string): Promise<void> {
    const draft = this.store.getDraft(chatId);
    const last = this.store.history[0];
    const tz = this.config.timezone;
    const lines = [
      `- Group: ${this.target ? `*${this.target.name}*` : "none chosen (send *groups*)"}`,
      `- Draft: ${draft ? `_${firstLine(draft.body)}_${draft.postAt ? ` for ${formatDateTime(new Date(draft.postAt), tz)}` : ""}` : "none"}`,
      `- Scheduled: ${this.store.scheduled.length}`,
      `- Last post: ${last ? `${formatDateTime(new Date(last.postedAt), tz)}, _${firstLine(last.body)}_${last.deleted ? " (deleted)" : ""}` : "none yet"}`,
      `- Mode: ${this.config.autoPublish ? "posts straight away" : "asks you before posting"}`,
      `- Model: ${this.config.model} (effort ${this.config.effort}), time zone ${tz}`,
    ];
    await this.say(chatId, `📊 *Status*\n\n${lines.join("\n")}`);
  }

  private async unsend(chatId: string): Promise<void> {
    const last = this.store.history.find((h) => !h.deleted);
    if (!last) {
      await this.say(chatId, "There's no announcement of mine to delete.");
      return;
    }
    try {
      await this.transport.deleteMessage(last.groupJid, last.ref);
    } catch (error) {
      await this.say(chatId, `⚠️ I couldn't delete it: ${error instanceof Error ? error.message : error}`);
      return;
    }
    this.store.markDeleted(last.id);
    const ageHours = (this.now().getTime() - new Date(last.postedAt).getTime()) / 3_600_000;
    const caveat = ageHours > 48 ? " It's over two days old, so WhatsApp may refuse to delete it for everyone." : "";
    await this.say(chatId, `🗑️ Deleted _${firstLine(last.body)}_ from *${last.groupName}*.${caveat}`);
  }

  private helpText(): string {
    return [
      `*How to use me*`,
      `Message me an update in plain words, for example: _New map Frostbite drops Friday 6pm UTC, double XP all weekend_. I'll write the announcement and show you a draft first. You can send a picture with a caption too.`,
      ``,
      `Ask for changes in plain words (_shorter_, _add the Discord link_), or say when it should go out (_post it Saturday at 10am_).`,
      ``,
      `*Commands*`,
      `- *send*: post the draft (or schedule it)`,
      `- *cancel*: drop the draft`,
      `- *groups*, then *use N*: choose the group`,
      `- *scheduled*: see what's queued`,
      `- *unsend*: delete my last announcement`,
      `- *status*: what's going on`,
      `- *reset*: clear my memory of this chat`,
    ].join("\n");
  }

  // --- tools the agent can call --------------------------------------------

  private toolHost(chatId: string): ToolHost {
    const tz = this.config.timezone;
    return {
      proposeAnnouncement: ({ body, postAt, includeImage }) => {
        const clean = stripHeader(this.config.header, toWhatsApp(body));
        if (!clean) throw new Error("The announcement body is empty.");
        if (clean.length > BODY_LIMIT) {
          throw new Error(`The announcement is ${clean.length} characters; keep it under ${BODY_LIMIT}.`);
        }

        let at: Date | undefined;
        if (postAt.trim().toLowerCase() !== "now") {
          const parsed = parseLocalDateTime(postAt, tz);
          if (!parsed) throw new Error(`post_at must be "now" or a local time like "2026-12-18 18:00", not "${postAt}".`);
          if (parsed.getTime() <= this.now().getTime() + 60_000) {
            throw new Error(`${postAt} is not in the future (it is now ${describeNow(this.now(), tz)}). Use "now" or a later time.`);
          }
          at = parsed;
        }

        let imagePath: string | undefined;
        let imageMime: string | undefined;
        if (includeImage) {
          const image = this.agent.latestImage(chatId);
          if (!image) throw new Error("The admin hasn't sent an image in this conversation; set include_image to false.");
          if (clean.length > CAPTION_LIMIT) {
            throw new Error(`With an image the text is a caption and must stay under ${CAPTION_LIMIT} characters (it is ${clean.length}). Shorten it.`);
          }
          imagePath = this.store.saveImage(image);
          imageMime = image.mimetype;
        }

        this.store.setDraft(chatId, { body: clean, postAt: at?.toISOString(), imagePath, imageMime });
        const when = at ? `scheduled for ${formatDateTime(at, tz)}` : "posted";
        return this.config.autoPublish
          ? `Saved. It will be ${when} automatically right after this turn. End your turn with at most one short sentence for the admin, or no text.`
          : `Saved as the pending draft. The admin now sees a preview (with the header added) and must reply "send" before it is ${when}, or "cancel". End your turn with at most one short sentence for the admin (a missing detail or an assumption), or no text.`;
      },
      listRecentAnnouncements: (limit) => {
        const items = this.store.history.slice(0, limit);
        if (items.length === 0) return "Nothing has been posted yet.";
        return items
          .map((h) => `[${formatDateTime(new Date(h.postedAt), tz)} in ${h.groupName}${h.deleted ? ", later deleted" : ""}]\n${h.body}`)
          .join("\n\n");
      },
      listScheduled: () => this.scheduledList(),
      cancelScheduled: (id) => {
        const removed = this.store.removeScheduled(id.trim());
        if (!removed) throw new Error(`No scheduled post has the id "${id}". Call list_scheduled to see the ids.`);
        return `Cancelled the post scheduled for ${formatDateTime(new Date(removed.postAt), tz)}. Tell the admin.`;
      },
    };
  }

  private scheduledList(): string {
    const items = this.store.scheduled;
    if (items.length === 0) return "Nothing is scheduled.";
    return items
      .map((s) => `- id ${s.id} · ${formatDateTime(new Date(s.postAt), this.config.timezone)}${s.imagePath ? " · with image" : ""}\n  _${firstLine(s.body, 80)}_`)
      .join("\n");
  }

  /** State the agent needs for this turn, sent as a mid-conversation system message. */
  private context(chatId: string, imageNow: boolean): string {
    const tz = this.config.timezone;
    const draft = this.store.getDraft(chatId);
    const target = this.target;
    const lines = [
      `Current time: ${describeNow(this.now(), tz)}`,
      target
        ? `Group: "${target.name}"`
        : `Group: none chosen yet (the admin must send "groups" and then "use N" before anything can be posted)`,
      draft
        ? `Pending draft${draft.postAt ? ` (for ${formatDateTime(new Date(draft.postAt), tz)})` : ""}${draft.imagePath ? ", with image" : ""}:\n${draft.body}`
        : "Pending draft: none",
      `Scheduled posts: ${this.store.scheduled.length}`,
      `Image available to attach: ${imageNow || this.agent.hasImage(chatId) ? "yes" : "no"}`,
    ];
    return `Context for this message:\n${lines.map((l) => `- ${l}`).join("\n")}`;
  }

  // --- sending ---------------------------------------------------------------

  /** Why posting to the target would fail, or undefined when it should work. */
  private async postingProblem(target: Target): Promise<string | undefined> {
    const group = await this.transport.getGroup(target.jid);
    if (!group) return `⚠️ I'm not a member of *${target.name}* anymore. Add me back, or pick another group with *groups*.`;
    if (!group.canPost) return `⚠️ Only admins can post in *${group.name}*. Make this WhatsApp number an admin there.`;
    return undefined;
  }

  private async publish(post: Draft, target: Target): Promise<PostedAnnouncement> {
    const image = post.imagePath ? this.store.loadImage(post.imagePath, post.imageMime ?? "image/jpeg") : undefined;
    const ref = await this.send(target.jid, post.body, image);
    this.log(`Posted announcement to ${target.name}: ${firstLine(post.body)}`);
    return this.store.addHistory({
      body: post.body,
      hasImage: image !== undefined,
      postedAt: this.now().toISOString(),
      groupJid: target.jid,
      groupName: target.name,
      ref,
    });
  }

  private async say(chatId: string, text: string, image?: Image): Promise<void> {
    await this.send(chatId, text, image);
  }

  /** The only place messages leave the bot, so every one of them starts with the header. */
  private send(jid: string, text: string, image?: Image): Promise<unknown> {
    const message = withHeader(this.config.header, text);
    return image ? this.transport.sendImage(jid, image, message) : this.transport.sendText(jid, message);
  }

  private passcodeMatches(given: string): boolean {
    const expected = this.config.adminPasscode;
    if (!expected) return false;
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** Runs one message at a time per chat, so replies never cross. */
  private serialize(chatId: string, task: () => Promise<void>): Promise<void> {
    const previous = this.queues.get(chatId) ?? Promise.resolve();
    const next = previous.then(task, task).catch((error) => {
      this.log(`Error handling a message: ${error instanceof Error ? error.stack : error}`);
    });
    this.queues.set(chatId, next);
    return next;
  }
}
