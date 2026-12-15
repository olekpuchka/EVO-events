# EVO Events Bot

**Keep this file and `README.md` up to date.** A change to behaviour, layout, config or a decision
recorded here updates both in the same change — README for what the bot does and how to run it,
this file for the why.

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
most one trap. The *why*, the history and the failure modes belong in the matching section of this
file, not inline — a comment running past two lines is the signal it has moved here.

## Config defaults

Every `process.env` read lives in `src/config.ts` — nothing else reaches for the environment.
Optional vars are defaulted in **two** places: that file and an `ENV` line in the Dockerfile. An
`ENV` wins at runtime, so changing a code default alone never reaches the container — **change
both**. Nothing enforces this; it was judged not worth a CI check at this size.

`DATA_DIR` is the deliberate exception: `/app/data` in the image (the volume mount), `app/data`
inside the project locally.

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

## @all

`@all` triggers **anywhere in a message**, not only at the start: `CS 22:00 @all` and
`хто на CS @all о 22:00?` work like `@all CS 22:00`. It must stand as its own word, so `@allin` and
`a@all.com` don't match. Matching ignores case. Punctuation straight after the tag (`@all,`) is removed
with it, and the rest of the message becomes the event text.

Allowing the tag anywhere has a known cost, and it was **accepted on purpose**. A passing mention such
as «чому @all не працює?» pings everyone and deletes the message. If the message has a time in it, a
pinned event is created as well. Matching only at the start avoided this. The group is about 15 people
who know the command, so the friendlier syntax was judged worth it. Don't narrow it again without
asking.

The tag lives in `view/alltag.ts` as pure logic, like the time parsing it feeds. `ALL_TAG` carries
the `g` flag and serves both `hears` and the strip. That is safe only because grammY matches with
`String.prototype.match`, and both `match` and `replace` reset `lastIndex`. A `RegExp.test` or `exec`
on it would keep `lastIndex` and skip every other message.

## Welcome message

`welcomeJoiners` hooks `message:new_chat_members`, a **service message**, so it rides the `message`
update `allowed_updates` already admits — `chat_member` is the other way in, and Telegram withholds
it unless it's named there. No `groupOnly()`: the update's `from` is whoever did the adding, not
the joiner.

It deliberately does **not** `trackMember` the joiner. `notifications_enabled` defaults to 1, so
tracking someone *is* opting them into `@all` — joining the group stays separate from consenting
to be mentioned. Don't add the call as a convenience.

It sends with a bare `ctx.reply` like `mentionAll` and `sendReminder` do: an introduction is for
the group, and `sendEphemeral` would show it to the joiner alone. Telegram's own "X joined" notice
is left in place — judged not worth the surprise of deleting it.

The greeting names the group from `ctx.chat.title`, which rides the same update — no `getChat`
call. It's asserted non-null because grammY's filter narrows the *message*, not the chat, so TS
still admits a private chat a join can't arrive in. Escaped like any user-set text: whoever renames
the group isn't necessarily the person being welcomed.

## Birthdays

`/birthday 25-08-1990` stores a date, `/birthday` reports it, `/birthday off` removes it. Members
type and read **dd-mm-yyyy**; the database stores ISO `YYYY-MM-DD`, because ISO sorts and its last
five characters are the `MM-DD` the daily sweep matches on — `substr(birth_date, 6)` in `db.ts` is
that slice. `view/birthday.ts` owns both directions and every other date question; it is pure, and
the clock is the only thing it reads. Day and month may be typed unpadded (`5-3-1990`) — the stored
form is always padded. A date is rejected unless it is a real calendar day, in the past, and after
1900.

There is deliberately **no minimum age**. One briefly existed, because "not in the future" alone
accepts *today* — a year typed as 2026 instead of 1996 stores fine and reads as turning 0. But this
is one private group of adults: a floor refused nothing real, and only caught a slipped year landing
inside the last few. The absurd-but-harmless output was judged cheaper than the validation.

**`ageToday` is the only age function anything outside this module calls.** `ageOn` and `ageTurning`
are internal halves of it. Three call sites answering "how old are they" separately is how
`/birthday` came to confirm one age, report a second and greet with a third — all on the same day,
for a 29 February member greeted on the 28th.

`/birthday` reports the age as a **check, not decoration**: with no minimum age left to validate
against, «зараз тобі 21» is the only thing that catches a year typed as 2004 instead of 1994. That
is also what keeps `ageOn`'s branch live — a member checking in June for a December birthday is not
due today.

The dates live in a **table of their own**, and that is the whole point. There is no migration step
here (see **Schema**), so two new columns on `members` would never reach the `members.db` already on
the volume and every statement naming them would throw at boot. `CREATE TABLE IF NOT EXISTS` adds a
*new* table to an old database perfectly well — it is the one shape of schema change this setup can
take.

`/birthday <date>` calls `trackMember`, exactly as `/faceit` does: the greeting reads the name from
the `members` row, and the sweep's `JOIN` drops anyone without one. Unlike `welcomeJoiners`, this is
an explicit setup command, and `trackMember` leaves an existing `notifications_enabled` alone — so
it creates a row for a newcomer without un-muting anyone who chose to be muted.

**The sweep runs on every scheduler tick and gates on `hour >= GREET_FROM_HOUR`, not equality.** A tick
can be missed and the container restarts on every deploy; a greeting that silently skips a *year* is
the one failure worth engineering out. What stops it repeating is `greeted_on` on the row, written
only after the send lands — so a failed send retries for the rest of the day rather than waiting
twelve months.

That retry is bounded by kind of failure, and has to be: the AI call runs *before* the send, so a
chat the bot can no longer post to would regenerate a whole toast every 60s until midnight. A
permanent Telegram 4xx (kicked, chat gone, migrated) is marked greeted anyway and given up on; 429
and everything else stays on the retry side.
`markBirthdayGreeted` therefore means two things — "greeted" and "gave up on this chat" — so the
log line says which; it used to print `greeted (36)` directly under `giving up`.

A **transient** failure retries forever by design, so the cost is bounded instead of the retry:
`phraseCache` holds the generated toast for the day, and a retry pays for the send alone. An hour
of Telegram trouble was ~60 DeepSeek completions for one member before that. The fallback is
deliberately *not* cached — pinning it would keep shipping the canned toast after the API recovered.

The AI call sits between the roster snapshot and the send, so three things are re-checked after it.

**Membership**, first, because it is the cheapest and the AI call is the expensive one. Nothing
removes a member's rows when they leave — no `left_chat_member` handler, no `DELETE` anywhere — so
a departed member would be toasted publicly every year and could never clear it themselves
(`/birthday off` is `groupOnly` and keyed on the sender). Gone means `left`, `kicked`, **or
`restricted` with `is_member: false`** — that last reads as present if you only compare the status
string. An errored check counts as still here. It **skips the tick, it does not settle the day**: one
reading is a fact about this minute, and someone removed and back within the hour would otherwise
lose their year silently.

**The row, and that it is still due *today*** — not merely still switched on. A date moved mid-write
would otherwise be greeted on the wrong day *and* mark the day spent, swallowing the real birthday.

**The age**, re-derived from that row. A corrected year keeps the day but changes the age, which is
inside the toast as well as the header; the phrase is dropped and rewritten next tick rather than
shipping the two disagreeing.

`phraseCache` is pruned against the live due list at the top of each sweep: an entry whose member is
still failing at Kyiv midnight drops out of the due list and would otherwise sit there until the
next redeploy.

**`greeted_on` records the day the last greeting went out, not the year, and an edit never touches
it.** That is the whole guard: the sweep knows what today is, so "have we greeted them for today?"
is a direct comparison no edit can confuse, and `setBirthday` is a plain upsert.

Storing a *year* and deciding at write time whether an edit invalidated it produced four separate
duplicate-toast bugs — re-saving the same date, a corrected year, the 29 February stand-in
(`02-28` and `02-29` are one day in a non-leap year), and finally editing away from today and back,
which cleared the year with nothing left to restore. **A write-time decision could not see enough.**
Recording the day removes the decision, and a genuine date move now correctly greets on the new
day, which the year-based rule refused.

`/birthday off` clears the **`active` flag rather than the row** — the only reason the column
exists. A `DELETE` takes `greeted_on` with it, so off-then-same-date-again came back with no memory
of the greeting.

