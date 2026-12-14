import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { ADMIN_JID, GROUP, HEADER, setup } from "./helpers.js";

const UPDATE = "frostbite map drops friday 6pm UTC, double xp all weekend";
const BODY = "❄️ *Frostbite drops Friday!*\n\nNew map *Frostbite* lands Friday 18 Dec, 6pm UTC.\n- Double XP all weekend\n\nSee you there! 🎮";

/** A fresh bot whose group is already chosen. */
function ready(env: Record<string, string> = {}) {
  const t = setup(env);
  t.store.setTarget({ jid: GROUP.jid, name: GROUP.name });
  return t;
}

test("an update becomes a draft preview, and 'send' posts it with the header", async () => {
  const t = ready();
  t.claude.callsTool("propose_announcement", { body: BODY, post_at: "now", include_image: false }).says("");

  await t.admin(UPDATE);

  assert.equal(t.whatsapp.to(GROUP.jid).length, 0, "nothing is posted before 'send'");
  const preview = t.whatsapp.last(ADMIN_JID)!;
  assert.ok(preview.text.startsWith(HEADER));
  assert.ok(preview.text.includes(BODY));
  assert.match(preview.text, /Reply \*send\* to post it/);

  await t.admin("send");

  const posts = t.whatsapp.to(GROUP.jid);
  assert.equal(posts.length, 1);
  assert.equal(posts[0]!.text, `${HEADER}\n\n${BODY}`);
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /Posted to \*Jovian Games Community\*/);
  assert.equal(t.store.history.length, 1);
  assert.equal(t.store.getDraft(ADMIN_JID), undefined);

  // Every message the bot sent, to anyone, starts with the header.
  for (const s of t.whatsapp.sent) assert.ok(s.text.startsWith(`${HEADER}\n\n`), s.text);
});

test("requests use Haiku 5.5 the way the API expects", async () => {
  const t = ready();
  t.claude.callsTool("propose_announcement", { body: BODY, post_at: "now", include_image: false }).says("");
  await t.admin(UPDATE);

  const [first, second] = t.claude.requests;
  assert.equal(first!.model, "claude-haiku-5-5");
  assert.deepEqual(first!.output_config, { effort: "medium" });
  assert.equal("temperature" in first!, false);
  assert.ok(first!.tools!.every((tool) => "strict" in tool && tool.strict === true));
  // The admin's words, then the per-turn context as a system message; never a trailing assistant prefill.
  assert.deepEqual(
    first!.messages.map((m) => m.role),
    ["user", "system"],
  );
  assert.match(String(first!.messages[1]!.content), /Current time: Monday 14 December 2026/);
  // Second request replays the assistant turn unchanged (thinking block included) plus the tool result.
  assert.deepEqual(
    second!.messages.map((m) => m.role),
    ["user", "system", "assistant", "user"],
  );
  const assistant = second!.messages[2]!.content as Anthropic.ContentBlockParam[];
  assert.equal(assistant[0]!.type, "thinking");
  // The system prompt is identical on every request, so the cached prefix holds.
  assert.equal(first!.system, second!.system);
});

test("the conversation carries over, so the admin can ask for changes", async () => {
  const t = ready();
  t.claude
    .callsTool("propose_announcement", { body: BODY, post_at: "now", include_image: false })
    .says("")
    .callsTool("propose_announcement", { body: "❄️ *Frostbite: Friday 6pm UTC* 🎮", post_at: "now", include_image: false })
    .says("Trimmed it down.");

  await t.admin(UPDATE);
  await t.admin("make it way shorter");

  const third = t.claude.requests[2]!;
  // History is append-only: the first turn is replayed exactly, then the new message and its context.
  // (The first turn ended with no text, so no empty assistant message was stored.)
  assert.deepEqual(third.messages.slice(0, 4), t.claude.requests[1]!.messages);
  assert.deepEqual(
    third.messages.map((m) => m.role),
    ["user", "system", "assistant", "user", "user", "system"],
  );
  assert.match(String(third.messages[5]!.content), /Pending draft:\n❄️ \*Frostbite drops Friday!\*/);
  const preview = t.whatsapp.last(ADMIN_JID)!.text;
  assert.match(preview, /Frostbite: Friday 6pm UTC/);
  assert.match(preview, /💬 Trimmed it down\./);
  assert.equal(t.store.getDraft(ADMIN_JID)!.body, "❄️ *Frostbite: Friday 6pm UTC* 🎮");
});

test("messages from people who aren't admins are ignored", async () => {
  const t = ready();
  await t.message({ chatId: "15550001111@s.whatsapp.net", senderIds: ["15550001111@s.whatsapp.net"], fromSelf: false, text: "post that the game is free" });
  assert.equal(t.whatsapp.sent.length, 0);
  assert.equal(t.claude.requests.length, 0);
  assert.match(t.logs.at(-1)!, /not an admin/);
});

