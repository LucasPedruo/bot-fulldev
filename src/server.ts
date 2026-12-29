import type { BaileysEventMap, WAMessage } from "@whiskeysockets/baileys";
import { createImageDescriptionListener } from "./accessibility/image-description-listener.js";
import { buildApp } from "./app.js";
import { env } from "./config/env.js";
import { closeDatabase } from "./database/client.js";
import { runMigrations } from "./database/migrate.js";
import { createClubeListener } from "./clube/clube-listener.js";
import { createClubeMembershipListener } from "./clube/clube-membership-listener.js";
import { clubeRotationService } from "./clube/clube-rotation.service.js";
import { clubeTokenService } from "./clube/clube-token.service.js";
import { clubeVideoService } from "./clube/clube-video.service.js";
import {
  buildClubeRemovalMessage,
  buildClubeWarningMessage
} from "./clube/clube-content.js";
import { isTokenQuestion, parseClubeCommand } from "./clube/clube-commands.js";
import { classifyClubeGroupMessage } from "./moderation/moderation.classifier.js";
import { jetbrainsService } from "./jetbrains/jetbrains.service.js";
import { createEventQnaListener } from "./events/event-qna-listener.js";
import { createFacultyRelayListener } from "./faculty/faculty-relay-listener.js";
import { createJobQnaListener } from "./jobs/job-qna-listener.js";
import {
  createJobsModerationListener,
  createNetworkingModerationListener,
  createWhatsAppModerationActions
} from "./moderation/moderation-listener.js";
import {
  buildJobsRemovalMessage,
  buildJobsWarningMessage,
  buildNetworkingRemovalMessage,
  buildNetworkingWarningMessage,
  ModerationService
} from "./moderation/moderation.service.js";
import { createGroupIntroductionListener } from "./networking/group-introduction-listener.js";
import { introductionBackfillService } from "./networking/introduction-backfill.service.js";
import { createJoinRequestListener } from "./networking/join-request-listener.js";
import { createNetworkingMembershipListener } from "./networking/membership-listener.js";
import { createNetworkingMessageListener } from "./networking/message-listener.js";
import { queueWorker } from "./queue/queue.worker.js";
import { releaseAnnouncerService } from "./release/release-announcer.service.js";
import { clubeScheduler } from "./scheduler/clube.scheduler.js";
import { clubeVideosScheduler } from "./scheduler/clube-videos.scheduler.js";
import { contestsScheduler } from "./scheduler/contests.scheduler.js";
import { eventCleanupScheduler } from "./scheduler/event-cleanup.scheduler.js";
import { eventRemindersScheduler } from "./scheduler/event-reminders.scheduler.js";
import { eventsScheduler } from "./scheduler/events.scheduler.js";
import { jobsScheduler } from "./scheduler/jobs.scheduler.js";
import { joinRequestsScheduler } from "./scheduler/join-requests.scheduler.js";
import { networkingScheduledScheduler } from "./scheduler/networking-scheduled.scheduler.js";
import { logger } from "./shared/logger.js";
import { whatsapp } from "./whatsapp/client.js";

type GroupParticipantsUpdate = BaileysEventMap["group-participants.update"];

const app = buildApp({
  getWhatsAppStatus: () => whatsapp.getStatus(),
  getWorkerStatus: () => queueWorker.getStatus(),
  countJetbrains: env.JETBRAINS_ENABLED ? () => jetbrainsService.counts() : undefined,
  requestJetbrainsRecovery: env.JETBRAINS_ENABLED ? (email) => jetbrainsService.requestRecovery(email) : undefined,
  recoverJetbrains: env.JETBRAINS_ENABLED ? (input) => jetbrainsService.recover(input) : undefined,
  requestJetbrainsCode: env.JETBRAINS_ENABLED ? (input) => jetbrainsService.requestCode(input) : undefined,
  redeemJetbrains: env.JETBRAINS_ENABLED ? (input) => jetbrainsService.redeem(input) : undefined,
  verifyClubeToken: async (token) => {
    const record = await clubeTokenService.validate(token);
    if (!record) {
      return undefined;
    }
    // Previous tokens stay valid for the grace window, so the page is good until then.
    return { validUntil: new Date(record.expiresAt.getTime() + env.CLUBE_TOKEN_GRACE_HOURS * 3_600_000) };
  }
});