Both columns took their final shape **before this table ever shipped**, which is the only reason
renaming one mid-work was free. Once this merges the no-migrations rule in **Schema** applies here
like everywhere else: `CREATE TABLE IF NOT EXISTS` does nothing for a table that exists in the
wrong shape, and every `db.prepare` naming the new column throws at boot before a handler
registers.

The sweep uses `ageToday` like everything else; everything it sees is due by construction, so the
branch inside resolves to the age being turned.

**29 February is greeted on the 28th** in a non-leap year. Without `dueMonthDays` those members are
skipped silently, three years in four. It returns two values always, so `db.ts` prepares one
statement with two placeholders and a day with no stand-in passes its own value twice.

The greeting is a bare `api.sendMessage` — the header line carries the `<a>` mention and the AI toast
sits under it. Not `sendRichMessage`: that would render the mention as literal text (see **Rich
messages**), and the mention is the point.

## Birthday phrases

The **only AI message** the bot sends. Hype, win and loss phrases were removed: the match post is a
scoreboard, and the event reminder and the 5/5 lock carry no quote. With one kind left there is no
`Kind` to key anything on — `adapters/ai.ts` has one system prompt, one budget and one fallback —
and `sanitize` always keeps paragraph breaks, which the one-liner kinds used to collapse.

The budget is 512 tokens and a 30s timeout. The two move together: a completion cut off at
`max_tokens` comes back truncated, one past the timeout not at all. The clock is roomy because
nobody waits on this call, and the timeout is per attempt, so `maxRetries: 0` still stands.

The budget is sized off the **ask**, not the average: 70 words is ~260 tokens at this project's
measured 2.5–3.7 per Ukrainian word, so it sits near double. Nothing inspects `finish_reason`, so an
overshoot ships truncated with no check able to catch it — headroom is the only defence. `MAX_WORDS`
is a number actually sent to the model; it once held one the ask never used. **Both were far larger
when the ask was 400–500 words** — they follow it down as well as up.

The standing danger here is **not a wrong number but a wrong memory**. The squad stores nothing about
a person but a date, so asked to be warm and specific the model will happily recall a clutch that
never happened — and no check can catch that, since a fabricated round carries no digits. Hence the
rule stated three ways in the system prompt, and hence **no angle in `BIRTHDAY_ANGLES` asks for a
memory**: every one is a format to fill in or a running squad joke, never a story to recall. The age
is the only number on the safe list, so any other figure is an `unsourced-stat` rejection.

`unsourcedStat` compares those figures **as numbers, not strings**: «36.0» and «36» are one figure
spelled two ways, and a string match rejected the second spelling of a number the prompt had itself
supplied. It was briefly patched by putting `${age}.0` on the safe list *and* naming the allowed
spellings in the prompt — a sentence written to appease a regex is a sign the regex needs fixing.

Note what the checks **cannot** do: `attributable` ignores 1–2 digit integers, so an invented
«17 років у грі» ships where an invented figure of 847 is rejected. Here the small numbers are the
dangerous ones, and only the prompt stands behind them.

The member reaches the model only as `P1`, which keeps a Latin username away from its
transliteration reflex, and any other code is rejected as invented. The swap in `phrase.ts`
**strips `<` and `>` from the name it substitutes**, because it runs *after* `sanitize` and
`balanceTags` — nothing checks it again, and `escapeAiHtml` turns `&lt;/i&gt;` back into a real tag.
A Telegram first name is arbitrary user text: a member named `</i>` shipped an unmatched tag, and
the sweep read the resulting 400 as a dead chat.

`P1` **takes no Ukrainian case ending** and the swap puts a bare nominative in its place —
«в P1 день народження» shipped as «в Олег день народження». The prompt therefore says to build every
sentence around P1 in the nominative and rephrase rather than decline it. Nothing can fix it
afterwards: the code carries no case to restore.

**Words are not a unit the model can count. Sentences are.** It overshot every word figure it was
given — 78 median against a 70 ask, and 77 against a *lower* 55 ask, which moved nothing. Every real
gain came from the sentence dial: "two or three sentences" brought the median to 60, and *one
sentence per paragraph, two in the message* brought it to 58 with the spread closed to 50–70. That
last step also took the fallback rate from 8% to zero — asked for three, it wrote three long ones
and blew the budget twice in a row. Reach for the sentence count first, and keep the two consistent:
a word ceiling the sentence count cannot fit is what produces retries. Twelve runs at the current
ask: 50–70 words, median 58, two retries, **no fallbacks**.

At a 400–500 ask it behaved the opposite way, landing *under* whatever ceiling it was given. Don't
carry a calibration across a change — re-measure, and expect the direction of the error to flip.

The word ceiling is **enforced** (`maxWords`), not just asked for: nobody waits on this call, so a
rejection costs only a second request.

`balanceTags` in `view/phrase.ts` is what keeps several bold fragments sendable. It replaced a pair
of per-tag regexes that could only see one tag at a time and read «`<b>a <i>b</i> c</b>`» as an
unclosed `<b>` — dropping the bold outright, or worse, dropping the open tag while an earlier `<b>`
in the message kept its `</b>` alive. Telegram rejects an unmatched close tag with a 400, and a
birthday message is invited to use several fragments.

There is **no recent-phrase memory**: a toast fires once per member per year, so there is nothing to
repeat within, and stored toasts would only be prepended to every later prompt. The angle and the
register are still rolled in code, through `rollFresh`, with a short freshness memory each.

There is **no callout or scoreline check** either: nothing has been played, so «точку B» is a
running joke about our plans, not a claim about a round, and no score is ever in play.

## Rich messages

`sendRichMessage` takes real headings, lists and tables, and since @grammyjs/types v5 it can send
privately through the nested `ephemeral_message_parameters`. Before that it had no private send,
which is why `/help` was once tried as a rich table and reverted.

`/help` is now a **private rich message**: headings, the command table and a "Вперше тут?" list.
It is the same for everyone — a per-member checklist was tried and dropped, since people read it
once. A failed private send falls back to the same blocks sent publicly and deleted after 10s.

The payload nests: `rich_message: { blocks: [...] }`. grammY's `sendRichMessage(chatId, { blocks })`
passes that object as the second positional argument, so the `{ blocks }` shape at the call site is
already correct — a raw HTTP call putting `blocks` at the top level gets "rich message must be
non-empty".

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

## The AI call

Only the birthday toast calls the model — see **Birthday phrases**.

A DeepSeek call takes **2–3 seconds** on `deepseek-v4-pro` with `thinking` **disabled** — measured,
not guessed. Thinking is off deliberately: it cost 10x the latency (26s median, 40s max) for no
accuracy gain, over-applied `<b>`, and could outgrow `max_tokens` with its chain and return an empty
`content` — a silent fallback. It had been switched back on once already before anyone noticed,
precisely because an empty response just looks like a fallback. Re-enabling it means paying all of
that again.

`maxRetries: 0` is about **transport**: a failed call isn't worth repeating, and since `timeout` is
per attempt, retrying would double the ceiling rather than improve the odds. The timeout is not a
hard guarantee either — back when thinking was on, calls of 20–40s completed instead of aborting, so
the SDK's `timeout` evidently doesn't cover the response body.

A **check rejection is retried once** — a different case from a failed call, since the API worked and
the model merely broke a rule. `generateBirthdayPhrase` calls `generateOnce` twice, spelled out
rather than looped because the two asks differ: the second is `retryAsk(prompt, reason)`, the same
ask plus one sentence naming the rule that was broken. It takes the prompt and returns the whole
second one, so `view/prompt.ts` stays the only module that composes what the model reads. A blind
re-roll at temperature 0.8 was enough only when the mistake was incidental; when the *angle itself*
invited it, the model made the same mistake twice and fell back. The reason is free: the retry was
already happening, and `finalizePhrase` already returns why.

`RejectReason` and `PhraseVerdict` both live in `src/types.ts` for the same reason: phrase.ts
returns the verdict, ai.ts forwards it untouched, and the `"phrase" in result` narrowing on both
sides has to agree.

The correction wording lives in `view/prompt.ts`, like every other word sent to the model, and is
phrased as a correction rather than a restatement of the rule — repeating a rule the model has just
demonstrated it will skim past changes nothing.

