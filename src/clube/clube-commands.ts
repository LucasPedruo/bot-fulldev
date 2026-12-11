import type { ClubeTokenRecord } from "./clube-token.repository.js";
import {
  buildDiscordMessage,
  buildHelpMessage,
  buildNetworkMessage,
  buildRulesMessage,
  buildSiteMessage,
  buildTokenMessage,
  buildTokenUnavailableMessage
} from "./clube-content.js";

export type ClubeCommand = "help" | "senha" | "discord" | "regras" | "site" | "grupos";

const aliases: Record<string, ClubeCommand> = {
  help: "help",
  ajuda: "help",
  comandos: "help",
  senha: "senha",
  token: "senha",
  chave: "senha",
  discord: "discord",
  regras: "regras",
  regra: "regras",
  site: "site",
  videos: "site",
  roadmap: "site",
  grupos: "grupos",
  grupo: "grupos",
  networking: "grupos"
};

function strip(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

export function parseClubeCommand(text: string | undefined): ClubeCommand | undefined {
  const match = text?.trim().match(/^\/([a-zA-ZÀ-ú]+)(?:\s|$)/);
  return match?.[1] ? aliases[strip(match[1])] : undefined;
}

// "qual a senha?", "alguém passa o token?", "esqueci a chave" - the bot answers these on its own so
// nobody has to wait for an admin. Kept strict (short message + ask-word + the word) to avoid
// firing on chatter that merely mentions a password.
export function isTokenQuestion(text: string | undefined): boolean {
  if (!text) {
    return false;
  }

  const normalized = strip(text).trim();
  if (normalized.length === 0 || normalized.length > 140 || normalized.startsWith("/")) {
    return false;
  }

  const mentionsToken = /\b(senha|token|chave)\b/.test(normalized);
  const asking =
    normalized.includes("?") ||
    /\b(qual|cade|me (passa|manda|envia|ajuda)|alguem (tem|sabe|passa|manda)|esqueci|perdi|preciso|quero|onde)\b/.test(
      normalized
    );

  return mentionsToken && asking;
}

export function buildCommandReply(command: ClubeCommand, token: ClubeTokenRecord | undefined): string {
  switch (command) {
    case "help":
      return buildHelpMessage();
    case "senha":
      return token ? buildTokenMessage(token.token, token.expiresAt) : buildTokenUnavailableMessage();
    case "discord":
      return buildDiscordMessage();
    case "regras":
      return buildRulesMessage();
    case "site":
      return buildSiteMessage();
    case "grupos":
      return buildNetworkMessage();
  }
}
