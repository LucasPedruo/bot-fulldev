import AdmZip from "adm-zip";
import * as cheerio from "cheerio";
import { env } from "../../config/env.js";
import { logger } from "../../shared/logger.js";
import { classifyContestNotice } from "../contest.classifier.js";
import { createContestFingerprint, isGenericOrClosedNotice, isPublicContestNotice, isTiRelevant, stripHtml, summarize } from "../contest.normalizer.js";
import type { NormalizedContest } from "../contest.types.js";
import type { ContestProvider } from "./provider.interface.js";

// INLABS is the Imprensa Nacional's free, official open-data portal for the Diário Oficial da
// União - not a scrape target. It requires a free account (registered once at
// https://inlabs.in.gov.br/) and a login POST per session; there is no public read-only endpoint.
const loginUrl = "https://inlabs.in.gov.br/logar.php";
const downloadUrl = "https://inlabs.in.gov.br/index.php";
// Required by the server on every download request - lifted from the official download scripts
// published at github.com/Imprensa-Nacional/inlabs (hex for the ascii string "script").
const originHeaderValue = "736372697074";
// Seção 3: avisos, editais e anúncios - where concurso público notices are published. Seções 1
// (normative acts) and 2 (nomeações/exonerações) are out of scope for this feature.
const secao = "DO3";

export type RawDouArticle = {
  idMateria: string;
  pubDate: string;
  artCategory: string;
  pdfPage: string;
  identifica: string;
  texto: string;
};

export class InlabsDouProvider implements ContestProvider {
  public readonly name = "INLABS-DOU";

  async fetchContests(): Promise<NormalizedContest[]> {
    logger.info({ provider: this.name }, "Contest provider started");

    if (!env.INLABS_EMAIL || !env.INLABS_PASSWORD) {
      logger.warn({ provider: this.name }, "INLABS credentials not configured, skipping");
      return [];
    }

    const sessionCookie = await login();
    const zipBuffer = await downloadTodayZip(sessionCookie);

    if (!zipBuffer) {
      logger.info({ provider: this.name }, "No DOU edition available for today");
      return [];
    }

    const articles = extractArticles(zipBuffer);
    const candidates = articles
      .map((raw) => ({ raw, contest: normalizeDouArticle(raw) }))
      .filter((candidate): candidate is { raw: RawDouArticle; contest: NormalizedContest } => candidate.contest !== undefined);

    // The keyword heuristics above are deliberately loose (a document mentioning "tecnologia da
    // informação" says nothing about whether the posting itself is TI-specific or still open), so
    // every candidate gets a final LLM confirmation before it can reach a real group.
    const confirmed = await Promise.all(
      candidates.map(async ({ raw, contest }) => {
        const bodyText = stripHtml(raw.texto);
        const classification = await classifyContestNotice(raw.identifica, bodyText.slice(0, LEAD_SECTION_LENGTH));

        if (!classification.include) {
          logger.info(
            { provider: this.name, externalId: raw.idMateria, reason: classification.reason },
            "Contest candidate excluded by classifier"
          );
          return undefined;
        }

        return contest;
      })
    );

    const contests = confirmed.filter((contest): contest is NormalizedContest => contest !== undefined);

    logger.info(
      { provider: this.name, articles: articles.length, candidates: candidates.length, count: contests.length },
      "Contest provider completed"
    );
    return contests;
  }
}

async function login(): Promise<string> {
  const response = await fetch(loginUrl, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "user-agent": "fulldev-bot/0.1.0"
    },
    body: new URLSearchParams({ email: env.INLABS_EMAIL, password: env.INLABS_PASSWORD }),
    redirect: "manual"
  });

  const cookies = response.headers.getSetCookie();
  const sessionCookie = cookies.map((cookie) => /inlabs_session_cookie=([^;]+)/.exec(cookie)?.[1]).find((value) => Boolean(value));

  if (!sessionCookie) {
    throw new Error("INLABS login failed - check INLABS_EMAIL/INLABS_PASSWORD");
  }

  return sessionCookie;
}

async function downloadTodayZip(sessionCookie: string): Promise<Buffer | undefined> {
  const today = formatDate(new Date());
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);

  try {
    const response = await fetch(`${downloadUrl}?p=${today}&dl=${today}-${secao}.zip`, {
      signal: controller.signal,
      headers: {
        cookie: `inlabs_session_cookie=${sessionCookie}`,
        origem: originHeaderValue,
        "user-agent": "fulldev-bot/0.1.0"
      }
    });

    if (response.status === 404) {
      return undefined;
    }

    if (!response.ok) {
      throw new Error(`INLABS download failed with HTTP ${response.status}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer);
  } finally {
    clearTimeout(timeout);
  }
}

function extractArticles(zipBuffer: Buffer): RawDouArticle[] {
  const zip = new AdmZip(zipBuffer);
  const entries = zip.getEntries().filter((entry) => entry.entryName.toLowerCase().endsWith(".xml"));

  return entries.map((entry) => parseArticleXml(entry.getData().toString("utf8"))).filter((article): article is RawDouArticle => article !== undefined);
}

function parseArticleXml(xml: string): RawDouArticle | undefined {
  const $ = cheerio.load(xml, { xmlMode: true });
  const article = $("article").first();

  if (article.length === 0) {
    return undefined;
  }

  const idMateria = article.attr("idMateria");
  const pubDate = article.attr("pubDate");

  if (!idMateria || !pubDate) {
    return undefined;
  }

  return {
    idMateria,
    pubDate,
    artCategory: article.attr("artCategory") ?? "",
    pdfPage: article.attr("pdfPage") ?? "",
    identifica: $("Identifica").text().trim(),
    texto: $("Texto").text()
  };
}

// How far into the body to look for the TI-relevance/exclusion signals. A concurso público edital
// states its subject and the role(s) it covers up front; checking only this lead section (rather
// than the whole document) avoids false positives from documents that mention an unrelated TI
// department deep inside a long multi-page list of subjects or annexes.
const LEAD_SECTION_LENGTH = 500;

export function normalizeDouArticle(raw: RawDouArticle): NormalizedContest | undefined {
  const bodyText = stripHtml(raw.texto);
  const fullText = `${raw.identifica} ${bodyText}`;
  const leadSection = `${raw.identifica} ${bodyText.slice(0, LEAD_SECTION_LENGTH)}`;

  if (!isPublicContestNotice(fullText) || isGenericOrClosedNotice(leadSection) || !isTiRelevant(leadSection)) {
    return undefined;
  }

  return {
    externalId: raw.idMateria,
    source: "INLABS-DOU",
    organ: raw.artCategory || "Diário Oficial da União",
    title: raw.identifica || "Edital de concurso público",
    summary: bodyText.length > 0 ? summarize(bodyText, 160) : undefined,
    url: raw.pdfPage,
    fingerprint: createContestFingerprint({ source: "INLABS-DOU", externalId: raw.idMateria }),
    publishedAt: parseBrDate(raw.pubDate),
    discoveredAt: new Date()
  };
}

function parseBrDate(value: string): Date {
  const [day, month, year] = value.split("/").map(Number);
  return new Date(year, month - 1, day);
}

function formatDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
