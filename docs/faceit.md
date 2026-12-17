# FACEIT results

Linked from `AGENTS.md`. A bold section name such as **Schema** refers to a section here, in
another file under `docs/`, or in `AGENTS.md`.

## Rules

The rules first; the sections below give the why and what was tried. Read the section before
changing what it covers — many decisions here look like bugs and are not.

- A match posts only with `MIN_PLAYERS` (2) or more linked members on our team — the side with the
  most of us — counted from the match stats, never from the history sweep.
- Rating, swing, KAST and match-time Elo come only from faceit.com's per-map scoreboard, fetched
  through `node-tls-client`. Bump `CHROME` only to a profile the pinned Go library carries.
- Signed in first with `FACEIT_COOKIE` (a spare account; lasts about 21 days), anonymous as the
  fallback. `invalid_token` switches the cookie off until a restart.
- A Cloudflare challenge fails the whole post and fails every board for the rest of that poll.
- A 429 waits out `Ratelimit-Retry-After`, up to three times. The limit is 5 requests per 30s per IP.
- A failed scoreboard is held once (`heldOnce`). An unfilled board is held up to `PENDING_SECONDS` and
  stops that chat's poll. A held match keeps later ones back. Posts go oldest first.
- Team Elo is the average of `elo + elo_delta` over players with both; a player missing from the
  board drops the pair.
- The image is Debian slim, not Alpine; `botuser` stays uid 100 / gid 101; the TLS library is baked
  and pinned, and `UV_THREADPOOL_SIZE` stays 8.
- `setFaceitAccount`, from `/faceit`, is the only writer of FACEIT links. The poll writes nothing to
  `members`.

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
A poll whose posted cards show a poop ends with the `/shitters` board, once, after the last post
(see **The picture and who is listed** in `docs/shitters.md`).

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

## Cloudflare challenge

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

## Signed in first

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

## Holding a scoreboard

A fresh match can also answer **200 before faceit.com has computed its figures**: every player
present, none with a rating. That once parsed to an empty map and shipped a bare card with no log line
at all, while the same match read in full later. `buildMatchResult` therefore reports a scoreboard
missing a rating for **anyone on our team** as a failed fetch, so a half-computed board is caught too.
Our whole team rather than our members, because the MVP is judged across it (see **MVP, swing and the banner score** in `docs/card.md`);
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

## Match-time and team Elo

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

## The TLS library and the image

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
since the first failure is held (see **Holding a scoreboard**).

## FACEIT links

**One writer**: `setFaceitAccount`, called only from `/faceit`, where it expresses a user's explicit
intent. The poll writes nothing to `members` at all. Keep it that way: its roster is a snapshot from
poll start, so any write back could resurrect a link that `/faceit off` removed mid-poll. There were
two writers while the poll saved an Elo baseline, and a `WHERE faceit_player_id = ?` guard on that
second one was all that stopped it.
