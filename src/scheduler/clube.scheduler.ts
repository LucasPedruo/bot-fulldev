import cron, { type ScheduledTask } from "node-cron";
import { env } from "../config/env.js";
import { clubeRotationService, type ClubeRotationService } from "../clube/clube-rotation.service.js";
import { logger } from "../shared/logger.js";

// Runs every day, but the service only rotates once the current token has expired - the "every
// two weeks" cadence lives in the token's own expiry, so a restart or a missed day never skips or
// doubles a rotation.
export class ClubeScheduler {
  private task?: ScheduledTask;

  constructor(private readonly service: Pick<ClubeRotationService, "run"> = clubeRotationService) {}

  start(): void {
    if (this.task) {
      return;
    }

    const [hours, minutes] = env.CLUBE_TOKEN_ROTATION_TIME.split(":");
    const expression = `${minutes} ${hours} * * *`;
    this.task = cron.schedule(
      expression,
      () => {
        void this.service.run().catch((error: unknown) => {
          logger.error({ err: error }, "Clube token rotation failed");
        });
      },
      { timezone: env.TZ }
    );

    logger.info({ expression, timezone: env.TZ }, "Clube scheduler started");
  }

  stop(): void {
    void this.task?.stop();
    this.task = undefined;
  }
}

export const clubeScheduler = new ClubeScheduler();
