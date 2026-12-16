---
name: faceit-cookie
description: Replace the FACEIT_COOKIE token the bot signs in to faceit.com with. Use when the log says "FACEIT_COOKIE rejected", match posts go out without Rating, Elo or the MVP star, or three weeks have passed since the last token.
---

# Rotate FACEIT_COOKIE

The token lasts **21 days**, and logging the spare account out kills it at once (see **Signed in
first** in `docs/faceit.md`). The user does steps 1–4: the value lives in the JustRunMy.App
dashboard, never in the repo. Walk them through it.

1. **Use the spare account, never the main one.** Whatever is copied can act as that account, and it
   is that account that risks a ban.
2. **Copy the value.** Signed in as the spare account on faceit.com, open DevTools → Application →
   Cookies → `https://www.faceit.com`, and copy the value of `__Host-FaceitGatewayAuthorization` — a
   36-character id. A pasted `name=value` pair or a whole Cookie header works too; `config.ts` takes
   the value out.
3. **Don't log out.** Close the tab instead: logging out ends the token just copied.
4. **Set it and restart.** Set `FACEIT_COOKIE` in the JustRunMy.App app settings and restart the bot.
   The variable is read once, so a new value needs the restart.
5. **Check it took.** After the next poll there should be no `[faceit] FACEIT_COOKIE rejected` line,
   and no `[config] FACEIT_COOKIE doesn't look like a bare token` at boot. The next squad match posts
   with Rating and Elo.
6. **Note the date.** The next token is due 21 days from today: tell the user the date.

Never ask for the token itself in the conversation, and never write it into a file in the repo.
