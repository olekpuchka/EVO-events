# EVO Events Bot

**Keep this file, `docs/` and `README.md` up to date.** A change to behaviour, layout, config or a
decision recorded here updates them in the same change — README for what the bot does and how to run
it, this file and `docs/` for the why. Delivery is always by agent, so the `release` skill checks it
rather than CI: each changed source file's doc is updated, or the PR says why not.

## Before you change a feature

This file is the source of truth for any coding agent. Codex reads it directly; `CLAUDE.md` only
imports it for Claude Code, so put every rule here, never there. Each feature's decisions live in
its own file under `docs/`, which no tool loads on its own. **Read the matching
file before changing the code it covers — not optional.** Many of those decisions look like bugs or
easy cleanups, and record what was tried and dropped so it isn't tried again. A source file's first
line names its doc (`// Decisions: docs/card.md`); when a task spans features, read every doc it
touches. Each doc opens with its **Rules**: read those, then only the section for what you change —
find it with `grep -n "^## " docs/<feature>.md` and read that range, not the whole file. A change
that alters a section updates its Rules line in the same edit — the Rules are what agents act on. A
new file in a feature gets that same first line; a file shared across features points to
`AGENTS.md (cross-feature)`. `.github/ci/agent-docs.cjs` fails on a missing pointer, and when a Rules
line names a function, constant or path the code no longer has. A new feature gets its own doc and a
row here.

| Touching | Read first |
|---|---|
| `@all`, events, RSVPs, pins, reminders, the welcome, `/help`'s rich message | `docs/events.md` |
| `/birthday`, the birthday sweep, `ai.ts`, `prompt.ts`, `phrase.ts` | `docs/birthdays.md` |
| the FACEIT poll, `faceit.ts`, `match-result.ts`, `results.ts`, `/faceit` | `docs/faceit.md` |
| the result card: `view/card.ts`, `adapters/card*.ts`, `assets/`, card preview | `docs/card.md` |
| `/shitters`, `match_ratings`, the season backfill | `docs/shitters.md` |

## Working here

Fix real bugs only, with the smallest change that does it: no speculative hardening and no extras
alongside a fix. A review finding that breaks nothing gets a line in the reply, not a change.

Before reporting a change done, run `npm run typecheck` and `npm test`. `test/` covers the pure
modules in `view/` and the post builder in `handlers/match-result.ts` (FACEIT faked through its last
parameter) with `node:test` — no dependency. A fix to logic there comes with a test that fails without
it. Never import `adapters/db.ts` in a test, even indirectly: importing it creates a database.

Repeated workflows are skills in `.agents/skills/` (Codex reads them there; `.claude/skills` links to
the same folder for Claude Code): `release` to ship, `diagnose` when the group reports something wrong,
`card-check` before and after any card or board change, `faceit-cookie` every 21 days or on
`FACEIT_COOKIE rejected`, `tls-bump` when Cloudflare keeps challenging, and `new-season` when FACEIT
starts a season. Follow the skill rather than improvising the steps.
On Windows, clone with `git config core.symlinks true` (it needs Developer Mode): otherwise the link
checks out as a plain file and Claude Code sees no skills. Codex is unaffected.

## Layout

```
bot.ts              composition root — config checks, handler registration, scheduler, shutdown
src/config.ts       every process.env read in the project
src/log.ts          timestamps on console
src/types.ts        shared row + API shapes
src/adapters/       one module per external system: db (SQLite), faceit (HTTP, open API + faceit.com), ai (DeepSeek),
                    card (the result card's and the /shitters board's renderer, in a child process)
src/view/           data → strings: html, i18n, commands, render, card, eventtime, alltag, birthday, prompt, phrase
scripts/            dev-only, not in the image: card-preview
assets/             the fonts and map banners the result card is drawn with
docs/               each feature's decisions and history, one file per feature
test/               node:test suites: the pure view/ modules and the post builder
.agents/skills/     agent workflows (skills), shared by Codex and Claude (.claude/skills links here)
src/handlers/       Telegram entry points: events, results, birthdays, shitters, guards; match-result builds a post's figures
```

**Exactly one module talks to each external system**: nothing outside `adapters/faceit.ts` calls
`fetch`, nothing outside `adapters/db.ts` imports `node:sqlite`, nothing outside `adapters/ai.ts`
constructs an LLM client, nothing outside `adapters/card-worker.ts` imports satori or resvg.
Nothing points back up either — `view/` imports no adapter and no handler. The sideways edges all run
`adapters/*` → `view/`: `ai.ts` reaches `i18n.ts` for the fallback phrases, `prompt.ts` for what to
ask and `phrase.ts` for judging the reply; `adapters/card.ts` reaches `view/card.ts` for the markup and
its image placeholders, `card-worker.ts` for the card's size, its `ZOOM`, the avatar's and the map's `src`.

