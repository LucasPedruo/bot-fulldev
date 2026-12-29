import { randomInt } from "node:crypto";
import { env } from "../config/env.js";
import { clubeTokensMatch } from "../clube/clube-token.js";
import { queueService } from "../queue/queue.service.js";
import type { QueueMessage } from "../queue/queue.types.js";
import { logger } from "../shared/logger.js";
import { JetbrainsRepository, type JetbrainsRepositoryLike } from "./jetbrains.repository.js";

const PASSWORD_KEY = "jetbrains_password";
const ANNOUNCED_KEY = "jetbrains_announced:";
// No 0/O/1/I/L: the password is read off a WhatsApp message and typed by hand.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export type RedeemResult =
  | { status: "ok"; code: string }
  | { status: "invalid_password" }
  | { status: "sold_out" };

export type JetbrainsServiceOptions = {
  repository?: JetbrainsRepositoryLike;
  queue?: { enqueue(input: Parameters<typeof queueService.enqueue>[0]): Promise<QueueMessage> };
  codes?: string[];
  groups?: string[];
  siteUrl?: string;
};

export function generateJetbrainsPassword(): string {
  const chunk = () => Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `jet-${chunk()}-${chunk()}`;
}

export function buildJetbrainsAnnouncement(available: number, password: string, siteUrl: string): string {
  return [
    "🎁 *Licenças JetBrains de graça!*",
    "",
    `Temos ${available} licenças pessoais de 1 ano (IntelliJ IDEA Ultimate, WebStorm, PyCharm Pro, Rider, DataGrip e outras).`,
    "",
    `Resgate em ${siteUrl}`,
    `Senha: *${password}*`,
    "",
    "É uma por pessoa, por ordem de chegada."
  ].join("\n");
}

export class JetbrainsService {
  constructor(private readonly options: JetbrainsServiceOptions = {}) {}

  /**
   * Loads the codes from the environment, creates the password once and announces the giveaway
   * once per group. Safe to run on every boot.
   */
  async start(): Promise<{ announced: number }> {
    await this.repository.addCodes(this.options.codes ?? env.JETBRAINS_CODES);
    const password = await this.password();
    const available = await this.repository.countAvailable();
    if (available === 0) {
      return { announced: 0 };
    }

    const queue = this.options.queue ?? queueService;
    const text = buildJetbrainsAnnouncement(available, password, this.options.siteUrl ?? env.JETBRAINS_SITE_URL);
    let announced = 0;

    for (const group of this.options.groups ?? env.JETBRAINS_ANNOUNCE_GROUPS) {
      const key = `${ANNOUNCED_KEY}${group}`;
      if ((await this.repository.getValue(key)) !== undefined) {
        continue;
      }

      await queue.enqueue({ type: "manual", destinationGroup: group, payload: { text } });
      await this.repository.insertValue(key, new Date().toISOString());
      announced += 1;
    }

    logger.info({ available, announced }, "JetBrains giveaway ready");
    return { announced };
  }

  async redeem(input: { name: string; email: string; password: string }): Promise<RedeemResult> {
    const expected = await this.repository.getValue(PASSWORD_KEY);
    if (!expected || !clubeTokensMatch(input.password, expected)) {
      return { status: "invalid_password" };
    }

    const email = input.email.trim().toLowerCase();
    // Asking again with the same email returns the same code, so a closed tab loses nothing.
    const existing = await this.repository.findByEmail(email);
    if (existing) {
      return { status: "ok", code: existing };
    }

    try {
      const code = await this.repository.claim(input.name.trim(), email);
      return code ? { status: "ok", code } : { status: "sold_out" };
    } catch (error) {
      // Double submit: the unique email constraint rejected the second claim.
      const code = await this.repository.findByEmail(email);
      if (code) {
        return { status: "ok", code };
      }
      throw error;
    }
  }

  private async password(): Promise<string> {
    await this.repository.insertValue(PASSWORD_KEY, generateJetbrainsPassword());
    const password = await this.repository.getValue(PASSWORD_KEY);
    if (!password) {
      throw new Error("Failed to store the JetBrains password");
    }
    return password;
  }

  private get repository(): JetbrainsRepositoryLike {
    return (this.options.repository ??= new JetbrainsRepository());
  }
}

export const jetbrainsService = new JetbrainsService();
