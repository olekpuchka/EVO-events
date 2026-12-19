# Shitters

Linked from `AGENTS.md`. A bold section name such as **Schema** refers to a section here, in
another file under `docs/`, or in `AGENTS.md`.

## Rules

The rules first; the sections below give the why and what was tried. Read the section before
changing what it covers — many decisions here look like bugs and are not.

- Every finished match of the season counts, solo included. The rule is `isPoop` and `POOP_MAX` in
  `view/card.ts`, so the board moves with the badge.
- `/shitters` reads only the database; ratings are saved to `match_ratings` as matches finish.
- Every rating comes from `linkedRatings`: both sides, each flagged squad by the posting rule on its
  own team.
- `SEASON` in `handlers/shitters.ts` is a constant: bump its name and start together, in a release.
- The backfill runs once per chat and season, after every poll, at most 15 matches a poll, one every
  six seconds.
- The board is a picture from the card renderer, with the text board as its fallback and
  `SHITTERS_VIDEO` closing both.
- A result card showing a poop (`hasPoop` in `view/card.ts`) is followed by `postBoard`, once per poll,
  after every post's ratings are saved.
- Listed: members linked today with at least one poop, sorted by exact share, more poops breaking a tie.
- The single member with the most poops gets the poop's brown on their row and count; a tie marks nobody.
- The season total is `seasonPoops` in `view/i18n.ts`, summed over the listed rows, on both boards.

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

## Where ratings come from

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

## Solo, squad and share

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

## Season and backfill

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

## The picture and who is listed

**The board is a picture**, drawn by the result card's renderer (`boardMarkup` in `view/card.ts`,
`renderBoard` in `adapters/card.ts`) so it carries the card's own poop badge — a text message can only
show the stock 💩, and a Telegram custom emoji needs a bot with a Fragment username. It reuses the
card's banner frame, table, split and colours. The banner has no map, so its ground is the card's
near-black with a radial orange glow behind the poop — the card's flat grey with an orange foot read
muddy brown without a photo over it; the worst row takes the red rating fade and, in place of its
rank, the card's 32 px poop **wearing a gold crown** (`CROWNED_BADGE`, all three badges sized by `BADGE`) — on the board only, and only for
that row. The crown replaces the poop's tip and sits on its head, tilted; it rises into the row's
padding through a negative margin, so the top row keeps the others' height, and a side with no
poops is a grey 0. The member with the **most poops** — often not the worst share, since busy players pile
up counts — gets the poop's own brown (`COLOR.poop`) as a row fade and on their count; only when exactly one
member holds it, since marking several tied rows says nothing about any of them. If that member is also the
crowned row, the red stays and only the count turns brown. Tried first: an orange pill around the count, an
orange or gold row with a left bar, green stink fumes, a heap of poops beside the nickname; the brown row
read as the badge's own colour and needed no new shape. No avatars: the board is built from the database alone, and avatars would cost a
FACEIT lookup per member on every command. It shares the card's render queue, so a board asked for
mid-post waits for that card. A failed render sends the text board instead, the card's own fallback
rule; nobody on the board at all gets one line of text, no picture. A video link closes every board —
the photo's caption, since a link drawn into the image can't be tapped, and the text board's last line;
it lives once, as `SHITTERS_VIDEO` in `view/i18n.ts`, a «🔗 Зарядитися бодрістю» line with the last word
the link, as the card's caption links only «FACEIT». It is HTML, so the caption sends with `parse_mode`.

**The season total** closes both boards: the picture's bottom line carries the legend on the left
(«💩 — рейтинг…», the dash the text board's legend already used) and «Разом за сезон:» on the right,
the label grey and the figure white, as the table splits heads from figures, beside the poop served on a
plate between a fork and a knife (`servedBadge`, drawn there alone). The line is aligned on the text's baseline,
not centred: its two sides differ in size, and centring left the legend's text 5 px above the total's. The text board prints it above its
legend. It is `seasonPoops` in `view/i18n.ts`, the **listed** rows summed — no extra query — so a member
who unlinked takes their poops out of it with their row. Tried first as a second line under the banner's
title; it crowded the title, and the total reads as a footer sum.

It is posted to the group with a plain reply, not privately: it is for the group to laugh at, like the
card. The `/shitters` that asked for it is then removed through `deleteTrigger`, like every other
command's — that matters only for a trigger sent plainly, since an ephemeral one is already hidden.

**A result card that shows a poop is followed by the board**, from the poll, once per poll however
many of its posts show one, after the last of them:
`hasPoop` in `view/card.ts` is the card's own badge rule, so a poop hidden under the MVP star sends
nothing. It runs after every post's ratings are saved, so the board already counts them, and a failed
board is logged without touching the posted result. An empty board sends nothing there — the
«nobody yet» line answers `/shitters` alone — and the command passes its topic, which `ctx.reply` used to add. Solo games are never posted, so they never send it.

Only members **linked today** with at least one poop are listed — a rating is never deleted, so
someone who ran `/faceit off` would otherwise sit on the board all season, and linking again brings
their figures back. Leaving the group is not unlinking: nothing removes a member's row (see
**The daily sweep** in `docs/birthdays.md`), so a member who left stays listed until they unlink. They are **sorted by share** — the exact rate, not the rounded figure, so 1 in 3 ranks above 33 in 100
though both print 33% — and more poops break a true tie.
A share is a rate, so a short season ranks the few-match player high — 1 poop in 2 matches is 50%
and tops the board. Accepted: a per-match rate is the fair read across members who play a lot and a
little, and the match count on the same row shows how thin a high share is. For the same reason the share
is the first figure, ahead of the counts, in the picture and the text alike. `npm run card:preview -- --board` renders it from sample rows to `card-preview/board.png`, and with
`-- --send=<chat id>` posts it there with the video caption.
