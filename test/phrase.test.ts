import { test } from "node:test";
import assert from "node:assert/strict";
import { finalizePhrase } from "../src/view/phrase.ts";
import type { PhraseChecks } from "../src/types.ts";

const checks = (over: Partial<PhraseChecks> = {}): PhraseChecks =>
  ({ name: "Олег", safeNumbers: new Set(["36"]), maxWords: 70, ...over });

// The phrase without the emoji appended in code.
function shipped(text: string, over?: Partial<PhraseChecks>): string {
  const verdict = finalizePhrase(text, checks(over));
  assert.ok("phrase" in verdict, `rejected: ${"rejected" in verdict ? verdict.rejected : ""}`);
  return verdict.phrase.replace(/ \S+$/u, "");
}
const rejected = (text: string, over?: Partial<PhraseChecks>) => {
  const verdict = finalizePhrase(text, checks(over));
  return "rejected" in verdict ? verdict.rejected : null;
};

test("P1 becomes the member's name, and one emoji is appended", () => {
  const verdict = finalizePhrase("P1, з днем народження!", checks());
  assert.ok("phrase" in verdict);
  assert.match(verdict.phrase, /^Олег, з днем народження! \p{Extended_Pictographic}$/u);
});

test("the swapped-in name can't carry a tag", () => {
  assert.equal(shipped("P1 сьогодні <i>святкує</i>", { name: "</i>x" }), "/ix сьогодні <i>святкує</i>");
});

test("each check rejects with its own reason", () => {
  assert.equal(rejected(""), "empty");
  assert.equal(rejected("P1 " + "слово ".repeat(80)), "too-long");
  assert.equal(rejected("P1 і його ело"), "elo");
  assert.equal(rejected("P1 and the squad that was here"), "language");
  assert.equal(rejected("P1 зробив 847 фрагів"), "unsourced-stat");
  assert.equal(rejected("P1 і P2 разом"), "unknown-code");
});

test("figures are compared as numbers, and small ones and years pass", () => {
  assert.equal(shipped("P1 сьогодні 36.0"), "Олег сьогодні 36.0");
  assert.equal(shipped("P1 з 1990 року, 17 років у грі"), "Олег з 1990 року, 17 років у грі");
});

test("a bare handover preamble is stripped, anything looser is kept", () => {
  assert.equal(shipped("Звісно, ось повідомлення в заданому стилі: P1 святкує"), "Олег святкує");
  assert.equal(shipped("Ось текст нашого заповіту: P1 святкує"), "Ось текст нашого заповіту: Олег святкує");
});

test("nested tags survive and an orphaned close tag is dropped", () => {
  assert.equal(shipped("<b>P1 <i>легенда</i> точки B</b>"), "<b>Олег <i>легенда</i> точки B</b>");
  assert.equal(shipped("P1 легенда</b> точки B"), "Олег легенда точки B");
});

test("terms come out in Latin with exact casing; кеш stays Ukrainian", () => {
  assert.equal(shipped("P1 на фейсіт і міраж за кеш"), "Олег на FACEIT і Mirage за кеш");
});

test("quotes go, but apostrophes inside a word stay", () => {
  assert.equal(shipped("«P1 — наша п'ятірка»"), "Олег — наша п'ятірка");
});