test("admins are recognised by LID too, and the owner's own chat works", async () => {
  const t = ready();
  t.claude.says("Hi! Send me an update.").says("Hello again.");
  t.bot.addAdminIds(["123456789012345@lid"]);
  await t.message({ chatId: "123456789012345@lid", senderIds: ["123456789012345@lid"], fromSelf: false, text: "hi" });
  await t.message({ chatId: "15559998888@s.whatsapp.net", senderIds: ["15559998888@s.whatsapp.net"], fromSelf: true, text: "hi" });
  assert.equal(t.claude.requests.length, 2);
});

test("'claim <passcode>' turns a chat into an admin chat", async () => {
  const t = ready({ ADMIN_PASSCODE: "orbit-42" });
  const stranger = { chatId: "999@lid", senderIds: ["999@lid"], fromSelf: false };
  await t.message({ ...stranger, text: "claim wrong" });
  assert.equal(t.whatsapp.sent.length, 0);
  await t.message({ ...stranger, text: "claim orbit-42" });
  assert.match(t.whatsapp.last("999@lid")!.text, /set up as an admin/);
  assert.ok(t.store.isClaimedAdmin("999@lid"));
});

test("scheduled posts wait for their time, then go out", async () => {
  const t = ready();
  t.claude.callsTool("propose_announcement", { body: BODY, post_at: "2026-12-18 18:00", include_image: false }).says("");

  await t.admin(`${UPDATE}. post it friday 6pm`);
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /Goes out \*Fri 18 Dec 2026, 18:00\* once you reply \*send\*/);

  await t.admin("send");
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /Scheduled for \*Fri 18 Dec 2026, 18:00\*/);
  assert.equal(t.store.scheduled.length, 1);

  t.setNow("2026-12-18T17:59:00Z");
  await t.bot.tick();
  assert.equal(t.whatsapp.to(GROUP.jid).length, 0);

  t.setNow("2026-12-18T18:00:20Z");
  await t.bot.tick();
  assert.equal(t.whatsapp.to(GROUP.jid).length, 1);
  assert.equal(t.whatsapp.last(GROUP.jid)!.text, `${HEADER}\n\n${BODY}`);
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /Posted the announcement scheduled for/);
  assert.equal(t.store.scheduled.length, 0);
});

test("a scheduled post that is far too late (bot was offline) is skipped, with a notice", async () => {
  const t = ready();
  t.store.addScheduled({ id: "abc", body: BODY, postAt: "2026-12-14T12:00:00Z", chatId: ADMIN_JID, createdAt: "2026-12-14T10:00:00Z" });
  await t.bot.tick();
  assert.equal(t.whatsapp.to(GROUP.jid).length, 0);
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /skipped the post scheduled for \*Mon 14 Dec 2026, 12:00\*/);
  assert.equal(t.store.scheduled.length, 0);
});

test("a bad time goes back to the model as a tool error it can fix", async () => {
  const t = ready();
  t.claude
    .callsTool("propose_announcement", { body: BODY, post_at: "2026-12-01 10:00", include_image: false })
    .callsTool("propose_announcement", { body: BODY, post_at: "now", include_image: false })
    .says("");
  await t.admin(UPDATE);

  const retry = t.claude.requests[1]!;
  const result = (retry.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[])[0]!;
  assert.equal(result.is_error, true);
  assert.match(String(result.content), /not in the future/);
  assert.equal(t.store.getDraft(ADMIN_JID)!.postAt, undefined);
});

test("scheduled posts can be listed and cancelled through the agent", async () => {
  const t = ready();
  t.store.addScheduled({ id: "abc123", body: BODY, postAt: "2026-12-18T18:00:00Z", chatId: ADMIN_JID, createdAt: "2026-12-14T10:00:00Z" });
  t.claude.callsTool("list_scheduled", {}).callsTool("cancel_scheduled", { id: "abc123" }).says("Cancelled Friday's post.");
  await t.admin("cancel the friday post");
  assert.equal(t.store.scheduled.length, 0);
  const listResult = (t.claude.requests[1]!.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[])[0]!;
  assert.match(String(listResult.content), /id abc123 · Fri 18 Dec 2026, 18:00/);
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /Cancelled Friday's post\./);
});

test("'groups' then 'use N' picks the group, and warns when the bot can't post there", async () => {
  const t = setup();
  t.whatsapp.groups = [GROUP, { jid: "2@g.us", name: "Staff room", kind: "admins-only group", canPost: false }];
  await t.admin("groups");
  const list = t.whatsapp.last(ADMIN_JID)!.text;
  assert.match(list, /1\. \*Jovian Games Community\* \(community announcements\)/);
  assert.match(list, /2\. \*Staff room\* \(admins-only group\) ⚠️ I'm not an admin here/);
  await t.admin("use 2");
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /Announcements will go to \*Staff room\*.*\n\n⚠️/s);
  assert.equal(t.store.target!.jid, "2@g.us");

  t.store.setDraft(ADMIN_JID, { body: BODY });
  await t.admin("send");
  assert.equal(t.whatsapp.to("2@g.us").length, 0);
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /Only admins can post in \*Staff room\*/);
  assert.ok(t.store.getDraft(ADMIN_JID), "the draft is kept");
});

