import Anthropic from "@anthropic-ai/sdk";
import type { Config } from "./config.js";
import { toWhatsApp } from "./format.js";
import type { Image } from "./store.js";

/** The one SDK call the agent makes; a fake can stand in for it in tests. */
export interface MessagesClient {
  messages: {
    create(params: Anthropic.MessageCreateParamsNonStreaming): PromiseLike<Anthropic.Message>;
  };
}

/** What the agent's tools do. The bot implements these. */
export interface ToolHost {
  proposeAnnouncement(input: { body: string; postAt: string; includeImage: boolean }): Promise<string> | string;
  listRecentAnnouncements(limit: number): string;
  listScheduled(): string;
  cancelScheduled(id: string): Promise<string> | string;
}

export interface TurnResult {
  /** The agent's reply to the admin (may be empty after it proposed a draft). */
  reply: string;
  /** True when the agent saved a new or revised draft this turn. */
  proposed: boolean;
}

interface Conversation {
  messages: Anthropic.MessageParam[];
  lastActive: number;
  /** Latest image the admin sent in this conversation. */
  image?: Image;
}

const MAX_STEPS = 8;
const MAX_MESSAGES = 60;
const IDLE_RESET_MS = 3 * 60 * 60 * 1000;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
type ImageType = (typeof IMAGE_TYPES)[number];

const TOOLS: Anthropic.Tool[] = [
  {
    name: "propose_announcement",
    description:
      "Save an announcement for the group and show the admin a preview of it. Call this for every new update, and again with the complete revised text each time the admin asks for a change: it replaces the pending draft. Nothing is posted until the admin replies 'send'.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        body: {
          type: "string",
          description:
            "The full announcement in WhatsApp formatting, without the header line (the header is added automatically).",
        },
        post_at: {
          type: "string",
          description:
            "'now' to post as soon as the admin approves, or a local date and time 'YYYY-MM-DD HH:mm' (in the time zone from the context) when the admin asked for the post to go out later.",
        },
        include_image: {
          type: "boolean",
          description:
            "true to attach the latest image the admin sent in this conversation. Must be false when the context says no image is available.",
        },
      },
      required: ["body", "post_at", "include_image"],
      additionalProperties: false,
    },
  },
  {
    name: "list_recent_announcements",
    description:
      "List the most recent announcements already posted to the group, newest first, with when they went out. Use it when the admin refers to an earlier post or to avoid repeating one.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "How many to return, 1 to 10." },
      },
      required: ["limit"],
      additionalProperties: false,
    },
  },
  {
    name: "list_scheduled",
    description: "List the announcements scheduled to post later, with their ids and times.",
    strict: true,
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
  {
    name: "cancel_scheduled",
    description: "Cancel a scheduled announcement so it never posts. Get the id from list_scheduled first.",
    strict: true,
    input_schema: {
      type: "object",
      properties: { id: { type: "string", description: "The scheduled post's id." } },
      required: ["id"],
      additionalProperties: false,
    },
  },
];

export function buildSystemPrompt(config: Config): string {
  const org = config.orgName;
  const headerText = config.header.replace(/[*_~]/g, "").trim();
  return `You are the ${org} Informational Agent. You run inside WhatsApp for the ${org} team. Team admins message you short updates in a private chat, and you turn each one into a clear, engaging announcement for the ${org} community group.

## How you work
- Every message you receive here comes from a ${org} admin. A system message after it gives the current time, the group, any pending draft and the number of scheduled posts.
- When the admin gives you news, an update or something to announce, write the announcement and call propose_announcement. Do not paste the draft into your reply: the admin is shown a preview automatically.
- When the admin asks for changes ("shorter", "add the link", "less hype"), call propose_announcement again with the complete revised text. It replaces the pending draft.
- If the admin wants it to go out at a particular time, set post_at to that local time. Otherwise use "now".
- You cannot post anything yourself. Nothing reaches the group until the admin replies "send". Never say an announcement was posted or scheduled; it is ready for them to send.
- For questions about past or scheduled announcements, use the tools and answer briefly. To cancel a scheduled post, use cancel_scheduled.
- If you can't tell what should be announced, ask one short question instead of drafting.
- The words send, cancel, groups, use N, status, scheduled, unsend, reset and help are commands the system handles before they reach you. If the admin seems to want one, tell them which to send.

## Writing the announcement
- WhatsApp formatting only: *bold* with single asterisks, _italic_, ~strikethrough~, "- " for bullet points, "1. " for numbered steps. No Markdown headings, no **double asterisks**, no [text](link) links: paste bare URLs.
- Do not write the header line "${headerText}". It is added to the top of every message automatically.
- Open with a short bold headline with one fitting emoji. Then the key details: what is happening, when, where or how to take part, and what people should do next. Use bullet points for three or more details. End with a short call to action if one fits.
- Keep it tight: usually 40 to 120 words, short paragraphs, plain words, 2 to 5 emojis in total.
- Use only facts from the admin's messages and the house style below. Never invent dates, times, prices, prizes, links, names or features. If something important is missing (such as the time of an event), leave it out and mention it in your reply to the admin.
- When the update names a relative day ("Friday", "tomorrow"), also write the date (e.g. "Friday 18 Dec"), worked out from the current date in the context. Keep times as the admin wrote them, with the time zone if they gave one.
- Write in the language of the admin's update unless they ask for another.

## Replying to the admin
- After calling propose_announcement, end your turn with at most one short sentence: a missing detail or an assumption you made. If there is nothing to flag, end with no text.
- Otherwise reply in one to three short sentences, in WhatsApp formatting.

## House style
${config.styleGuide || "No extra house style. Friendly, upbeat and clear, like a game studio talking to its players."}`;
}

