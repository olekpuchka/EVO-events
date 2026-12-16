import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBirthday, formatBirthday, isDueOn, ageToday, todayInGroupTz, dueMonthDays } from "../src/view/birthday.ts";

const TODAY = "2026-12-16";

test("parseBirthday stores dd-mm-yyyy as padded ISO", () => {
  assert.equal(parseBirthday("25-08-1990", TODAY), "1990-08-25");
  assert.equal(parseBirthday(" 5-3-1990 ", TODAY), "1990-03-05");
});

test("parseBirthday rejects what isn't a real past day after 1900", () => {
  assert.equal(parseBirthday("31-02-1990", TODAY), null);
  assert.equal(parseBirthday("29-02-2001", TODAY), null);
  assert.equal(parseBirthday("17-12-2026", TODAY), null);
  assert.equal(parseBirthday("01-01-1899", TODAY), null);
  assert.equal(parseBirthday("1990-08-25", TODAY), null);
  assert.equal(parseBirthday("tomorrow", TODAY), null);
});

test("parseBirthday has no minimum age: today itself is accepted", () => {
  assert.equal(parseBirthday("16-12-2026", TODAY), "2026-12-16");
  assert.equal(parseBirthday("29-02-2000", TODAY), "2000-02-29");
});

test("formatBirthday turns ISO back into what the member typed", () => {
  assert.equal(formatBirthday("1990-03-05"), "05-03-1990");
});

test("29 February is greeted on the 28th in a non-leap year only", () => {
  assert.deepEqual(dueMonthDays("2027-02-28"), ["02-28", "02-29"]);
  assert.deepEqual(dueMonthDays("2100-02-28"), ["02-28", "02-29"]);
  assert.deepEqual(dueMonthDays("2028-02-28"), ["02-28", "02-28"]);
  assert.deepEqual(dueMonthDays("2000-02-28"), ["02-28", "02-28"]);
  assert.deepEqual(dueMonthDays("2027-03-01"), ["03-01", "03-01"]);
  assert.ok(isDueOn("1996-02-29", "2027-02-28"));
  assert.ok(!isDueOn("1996-02-29", "2028-02-28"));
  assert.ok(isDueOn("1996-02-29", "2028-02-29"));
});

test("ageToday: completed years, and the age being turned on the day", () => {
  assert.equal(ageToday("1990-12-17", TODAY), 35);
  assert.equal(ageToday("1990-12-16", TODAY), 36);
  assert.equal(ageToday("1990-06-01", TODAY), 36);
  // Greeted on the 28th, a 29 February member turns their new age — not a year young.
  assert.equal(ageToday("1996-02-29", "2027-02-28"), 31);
});

test("todayInGroupTz reads the day and hour in Kyiv, midnight as 0", () => {
  assert.deepEqual(todayInGroupTz(new Date("2026-12-31T22:30:00Z")), { iso: "2027-01-01", hour: 0 });
  assert.deepEqual(todayInGroupTz(new Date("2026-07-01T10:00:00Z")), { iso: "2026-07-01", hour: 13 });
});
