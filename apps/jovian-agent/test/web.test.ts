import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Agent } from "../src/agent.js";
import { Bot } from "../src/bot.js";
import { loadConfig } from "../src/config.js";
import { Inbox, RoutingTransport, WEB_CHAT } from "../src/inbox.js";
import { applySettings, Settings, verifyPassword } from "../src/settings.js";
import { Store } from "../src/store.js";
import { createWebApp, type WhatsAppControl } from "../src/web.js";
import type { WhatsAppStatus } from "../src/whatsapp.js";
import { FakeClaude, FakeWhatsApp, GROUP, HEADER } from "./helpers.js";

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

class FakeLink implements WhatsAppControl {
  current: WhatsAppStatus = { state: "connected", account: "+447700900999" };
  links: (string | undefined)[] = [];
  constructor(private readonly wa: FakeWhatsApp) {}
  status() {
    return this.current;
  }
  async link(phone?: string) {
    this.links.push(phone);
    this.current = phone ? { state: "waiting_for_code", pairingCode: "ABCD1234" } : { state: "waiting_for_scan", qr: "2@fake-qr" };
    return phone ? { pairingCode: "ABCD1234" } : {};
  }
  async reconnect() {}
  async unlink() {
    this.current = { state: "not_linked" };
  }
  listGroups() {
    return this.wa.listGroups();
  }
}

async function start(env: Record<string, string> = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "jovian-web-"));
  const config = loadConfig({ TIMEZONE: "Europe/London", DATA_DIR: dataDir, STYLE_GUIDE: path.join(dataDir, "none.md") });
  const settings = new Settings(dataDir);
  const store = new Store(dataDir);
  const inbox = new Inbox(path.join(dataDir, "inbox.json"));
  const claude = new FakeClaude();
  const whatsapp = new FakeWhatsApp();
  const link = new FakeLink(whatsapp);
  const bot = new Bot({
    config,
    store,
    agent: new Agent(claude, config),
    transport: new RoutingTransport(whatsapp, inbox),
    now: () => new Date("2026-12-14T15:00:00Z"),
    log: () => {},
  });
  const keys: string[] = [];
  const app = createWebApp({
    config,
    settings,
    store,
    bot,
    inbox,
    whatsapp: link,
    testKey: async (key) => {
      keys.push(key);
      return key === "sk-ant-good" ? undefined : "Anthropic rejected that key.";
    },
    onSettingsChanged: () => applySettings(config, settings.get()),
    env,
    log: () => {},
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  servers.push(server);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let cookie = "";

  const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = { "x-jovian": "1" }) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...headers, ...(body !== undefined ? { "content-type": "application/json" } : {}), cookie },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0]!;
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };

  const setUp = async () => {
    const res = await call("POST", "/api/setup", { code: settings.get().setupCode, password: "hunter2hunter2", timezone: "America/New_York" });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  };

  return { base, call, setUp, settings, store, inbox, claude, whatsapp, link, config, keys, dataDir, logout: () => (cookie = "") };
}

test("setup link: needs the right code, a real password, and a key that works", async () => {
  const t = await start();
  assert.deepEqual((await t.call("GET", "/api/state")).body, { error: "Log in first.", setupDone: false });

  assert.equal((await t.call("POST", "/api/setup", { code: "nope", password: "hunter2hunter2" })).status, 403);
  assert.equal((await t.call("POST", "/api/setup", { code: t.settings.get().setupCode, password: "short" })).status, 400);
  const badKey = await t.call("POST", "/api/setup", { code: t.settings.get().setupCode, password: "hunter2hunter2", apiKey: "sk-ant-bad" });
  assert.equal(badKey.status, 400);
  assert.match(badKey.body.error, /Claude API key: Anthropic rejected that key/);
  assert.equal(t.settings.get().passwordHash, undefined, "a failed setup changes nothing");

  // Without the header only the website's own scripts send, state-changing calls are refused.
  assert.equal((await t.call("POST", "/api/setup", { code: t.settings.get().setupCode, password: "x" }, {})).status, 403);

  const ok = await t.call("POST", "/api/setup", {
    code: t.settings.get().setupCode,
    password: "hunter2hunter2",
    apiKey: " sk-ant-good ",
    timezone: "America/New_York",
  });
  assert.equal(ok.status, 200);
  assert.equal(t.settings.get().apiKey, "sk-ant-good");
  assert.equal(t.config.timezone, "America/New_York");
  assert.ok(verifyPassword("hunter2hunter2", t.settings.get().passwordHash!));

  const state = await t.call("GET", "/api/state");
  assert.equal(state.status, 200);
  assert.deepEqual(state.body.claude, { source: "website", hint: "…good", model: "claude-haiku-5-5" });
  assert.equal(state.body.connectorUrl, `${t.base}/mcp/${t.settings.get().mcpToken}`);

  // The setup link only works once.
  assert.equal((await t.call("POST", "/api/setup", { code: t.settings.get().setupCode, password: "another-password" })).status, 409);
});

