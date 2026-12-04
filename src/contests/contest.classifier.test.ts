import assert from "node:assert/strict";
import { test } from "node:test";
import { parseClassification } from "./contest.classifier.js";

// Opposite bias from message moderation: posting a wrong concurso is a visible mistake in front of
// the whole community, while skipping a real one costs nothing silently. So every doubt - a broken
// response, a typo, an empty body - has to resolve to excluded, not included.
void test("only an explicit include lets the notice through", () => {
  assert.equal(parseClassification('{"decision":"include","reason":"edital de abertura para analista de TI"}').include, true);
  assert.equal(parseClassification('{"decision":"exclude"}').include, false);
});

void test("keeps the reason the model gave", () => {
  assert.equal(parseClassification('{"decision":"exclude","reason":"resultado final"}').reason, "resultado final");
  assert.equal(parseClassification('{"decision":"include","reason":"vaga de analista de sistemas"}').reason, "vaga de analista de sistemas");
});

void test("falls back to a generic reason when the model gives none", () => {
  assert.equal(parseClassification('{"decision":"exclude"}').reason, "excluded");
  assert.equal(parseClassification('{"decision":"include"}').reason, "confirmed");
});

void test("excludes when the response is not valid JSON", () => {
  assert.equal(parseClassification("desculpe, não posso ajudar").include, false);
  assert.equal(parseClassification("{broken").include, false);
});

void test("excludes when the response is empty or missing", () => {
  assert.equal(parseClassification(undefined).include, false);
  assert.equal(parseClassification("").include, false);
  assert.equal(parseClassification("{}").include, false);
});

void test("excludes on any decision value other than include", () => {
  assert.equal(parseClassification('{"decision":"INCLUDE"}').include, false);
  assert.equal(parseClassification('{"decision":"maybe"}').include, false);
  assert.equal(parseClassification('{"decision":true}').include, false);
  assert.equal(parseClassification('{"decision":null}').include, false);
});
