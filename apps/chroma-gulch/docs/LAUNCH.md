# Getting Chroma Gulch seen

A playbook for the first two weeks after you decide to tell people. It is written for one person
with no budget, and it leans on what this game has that others do not: **one of your friends is
secretly a bird**, **eggs are fragile**, and **it is free in a browser tab, nothing to install**.

The advice from outside sources is marked with its source (listed at the end). Most of those
sources are guides written by marketers or by services that sell to developers, so their numbers
are directional, not promises.

## 0. Before anything goes out: the server

Do this first. Attention you cannot serve is attention wasted.

- **The free plan holds two online posses at once.** That is measured, not guessed: the plan is
  0.15 of a processor and 512 MB, one posse of eight used about a third of it, and the server is
  set to start at most two (`CG_MAX_ROOMS`, README, "It is hosted"). A post that lands brings far
  more than sixteen people in an hour. Everyone after the second posse is told the server is full.
  Solo rides with bots run in the visitor's own browser and still work for everyone.
- **It sleeps.** After 15 minutes with nobody connected, the first visitor waits about 14 s for
  the page and 22 s for a posse (measured 16 December 2026). Render's documentation gives the
  15 minutes and up to about a minute to wake [render-free].
- **The free plan's hours are shared** across the whole Render workspace: 750 instance hours a
  month, after which free services are suspended until the next month [render-free]. Your other
  free services on that account draw from the same 750.
- **What to do:** move the service to a paid instance for the launch weeks, then raise
  `CG_MAX_ROOMS` to what that instance measures. The smallest paid plan (half a processor) ran a
  ten-minute session with no stalls (`docs/TESTING.md`, section 5c). This costs money every month,
  so it is your call, not something done for you.

## 1. What you have to post

All made from the running game, nothing drawn in afterwards but the words:

| File | Where it goes |
|---|---|
| `dist/hype/chroma-gulch-launch-trailer.mp4`, 87 s (your studio ident, then 80 s of game), 1920x1080, 104 MB | YouTube, the itch.io page, Reddit, press and streamer emails |
| `dist/hype/chroma-gulch-launch-trailer-small.mp4`, the same at 41 MB | phones, slow connections, Bluesky (100 MB cap). Discord takes 10 MB without Nitro: post the YouTube link there, which plays in the chat |
| `dist/hype/social/chroma-gulch-vertical.mp4`, 32 s, 1080x1920, hook first, no ident | TikTok, YouTube Shorts, Instagram Reels |
| `dist/hype/social/chroma-gulch-thumbnail.jpg`, 1280x720 | YouTube thumbnail, itch.io cover, link previews |
| `dist/hype/social/loop-*.mp4`, 4 to 7 s each, 1280x720, 1-2 MB | X, Bluesky, Reddit and Discord |

The loops: `cuckoo-unmasked` (the vote and the bird where Tex sat), `buggy-jump` (off the ledge,
"Yep. That's us."), `tongue-snatch`, `egg-toss`, `rooster-stomp` and `eggs-are-fragile` (the
buggy lands on its nose). None of these files is in the repository; `README.md`, "The trailer",
says how to make them again.

Why the vertical cut has no ident: a short-form feed decides in its first second or two whether
someone keeps watching, and the guides agree the opening must be the hook itself [presskit-tiktok]
[findclout]. A logo is the moment people flick past. The ident stays on the full trailer, where
people chose to watch.

## 2. The hook, in one line each

Lead with the thing people would tell a friend about. Three angles, each a short clip:

1. **The betrayal.** "One of your friends is secretly a bird." Show the swap at the crate, the
   painted stone turning up in the count, the vote, and the bird where Tex was sitting.
2. **The disaster.** "POV: you let your friend drive." The buggy leaves the ledge, freezes in the
   air ("Yep. That's us."), and lands in yolk.
3. **The heist.** "Chameleons stealing eggs from birds." Blend into the grass beside a sentry,
   steal an egg with your tongue, then "Don't get spotted... or do."

