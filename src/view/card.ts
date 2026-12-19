// Decisions: docs/card.md — read before changing this file.

// Match result → the HTML satori renders into the result card, plus its caption; the /shitters board too.
// Only the flexbox subset satori supports: every element with children is `display:flex`.

import { escapeHtml } from "./html.ts";
import { t, seasonPoops } from "./i18n.ts";
import type { EloPair, MatchResult, ResultRow, SeasonTallyRow } from "../types.ts";

export const CARD_WIDTH = 800;

// The map is a banner with the score across it, not a photo: the table is what people read.
const MAP_HEIGHT = 190;

// The banner and the table sit this far in from the card's edge, inside a border this wide.
const INSET = 16, EDGE = 1;

// The renderer draws the card at this scale; a bundled map is cut to exactly MAP_PX, so it draws 1:1.
export const ZOOM = 2;
export const MAP_PX = { width: (CARD_WIDTH - 2 * (INSET + EDGE)) * ZOOM, height: (MAP_HEIGHT - 2 * EDGE) * ZOOM };

// The map's and each row's avatar `src` in the markup; the renderer swaps the image bytes in after parsing.
export const MAP_SRC = "map";
export const avatarSrc = (row: number): string => `avatar${row}`;

// Whether the renderer has the image for a `src`; without it the map band goes plain and an avatar becomes a letter.
export type HasImage = (src: string) => boolean;

// FACEIT's neutral greys and orange, not a blue-grey: the card should read as their scoreboard.
export const COLOR = {
  bg: "#121212", text: "#f1f1f1", muted: "#a7a7a7", panel: "#121212", side: "#1d1d1d",
  strip: "#242424",
  line: "#2a2a2a", accent: "#ff5500", up: "#6ade43", down: "#ff2727",
  poop: "#9a6236", tongue: "#ff7a9c",
};

// A body cell: extra style for its box, and what goes in it.
type Cell = { style: string; body: string };
type Column = { head: string; flex: number; cell: (r: ResultRow) => Cell };

// A plain figure, in a colour when it has one.
const plain = (text: string, color = ""): Cell => ({
  style: color ? `;color:${color}` : "",
  body: `<div style="display:flex">${escapeHtml(text)}</div>`,
});

// Rating, Swing and KAST only when faceit.com's scoreboard answered — the same rule as the rich table.
function columns(rated: boolean, kasted: boolean): Column[] {
  return [
    ...(rated ? [
      { head: "Rating", flex: 1, cell: (r: ResultRow): Cell => r.rating === null ? plain("?") : { style: "", body: ratingChip(r.rating) } },
      { head: "Swing", flex: 1.45, cell: (r: ResultRow) =>
        r.swing === null ? plain("?") : plain(formatSwing(r.swing), signColor(r.swing)) },
    ] : []),
    { head: "K/D/A", flex: 1.3, cell: r => plain(r.kda) },
    { head: "ADR", flex: 1, cell: r => plain(r.adr) },
    ...(kasted ? [{ head: "KAST", flex: 1, cell: (r: ResultRow) => plain(r.kast === null ? "?" : formatKast(r.kast)) }] : []),
  ];
}

const PLAYER_FLEX = 2.6;

// The gap splitting the player column from the figures, as FACEIT splits its scoreboard.
const SPLIT = 4;

// The width the columns share: the card less the panel's margin and 1px border either side, and the split.
const TABLE_WIDTH = CARD_WIDTH - 2 * (INSET + EDGE) - SPLIT;
const PLAYER_PADDING = 18;

// Room the nickname has: the player column's share of the table, less its padding. The column is
// wider without Rating and Swing, so this is worked out per table rather than fixed.
const flexOf = (cols: { flex: number }[]): number => cols.reduce((sum, c) => sum + c.flex, 0);
const nickRoom = (cols: { flex: number }[]): number =>
  Math.floor(TABLE_WIDTH * PLAYER_FLEX / (PLAYER_FLEX + flexOf(cols))) - 2 * PLAYER_PADDING;