A phrase therefore crosses three modules, split by what makes each one change: `view/prompt.ts` is
jokes and tone, `view/phrase.ts` is what may not ship, and `adapters/ai.ts` is only the call, the
retry and the fallback — no wording in it at all. Adding an angle touches `prompt.ts` alone.

That keeps `view/` importable on its own, which matters because `adapters/db.ts` opens the file and
creates tables **at import time** — importing it, directly or not, creates a database as a side
effect. Keep pure logic in `view/`.

## Comments

Code comments are tidy, clean and to the point: one line, two at most, stating the fact and at
most one trap. The *why*, the history and the failure modes belong in the matching section of the
feature's doc under `docs/` (or this file, for a shared rule), not inline — a comment running past
two lines is the signal it has moved there.

## Config defaults

Every `process.env` read lives in `src/config.ts` — nothing else reaches for the environment.
Optional vars are defaulted there and **only** there. The Dockerfile once repeated each default as
an `ENV`, which won at runtime, so changing a code default alone never reached the container; the
copies were dropped rather than guarded by a check. Don't add an `ENV` for a default.

Two stay in the Dockerfile because the image needs its own value: `DATA_DIR` (`/app/data`, the volume
mount, against `app/data` locally) and `UV_THREADPOOL_SIZE` (libuv reads it before any code runs;
`config.ts` reads the same variable, so it follows). Host settings override either.

## Command menu

Telegram's command registry is published from `bot.ts` on every boot. BotFather is **not** the
source of truth — anything set there is overwritten on the next deploy.

A command lives in **two** places: its `bot.command(...)` handler and the `COMMANDS` list in
`src/view/commands.ts`. Adding or renaming one means changing both, plus a `cmd*` key in
`src/view/i18n.ts`. `LABELS` is declared with `satisfies`, not an annotation, so `t()` takes
`keyof typeof LABELS` — a missing or misspelled key fails typecheck instead of reaching the group,
and `COMMANDS` is checked against that same `LabelKey`.

`COMMANDS` feeds **both** the published menu and the command table in `/help` (`helpBlocks` in
`src/view/i18n.ts`). A hand-written list would be a fourth place to update, and prose is where
typecheck can't reach — a renamed command would leave a stale line in `/help` with CI green.
`helpBlocks` sits outside `LABELS`, so it needs no annotation to break the `LABELS` → `t` cycle;
`commands.ts` still imports `LabelKey` as a **type only**, since i18n.ts imports the list at runtime.

Commands in that table are `bot_command` rich text, so they stay tappable; a command that takes an
argument is `code` with a placeholder, so it copies instead.

That cost is why a secondary action is an **argument**, not a command: `/faceit off` unlinks, and
`/faceit` with no argument reports the current link. Both live inside the one handler, so neither
spends a menu row or a second pair of descriptions. Reach for an argument first. `/birthday` is
built to the same three-way shape — no argument reports, `off` removes, anything else is a date —
and deliberately so: two commands with the same grammar are one thing to learn.

Only `all_group_chats` is published; the `default` scope is cleared alongside it. That is what
leaves DMs with no menu, and it's deliberate — every command returns early in a private chat.
Don't restore it.

`groupOnly()` in `src/handlers/guards.ts` is what guarantees that early return: it answers a DM,
drops an update carrying no `from`, and hands the handler a narrowed sender. Every command and
`@all` goes through it. `handleRsvp` is the exception — a callback query has no guaranteed `chat`,
so it checks inline.

The private reply itself is `ephemeral_message_parameters: { receiver_user_id }` on the send, built
in one place — `ephemeral()` in `src/handlers/guards.ts`, behind `sendEphemeral` and
`sendEphemeralRich`. It was a flat `receiver_user_id` before @grammyjs/types v5; if a send starts
silently falling back to send-then-delete, that rename is the first thing to check, because the failure logs as `[ephemeral] send failed` and otherwise
looks like nothing at all.

Every command is published `is_ephemeral`, so Telegram hides the invoking `/command` from everyone
but its sender. Such a message arrives with **`message_id: 0`**, which `ctx.deleteMessage()`
rejects — a handler must never delete its own trigger directly. Use `deleteTrigger()` from the
same file: it skips an ephemeral trigger and still removes a plainly-sent one (`@all`, which can
never be ephemeral, or a client ignoring the flag).

## Schema

