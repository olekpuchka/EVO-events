---
name: new-season
description: Start a new FACEIT season on the /shitters board by bumping the SEASON constant, or re-run a season's backfill. Use when FACEIT announces a new season or the board's season is wrong.
---

# New FACEIT season

FACEIT's open API carries no season data, so each season is set by hand (see `docs/shitters.md`).

1. **Get the season's name and start** from the user — the number and the date and time in UTC.
   Don't guess the start: it decides which matches count.
2. **Edit `SEASON`** in `src/handlers/shitters.ts` — the name and the start together:
   ```ts
   const SEASON = { name: "11", start: Date.UTC(2027, 2, 10, 12) / 1000 };  // month is 0-based
   ```
   The board's title reads the name, so nothing else changes.
3. **Release it** with the `release` skill, as a `minor` bump.

The new season backfills itself after the next poll. Old seasons' ratings stay in the table.

## Re-running a backfill

If a season's backfill came back with gaps (a dead `FACEIT_COOKIE`, a member linked late), the user
runs this inside the production container; it makes the next poll backfill again:

```sh
node -e 'new (require("node:sqlite").DatabaseSync)("/app/data/members.db").exec("DELETE FROM season_backfills")'
```

Give it to the user to run; never run it yourself.