// A table cell: the player cell starts left with its own padding, a figure is centred.
const cell = (flex: number, first: boolean, extra: string, body: string): string =>
  `<div style="display:flex;align-items:center;justify-content:${first ? "flex-start" : "center"};flex:${flex};` +
  `padding:${first ? `14px ${PLAYER_PADDING}px` : "14px 4px"};${extra}">${body}</div>`;
const HEAD = `font-size:18px;font-weight:700;color:${COLOR.muted};padding-top:13px;padding-bottom:13px`;
const label = (text: string): string => `<div style="display:flex">${escapeHtml(text)}</div>`;

// A row is the tinted player block, the split, then the figures; the rule stops at the split. `tier`
// fades the row in its colours, as a rating tints it.
function line(statFlex: number, player: string, figures: string, ruled: boolean, strip: boolean, tier: string[] | null): string {
  const rule = ruled ? `;border-top:1px solid ${COLOR.line}` : "";
  return `<div style="display:flex">` +
    `<div style="display:flex;flex:${PLAYER_FLEX};background:${strip ? COLOR.strip : COLOR.side}${rowFade(tier, 0.10, 0.066, true)}${rule}">${player}</div>` +
    `<div style="display:flex;width:${SPLIT}px;background:${COLOR.bg}"></div>` +
    `<div style="display:flex;flex:${statFlex};background:${strip ? COLOR.strip : COLOR.panel}${rowFade(tier, 0.066, 0, false)}${rule}">${figures}</div></div>`;
}

// The panel: the header strip, split from the rows by the same gap as the columns, then the rows.
const tableShell = (head: string, body: string): string =>
  `<div style="display:flex;flex-direction:column;margin:${INSET}px;background:${COLOR.panel};border-radius:8px;border:${EDGE}px solid ${tint(COLOR.text, 0.08)};overflow:hidden">` +
  `${head}<div style="display:flex;height:${SPLIT}px;background:${COLOR.bg}"></div>${body}</div>`;

// The avatar circle before the nickname, and the gap after it.
export const AVATAR = 56;
const AVATAR_GAP = 14;

// FACEIT's MVP star: filled, its points rounded by a same-colour stroke.
const STAR = "12,2.8 14.8,8.7 21.2,9.4 16.4,13.8 17.7,20.2 12,17 6.3,20.2 7.6,13.8 2.8,9.4 9.2,8.7";

// Geist Bold's widths in em, by class of nickname character: each class's widest member plus ~4%, so
// the estimate never runs short. W and anything unlisted count as the widest.
const NICK_WIDEST = 1.06;
const NICK_EM: [RegExp, number][] = [
  [/[iIlj]/, 0.35], [/[-rtf1]/, 0.47], [/[_7szyacevuhnoL]/, 0.64], [/[ZTFEJ69Ybdgpqk]/, 0.67],
  [/[x02-58PSXKR]/, 0.72], [/[BUDHAVCGNQO]/, 0.8], [/[wmM]/, 0.95],
];

// A nickname's size: 25px while it fits, shrinking to 15px for a long one; the ellipsis catches the rest.
function nickSize(nick: string, room: number): number {
  const em = [...nick].reduce((w, c) => w + (NICK_EM.find(([re]) => re.test(c))?.[1] ?? NICK_WIDEST), 0);
  return Math.max(15, Math.min(25, Math.floor(room / em)));
}

// A rating's paint: gold from 1.80 as FACEIT's orange-to-yellow, green from 1.30, white from 0.90, red below.
const GOLD = ["#ff7601", "#fcd529"];

function ratingPaint(rating: number): string[] {
  return rating >= 1.8 ? GOLD : rating >= 1.3 ? [COLOR.up] : rating >= 0.9 ? [COLOR.text] : [COLOR.down];
}

