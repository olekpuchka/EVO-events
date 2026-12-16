import { test, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { parseEventTime, decorateEventTime, timezoneForUser, DEFAULT_TZ } from "../src/view/eventtime.ts";

// 13:00 in Kyiv (EEST, UTC+3).
const NOW = Date.UTC(2026, 6, 1, 10);
beforeEach(() => mock.timers.enable({ apis: ["Date"], now: NOW }));
afterEach(() => mock.timers.reset());

test("a time still ahead today resolves to today, in Kyiv", () => {
  assert.equal(parseEventTime("CS 22:00"), Date.UTC(2026, 6, 1, 19) / 1000);
  assert.equal(parseEventTime("CS 22-30"), Date.UTC(2026, 6, 1, 19, 30) / 1000);
});

test("a time already past today resolves to tomorrow", () => {
  assert.equal(parseEventTime("CS 09:00"), Date.UTC(2026, 6, 2, 6) / 1000);
});

test("a time typed in CET is read in CET", () => {
  assert.equal(parseEventTime("CS 22:00", "CET"), Date.UTC(2026, 6, 1, 20) / 1000);
});

test("scores, out-of-range values and digits glued to others are not times", () => {
  assert.equal(parseEventTime("CS tonight"), null);
  assert.equal(parseEventTime("de_dust2 16:99"), null);
  assert.equal(parseEventTime("at 25:00"), null);
  assert.equal(parseEventTime("call 123:45"), null);
});

test("decorateEventTime writes both zones in place of the typed time", () => {
  const eventTime = Date.UTC(2026, 6, 1, 20, 30) / 1000;
  assert.equal(decorateEventTime("CS 23:30 &amp; chill", eventTime), "CS 🇺🇦 23:30 (🇪🇺 22:30) &amp; chill");
  assert.equal(decorateEventTime("no time here", eventTime), "no time here");
});

test("a member not listed for CET posts in Kyiv time", () => {
  assert.equal(timezoneForUser(123456789), DEFAULT_TZ);
});
