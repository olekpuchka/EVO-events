# Birthdays and the AI call

Linked from `AGENTS.md`. A bold section name such as **Schema** refers to a section here, in
another file under `docs/`, or in `AGENTS.md`.

## Rules

The rules first; the sections below give the why and what was tried. Read the section before
changing what it covers — many decisions here look like bugs and are not.

- Members type and read dd-mm-yyyy; the database stores ISO `YYYY-MM-DD`. All date logic lives in
  `view/birthday.ts`, and `ageToday` is the only age function called from outside it.
- `greeted_on` records the day of the last greeting and no edit touches it. `/birthday off` clears
  `active`; it never deletes the row.
- The sweep runs every tick and gates on `hour >= GREET_FROM_HOUR`, not equality. A permanent 4xx
  is marked greeted and given up on until next year; anything else retries, paying only for the send
  (`phraseCache`).
- After the AI call, re-check membership, that the row is still due today, and the age.
- 29 February is greeted on the 28th in a non-leap year (`dueMonthDays`).
- The greeting is a bare `api.sendMessage` with HTML, not `sendRichMessage` — the mention must render.
- The birthday toast is the only AI call. Keep DeepSeek's `thinking` off and `maxRetries: 0`; a check
  rejection is retried once through `retryAsk`, and every rejection is logged.
- Words sent to the model live only in `view/prompt.ts`, the checks only in `view/phrase.ts`, and
  `adapters/ai.ts` holds no wording. No angle may ask the model to recall a memory.
- The member reaches the model as `P1`, used in the nominative only; the swap back strips `<` and `>`.
- Steer length by sentence count, not words, and re-measure after changing the ask.
- Latin terms go in `TERM_FIX`; the preamble strip stays as narrow as it is.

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

## The daily sweep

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

## Greeting once, on the right day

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