// One colour stays a colour; two become a left-to-right gradient.
const paint = (p: string[]): string => p.length === 1 ? p[0]! : `linear-gradient(90deg, ${p.join(", ")})`;

const rgb = (hex: string): number[] => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

// A hex colour at the given opacity, for anything drawn over the map photo.
function tint(hex: string, alpha: number): string {
  return `rgba(${rgb(hex).join(",")},${alpha})`;
}

// A colour mixed solid onto a base: a chip keeps one shade whatever sits behind it.
function blend(hex: string, alpha: number, base: string = COLOR.panel): string {
  const [c, b] = [rgb(hex), rgb(base)];
  return "#" + c.map((v, i) => Math.round(v * alpha + b[i]! * (1 - alpha)).toString(16).padStart(2, "0")).join("");
}

// Every badge a row wears: the MVP star, the poop and the board's crowned poop.
const BADGE = 32;

// The MVP star in a 1.80+ rating's gold, polished: soft shadow, dark rim, bevelled inner edge, gloss.
const [ORANGE, YELLOW] = GOLD as [string, string];
const MVP_BADGE = `<svg width="${BADGE}" height="${BADGE}" viewBox="0 0 24 24"><defs>` +
  `<linearGradient id="fire" x1="0.3" y1="0" x2="0.7" y2="1"><stop offset="0" stop-color="${blend(COLOR.text, 0.45, YELLOW)}"/>` +
  `<stop offset="0.3" stop-color="${YELLOW}"/><stop offset="0.75" stop-color="${blend(ORANGE, 0.5, YELLOW)}"/><stop offset="1" stop-color="${blend(COLOR.bg, 0.12, ORANGE)}"/></linearGradient>` +
  `<linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
  `<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="0.7"/></filter></defs>` +
  `<polygon points="${STAR}" fill="#000" stroke="#000" stroke-width="1.3" stroke-linejoin="round" opacity="0.55" filter="url(#soft)" transform="translate(0.5 0.9)"/>` +
  `<polygon points="${STAR}" fill="url(#fire)" stroke="${blend(COLOR.bg, 0.5, ORANGE)}" stroke-width="1.3" stroke-linejoin="round"/>` +
  `<polygon points="${STAR}" fill="none" stroke="${blend(COLOR.text, 0.8, YELLOW)}" stroke-width="0.5" stroke-linejoin="round" opacity="0.7" transform="translate(12 11.6) scale(0.8) translate(-12 -11.6)"/>` +
  `<path d="M12 4.2L14.2 9.2L19.4 9.8L12 11.8L4.6 9.8L9.8 9.2Z" fill="url(#gloss)" opacity="0.75"/></svg>`;

// Flat like the MVP star: one fill, a dark edge, a light highlight on each tier; knocked out.
const POOP_EDGE = blend(COLOR.bg, 0.6, COLOR.poop), POOP_HI = blend(COLOR.text, 0.3, COLOR.poop);
const POOP_G = `<g fill="${COLOR.poop}" stroke="${POOP_EDGE}" stroke-width="1.6" stroke-linejoin="round">`;
const POOP_TIP = `<path d="M12.6 1.6C15.6 2.6 16.2 5.6 14.6 7.2H9.6C9.4 4.8 11 3.4 12.6 1.6Z"/>`;
// The tiers, face and tongue below the tip; the tip is drawn first so the tiers' edges sit over it.
const poopBody = (tip: boolean): string => POOP_G + (tip ? POOP_TIP : "") +
  `<rect x="5.2" y="6.4" width="13.6" height="7" rx="3.5"/>` +
  `<rect x="1.8" y="11.6" width="20.4" height="10.6" rx="5.3"/></g>` +
  `<path d="M8.2 8.4H12.6M5.2 13.8H7.6" stroke="${POOP_HI}" stroke-width="1.4" stroke-linecap="round"/>` +
  `<path d="M7.2 14.9L10.2 17.9M10.2 14.9L7.2 17.9M13.8 14.9L16.8 17.9M16.8 14.9L13.8 17.9" stroke="${COLOR.bg}" stroke-width="1.7" stroke-linecap="round"/>` +
  `<path d="M9.4 20H14.6" stroke="${POOP_EDGE}" stroke-width="1.4" stroke-linecap="round"/>` +
  `<path d="M12.4 20H14.4V21.4A1 1 0 0 1 12.4 21.4Z" fill="${COLOR.tongue}"/>`;
const poopBadge = (size: number): string => `<svg width="${size}" height="${size}" viewBox="0 0 24 24">${poopBody(true)}</svg>`;

// The board's worst share: the poop wearing a tilted crown in the MVP star's gold. The crown replaces the
// tip and sits on the middle tier; a negative margin lets it rise into the row's padding, keeping the row's height.
const CROWN_TOP = 5;
const CROWN_AT = "translate(12.4 7.6) rotate(-14)";
const CROWNED_BADGE = `<div style="display:flex;margin-top:-${Math.round(BADGE * CROWN_TOP / 24)}px">` +
  `<svg width="${BADGE}" height="${Math.round(BADGE * (24 + CROWN_TOP) / 24)}" viewBox="0 -${CROWN_TOP} 24 ${24 + CROWN_TOP}"><defs>` +
  `<linearGradient id="crown" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${YELLOW}"/><stop offset="1" stop-color="${ORANGE}"/></linearGradient></defs>` +
  poopBody(false) +
  `<g transform="${CROWN_AT}" stroke="${blend(COLOR.bg, 0.5, ORANGE)}" stroke-width="1.1" stroke-linejoin="round">` +
  `<path d="M-6 0.2Q0 2 6 0.2L7 -6.6L3.4 -3.6L0 -8.4L-3.4 -3.6L-7 -6.6Z" fill="url(#crown)"/>` +
  `<circle cx="-7" cy="-7" r="1.2" fill="${YELLOW}"/><circle cx="0" cy="-8.8" r="1.2" fill="${YELLOW}"/><circle cx="7" cy="-7" r="1.2" fill="${YELLOW}"/>` +
  `<circle cx="0" cy="-1.2" r="1.2" fill="${COLOR.down}" stroke-width="0.8"/></g>` +
  `<path d="M-5.6 -1.4Q0 0.2 5.6 -1.4" transform="${CROWN_AT}" fill="none" stroke="${blend(COLOR.text, 0.6, YELLOW)}" stroke-width="0.8" stroke-linecap="round" opacity="0.7"/></svg></div>`;
