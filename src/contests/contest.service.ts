import { env } from "../config/env.js";
import type { QueueMessage } from "../queue/queue.types.js";
import { queueService } from "../queue/queue.service.js";
import { logger } from "../shared/logger.js";
import { getConfiguredWhatsAppGroups } from "../whatsapp/groups.js";
import { formatContestMessage, formatContestMessageForFaculty } from "./contest.formatter.js";
import { ContestRepository } from "./contest.repository.js";
import type { NormalizedContest, PersistedContest } from "./contest.types.js";
import { InlabsDouProvider } from "./providers/inlabs-dou.provider.js";
import type { ContestProvider } from "./providers/provider.interface.js";

export type ContestsPollResult = {
  fetched: number;
  discovered: number;
  queued: number;
  skippedDuplicates: number;
  providerFailures: number;
};

export type ContestRepositoryLike = Pick<ContestRepository, "countDiscoveredSince" | "createDelivery" | "findDuplicate" | "insert">;
export type QueueServiceLike = {
  enqueue(input: Parameters<typeof queueService.enqueue>[0]): Promise<QueueMessage>;
};

export class ContestService {
  constructor(
    private readonly providers: ContestProvider[] = createDefaultProviders(),
    private readonly repository: ContestRepositoryLike = new ContestRepository(),
    private readonly queue: QueueServiceLike = queueService
  ) {}

  async poll(): Promise<ContestsPollResult> {
    const discoveredToday = await this.repository.countDiscoveredSince(startOfToday());
    const dailyRemaining = env.CONTESTS_MAX_PER_DAY - discoveredToday;

    if (dailyRemaining <= 0) {
      logger.info({ maxPerDay: env.CONTESTS_MAX_PER_DAY, discoveredToday }, "Daily contest limit reached, skipping poll");
      return { fetched: 0, discovered: 0, queued: 0, skippedDuplicates: 0, providerFailures: 0 };
    }

    const results = await Promise.allSettled(this.providers.map((provider) => provider.fetchContests()));
    const fetchedContests: NormalizedContest[] = [];
    let providerFailures = 0;

    for (const result of results) {
      if (result.status === "fulfilled") {
        fetchedContests.push(...result.value);
      } else {
        providerFailures += 1;
        logger.error({ err: result.reason }, "Contest provider failed");
      }
    }

    let discovered = 0;
    let queued = 0;
    let skippedDuplicates = 0;

    for (const contest of fetchedContests) {
      if (discovered >= dailyRemaining) {
        break;
      }

      const existing = await this.repository.findDuplicate(contest);
      if (existing) {
        skippedDuplicates += 1;
        continue;
      }

      const persisted = await this.repository.insert(contest);
      discovered += 1;
      queued += await this.enqueueContestToGroups(persisted);
    }

    logger.info({ fetched: fetchedContests.length, discovered, queued, skippedDuplicates, providerFailures }, "New contests discovered");

    return {
      fetched: fetchedContests.length,
      discovered,
      queued,
      skippedDuplicates,
      providerFailures
    };
  }

  private async enqueueContestToGroups(contest: PersistedContest): Promise<number> {
    const groups = getConfiguredWhatsAppGroups();
    // Posted to the same audience as job postings - the faculty group's copy gets an extra line
    // inviting people to check out the FullDev community, same as formatJobMessageForFaculty.
    const destinations = [
      { group: groups.jobsGroup1, text: formatContestMessage(contest) },
      { group: groups.jobsGroup2, text: formatContestMessage(contest) },
      { group: groups.facultyJobsGroup, text: formatContestMessageForFaculty(contest) }
    ].filter((destination) => destination.group.length > 0);
    let queued = 0;

    for (const { group: destinationGroup, text } of destinations) {
      const queuedMessage = await this.queue.enqueue({
        type: "contest",
        destinationGroup,
        payload: {
          text
        }
      });

      const deliveryCreated = await this.repository.createDelivery({
        contestId: contest.id,
        destinationGroup,
        queueMessageId: queuedMessage.id
      });

      if (deliveryCreated) {
        queued += 1;
      }
    }

    return queued;
  }
}

export const contestService = new ContestService();

function startOfToday(): Date {
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return now;
}

function createDefaultProviders(): ContestProvider[] {
  return [new InlabsDouProvider()];
}
