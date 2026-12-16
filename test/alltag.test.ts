import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL_TAG, stripAllTag } from "../src/view/alltag.ts";

const tagged = (text: string): boolean => text.match(ALL_TAG) !== null;

test("@all triggers anywhere in a message, ignoring case", () => {
  assert.ok(tagged("@all CS 22:00"));
  assert.ok(tagged("CS 22:00 @all"));
  assert.ok(tagged("хто на CS @all о 22:00?"));
  assert.ok(tagged("@ALL, go"));
});

test("@all must stand as its own word", () => {
  assert.ok(!tagged("@allin tonight"));
  assert.ok(!tagged("mail a@all.com"));
  assert.ok(!tagged("all of you"));
});

test("matching twice in a row still matches: the g flag must not leak lastIndex", () => {
  assert.ok(tagged("CS @all"));
  assert.ok(tagged("CS @all"));
});

test("stripAllTag removes the tag and the punctuation right after it", () => {
  assert.equal(stripAllTag("@all CS 22:00"), "CS 22:00");
  assert.equal(stripAllTag("CS 22:00 @all"), "CS 22:00");
  assert.equal(stripAllTag("хто на CS @all о 22:00?"), "хто на CS о 22:00?");
  assert.equal(stripAllTag("@all, хто?"), "хто?");
});
