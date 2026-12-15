# Jovian Games Informational Agent

A WhatsApp bot built on Claude Haiku 5.5. You message it a quick update in plain words, it writes a proper
announcement, shows you a draft, and posts it to your group or community announcements when you reply
**send**. Every message it sends starts with:

> 🪐 *Jovian Games Informational Agent*

```
You (private chat with the bot)                        Your announcement group
────────────────────────────────                       ────────────────────────
frostbite map drops friday 6pm UTC,
double xp all weekend
                    ──► Claude Haiku 5.5 writes it
📝 Draft for Jovian Games Community
┈┈┈┈┈┈┈┈┈┈┈┈
❄️ *Frostbite drops Friday!*
New map *Frostbite* lands Friday 18 Dec, 6pm UTC.
- Double XP all weekend
┈┈┈┈┈┈┈┈┈┈┈┈
Reply send to post it, cancel to drop it, or tell me what to change.

make it shorter            ──► revised draft
send                       ──────────────────────────► 🪐 Jovian Games Informational Agent
                                                       ❄️ Frostbite drops Friday! ...
```

You can also run it from a **website**: paste your Claude API key, link WhatsApp, chat with the agent, and
connect **Claude** (claude.ai, the Claude app or Claude Code) so you can just tell Claude about game changes.

## What you need

- **A WhatsApp account for the bot.** A spare number is best (a cheap SIM, or the WhatsApp Business app on a
  second number). The bot links to it the way WhatsApp Web does, so you link it once and the phone only has to
  be online now and then.
- **A Claude API key** from https://console.anthropic.com/settings/keys (you paste it on the website).
- **Somewhere to run it** that stays on: Render (below, about $7.25 a month), or your own computer.

## Host it on Render

The repository has a `render.yaml` Blueprint: a Starter web service plus a 1 GB disk that keeps the WhatsApp
session, settings and memory across deploys. (Free instances sleep and have no disk, so they can't hold a
WhatsApp connection.)

1. **Create it.** In Render: **New > Blueprint**, pick this repository, and apply. The first deploy takes a
   few minutes.
2. **Open the setup link.** In the service's **Logs**, find the line `Setup link (open it to finish setting
   up): https://….onrender.com/setup/…`. Open it, choose a password for the website, and paste your Claude
   API key (it's tested before it's saved).
3. **Link WhatsApp.** On the website, under **WhatsApp**:
   - **Show QR code**, then on the bot's phone: WhatsApp > **Settings > Linked devices > Link a device**, and
     scan it; or
   - **Use a phone number instead** (best if the website is open on that same phone): type the bot's number,
     and you get an 8-character code. On the phone: **Linked devices > Link a device > Link with phone number
     instead**, and type the code.
4. **Add the bot's number to your group** (or community), as an **admin** if only admins can post there. For a
   WhatsApp Community, the bot must be a community admin to post in its Announcements group.
5. **Pick the group** on the website, under **Announcement group**.
6. **Send it an update** in the website's chat, from WhatsApp (add your number under **Settings**), or
   through Claude (next section).

Forgot the website password? In Render, set the environment variable `DASHBOARD_PASSWORD`: it then works as
the password. You can also set `ANTHROPIC_API_KEY` there instead of pasting the key on the website; a key
saved on the website takes priority.

## Connect Claude

The website's **Connect Claude** card shows a private link, `https://…/mcp/<secret>`. Add it as a connector:

- **claude.ai or the Claude app:** Settings > Connectors > **Add custom connector**, name it "Jovian Agent",
  paste the link.
- **Claude Code:** `claude mcp add --transport http jovian https://…/mcp/<secret>`

Then tell Claude what changed, for example *"Tell the Jovian agent the winter event starts Friday 6pm UK
time, with double XP"*. Claude passes it on (`tell_agent`), shows you the draft, and posts it only when you
approve (`post_draft`). It can also check the agent's status, list or cancel what's scheduled, and take down
the last post. What Claude says to the agent shows up in the website's chat too.

Anyone with the link can use the agent, so keep it private; **Make a new link** on the website retires the old one.

## Run it on your own computer instead

Needs **Node.js 20.11 or newer**.

```bash
cd apps/jovian-agent
npm install
cp .env.example .env    # optional: every setting has a default, most are also on the website
npm start
```

It prints a setup link for `http://localhost:3000`; from there it's the same as on Render. To reach the
website from other devices, set `HOST=0.0.0.0` (and put it behind HTTPS).

To try the agent in your terminal without WhatsApp or the website (you play the admin, and what would be
posted is printed instead):

```bash
npm run try
```

## Using it

Message the bot like you'd message a colleague:

- `Server maintenance thursday 2-4am UTC, no matches during that window`
- `Winter tournament signups open now, top 3 get exclusive skins, link: https://example.com/signup`
- A picture with a caption: `new poster for the frostbite launch` (the picture is attached to the post)
- `post it saturday at 10am` schedules it instead of posting straight away.
- `shorter`, `less hype`, `add the discord link`, `translate it to Spanish` revise the draft.
- `what's scheduled?` or `cancel the saturday post` work too.