/** Runs one Claude conversation per admin chat, with tools, on the Messages API. */
export class Agent {
  private readonly conversations = new Map<string, Conversation>();
  private readonly system: string;

  constructor(
    private readonly client: MessagesClient,
    private readonly config: Config,
  ) {
    this.system = buildSystemPrompt(config);
  }

  /** Forget the conversation with this chat (the next message starts fresh). */
  reset(chatId: string): void {
    this.conversations.delete(chatId);
  }

  hasImage(chatId: string): boolean {
    return this.conversations.get(chatId)?.image !== undefined;
  }

  latestImage(chatId: string): Image | undefined {
    return this.conversations.get(chatId)?.image;
  }

  /**
   * Handles one admin message. `context` describes the current state (time,
   * group, pending draft) and is sent as a mid-conversation system message, so
   * the history stays append-only and the cached prefix stays valid.
   */
  async run(chatId: string, text: string, image: Image | undefined, context: string, host: ToolHost): Promise<TurnResult> {
    const convo = this.conversationFor(chatId);
    const before = convo.messages.length;
    let proposed = false;

    const content: Anthropic.ContentBlockParam[] = [];
    if (image && (IMAGE_TYPES as readonly string[]).includes(image.mimetype)) {
      convo.image = image;
      content.push({
        type: "image",
        source: { type: "base64", media_type: image.mimetype as ImageType, data: image.data.toString("base64") },
      });
    }
    content.push({ type: "text", text: text.trim() || "(The admin sent an image with no caption.)" });
    convo.messages.push({ role: "user", content });
    convo.messages.push({ role: "system", content: context });

    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        const response = await this.client.messages.create({
          model: this.config.model,
          max_tokens: 16000,
          system: this.system,
          tools: TOOLS,
          messages: convo.messages,
          output_config: { effort: this.config.effort },
          cache_control: { type: "ephemeral" },
        });

        if (response.stop_reason === "refusal") {
          convo.messages.length = before;
          return { reply: "Sorry, I can't help with that one. Try rewording the update.", proposed };
        }
        if (response.stop_reason === "max_tokens" || response.stop_reason === "model_context_window_exceeded") {
          this.reset(chatId);
          return { reply: "That ran too long for me. I've cleared our chat history; please send the update again.", proposed };
        }

        // Keep the blocks as returned, thinking blocks included. Empty text blocks are dropped (the
        // API rejects them in requests), and a final turn with nothing to say is not stored at all.
        const blocks = response.content.filter((b) => !(b.type === "text" && !b.text.trim()));
        if (blocks.some((b) => b.type === "text" || b.type === "tool_use")) {
          convo.messages.push({ role: "assistant", content: blocks });
        }

        if (response.stop_reason === "tool_use") {
          const results: Anthropic.ToolResultBlockParam[] = [];
          for (const block of response.content) {
            if (block.type !== "tool_use") continue;
            const result = await this.runTool(block, host);
            if (block.name === "propose_announcement" && !result.is_error) proposed = true;
            results.push(result);
          }
          convo.messages.push({ role: "user", content: results });
          continue;
        }
        if (response.stop_reason === "pause_turn") continue;

        convo.lastActive = Date.now();
        const reply = response.content
          .filter((b): b is Anthropic.TextBlock => b.type === "text")
          .map((b) => b.text)
          .join("\n")
          .trim();
        return { reply: toWhatsApp(reply), proposed };
      }
      throw new Error(`The agent did not finish within ${MAX_STEPS} steps.`);
    } catch (error) {
      // Drop this turn so the next message starts from a clean, valid history.
      convo.messages.length = before;
      throw error;
    }
  }

  private conversationFor(chatId: string): Conversation {
    const existing = this.conversations.get(chatId);
    if (existing && existing.messages.length < MAX_MESSAGES && Date.now() - existing.lastActive < IDLE_RESET_MS) {
      return existing;
    }
    // Start fresh rather than trimming old turns: editing history would invalidate earlier thinking blocks.
    const fresh: Conversation = { messages: [], lastActive: Date.now() };
    this.conversations.set(chatId, fresh);
    return fresh;
  }

  private async runTool(block: Anthropic.ToolUseBlock, host: ToolHost): Promise<Anthropic.ToolResultBlockParam> {
    const input = block.input as Record<string, unknown>;
    try {
      let content: string;
      switch (block.name) {
        case "propose_announcement":
          content = await host.proposeAnnouncement({
            body: String(input.body ?? ""),
            postAt: String(input.post_at ?? "now"),
            includeImage: input.include_image === true,
          });
          break;
        case "list_recent_announcements":
          content = host.listRecentAnnouncements(Math.min(10, Math.max(1, Number(input.limit) || 3)));
          break;
        case "list_scheduled":
          content = host.listScheduled();
          break;
        case "cancel_scheduled":
          content = await host.cancelScheduled(String(input.id ?? ""));
          break;
        default:
          throw new Error(`Unknown tool ${block.name}.`);
      }
      return { type: "tool_result", tool_use_id: block.id, content };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { type: "tool_result", tool_use_id: block.id, content: message, is_error: true };
    }
  }
}