Every clip ends the same way: the name, "free in your browser, 4 to 8 friends", and a question
that invites a reply ("Who in your group is the Cuckoo?"). That ending is the format one creator
credits for his reach [80lv-joe].

## 3. Where, in order of how much each is worth to this game

1. **TikTok, YouTube Shorts, Instagram Reels.** One clip a day for the first week, made for each
   platform rather than the same file everywhere (sources disagree on reposting the identical
   file, so do not [geekchamp]). Judge each clip by its retention graph (where people stop
   watching), not its views, and change the first seconds of the next one [htmag-hooks]. Viewers
   rarely click a link in a bio, so expect a lag between a clip doing well and people playing
   [findclout]. Skip paid ads at first: guides say they rarely pay back for indie games [presskit-tiktok].
2. **Reddit, one community at a time.** r/WebGames is made for exactly this, a game that plays in
   the browser from a link, and developers post their own games there [webgames-feed]. Then
   r/IndieGaming with the trailer, one post per real milestone [steampage-reddit], and r/gamedev's
   weekly Screenshot Saturday thread with a loop [impress-reddit]. Many subreddits limit how much
   of your posting can be about your own game [gtstu-reddit]. Posting the same clip to four
   subreddits in an hour gets posts removed and accounts banned [steampage-reddit]. Read each
   sidebar before posting; the rules change.
3. **Streamers and YouTubers who play party games.** A game for 4 to 8 people that needs no
   install and no keys is an easy yes for someone whose audience watches Among Us-style games.
   Most outreach fails because it goes to the wrong people, not because of the email
   [steampage-streamers]. Pick creators who already play social-deduction and party games, write
   two lines and a link, and send ten a day. Services such as Keymailer and Lurkit vet creators
   for key giveaways [steampage-streamers]; you have no keys to give, so a direct, personal note
   is the whole job.
4. **A Discord server with a "looking for a posse" channel.** The game needs four people. The
   biggest reason someone who liked the trailer never plays is having nobody to play with that
   evening. One channel where strangers find a posse turns viewers into players.
5. **itch.io.** A page there gets found by people browsing for browser and multiplayer games.
   Two ways to do it: a page that links to the game, or an HTML page that embeds the game from its
   own address. The embed needs a secure connection from the browser to the game server, which
   Render provides; whether itch.io's page lets an embedded game reach its server should be tried
   on the live page before announcing it [itch-wss].
6. **Web game portals, later and deliberately.** CrazyGames and Poki bring large audiences, but
   both want their own SDK (their ads, their rules) and a review. CrazyGames starts a game in a
   limited Basic launch and opens it fully, with revenue share, after a QA review [crazygames-req].
   Poki states a preference for publishing web exclusives [poki-deals]. Both are business
   decisions for later, after you see whether people stay.

X and Bluesky are worth the loops and the #ScreenshotSaturday tag, but expect less from them than
from the list above.

## 4. Ready to paste

**Reddit title (r/WebGames):** I made a free browser game where 4-8 friends play chameleon outlaws
stealing eggs from bird gangs, and one of you is secretly a bird

**Reddit title (r/IndieGaming), with the trailer:** Chroma Gulch: a western heist where eggs crack
if you drive like an idiot, and one of your posse is a bird in disguise

**Short-form caption:** one of your friends is secretly a bird 🥚 free in your browser, 4-8 players
(no download) #indiegame #partygame #gaming

**X / Bluesky:** Chameleon outlaws. Bird gangs. Eggs that crack if you land the buggy wrong. And
one of your posse is secretly a Cuckoo, swapping your eggs for painted stones. Free in your
browser, 4-8 friends: chroma-gulch.onrender.com #indiedev #ScreenshotSaturday

