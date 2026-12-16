import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMatchResult } from "../src/handlers/match-result.ts";
import { ChallengeError, ScoreboardNotReadyError } from "../src/adapters/faceit.ts";
import type { FaceitMatchStats, FaceitMatchDetails, FaceitStatPlayer, ScoreboardLine } from "../src/types.ts";

const FIVE = [1, 2, 3, 4, 5];

const player = (id: string, adr = "80"): FaceitStatPlayer =>
  ({ player_id: id, nickname: id.toUpperCase(), player_stats: { Kills: "20", Deaths: "15", Assists: "5", ADR: adr } });

// Five a side: a1–a5 against b1–b5, team A winning 13–10 unless told otherwise.
function match(aWon = true): FaceitMatchStats {
  const side = (p: string, won: boolean, score: string) => ({
    players: FIVE.map(n => player(`${p}${n}`, String(100 - n))),
    team_stats: { "Team Win": won ? "1" : "0", "Final Score": score },
  });
  return { rounds: [{ round_stats: { Map: "de_mirage" }, teams: [side("a", aWon, aWon ? "13" : "10"), side("b", !aWon, aWon ? "10" : "13")] }] };
}

const details: FaceitMatchDetails = {
  teams: {
    faction1: { roster: FIVE.map(n => ({ player_id: `a${n}`, avatar: `https://cdn/a${n}.jpg` })) },
    faction2: { roster: FIVE.map(n => ({ player_id: `b${n}`, avatar: "" })) },
  },
};

const line = (rating: number, after: number | null = 2000): ScoreboardLine =>
  ({ rating, swing: 0.01, kast: 0.75, elo: after === null ? null : { after, change: 20 } });

// Everyone rated 1.00 at 2000 Elo; a player set to undefined is missing from the board.
function board(over: Record<string, ScoreboardLine | undefined> = {}): Map<string, ScoreboardLine> {
  const lines = new Map<string, ScoreboardLine>(["a", "b"].flatMap(p => FIVE.map(n => [`${p}${n}`, line(1)])));
  for (const [id, l] of Object.entries(over)) l ? lines.set(id, l) : lines.delete(id);
  return lines;
}

// Fakes for the two fetches, counting the calls.
function faceit(b: Map<string, ScoreboardLine> | Error = board(), d: FaceitMatchDetails | null = details) {
  const calls = { details: 0, scoreboard: 0 };
  return {
    calls,
    fake: {
      getMatchDetails: async () => { calls.details++; return d; },
      getMatchScoreboard: async () => { calls.scoreboard++; if (b instanceof Error) throw b; return b; },
    },
  };
}

const build = (ids: string[], f = faceit(), stats = match()) => buildMatchResult(stats, new Set(ids), "m1", f.fake);

test("a solo game is not posted, and costs no request", async () => {
  const f = faceit();
  assert.equal(await build(["a1"], f), null);
  assert.deepEqual(f.calls, { details: 0, scoreboard: 0 });
});

test("two of us on opposite sides is two solo games", async () => {
  assert.equal(await build(["a1", "b1"]), null);
});

test("our team is the side with the most of us", async () => {
  const result = await build(["a1", "a2", "b1"]);
  assert.ok(result);
  assert.deepEqual(result.rows.map(r => r.nickname).sort(), ["A1", "A2"]);
  assert.equal(result.won, true);
  assert.equal(result.ourScore, "13");
  assert.equal(result.mapId, "de_mirage");
  assert.equal(result.rows[0].avatar, "https://cdn/a1.jpg");
});

test("a lone member on the first-listed side doesn't take it", async () => {
  const result = await build(["a1", "b1", "b2"]);
  assert.deepEqual(result?.rows.map(r => r.nickname).sort(), ["B1", "B2"]);
  assert.equal(result?.won, false);
});

test("no match details means no post", async () => {
  assert.equal(await build(["a1", "a2"], faceit(board(), null)), null);
});

test("on a win, the MVP is the top unrounded rating across the whole team", async () => {
  // 1.2842 and 1.2834 both print as 1.28; only the higher one is the MVP.
  const result = await build(["a1", "a2"], faceit(board({ a1: line(1.2834), a2: line(1.2842) })));
  assert.deepEqual(result?.rows.map(r => [r.nickname, r.rating, r.mvp]), [["A2", 1.28, true], ["A1", 1.28, false]]);
});

test("no star when a non-member tops our team, or on a loss", async () => {
  const random = await build(["a1", "a2"], faceit(board({ a3: line(2.1) })));
  assert.ok(random?.rows.every(r => !r.mvp));
  const loss = await build(["a1", "a2"], faceit(board({ a1: line(1.9) })), match(false));
  assert.ok(loss?.rows.every(r => !r.mvp));
});

test("anyone unrated on our team: no star, and the problem names them", async () => {
  const result = await build(["a1", "a2"], faceit(board({ a1: line(1.9), a4: undefined })));
  assert.ok(result?.rows.every(r => !r.mvp));
  assert.match(result?.scoreboardProblem ?? "", /A4/);
});

test("team Elo averages Elo after the match, leaving out players with no change", async () => {
  const result = await build(["a1", "a2"], faceit(board({ a1: line(1, 2100), a2: line(1, null), b1: line(1, 1900) })));
  // A: (2100 + 2000 × 3) / 4; B: (1900 + 2000 × 4) / 5.
  assert.deepEqual(result?.elo, { ours: 2025, theirs: 1980 });
});

test("a player missing from the board drops the Elo pair", async () => {
  const result = await build(["a1", "a2"], faceit(board({ b3: undefined })));
  assert.equal(result?.elo, null);
});

test("a board still being computed posts nothing yet, and says so", async () => {
  const result = await build(["a1", "a2"], faceit(new ScoreboardNotReadyError("no players yet")));
  assert.equal(result?.scoreboardPending, true);
  assert.ok(result?.rows.every(r => r.rating === null && !r.mvp));
  assert.equal(result?.elo, null);
});

test("a Cloudflare challenge fails the whole post", async () => {
  await assert.rejects(build(["a1", "a2"], faceit(new ChallengeError("Just a moment..."))), ChallengeError);
});

test("ratings for /shitters cover both sides, squad by each player's own team", async () => {
  const result = await build(["a1", "a2", "b1"]);
  assert.deepEqual(
    result?.ratings.map(r => [r.playerId, r.squad]).sort(),
    [["a1", true], ["a2", true], ["b1", false]],
  );
});