const LOW_RATING_BADGE = poopBadge(BADGE);

// The board's season total: the poop served on a plate between a fork and a knife.
const SILVER = "#c9cdd3", SILVER_EDGE = blend(COLOR.bg, 0.55, SILVER);
const servedBadge = (size: number): string => `<svg width="${Math.round(size * 38 / 26)}" height="${size}" viewBox="-7 0 38 26">` +
  `<g fill="${SILVER}" stroke="${SILVER_EDGE}" stroke-width="0.9" stroke-linejoin="round">` +
  `<ellipse cx="12" cy="22.8" rx="12.6" ry="2.7"/>` +
  `<path d="M-5.6 3.6V9.4Q-5.6 11.6 -4.1 12V23.8A0.9 0.9 0 0 0 -2.3 23.8V12Q-0.8 11.6 -0.8 9.4V3.6"/>` +
  `<path d="M26.4 3.6Q30 6 29.4 13.4H26.4ZM26.2 13.4H29.4V23.6A1.6 1.6 0 0 1 26.2 23.6Z"/></g>` +
  `<path d="M-4.1 3.6V8.8M-2.3 3.6V8.8" stroke="${SILVER_EDGE}" stroke-width="0.7" stroke-linecap="round"/>` +
  `<ellipse cx="12" cy="22.8" rx="8.8" ry="1.5" fill="none" stroke="${SILVER_EDGE}" stroke-width="0.6" opacity="0.6"/>` +
  `<g transform="translate(1.6 3) scale(0.865)">${poopBody(true)}</g></svg>`;

