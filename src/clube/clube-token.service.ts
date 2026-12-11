import { env } from "../config/env.js";
import { generateClubeToken, clubeTokensMatch } from "./clube-token.js";
import {
  ClubeTokenRepository,
  type ClubeTokenRecord,
  type ClubeTokenRepositoryLike
} from "./clube-token.repository.js";

export type ClubeTokenServiceOptions = {
  repository?: ClubeTokenRepositoryLike;
  rotationDays?: number;
  graceHours?: number;
  generate?: () => string;
  now?: () => Date;
};

export type RotationResult = {
  current: ClubeTokenRecord;
  rotated: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export class ClubeTokenService {
  constructor(private readonly options: ClubeTokenServiceOptions = {}) {}

  /** The token members should be using right now, or undefined when none exists / it expired. */
  async getCurrent(): Promise<ClubeTokenRecord | undefined> {
    const latest = await this.repository.latest();
    return latest && latest.expiresAt.getTime() > this.now().getTime() ? latest : undefined;
  }

  /** Creates a fresh token only when there is no current one - safe to call on every boot/tick. */
  async rotateIfNeeded(): Promise<RotationResult> {
    const current = await this.getCurrent();
    if (current) {
      return { current, rotated: false };
    }

    const rotationDays = this.options.rotationDays ?? env.CLUBE_TOKEN_ROTATION_DAYS;
    const expiresAt = new Date(this.now().getTime() + rotationDays * DAY_MS);
    const created = await this.repository.insert((this.options.generate ?? generateClubeToken)(), expiresAt);

    return { current: created, rotated: true };
  }

  /** Valid = the current token, or one that rotated out less than the grace window ago. */
  async validate(candidate: string): Promise<ClubeTokenRecord | undefined> {
    const graceMs = (this.options.graceHours ?? env.CLUBE_TOKEN_GRACE_HOURS) * HOUR_MS;
    const tokens = await this.repository.expiringAfter(new Date(this.now().getTime() - graceMs));

    return tokens.find((record) => clubeTokensMatch(candidate, record.token));
  }

  private get repository(): ClubeTokenRepositoryLike {
    return (this.options.repository ??= new ClubeTokenRepository());
  }

  private now(): Date {
    return (this.options.now ?? (() => new Date()))();
  }
}

export const clubeTokenService = new ClubeTokenService();
