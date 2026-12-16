import { env } from "../config/env.js";
import { buildMentionTag } from "../shared/mentions.js";
import type { ClubeVideo } from "./clube-video.types.js";

const DESCRIPTION_MARKER = "🔑 Senha do Clube da Luta:";

export function formatExpiry(date: Date): string {
  return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: env.TZ }).format(date);
}

export function buildRulesMessage(): string {
  return [
    "*Regras do Clube da Luta*",
    "",
    "1. Aqui é só para estudos, dicas e crescimento em tecnologia.",
    "2. Respeito sempre. Sem ofensa, discriminação, política ou religião.",
    "3. Bagunça e assuntos aleatórios vão para o grupo principal de networking: /grupos",
    "4. Sem spam, divulgação, golpes ou pirataria.",
    "",
    `Reincidiu ${env.CLUBE_MODERATION_STRIKE_LIMIT}x? Você é removido do grupo.`
  ].join("\n");
}

export function buildHelpMessage(): string {
  return [
    "*Comandos do Clube da Luta*",
    "",
    "/senha - a senha atual para acessar o site do Clube",
    "/site - link do site com o roadmap dos vídeos",
    "/discord - link do nosso Discord",
    "/grupos - grupo principal de networking (para bater papo)",
    "/regras - regras do grupo",
    "/help - esta lista"
  ].join("\n");
}

export function buildTokenMessage(token: string, expiresAt: Date): string {
  return [
    `A senha atual do Clube da Luta é: *${token}*`,
    "",
    `Use em ${env.CLUBE_SITE_URL}`,
    `Vale até ${formatExpiry(expiresAt)}, depois vem uma nova aqui no grupo.`
  ].join("\n");
}

export function buildTokenUnavailableMessage(): string {
  return "Ainda não tenho uma senha ativa. Chama um admin que ele resolve.";
}

export function buildTokenAnnouncement(token: string, expiresAt: Date): string {
  return [
    "🔑 *Nova senha do Clube da Luta*",
    "",
    `*${token}*`,
    "",
    `Acesse ${env.CLUBE_SITE_URL} e use a senha para ver o roadmap dos vídeos. Vale até ${formatExpiry(expiresAt)}.`,
    "Perdeu a senha? Mande /senha aqui no grupo."
  ].join("\n");
}

export function buildWelcome(participantJids: string[]): { text: string; mentions: string[] } {
  const tags = participantJids.map(buildMentionTag).join(" ");

  return {
    text: [
      `Bem-vindo ao Clube da Luta, ${tags}! 🥊`,
      "",
      "Aqui é espaço para estudar, trocar dicas e crescer em tecnologia.",
      "Mande /regras para ver as regras e /help para ver o que eu faço. A senha do site é /senha."
    ].join("\n"),
    mentions: participantJids
  };
}

export function buildDiscordMessage(): string {
  return `Nosso Discord: ${env.CLUBE_DISCORD_URL}`;
}

export function buildSiteMessage(): string {
  return `Roadmap dos vídeos do Clube: ${env.CLUBE_SITE_URL}\nA senha é /senha`;
}

export function buildNetworkMessage(): string {
  return `Grupo principal de networking (papo livre de tecnologia): ${env.CLUBE_NETWORK_GROUP_URL}`;
}

export function buildClubeVideoAnnouncement(video: Pick<ClubeVideo, "title" | "description" | "speaker">): string {
  const lines = ["🎥 *Vídeo novo no Clube da Luta!*", "", `*${video.title}*`, video.description];

  if (video.speaker) {
    lines.push(`Com ${video.speaker.name} (${video.speaker.role}).`);
  }

  lines.push("", `Assista em ${env.CLUBE_SITE_URL} (/senha se precisar da senha).`);

  return lines.join("\n");
}

export function buildClubeWarningMessage(tag: string, strikes: number, limit: number): string {
  return [
    `${tag} sua mensagem foi removida: este grupo é só para estudos, dicas e crescimento em tecnologia.`,
    "",
    `Malha fina: ${strikes}/${limit}.`,
    "",
    `Para bater papo ou falar de outros assuntos, use o grupo principal de networking: ${env.CLUBE_NETWORK_GROUP_URL}`,
    "",
    `Ao chegar em ${limit}/${limit} você é removido do grupo.`
  ].join("\n");
}

export function buildClubeRemovalMessage(tag: string, limit: number, blockDays: number): string {
  return [
    `${tag} malha fina ${limit}/${limit}. Você está sendo removido do grupo.`,
    "",
    `Poderá voltar a entrar daqui a ${blockDays} dias. Até lá, pedidos de entrada não serão aceitos.`,
    "",
    "O Clube da Luta é focado em estudos, dicas e crescimento em tecnologia."
  ].join("\n");
}

/** Replaces (or appends) the token line in a group description, leaving the rest untouched. */
export function applyTokenToDescription(description: string | undefined, token: string): string {
  const line = `${DESCRIPTION_MARKER} ${token}`;
  const current = (description ?? "").trim();

  if (current.includes(DESCRIPTION_MARKER)) {
    return current
      .split("\n")
      .map((existing) => (existing.includes(DESCRIPTION_MARKER) ? line : existing))
      .join("\n");
  }

  return current.length > 0 ? `${current}\n\n${line}` : line;
}