**To a streamer (subject: "A free 8-player social deduction game for your chat"):**
Hi NAME, I loved your stream of GAME. I made Chroma Gulch, a free browser game for 4 to 8 people:
a western egg heist where one of the posse is secretly a bird. No download, no keys, one link
for everyone: chroma-gulch.onrender.com. 80-second trailer: LINK. If it is not for you, no reply
needed. Thanks!

## 5. Two weeks

| Day | Do |
|---|---|
| 0 | Server on a paid instance and posse limit raised (section 0). Discord made. itch.io page drafted. |
| 1 | Clip 1 (the betrayal) on all three short-form platforms. r/WebGames post. |
| 2 | Clip 2 (the disaster). Answer every comment on day 1's posts. |
| 3 | Clip 3 (the heist). Trailer on YouTube. |
| 4-5 | Ten streamer notes a day. Recut whichever clip held viewers best with a new opening. |
| Sat | Screenshot Saturday on r/gamedev, X and Bluesky, with a loop. |
| 7 | r/IndieGaming with the trailer. itch.io page public. |
| 8-13 | One short clip a day, made from what worked. More streamer notes. |
| 14 | Look back: which opening held viewers, which community sent players, and whether the server held. |

## 6. What to watch

- **Short videos:** the retention graph, above all the first three seconds [htmag-hooks].
- **The game:** how many posses start and how often the server turns one away. The server writes
  a line to its log for each; read it in Render's dashboard. The game stores nothing about players.
- **The server:** Render's CPU and memory graphs while posses run. If they sit near the top, raise
  the plan before the next push, not after.

## 7. Do not

- Buy views, upvotes or followers, or ask friends to vote a post up: platforms catch it and it
  gets accounts banned.
- Use another game's name or footage in a title, a thumbnail or an advert.
- Post the same thing to many communities at once [steampage-reddit].

## Sources

- [render-free]: [Render: Deploy for Free](https://render.com/docs/free); [Do Render apps sleep?](https://render.com/articles/do-render-apps-sleep-or-have-cold-starts)
- [presskit-tiktok]: [presskit.gg: TikTok indie game marketing](https://presskit.gg/field-guides/tiktok-indie-game-marketing)
- [findclout]: [FindClout: How to market an indie game on TikTok, Reels and Shorts](https://findclout.com/blog/how-to-market-an-indie-game-on-tiktok)
- [80lv-joe]: [80.lv: the secrets to viral success according to Indie Game Joe](https://80.lv/articles/the-secrets-to-viral-success-in-game-marketing-according-to-indie-game-joe)
- [htmag-hooks]: [How To Market A Game](https://howtomarketagame.com/?p=1889)
- [geekchamp]: [GeekChamp: promote an indie game across TikTok and YouTube Shorts](https://geekchamp.com/promote-an-indie-game-across-tiktok-and-youtube-shorts/)
- [webgames-feed]: [r/WebGames, newest posts](https://redlib.hackliberty.org/r/WebGames/new)
- [steampage-reddit]: [Steam Page Analyzer: Reddit marketing](https://www.steampageanalyzer.com/blog/reddit-indie-game-marketing)
- [impress-reddit]: [impress.games: how to promote your indie game on Reddit](https://impress.games/blog/how-to-promote-your-indie-game-on-reddit)
- [gtstu-reddit]: [How to promote your indie game on Reddit without getting banned](https://gtstu.com/promote-indie-game-reddit-without-ban/)
- [steampage-streamers]: [Steam Page Analyzer: streamer outreach](https://www.steampageanalyzer.com/blog/how-to-get-streamers-to-play-your-game)
- [itch-wss]: [itch.io: HTML5 games](https://itch.io/docs/creators/html5); [itch.io forum: restrictions on WebSockets in HTML games](https://itch.io/t/3090011/are-there-restrictions-for-using-websockets-in-html-games)
- [crazygames-req]: [CrazyGames requirements](https://docs.crazygames.com/requirements/intro/)
- [poki-deals]: [Poki for Developers: deals](https://sdk.poki.com/deals)
