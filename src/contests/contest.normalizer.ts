import { createHash } from "node:crypto";

const contestNoticePattern = /concurso\s+p[uú]blico|processo\s+seletivo\s+p[uú]blico/;

// Edital types that mention a TI keyword somewhere in a long document without the posting itself
// being for a TI role: multi-department professor hiring (where "ciência da computação" is just
// one of dozens of unrelated subjects), the unified national exam series (covers every area of
// government, not tech specifically), and result/closure notices (nothing left to apply to).
const genericOrClosedPattern = /magist[eé]rio\s+superior|concurso\s+p[uú]blico\s+nacional\s+unificado|homologa[cç][aã]o\s+do\s+resultado|resultado\s+final/;

const tiKeywordPatterns: RegExp[] = [
  /tecnologia\s+da\s+informa[cç][aã]o/,
  /analista\s+de\s+sistemas/,
  /analista\s+(de\s+)?ti\b/,
  /desenvolvedor(a)?\s+de\s+(software|sistemas)/,
  /programador(a)?/,
  /ci[eê]ncia\s+da\s+computa[cç][aã]o/,
  /engenharia\s+de\s+software/,
  /t[eé]cnico\s+em\s+inform[aá]tica/,
  /suporte\s+t[eé]cnico\s+em\s+inform[aá]tica/,
  /seguran[cç]a\s+da\s+informa[cç][aã]o/,
  /redes\s+de\s+computadores/,
  /infraestrutura\s+de\s+ti\b/,
  /banco\s+de\s+dados/,
  /\bti\b/
];

export function normalizeForMatch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

export function isPublicContestNotice(text: string): boolean {
  return contestNoticePattern.test(normalizeForMatch(text));
}

export function isTiRelevant(text: string): boolean {
  const normalized = normalizeForMatch(text);
  return tiKeywordPatterns.some((pattern) => pattern.test(normalized));
}

export function isGenericOrClosedNotice(text: string): boolean {
  return genericOrClosedPattern.test(normalizeForMatch(text));
}

export function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function summarize(text: string, maxLength = 280): string {
  if (text.length <= maxLength) {
    return text;
  }

  return `${text.slice(0, maxLength).trimEnd()}...`;
}

export function createContestFingerprint(input: { source: string; externalId: string }): string {
  const normalized = [input.source, input.externalId].map(normalizeForMatch).join("|");
  return createHash("sha256").update(normalized).digest("hex");
}
