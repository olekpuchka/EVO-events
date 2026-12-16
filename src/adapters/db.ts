// Decisions: AGENTS.md (cross-feature) — read before changing this file.

import { DatabaseSync, type StatementSync, type SQLInputValue } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DATA_DIR } from "../config.ts";
import type { User } from "@grammyjs/types";
import type {
  MemberRow,
  RsvpRow,
  EventRow,
  ActiveEventRow,
  FaceitMemberRow,
  BirthdayRow,
  DueBirthdayRow,
  DueUnpinRow,
  DueReminderRow,
  RatedRow,
  SeasonTallyRow,
} from "../types.ts";

type ChatId = number | string;

// node:sqlite returns untyped rows; these isolate the one unavoidable cast to a
// single audited boundary, so callers just name the row type they expect.
const allRows = <T>(stmt: StatementSync, ...params: SQLInputValue[]): T[] =>
  stmt.all(...params) as unknown as T[];
const oneRow = <T>(stmt: StatementSync, ...params: SQLInputValue[]): T | undefined =>
  stmt.get(...params) as unknown as T | undefined;

mkdirSync(DATA_DIR, { recursive: true });
// Say where the data landed — a wrong path here is an empty database, with no other symptom.
console.log(`[db] ${DATA_DIR}`);

const db = new DatabaseSync(join(DATA_DIR, "members.db"));

