# EVO Events

A Telegram bot that organizes CS2 sessions for a group of friends: it mentions everyone, collects
RSVPs on a pinned message, reminds the squad before the match, and posts the FACEIT scoreboard
afterwards — rating, swing and the Elo each player won or lost.

Built for one group of about five players, and every decision assumes that: no admin panel, one
SQLite file on one volume.

Interface language is **Ukrainian**. Code and comments are English.

**Stack:** TypeScript on Node 24 (run directly, no build step — Node strips the types),
[grammY](https://grammy.dev/) for Telegram, built-in `node:sqlite` for storage,
[node-tls-client](https://github.com/Sahil1337/node-tls-client) for faceit.com's own scoreboard, and
DeepSeek for birthday toasts, and [satori](https://github.com/vercel/satori) with
[resvg](https://github.com/thx/resvg-js) to draw the result card.

## What it does

**Events.** `@all CS 22:00` mentions everyone on the list, pins a message with 🍌 Joining / ❌ Not
joining buttons, and schedules the rest. RSVPs update the pinned message in place, and a "Mentioned:"
block names whoever hasn't answered yet. The squad caps at five — the Joining button disappears at
5/5, and dropping out reopens the seat. Ten minutes before start, a reminder
goes out — only if at least two people are in — naming whoever is still undecided. At start time the
event unpins and the buttons come off. Several events can be live at once, each with its own RSVPs
and schedule.

`@all CS` with no time just mentions people. Nothing is pinned, nothing is scheduled.

`@all` works anywhere in the message — `CS 22:00 @all` or `хто на CS @all о 22:00?` — as long as it
stands as its own word. The tag is dropped and the rest becomes the event text.

**Match results.** Finished matches post automatically as a picture: the score across the map, both
teams' average Elo after the match as FACEIT's scoreboard shows it (ours outlined in the result's
colour), and a table sorted by FACEIT rating — each player with their FACEIT avatar (or their
initial, without one), their Elo and that match's change (↑25 / ↓23, nothing when it didn't move), their rating (gold from
1.80, green from 1.30, white from 0.90, red below) and swing, and their K/D/A, ADR and KAST. On a win the
team's top rating gets a gold MVP star on their avatar, in the same orange-to-yellow as a 1.80+ rating.
Only one player gets it: ratings are compared unrounded, and ADR breaks an exact tie. It is judged
across all five, so a teammate from outside the group topping it means no star. Rows have a subtle rating-coloured tint fading toward ADR — 10%, or 20% for a gold
rating, which fades FACEIT's orange to yellow.
Every displayed player rated 0.70 or below gets a knocked-out poop on the avatar, even when no one else on
the card has a rating; MVP takes priority. The FACEIT link rides in the caption. If the picture
can't be drawn, the
same result posts as Telegram's own rich table. Only matches **two or more** linked members played in — solo queue stays
off the group's feed.

The card follows FACEIT's Season 10 look: Geist type, a rounded map banner edged in orange, and FACEIT's
own greens, reds and rating chips.

The map behind the score is drawn from HD screenshots bundled in [`assets/maps/`](assets/maps/), since
FACEIT's own map images are too small for the banner; a map not in there gets a plain banner.

Rating, swing, KAST and the exact per-match Elo change come from faceit.com's own scoreboard, which the
open FACEIT API doesn't carry. That fetch is **best-effort**: when it fails — an error, a match
faceit.com withholds (`403 err_f0`) both signed in and anonymously, or one with a player still unrated —
the match is held, along with any match played after it, and retried once on the next poll.
If it fails again the post goes out without the Rating and KAST columns, the Elo lines or the teams'
Elo. A scoreboard faceit.com hasn't filled in yet — no players, or nobody on either team rated — is
instead retried on every poll until an hour after the match, then held once more like any failure;
matches played after it wait without being fetched. A Cloudflare challenge holds its match until the challenge clears.

Since late October 2026 faceit.com withholds nearly every scoreboard from anonymous callers. With
`FACEIT_COOKIE` set, every scoreboard is fetched as a signed-in spare account; without it, once
that login has expired, or when the signed-in request is refused, the bot asks anonymously. When
the login expires — after 21 days — the log says `[faceit] FACEIT_COOKIE rejected`: copy a fresh value and restart.

**Shitters.** `/shitters` posts the season's poop board to the group: every linked member who rated
0.70 or lower — the card's 💩 badge — in a FACEIT match this season and how many times,
how many matches they played and what share of them that is, split into solo and squad games (squad: two or more of us
on one team). The worst share comes first — 1 poop in 3 matches ranks above 3 in 20 — and wears the
poop with a gold crown, and the one member with the most poops, unless tied, is tinted brown; members with no poop, and anyone no longer linked, are left off. The board closes
with the season's total — every listed member's poops added up. It is posted
as a picture in the result card's style, poop badge and all, with a video link in the caption, and as
text if the picture can't be drawn; the `/shitters` message itself is removed. A result card that shows a poop is
followed by the board, once per poll however many cards show one. **Solo games count too**, so the board is each member's whole season; each solo game
costs the bot one faceit.com scoreboard request. Ratings are kept in the bot's own database as matches
finish, so the command itself calls no API. FACEIT Season 10 (from 9 December 2026) was filled in once
from the members' match history.

**Birthdays.** Members add their own date with `/birthday 25-08-1990`, and on the day the bot posts
a short toast written for them — 70 words at most, and the only AI-written message the bot sends.
The model is told only the age they're turning; the name reaches it as a placeholder and is swapped
in afterwards. It's told at length to invent nothing else: no remembered clutch, no stat, no match
that never happened. Greetings go out from 09:00 🇺🇦 Kyiv, and a 29 February birthday is greeted on
the 28th in a non-leap year.

Times display in both 🇺🇦 Kyiv and 🇪🇺 CET. Slash commands are hidden from the group by Telegram, and
every hint, error and confirmation is sent privately, so the chat stays clean.

## Commands

| Trigger | Effect |
|---|---|
| `@all CS 22:00` | Mention everyone, pin an event with RSVP buttons, schedule reminder and unpin |
| `@all CS` | Mention everyone only — no time, no event |
| `/cancel` | Cancel an active event. With more than one live, reply it to the event you mean |
| `/mute` · `/unmute` | Opt out of / into `@all` mentions |
| `/faceit <nickname>` | Link a FACEIT account. A typo comes back as tap-to-copy suggestions |
| `/faceit` | Show which account you're linked to |
| `/faceit off` | Unlink |
| `/birthday <dd-mm-yyyy>` | Save your birthday, so the group gets a toast on the day. `5-3-1990` works too |
| `/birthday` | Show the date you saved |
| `/birthday off` | Remove it |
| `/shitters` | The FACEIT season's 💩 board, posted to the group |
| `/help` | The `@all` syntax — the one thing the `/` menu can't list, since `@all` isn't a command — plus every command and where a newcomer starts. Shown only to you, as a rich message with a tappable command table |
| *someone joins* | A welcome naming them and the group, pointing at `/help`. Joining alone doesn't opt anyone into `@all` — that stays `/unmute` |

Commands work in groups only and are case-insensitive. The `/` menu is published on every boot and
**overwrites whatever is in BotFather**. `/help` prints its list from that same registry, so the
two can't disagree.

## Running it

You need Node 24.3+, a bot token, and two settings on the bot itself:

- **Privacy mode off** — BotFather → `/setprivacy` → your bot → Disable. Without this the bot never
  sees `@all`, because Telegram only forwards commands to a privacy-mode bot.
- **Admin in the group**, with *Pin Messages* and *Delete Messages*.

```bash
git clone https://github.com/olekpuchka/EVO-events.git
cd EVO-events
npm install
cp .env.example .env          # fill in BOT_TOKEN
node --env-file=.env bot.ts
```

The SQLite file is created at `app/data/` on first run (gitignored). The first match post also
downloads `node-tls-client`'s native library into your temp directory; the Docker image ships it
pre-installed instead. `npm run dev` restarts on change; `npm run typecheck` and `npm test` are the
checks. `npm run card:preview` draws a sample result card into `card-preview/` (`card.html` and
`card.png`) on Mirage, offline, so the avatars show as initials — one row per rating tier, the MVP
star and the poop included, and `-- --loss` for the losing side; `-- --avatars` fetches the sample
nicknames' real FACEIT avatars with `FACEIT_API_KEY`, `-- --map-id=de_nuke` picks another map, and
`-- --send=<chat id>` with `BOT_TOKEN` set posts it to a chat. `-- --board` draws the `/shitters` board from sample rows
into `card-preview/board.png` instead (with `--send`, it posts that). `-- --match=<match id or room URL>
--players=nick1,nick2` draws a real match instead, exactly as the bot would post it, treating the
named players as linked members (the first team, without `--players`). The script reads `.env`.

**The mention list starts empty.** The Bot API cannot enumerate a group's members, so people add
themselves with `/unmute` — until someone does, `@all` has nobody to mention and says so.

## Configuration

Everything is set through environment variables, all read in one place,
[`src/config.ts`](src/config.ts).

**Secrets** — supply at runtime (`.env` locally, host settings in production), never as a Dockerfile
`ENV`: that is baked into the image and readable with `docker history`.

| Variable | Notes |
|---|---|
| `BOT_TOKEN` | Required. The process exits at startup without it |
| `FACEIT_API_KEY` | Required for match results ([developers.faceit.com](https://developers.faceit.com)). Without it the bot starts, warns, and every poll 401s |
| `FACEIT_COOKIE` | Optional. The value of the `__Host-FaceitGatewayAuthorization` cookie from a **spare** FACEIT account, signed in on faceit.com (DevTools → Application → Cookies). Sent on every scoreboard request. Unset, scoreboards are asked for anonymously, and a withheld one is held one poll, then posts without figures. Don't log that account out — it kills the value. It lasts **21 days**, so re-copy it every three weeks |
| `DEEPSEEK_API_KEY` | Optional, for birthday toasts. Unset means a built-in toast instead of an AI one |

**Everything else** is defaulted, so the bot runs with no configuration at all.

| Variable | Default | Notes |
|---|---|---|
| `DATA_DIR` | `/app/data` in the image, `app/data` locally | Where `members.db` goes |
| `FACEIT_POLL_MINUTES` | `20` | How often to check for finished matches (minimum `5`) |
| `EU_TIMEZONE_MEMBERS` | empty | Comma-separated user IDs whose typed times mean CET rather than Kyiv |
| `UV_THREADPOOL_SIZE` | `8` in the image, CPU cores × 2 locally | Node's libuv threadpool, which faceit.com requests share with DNS; at most half of it goes to them |

> Defaults live only in `src/config.ts`; the Dockerfile sets just `DATA_DIR` and `UV_THREADPOOL_SIZE`.

## Project structure

```
bot.ts              composition root — config checks, handlers, scheduler, shutdown
src/
  config.ts         every process.env read in the project
  log.ts            timestamps on console output
  types.ts          shared SQLite row and FACEIT response shapes
  adapters/         one module per external system — db, faceit (open API, faceit.com, avatars), ai,
                    card (the result-card and /shitters board renderer, in a child process)
  view/             data → strings; no I/O, no Telegram context
  handlers/         Telegram entry points — events, results, birthdays, shitters, guards
assets/             fonts and map banners the result card is drawn with
docs/               design decisions per feature, linked from AGENTS.md
test/               node:test suites: the pure view/ modules and the post builder
.agents/skills/     coding-agent workflows (skills), shared by Codex and Claude Code
scripts/            dev-only, not in the image: card-preview
```

One rule holds it together: **exactly one module talks to each external system.** Nothing outside
`adapters/faceit.ts` calls `fetch`, nothing outside `adapters/db.ts` imports `node:sqlite`, nothing
outside `adapters/ai.ts` builds an LLM client, nothing outside `adapters/card-worker.ts` imports
satori or resvg. `view/` imports no adapter and no handler, which keeps
it importable on its own — `adapters/db.ts` creates the database at import time.

## Deploying

Hosted on [JustRunMy.App](https://justrunmy.app/telegram-bots) — always-on container, free tier.
Deploy from Git, set `BOT_TOKEN` and `FACEIT_API_KEY` (and `FACEIT_COOKIE` for full scoreboards), and mount a persistent volume at `/app/data`.
Deploying from CI needs one repo secret, `JUSTRUNMY_DEPLOY_URL` =
`https://<user>:<token>@justrunmy.app/git/<repo-id>`.

**Any push to `main` deploys**, via the [Deploy workflow](.github/workflows/deploy.yml), which
typechecks first. Merging a PR is the release, and `main` is always what's live. There are no tags
and no changelog — `package.json` plus the merge commit is the record. To roll back, run Deploy
manually from the Actions tab against the commit SHA you want.

## Contributing

Branch, open a PR against `main`, let [CI](.github/workflows/ci.yml) typecheck and test it and smoke-test
the Docker image. A source change updates its docs in the same PR (the `release` skill checks it). Merging
deploys to production, so keep `main` green — run `npm run typecheck` and `npm test` before you push.

Since the merge is the release, fold the version bump into the change's own commit rather than a
separate `chore: release`:

```bash
npm version <patch|minor|major> --no-git-tag-version   # bumps package.json + lock, no commit, no tag
git commit -am "feat: ..."                             # change and bump together
```

Keep this README, [AGENTS.md](AGENTS.md) and [docs/](docs/) current in the same change as the code.
AGENTS.md holds the rules every change needs and points to one file per feature under `docs/`; Codex
reads it directly, and `CLAUDE.md` only imports it for Claude Code. Together they document the
decisions behind the non-obvious parts, and the traps worth knowing before you change them: there
are no schema migrations (which is why birthdays live in a table of their own), the birthday prompt
and its output checks are deliberately split across three modules, and several behaviours that read
as bugs are intentional.

## License

[MIT](LICENSE)