test("login: wrong passwords are refused and then rate limited", async () => {
  const t = await start();
  await t.setUp();
  t.logout();
  assert.equal((await t.call("GET", "/api/state")).status, 401);
  assert.equal((await t.call("POST", "/api/login", { password: "wrong" })).status, 401);
  assert.equal((await t.call("POST", "/api/login", { password: "hunter2hunter2" })).status, 200);
  assert.equal((await t.call("GET", "/api/state")).status, 200);

  t.logout();
  for (let i = 0; i < 9; i++) await t.call("POST", "/api/login", { password: "wrong" });
  const limited = await t.call("POST", "/api/login", { password: "hunter2hunter2" });
  assert.equal(limited.status, 429);
});

test("DASHBOARD_PASSWORD from the environment works without the setup link", async () => {
  const t = await start({ DASHBOARD_PASSWORD: "from-render-env", ANTHROPIC_API_KEY: "sk-ant-envkey1234" });
  assert.equal((await t.call("POST", "/api/login", { password: "from-render-env" })).status, 200);
  const state = await t.call("GET", "/api/state");
  assert.deepEqual(state.body.claude, { source: "environment", hint: "…1234", model: "claude-haiku-5-5" });
  assert.equal(state.body.settings.passwordFromEnv, true);
});

test("API key: tested before it's saved, and can be removed", async () => {
  const t = await start();
  await t.setUp();
  const bad = await t.call("POST", "/api/key", { apiKey: "sk-ant-bad" });
  assert.equal(bad.status, 400);
  assert.equal(t.settings.get().apiKey, undefined);
  assert.equal((await t.call("POST", "/api/key", { apiKey: "sk-ant-good" })).status, 200);
  assert.equal(t.settings.get().apiKey, "sk-ant-good");
  assert.equal((await t.call("DELETE", "/api/key")).status, 200);
  assert.equal(t.settings.get().apiKey, undefined);

  // The key file is private to the app.
  const mode = fs.statSync(path.join(t.dataDir, "settings.json")).mode & 0o777;
  assert.equal(mode, 0o600);
});

test("WhatsApp pairing: QR image, phone-number code, unlink, and choosing the group", async () => {
  const t = await start();
  await t.setUp();
  await t.call("POST", "/api/whatsapp/unlink", {});
  assert.equal((await t.call("GET", "/api/state")).body.whatsapp.state, "not_linked");

  await t.call("POST", "/api/whatsapp/link", {});
  const qr = (await t.call("GET", "/api/state")).body.whatsapp;
  assert.equal(qr.state, "waiting_for_scan");
  assert.match(qr.qrImage, /^data:image\/png;base64,/);
  assert.equal(qr.qr, undefined, "the raw QR payload is not sent");

  const code = await t.call("POST", "/api/whatsapp/link", { phone: "+44 7700 900999" });
  assert.deepEqual(code.body, { pairingCode: "ABCD1234" });
  assert.deepEqual(t.link.links, [undefined, "+44 7700 900999"]);

  t.link.current = { state: "connected", account: "+447700900999" };
  const groups = await t.call("GET", "/api/groups");
  assert.deepEqual(groups.body, { groups: [GROUP], current: null });
  assert.equal((await t.call("POST", "/api/group", { jid: "nope@g.us" })).status, 404);
  assert.equal((await t.call("POST", "/api/group", { jid: GROUP.jid })).status, 200);
  assert.deepEqual(t.store.target, { jid: GROUP.jid, name: GROUP.name });
});

test("settings: time zone, admin numbers and auto-publish", async () => {
  const t = await start();
  await t.setUp();
  assert.equal((await t.call("POST", "/api/settings", { timezone: "Mars/Olympus" })).status, 400);
  await t.call("POST", "/api/settings", { timezone: "Asia/Kolkata", adminNumbers: "+44 7700 900123\n1 (555) 010-0200, 12", autoPublish: true });
  assert.equal(t.config.timezone, "Asia/Kolkata");
  assert.deepEqual(t.config.adminNumbers, ["447700900123", "15550100200"]);
  assert.equal(t.config.autoPublish, true);
  // Saved settings come back after a restart.
  const reloaded = new Settings(t.dataDir);
  assert.equal(reloaded.get().timezone, "Asia/Kolkata");
});