| Command     | What it does                                           |
| ----------- | ------------------------------------------------------ |
| `send`      | Post the draft (or schedule it, if it has a time).     |
| `cancel`    | Drop the draft.                                        |
| `groups`    | List the bot's groups; `use N` picks one.              |
| `scheduled` | Show the queue of scheduled posts.                     |
| `unsend`    | Delete the bot's last announcement for everyone.       |
| `status`    | Group, draft, queue, last post, settings.              |
| `reset`     | Make the agent forget this conversation.               |
| `help`      | The list above, in WhatsApp.                           |

Nothing reaches the group until you reply `send`. If you'd rather it post straight away, set
`AUTO_PUBLISH=true`.

### Who can send updates

The bot only listens to private messages from admins, and ignores everything else, including the group itself.
An admin is any of:

- a number under **Settings** on the website (or in `ADMIN_NUMBERS`);
- anyone who sends `claim <passcode>` when `ADMIN_PASSCODE` is set (useful because WhatsApp sometimes hides
  phone numbers behind anonymous ids; if the bot ignores you, its terminal shows the id it saw);
- the bot account's own **Message yourself** chat (`ALLOW_SELF_CHAT=true`), handy if you run the bot on your own number.

## Make it sound like you

- **`style-guide.md`** is the house style: voice, format, and standing facts such as your Discord link. The
  agent reads it at start-up: edit it in the repository and Render redeploys (locally, restart).
- **`HEADER`** in `.env` changes the line at the top of every message. The header is added in code, on the
  single path every outgoing message takes, so it is never missing or doubled, whatever the model writes.
- **`AGENT_EFFORT`**: `low` is fastest, `medium` (default) is a good balance, `high` follows the style guide
  most closely.

## Keeping it running

- Run only **one** copy per WhatsApp account; a second copy disconnects the first. (On Render the disk
  already makes deploys stop the old copy before starting the new one.)
- The data folder (`/var/data` on Render, `data/` locally) holds the WhatsApp session, the website settings
  (including your API key and the connector secret) and the bot's memory. Keep it private.
- If WhatsApp logs the bot out (someone removed it under Linked devices), the website says so: link it again.
- If the bot was offline when a scheduled post was due, it posts it when it comes back, unless it is more than
  `LATE_GRACE_MINUTES` late; then it skips it and tells you.
- On your own computer, a process manager keeps it running, e.g. [pm2](https://pm2.keymetrics.io):
  `pm2 start npm --name jovian-agent -- start`, then `pm2 save && pm2 startup`.

## How it works

| File | Role |
| --- | --- |
| `src/agent.ts` | The agent: Claude Haiku 5.5 on the Messages API, with four tools (`propose_announcement`, `list_recent_announcements`, `list_scheduled`, `cancel_scheduled`). One conversation per admin chat. |
| `src/bot.ts` | The workflow: admin check, commands, drafts and previews, posting, the schedule. |
| `src/whatsapp.ts` | WhatsApp connection: linking by QR code or pairing code, reconnects, receiving DMs and pictures, posting. |
| `src/web.ts` | The website: setup link, login, API key, WhatsApp linking, group, settings, chat. |
| `src/mcp.ts` | The Claude connector: an MCP server at `/mcp/<secret>` (Streamable HTTP, stateless). |
| `src/inbox.ts` | The website chat, shared by the website and Claude. |
| `src/settings.ts`, `src/claude.ts` | Settings saved from the website; the Claude client that uses the saved key. |
| `src/format.ts` | Adds the header; turns any Markdown the model writes into WhatsApp formatting. |
| `src/store.ts` | Drafts, schedule and recent posts, in `state.json`. |
| `src/index.ts`, `src/console.ts` | `npm start` (everything) and `npm run try` (terminal mode). |
| `public/` | The website's page, script and styles (no build step). |

The model can draft, look things up and cancel scheduled posts, but it has no tool that posts: only your
**send** (or **Post it** on the website, or Claude's `post_draft` after you approve) does. To give it a new
ability, add a tool definition to `TOOLS` in `src/agent.ts` and its implementation to `toolHost()` in `src/bot.ts`.

At Haiku 5.5's prices an announcement costs a small fraction of a cent.

```bash
npm test           # the whole flow, the website and the connector, against a scripted model and a fake WhatsApp
npm run typecheck
```

## Good to know

The bot connects with [Baileys](https://baileys.wiki), an open-source library that speaks the WhatsApp Web
protocol. It is not an official WhatsApp API and is not endorsed by WhatsApp. It is meant for exactly this
kind of low-volume use, but WhatsApp can restrict numbers that behave like spam, which is one more reason to
give the bot its own number.
