import { bold, italic, SECTION_DIVIDER } from "../shared/whatsapp-format.js";
import type { NormalizedContest } from "./contest.types.js";

export function formatContestMessage(contest: NormalizedContest): string {
  const lines = [`🏛️ ${bold("Concurso público")}`, "", bold(contest.title), contest.organ];

  if (contest.summary) {
    lines.push("", italic(contest.summary));
  }

  lines.push("", SECTION_DIVIDER, "", `🔗 ${bold("Edital:")}`, contest.url, "", "Fonte: Diário Oficial da União");

  return lines.join("\n");
}

// Same contest facts as formatContestMessage - every group gets the identical posting - plus an
// extra line inviting the college group specifically to check out the FullDev community.
const FACULTY_COMMUNITY_INVITE = `🚀 Quer trocar ideia com outros devs, indicações de vaga e conteúdo todo dia? Conheça a comunidade FullDev: https://fulldev.com.br`;

export function formatContestMessageForFaculty(contest: NormalizedContest): string {
  return `${formatContestMessage(contest)}\n\n${FACULTY_COMMUNITY_INVITE}`;
}
