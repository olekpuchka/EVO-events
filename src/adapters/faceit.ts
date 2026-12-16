// Decisions: docs/faceit.md — read before changing this file.

import type {
  FaceitPlayer,
  FaceitSearchItem,
  FaceitHistoryItem,
  FaceitMatchStats,
  FaceitMatchDetails,
  FaceitScoreboard,
  ScoreboardLine,
} from "../types.ts";

import { Session, ClientIdentifier, initTLS } from "node-tls-client";
import { FACEIT_API_KEY, FACEIT_COOKIE, TLS_CONCURRENCY } from "../config.ts";

const BASE = "https://open.faceit.com/data/v4";

// Public scoreboard URL for a match room.
export const matchRoomUrl = (matchId: string): string =>
  `https://www.faceit.com/en/cs2/room/${encodeURIComponent(matchId)}/scoreboard`;

function authHeader(): Record<string, string> {
  return { Authorization: `Bearer ${FACEIT_API_KEY}` };
}

const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));

// Per attempt, body included — undici's own default is ~5 min, and one hung call stalls every chat's poll.
const TIMEOUT_MS = 10_000;

async function faceitGet<T>(url: string, { retries = 2 }: { retries?: number } = {}): Promise<T | null> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: authHeader(), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 404) return null;
    if (res.ok) return (await res.json()) as T;
    // Retry rate-limits and transient server errors with backoff; without it, one 429 on a
    // history or stats call pushes that match back a whole poll interval.
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const retryAfter = Number(res.headers.get("Retry-After"));
      // Cap the honored Retry-After so a large value can't stall the whole poll.
      await sleep(retryAfter > 0 ? Math.min(retryAfter * 1000, 5000) : 300 * 2 ** attempt);
      continue;
    }
    throw new Error(`FACEIT ${res.status}`);
  }
}

export function getPlayer(nickname: string): Promise<FaceitPlayer | null> {
  return faceitGet<FaceitPlayer>(`${BASE}/players?nickname=${encodeURIComponent(nickname)}`);
}

// Fuzzy, case-insensitive nickname search — turns a failed exact /players lookup into suggestions
// instead of a dead end. No retries: "not found" is already decided, so backoff is just dead air.
export async function searchPlayers(nickname: string, limit = 5): Promise<FaceitSearchItem[]> {
  const data = await faceitGet<{ items?: FaceitSearchItem[] }>(
    `${BASE}/search/players?nickname=${encodeURIComponent(nickname)}&game=cs2&offset=0&limit=${limit}`,
    { retries: 0 }
  );
  return data?.items ?? [];
}

// No retries, for `/faceit`: backoff would be dead air for someone watching.
export function getPlayerById(playerId: string): Promise<FaceitPlayer | null> {
  return faceitGet<FaceitPlayer>(`${BASE}/players/${encodeURIComponent(playerId)}`, { retries: 0 });
}

export async function getRecentMatches(playerId: string, limit = 5): Promise<FaceitHistoryItem[]> {
  const data = await faceitGet<{ items?: FaceitHistoryItem[] }>(
    `${BASE}/players/${encodeURIComponent(playerId)}/history?game=cs2&limit=${limit}`
  );
  return data?.items ?? [];
}

// Every match a player started since `from` (unix seconds), paged at the API's maximum of 100.
// Capped at 20 pages, in case the API ever returns full pages past the end.
export async function getMatchesSince(playerId: string, from: number): Promise<FaceitHistoryItem[]> {
  const all: FaceitHistoryItem[] = [];
  for (let offset = 0; offset < 2000; offset += 100) {
    const data = await faceitGet<{ items?: FaceitHistoryItem[] }>(
      `${BASE}/players/${encodeURIComponent(playerId)}/history?game=cs2&from=${from}&offset=${offset}&limit=100`
    );
    const items = data?.items ?? [];
    all.push(...items);
    if (items.length < 100) break;
  }
  return all;
}

export function getMatchStats(matchId: string): Promise<FaceitMatchStats | null> {
  return faceitGet<FaceitMatchStats>(`${BASE}/matches/${encodeURIComponent(matchId)}/stats`);
}

export function getMatchDetails(matchId: string): Promise<FaceitMatchDetails | null> {
  return faceitGet<FaceitMatchDetails>(`${BASE}/matches/${encodeURIComponent(matchId)}`);
}

// Beyond any avatar FACEIT serves; the largest seen was ~250 KB at 1080×1080.
const AVATAR_MAX_BYTES = 2_000_000;

// A player's avatar bytes for the card, or null on any failure; the renderer checks the format.
export async function getAvatar(url: string | null): Promise<Uint8Array | null> {
  if (!url?.startsWith("https://")) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // Read in chunks and stop past the cap: content-length may be absent, and the bot has 250 MB.
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body ?? []) {
      size += chunk.length;
      if (size > AVATAR_MAX_BYTES) throw new Error(`over ${AVATAR_MAX_BYTES} B`);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } catch (err) {
    console.error("[faceit] avatar fetch failed:", (err as Error).message);
    return null;
  }
}

