import assert from "node:assert/strict";
import { test } from "node:test";
import { isPublicContestNotice, isTiRelevant, stripHtml, summarize } from "./contest.normalizer.js";

void test("isPublicContestNotice matches standard concurso público phrasing", () => {
  assert.equal(isPublicContestNotice("EDITAL Nº 1 - CONCURSO PÚBLICO PARA PROVIMENTO DE CARGOS"), true);
  assert.equal(isPublicContestNotice("concurso publico de provas e titulos"), true);
  assert.equal(isPublicContestNotice("PROCESSO SELETIVO PÚBLICO SIMPLIFICADO"), true);
});

void test("isPublicContestNotice rejects unrelated acts", () => {
  assert.equal(isPublicContestNotice("AVISO DE REGISTRO DE DIPLOMAS"), false);
  assert.equal(isPublicContestNotice("concurso de monografias jurídicas"), false);
});

void test("isTiRelevant matches technology-related roles", () => {
  assert.equal(isTiRelevant("Cargo: Analista de Sistemas"), true);
  assert.equal(isTiRelevant("vagas para Técnico em Informática"), true);
  assert.equal(isTiRelevant("Área: TI"), true);
  assert.equal(isTiRelevant("formação em Ciência da Computação"), true);
});

void test("isTiRelevant rejects unrelated roles", () => {
  assert.equal(isTiRelevant("Cargo: Professor de Educação Física"), false);
  assert.equal(isTiRelevant("vagas para Auxiliar Administrativo"), false);
});

void test("stripHtml removes tags and collapses whitespace", () => {
  assert.equal(stripHtml("<p>Hello</p>\n<p>World</p>"), "Hello World");
});

void test("summarize truncates long text with an ellipsis", () => {
  const text = "a".repeat(300);
  const result = summarize(text, 280);
  assert.equal(result.length, 283);
  assert.ok(result.endsWith("..."));
});

void test("summarize leaves short text untouched", () => {
  assert.equal(summarize("short text"), "short text");
});
