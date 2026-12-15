import type { Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import type { Bot } from "./bot.js";
import type { Config } from "./config.js";
import { stripHeader } from "./format.js";
import { converse, type ChatMessage, type Inbox } from "./inbox.js";

export interface McpDeps {
  config: Config;
  bot: Bot;
  inbox: Inbox;
  /** One line about the WhatsApp connection, e.g. "connected as +44…". */
  whatsappSummary: () => string;
}

const INSTRUCTIONS = `This connector talks to the Jovian Games Informational Agent, which writes announcements and posts them to the Jovian Games WhatsApp group.
- Pass on game changes, events, patch notes and news with tell_agent, in plain words and with every fact you have (dates, times with time zone, links). The agent writes the announcement and saves it as a draft.
- Show the user the draft the agent returns. Only call post_draft after the user has approved that draft.
- Ask for changes to a draft with tell_agent ("make it shorter", "post it Friday at 6pm").`;

function text(messages: ChatMessage[], footer?: string): { content: { type: "text"; text: string }[] } {
  const parts = messages.map((m) => (m.hadImage ? `[with the picture the user sent]\n${m.text}` : m.text));
  const body = parts.length ? parts.join("\n\n---\n\n") : "(The agent didn't reply.)";
  return { content: [{ type: "text", text: footer ? `${body}\n\n${footer}` : body }] };
}

/** A fresh MCP server per request (stateless), exposing the agent as tools. */
export function buildMcpServer(deps: McpDeps): McpServer {
  const { bot, inbox, config } = deps;
  const clean = (messages: ChatMessage[]) => messages.map((m) => ({ ...m, text: stripHeader(config.header, m.text) }));
  const say = async (message: string, commands = true) =>
    clean(await converse(bot, inbox, { text: message, from: "claude", commands }));

  const server = new McpServer(
    { name: "jovian-games-informational-agent", version: "1.0.0" },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    "tell_agent",
    {
      title: "Tell the announcement agent",
      description:
        "Send the Jovian Games Informational Agent an update about the games (new maps, events, patches, maintenance, dates) or an instruction about the current draft. It replies with a draft WhatsApp announcement or an answer. Nothing is posted to the group until post_draft is called.",
      inputSchema: { message: z.string().min(1).describe("The update or instruction, in plain words, with every relevant fact.") },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ message }) => {
      const replies = await say(message, false);
      return text(replies, "(After the user approves this draft, call post_draft to post it. Call cancel_draft to drop it.)");
    },
  );

  server.registerTool(
    "post_draft",
    {
      title: "Post the draft to WhatsApp",
      description:
        "Post the pending draft to the WhatsApp group now, or schedule it if the draft has a time. Only call this after the user has seen and approved the draft.",
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async () => text(await say("send")),
  );

  server.registerTool(
    "cancel_draft",
    {
      title: "Drop the draft",
      description: "Drop the pending draft without posting it.",
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async () => text(await say("cancel")),
  );

  server.registerTool(
    "agent_status",
    {
      title: "Agent status",
      description: "Show the agent's status: WhatsApp connection, chosen group, pending draft, scheduled posts and the last post.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => text(await say("status"), `WhatsApp: ${deps.whatsappSummary()}`),
  );

  server.registerTool(
    "list_scheduled",
    {
      title: "Scheduled posts",
      description: "List the announcements scheduled to go out later.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => text(await say("scheduled")),
  );

  server.registerTool(
    "unsend_last_announcement",
    {
      title: "Delete the last announcement",
      description: "Delete the agent's most recent announcement from the WhatsApp group for everyone. Only when the user asks for it.",
      inputSchema: {},
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
    async () => text(await say("unsend")),
  );

  return server;
}

/** Express handler for POST /mcp/:token (token already checked). */
export async function handleMcp(req: Request, res: Response, deps: McpDeps): Promise<void> {
  const server = buildMcpServer(deps);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