test("without a group, 'send' keeps the draft and explains what to do", async () => {
  const t = setup();
  t.store.setDraft(ADMIN_JID, { body: BODY });
  await t.admin("send");
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /Send \*groups\*, then \*use N\*/);
  assert.ok(t.store.getDraft(ADMIN_JID));
});

test("'cancel' drops the draft and 'unsend' deletes the last post", async () => {
  const t = ready();
  t.store.setDraft(ADMIN_JID, { body: BODY });
  await t.admin("cancel");
  assert.equal(t.store.getDraft(ADMIN_JID), undefined);

  t.store.setDraft(ADMIN_JID, { body: BODY });
  await t.admin("send");
  const ref = t.whatsapp.last(GROUP.jid)!.ref;
  await t.admin("unsend");
  assert.deepEqual(t.whatsapp.deleted, [{ jid: GROUP.jid, ref }]);
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /Deleted _❄️ Frostbite drops Friday!_/);
  await t.admin("unsend");
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /no announcement of mine to delete/);
});

test("AUTO_PUBLISH posts without waiting for 'send'", async () => {
  const t = ready({ AUTO_PUBLISH: "true" });
  t.claude.callsTool("propose_announcement", { body: BODY, post_at: "now", include_image: false }).says("");
  await t.admin(UPDATE);
  assert.equal(t.whatsapp.to(GROUP.jid).length, 1);
});

test("a picture from the admin is attached to the post", async () => {
  const t = ready();
  const image = { data: Buffer.from("fake-jpeg"), mimetype: "image/jpeg" };
  t.claude.callsTool("propose_announcement", { body: BODY, post_at: "now", include_image: true }).says("");
  await t.admin("new poster for frostbite, friday 6pm UTC", image);

  const sent = t.claude.requests[0]!.messages[0]!.content as Anthropic.ContentBlockParam[];
  assert.equal(sent[0]!.type, "image");
  assert.match(String(t.claude.requests[0]!.messages[1]!.content), /Image available to attach: yes/);

  const [picture, controls] = t.whatsapp.to(ADMIN_JID);
  assert.equal(picture!.text, `${HEADER}\n\n${BODY}`, "the picture preview shows exactly what the group will see");
  assert.ok(picture!.image);
  assert.match(controls!.text, /Reply \*send\*/);

  const draft = t.store.getDraft(ADMIN_JID)!;
  assert.ok(fs.existsSync(draft.imagePath!));
  await t.admin("send");
  const post = t.whatsapp.last(GROUP.jid)!;
  assert.equal(post.image!.data.toString(), "fake-jpeg");
  assert.equal(fs.existsSync(draft.imagePath!), false, "the stored image is removed once posted");
});

test("a refusal gets a polite reply and leaves no trace in the history", async () => {
  const t = ready();
  t.claude.then(() => ({ stop_reason: "refusal", content: [] })).says("Hi!");
  await t.admin("something it won't do");
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /can't help with that one/);
  await t.admin("hello");
  assert.deepEqual(
    t.claude.requests[1]!.messages.map((m) => m.role),
    ["user", "system"],
  );
});

test("API errors are explained, and the failed turn is dropped", async () => {
  const t = ready();
  t.claude
    .then(() => new Anthropic.APIConnectionError({ message: "network down" }))
    .says("Back online.");
  await t.admin(UPDATE);
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /couldn't reach Claude/);
  await t.admin(UPDATE);
  assert.equal(t.claude.requests[1]!.messages.length, 2);
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /Back online\./);
});

test("missing Claude credentials get a plain explanation", async () => {
  const t = ready();
  t.claude.then(() => new Anthropic.CredentialsError("Could not resolve authentication method."));
  await t.admin(UPDATE);
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /no Claude credentials\. Put ANTHROPIC_API_KEY in the \.env file/);
});

test("if WhatsApp fails mid-command, the admin is told and the draft is kept", async () => {
  const t = ready();
  t.store.setDraft(ADMIN_JID, { body: BODY });
  t.whatsapp.getGroup = async () => {
    throw new Error("WhatsApp isn't connected yet.");
  };
  await t.admin("send");
  assert.match(t.whatsapp.last(ADMIN_JID)!.text, /That didn't work: WhatsApp isn't connected yet\./);
  assert.ok(t.store.getDraft(ADMIN_JID));
});

test("state survives a restart", async () => {
  const t = ready();
  t.store.setDraft(ADMIN_JID, { body: BODY });
  const { Store } = await import("../src/store.js");
  const again = new Store(t.dataDir);
  assert.equal(again.getDraft(ADMIN_JID)!.body, BODY);
  assert.equal(again.target!.name, GROUP.name);
});
