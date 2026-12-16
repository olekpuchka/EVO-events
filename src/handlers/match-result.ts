// Decisions: docs/faceit.md — read before changing this file.

// Finished FACEIT match → the MatchResult both renderers draw. Apart from results.ts because it
// imports no database, so scripts/card-preview.ts can build a real match through it.

import { getMatchDetails, getMatchScoreboard, ChallengeError, ScoreboardNotReadyError } from "../adapters/faceit.ts";
import type { FaceitMatchStats, FaceitStatPlayer, FaceitTeam, ResultRow, MatchResult, RatedRow, ScoreboardLine } from "../types.ts";

// A match posts only if this many of us were on our team.
export const MIN_PLAYERS = 2;

// A board faceit.com is still filling in is waited on this long after the match: by the post, and for /shitters.
export const PENDING_SECONDS = 60 * 60;

// Rounded to 2 places; toFixed alone takes 1.005 to "1.00".
const round2 = (n: number): number => Math.round(Number((n * 100).toPrecision(12))) / 100;

// Who counts as us on a team — the one rule behind our side, the post's gate and the squad flag.
const linkedPlayers = (team: FaceitTeam, ids: Set<string>): FaceitStatPlayer[] => team.players.filter(p => ids.has(p.player_id));

// Every linked player's rating on the board, either side, squad by the post's rule per team; `linked`
// counts them all, so fewer rows than that means someone is unrated.
export function linkedRatings(stats: FaceitMatchStats, ids: Set<string>, board: Map<string, ScoreboardLine> | null): { rows: RatedRow[]; linked: number } {
  const ours = (stats.rounds?.[0]?.teams ?? []).flatMap(team => {
    const linked = linkedPlayers(team, ids);
    return linked.map(p => ({ p, squad: linked.length >= MIN_PLAYERS }));
  });
  const rows = ours.flatMap(({ p, squad }) => {
    const line = board?.get(p.player_id);
    return line ? [{ playerId: p.player_id, nickname: p.nickname, rating: round2(line.rating), squad }] : [];
  });
  return { rows, linked: ours.length };
}

// What buildMatchResult fetches; the tests pass fakes, everything else the real ones.
const FACEIT = { getMatchDetails, getMatchScoreboard };

export async function buildMatchResult(
  stats: FaceitMatchStats,
  registeredIds: Set<string>,
  matchId: string,
  faceit: typeof FACEIT = FACEIT
): Promise<MatchResult | null> {
  const round = stats.rounds?.[0];
  if (!round) return null;
  // Ours is the side with the most of us, so a lone member on the other side can't take it.
  const [mine, other] = (round.teams ?? []).map(team => ({ team, linked: linkedPlayers(team, registeredIds) }))
    .sort((a, b) => b.linked.length - a.linked.length);
  if (!mine?.linked.length) return null;
  const ourTeam = mine.team, theirTeam = other?.team ?? null;
  const registered = mine.linked;

  const theirScore = theirTeam?.team_stats?.["Final Score"] ?? "?";

  const won = ourTeam.team_stats?.["Team Win"] === "1";
  const ourScore = ourTeam.team_stats?.["Final Score"] ?? "?";

  // Counted from the stats: a failed history call would undercount. Gated before the details and
  // scoreboard fetches; a solo game's one scoreboard request is recordRatings', for /shitters.
  if (registered.length < MIN_PLAYERS) return null;

  // Details (roster avatars) only for a match that will post; unavailable, it is never posted.
  const matchDetails = await faceit.getMatchDetails(matchId);
  if (!matchDetails) return null;

  // Best-effort: a failed scoreboard drops Rating and Elo and is reported, not thrown; a challenge is rethrown.
  let scoreboardProblem: string | undefined;
  let scoreboardPending = false;
  const board = await faceit.getMatchScoreboard(matchId).catch(err => {
    if (err instanceof ChallengeError) throw err;
    scoreboardProblem = (err as Error).message;
    scoreboardPending = err instanceof ScoreboardNotReadyError;
    return null;
  });
  // A fresh match can answer 200 before faceit.com has worked out its figures; the MVP needs our whole team's.
  const unrated = board ? ourTeam.players.filter(p => !board.has(p.player_id)) : [];
  if (unrated.length) scoreboardProblem = `faceit.com 200: no rating for ${unrated.map(p => p.nickname).join(", ")}`;

  // Display rows, by rating desc. Unrated players sink; ADR breaks ties, and orders all when unrated.
  const ratingOf = (p: FaceitStatPlayer): number => board?.get(p.player_id)?.rating ?? -Infinity;
  const adrOf = (p: FaceitStatPlayer): number => Number(p.player_stats?.ADR) || 0;
  const byRating = (a: FaceitStatPlayer, b: FaceitStatPlayer): number => ratingOf(b) - ratingOf(a) || adrOf(b) - adrOf(a);
  // One MVP, judged unrounded on the full team: a non-member topping it, or anyone unrated, means no star.
  const allRated = ourTeam.players.every(p => board?.has(p.player_id));
  const mvpId = won && allRated ? [...ourTeam.players].sort(byRating)[0]?.player_id : undefined;
  // Matched on our team's members, not any of us: a lone member on the other side would pick theirs.
  const ourIds = new Set(registered.map(p => p.player_id));
  const ourFaction = Object.values(matchDetails.teams ?? {}).find(f => f.roster?.some(p => ourIds.has(p.player_id)));
  const avatarOf = new Map(ourFaction?.roster?.map(p => [p.player_id, p.avatar || null]));
  const resultRows: ResultRow[] = registered
    .sort(byRating)
    .map(p => {
      const s = p.player_stats ?? {};
      const r = board?.get(p.player_id);
      return {
        nickname: p.nickname,
        kda: `${s.Kills ?? "?"}/${s.Deaths ?? "?"}/${s.Assists ?? "?"}`,
        adr: s.ADR ?? "?",
        rating: r ? round2(r.rating) : null,
        swing: r ? round2(r.swing * 100) : null,
        kast: r?.kast != null ? Math.round(r.kast * 100) : null,
        eloAfter: r?.elo?.after ?? null,
        eloChange: r?.elo?.change ?? null,
        mvp: p.player_id === mvpId,
        avatar: avatarOf.get(p.player_id) ?? null,
      };
    });

  const mapId = round.round_stats?.Map || null;

  // Each team's average Elo after the match, as faceit.com's scoreboard shows it: a listed player without a change
  // is left out; one missing from the board (not rated yet) drops the pair rather than skew it.
  const teamElo = (players: FaceitStatPlayer[] = []): number | null => {
    const lines = players.map(p => board?.get(p.player_id));
    if (lines.includes(undefined)) return null;
    const after = lines.flatMap(l => l?.elo ? [l.elo.after] : []);
    return after.length ? Math.round(after.reduce((a, b) => a + b) / after.length) : null;
  };
  const ours = teamElo(ourTeam.players), theirs = teamElo(theirTeam?.players);
  const elo = ours !== null && theirs !== null ? { ours, theirs } : null;

  const ratings = linkedRatings(stats, registeredIds, board).rows;
  return { won, ourScore, theirScore, elo, mapId, matchId, rows: resultRows, ratings, scoreboardProblem, scoreboardPending };
}
