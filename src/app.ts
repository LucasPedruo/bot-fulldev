import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import Fastify, { type FastifyInstance } from "fastify";
import { env } from "./config/env.js";
import { checkDatabase } from "./database/client.js";
import { createAttemptLimiter } from "./clube/attempt-limiter.js";
import type { RedeemResult } from "./jetbrains/jetbrains.service.js";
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
  redeemJetbrains?: (input: { name: string; email: string; password: string }) => Promise<RedeemResult>;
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

  app.post("/public/jetbrains/redeem", async (request, reply) => {
    const forwarded = request.headers["x-forwarded-for"];
    const key = (Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(",")[0])?.trim() || request.ip;

    if (!jetbrainsLimiter.attempt(key)) {
      return reply.code(429).send({ status: "too_many_attempts" });
    }

    const body = (request.body ?? {}) as { name?: unknown; email?: unknown; password?: unknown };
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim() : "";
    const password = typeof body.password === "string" ? body.password.slice(0, 64) : "";
    const validEmail = email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

    if (!name || name.length > 120 || !validEmail || !password || !options.redeemJetbrains) {
      return reply.code(400).send({ status: "invalid_request" });
    }

    return options.redeemJetbrains({ name, email, password });
  });

  return app;
}
