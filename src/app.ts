import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { env } from "./config/env.js";
import { checkDatabase } from "./database/client.js";
import { createAttemptLimiter } from "./clube/attempt-limiter.js";
import type { RedeemResult, RequestCodeResult } from "./jetbrains/jetbrains.service.js";
import { statsService, type StatsService } from "./stats/stats.service.js";

export type ReadinessState = {
  worker: "ready" | "not_started" | "stopped" | "not_configured";
  whatsapp: "not_configured" | "connecting" | "qr_pending" | "connected" | "disconnected" | "logged_out";
};

export type AppOptions = {
  getWhatsAppStatus?: () => ReadinessState["whatsapp"];
  getWorkerStatus?: () => ReadinessState["worker"];
  computeDailyStats?: StatsService["computeDailyStats"];
  /** Returns the expiry of the matching Clube da Luta token, or undefined when it is not valid. */
  verifyClubeToken?: (token: string) => Promise<{ validUntil: Date } | undefined>;
  countJetbrains?: () => Promise<{ claimed: number; total: number; emailCheck: boolean; ranking: string[] }>;
  requestJetbrainsRecovery?: (email: string) => Promise<RequestCodeResult>;
  recoverJetbrains?: (input: { email: string; emailCode: string }) => Promise<RedeemResult>;
  requestJetbrainsCode?: (input: { email: string; password: string }) => Promise<RequestCodeResult>;
  redeemJetbrains?: (input: {
    name: string;
    email: string;
    password: string;
    emailCode: string;
  }) => Promise<RedeemResult>;
};

