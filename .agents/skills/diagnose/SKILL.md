---
name: diagnose
description: Work out why the bot did something wrong in the group — a post without figures, a pin that stays, a missing reminder, greeting or card. Use when the user reports a symptom from the Telegram group, or pastes a log line.
---

# Diagnose a symptom

Find the cause before changing code: most symptoms here are a known log line, and several "bugs" are
decisions on purpose (see the doc's **Rules**). Ask the user for the log lines around the time it
happened; the bot's logs are on JustRunMy.App, not reachable from here.

1. **Match the symptom** to its log line and doc below.
2. **Read that doc section** before proposing anything.
3. **Say which case it is**, quoting the line. If the logs show nothing, say what that rules out.
4. **Fix only a real bug**, with a test where the logic is in `view/` or `match-result.ts`.

| Symptom | Look for | Read |
|---|---|---|
| Match post without Rating, Elo or MVP | `FACEIT_COOKIE rejected` → the `faceit-cookie` skill; `scoreboard failed, held for one poll`; `scoreboard not ready, held up to an hour`; `scoreboard refused with FACEIT_COOKIE` | `docs/faceit.md`, **Signed in first** and **Holding a scoreboard** |
| No match post at all | Only one of us on the team (by design); `poll: N/M history calls failed`; `poll send failed`; `Cloudflare challenge` | `docs/faceit.md`, **Posting a result** and **Cloudflare challenge** |
| Every post fails, Cloudflare page in the log | `Cloudflare challenge` on every board for days → the `tls-bump` skill | `docs/faceit.md`, **Rating and swing** |
| Post is the plain table, not the picture | `[card] render failed`, `[card] retrying without avatars`, `[card] … dropped: not JPEG or PNG` | `docs/card.md`, **Rendering: memory and satori traps** and **Avatars** |
| Grey letter instead of an avatar | `[faceit] avatar fetch failed`, `[card] … dropped` | `docs/card.md`, **Avatars** |
| Event pin stays after it ends | `[unpin] failed:` (Telegram refused — check the bot's pin right); `[unpin] not found` (Telegram says not pinned); no line at all (unpin worked; the app was showing a stale pin) | `src/handlers/events.ts`, `unpinEventMessage` |
| No reminder before an event | Fewer than two joining (by design); `[reminder] send failed` | `docs/events.md` |
| `@all` fired on a passing mention | By design — matched anywhere in a message | `docs/events.md`, **@all** |
| Private reply showed publicly | `[ephemeral] send failed, falling back to auto-delete` | `AGENTS.md`, **Command menu** |
| Birthday greeting missing | `[birthday] skipped`, `greeting failed`, `not in the chat`; no birth date saved | `docs/birthdays.md`, **The daily sweep** |
| Same canned birthday toast | `[ai] birthday rejected (…)`, `[ai] birthday: empty reply`, `[ai] generation failed`, `[config] DEEPSEEK_API_KEY is not set` | `docs/birthdays.md`, **The AI call** |
| `/shitters` missing someone or a game | Members must be linked today; `[shitters] no ratings for … yet`; a backfill that settled with gaps → the `new-season` skill's reset | `docs/shitters.md` |
