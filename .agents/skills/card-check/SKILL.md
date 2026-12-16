---
name: card-check
description: Check a change to the match result card or the /shitters board by rendering it before and after and comparing. Use when changing src/view/card.ts, src/adapters/card.ts, src/adapters/card-worker.ts, assets/, or updating satori or resvg.
---

# Card check

A typecheck and CI both pass on a card that has visibly moved, so a card change is checked by eye
(see `docs/card.md`, which you should read first).

1. **Baseline.** Render the current code before editing. If edits already exist, `git stash` them,
   render, then `git stash pop`.
   ```sh
   npm run card:preview                 # card-preview/card.png — a win, every row state
   npm run card:preview -- --loss       # the loss colours and Elo changes
   npm run card:preview -- --unrated    # no scoreboard: no Rating, Swing, KAST or MVP
   npm run card:preview -- --board      # card-preview/board.png — the /shitters board
   ```
   Copy each PNG to a scratch folder as you go, since every run overwrites `card-preview/`.
2. **Change, then render the same four again.**
3. **Compare.** `cmp` tells whether a PNG is byte-identical. For any that differ, open the before and
   after images and describe every difference, including ones you didn't intend. A dependency
   update should show none.
4. **New row state?** Add it to the preview's sample rows so one render keeps showing every state.
5. **Report** what changed and show the user the after images. Use `-- --send=<chat id>` to post a
   preview to a chat only if the user asks.

Don't run `-- --avatars` or `-- --match` unless asked: they call FACEIT.
