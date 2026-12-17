// Decisions: docs/shitters.md — read before changing this file.

// /shitters: who rated at the poop badge's level this FACEIT season, solo games included. Ratings are
// stored as matches finish, and a season that began before this shipped is filled in once from history.

import { InputFile, type Api, type CommandContext, type Context } from "grammy";
import { renderBoard } from "../adapters/card.ts";
import { getFaceitMembers, getSeasonTally, hasMatchRatings, hasPostedMatch, hasSeasonBackfill, markSeasonBackfilled, saveMatchRatings } from "../adapters/db.ts";
import { getMatchesSince, getMatchStats, getMatchScoreboard, ChallengeError } from "../adapters/faceit.ts";
import { linkedRatings, PENDING_SECONDS } from "./match-result.ts";
import { deleteTrigger, groupOnly } from "./guards.ts";
import { POOP_MAX, formatRating } from "../view/card.ts";
import { t } from "../view/i18n.ts";
import type { FaceitMatchStats } from "../types.ts";

// The current FACEIT season: 9 December 2026, 13:00 CET. Bump both at the next season.
const SEASON = { name: "10", start: Date.UTC(2026, 11, 9, 12) / 1000 };

// Full passes a backfill may fail a scoreboard in before it settles for what it has.
const BACKFILL_TRIES = 3;
// Matches fetched per poll, one every BACKFILL_GAP_MS: faceit.com allows five boards per 30s.
const BACKFILL_BATCH = 15;
const BACKFILL_GAP_MS = 6_000;
// Per chat and season: passes done, matches left part-saved (hasMatchRatings alone would skip them),
// and the pass under way — its match list, read once, and how far through it. In memory: a restart starts over.
type Pass = { matches: [string, number][]; next: number; historyFailed: number; allFailed: boolean };
const backfills = new Map<string, { tries: number; failed: Set<string>; pass: Pass | null }>();

// Every linked member's rating in a finished match, solo or not, either side. False until the board
// reads in full; a challenge throws, so the caller retries.
export async function recordRatings(
  chatId: number | string, stats: FaceitMatchStats, registeredIds: Set<string>, matchId: string, finishedAt: number,
): Promise<boolean> {
  if (!linkedRatings(stats, registeredIds, null).linked) return true;
  try {
    const { rows, linked } = linkedRatings(stats, registeredIds, await getMatchScoreboard(matchId));
    saveMatchRatings(chatId, matchId, finishedAt, rows);
    return rows.length === linked;
  } catch (err) {
    if (err instanceof ChallengeError) throw err;
    console.log(`[shitters] no ratings for ${matchId} yet:`, (err as Error).message);
    return false;
  }
}

// Every finished season match of a linked member, less those the poll still owns; histories that failed are counted.
async function startPass(chatId: number | string, playerIds: Set<string>): Promise<Pass> {
  const now = Math.floor(Date.now() / 1000);
  const histories = await Promise.allSettled([...playerIds].map(id => getMatchesSince(id, SEASON.start)));
  const finished = new Map<string, number>();
  let historyFailed = 0;
  for (const history of histories) {
    if (history.status === "rejected") {
      historyFailed++;
      console.log("[shitters] no history:", (history.reason as Error).message);
      continue;
    }
    for (const match of history.value) {
      const pollOwns = match.finished_at >= now - PENDING_SECONDS && !hasPostedMatch(chatId, match.match_id);
      if (match.status === "finished" && !pollOwns) finished.set(match.match_id, match.finished_at);
    }
  }
  return { matches: [...finished], next: 0, historyFailed, allFailed: historyFailed === playerIds.size };
}

// Once per chat and season: every match a linked member finished since the season began, BACKFILL_BATCH a poll.
export async function backfillSeason(chatId: number | string): Promise<void> {
  if (hasSeasonBackfill(chatId, SEASON.name)) return;
  const members = getFaceitMembers(chatId);
  if (!members.length) return;
  const registeredIds = new Set(members.map(m => m.faceit_player_id));

  const key = `${chatId}:${SEASON.name}`;
  const state = backfills.get(key) ?? { tries: 0, failed: new Set<string>(), pass: null };
  backfills.set(key, state);
  const pass = state.pass ??= await startPass(chatId, registeredIds);

  let budget = BACKFILL_BATCH;
  for (; pass.next < pass.matches.length; pass.next++) {
    const [matchId, finishedAt] = pass.matches[pass.next]!;
    if (hasMatchRatings(chatId, matchId) && !state.failed.has(matchId)) continue;
    if (budget === 0) {
      console.log(`[shitters] season ${SEASON.name} backfill: ${pass.next}/${pass.matches.length} matches, more next poll`);
      return;
    }
    budget--;
    // Before the first too: the poll may have just spent the limit.
    await new Promise(r => setTimeout(r, BACKFILL_GAP_MS));
    let ok = false;
    try {
      const stats = await getMatchStats(matchId);
      // No stats for a match over an hour old means it was voided: nothing to record.
      ok = !stats || await recordRatings(chatId, stats, registeredIds, matchId, finishedAt);
    } catch (err) {
      // `next` hasn't moved, so the next poll fetches this match again.
      if (err instanceof ChallengeError) throw err;
      console.log(`[shitters] no stats for ${matchId}:`, (err as Error).message);
    }
    if (ok) state.failed.delete(matchId);
    else state.failed.add(matchId);
  }

  // A match no history lists any more can't be retried; a failed history forces another pass anyway.
  const listed = new Set(pass.matches.map(([id]) => id));
  for (const id of state.failed) if (!listed.has(id)) state.failed.delete(id);
  // Every history failing is the API down, not one member: such a pass doesn't count toward the cap.
  if (!pass.allFailed) state.tries++;
  state.pass = null;
  console.log(`[shitters] season ${SEASON.name} backfill: pass ${state.tries} done, ${state.failed.size} without a full scoreboard, ` +
    `${pass.historyFailed} histories failed`);
  if ((state.failed.size || pass.historyFailed) && state.tries < BACKFILL_TRIES) return;
  markSeasonBackfilled(chatId, SEASON.name);
  backfills.delete(key);
}

// Public, like the card it tallies: a picture, the text board when it can't be drawn.
export const showShitters = groupOnly(async (ctx: CommandContext<Context>) => {
  const thread = ctx.msg.is_topic_message ? ctx.msg.message_thread_id : undefined;
  if (!await postBoard(ctx.api, ctx.chat.id, thread)) await ctx.reply(t("shittersNone", SEASON.name));
  await deleteTrigger(ctx);
});

// Also sent by the poll after a result card that shows a poop. False, sending nothing, when nobody is listed.
export async function postBoard(api: Api, chatId: number | string, thread?: number): Promise<boolean> {
  const rows = getSeasonTally(chatId, SEASON.start, POOP_MAX);
  if (!rows.length) return false;
  const png = await renderBoard(SEASON.name, rows);
  if (png) {
    try {
      await api.sendPhoto(chatId, new InputFile(png, "shitters.png"), { caption: t("shittersCaption"), parse_mode: "HTML", message_thread_id: thread });
      return true;
    } catch (err) {
      console.error("[shitters] photo send failed:", (err as Error).message);
    }
  }
  await api.sendMessage(chatId, t("shittersBoard", SEASON.name, rows, formatRating(POOP_MAX)), { parse_mode: "HTML", message_thread_id: thread });
  return true;
}