Which is why **every rejection is logged** with its reason (`[ai] birthday rejected (elo): …`) and
an empty reply logged separately. Without that, a check misfiring and the API being down look
identical from the outside — the exact trap that let `thinking` sit switched on unnoticed.

**Fallbacks are for having no AI result, not for policing output.** `MAX_CHARS` in `view/phrase.ts`
is a transport bound rather than a style one — Telegram refuses a `sendMessage` over 4096 characters
outright, and `handlers/birthdays.ts` reads that 400 as a chat it can no longer post to, costing the
member their greeting for a year, silently. It sits well clear of any real toast: a backstop against
a runaway completion, so it does not move with the ask. The word ceiling shares its `too-long`
reason but is a separate check. The checks that do reject — a number we didn't supply, a `P`-code
we never issued, any Elo, English in a UA message — each catch something that would read as fact or
as broken text in the group, and each gets that second attempt first.

Terms that must come out in Latin with exact casing live in **one table**, `TERM_FIX` in
`view/phrase.ts`, alongside the Cyrillic spellings the model reaches for — map names included, since
de-transliterating «інферно» and re-casing `faceit` are the same operation. It replaced a
replace-per-term chain that had already drifted. Add new terms there, not as another `.replace`.
`Cache` is Latin-only on purpose — its transliteration «кеш» is also the Ukrainian for *cash*. Elo
has no entry: any spelling of it is rejected outright (`ELO_MENTION`), so there is nothing to
re-case.

One thing is **stripped rather than rejected**: a leading preamble. A reply opened «Звісно, ось
повідомлення в заданому стилі: …» and shipped it. The message after the colon was fine, and a
rejection would spend the one retry, so `PREAMBLE` cuts it.

