# Result card

Linked from `AGENTS.md`. A bold section name such as **Schema** refers to a section here, in
another file under `docs/`, or in `AGENTS.md`.

## Rules

The rules first; the sections below give the why and what was tried. Read the section before
changing what it covers — many decisions here look like bugs and are not.

- A post is a PNG sent with `sendPhoto`; the rich table is the fallback. A change to what a post says
  touches both `buildResultBlocks` and `view/card.ts`.
- One child process per render, queued one at a time through `enqueue` — resvg leaks native memory.
- The markup is satori's flexbox subset: every element with children is `display:flex`.
- Image bytes stay out of the markup and are swapped in by the worker. Only PNG and JPEG, checked by
  signature; avatars are shrunk to the pixels they are drawn at.
- Maps live in `assets/maps/`, cut exactly to `MAP_PX`. Resizing the banner means re-cutting every map.
- Geist is the only font, and `line-height: 1.3` is pinned. A satori update is a layout change: compare
  renders pixel by pixel.
- One green (`#6ADE43`) and one red (`#FF2727`); gold (`GOLD`) means a 1.80+ rating or the MVP star;
  FACEIT orange appears only on the banner.
- MVP: a win only, the highest unrounded rating across our whole team, drawn only when a member holds
  it. Every rating at or below `POOP_MAX` gets the poop; MVP wins over it. `hasPoop` is that rule for a
  whole card.
- The nickname width estimate must never run short (`NICK_EM`).
- `npm run card:preview` must show every row state. Check the tried-and-dropped list before proposing
  a visual change.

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

## Rendering: memory and satori traps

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

## Avatars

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

## Map banner and fonts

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

## The table's look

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
takes priority: a win topped by a 0.68 shows the star, not the poop. `hasPoop` applies that same rule
to a card's rows, so the `/shitters` board follows only a card that shows a poop. **Both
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
Silver (`SILVER`) is the `/shitters` board's alone: the plate and cutlery its season total is served on
(see **The picture and who is listed** in `docs/shitters.md`); the result card never draws it.

## MVP, swing and the banner score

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

## Tried and dropped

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

## Fallback and preview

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
