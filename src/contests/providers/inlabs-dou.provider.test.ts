import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeDouArticle, type RawDouArticle } from "./inlabs-dou.provider.js";

const baseArticle: RawDouArticle = {
  idMateria: "24680933",
  pubDate: "03/12/2026",
  artCategory: "Ministério da Economia/Secretaria Especial de TI",
  pdfPage: "http://pesquisa.in.gov.br/imprensa/jsp/visualiza/index.jsp?data=03/12/2026&jornal=530&pagina=178",
  identifica: "EDITAL Nº 3, DE 3 DE DEZEMBRO DE 2026",
  texto: "<p>CONCURSO PÚBLICO PARA PROVIMENTO DE CARGOS DE ANALISTA DE SISTEMAS</p><p>Inscrições abertas.</p>"
};

void test("normalizeDouArticle accepts a concurso público mentioning TI roles", () => {
  const contest = normalizeDouArticle(baseArticle);

  assert.ok(contest);
  assert.equal(contest?.externalId, "24680933");
  assert.equal(contest?.source, "INLABS-DOU");
  assert.equal(contest?.organ, "Ministério da Economia/Secretaria Especial de TI");
  assert.equal(contest?.title, "EDITAL Nº 3, DE 3 DE DEZEMBRO DE 2026");
  assert.equal(contest?.url, baseArticle.pdfPage);
  assert.equal(contest?.publishedAt.getFullYear(), 2026);
  assert.equal(contest?.publishedAt.getMonth(), 11);
  assert.equal(contest?.publishedAt.getDate(), 3);
  assert.ok(contest?.summary?.includes("ANALISTA DE SISTEMAS"));
});

void test("normalizeDouArticle rejects a concurso público unrelated to TI", () => {
  const contest = normalizeDouArticle({
    ...baseArticle,
    texto: "<p>CONCURSO PÚBLICO PARA PROVIMENTO DE CARGOS DE PROFESSOR DE EDUCAÇÃO FÍSICA</p>"
  });

  assert.equal(contest, undefined);
});

void test("normalizeDouArticle rejects a TI-related act that is not a concurso público", () => {
  const contest = normalizeDouArticle({
    ...baseArticle,
    identifica: "AVISO DE LICITAÇÃO",
    texto: "<p>Contratação de serviços de Tecnologia da Informação</p>"
  });

  assert.equal(contest, undefined);
});

void test("normalizeDouArticle rejects multi-department professor hiring even if Ciência da Computação is one of the areas", () => {
  const contest = normalizeDouArticle({
    ...baseArticle,
    identifica: "EDITAL Nº 29, DE 3 DE DEZEMBRO DE 2026",
    texto:
      "<p>EDITAL Nº 29 CONCURSO PÚBLICO PARA PROFESSORES DO MAGISTÉRIO SUPERIOR</p><p>Área: Direito, Área: Ciência da Computação, Área: Letras...</p>"
  });

  assert.equal(contest, undefined);
});

void test("normalizeDouArticle rejects the unified national exam", () => {
  const contest = normalizeDouArticle({
    ...baseArticle,
    identifica: "EDITAL ENAP Nº 341, DE 3 DE DEZEMBRO DE 2026",
    texto: "<p>CONCURSO PÚBLICO NACIONAL UNIFICADO 2 DO GOVERNO FEDERAL - cobre blocos de Tecnologia da Informação e outras áreas</p>"
  });

  assert.equal(contest, undefined);
});

void test("normalizeDouArticle rejects a result homologation notice", () => {
  const contest = normalizeDouArticle({
    ...baseArticle,
    identifica: "EDITAL Nº 356, DE 3 DE DEZEMBRO DE 2026",
    texto: "<p>HOMOLOGAÇÃO DO RESULTADO FINAL DO EDITAL Nº 346/2025 - CONCURSO PÚBLICO PARA ANALISTA DE SISTEMAS</p>"
  });

  assert.equal(contest, undefined);
});

void test("normalizeDouArticle ignores a TI mention buried past the lead section of a long document", () => {
  const paddingBeforeTiMention = "a".repeat(600);
  const contest = normalizeDouArticle({
    ...baseArticle,
    texto: `<p>CONCURSO PÚBLICO PARA PROVIMENTO DE CARGOS DE AUXILIAR ADMINISTRATIVO ${paddingBeforeTiMention} analista de sistemas</p>`
  });

  assert.equal(contest, undefined);
});