// FACEIT's rating chip: the figure bold in its tier's colour on a faint tint, over a bar filled from 0.6 to 1.6.
function ratingChip(rating: number): string {
  const tier = ratingPaint(rating);
  const chip = tier.map(c => blend(c, 0.16));
  const track = tier.map((c, i) => blend(c, 0.22, chip[i]));
  const fill = Math.round(Math.max(0.05, Math.min(1, rating - 0.6)) * 100);
  // A gradient figure is the gradient clipped to the text; a solid one is just its colour.
  const figure = tier.length === 1 ? `color:${tier[0]}` : `background-image:${paint(tier)};background-clip:text;color:transparent`;
  return `<div style="display:flex;flex-direction:column;align-items:center;gap:3px;padding:3px 6px 5px;border-radius:4px;` +
    `background:${paint(chip)}">` +
    `<div style="display:flex;font-size:26px;font-weight:700;${figure}">${formatRating(rating)}</div>` +
    `<div style="display:flex;width:50px;height:4px;border-radius:2px;background:${paint(track)}">` +
    `<div style="display:flex;width:${fill}%;height:4px;border-radius:2px;background:${paint(tier)}"></div></div></div>`;
}

// A rating's row tint: its paint from 1.80, else green, grey or red; none without a rating.
const fadeTier = (rating: number | null): string[] | null =>
  rating === null ? null : rating >= 1.8 ? ratingPaint(rating) : [rating >= 1.3 ? COLOR.up : rating >= 0.9 ? COLOR.muted : COLOR.down];

// A row's tint fades across both panels; an untinted row keeps the neutral background.
function rowFade(tier: string[] | null, from: number, to: number, lead: boolean): string {
  if (!tier) return "";
  // Gold is the rating's orange-to-yellow, across the player panel, at double strength: yellow alone fades olive.
  const k = tier.length > 1 ? 2 : 1;
  const [start, end] = [lead ? tier[0]! : tier.at(-1)!, tier.at(-1)!];
  return `;background-image:linear-gradient(90deg,${tint(start, from * k)},${tint(end, to * k)})`;
}

// The figures as both renderers print them: "1.62", "+6.80%", "75%", "↑25" / "↓23", and nothing for no change.
export const formatRating = (rating: number): string => rating.toFixed(2);
// The poop badge's rule, on the rounded rating the card prints; /shitters counts the same.
export const POOP_MAX = 0.7;
const isPoop = (rating: number | null): boolean => rating !== null && rating <= POOP_MAX;
// Whether a row's badge is the poop: the MVP star takes the one badge slot.
const showsPoop = (row: ResultRow): boolean => !row.mvp && isPoop(row.rating);
export const hasPoop = (rows: ResultRow[]): boolean => rows.some(showsPoop);
// A true minus, as wide as the plus, so a column of swings lines up.
export const formatSwing = (swing: number): string => `${swing >= 0 ? "+" : "−"}${Math.abs(swing).toFixed(2)}%`;
export const formatKast = (kast: number): string => `${kast}%`;
export const eloArrow = (change: number): string => change > 0 ? `↑${change}` : change < 0 ? `↓${-change}` : "";
const eloText = (elo: number): string => `${elo} Elo`;
export const eloPairText = (elo: EloPair): string => `${eloText(elo.ours)} vs ${eloText(elo.theirs)}`;

// Up green, down red, no change grey — for a swing and an Elo change alike.
const signColor = (n: number): string => n > 0 ? COLOR.up : n < 0 ? COLOR.down : COLOR.muted;