`src/adapters/db.ts` creates tables with `CREATE TABLE IF NOT EXISTS` and nothing else — there is
no migration step. Adding a column to an existing table therefore does **not** reach the
`members.db` on the mounted volume, and every `db.prepare` naming it throws at boot. A new column
needs a migration guard written first. This is why the FACEIT nickname is fetched live rather than
stored.

Removing a column is the safe direction: once no statement names it, an older `members.db` still
carrying it works unchanged, so it comes out of the `CREATE` with no guard. Drop it from the volume by
hand (`ALTER TABLE … DROP COLUMN`) if at all — `faceit_elo` and a hand-added `faceit_nickname` went
that way.

The database is deliberately never closed. SQLite auto-checkpoints the WAL every 1000 pages, so it
self-caps near 4MB unaided; closing on shutdown would race the FACEIT poll and the scheduler tick,
which both outlive `bot.stop()` and would then throw on a finalized statement mid-write. An
unclosed WAL is replayed on the next open — a half-written one is not.

## Dependencies

`@types/node` is pinned to the **24.x** line on purpose — its major tracks the Node runtime major,
and Node 24 is pinned in three places (`.nvmrc`, `engines` in `package.json`, `node:24-slim` in
the Dockerfile). `npm outdated` will keep offering 26.x; taking it would typecheck against APIs the
runtime doesn't have, and `node:sqlite` is exactly the kind of still-moving API where that bites.
Bump it only when all three Node pins move, and move them together.

**A satori update is a layout change until proven otherwise**: it draws the card, and its 0.x minors
change how CSS resolves. Render the samples before and after and compare them pixel for pixel; a
typecheck and the CI smoke both pass on a card that has moved. 0.64 computed the default line height
differently and shrank every row by 2 px with nothing else to show for it, which is why the card pins
`line-height: 1.3` — Geist's own, from its metrics — rather than leaving "normal" to the version. The
same update dropped the `fflate` override: satori pinned 0.7.3, which carried a ZIP64 advisory, until
0.64.1 required 0.7.5 itself.

## CI

`.github/workflows/ci.yml` runs two jobs on every PR into `main`. `typecheck` is the code gate: it
typechecks, runs `npm test`, and runs `.github/ci/agent-docs.cjs` (see **Before you change a
feature**).
Deploy typechecks again before shipping, so a red one means the merge would fail to deploy too.

`image` builds the real Docker image, because typecheck can't see inside it: 1.15.0 passed CI with
a native library that couldn't load in production. It checks that `botuser` still has the uid/gid
the Alpine image gave it, then runs `.github/ci/image-smoke.cjs` inside the container, which fails
if the TLS library won't complete a request, or if it downloaded a library of its own rather than
using the one the Dockerfile baked, or if that one lacks the Chrome profile `faceit.ts` asks for (see **Rating and swing** in `docs/faceit.md`). A 403 or 429 from
faceit.com still passes: the runner's IP may be challenged, but a status code means the library
worked. It sets a fake `FACEIT_COOKIE`, so the signed-in session — the main path — runs first, is
refused, and the anonymous one follows. A signed-in status 0 throws rather than falling back,
so a broken signed-in session fails it. `.github/ci/card-smoke.cjs` then renders a card offline inside the container — resvg is
native as well, and its glibc build and the fonts in `assets/` are only proven there. One row carries a
raster avatar (a bundled map stands in) and the other the letter disc, so both cell shapes are drawn,
one with the MVP star and the other with the poop pinned to it, under a bundled map and the team Elo
pair, then again with neither, so both banner shapes are drawn. Before rendering it checks every bundled
map is exactly `MAP_PX`, since a map off the banner's pixels draws soft and nothing else would say so.
It then renders the `/shitters` board, the other picture drawn there. Any `[card]` error log fails it: `renderCard`'s retry would otherwise hand back an avatar-less card and
pass CI while every card in the group lost its avatars.

## Releasing

**Any push to `main` deploys** (`.github/workflows/deploy.yml`) — the only automatic trigger, so
`main` is always exactly what's live. Merging a PR is a release.

Tags do **not** trigger anything. JustRunMy.App rebuilds and restarts on every push to its remote
and never fast-forwards, so a `v*` trigger meant `git push --follow-tags` deployed the same commit
twice and restarted the bot twice. Don't add one back.

To release — never as a separate `chore: release` commit:

1. `npm version <patch|minor|major> --no-git-tag-version` — bumps `package.json` +
   `package-lock.json` without committing or tagging.
2. Commit the change and the bump together, on a branch.
3. Open a PR, let CI pass, merge — the merge deploys.

We don't tag releases: `package.json` plus the merge commit on `main` is the whole record.

**To roll back or re-deploy an old version:** run the Deploy workflow manually from the Actions tab
(`workflow_dispatch`) against the commit SHA you want.
