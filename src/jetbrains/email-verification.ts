import { randomInt } from "node:crypto";

const CODE_TTL_MS = 10 * 60_000;
const RESEND_COOLDOWN_MS = 60_000;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const MAX_SENDS_PER_EMAIL_HOUR = 3;
// Below the mail provider's free daily quota (100).
const MAX_SENDS_PER_DAY = 80;
const MAX_GUESSES = 5;

// The most common throwaway inboxes; they would receive the code like any other address.
const DISPOSABLE_DOMAINS = new Set([
  "10minutemail.com",
  "guerrillamail.com",
  "mailinator.com",
  "sharklasers.com",
  "tempmail.com",
  "temp-mail.org",
  "yopmail.com",
  "trashmail.com",
  "getnada.com",
  "maildrop.cc"
]);

/**
 * One key per inbox: "+tag" aliases (and dots, on Gmail) all deliver to the same person, so they
 * must not count as different people.
 */
export function canonicalEmail(email: string): string {
  const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
  const base = local.split("+")[0] ?? "";

  if (domain === "gmail.com" || domain === "googlemail.com") {
    return `${base.replaceAll(".", "")}@gmail.com`;
  }

  return `${base}@${domain}`;
}

export function isDisposableEmail(email: string): boolean {
  return DISPOSABLE_DOMAINS.has(email.trim().toLowerCase().split("@")[1] ?? "");
}

type Pending = { code: string; expiresAt: number; guesses: number };

// In memory on purpose (single bot instance): after a restart people just ask for a new code.
export function createEmailVerification(options: { now?: () => number; generate?: () => string } = {}) {
  const now = options.now ?? (() => Date.now());
  const generate = options.generate ?? (() => String(randomInt(1_000_000)).padStart(6, "0"));
  const pending = new Map<string, Pending>();
  const sends = new Map<string, number[]>();
  let daySends: number[] = [];

  return {
    /** A new code for this inbox, or undefined when it (or the whole day) hit the sending limit. */
    issue(email: string): string | undefined {
      const at = now();
      const recent = (sends.get(email) ?? []).filter((sent) => at - sent < HOUR_MS);
      daySends = daySends.filter((sent) => at - sent < DAY_MS);
      const last = recent.at(-1);

      if (
        (last !== undefined && at - last < RESEND_COOLDOWN_MS) ||
        recent.length >= MAX_SENDS_PER_EMAIL_HOUR ||
        daySends.length >= MAX_SENDS_PER_DAY
      ) {
        return undefined;
      }

      const code = generate();
      sends.set(email, [...recent, at]);
      daySends.push(at);
      pending.set(email, { code, expiresAt: at + CODE_TTL_MS, guesses: 0 });
      return code;
    },

    confirm(email: string, code: string): boolean {
      const entry = pending.get(email);
      if (!entry || entry.expiresAt <= now() || entry.guesses >= MAX_GUESSES) {
        return false;
      }

      entry.guesses += 1;
      return entry.code === code.trim();
    }
  };
}