// The banner: the score large across the map, green for a win and red for a loss, the team Elo
// pair small under it. Without a map it sits on a plain band of the same height.
function banner(result: MatchResult, withMap: boolean): string {
  // Inset like the table below it, with Season 10's rounded corners and orange edge.
  const w = CARD_WIDTH - 2 * INSET, inner = w - 2 * EDGE, innerHeight = MAP_HEIGHT - 2 * EDGE;
  const shadow = "text-shadow:0 3px 12px rgba(0,0,0,0.85)";
  const tone = result.won ? COLOR.up : COLOR.down;
  // Ours on a pill tinted with the result's colour, theirs on a grey one, so the pair reads without knowing its order.
  const pill = (elo: number, color: string, ground: string, edge: string) =>
    `<div style="display:flex;padding:3px 12px;border-radius:6px;color:${color};background:${ground};border:2px solid ${edge}">${escapeHtml(eloText(elo))}</div>`;
  const elo = result.elo
    ? `<div style="display:flex;align-items:center;gap:12px;margin-top:6px;font-size:20px;font-weight:700;letter-spacing:1px;${shadow}">` +
      pill(result.elo.ours, COLOR.text, tint(tone, 0.35), tone) +
      `<div style="display:flex;color:${COLOR.text}">vs</div>` +
      pill(result.elo.theirs, COLOR.text, tint(COLOR.bg, 0.6), COLOR.muted) + `</div>`
    : "";
  const overlay =
    `<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;position:absolute;top:0;left:0;width:${inner}px;height:${innerHeight}px;` +
    `${withMap ? `background-image:linear-gradient(0deg, ${tint(COLOR.accent, 0.1)} 0%, rgba(0,0,0,0) 49%), linear-gradient(rgba(6,6,6,0.56), rgba(6,6,6,0.72))` : ""}">` +
    `<div style="display:flex;font-size:92px;font-weight:700;letter-spacing:4px;color:${tone};${shadow}">` +
    `${escapeHtml(`${result.ourScore}:${result.theirScore}`)}</div>` +
    elo +
    `</div>`;
  const ground = withMap
    ? `<img src="${MAP_SRC}" style="width:${inner}px;height:${innerHeight}px;object-fit:cover"/>`
    : `<div style="display:flex;width:${inner}px;height:${innerHeight}px;background:${COLOR.strip}"></div>`;
  return `<div style="display:flex;position:relative;margin:${INSET}px ${INSET}px 0;width:${w}px;height:${MAP_HEIGHT}px;box-sizing:border-box;border-radius:16px;overflow:hidden;` +
    `border:${EDGE}px solid ${tint(COLOR.accent, 0.7)}">${ground}${overlay}</div>`;
}

// The avatar, or the nickname's first letter on a grey disc when there is none.
function avatar(row: ResultRow, src: string | null): string {
  const circle = `width:${AVATAR}px;height:${AVATAR}px;border-radius:50%`;
  if (src) return `<img src="${src}" style="${circle};object-fit:cover"/>`;
  const letter = [...row.nickname].find(c => /[\p{L}\p{N}]/u.test(c))?.toUpperCase() ?? "?";
  return `<div style="display:flex;align-items:center;justify-content:center;${circle};background:${blend(COLOR.text, 0.1, COLOR.side)};` +
    `font-size:24px;font-weight:700;color:${COLOR.muted}">${escapeHtml(letter)}</div>`;
}

