import cron, { type ScheduledTask } from "node-cron";
import { env } from "../config/env.js";
import { contestService, type ContestService } from "../contests/contest.service.js";
import { logger } from "../shared/logger.js";

export class ContestsScheduler {
  private task?: ScheduledTask;

  constructor(private readonly service: ContestService = contestService) {}

  start(): void {
    if (this.task) {
      return;
    }

    const [hours, minutes] = env.CONTESTS_POLL_TIME.split(":");
    const expression = `${minutes} ${hours} * * *`;

    this.task = cron.schedule(
      expression,
      () => {
        void this.service.poll().catch((error: unknown) => {
          logger.error({ err: error }, "Contests scheduler failed");
        });
      },
      {
        timezone: env.TZ
      }
    );

    logger.info({ expression, timezone: env.TZ }, "Contests scheduler started");
  }

  stop(): void {
    void this.task?.stop();
    this.task = undefined;
    logger.info("Contests scheduler stopped");
  }
}

export const contestsScheduler = new ContestsScheduler();
