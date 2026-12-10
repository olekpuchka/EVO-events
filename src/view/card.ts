// Match result → the HTML satori renders into the result card, plus the photo's caption.
// Only the flexbox subset satori supports: every element with children is `display:flex`.

import { escapeHtml } from "./html.ts";
import { t } from "./i18n.ts";
import type { EloPair, MatchResult, ResultRow } from "../types.ts";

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
const nickRoom = (cols: Column[]): number =>
  Math.floor(TABLE_WIDTH * PLAYER_FLEX / (PLAYER_FLEX + cols.reduce((sum, c) => sum + c.flex, 0))) - 2 * PLAYER_PADDING;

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

// The MVP star in a 1.80+ rating's gold, polished: soft shadow, dark rim, bevelled inner edge, gloss.
const [ORANGE, YELLOW] = GOLD as [string, string];
const MVP_BADGE = `<svg width="32" height="32" viewBox="0 0 24 24"><defs>` +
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
const LOW_RATING_BADGE = `<svg width="32" height="32" viewBox="0 0 24 24"><g fill="${COLOR.poop}" stroke="${POOP_EDGE}" stroke-width="1.6" stroke-linejoin="round">` +
  `<path d="M12.6 1.6C15.6 2.6 16.2 5.6 14.6 7.2H9.6C9.4 4.8 11 3.4 12.6 1.6Z"/><rect x="5.2" y="6.4" width="13.6" height="7" rx="3.5"/>` +
  `<rect x="1.8" y="11.6" width="20.4" height="10.6" rx="5.3"/></g>` +
  `<path d="M8.2 8.4H12.6M5.2 13.8H7.6" stroke="${POOP_HI}" stroke-width="1.4" stroke-linecap="round"/>` +
  `<path d="M7.2 14.9L10.2 17.9M10.2 14.9L7.2 17.9M13.8 14.9L16.8 17.9M16.8 14.9L13.8 17.9" stroke="${COLOR.bg}" stroke-width="1.7" stroke-linecap="round"/>` +
  `<path d="M9.4 20H14.6" stroke="${POOP_EDGE}" stroke-width="1.4" stroke-linecap="round"/>` +
  `<path d="M12.4 20H14.4V21.4A1 1 0 0 1 12.4 21.4Z" fill="${COLOR.tongue}"/></svg>`;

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

// The rating tint fades across both panels; missing ratings keep the neutral background.
function rowFade(rating: number | null, from: number, to: number, lead: boolean): string {
  if (rating === null) return "";
  const tier = rating >= 1.8 ? ratingPaint(rating) : [rating >= 1.3 ? COLOR.up : rating >= 0.9 ? COLOR.muted : COLOR.down];
  // Gold is the rating's orange-to-yellow, across the player panel, at double strength: yellow alone fades olive.
  const k = tier.length > 1 ? 2 : 1;
  const [start, end] = [lead ? tier[0]! : tier.at(-1)!, tier.at(-1)!];
  return `;background-image:linear-gradient(90deg,${tint(start, from * k)},${tint(end, to * k)})`;
}

// The figures as both renderers print them: "1.62", "+6.80%", "75%", "↑25" / "↓23", and nothing for no change.
export const formatRating = (rating: number): string => rating.toFixed(2);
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
  const low = row.rating !== null && row.rating <= 0.7;
  const badge = row.mvp ? MVP_BADGE : low ? LOW_RATING_BADGE : null;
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

  const cellStyle = (flex: number, first: boolean, extra: string) =>
    `display:flex;align-items:center;justify-content:${first ? "flex-start" : "center"};flex:${flex};` +
    `padding:${first ? `14px ${PLAYER_PADDING}px` : "14px 4px"};${extra}`;

  const headCell = (flex: number, first: boolean, label: string) =>
    `<div style="${cellStyle(flex, first, `font-size:18px;font-weight:700;color:${COLOR.muted};padding-top:13px;padding-bottom:13px`)}">` +
    `<div style="display:flex">${escapeHtml(label)}</div></div>`;
  // A row is the tinted player block, the split, then the figures; the rule stops at the split.
  const statFlex = cols.reduce((sum, c) => sum + c.flex, 0);
  const rule = (ruled: boolean) => ruled ? `;border-top:1px solid ${COLOR.line}` : "";
  const line = (player: string, figures: string, ruled: boolean, strip = false, rating: number | null = null) =>
    `<div style="display:flex">` +
    `<div style="display:flex;flex:${PLAYER_FLEX};background:${strip ? COLOR.strip : COLOR.side}${rowFade(rating, 0.10, 0.066, true)}${rule(ruled)}">${player}</div>` +
    `<div style="display:flex;width:${SPLIT}px;background:${COLOR.bg}"></div>` +
    `<div style="display:flex;flex:${statFlex};background:${strip ? COLOR.strip : COLOR.panel}${rowFade(rating, 0.066, 0, false)}${rule(ruled)}">${figures}</div></div>`;

  // The header is a strip of its own, split from the rows by the same gap as the columns.
  const head = line(headCell(1, true, t("scorePlayer")), cols.map(c => headCell(c.flex, false, c.head)).join(""), false, true) +
    `<div style="display:flex;height:${SPLIT}px;background:${COLOR.bg}"></div>`;

  const body = rows.map((row, i) => {
    const cells = cols.map(c => {
      const { style, body } = c.cell(row);
      return `<div style="${cellStyle(c.flex, false, `font-size:26px${style}`)}">${body}</div>`;
    }).join("");
    return line(`<div style="${cellStyle(1, true, "")}">${playerCell(row, room, has(avatarSrc(i)) ? avatarSrc(i) : null)}</div>`, cells, i > 0, false, row.rating);
  }).join("");

  return `<div style="display:flex;flex-direction:column;margin:${INSET}px;background:${COLOR.panel};border-radius:8px;border:${EDGE}px solid ${tint(COLOR.text, 0.08)};overflow:hidden">${head}${body}</div>`;
}

// The whole card, drawn around the images the renderer has; line-height pinned to Geist's own, not satori's "normal".
export function cardMarkup(result: MatchResult, has: HasImage): string {
  return `<div style="display:flex;flex-direction:column;width:${CARD_WIDTH}px;background:${COLOR.bg};color:${COLOR.text};` +
    `font-family:Geist;font-size:20px;line-height:1.3">${banner(result, has(MAP_SRC))}${table(result, has)}</div>`;
}

// Photo caption (parse_mode HTML): the tappable FACEIT link the card itself can't carry.
export const cardCaption = (roomUrl: string): string =>
  `🔗 ${t("viewOnFaceit")} <a href="${escapeHtml(roomUrl)}">FACEIT</a>`;
