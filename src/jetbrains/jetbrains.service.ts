import { randomInt } from "node:crypto";
import { env } from "../config/env.js";
import { clubeTokensMatch } from "../clube/clube-token.js";
import { queueService } from "../queue/queue.service.js";
import type { QueueMessage } from "../queue/queue.types.js";
import { logger } from "../shared/logger.js";
import { sendCodeWithResend, sendLicenseWithResend, type SendCode, type SendLicense } from "./email-sender.js";
import { canonicalEmail, createEmailVerification, isDisposableEmail } from "./email-verification.js";
import { JetbrainsRepository, type JetbrainsRepositoryLike } from "./jetbrains.repository.js";

const PASSWORD_KEY = "jetbrains_password";
const ANNOUNCED_KEY = "jetbrains_announced:";
// No 0/O/1/I/L: the password is read off a WhatsApp message and typed by hand.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export type RedeemResult =
  | { status: "ok"; code: string }
  | { status: "invalid_password" }
  | { status: "invalid_code" }
  | { status: "sold_out" };

export type RequestCodeResult = {
  status: "sent" | "invalid_password" | "invalid_email" | "too_many_attempts" | "unavailable";
};

export type JetbrainsServiceOptions = {
  repository?: JetbrainsRepositoryLike;
  queue?: { enqueue(input: Parameters<typeof queueService.enqueue>[0]): Promise<QueueMessage> };
  codes?: string[];
  groups?: string[];
  siteUrl?: string;
  /** Whether redeeming needs an e-mailed code. Defaults to: the mail provider is configured. */
  emailCheck?: boolean;
  sendCode?: SendCode;
  sendLicense?: SendLicense;
  verification?: ReturnType<typeof createEmailVerification>;
  recovery?: ReturnType<typeof createEmailVerification>;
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
  private readonly verification: ReturnType<typeof createEmailVerification>;
  // Separate codes and quota: asking to recover must neither redeem nor use up the redeem limits.
  private readonly recovery: ReturnType<typeof createEmailVerification>;
  private readonly licenseMailedAt = new Map<string, number>();

  constructor(private readonly options: JetbrainsServiceOptions = {}) {
    this.verification = options.verification ?? createEmailVerification();
    this.recovery = options.recovery ?? createEmailVerification();
  }

  /** Mails a one-time code. Requires the group password, so strangers cannot trigger e-mails. */
  async requestCode(input: { email: string; password: string }): Promise<RequestCodeResult> {
    if (!(await this.passwordMatches(input.password))) {
      return { status: "invalid_password" };
    }

    if (isDisposableEmail(input.email)) {
      return { status: "invalid_email" };
    }

    const code = this.verification.issue(canonicalEmail(input.email));
    if (!code) {
      return { status: "too_many_attempts" };
    }

    try {
      await (this.options.sendCode ?? sendCodeWithResend)(input.email.trim(), code);
    } catch (error) {
      logger.error({ err: error }, "Could not send the JetBrains verification e-mail");
      return { status: "unavailable" };
    }

    return { status: "sent" };
  }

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

  async redeem(input: { name: string; email: string; password: string; emailCode: string }): Promise<RedeemResult> {
    if (!(await this.passwordMatches(input.password))) {
      return { status: "invalid_password" };
    }

    const email = canonicalEmail(input.email);
    if (this.emailCheck && !this.verification.confirm(email, input.emailCode)) {
      return { status: "invalid_code" };
    }

    // Asking again with the same email returns the same code, so a closed tab loses nothing.
    const existing = await this.findLicense(input.email);
    if (existing) {
      this.mailLicense(input.email, existing);
      return { status: "ok", code: existing };
    }

    try {
      const code = await this.repository.claim(input.name.trim(), email);
      if (!code) {
        return { status: "sold_out" };
      }
      this.mailLicense(input.email, code);
      return { status: "ok", code };
    } catch (error) {
      // Double submit: the unique email constraint rejected the second claim.
      const code = await this.repository.findByEmail(email);
      if (code) {
        return { status: "ok", code };
      }
      throw error;
    }
  }

  /**
   * For whoever lost their license: no group password needed, the inbox is the proof. The answer is
   * the same whether or not the e-mail redeemed anything, so it does not reveal who did.
   */
  async requestRecovery(email: string): Promise<RequestCodeResult> {
    const code = this.recovery.issue(canonicalEmail(email));
    if (!code) {
      return { status: "too_many_attempts" };
    }

    if (await this.findLicense(email)) {
      // Not awaited: the response time must not tell the two cases apart either.
      void (this.options.sendCode ?? sendCodeWithResend)(email.trim(), code).catch((error: unknown) => {
        logger.error({ err: error }, "Could not send the JetBrains recovery e-mail");
      });
    }

    return { status: "sent" };
  }

  async recover(input: { email: string; emailCode: string }): Promise<RedeemResult> {
    if (!this.recovery.confirm(canonicalEmail(input.email), input.emailCode)) {
      return { status: "invalid_code" };
    }

    const code = await this.findLicense(input.email);
    return code ? { status: "ok", code } : { status: "invalid_code" };
  }

  /** Public data for the page. The ranking (names only) shows once every license is gone. */
  async counts(): Promise<{ claimed: number; total: number; emailCheck: boolean; ranking: string[] }> {
    const total = await this.repository.countTotal();
    const claimed = total - (await this.repository.countAvailable());
    const ranking = total > 0 && claimed === total ? await this.repository.listClaimedNames() : [];
    return { claimed, total, emailCheck: this.emailCheck, ranking };
  }

  /**
   * A copy of the license for the person to keep. At most one per hour per inbox, and never awaited:
   * the license is already on screen, so a mail failure must not turn the redeem into an error.
   */
  private mailLicense(email: string, license: string): void {
    const key = canonicalEmail(email);
    const last = this.licenseMailedAt.get(key);
    if (!this.emailCheck || (last !== undefined && Date.now() - last < 3_600_000)) {
      return;
    }

    this.licenseMailedAt.set(key, Date.now());
    void (this.options.sendLicense ?? sendLicenseWithResend)(email.trim(), license).catch((error: unknown) => {
      this.licenseMailedAt.delete(key);
      logger.error({ err: error }, "Could not e-mail the JetBrains license");
    });
  }

  private get emailCheck(): boolean {
    return this.options.emailCheck ?? Boolean(env.RESEND_API_KEY && env.JETBRAINS_EMAIL_FROM);
  }

  private async findLicense(email: string): Promise<string | undefined> {
    // Claims made before e-mails were canonicalized are stored just lowercased.
    return (
      (await this.repository.findByEmail(canonicalEmail(email))) ??
      (await this.repository.findByEmail(email.trim().toLowerCase()))
    );
  }

  private async passwordMatches(candidate: string): Promise<boolean> {
    const expected = await this.repository.getValue(PASSWORD_KEY);
    return expected !== undefined && clubeTokensMatch(candidate, expected);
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