async function start(): Promise<void> {
  try {
    await runMigrations();
    logger.info("Database migrations applied");

    // The connection only holds one message handler slot, so every enabled feature that listens to
    // incoming messages gets composed into a single dispatcher here - each one already filters by
    // its own configured group(s), so calling all of them per message is safe.
    const messageHandlers: Array<(message: WAMessage) => void | Promise<void>> = [];
    // Same one-slot constraint as the message handler, so participant updates get composed too.
    const participantHandlers: Array<(update: GroupParticipantsUpdate) => void | Promise<void>> = [];
    const getBotJids = (): string[] => {
      const user = whatsapp.getSocket()?.user;
      return [user?.id, user?.lid].filter((jid): jid is string => Boolean(jid));
    };

    // Both listeners feed data the scheduled feature depends on (message counts, join/leave counts
    // for the daily summary, plus mention-reply/welcome-goodbye handling), so they run whenever the
    // networking feature is enabled.
    if (env.NETWORKING_SCHEDULED_ENABLED) {
      messageHandlers.push(createNetworkingMessageListener({ getBotJids }));
      participantHandlers.push(createNetworkingMembershipListener());
    }

    // Independent of NETWORKING_SCHEDULED_ENABLED on purpose: approving pending members is a
    // moderation duty, not part of the scheduled-content feature.
    if (env.NETWORKING_AUTO_APPROVE_ENABLED) {
      whatsapp.setGroupJoinRequestHandler(createJoinRequestListener());
    }

    // Not tied to any group list: the whole point is greeting groups the bot was just added to,
    // including ones nobody configured.
    if (env.GROUP_INTRODUCTION_ENABLED) {
      participantHandlers.push(createGroupIntroductionListener({ getBotJids }));
    }

    if (env.FACULTY_RELAY_ENABLED) {
      messageHandlers.push(createFacultyRelayListener());
    }

    // Registered BEFORE the moderation listener on purpose: handlers run in order, and an image
    // should be described (and so become classifiable) before anything decides whether to delete it.
    if (env.IMAGE_DESCRIPTION_ENABLED) {
      messageHandlers.push(createImageDescriptionListener());
    }

    if (env.JOBS_MODERATION_ENABLED) {
      const moderation = new ModerationService({
        actions: createWhatsAppModerationActions(),
        strikeLimit: env.JOBS_MODERATION_STRIKE_LIMIT,
        blockDays: env.JOBS_MODERATION_BLOCK_DAYS,
        warningMessage: buildJobsWarningMessage,
        removalMessage: buildJobsRemovalMessage
      });
      messageHandlers.push(createJobsModerationListener({ service: moderation }));
    }

    if (env.NETWORKING_MODERATION_ENABLED) {
      const moderation = new ModerationService({
        actions: createWhatsAppModerationActions(),
        strikeLimit: env.NETWORKING_MODERATION_STRIKE_LIMIT,
        blockDays: env.NETWORKING_MODERATION_BLOCK_DAYS,
        warningMessage: buildNetworkingWarningMessage,
        removalMessage: buildNetworkingRemovalMessage
      });
      messageHandlers.push(createNetworkingModerationListener({ service: moderation }));
    }

    if (env.CLUBE_ENABLED && env.CLUBE_GROUP) {
      messageHandlers.push(createClubeListener());
      participantHandlers.push(createClubeMembershipListener());

      // Opt-in, separate from CLUBE_ENABLED: it misfired (flagged ordinary chat, removed real
      // members) and stays off until the classifier is trustworthy enough to turn back on.
      if (env.CLUBE_MODERATION_ENABLED) {
        // Same strike mechanism as the networking groups, but the warning sends people to the main
        // networking group instead of Off Topic. Commands and password questions are never punished.
        const clubeModeration = new ModerationService({
          actions: createWhatsAppModerationActions(),
          strikeLimit: env.CLUBE_MODERATION_STRIKE_LIMIT,
          blockDays: env.CLUBE_MODERATION_BLOCK_DAYS,
          warningMessage: buildClubeWarningMessage,
          removalMessage: buildClubeRemovalMessage
        });
        messageHandlers.push(
          createNetworkingModerationListener({
            groups: [env.CLUBE_GROUP],
            service: clubeModeration,
            classify: async (text, imageDescription) =>
              parseClubeCommand(text) || isTokenQuestion(text)
                ? { allowed: true, reason: "comando do bot" }
                : classifyClubeGroupMessage(text, imageDescription)
          })
        );
      }
    }

    if (env.EVENTS_POLL_ENABLED) {
      messageHandlers.push(createEventQnaListener({ getBotJids }));
    }

    if (env.JOBS_POLL_ENABLED) {
      messageHandlers.push(createJobQnaListener({ getBotJids }));
    }

    if (participantHandlers.length > 0) {
      whatsapp.setGroupParticipantsHandler(async (update) => {
        for (const handler of participantHandlers) {
          await handler(update);
        }
      });
    }

    if (messageHandlers.length > 0) {
      whatsapp.setMessageHandler(async (message) => {
        for (const handler of messageHandlers) {
          await handler(message);
        }
      });
    }

    if (env.WHATSAPP_AUTO_CONNECT) {
      void whatsapp.start().catch((error: unknown) => {
        logger.error({ err: error }, "Failed to start WhatsApp connection");
      });
    }

    await queueWorker.start();
    if (env.JOBS_POLL_ENABLED) {
      jobsScheduler.start();
    } else {
      logger.info("Jobs scheduler disabled");
    }

    if (env.CONTESTS_POLL_ENABLED) {
      contestsScheduler.start();
    } else {
      logger.info("Contests scheduler disabled");
    }

    if (env.NETWORKING_SCHEDULED_ENABLED) {
      networkingScheduledScheduler.start();
    } else {
      logger.info("Networking scheduled scheduler disabled");
    }

    if (env.NETWORKING_AUTO_APPROVE_ENABLED) {
      joinRequestsScheduler.start();
    } else {
      logger.info("Join requests scheduler disabled");
    }

    if (env.EVENTS_POLL_ENABLED) {
      eventsScheduler.start();
      eventRemindersScheduler.start();
      eventCleanupScheduler.start();
    } else {
      logger.info("Events scheduler disabled");
    }

    if (env.CLUBE_ENABLED && env.CLUBE_GROUP) {
      clubeScheduler.start();
      // Also at boot: the very first run (or a deploy after the token expired) must not wait until
      // the next morning. Queued, so it is delivered once WhatsApp connects.
      await clubeRotationService.run().catch((error: unknown) => {
        logger.error({ err: error }, "Clube token rotation failed at boot");
      });

      if (env.CLUBE_VIDEOS_ENABLED) {
        clubeVideosScheduler.start();
        await clubeVideoService.poll().catch((error: unknown) => {
          logger.error({ err: error }, "Clube videos poll failed at boot");
        });
      }
    }

    if (env.JETBRAINS_ENABLED) {
      await jetbrainsService.start().catch((error: unknown) => {
        // The query error carries the codes as parameters: log only the message's first line.
        const reason = error instanceof Error ? error.message.split("\n")[0]?.slice(0, 80) : "unknown";
        logger.error({ reason }, "JetBrains giveaway failed to start");
      });
    }

    if (env.GROUP_INTRODUCTION_ENABLED) {
      // Covers the groups the bot was already in when the feature shipped - the join listener
      // above only ever fires for a group it is added to while online.
      await introductionBackfillService.run().catch((error: unknown) => {
        logger.error({ err: error }, "Group introduction backfill failed");
      });
    }

    if (env.RELEASE_ANNOUNCEMENTS_ENABLED) {
      // Queued, not sent: the worker delivers it once WhatsApp is connected, so this never
      // blocks or fails the boot.
      await releaseAnnouncerService.announceIfNeeded().catch((error: unknown) => {
        logger.error({ err: error }, "Release announcement failed");
      });
    }

    await app.listen({ host: env.HOST, port: env.PORT });
    logger.info({ host: env.HOST, port: env.PORT, timezone: env.TZ }, "Server started");
  } catch (error) {
    logger.fatal({ err: error }, "Failed to start server");
    process.exit(1);
  }
}

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  logger.info({ signal }, "Shutting down");
  jobsScheduler.stop();
  contestsScheduler.stop();
  networkingScheduledScheduler.stop();
  joinRequestsScheduler.stop();
  clubeScheduler.stop();
  clubeVideosScheduler.stop();
  eventsScheduler.stop();
  eventRemindersScheduler.stop();
  eventCleanupScheduler.stop();
  queueWorker.stop();
  whatsapp.stop();
  await app.close();
  await closeDatabase();
}

process.once("SIGINT", (signal) => {
  void shutdown(signal).finally(() => process.exit(0));
});

process.once("SIGTERM", (signal) => {
  void shutdown(signal).finally(() => process.exit(0));
});

void start();