That strip is **silent** — no rejection, no log, no retry — so a false positive deletes a joke's
opening clause and nothing says so. It therefore matches only a bare handover: nothing between the
deictic (ось / here's) and the noun (повідомлення / message), and after it only a style-or-request
marker. Every looser version bit — bare stems matched «запит» inside «запитання», then «текст» ate
«Ось текст нашого заповіту:», then free text before the noun ate «Ось офіційне повідомлення
прес-служби:». A stray preamble shipping is the cheaper failure.

## Posting a result

A match is posted only if **`MIN_PLAYERS` (2) or more** linked members were on our team. Solo queue is one
member's business, and the scoreboard renders as a one-row table.

Gated in **one** place: `registered` in `buildMatchResult`, our team alone, before the details and
scoreboard fetches. Two of us queued onto opposite sides counts as one. **Our team is the side with
the most of us**, and the roster that supplies avatars is the one holding those members: taking the
first side with any of us let a lone member on the other team take it, and two of us against one lost
the post as a solo game. A solo game is not posted, but
it still spends one scoreboard request, for `/shitters` (see **Shitters**).

The count comes from the **match stats**, never from `candidates` in the history sweep. That
tally is built from each member's own recent-match history, and a failed history call — already
counted in `historyFailed` — would read a real squad game as solo and bury it permanently.

**Elo comes from the scoreboard**, so a skipped solo game needs no Elo bookkeeping — only its
ratings saved for `/shitters`, then `markMatchPosted`. There used to be a stored baseline: live Elo from `getPlayerById`, diffed against the last
value saved per member. It was approximate — matches finished inside one poll shared one live value,
so the first posted carried the whole swing — and it needed a save rule for every path: posted,
skipped solo, held on a failed fetch, and pending behind another match. The scoreboard's exact
per-match change made all of it redundant, and it was removed rather than kept as a fallback, and
its `faceit_elo` column with it (see **Schema** for why a leftover column is harmless).

Matches post **oldest first**. They were sorted by member count first, but only so that the squad
match would own a swing it shared with a solo game — a question exact per-match Elo no longer asks.

The table is **three columns** — player with Elo, rating with swing, K/D/A with ADR — each cell
holding two lines under a header naming both. KAST joins ADR's line (`98.6 · 79%`) rather than
taking a fourth column. Four and five columns wrapped every cell on a phone,
headers included, and Telegram's rich table has no width control; `is_compact` (smaller padding) is
the only lever it offers, and is on. Rows sort by rating, ADR breaking ties.

That table is now the **fallback**: a match posts as the result card (see **Result card**), and
`buildResultBlocks` runs only when the card could not be drawn. So there are two renderers again —
knowingly. A plain-HTML fallback was removed once for costing two places to edit per change; this one
stays because the card depends on a native module and a child process, and a post must never be lost
to either. A change to what the post *says* therefore touches `buildResultBlocks` and `view/card.ts`.

The consequence to know is on the failure path. A rejected send is **not** `markMatchPosted`, so the
poll retries that match every `FACEIT_POLL_MINUTES` for 24 hours, re-fetching its stats, scoreboard
and avatars each time for a post nobody sees. If it ever starts biting, the fix is the
transient/permanent split `handlers/birthdays.ts` already makes — give up on a permanent 4xx, keep
retrying a 429 — not a third renderer. Neither renderer hands Telegram a URL to fetch any more — the
rich fallback's map photo, the likeliest rejection, went with FACEIT's image.

## Rating and swing

The open API has no FACEIT rating or swing; only faceit.com's own
`/api/statistics/v1/cs2/matches/{id}/match-rounds/1/scoreboard-summary` does, and it sits behind
Cloudflare. Plain `fetch` is challenged, so `adapters/faceit.ts` goes through `node-tls-client`
with the **chrome_154** profile and navigation headers (`sec-fetch-mode: navigate`) — 120/124 get
a challenge, `cors` gets a 403. No key; the one cookie is the spare account's — see **Signed in
first** below. The match-wide `/scoreboard-summary` 403s
anonymous callers with `err_f0`; the per-map one does not, and it is what the site itself calls.
Only map 1 is read, matching `rounds[0]` on the open API side.

The profile is picked from `node-tls-client`'s own enum by `CHROME`, so a version the wrapper
doesn't know fails typecheck. That is only half the check: the name is handed to the Go library,
whose pinned build (see below) is what actually draws the fingerprint, and the two drift — 154
needed Go 1.18.1, since 1.16.0 stopped at 152. An unknown name does not fail there — it silently
falls back to a default fingerprint — so CI's image smoke fails unless the baked library carries
the profile's name, which sits in the binary as a plain string. Check the pinned version's
`profiles/internal_browser_profiles.go` before bumping all the same. It was moved off 131 after a production Cloudflare
challenge ("Just a moment...") on a fingerprint two years stale.

`sec-ch-ua` is **computed from `CHROME`** (`secChUa`, a port of Chromium's
`GetGreasedUserAgentBrandVersion`): the GREASE brand, its version and the brands' order all follow
the major version, and a string from another version is itself a bot signal. It was hand-written
before, and the 152 one had the order wrong — `Google Chrome` first where 152 sends `Chromium` —
from the day it shipped. The port reproduces 120, 124, 131 and 138's real strings.

It is **best-effort by design**, but not on the first failure: any failed fetch is **held once**
(covered further down), and a failure with no hold left logs `[faceit] scoreboard fetch failed` and
ships the post without the Rating column and without Elo lines.

The exception is a **Cloudflare challenge** — the "Just a moment..." page, recognised by `cf-mitigated:
challenge` or its title and thrown as `ChallengeError`. A challenge is a verdict on the
server's IP at that moment, not on the match, so it is left to fail the whole post: nothing is
marked posted and the poll's ordinary retry tries again every `FACEIT_POLL_MINUTES`. There is no
separate deadline — a challenge lasting past the 24-hour candidate window loses the match
silently, which was judged better than shipping it without figures. Once an anonymous request is challenged,
**every board fails at once for the rest of that poll** without asking (`challenged` in
`adapters/faceit.ts`, cleared by `pollFaceit` as it starts): the verdict is on the IP, so later posts,
solo ratings and the backfill would only spend the limit on more refusals. That one rule replaced a
`challenged` flag threaded through the poll and a `break` in `bot.ts`'s backfill loop, each covering
one caller. A four-minute timer came first, and was dropped: a poll that runs on into the paced
backfill can outlast it, so the pause spilled into the next poll's start. A challenge on the signed-in request
alone doesn't start it, as it says nothing about the IP (below). The limit is **5 requests per
30s per IP**, and a catch-up poll of ten matches hit it on the sixth. A 429 therefore waits out the
`Ratelimit-Retry-After` it carries (plus a second, capped at 30s) and tries again, up to three
times — the poll runs in the background, and since the baseline was removed this is the only
source of per-player Elo.
For a post the fetch runs **after** the `MIN_PLAYERS` gate; a solo match then spends one request of
its own, for `/shitters`. Swing is shown in percentage points; both it and rating are rounded to two places.

Not every match is readable anonymously: one freshly finished match in thirteen sampled answered
`403 err_f0` and kept doing so, while matches Cloudflare had never cached (`MISS`) served fine.
**From 31 October 2026 it was nearly every match** — 8 of 8 recent ones, and a clean incognito
browser got the same refusal, so it is FACEIT closing the board to anonymous callers, not our
fingerprint. A board some signed-in visitor has opened turns readable anonymously afterwards; that
is the only reason any still are. No public FACEIT source mentions `err_f0`, and the open API still
carries no rating, swing, KAST or match-time Elo.

**Signed in first.** With `FACEIT_COOKIE` set, every board is asked for carrying it: the value of
a **spare** account's `__Host-FaceitGatewayAuthorization` cookie, which alone was enough —
`__Host-AuthSession` and `__Secure-FaceitBrowserId` each still got `err_f0`, tested one at a time on
boards no request had unlocked. Anonymous is the fallback: with the cookie unset or dead, or when
the signed-in request is refused (below).

It was anonymous first at the start, so a readable board would cost the account nothing. On
1 November every one of four boards was withheld anonymously, so that order exposed the cookie on
nearly every match anyway, while spending **two** requests per match against the 5-per-30s limit
and a wasted round trip on every post. Should FACEIT reopen the board to anonymous callers, switch
back.

The value is an opaque 36-character id, not a JWT — nothing in it says when it expires. The
browser keeps the cookie 90 days and `__Host-AuthSession` 30, but those are storage dates, not
FACEIT's verdict; **logging the account out kills it at once**, and two tokens died that way while
this was being built. Left alone it **lasts 21 days**: the token copied on 1 November died on
21 November with nobody logging out, so a fresh one is due every three weeks. Never copy it from
your main account: whatever is stored can act as that account, and it is that account that risks a
ban.

A dead token answers **`400 invalid_token`**, distinct from `err_f0`, so it is the one failure that
names the cookie in the log (`[faceit] FACEIT_COOKIE rejected … restart`). The env var is read once,
so a rejected token cannot recover in-process: it is logged once and never sent again until a
restart, rather than spending a request and a log line on every board of every poll. The board that
saw it dies is asked again anonymously in the same call. Any other refusal — `err_f0`, a restricted
account's 403, a 5xx, a challenge — is asked anonymously too: a spare
account restricted without its token dying would otherwise cost every board its figures until
someone noticed, including the ones a visitor had already unlocked. It costs a second request per
board while it lasts. `refused with FACEIT_COOKIE` is logged once per kind of refusal — a status,
`err_f0`, a challenge — so a lasting one is one line rather than one per board, and
a signed-in read clears it. A failed anonymous attempt then is an ordinary scoreboard failure, held
once, its message naming both answers. A challenge on the signed-in request alone is deliberately
*not* a `ChallengeError`: the anonymous request got past Cloudflare, so the IP isn't what's
challenged, and the uncapped challenge retry would only lose the match at 24 hours. A 429 or a status 0
(the library's transport error) gets no anonymous attempt: the anonymous request shares the IP's
limit and network, so it would wait out the same retries or the same timeout a second time. Only a challenge is caught as a refusal, so a library that won't load fails as itself.

Every signed-in request — a 429 re-try included — opens a **fresh session and closes it**
(`oneShotGet`). The native library keeps a cookie jar per session and replays any `Set-Cookie`:
shared with the anonymous session, a signed-in cookie would ride on every later "anonymous" request
and hide the token's death; reused, even for one 429 re-try, a rotated token would go out beside the
stale one. A token reused across many requests over hours stayed valid, so it does not rotate on
use. On 2.1, passing the cookie through the request's `cookies` option failed outright —
tough-cookie refused a `__Host-` cookie set without `Secure`; 2.2 no longer routes it through
tough-cookie, but the header stays, because only the header puts it where Chrome does — before
`priority`, not at the end: header
order is part of the fingerprint, and these are the requests carrying the account. `config.ts`
takes a bare value, a `name=value` pair or a whole pasted Cookie header, and strips quotes.

Only a 400 or 401 whose JSON `error` is `invalid_token` counts as a dead token — not any 401, nor
an error page that happens to mention it: either would switch the cookie off until a restart. With
the cookie unset or dead, a withheld board is still
**held once** like any failure — a signed-in visitor opening it in that poll is the one way the hold
pays off, and dropping the hold was left as a separate decision.

A fresh match can also answer **200 before faceit.com has computed its figures**: every player
present, none with a rating. That once parsed to an empty map and shipped a bare card with no log line
at all, while the same match read in full later. `buildMatchResult` therefore reports a scoreboard
missing a rating for **anyone on our team** as a failed fetch, so a half-computed board is caught too.
Our whole team rather than our members, because the MVP is judged across it (see **Result card**);
the opponents are left out, so a missing figure there costs only the Elo pair. A player FACEIT never
rates holds the match for a poll and then ships it with that row unrated and no MVP star, since the
top can't be known; the log names who is missing. A payload with no players at all, or with nobody
rated, throws `ScoreboardNotReadyError` from `getMatchScoreboard` — the one place "not ready" is
decided. The first was read
as a likely schema change once, but on 20 November 2026 a board answered that way for over 23 minutes
after the match and read in full later — it is FACEIT still computing the board.

Every non-challenge failure is therefore **held once**. `buildMatchResult` never decides that: it
builds best-effort and names what went wrong in `scoreboardProblem`, and `autoPostResult` holds — the
match goes into `heldOnce`, and the next poll fetches it again and posts whatever it gets — so the
scoreboard gets exactly one retry, then the post ships without figures. The builder once took a
`holdDenied` flag and threw `DeniedError` through it, which put the poll's policy inside a builder
the preview shares.
`err_f0`, a partly rated scoreboard, a timeout, a 5xx and a 429 past its three waits are all the same
case: a post with no figures is a real loss and nobody waits on it, so one poll's delay is cheap.
It was `err_f0` alone at first (`DeniedError`), which held the failure seen to persist and shipped
the transient ones bare on the first try — backwards. One retry, not more, because `err_f0` has been
seen to persist and more retries mostly bought delay. A count rather than a time window, because a
window depends on the poll interval and on when the match was first seen: three polls was a dozen
hours under a long `FACEIT_POLL_MINUTES`, and none at all for a match first seen after downtime. The
set is in memory, so a restart between the two attempts grants one more retry; harmless. A match
within two poll intervals of the 24-hour candidate window's end is not held: the next poll would no
longer see it, and the hold would lose the post outright.

The exception is a board **faceit.com hasn't filled in yet**: no players at all, or nobody on either
team rated (`scoreboardPending`) — the two shapes a still-computing board has actually been seen in.
That is held on **every** poll until `PENDING_SECONDS` — an hour — after the match finished, logged
each time (about three lines at the default interval). It never spends `heldOnce`: when it did, a 5xx
or a half-filled board on the next poll found the one hold already spent and shipped bare at once. A
separate `pendingHeld` set briefly deduplicated the log line, and was dropped as a second set every
exit path had to clear. Entering the pending state also clears a hold an earlier
failure spent, so past the hour a board still unready takes the ordinary hold and the last word is
one poll later than the hour. One retry lost the figures of a match whose board took
over 23 minutes, and unlike `err_f0` this failure is known to clear. A time window here, against the
count rule above, because it is the board's age that decides whether it is ready, not how many times
we asked; a match first seen after downtime older than an hour gets the ordinary one hold. Only *nobody*
rated counts — our team unrated with the opponents rated, or one or two unrated, may be players FACEIT
never rates, and those keep the one hold. A changed payload — `teams` gone, or the rating field
renamed — looks exactly like a slow board, and the 20 November log can't say which shape that board
had, so both are held as pending. What tells them apart is time: a board still unfilled once the hour
is up logs `still unfilled an hour after the match (payload changed?)`.

A pending hold **stops the poll** for that chat, unlike the ordinary hold: later matches are not built
until it clears. Built, each spent a scoreboard request against the 5-per-30s limit on every poll of
the hour, and a transient failure there spent its one hold while it couldn't post anyway — then
shipped bare the moment the pending match cleared. Stopping the poll is what the ordinary hold
rejected (below), but the hour bounds it here: a match more than an hour old is never pending, so a
lasting empty board can't walk a backlog through one match an hour. The cost: a pending match keeps
every later post back for up to that hour, and a board that never fills in costs that hour each
time; the ordinary hold's log line after the hour is what shows it.

A hold **keeps later matches back** rather than posting past it: posting them first put the held
one below them in the chat. They are still built, so each one's scoreboard is tried and a failure gets
its own hold — `heldOnce` only ever means "this match's scoreboard failed once". The cost is knowing:
one held match delays every later one in the chat, readable or not, by one poll, and spends a
scoreboard request on each that the next poll repeats. Two cheaper versions were tried. The first hold
**stopped the poll**, which let a lasting failure (the TLS library not loading, faceit.com down)
through a catch-up backlog one match per poll, each held for a retry that could never work. Marking
the matches behind a hold as already held, by age, then cost a match whose stats arrived late its
retry before its scoreboard was ever fetched. Switching holding off once a retry failed read one
match's persistent `err_f0` as the scoreboard being down. The order is not guaranteed past that: a
held match whose retry fails some other way (its stats fetch throwing, a failed send) lets the later
ones post above it. Holding them back then too was tried, and with no cap it let one match whose
fetch kept failing keep every later post back for up to 24 hours. A challenge does **not** keep later matches back: it has no retry cap, so one match could block the
chat for up to the 24-hour window, and it usually hits every match anyway.
The preview prints `scoreboardProblem` and renders what it has.

The same scoreboard carries **match-time Elo**, and is the only source of it: `elo` is Elo *going
into* the match — checked across three consecutive matches, where each `elo + elo_delta` was the
next one's `elo` — and `elo_delta` is that match's exact change. The post shows `elo + elo_delta`
with the change as the arrow; a player the scoreboard has no Elo for gets no Elo line.

**The team Elo is the same scoreboard's, computed as FACEIT's scoreboard page shows it**: each team's
average Elo **after** the match (`elo + elo_delta`), over the players that have both. Anyone without a
change — a player in placement, or one finishing it (`elo` with no `elo_delta`) — is simply left out;
the pair drops when a team has nobody left. A player **missing from the board** — not rated yet, so
`getMatchScoreboard` skipped their line — is not the same thing: their Elo is unknown, not absent, and
averaging the rest would ship a skewed figure that no later poll corrects, so it drops the pair.

The rule was reverse-engineered from one match (2050 vs 1829 on the page, reproduced exactly), so the
rounding — `Math.round` here — is unconfirmed for a `.5`. Two other rules came before it, and both
disagreed with the page. The average Elo *going in*, with a calibrating player's profile Elo standing
in, read 1877 vs 1762, and blanked the pair on a player with `elo` but no `elo_delta`. The open API
match details' `stats.rating` read 1992 vs 1888; it is not an average of anything — on another match
it read 1963 and 1977 with the teams' order flipped, and no mean fitted both — and it sits beside
`winProbability`, so it is most likely the matchmaking figure. Don't go back to either.

The library loads a Go shared object through koffi. Since 2.2 it looks for
`os.tmpdir()/tls-client-<package version>-linux-amd64.so` on Linux x64 and, if missing, downloads
bogdanfinn/tls-client's *latest* release — unpinned. The Dockerfile therefore bakes the
**ubuntu-amd64** build, pinned by version and sha256, at that path, reading the package version from
its installed `package.json` so an npm bump can't drift from it. That file is copied in on its own
before the rest of `node_modules`, so only a node-tls-client bump re-runs the GitHub download — any
other dependency change would otherwise fail to build whenever GitHub did. Bump the two args together. The name
changed once already: 2.1 looked for `tls-client-x64.so`, and 2.2 reads that only after a download
fails — a Dockerfile left on the old name would have shipped whatever upstream released last. CI's
image smoke fails unless the temp dir holds that one file, owned by root: a library the bot downloaded
itself would be `botuser`'s, even under the same name. On a dev machine the
download is left to happen once.

Each request on the upstream binary **holds a libuv threadpool thread** for its whole length, the same
pool that serves DNS for every `fetch` and file reads. 2.2 sizes it at twice `availableParallelism()`
when `UV_THREADPOOL_SIZE` is unset, and what a 0.25-CPU container reports there depends on the host —
affinity mask or cgroup quota — so the size would be unknown. The Dockerfile pins it at 8, and
`tlsReady` caps the library at half of it (`TLS_CONCURRENCY` in `config.ts`, passed as
`initTLS({ concurrency })`, which otherwise takes the whole pool), so half always stays free for DNS:
slow faceit.com requests can't stall Telegram. The cap is derived rather than a constant so a host
override of the variable moves both. Locally the variable is unset and the library sets it to
cores × 2 on import, so the cap reads 4 or the core count depending on which module loads first —
harmless on a dev machine, and the image pins it either way. `engines` asks for Node 24.3 or later:
before it, an ES-module entry like `bot.ts` started the pool at 4 before the library could size it.

**The image is Debian (`node:24-slim`), not Alpine, because of this library.** 1.15.0 shipped on
`node:24-alpine` with upstream's *alpine* build, and it would not load: `Error relocating …
tls-client-x64.so: free: initial-exec TLS resolves to dynamic definition`. A Go library built for
musl can't be `dlopen`ed into Node that way, whatever the file is called. The slim image has no
`wget`, `curl` or `pgrep`, so the Dockerfile fetches with Node and the healthcheck is `kill -0 1`.

`botuser` is created with **uid 100 / gid 101** explicitly — what `adduser -S` / `addgroup -S` gave
it on Alpine. The files already on the `/app/data` volume belong to those ids; a Debian-assigned
pair would boot unable to write `members.db`. CI builds both and fails if they differ.

That failed load also **crashed the process** on 2.1: its worker pool's idle workers had no request
to fail, so the pool emitted an unheard `'error'`; and a failed download called `process.exit(1)`
from inside `initTLS`. Both needed workarounds reaching three internals. **2.2 removed both causes** —
no worker pool, and `initTLS` throws a `TlsClientError` on a library that won't load or download,
having written it to a temp file first — so `tlsReady` is now just `initTLS()` with the failure
dropped for the next poll to retry, and the bot imports nothing from the package but its public API
and shipped typings. A library that won't load costs the scoreboard only, plus one poll's delay,
since the first failure is held (see **Rating and swing**).

## Result card

A posted match is a **PNG**, sent with `sendPhoto`, with the FACEIT link in the caption — a link
drawn inside an image cannot be tapped. The rich table fits three two-line columns into a phone; an
image is not bound by that, so the card spells out six: player, Rating, Swing, K/D/A, ADR, KAST.

The path is `buildMatchResult` → `renderCard` (`adapters/card.ts`), which draws the markup with
`cardMarkup` (`view/card.ts`, pure, reading the `MatchResult` directly) → a **child process** running
`card-worker.ts`: satori turns the markup into SVG, resvg turns that into PNG. No browser — headless Chromium alone would not
fit the container's **0.25 CPU / 250 MB**. The markup is the flexbox subset satori speaks, so every
element with children is `display:flex` — satori fails at render time otherwise, and nothing checks
it before then. `ResultRow` carries figures, not display text — `rating`, `swing`, `eloAfter`,
`eloChange` — and both renderers print them through the same formatters in `view/card.ts`
(`formatRating`, `formatSwing`, `eloArrow`), so the card and the fallback cannot disagree. They once
did: a zero Elo change read `±0` on the card and nothing at all in the rich table. Now neither
prints one — the Elo alone says nothing moved.

**One child per card, on purpose.** `@resvg/resvg-js` leaks native memory on every render that
contains a raster image — ~6 MB a card, 1.25 GB after 200, and neither `gc()` nor `MALLOC_ARENA_MAX`
touches it. The WASM build does not leak but plateaus near 140 MB and costs 3–4× the CPU. A child that
exits returns everything. Measured in this image at the real limits, with grammy, openai and the TLS
library loaded and one live scoreboard fetch done: 2.3–2.6 s a card, container peak 174 MB, no OOM
over ten cards. Nobody waits on that post, so the seconds are free. That budget is for **one** child,
and `pollFaceit` polls every chat in parallel — so renders queue: `renderCard` and `renderBoard` both
go through `enqueue` in `adapters/card.ts`, one child at a time, whichever asked first. A render whose
markup throws resolves null rather than rejecting, so it can't wedge the queue for every later card.

Two satori traps. **`satori-html` is quadratic on a long attribute**: the map's base64 inline in the
markup took 9 s to parse, so the markup carries `MAP_SRC` and `avatarSrc(i)` and the worker swaps the
bytes into the parsed tree. And satori **decodes PNG and JPEG only** — a WebP map served under a `.png`
name threw `RangeError: Offset is outside the bounds of the DataView` inside the worker and lost the
card. `renderCard` therefore checks every image's signature once, map and avatars alike, and drops
anything else with `[card] … dropped` — the band goes plain, the avatar becomes a letter. It then draws
the markup itself around what survived (`cardMarkup` takes a `has(src)`), so markup and images can't
disagree. The check reads only the signature, so a file that starts right but won't decode still fails
the render; a failed render with avatars is therefore **retried once without them**, map kept, before
the rich table. That retry covers an avatar-driven OOM as well, at the cost of a second child.

**The canvas is painted `COLOR.bg` before the card** (resvg's `background`). satori sizes the card to
its content, which lands on a fractional height — 717.40625 px is typical — so the PNG's last pixel
row came out partly transparent (alpha 64). Telegram flattens transparency onto white when it
re-encodes a photo, and every card posted with a thin white line along its bottom edge.

The worker reports its own crash as one `Name: message` line. Node's default report opens with the
throwing source line, and satori ships minified on a single 64 KB line — the parent logged that and
never saw the error.

**Each player cell opens with the FACEIT avatar**, a 56 px circle. The URL rides the match details'
roster, which the post already fetches, so it costs no API call; `getAvatar` downloads it from
FACEIT's CDN, keyless and outside the Cloudflare challenge. It is best-effort like everything else on
the card: a failed download or anything over 2 MB logs `[faceit] avatar fetch failed` and the row gets
a grey disc with the nickname's first letter — as does a player with no avatar (the roster's empty
string), silently. The signature check matters here too: the CDN runs Cloudflare Polish
(`cf-polished`), which can serve WebP under a `.jpg` name, and that is the map trap again.

**Each avatar is shrunk before satori sees it**, to exactly the pixels it is drawn at — `AVATAR` from
`view/card.ts` times `ZOOM`, which lives there too. resvg samples an image without averaging, so a 1254 px avatar drawn at
112 px came out grainy with jagged edges. The worker draws it once at 4× and averages each 4×4 block
of pixels itself, which matched a proper downscale. 1.22.1 took the same 16 samples as 16 `<use>`
draws at sub-pixel offsets instead: each draw decoded the full-size avatar again, and the render
child was OOM-killed (`[card] render failed (SIGKILL)`) on every card, so every card lost its avatars to the retry. Halving in steps looked the same at three times the cost. FACEIT's CDN resizes
too, but only to an allowlist of widths, and none of 8–640 is on it. resvg skips an image it cannot
decode rather than failing, so a shrink that comes back fully transparent throws — otherwise a corrupt
avatar would ship as an empty circle instead of reaching the retry without avatars. resvg reads no WebP
either, so the parent's signature check still stands in front of it.

Avatars come at up to 1254×1254 and resvg decodes each at full size, ~6 MB raw, so five add ~30 MB
to the render child. Every `Resvg` also takes `font: { loadSystemFonts: false }`: satori hands it
paths, never text, and the default scans the system's fonts on each construction — ~150 ms and over
100 MB a time on macOS. Measured on macOS with five 1254 px avatars: peak 199 MB and 0.5 s, against 373 MB
and 2.0 s on 1.22.1. That is **not** a measurement in the image at the real limits — if the card starts
falling back to the rich table, check the child for an OOM first. The avatar also
takes ~70 px from the nickname: an 11-character nickname drops from 25 px to ~17.

**The map banner is bundled, not FACEIT's.** FACEIT serves map images at 428×212 only — the open API's
`image_lg` and faceit.com alike — and the banner crops that to ~428×100 and draws it at 1532×376, so
it posted visibly soft. `assets/maps/<game_map_id>.jpg` holds each map pre-cut to exactly 1532×376 —
the banner inside its 1 px border, at `ZOOM` (2×) — so resvg draws it 1:1. **Resizing the banner
means re-cutting every file**: resvg samples without averaging, so a map even 4% off its box goes
soft, which is what the Season 10 inset did to the old 1600×380 cuts until they were re-cut. The
banner is `box-sizing:border-box`: satori sizes boxes as content-box, so its 1 px border once sat
outside the given width, which left a 2 px dark gap between the map and the border on the right and bottom, and made the banner 2 px wider than the table; `bundledMap` reads it by the stats' map id. The ten files cover every CS2
competitive map so far, current pool and rotated-out alike, so FACEIT's map image is not used at all: a
map we don't ship gets the plain band, and the rich fallback carries no map.

A new map means adding a file there (see `SOURCE`), cut the same way and saved as a real JPEG —
several of the upstream `.png` files are WebP inside. The CI card smoke checks every file is cut to
`MAP_PX` — the banner's inner box at `ZOOM`, both exported from `view/card.ts` — so resizing the banner
fails CI until the maps are re-cut. It draws only Mirage, though, so a *missing* file still shows
only as a plain band in the group.

Satori draws only the fonts it is handed, so they live in `assets/`, which the Dockerfile copies. The
card is set in **Geist**, FACEIT's typeface since Season 10 (December 2026); it covers every glyph the
card prints, Ukrainian and arrows included. DejaVu, the font before it, was dropped rather than kept
as a fallback: FACEIT nicknames are Latin letters, digits, `-` and `_`, so nothing could reach it.
The card draws no emoji — FACEIT nicknames can't carry one — so there are no emoji images to ship.

**The table is the point of the card.** Beside the avatar, the player cell is the nickname in bold, and under it the Elo
after the match (no "Elo" word, not bold) beside the match's change — `↑25` green / `↓23` red, at the
same size and weight as the Elo, so only the colour sets it apart. It was bold and 2 px smaller once:
the renderer cannot baseline-align mixed sizes, so it sat low, and bold pulled the eye off the
nickname. Bold is set on the elements meant to be bold, never on a whole cell and undone inside it.

A **Rating** is drawn as FACEIT draws it: the figure bold in its tier's colour on a chip tinted with
it, over a bar filled linearly from 0.6 to 1.6 — a range read off FACEIT's own chips, not published.
Gold from 1.80, green from 1.30, white from 0.90, red below. A chip's tint is blended **solid** onto
one base (`blend`), not left translucent: over the striped rows the card once had, a translucent chip
came out a different shade on every other row.

**The surfaces are FACEIT's too**: neutral near-black greys rather than the blue-grey the card first
had, the table one flat panel split by thin horizontal lines only — no stripes, no column dividers — and
edged by a faint 1 px border, as Season 10 edges its panels. The one vertical split is FACEIT's: the player column is a lighter block set off from
the figures by a 4 px gap of the card's background (`SPLIT`), which the row rules stop at. Since
Season 10 the figures sit on the card's own background, so the gap reads against the player block
alone. A gap, not a line, and only there — the rating chips already set their own column apart. The
column header is FACEIT's too: Title Case in bold mid grey (`#A7A7A7`, its own header grey) on a strip
of its own, with the same gap under it; spaced capitals in dim grey were tried first. FACEIT's orange `#FF5500` appears only on the banner — its
border, and a 10% glow rising from its foot, both Season 10's; it is an accent, never a value colour.
The glow is FACEIT's 16% turned down: at full strength it tinted every map orange. A negative swing is printed with a true minus `−`,
as wide as the `+`, so the column lines up.

Rating rows fade from 10% tint at the player edge to transparent at ADR, using gold from 1.80, green
from 1.30, grey from 0.90 and the existing red below. Missing ratings stay untinted. The fade
continues across the two panels with 6.6% opacity at their split; gold doubles both, 20% and 13.2%.
Every displayed rating at 0.70 or below gets a knocked-out poop SVG, not only the lowest — that left a second
0.5 on the same card unmarked. The cutoff is absolute, so a lone rated row at 0.65 gets it too. MVP
takes priority: a win topped by a 0.68 shows the star, not the poop. **Both
badges sit on the avatar's bottom-right corner**, so the nickname keeps its whole line: beside the
nickname, a badge took 40 px and `TheR0gue0ne` was clipped to «TheR0gu…»; the end of the Elo line
was tried next and overflowed with a four-digit Elo. Row fades reuse the
existing palette. Gold fades the rating's own orange-to-yellow across the player panel, then yellow
across the figures, at double strength — any yellow at 10% reads olive on near-black, and the star's
old `#F3B346` faded muddy. The star's stops and the poop's edge and highlights are derived with `blend()`. The poop
brown and its tongue's pink are the only new base colours.

The poop is drawn flat — one fill, a dark edge, a highlight on each tier — with ✖✖ eyes and
its tongue out, picked from eight faces drawn for it. Both badges are 32 px: at 28 the ✖✖ and the
star's highlight blurred into the avatar. A badge is read at that size or not at all, so its features
are few and bold.

The card’s figures have **one** green and red — FACEIT's own, `#6ADE43` and `#FF2727`, read from its
scoreboard's styles — shared by the ratings, the score, the swing and the Elo arrows; the ratings
briefly had a palette of their own, and two reds side by side read as a mistake. **Gold is one
thing here**: a 1.80+ rating is an orange-to-yellow gradient (`#FF7601` → `#FCD529`, `GOLD`) across its
figure, bar and chip, sampled from a FACEIT chip, and the MVP star is drawn in the same gradient, so the
top rating and the star read as one family. FACEIT's own star is a flat `#F3B346`; ours was too, then
was redrawn with depth — a soft shadow, a dark rim, a bevelled inner edge and gloss on its upper half —
because a flat star over a photo read as a sticker. The shadow is a `feGaussianBlur` inside the badge's
inline SVG, which resvg draws. Picked from a board that also tried a crown, a shield, a trophy, a medal,
a laurel, sparkles, a shooting star and FACEIT's flat star. The gradient figure is `background-clip:text`,
which satori supports.

On a **win the highest FACEIT Rating gets a gold MVP star**; a loss has none. There is always
**one** MVP, as on FACEIT, and it is judged on the **unrounded** rating. Judged on the two places the
card prints, keywaq9's 1.2842 and IceEyes' 1.2834 both read 1.28 and both got the star, where FACEIT's
room starred one. How FACEIT settles an exact tie is unknown, so ours goes to the higher ADR — our
choice, the order the rows are drawn in — and past that to FACEIT's roster order. The star is the
whole mark — the MVP's row was once bold as well, which said it twice and crowded the right-hand
figures against the panel edge. The top is taken across **our whole team**, members of the group or
not, and the star is drawn only when a member holds it — judged on our rows alone, a random
carrying the game handed the star to our best instead, which the FACEIT link beside it contradicts.
That is why `mvp` is decided in `buildMatchResult`, the one place that sees the full team, and travels
on `ResultRow`. The star is inline SVG, not a glyph: FACEIT's has rounded points, which a same-colour
round-joined stroke gives and a font's ★ cannot. **Swing** is green or red by its sign; a zero
(`+0.00%`) is grey. FACEIT leaves most swings white, and that was tried — white with
red for a big drop, a ±2% band coloured both ways, gains alone in green — but every version lost the
at-a-glance read of who gained and who lost. **ADR** is plain. No scoreboard from faceit.com, no
Rating, Swing or KAST column and no MVP — the rich table's rule. KAST is the same scoreboard's
`stats.kast`, a fraction shown as a whole percentage.

**There is no match header row** — the map banner is the header. The score is set at 92 px across a
190 px banner, green for a win and red for a loss, with the team Elo pair small and bold under it
(`1778 Elo vs 1650 Elo`, no brackets), each on a pill: ours outlined in the result's green or red,
theirs in grey, both figures white, so which is ours reads from the outline alone — the restyle once
dimmed their figure to grey by accident; the map is dimmed so the figures read on any map. The
banner is a card of its own, inset with rounded corners, as Season 10's match room draws it. Without a
map the band is plain. A long nickname shrinks from 25 px to 15 px before an ellipsis clips it
(`nickSize`, `nickRoom`); the room is worked out from the player column's real width, which is far
wider without Rating and Swing, less the avatar and its gap. It stays at 2.6 flex: narrowing it to fill the gap short nicknames
leave was tried and dropped, as it shrank an 18-character nickname from 20 px to 16. The widths are
Geist Bold's, measured from the font, in classes of nickname character (`NICK_EM`), each weighted at
its widest member plus ~4% so the estimate never runs short — across 20,000 random nicknames it lands
4–19% over. An estimate that runs short is the bug to avoid: the ellipsis clips a name that shrinking
would have fitted. `TheR0gue0ne` was clipped at 11 characters by the first guess, and a first pass at
Geist's widths averaged each class, which left `r` and `W` short. Left on DejaVu's wider figures after
the font changed, the old values shrank `MATIMATE` to fit a width it never needed.

All of that was settled against mocks in the group, and these were tried and dropped: level badges, an
"MVP" text pill, the star beside the rating chip or beside the nickname, a ПЕРЕМОГА/ПОРАЗКА word, a
separate match header row, K/D, HS% and MVPs as columns, the Elo stacked at the cell's right edge, a
tinted pill or a chip round a player's Elo, filled ▲/▼, 🔥 on a 1.5, bolding every row rated 1.5 or more
(whatever the result), bolding the MVP's row, and marking the top ADR bold or gold — beside the MVP
star, a gold ADR read as part of the MVP. Later: a FACEIT level gauge before the Elo, clutches won (as
chips beside the nickname, then as a column), the score per half under the Elo pair, with or without
an overtime count, and the match date in the caption. With the Season 10 restyle: FACEIT's split score
(`10 vs 13`, the winner's figure green and the loser's grey) and its teal team block behind the player
column, which drowned the rating fade; the fade itself was dropped and restored; gains in swing left
white, as FACEIT has it; and three ways to quiet the white rating chip — a fainter tint, no chip, an
outline — before keeping FACEIT's own.

**The rich table is the fallback**: a failed render (timeout, crash, missing font) sends it instead —
after the one retry without avatars — so a post is never lost to the renderer. `npm run card:preview`
writes a sample `card.html` and `card.png` to `card-preview/` on Mirage. Its five rows are one per
rating tier — gold with the MVP star, green, white, red, and the poop under 0.70 — with a small swing,
negative swings and an unmoved Elo among them, so one render shows every state a row can be in;
`--loss` flips the result, and with it every Elo change to a loss, as on FACEIT. Keep it that way when a state is added. `-- --map-id=<id>` picks
another bundled map and `-- --send=<chat id>` posts it with `BOT_TOKEN`. The preview stays offline
and shows letter discs unless `-- --avatars` asks it to look the sample nicknames up on FACEIT —
which is why `FaceitPlayer` declares `avatar`, though the bot itself reads it from the match roster.

`-- --match=<id or room URL> --players=a,b` runs a real match through the bot's own
`buildMatchResult`, so the preview cannot drift from the post — a hand-copied builder showed every
player and starred a non-member. That is why the builder lives in `handlers/match-result.ts`, apart
from `results.ts`: it imports no `db.ts`, so the preview opens no database. `--players` stands in for
the `members` table.

## Shitters

`/shitters` counts, per member, the matches this FACEIT season where their rating reached the poop
badge — **every finished match, solo included**. The badge is only drawn on squad posts, but the board
is the season's full performance, so a solo game counts like any other. **The rule lives once**:
`isPoop` and `POOP_MAX` in `view/card.ts`, on the rating rounded the way the card prints it, and the
tally passes `POOP_MAX` into its SQL. A change to the badge moves the board with it.

**The command reads only the database.** Ratings are saved to `match_ratings` as matches finish, so a
`/shitters` costs no API call, however often it is sent. Ratings are saved rather than poop counts so
a changed threshold or a new board (MVPs, average rating) needs no re-fetch.

**Every rating comes from one function**, `linkedRatings` in `handlers/match-result.ts`: every linked
player on the board, **both sides**, each flagged squad by the posting rule on their own team. The
same `linkedPlayers` decides our side, the post's gate and that flag, so the three can't disagree.

Two paths feed it. A **posted** match saves `result.ratings`, which `buildMatchResult` takes from the
board the post already fetched — no extra request, and a member on the other side, or a second pair in
a two-against-two, is saved with everyone else. They were dropped while the save read the card's rows,
which hold our side only. A squad match that **posted without figures** saves nothing: it usually ships
bare only after its board failed twice, so a third request straight after would almost always fail too. A
posted match with **some** of us unrated keeps the rated rows, and the backfill reads one saved row as
done, so the unrated member's game is missed. Both are accepted as rare.

A match **not posted** — solo, or a squad game with no details — goes through `recordRatings`: one
scoreboard request, the same function over its board. That is the real cost of counting solo games:
one signed-in faceit.com request per solo game, against the 5-per-30s limit and on the spare account.
Accepted because the board was wanted complete. Such a match is settled only once its board reads in
full, or `PENDING_SECONDS` (an hour) after it finished — the window a slow board gets for a post, now
exported from `match-result.ts` so the poll, the backfill and this path share it. A still-computing
board costs about three requests and an unreadable one stops there. A challenge is held to the same
hour, unlike a post's, which retries for the whole 24-hour window: a lasting challenge would otherwise
re-ask every solo board of the day on every poll.

**Solo and squad are split** on the board, beside the total and the **share** — poops as a whole
percentage of every rated match that season, computed in the tally's SQL so the picture and the text
agree. The player's **match count** closes the row, the share's base: without it 1 in 2 and 8 in 16
read as the same 50%. It sits last so the solo and squad split stays beside the poops it splits. It is
one count for the row; an «з 14» beside each side was tried in a mock and
dropped as noise. The title is `FACEIT Season 10` beside the poop, with no «Шітери» word. Each row is
saved with a `squad` flag, decided by the posting rule — `MIN_PLAYERS` linked members on *that
player's* team — so two of us queued onto opposite sides are each solo, as they are for posting. One
board rather than two commands: it answers one question, and the split already shows whose poops came
from games the group played together. A sort by one side would be an argument (`/shitters solo`), not
a command, per **Command menu**. The column was in the table before it ever shipped, which is the
only reason it needed no migration guard.

**A season is a constant**, `SEASON` in `handlers/shitters.ts`, not an env var: it changes once every
few months and needs a release anyway. The tally filters on `finished_at`, so old seasons stay in
the table and nothing is pruned. Bump the name and the start together.

**The backfill** fills in a season that began before ratings were saved — Season 10 started on
9 December 2026, this shipped a week later. It runs **once per chat and season** (`season_backfills`),
after every chat's poll, one chat at a time, under the same `pollingFaceit` guard, so it never spends
faceit.com's 5-per-30s limit alongside a poll. It walks every linked member's history since the season
start (`getMatchesSince`, capped at 20 pages in case the API ever pages past the end) and runs each
finished match through `recordRatings`, skipping any match already saved and any under an hour old the poll hasn't
settled yet — those are the poll's (`PENDING_SECONDS` again), which records them within that hour, and the two would otherwise
fetch one board twice in a poll. One the poll settled already is the backfill's: the code before this
shipped settled the hour before the deploy without saving a rating. With the hour past, a match with no stats was voided and counts as done. Members are today's links, so
someone linked mid-season gets their earlier games counted too.

It fetches **at most 15 matches a poll** (`BACKFILL_BATCH`), **one every six seconds**
(`BACKFILL_GAP_MS`): a week of solo and squad games is easily a hundred boards, which at five per 30s
would hold every post up for ten minutes, and fired back to back each sixth request came back 429 and
waited out its retry anyway — a round trip on the spare account for nothing. Pacing to the limit costs
the same time and none of the refusals. The histories, open-API calls outside that limit, are fetched
in parallel. A pass is the whole list, read from the histories once when it starts
and worked through over as many polls as it takes. A
match whose board fails, or reads only part of our team, is tried again in the next pass even though
some of its rows are saved; after three passes the backfill settles for what it has. A member's failed
history counts as a failed pass too, so a lasting one can't re-walk every history forever — unless
*every* history failed: that is the open API down, and counting it let a short outage at deploy settle
the season with nothing filled in; a challenge
ends that chat's backfill for this poll, and the next poll carries on where it stopped. The pass state is in memory, so a restart starts the pass
again — and a part-saved match from before it looks done; accepted as a rare, small gap. A new season
backfills too, but by then the poll has saved everything, so it costs only the history calls.

**The board is a picture**, drawn by the result card's renderer (`boardMarkup` in `view/card.ts`,
`renderBoard` in `adapters/card.ts`) so it carries the card's own poop badge — a text message can only
show the stock 💩, and a Telegram custom emoji needs a bot with a Fragment username. It reuses the
card's banner frame, table, split and colours. The banner has no map, so its ground is the card's
near-black with a radial orange glow behind the poop — the card's flat grey with an orange foot read
muddy brown without a photo over it; the worst row takes the red rating fade and, in place of its
rank, the card's 32 px poop **wearing a gold crown** (`CROWNED_BADGE`, all three badges sized by `BADGE`) — on the board only, and only for
that row. The crown replaces the poop's tip and sits on its head, tilted; it rises into the row's
padding through a negative margin, so the top row keeps the others' height, and a side with no
poops is a grey 0. No avatars: the board is built from the database alone, and avatars would cost a
FACEIT lookup per member on every command. It shares the card's render queue, so a board asked for
mid-post waits for that card. A failed render sends the text board instead, the card's own fallback
rule; nobody on the board at all gets one line of text, no picture. A video link closes every board —
the photo's caption, since a link drawn into the image can't be tapped, and the text board's last line;
it lives once, as `SHITTERS_VIDEO` in `view/i18n.ts`, a «🔗 Зарядитися бодрістю» line with the last word
the link, as the card's caption links only «FACEIT». It is HTML, so the caption sends with `parse_mode`.

It is posted to the group with a plain reply, not privately: it is for the group to laugh at, like the
card. The `/shitters` that asked for it is then removed through `deleteTrigger`, like every other
command's — that matters only for a trigger sent plainly, since an ephemeral one is already hidden.
Only members **linked today** with at least one poop are listed — a rating is never deleted, so
someone who ran `/faceit off` would otherwise sit on the board all season, and linking again brings
their figures back. Leaving the group is not unlinking: nothing removes a member's row (see
**Birthdays**), so a member who left stays listed until they unlink. They are **sorted by share** — the exact rate, not the rounded figure, so 1 in 3 ranks above 33 in 100
though both print 33% — and more poops break a true tie.
A share is a rate, so a short season ranks the few-match player high — 1 poop in 2 matches is 50%
and tops the board. Accepted: a per-match rate is the fair read across members who play a lot and a
little, and the match count on the same row shows how thin a high share is. For the same reason the share
is the first figure, ahead of the counts, in the picture and the text alike. `npm run card:preview -- --board` renders it from sample rows to `card-preview/board.png`, and with
`-- --send=<chat id>` posts it there with the video caption.

## FACEIT links

**One writer**: `setFaceitAccount`, called only from `/faceit`, where it expresses a user's explicit
intent. The poll writes nothing to `members` at all. Keep it that way: its roster is a snapshot from
poll start, so any write back could resurrect a link that `/faceit off` removed mid-poll. There were
two writers while the poll saved an Elo baseline, and a `WHERE faceit_player_id = ?` guard on that
second one was all that stopped it.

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

`.github/workflows/ci.yml` runs two jobs on every PR into `main`. `typecheck` is the code gate.
Deploy typechecks again before shipping, so a red one means the merge would fail to deploy too.

`image` builds the real Docker image, because typecheck can't see inside it: 1.15.0 passed CI with
a native library that couldn't load in production. It checks that `botuser` still has the uid/gid
the Alpine image gave it, then runs `.github/ci/image-smoke.cjs` inside the container, which fails
if the TLS library won't complete a request, or if it downloaded a library of its own rather than
using the one the Dockerfile baked, or if that one lacks the Chrome profile `faceit.ts` asks for (see **Rating and swing**). A 403 or 429 from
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