// The avatar with its badge, then the nickname in bold, and under it the Elo and this match's change.
function playerCell(row: ResultRow, width: number, src: string | null): string {
  const room = width - AVATAR - AVATAR_GAP;
  const nick = `<div style="display:flex;font-size:${nickSize(row.nickname, room)}px;font-weight:700;max-width:${room}px;` +
    `overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${escapeHtml(row.nickname)}</div>`;
  const change = row.eloChange;
  const arrow = change === null ? "" : eloArrow(change);
  const eloLine = row.eloAfter === null ? "" :
    `<div style="display:flex;align-items:center;gap:12px">` +
    `<span style="font-size:22px;color:${COLOR.muted}">${row.eloAfter}</span>` +
    (arrow ? `<span style="font-size:22px;color:${signColor(change!)}">${arrow}</span>` : "") +
    `</div>`;
  const badge = row.mvp ? MVP_BADGE : showsPoop(row) ? LOW_RATING_BADGE : null;
  const pinned = badge ? `<div style="display:flex;position:absolute;right:-7px;bottom:-7px">${badge}</div>` : "";
  return `<div style="display:flex;align-items:center;gap:${AVATAR_GAP}px">` +
    `<div style="display:flex;position:relative">${avatar(row, src)}${pinned}</div>` +
    `<div style="display:flex;flex-direction:column;align-items:flex-start;gap:4px">` +
    `${nick}${eloLine}</div></div>`;
}

function table(result: MatchResult, has: HasImage): string {
  const { rows } = result;
  const rated = rows.some(r => r.rating !== null);
  const cols = columns(rated, rows.some(r => r.kast !== null));
  const room = nickRoom(cols);
  const statFlex = flexOf(cols);

  const head = line(statFlex, cell(1, true, HEAD, label(t("scorePlayer"))), cols.map(c => cell(c.flex, false, HEAD, label(c.head))).join(""), false, true, null);
  const body = rows.map((row, i) => {
    const cells = cols.map(c => {
      const { style, body } = c.cell(row);
      return cell(c.flex, false, `font-size:26px${style}`, body);
    }).join("");
    return line(statFlex, cell(1, true, "", playerCell(row, room, has(avatarSrc(i)) ? avatarSrc(i) : null)), cells, i > 0, false, fadeTier(row.rating));
  }).join("");

  return tableShell(head, body);
}

// The whole card, drawn around the images the renderer has; line-height pinned to Geist's own, not satori's "normal".
export function cardMarkup(result: MatchResult, has: HasImage): string {
  return `<div style="display:flex;flex-direction:column;width:${CARD_WIDTH}px;background:${COLOR.bg};color:${COLOR.text};` +
    `font-family:Geist;font-size:20px;line-height:1.3">${banner(result, has(MAP_SRC))}${table(result, has)}</div>`;
}

// /shitters as a picture: the card's banner, table and poop badge, one row per member with a poop.
// The share leads: it is what the rows are sorted by, and the fair read across busy and quiet players.
const BOARD_COLS = [
  { head: label(t("boardShare")), flex: 1.3, bold: true, figure: (r: SeasonTallyRow) => `${r.share}%` },
  { head: poopBadge(26), flex: 1, bold: true, heap: true, figure: (r: SeasonTallyRow) => String(r.poops) },
  { head: label(t("boardSolo")), flex: 1, bold: false, figure: (r: SeasonTallyRow) => String(r.solo_poops) },
  { head: label(t("boardSquad")), flex: 1, bold: false, figure: (r: SeasonTallyRow) => String(r.squad_poops) },
  { head: label(t("boardMatches")), flex: 1, bold: false, figure: (r: SeasonTallyRow) => String(r.matches) },
];
// Brown named twice: rowFade doubles a two-colour tier, as for gold, and brown alone fades to nothing.
const HEAP_TIER = [COLOR.poop, COLOR.poop];
// The rank column, wide enough for the badge the top row wears there.
const BOARD_RANK = BADGE + 14;

