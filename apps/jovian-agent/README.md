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

## What you need

- **Node.js 20 or newer.**
- **A WhatsApp account for the bot.** A spare number is best (a cheap SIM, or the WhatsApp Business app on a
  second number). The bot links to it the way WhatsApp Web does, so the phone only has to scan a QR code once
  and then be online now and then.
- **Claude access.** Sign in on the machine that runs the bot with `ant auth login` (a Claude Console
  account), or put an API key from https://platform.claude.com/settings/keys in `.env`.
- **A computer that stays on** while you want the bot to answer: your PC, a Raspberry Pi or a small cloud server.

## Set up (about 10 minutes)

1. **Install.**

   ```bash
   cd apps/jovian-agent
   npm install
   cp .env.example .env
   ```

2. **Fill in `.env`.** At least `ADMIN_NUMBERS` (your own number, with country code: the people allowed to
   send updates), `TIMEZONE`, and `ANTHROPIC_API_KEY` unless you used `ant auth login`.

3. **Try the agent in your terminal first** (optional, no WhatsApp needed). You play the admin; what would
   be posted is printed instead:

   ```bash
   npm run try
   ```

4. **Start the bot and link WhatsApp.**

   ```bash
   npm start
   ```

   A QR code appears. On the bot's phone open WhatsApp, **Settings > Linked devices > Link a device**, and scan
   it. The session is saved in `data/auth`, so you only do this once.

5. **Add the bot's number to your group** (or community), and **make it an admin** if only admins can post
   there. For a WhatsApp Community, the bot must be a community admin to post in its Announcements group.

6. **Pick the group.** From your own phone, send the bot a private message: `groups`. It lists the groups it
   is in; reply `use 1` (or whichever number). It warns you if it can't post somewhere.

7. **Send it an update.** That's it.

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

- a number in `ADMIN_NUMBERS`;
- anyone who sends `claim <passcode>` when `ADMIN_PASSCODE` is set (useful because WhatsApp sometimes hides
  phone numbers behind anonymous ids; if the bot ignores you, its terminal shows the id it saw);
- the bot account's own **Message yourself** chat (`ALLOW_SELF_CHAT=true`), handy if you run the bot on your own number.

## Make it sound like you

- **`style-guide.md`** is the house style: voice, format, and standing facts such as your Discord link. The
  agent reads it at start-up, so restart after editing.
- **`HEADER`** in `.env` changes the line at the top of every message. The header is added in code, on the
  single path every outgoing message takes, so it is never missing or doubled, whatever the model writes.
- **`AGENT_EFFORT`**: `low` is fastest, `medium` (default) is a good balance, `high` follows the style guide
  most closely.

## Keeping it running

Run it under a process manager so it restarts with the machine, for example with [pm2](https://pm2.keymetrics.io):

```bash
npm install -g pm2
pm2 start npm --name jovian-agent -- start
pm2 save && pm2 startup
```

- Run only **one** copy per WhatsApp account; a second copy disconnects the first.
- `data/` holds the WhatsApp session and the bot's memory (drafts, schedule, recent posts). Keep it private and
  back it up. To link a different phone, stop the bot, delete `data/auth` and start again.
- If the bot was offline when a scheduled post was due, it posts it when it comes back, unless it is more than
  `LATE_GRACE_MINUTES` late; then it skips it and tells you.

## How it works

| File | Role |
| --- | --- |
| `src/agent.ts` | The agent: Claude Haiku 5.5 on the Messages API, with four tools (`propose_announcement`, `list_recent_announcements`, `list_scheduled`, `cancel_scheduled`). One conversation per admin chat. |
| `src/bot.ts` | The workflow: admin check, commands, drafts and previews, posting, the schedule. |
| `src/whatsapp.ts` | WhatsApp connection (QR login, reconnects, receiving DMs and pictures, posting). |
| `src/format.ts` | Adds the header; turns any Markdown the model writes into WhatsApp formatting. |
| `src/store.ts` | Everything remembered between restarts, in `data/state.json`. |
| `src/console.ts` | The `npm run try` terminal mode. |

The model can draft, look things up and cancel scheduled posts, but it has no tool that posts: only your
`send` does. To give it a new ability, add a tool definition to `TOOLS` in `src/agent.ts` and its
implementation to `toolHost()` in `src/bot.ts`.

At Haiku 5.5's prices an announcement costs a small fraction of a cent.

```bash
npm test           # the whole flow against a scripted model and a fake WhatsApp
npm run typecheck
```

## Good to know

The bot connects with [Baileys](https://baileys.wiki), an open-source library that speaks the WhatsApp Web
protocol. It is not an official WhatsApp API and is not endorsed by WhatsApp. It is meant for exactly this
kind of low-volume use, but WhatsApp can restrict numbers that behave like spam, which is one more reason to
give the bot its own number.