db.exec("PRAGMA journal_mode=WAL");
db.exec("PRAGMA synchronous=NORMAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS members (
    chat_id   TEXT    NOT NULL,
    user_id   INTEGER NOT NULL,
    username  TEXT,
    first_name TEXT   NOT NULL,
    last_name TEXT,
    notifications_enabled INTEGER NOT NULL DEFAULT 1,
    faceit_player_id  TEXT,
    PRIMARY KEY (chat_id, user_id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS events (
    chat_id    TEXT    NOT NULL,
    message_id INTEGER NOT NULL,
    base_text  TEXT    NOT NULL,
    event_time INTEGER,
    PRIMARY KEY (chat_id, message_id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS rsvps (
    chat_id    TEXT    NOT NULL,
    message_id INTEGER NOT NULL,
    user_id    INTEGER NOT NULL,
    first_name TEXT    NOT NULL,
    last_name  TEXT,
    username   TEXT,
    status     TEXT    NOT NULL,
    PRIMARY KEY (chat_id, message_id, user_id)
  )
`);

const stmtUpsert = db.prepare(`
  INSERT INTO members (chat_id, user_id, username, first_name, last_name)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT (chat_id, user_id) DO UPDATE SET
    username   = excluded.username,
    first_name = excluded.first_name,
    last_name  = excluded.last_name
`);

const stmtGetMembers = db.prepare(`
  SELECT user_id AS id, username, first_name, last_name
  FROM members
  WHERE chat_id = ? AND notifications_enabled = 1
`);

const stmtSetNotifications = db.prepare(`
  UPDATE members SET notifications_enabled = ? WHERE chat_id = ? AND user_id = ?
`);

const stmtGetNotifications = db.prepare(`
  SELECT notifications_enabled FROM members WHERE chat_id = ? AND user_id = ?
`);

const stmtSaveEvent = db.prepare(`
  INSERT OR REPLACE INTO events (chat_id, message_id, base_text, event_time) VALUES (?, ?, ?, ?)
`);

const stmtGetEventBaseText = db.prepare(`
  SELECT base_text, event_time FROM events WHERE chat_id = ? AND message_id = ?
`);

const stmtUpsertRsvp = db.prepare(`
  INSERT INTO rsvps (chat_id, message_id, user_id, first_name, last_name, username, status)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (chat_id, message_id, user_id) DO UPDATE SET
    first_name = excluded.first_name,
    last_name  = excluded.last_name,
    username   = excluded.username,
    status     = excluded.status
`);

const stmtGetRsvps = db.prepare(`
  SELECT user_id AS id, first_name, last_name, username, status
  FROM rsvps
  WHERE chat_id = ? AND message_id = ?
  ORDER BY rowid
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS scheduled_unpins (
    chat_id             TEXT    NOT NULL,
    message_id          INTEGER NOT NULL,
    unpin_at            INTEGER NOT NULL,
    reminder_message_id INTEGER,
    PRIMARY KEY (chat_id, message_id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS scheduled_reminders (
    chat_id      TEXT    NOT NULL,
    message_id   INTEGER NOT NULL,
    remind_at    INTEGER NOT NULL,
    PRIMARY KEY (chat_id, message_id)
  )
`);

db.exec(`CREATE INDEX IF NOT EXISTS idx_members_chat   ON members(chat_id, notifications_enabled)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_rsvps_event     ON rsvps(chat_id, message_id)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_unpins_due      ON scheduled_unpins(unpin_at)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_reminders_due   ON scheduled_reminders(remind_at)`);

// Rows are deleted on unpin or cancel, so every row for a chat is a live event — and several
// can run in parallel. Ordered by start time so pickers read chronologically.
const stmtGetActiveEvents = db.prepare(`
  SELECT message_id, base_text, event_time FROM events
  WHERE chat_id = ? ORDER BY event_time, rowid
`);

const stmtInsertUnpin = db.prepare(`
  INSERT OR REPLACE INTO scheduled_unpins (chat_id, message_id, unpin_at) VALUES (?, ?, ?)
`);

const stmtGetDueUnpins = db.prepare(`
  SELECT chat_id, message_id, reminder_message_id FROM scheduled_unpins WHERE unpin_at <= ?
`);

const stmtUpdateUnpinReminderId = db.prepare(`
  UPDATE scheduled_unpins SET reminder_message_id = ? WHERE chat_id = ? AND message_id = ?
`);

const stmtGetReminderMessageId = db.prepare(`
  SELECT reminder_message_id FROM scheduled_unpins WHERE chat_id = ? AND message_id = ?
`);

const stmtDeleteUnpin = db.prepare(`
  DELETE FROM scheduled_unpins WHERE chat_id = ? AND message_id = ?
`);

const stmtInsertReminder = db.prepare(`
  INSERT OR REPLACE INTO scheduled_reminders (chat_id, message_id, remind_at) VALUES (?, ?, ?)
`);

const stmtGetDueReminders = db.prepare(`
  SELECT chat_id, message_id FROM scheduled_reminders WHERE remind_at <= ?
`);

const stmtDeleteReminder = db.prepare(`
  DELETE FROM scheduled_reminders WHERE chat_id = ? AND message_id = ?
`);

const stmtDeleteEvent = db.prepare(`DELETE FROM events WHERE chat_id = ? AND message_id = ?`);
const stmtDeleteRsvps = db.prepare(`DELETE FROM rsvps WHERE chat_id = ? AND message_id = ?`);

export function trackMember(chatId: ChatId, user: User | undefined): void {
  if (!user || user.is_bot) return;
  stmtUpsert.run(String(chatId), user.id, user.username ?? null, user.first_name, user.last_name ?? null);
}

export function getMembers(chatId: ChatId): MemberRow[] {
  return allRows<MemberRow>(stmtGetMembers, String(chatId));
}

export function setNotifications(chatId: ChatId, userId: number, enabled: boolean): void {
  stmtSetNotifications.run(enabled ? 1 : 0, String(chatId), userId);
}

export function getNotificationsStatus(chatId: ChatId, userId: number): boolean | null {
  const row = oneRow<{ notifications_enabled: number }>(stmtGetNotifications, String(chatId), userId);
  return row ? Boolean(row.notifications_enabled) : null;
}

export function saveEvent(chatId: ChatId, messageId: number, baseText: string, eventTime: number | null = null): void {
  stmtSaveEvent.run(String(chatId), messageId, baseText, eventTime);
}

export function getEventBaseText(chatId: ChatId, messageId: number): EventRow | null {
  return oneRow<EventRow>(stmtGetEventBaseText, String(chatId), messageId) ?? null;
}

export function saveRsvp(chatId: ChatId, messageId: number, user: User, status: string): void {
  stmtUpsertRsvp.run(String(chatId), messageId, user.id, user.first_name, user.last_name ?? null, user.username ?? null, status);
}

export function getRsvps(chatId: ChatId, messageId: number): RsvpRow[] {
  return allRows<RsvpRow>(stmtGetRsvps, String(chatId), messageId);
}

export function scheduleUnpin(chatId: ChatId, messageId: number, unpinAt: number): void {
  stmtInsertUnpin.run(String(chatId), messageId, unpinAt);
}

export function getDueUnpins(nowTs: number): DueUnpinRow[] {
  return allRows<DueUnpinRow>(stmtGetDueUnpins, nowTs);
}

export function getReminderMessageId(chatId: ChatId, messageId: number): number | null {
  return oneRow<{ reminder_message_id: number | null }>(stmtGetReminderMessageId, String(chatId), messageId)?.reminder_message_id ?? null;
}

export function saveReminderMessageId(chatId: ChatId, messageId: number, reminderMessageId: number): void {
  stmtUpdateUnpinReminderId.run(reminderMessageId, String(chatId), messageId);
}

export function scheduleReminder(chatId: ChatId, messageId: number, remindAt: number): void {
  stmtInsertReminder.run(String(chatId), messageId, remindAt);
}

export function getDueReminders(nowTs: number): DueReminderRow[] {
  return allRows<DueReminderRow>(stmtGetDueReminders, nowTs);
}

export function deleteScheduledReminder(chatId: ChatId, messageId: number): void {
  stmtDeleteReminder.run(String(chatId), messageId);
}

export function getActiveEvents(chatId: ChatId): ActiveEventRow[] {
  return allRows<ActiveEventRow>(stmtGetActiveEvents, String(chatId));
}

const stmtSetFaceit = db.prepare(`UPDATE members SET faceit_player_id = ? WHERE chat_id = ? AND user_id = ?`);
const stmtClearFaceit = db.prepare(`UPDATE members SET faceit_player_id = NULL WHERE chat_id = ? AND user_id = ?`);
const stmtGetFaceitMembers = db.prepare(`
  SELECT faceit_player_id
  FROM members WHERE chat_id = ? AND faceit_player_id IS NOT NULL
`);
const stmtGetFaceitAccount = db.prepare(`
  SELECT faceit_player_id
  FROM members WHERE chat_id = ? AND user_id = ? AND faceit_player_id IS NOT NULL
`);

export function setFaceitAccount(chatId: ChatId, userId: number, playerId: string): void {
  stmtSetFaceit.run(playerId, String(chatId), userId);
}

export function clearFaceitAccount(chatId: ChatId, userId: number): void {
  stmtClearFaceit.run(String(chatId), userId);
}

export function getFaceitMembers(chatId: ChatId): FaceitMemberRow[] {
  return allRows<FaceitMemberRow>(stmtGetFaceitMembers, String(chatId));
}

// One member's FACEIT link, or null if unlinked — read by `/faceit` with no argument.
export function getFaceitAccount(chatId: ChatId, userId: number): FaceitMemberRow | null {
  return oneRow<FaceitMemberRow>(stmtGetFaceitAccount, String(chatId), userId) ?? null;
}

db.exec(`
  CREATE TABLE IF NOT EXISTS posted_matches (
    chat_id   TEXT NOT NULL,
    match_id  TEXT NOT NULL,
    posted_at TEXT,
    PRIMARY KEY (chat_id, match_id)
  )
`);

const stmtHasPostedMatch = db.prepare(`SELECT 1 FROM posted_matches WHERE chat_id = ? AND match_id = ?`);
const stmtMarkMatchPosted = db.prepare(`INSERT OR IGNORE INTO posted_matches (chat_id, match_id, posted_at) VALUES (?, ?, datetime('now'))`);
// `posted_at IS NULL` is carried explicitly: in SQL `NULL < x` is NULL, not true, so a row missing
// the stamp would otherwise outlive every prune. Inserts always write one, but nothing backfills.
const stmtPrunePostedMatches = db.prepare(`
  DELETE FROM posted_matches WHERE posted_at IS NULL OR posted_at < datetime('now', '-30 days')
`);

export function hasPostedMatch(chatId: ChatId, matchId: string): boolean {
  return !!stmtHasPostedMatch.get(String(chatId), matchId);
}

export function markMatchPosted(chatId: ChatId, matchId: string): void {
  stmtMarkMatchPosted.run(String(chatId), matchId);
}

export function pruneOldPostedMatches(): void {
  stmtPrunePostedMatches.run();
}

/* ── Match ratings, for /shitters ───────────────────────────────────────────
 * Each linked player's rounded FACEIT rating per finished match, posted or not. Never pruned: a season is the window. */

db.exec(`
  CREATE TABLE IF NOT EXISTS match_ratings (
    chat_id     TEXT    NOT NULL,
    match_id    TEXT    NOT NULL,
    player_id   TEXT    NOT NULL,
    nickname    TEXT    NOT NULL,
    rating      REAL    NOT NULL,
    squad       INTEGER NOT NULL,
    finished_at INTEGER NOT NULL,
    PRIMARY KEY (chat_id, match_id, player_id)
  )
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS season_backfills (
    chat_id TEXT NOT NULL,
    season  TEXT NOT NULL,
    PRIMARY KEY (chat_id, season)
  )
`);

const stmtSaveRating = db.prepare(`
  INSERT INTO match_ratings (chat_id, match_id, player_id, nickname, rating, squad, finished_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (chat_id, match_id, player_id) DO UPDATE SET
    nickname = excluded.nickname,
    rating   = excluded.rating,
    squad    = excluded.squad
`);

const stmtHasRatings = db.prepare(`SELECT 1 FROM match_ratings WHERE chat_id = ? AND match_id = ?`);

// The nickname is the player's latest; SQLite's bare column beside MAX() takes it from that row.
const stmtSeasonTally = db.prepare(`
  SELECT nickname, MAX(finished_at),
         SUM(poop) AS poops,
         CAST(ROUND(100.0 * SUM(poop) / COUNT(*)) AS INTEGER) AS share,
         COUNT(*) AS matches,
         SUM(poop AND squad = 0) AS solo_poops,
         SUM(poop AND squad = 1) AS squad_poops
  FROM (
    SELECT *, rating <= ? AS poop FROM match_ratings
    WHERE chat_id = ? AND finished_at >= ?
      AND player_id IN (SELECT faceit_player_id FROM members WHERE chat_id = match_ratings.chat_id AND faceit_player_id IS NOT NULL)
  )
  GROUP BY player_id
  HAVING poops > 0
  ORDER BY 1.0 * poops / COUNT(*) DESC, poops DESC, nickname COLLATE NOCASE
`);

const stmtHasBackfilled = db.prepare(`SELECT 1 FROM season_backfills WHERE chat_id = ? AND season = ?`);
const stmtMarkBackfilled = db.prepare(`INSERT OR IGNORE INTO season_backfills (chat_id, season) VALUES (?, ?)`);

// All of `fn`'s writes or none of them.
function transaction(fn: () => void): void {
  db.exec('BEGIN');
  try {
    fn();
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function saveMatchRatings(chatId: ChatId, matchId: string, finishedAt: number, rows: RatedRow[]): void {
  if (!rows.length) return;
  transaction(() => {
    for (const r of rows) stmtSaveRating.run(String(chatId), matchId, r.playerId, r.nickname, r.rating, r.squad ? 1 : 0, finishedAt);
  });
}

export function hasMatchRatings(chatId: ChatId, matchId: string): boolean {
  return !!stmtHasRatings.get(String(chatId), matchId);
}

// Per player since `since`: matches rated at or below `maxRating`, in total, as a share and split solo / squad.
// Worst rate first, unrounded, so two members showing one share keep their true order; then more poops. Only members linked today.
export function getSeasonTally(chatId: ChatId, since: number, maxRating: number): SeasonTallyRow[] {
  return allRows<SeasonTallyRow>(stmtSeasonTally, maxRating, String(chatId), since);
}

export function hasSeasonBackfill(chatId: ChatId, season: string): boolean {
  return !!stmtHasBackfilled.get(String(chatId), season);
}

export function markSeasonBackfilled(chatId: ChatId, season: string): void {
  stmtMarkBackfilled.run(String(chatId), season);
}

/* ── Birthdays ──────────────────────────────────────────────────────────────
 * Its own table, not columns on `members`: there is no migration step here (see **Schema** in
 * AGENTS.md), so a new column would never reach the members.db on the volume and every statement
 * naming it would throw at boot. A whole new table is the one schema change this setup can take. */

db.exec(`
  CREATE TABLE IF NOT EXISTS birthdays (
    chat_id      TEXT    NOT NULL,
    user_id      INTEGER NOT NULL,
    birth_date   TEXT    NOT NULL,
    greeted_on   TEXT,
    active       INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (chat_id, user_id)
  )
`);

// No index on the MM-DD slice: one row per member per chat makes the scan a handful of rows.

// `greeted_on` is the *day* the last greeting went out, and an edit never touches it — so the
// sweep's "have we greeted them for today?" is a direct comparison no edit can confuse. Storing a
// year instead, and deciding at write time whether an edit invalidated it, produced four separate
// duplicate-toast bugs; see **Birthdays** in docs/birthdays.md.
const stmtSetBirthday = db.prepare(`
  INSERT INTO birthdays (chat_id, user_id, birth_date)
  VALUES (?, ?, ?)
  ON CONFLICT (chat_id, user_id) DO UPDATE SET
    birth_date = excluded.birth_date,
    active     = 1
`);

// `/birthday off` clears the flag, not the row — the only reason `active` exists. A DELETE takes
// `greeted_on` with it, so off-then-same-date-again came back with no memory of the greeting.
const stmtClearBirthday = db.prepare(`
  UPDATE birthdays SET active = 0 WHERE chat_id = ? AND user_id = ?
`);

const stmtGetBirthday = db.prepare(`
  SELECT user_id, birth_date FROM birthdays WHERE chat_id = ? AND user_id = ? AND active = 1
`);

// Two placeholders because 29 February is greeted on the 28th; a day with no stand-in passes its
// value twice. The JOIN supplies the name, so an untracked member simply isn't greeted.
const stmtGetDueBirthdays = db.prepare(`
  SELECT b.chat_id, b.user_id, b.birth_date,
         m.username, m.first_name, m.last_name
  FROM birthdays b
  JOIN members m ON m.chat_id = b.chat_id AND m.user_id = b.user_id
  WHERE b.active = 1
    AND substr(b.birth_date, 6) IN (?, ?)
    AND (b.greeted_on IS NULL OR b.greeted_on <> ?)
`);

const stmtMarkBirthdayGreeted = db.prepare(`
  UPDATE birthdays SET greeted_on = ? WHERE chat_id = ? AND user_id = ?
`);

export function setBirthday(chatId: ChatId, userId: number, birthDate: string): void {
  stmtSetBirthday.run(String(chatId), userId, birthDate);
}

export function clearBirthday(chatId: ChatId, userId: number): void {
  stmtClearBirthday.run(String(chatId), userId);
}

export function getBirthday(chatId: ChatId, userId: number): BirthdayRow | null {
  return oneRow<BirthdayRow>(stmtGetBirthday, String(chatId), userId) ?? null;
}

// Everyone due on `today`, across every chat — the sweep is a scheduler job, not a per-chat one.
export function getDueBirthdays(monthDays: [string, string], today: string): DueBirthdayRow[] {
  return allRows<DueBirthdayRow>(stmtGetDueBirthdays, monthDays[0], monthDays[1], today);
}

// Written only after the send lands, so a failure retries on the next tick.
export function markBirthdayGreeted(chatId: ChatId, userId: number, today: string): void {
  stmtMarkBirthdayGreeted.run(today, String(chatId), userId);
}

const stmtGetFaceitChats = db.prepare(`SELECT DISTINCT chat_id FROM members WHERE faceit_player_id IS NOT NULL`);

export function getAllFaceitChats(): string[] {
  return allRows<{ chat_id: string }>(stmtGetFaceitChats).map(r => r.chat_id);
}

export function deleteEventData(chatId: ChatId, messageId: number): void {
  const cid = String(chatId);
  transaction(() => {
    stmtDeleteEvent.run(cid, messageId);
    stmtDeleteRsvps.run(cid, messageId);
    stmtDeleteReminder.run(cid, messageId);
    stmtDeleteUnpin.run(cid, messageId);
  });
}