// faceit.com's own API, for what the open one lacks. Cloudflare admits a current Chrome fingerprint
// with navigation headers — see **Rating and swing** in docs/faceit.md.
export const CHROME = 154;

// Chromium's GetGreasedUserAgentBrandVersion: the GREASE brand and the brands' order follow the major version.
function secChUa(major: number): string {
  const c = [" ", "(", ":", "-", ".", "/", ")", ";", "=", "?", "_"];
  const brands = [
    `"Not${c[major % 11]}A${c[(major + 1) % 11]}Brand";v="${["8", "99", "24"][major % 3]}"`,
    `"Chromium";v="${major}"`,
    `"Google Chrome";v="${major}"`,
  ];
  const order = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]][major % 6]!;
  const out: string[] = [];
  order.forEach((at, i) => (out[at] = brands[i]!));
  return out.join(", ");
}

const SITE_HEADERS = {
  "cache-control": "no-cache",
  pragma: "no-cache",
  "sec-ch-ua": secChUa(CHROME),
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
  "upgrade-insecure-requests": "1",
  "user-agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME}.0.0.0 Safari/537.36`,
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
  "sec-fetch-site": "none",
  "sec-fetch-mode": "navigate",
  "sec-fetch-user": "?1",
  "sec-fetch-dest": "document",
  "accept-encoding": "gzip, deflate, br, zstd",
  "accept-language": "uk-UA,uk;q=0.9,en-US;q=0.8,en;q=0.7",
  priority: "u=0, i",
};

// The library hands header values back as arrays.
const firstHeader = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

// Loaded on first use; a library that won't load or download throws, and the next poll tries again.
// Capped at half the threadpool: each request holds a pool thread DNS needs too.
let tls: Promise<void> | null = null;
function tlsReady(): Promise<void> {
  tls ??= initTLS({ concurrency: TLS_CONCURRENCY }).catch(err => { tls = null; throw err; });
  return tls;
}

function newSession(headers: Record<string, string>): Session {
  return new Session({
    // The pinned Go build must know it too: on a name it doesn't, it falls back silently.
    clientIdentifier: ClientIdentifier[`chrome_${CHROME}`],
    timeout: TIMEOUT_MS,
    headers,
    headerOrder: Object.keys(headers),
  });
}

let anonymous: Session | null = null;
async function siteSession(): Promise<Session> {
  await tlsReady();
  return anonymous ??= newSession(SITE_HEADERS);
}

// Cloudflare's "Just a moment..." page rather than an answer from faceit.com.
export class ChallengeError extends Error {}

// After an anonymous challenge every board fails at once for the rest of the poll: the verdict is on the
// IP, and asking again only spends the limit. The poll clears it as it starts, so each poll asks afresh.
let challenged = false;
export const clearChallenge = (): void => { challenged = false; };

// A 200 whose board faceit.com hasn't filled in yet; it fills in later, unlike err_f0.
export class ScoreboardNotReadyError extends Error {}

type SiteResponse = Awaited<ReturnType<Session["get"]>>;

// One GET, waiting out up to three 429s — the limit is 5 per 30s per IP. A challenge throws.
async function siteGet(get: () => Promise<SiteResponse>): Promise<SiteResponse> {
  let res = await get();
  for (let retry = 0; res.status === 429 && retry < 3; retry++) {
    const wait = Number(firstHeader(res.headers["Ratelimit-Retry-After"])) || 10;
    await sleep(Math.min(wait + 1, 30) * 1000);
    res = await get();
  }
  if (firstHeader(res.headers["Cf-Mitigated"]) === "challenge" || res.body.includes("<title>Just a moment")) {
    throw new ChallengeError(`faceit.com ${res.status}: Cloudflare challenge`);
  }
  return res;
}

// Chrome sends the cookie between accept-language and priority; the header order is part of the fingerprint.
const { priority, ...headersBeforePriority } = SITE_HEADERS;
const SIGNED_IN_HEADERS = { ...headersBeforePriority, cookie: `__Host-FaceitGatewayAuthorization=${FACEIT_COOKIE}`, priority };

// The env var is read once, so a rejected token stays dead until a restart: tried, and logged, once.
let cookieRejected = false;
// The last refusal logged; a new kind logs again, and a signed-in read clears it.
let lastRefusal = "";

// A session per request, 429 retries included: a jar would replay a rotated token beside ours, and
// the anonymous session must never carry a signed-in cookie.
async function oneShotGet(url: string): Promise<SiteResponse> {
  await tlsReady();
  const session = newSession(SIGNED_IN_HEADERS);
  try {
    return await session.get(url);
  } finally {
    await session.close().catch(() => {});
  }
}