export function buildApp(options: AppOptions = {}): FastifyInstance {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      base: {
        service: "fulldev-bot"
      },
      redact: {
        paths: ["DATABASE_URL", "*.password", "*.token", "*.secret", "*.credential"],
        censor: "[redacted]"
      }
    }
  });

  void app.register(helmet);
  void app.register(cors, {
    origin: env.PUBLIC_STATUS_ALLOWED_ORIGINS,
    methods: ["GET", "POST"]
  });

  app.get("/health", () => ({
    status: "ok",
    service: "fulldev-bot",
    time: new Date().toISOString()
  }));

  app.get("/ready", async (_request, reply) => {
    const checks: {
      postgres: "ok" | "error";
      worker: ReadinessState["worker"];
      whatsapp: ReadinessState["whatsapp"];
    } = {
      postgres: "ok",
      worker: options.getWorkerStatus?.() ?? "not_configured",
      whatsapp: options.getWhatsAppStatus?.() ?? "not_configured"
    };

    try {
      await checkDatabase();
    } catch (error) {
      checks.postgres = "error";
      app.log.error({ err: error }, "PostgreSQL readiness check failed");
    }

    const ready =
      checks.postgres === "ok" &&
      (checks.worker === "not_configured" || checks.worker === "ready") &&
      (checks.whatsapp === "not_configured" || checks.whatsapp === "connected");

    if (!ready) {
      return reply.code(503).send({
        status: "not_ready",
        checks
      });
    }

    return {
      status: "ready",
      checks,
      timezone: env.TZ
    };
  });

  const computeDailyStats = options.computeDailyStats ?? statsService.computeDailyStats.bind(statsService);

  // Public, read-only summary for the community site's bot status widget: connection state plus
  // what got posted today. No auth - nothing here is sensitive, it's the same counts the daily
  // WhatsApp summary message already shares with the groups.
  app.get("/public/status", async () => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const whatsappStatus = options.getWhatsAppStatus?.() ?? "not_configured";
    const today = await computeDailyStats(startOfToday);

    return {
      whatsapp: {
        status: whatsappStatus,
        online: whatsappStatus === "connected"
      },
      today,
      timezone: env.TZ,
      generatedAt: new Date().toISOString()
    };
  });

  // Gate for the site's /clube-da-luta page: the token is rotated by the bot and posted in the
  // group, so the site cannot hold it - it asks here. POST keeps the token out of URLs and logs;
  // attempts are rate limited because the token is the only thing standing between a stranger and
  // the page.
  const limiter = createAttemptLimiter({ maxPerKey: 10, maxGlobal: 120, windowMs: 60_000 });

  app.post("/public/clube/verify", async (request, reply) => {
    const forwarded = request.headers["x-forwarded-for"];
    const key = (Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(",")[0])?.trim() || request.ip;

    if (!limiter.attempt(key)) {
      return reply.code(429).send({ valid: false, error: "too_many_attempts" });
    }

    const body = request.body as { token?: unknown } | null;
    const token = typeof body?.token === "string" ? body.token.slice(0, 64) : "";

    if (!token || !options.verifyClubeToken) {
      return reply.code(400).send({ valid: false });
    }

    const result = await options.verifyClubeToken(token);
    return result ? { valid: true, validUntil: result.validUntil.toISOString() } : { valid: false };
  });

  const jetbrainsLimiter = createAttemptLimiter({ maxPerKey: 10, maxGlobal: 120, windowMs: 60_000 });
  // Each of these sends an e-mail, so one address on the internet gets far fewer of them.
  const jetbrainsMailLimiter = createAttemptLimiter({ maxPerKey: 5, maxGlobal: 60, windowMs: 3_600_000 });

  const clientKey = (request: FastifyRequest): string => {
    const forwarded = request.headers["x-forwarded-for"];
    return (Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(",")[0])?.trim() || request.ip;
  };

  const readForm = (body: unknown) => {
    const form = (body ?? {}) as { name?: unknown; email?: unknown; password?: unknown; emailCode?: unknown };
    const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
    const email = text(form.email);

    return {
      name: text(form.name),
      email: email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "",
      password: text(form.password).slice(0, 64),
      emailCode: text(form.emailCode).slice(0, 12)
    };
  };

  app.get("/public/jetbrains/status", async (_request, reply) => {
    if (!options.countJetbrains) {
      return reply.code(404).send();
    }

    return options.countJetbrains();
  });

  app.post("/public/jetbrains/code", async (request, reply) => {
    const { email, password } = readForm(request.body);

    if (!email || !password || !options.requestJetbrainsCode) {
      return reply.code(400).send({ status: "invalid_request" });
    }

    if (!jetbrainsMailLimiter.attempt(clientKey(request))) {
      return reply.code(429).send({ status: "too_many_attempts" });
    }

    return options.requestJetbrainsCode({ email, password });
  });

  app.post("/public/jetbrains/recover/code", async (request, reply) => {
    const { email } = readForm(request.body);

    if (!email || !options.requestJetbrainsRecovery) {
      return reply.code(400).send({ status: "invalid_request" });
    }

    if (!jetbrainsMailLimiter.attempt(clientKey(request))) {
      return reply.code(429).send({ status: "too_many_attempts" });
    }

    return options.requestJetbrainsRecovery(email);
  });

  app.post("/public/jetbrains/recover", async (request, reply) => {
    if (!jetbrainsLimiter.attempt(clientKey(request))) {
      return reply.code(429).send({ status: "too_many_attempts" });
    }

    const { email, emailCode } = readForm(request.body);

    if (!email || !emailCode || !options.recoverJetbrains) {
      return reply.code(400).send({ status: "invalid_request" });
    }

    return options.recoverJetbrains({ email, emailCode });
  });

  app.post("/public/jetbrains/redeem", async (request, reply) => {
    if (!jetbrainsLimiter.attempt(clientKey(request))) {
      return reply.code(429).send({ status: "too_many_attempts" });
    }

    const input = readForm(request.body);

    if (!input.name || input.name.length > 120 || !input.email || !input.password || !options.redeemJetbrains) {
      return reply.code(400).send({ status: "invalid_request" });
    }

    return options.redeemJetbrains(input);
  });

  return app;
}
