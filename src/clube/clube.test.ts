import assert from "node:assert/strict";
import { test } from "node:test";
import type { WAMessage } from "@whiskeysockets/baileys";
import { createAttemptLimiter } from "./attempt-limiter.js";
import { buildCommandReply, isTokenQuestion, parseClubeCommand } from "./clube-commands.js";
import { applyTokenToDescription, buildClubeVideoAnnouncement } from "./clube-content.js";
import { createClubeListener } from "./clube-listener.js";
import { clubeTokensMatch, generateClubeToken, normalizeClubeToken } from "./clube-token.js";
import type { ClubeTokenRecord, ClubeTokenRepositoryLike } from "./clube-token.repository.js";
import { ClubeRotationService } from "./clube-rotation.service.js";
import { ClubeTokenService } from "./clube-token.service.js";

const DAY = 24 * 60 * 60 * 1000;

class MemoryRepository implements ClubeTokenRepositoryLike {
  rows: ClubeTokenRecord[] = [];
  constructor(private readonly clock: { now: Date }) {}
  async insert(token: string, expiresAt: Date): Promise<ClubeTokenRecord> {
    await Promise.resolve();
    const row = { token, createdAt: new Date(this.clock.now), expiresAt };
    this.rows.unshift(row);
    return row;
  }
  async latest(): Promise<ClubeTokenRecord | undefined> {
    await Promise.resolve();
    return this.rows[0];
  }
  async expiringAfter(at: Date): Promise<ClubeTokenRecord[]> {
    await Promise.resolve();
    return this.rows.filter((row) => row.expiresAt.getTime() > at.getTime());
  }
}

function buildService() {
  const clock = { now: new Date("2026-12-01T08:00:00Z") };
  let counter = 0;
  const service = new ClubeTokenService({
    repository: new MemoryRepository(clock),
    rotationDays: 14,
    graceHours: 24,
    generate: () => `luta-AAAAA-0000${++counter}`,
    now: () => clock.now
  });
  return { clock, service };
}

