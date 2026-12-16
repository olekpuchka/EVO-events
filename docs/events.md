# Events, welcome and rich messages

Linked from `AGENTS.md`. A bold section name such as **Schema** refers to a section here, in
another file under `docs/`, or in `AGENTS.md`.

## Rules

The rules first; the sections below give the why and what was tried. Read the section before
changing what it covers — many decisions here look like bugs and are not.

- `@all` matches anywhere in a message, as its own word, ignoring case. The false positives that
  causes were accepted on purpose — don't narrow it without asking.
- `ALL_TAG` carries the `g` flag: use it only with `match` and `replace`, never `test` or `exec`.
- `welcomeJoiners` never calls `trackMember` — tracking someone opts them into `@all`.
- The welcome is a public `ctx.reply`, and the group title in it is escaped.
- `/help` is a private rich message; a failed private send goes out publicly and is deleted after 10s.
- `sendRichMessage(chatId, { blocks })` — the `{ blocks }` shape at the call site is already right.
- Every unpin goes through `unpinEventMessage`, which never throws, and logs Telegram's "not found"
  as a warning rather than swallowing it.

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

## Pins

An event with a time is pinned when it's posted and unpinned when it starts or is cancelled — both
through `unpinEventMessage`. It never throws: the buttons, the reminder and the event's rows are
cleaned up after it, and nothing retries once the scheduled row is gone.

Telegram's "message to unpin not found" is **logged as a warning**, `[unpin] not found (unpinned by
hand, or deleted)`, not swallowed. It was silent once, on the reasoning that it only meant a member
had unpinned by hand. Then an event's pin stayed up after its buttons came off, and the log had no
line at all, so a stale pin in the app and Telegram refusing the unpin couldn't be told apart. Now
the log shows one of `[unpin] failed`, `[unpin] not found`, or nothing — and nothing means the unpin
worked.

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