export function boardMarkup(season: string, rows: SeasonTallyRow[]): string {
  const w = CARD_WIDTH - 2 * INSET;
  const banner = `<div style="display:flex;align-items:center;justify-content:center;gap:22px;margin:${INSET}px ${INSET}px 0;width:${w}px;height:130px;` +
    // A warm glow behind the poop over a dark ground, a faint lift along the top: the badge reads as the light.
    `box-sizing:border-box;border-radius:16px;border:${EDGE}px solid ${tint(COLOR.accent, 0.7)};background:${COLOR.bg};` +
    `background-image:radial-gradient(circle at 29% 55%, ${tint(COLOR.accent, 0.26)} 0%, ${tint(COLOR.poop, 0.12)} 22%, rgba(0,0,0,0) 48%), ` +
    `linear-gradient(0deg, ${tint(COLOR.accent, 0.06)} 0%, rgba(0,0,0,0) 40%), linear-gradient(180deg, ${tint(COLOR.text, 0.05)} 0%, rgba(0,0,0,0) 45%)">` +
    `${poopBadge(76)}<div style="display:flex;font-size:46px;font-weight:700;letter-spacing:1px">FACEIT Season ${escapeHtml(season)}</div></div>`;

  const statFlex = flexOf(BOARD_COLS);
  const room = nickRoom(BOARD_COLS) - BOARD_RANK;
  const head = line(statFlex, cell(1, true, HEAD, label(t("scorePlayer"))), BOARD_COLS.map(c => cell(c.flex, false, HEAD, c.head)).join(""), false, true, null);
  // The most poops of the season, tinted in the poop's brown; a tie marks nobody.
  const most = Math.max(...rows.map(r => r.poops));
  const tops = rows.filter(r => r.poops === most);
  const heap = tops.length === 1 ? tops[0] : undefined;

  const body = rows.map((r, i) => {
    // The worst share wears the crowned poop in place of its rank, and the red fade of a red rating.
    const player = `<div style="display:flex;align-items:center">` +
      `<div style="display:flex;width:${BOARD_RANK}px;font-size:22px;font-weight:700;color:${COLOR.muted}">${i === 0 ? CROWNED_BADGE : i + 1}</div>` +
      `<div style="display:flex;font-size:${nickSize(r.nickname, room)}px;font-weight:700;max-width:${room}px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">` +
      `${escapeHtml(r.nickname)}</div></div>`;
    const figures = BOARD_COLS.map(c => {
      const text = c.figure(r);
      // The share and count are the point; a side with none fades back.
      const color = r === heap && "heap" in c ? COLOR.poop : !c.bold && text === "0" ? COLOR.muted : "";
      const style = `${c.bold ? "font-size:28px;font-weight:700" : "font-size:26px"}${color ? `;color:${color}` : ""}`;
      return cell(c.flex, false, style, label(text));
    }).join("");
    return line(statFlex, cell(1, true, "", player), figures, i > 0, false, i === 0 ? [COLOR.down] : r === heap ? HEAP_TIER : null);
  }).join("");

  // The legend on the left, the season's total on the right, on one text baseline.
  const total = `<div style="display:flex;align-items:center;gap:8px;margin-left:auto;font-size:22px;font-weight:700">` +
    `<div style="display:flex;align-items:baseline;gap:8px"><div style="display:flex;color:${COLOR.muted}">${escapeHtml(t("boardTotal"))}</div>` +
    `<div style="display:flex;font-size:28px;color:${COLOR.text}">${seasonPoops(rows)}</div></div><div style="display:flex;margin-top:-7px">${servedBadge(34)}</div></div>`;
  const legend = `<div style="display:flex;align-items:baseline;gap:4px;margin:0 ${INSET}px ${INSET}px;font-size:16px;color:${COLOR.muted}">` +
    `<div style="display:flex;flex:none;position:relative;top:4px">${poopBadge(20)}</div>${label(`— ${t("boardLegend", formatRating(POOP_MAX))}`)}${total}</div>`;

  return `<div style="display:flex;flex-direction:column;width:${CARD_WIDTH}px;background:${COLOR.bg};color:${COLOR.text};` +
    `font-family:Geist;font-size:20px;line-height:1.3">${banner}${tableShell(head, body)}${legend}</div>`;
}

// Photo caption (parse_mode HTML): the tappable FACEIT link the card itself can't carry.
export const cardCaption = (roomUrl: string): string =>
  `🔗 ${t("viewOnFaceit")} <a href="${escapeHtml(roomUrl)}">FACEIT</a>`;
