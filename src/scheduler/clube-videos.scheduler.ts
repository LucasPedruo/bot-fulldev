import cron, { type ScheduledTask } from "node-cron";
import { env } from "../config/env.js";
import { clubeVideoService, type ClubeVideoService } from "../clube/clube-video.service.js";
import { logger } from "../shared/logger.js";

export class ClubeVideosScheduler {
  private task?: ScheduledTask;

  constructor(private readonly service: Pick<ClubeVideoService, "poll"> = clubeVideoService) {}

  start(): void {
    if (this.task) {
      return;
    }

    const expression = `*/${env.CLUBE_VIDEOS_POLL_MINUTES} * * * *`;
    this.task = cron.schedule(
      expression,
      () => {
        void this.service.poll().catch((error: unknown) => {
          logger.error({ err: error }, "Clube videos scheduler failed");
        });
      },
      { timezone: env.TZ }
    );

    logger.info({ expression, timezone: env.TZ }, "Clube videos scheduler started");
  }

  stop(): void {
    void this.task?.stop();
    this.task = undefined;
    logger.info("Clube videos scheduler stopped");
  }
}

export const clubeVideosScheduler = new ClubeVideosScheduler();