test("website chat: an update becomes a draft, and Post it sends it to the group with the header", async () => {
  const t = await start();
  await t.setUp();
  t.store.setTarget({ jid: GROUP.jid, name: GROUP.name });
  t.claude
    .callsTool("propose_announcement", { body: "❄️ *Frostbite* drops Friday!", post_at: "now", include_image: false })
    .says("");

  assert.equal((await t.call("POST", "/api/chat", { text: "frostbite map friday" })).status, 200);
  const messages = (await t.call("GET", "/api/state")).body.messages as { id: number; from: string; text: string }[];
  assert.deepEqual(messages.map((m) => m.from), ["you", "agent"]);
  assert.match(messages[1]!.text, /Draft for Jovian Games Community/);
  assert.match(messages[1]!.text, /Frostbite\* drops Friday/);
  assert.ok(!messages[1]!.text.startsWith(HEADER), "the header is hidden on the website");
  assert.equal(t.whatsapp.sent.length, 0, "nothing reached WhatsApp yet");

  await t.call("POST", "/api/chat", { text: "send" });
  assert.equal(t.whatsapp.sent.length, 1);
  assert.equal(t.whatsapp.sent[0]!.jid, GROUP.jid);
  assert.equal(t.whatsapp.sent[0]!.text, `${HEADER}\n\n❄️ *Frostbite* drops Friday!`);

  const later = (await t.call("GET", `/api/state?after=${messages[1]!.id}`)).body.messages as { text: string }[];
  assert.match(later.at(-1)!.text, /Posted to \*Jovian Games Community\*/);
});

test("website chat: pictures are accepted, and bad uploads are explained", async () => {
  const t = await start();
  await t.setUp();
  const tiny = Buffer.from("89504e470d0a1a0a", "hex").toString("base64");
  t.claude.says("Nice poster! What's it for?");
  assert.equal((await t.call("POST", "/api/chat", { text: "", image: { data: tiny, mimetype: "image/png" } })).status, 200);
  const request = t.claude.requests[0]!;
  const content = request.messages[0]!.content as { type: string }[];
  assert.equal(content[0]!.type, "image");
  assert.equal((await t.call("POST", "/api/chat", { text: "hi", image: { data: tiny, mimetype: "application/pdf" } })).status, 400);
  assert.equal((await t.call("POST", "/api/chat", { text: "  " })).status, 400);
});

test("Claude connector: tools over MCP draft through the agent and post only on post_draft", async () => {
  const t = await start();
  await t.setUp();
  t.store.setTarget({ jid: GROUP.jid, name: GROUP.name });

  const wrong = await fetch(`${t.base}/mcp/not-the-token`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(wrong.status, 404);

  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${t.base}/mcp/${t.settings.get().mcpToken}`)));
  const tools = (await client.listTools()).tools.map((tool) => tool.name).sort();
  assert.deepEqual(tools, ["agent_status", "cancel_draft", "list_scheduled", "post_draft", "tell_agent", "unsend_last_announcement"]);
  assert.match(client.getInstructions() ?? "", /Only call post_draft after the user has approved/);

  t.claude
    .callsTool("propose_announcement", { body: "🛠️ Servers restart at 3pm for patch 1.4.", post_at: "now", include_image: false })
    .says("");
  // "send" from Claude is an update for the agent, never the send command.
  const told = await client.callTool({ name: "tell_agent", arguments: { message: "send" } });
  const toldText = (told.content as { text: string }[])[0]!.text;
  assert.match(toldText, /Servers restart at 3pm/);
  assert.match(toldText, /call post_draft/);
  assert.ok(!toldText.includes(HEADER));
  assert.equal(t.whatsapp.sent.length, 0);
  assert.equal(t.inbox.since(WEB_CHAT, 0)[0]!.from, "claude", "the website shows what Claude said");

  const posted = await client.callTool({ name: "post_draft", arguments: {} });
  assert.match((posted.content as { text: string }[])[0]!.text, /Posted to \*Jovian Games Community\*/);
  assert.equal(t.whatsapp.sent.length, 1);
  assert.equal(t.whatsapp.sent[0]!.text, `${HEADER}\n\n🛠️ Servers restart at 3pm for patch 1.4.`);

  const status = await client.callTool({ name: "agent_status", arguments: {} });
  assert.match((status.content as { text: string }[])[0]!.text, /WhatsApp: connected as \+447700900999/);
  await client.close();

  // Rotating the link locks out the old one.
  const oldToken = t.settings.get().mcpToken;
  await t.call("POST", "/api/connector/rotate", {});
  const old = await fetch(`${t.base}/mcp/${oldToken}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(old.status, 404);
});

test("health check and pages are public; the API is not", async () => {
  const t = await start();
  assert.equal((await fetch(`${t.base}/healthz`)).status, 200);
  const page = await fetch(`${t.base}/setup/whatever`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'self'/);
  assert.match(await page.text(), /Set up your agent/);
  assert.equal((await t.call("GET", "/api/groups")).status, 401);
});
