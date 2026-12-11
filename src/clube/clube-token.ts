import { randomInt, timingSafeEqual } from "node:crypto";

// No 0/O/1/I/L: the token is read off a WhatsApp message and typed by hand.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const PREFIX = "luta";

export function generateClubeToken(): string {
  const chunk = () =>
    Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

  return `${PREFIX}-${chunk()}-${chunk()}`;
}

// People paste it with stray spaces, different casing or without the dashes.
export function normalizeClubeToken(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function clubeTokensMatch(candidate: string, expected: string): boolean {
  const a = Buffer.from(normalizeClubeToken(candidate));
  const b = Buffer.from(normalizeClubeToken(expected));

  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}
