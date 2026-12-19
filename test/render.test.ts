import { test } from "node:test";
import assert from "node:assert/strict";
import { extractEventName, eventPickerLine, pendingMembers, buildMentionedBlock, isSquadFull, MAX_PLAYERS } from "../src/view/render.ts";
import { escapeHtml, escapeAiHtml, buildMention } from "../src/view/html.ts";
import { formatRating, formatSwing, eloArrow, POOP_MAX, hasPoop, boardMarkup, COLOR } from "../src/view/card.ts";
import { t, seasonPoops } from "../src/view/i18n.ts";
import type { ResultRow, SeasonTallyRow } from "../src/types.ts";

const poster = '<a href="tg://user?id=1">Nick: the Great</a>';

test("the event name is split off at the mention's close, not the first colon", () => {
  assert.equal(extractEventName(`${poster}: CS 22:00\n\nmore`), "CS 22:00");
  assert.equal(extractEventName("no mention"), null);
});

test("an event link drops the supergroup -100 prefix", () => {
  const line = eventPickerLine(-1001234567, { message_id: 42, base_text: `${poster}: CS`, event_time: 0 });
  assert.equal(line, '• <a href="https://t.me/c/1234567/42">CS</a>');
});

test("not joining counts as answered; nobody left means no block", () => {
  const a = { id: 1, first_name: "A" }, b = { id: 2, first_name: "B" };
  assert.deepEqual(pendingMembers([a, b], [{ id: 2 }]), [a]);
  assert.equal(buildMentionedBlock([]), "");
});

test("the squad locks at five", () => {
  assert.equal(MAX_PLAYERS, 5);
  assert.ok(!isSquadFull([1, 2, 3, 4]));
  assert.ok(isSquadFull([1, 2, 3, 4, 5]));
});

test("mentions prefer the username and escape the name", () => {
  assert.equal(buildMention({ id: 7, username: "nick", first_name: "N" }), '<a href="tg://user?id=7">@nick</a>');
  assert.equal(buildMention({ id: 7, first_name: "<b>", last_name: "&" }), '<a href="tg://user?id=7">&lt;b&gt; &amp;</a>');
});

test("AI HTML keeps only b and i tags", () => {
  assert.equal(escapeHtml("<b>&"), "&lt;b&gt;&amp;");
  assert.equal(escapeAiHtml("<b>hi</b> <a href=x>"), "<b>hi</b> &lt;a href=x&gt;");
});

test("both renderers' figures: a true minus, no zero arrow, and the poop line", () => {
  assert.equal(formatRating(1.2842), "1.28");
  assert.equal(formatSwing(6.8), "+6.80%");
  assert.equal(formatSwing(-2.5), "−2.50%");
  assert.equal(formatSwing(0), "+0.00%");
  assert.equal(eloArrow(25), "↑25");
  assert.equal(eloArrow(-23), "↓23");
  assert.equal(eloArrow(0), "");
  assert.equal(POOP_MAX, 0.7);
});

test("a poop on the card sends the board; the MVP star takes the badge slot", () => {
  const row = (rating: number | null, mvp = false) => ({ rating, mvp }) as ResultRow;
  assert.equal(hasPoop([row(1.1), row(0.7)]), true);
  assert.equal(hasPoop([row(1.1), row(0.71), row(null)]), false);
  assert.equal(hasPoop([row(0.6, true)]), false);
});

const tally = (nickname: string, poops: number) =>
  ({ nickname, poops, share: 10, matches: 20, solo_poops: poops, squad_poops: 0 }) as SeasonTallyRow;

test("the season total sums every listed poop, on the text board and the picture alike", () => {
  const rows = [tally("a", 7), tally("b", 5), tally("c", 1)];
  assert.equal(seasonPoops(rows), 13);
  assert.match(t("shittersBoard", "10", rows, "0.70"), /Разом за сезон: <b>13<\/b>/);
  assert.match(boardMarkup("10", rows), />13<\/div>/);
});

test("the board tints the single most-poops row brown, and nobody on a tie", () => {
  const brown = `;color:${COLOR.poop}">`;
  assert.equal(boardMarkup("10", [tally("a", 5), tally("b", 7), tally("c", 1)]).split(brown).length - 1, 1);
  assert.equal(boardMarkup("10", [tally("a", 5), tally("b", 7), tally("c", 7)]).split(brown).length - 1, 0);
});