void test("generated tokens are readable and unique-looking", () => {
  const token = generateClubeToken();
  assert.match(token, /^luta-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.notEqual(token, generateClubeToken());
});

void test("token comparison ignores case, spaces and dashes", () => {
  assert.equal(normalizeClubeToken(" Luta-AB12C-DE34F "), "lutaab12cde34f");
  assert.equal(clubeTokensMatch("LUTA ab12c de34f", "luta-AB12C-DE34F"), true);
  assert.equal(clubeTokensMatch("luta-AB12C-DE34G", "luta-AB12C-DE34F"), false);
  assert.equal(clubeTokensMatch("", ""), false);
});

void test("rotation creates a token once and keeps it for the whole period", async () => {
  const { clock, service } = buildService();

  const first = await service.rotateIfNeeded();
  assert.equal(first.rotated, true);

  clock.now = new Date(clock.now.getTime() + 13 * DAY);
  const again = await service.rotateIfNeeded();
  assert.equal(again.rotated, false);
  assert.equal(again.current.token, first.current.token);
});

void test("after 14 days a new token is generated and the old one survives only the grace window", async () => {
  const { clock, service } = buildService();
  const first = await service.rotateIfNeeded();

  clock.now = new Date(clock.now.getTime() + 14 * DAY + 60_000);
  const second = await service.rotateIfNeeded();
  assert.equal(second.rotated, true);
  assert.notEqual(second.current.token, first.current.token);

  assert.ok(await service.validate(second.current.token));
  assert.ok(await service.validate(first.current.token), "old token still valid inside the grace window");

  clock.now = new Date(clock.now.getTime() + 2 * DAY);
  assert.equal(await service.validate(first.current.token), undefined, "old token rejected after grace");
  assert.equal(await service.validate("luta-WRONG-WRONG"), undefined);
});

void test("rotation announces the token only when it rotates, but keeps syncing the descriptions every run", async () => {
  const { service } = buildService();
  const queued: string[] = [];
  const described: string[] = [];
  const rotation = new ClubeRotationService({
    tokens: service,
    group: "club@g.us",
    descriptionGroups: ["other@g.us"],
    queue: {
      enqueue: async (input) => {
        await Promise.resolve();
        queued.push(String((input.payload as { text: string }).text));
        return {} as never;
      }
    },
    updateDescription: async (jid, token) => {
      await Promise.resolve();
      described.push(`${jid}:${token}`);
    }
  });

  assert.deepEqual(await rotation.run(), { rotated: true });
  assert.equal(queued.length, 1);
  assert.match(queued[0] ?? "", /luta-AAAAA-00001/);
  assert.deepEqual(described, ["club@g.us:luta-AAAAA-00001", "other@g.us:luta-AAAAA-00001"]);

  assert.deepEqual(await rotation.run(), { rotated: false });
  assert.equal(queued.length, 1, "no second announcement while the token is still valid");
  assert.deepEqual(
    described,
    ["club@g.us:luta-AAAAA-00001", "other@g.us:luta-AAAAA-00001", "club@g.us:luta-AAAAA-00001", "other@g.us:luta-AAAAA-00001"],
    "description sync repeats even without a rotation, so a boot where it failed before WhatsApp connected gets repaired next run"
  );
});

void test("description keeps existing text and replaces only the token line", () => {
  assert.equal(applyTokenToDescription(undefined, "luta-A"), "🔑 Senha do Clube da Luta: luta-A");
  assert.equal(
    applyTokenToDescription("Estudos e dicas", "luta-A"),
    "Estudos e dicas\n\n🔑 Senha do Clube da Luta: luta-A"
  );
  assert.equal(
    applyTokenToDescription("Estudos e dicas\n\n🔑 Senha do Clube da Luta: luta-A", "luta-B"),
    "Estudos e dicas\n\n🔑 Senha do Clube da Luta: luta-B"
  );
});

void test("commands and aliases are recognised", () => {
  assert.equal(parseClubeCommand("/help"), "help");
  assert.equal(parseClubeCommand("/Senha"), "senha");
  assert.equal(parseClubeCommand("/discord agora"), "discord");
  assert.equal(parseClubeCommand("/regras"), "regras");
  assert.equal(parseClubeCommand("/inexistente"), undefined);
  assert.equal(parseClubeCommand("oi /help"), undefined);
});

void test("password questions are detected without firing on ordinary chatter", () => {
  assert.equal(isTokenQuestion("qual a senha?"), true);
  assert.equal(isTokenQuestion("alguém me passa o token"), true);
  assert.equal(isTokenQuestion("esqueci a chave do site"), true);
  assert.equal(isTokenQuestion("hoje estudei sobre hash de senha no backend"), false);
  assert.equal(isTokenQuestion("/senha"), false);
  assert.equal(isTokenQuestion(undefined), false);
});

void test("/senha with no active token says so instead of failing", () => {
  assert.match(buildCommandReply("senha", undefined), /Ainda não tenho/);
});

function message(text: string, overrides: Partial<{ group: string; sender: string; fromMe: boolean }> = {}): WAMessage {
  return {
    key: {
      remoteJid: overrides.group ?? "club@g.us",
      participant: overrides.sender ?? "5511999990000@s.whatsapp.net",
      fromMe: overrides.fromMe ?? false,
      id: "x"
    },
    message: { conversation: text }
  };
}

void test("listener replies to /senha and to a password question, only in the Clube group", async () => {
  const sent: Array<{ group: string; text: string }> = [];
  let clock = 0;
  const listener = createClubeListener({
    group: "club@g.us",
    tokens: { getCurrent: () => Promise.resolve({ token: "luta-AAAAA-BBBBB", createdAt: new Date(), expiresAt: new Date("2026-12-20T00:00:00Z") }) },
    queue: {
      enqueue: async (input) => {
        await Promise.resolve();
        sent.push({ group: input.destinationGroup, text: String((input.payload as { text: string }).text) });
        return {} as never;
      }
    },
    resolveSenderJid: (jid) => Promise.resolve(jid),
    now: () => clock
  });

  await listener(message("/senha"));
  await listener(message("qual a senha?"));
  await listener(message("qual a senha?"));
  clock += 11 * 60 * 1000;
  await listener(message("qual a senha?"));
  await listener(message("/senha", { group: "outro@g.us" }));
  await listener(message("/senha", { fromMe: true }));
  await listener(message("bom dia pessoal"));

  assert.equal(sent.length, 3, "command + first question + question after cooldown");
  assert.ok(sent.every((entry) => entry.group === "club@g.us"));
  assert.ok(sent.every((entry) => entry.text.includes("luta-AAAAA-BBBBB")));
});

void test("attempt limiter caps per key and per window", () => {
  let now = 0;
  const limiter = createAttemptLimiter({ maxPerKey: 2, maxGlobal: 3, windowMs: 1000, now: () => now });
  assert.equal(limiter.attempt("a"), true);
  assert.equal(limiter.attempt("a"), true);
  assert.equal(limiter.attempt("a"), false);
  assert.equal(limiter.attempt("b"), false, "global cap reached");
  now = 1001;
  assert.equal(limiter.attempt("a"), true, "window reset");
});

void test("the video announcement includes the title, description and site link", () => {
  const text = buildClubeVideoAnnouncement({ title: "Como aprender a aprender", description: "Dicas de estudo." });

  assert.match(text, /Como aprender a aprender/);
  assert.match(text, /Dicas de estudo\./);
  assert.match(text, /clube-da-luta/);
});

void test("the video announcement names the speaker when there is one", () => {
  const text = buildClubeVideoAnnouncement({
    title: "Título",
    description: "Descrição",
    speaker: { name: "Fulano", role: "Dev no Banco X" }
  });

  assert.match(text, /Com Fulano \(Dev no Banco X\)\./);
});