// The `error` code of an OAuth-style JSON body (`{"error":"invalid_token",…}`), or undefined.
function oauthError(body: string): unknown {
  try { return (JSON.parse(body) as { error?: unknown }).error; } catch { return undefined; }
}

// Why the signed-in request gave no board; `kind` is what the log dedupes on, `detail` what it shows.
interface Refusal { kind: string; detail: string }

// The board, a Refusal to ask anonymously instead, or null once the token is dead. A 429 or status 0
// throws: the anonymous request shares the IP's limit and network, and would only fail the same way.
async function signedInGet(url: string): Promise<SiteResponse | Refusal | null> {
  let res: SiteResponse;
  try {
    res = await siteGet(() => oneShotGet(url));
  } catch (err) {
    // Transport errors arrive as status 0, so anything else thrown — the library not loading — is ours.
    if (!(err instanceof ChallengeError)) throw err;
    return { kind: "challenge", detail: err.message };
  }
  if ((res.status === 400 || res.status === 401) && oauthError(res.body) === "invalid_token") {
    // Polls of several chats can be in flight at once; the first to see it logs it.
    if (!cookieRejected) console.error(`[faceit] FACEIT_COOKIE rejected (${res.status} invalid_token): the login expired or was logged out — copy a fresh __Host-FaceitGatewayAuthorization from a signed-in browser and restart`);
    cookieRejected = true;
    return null;
  }
  if (res.status === 429 || res.status === 0) throw new Error(`faceit.com ${res.status}: with FACEIT_COOKIE: ${res.body.slice(0, 160)}`);
  if (res.status === 200) return res;
  // err_f0 is its own kind, so a restricted account's 403 still logs after it; a body can carry ids.
  return { kind: `${res.status}${res.body.includes("err_f0") ? " err_f0" : ""}`, detail: `${res.status} ${res.body.slice(0, 80)}` };
}

// Rating, swing, KAST and match-time Elo by player id, first map only — the open API's stats read only
// rounds[0] too. Signed in when FACEIT_COOKIE is usable; anonymous otherwise, or when that is refused.
export async function getMatchScoreboard(matchId: string): Promise<Map<string, ScoreboardLine>> {
  if (challenged) throw new ChallengeError("faceit.com: Cloudflare challenge, paused for this poll");
  const url = `https://www.faceit.com/api/statistics/v1/cs2/matches/${encodeURIComponent(matchId)}/match-rounds/1/scoreboard-summary`;
  const signedIn = FACEIT_COOKIE && !cookieRejected ? await signedInGet(url) : null;
  let res: SiteResponse;
  if (signedIn && "status" in signedIn) {
    lastRefusal = "";
    res = signedIn;
  } else {
    if (signedIn) {
      if (signedIn.kind !== lastRefusal) console.error(`[faceit] scoreboard refused with FACEIT_COOKIE (${signedIn.detail}), asking anonymously`);
      lastRefusal = signedIn.kind;
    }
    const session = await siteSession();
    res = await siteGet(() => session.get(url)).catch(err => {
      if (err instanceof ChallengeError) challenged = true;
      throw err;
    });
    // Status 0 is the library's own transport error, and its reason is only in the body.
    if (res.status !== 200) {
      // The cookie is named only where it could have helped: after a refusal, or on a withheld board.
      const via = signedIn ? `, after FACEIT_COOKIE got ${signedIn.detail}`
        : res.body.includes("err_f0") ? `, FACEIT_COOKIE ${cookieRejected ? "rejected — set a fresh one and restart" : "not set"}` : "";
      throw new Error(`faceit.com ${res.status}: anonymously${via}: ${res.body.slice(0, 160)}`);
    }
  }
  const data = await res.json<FaceitScoreboard>();
  const lines = new Map<string, ScoreboardLine>();
  // Which shape a still-computing board takes is unknown, so a missing teams array counts as not ready too.
  const teams = data.payload?.cs2?.teams ?? [];
  if (!teams.some(t => t.players?.length)) throw new ScoreboardNotReadyError("faceit.com 200: scoreboard has no players");
  for (const team of teams) {
    for (const p of team.players ?? []) {
      const rating = p.stats?.faceit_rating, swing = p.stats?.faceit_rating_swing;
      if (typeof rating !== "number" || typeof swing !== "number") continue;
      // `elo` is from before the match, so after it is the sum.
      const elo = typeof p.elo === "number" && typeof p.elo_delta === "number"
        ? { after: p.elo + p.elo_delta, change: p.elo_delta }
        : null;
      const kast = typeof p.stats?.kast === "number" ? p.stats.kast : null;
      lines.set(p.player_id, { rating, swing, kast, elo });
    }
  }
  // Players listed but nobody rated is the other shape of a board still being computed.
  if (!lines.size) throw new ScoreboardNotReadyError("faceit.com 200: no player rated yet");
  return lines;
}
