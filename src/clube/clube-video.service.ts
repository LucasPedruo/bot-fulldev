import { env } from "../config/env.js";
import { queueService } from "../queue/queue.service.js";
import type { QueueMessage } from "../queue/queue.types.js";
import { logger } from "../shared/logger.js";
import { buildClubeVideoAnnouncement } from "./clube-content.js";
import { ClubeVideoRepository, type ClubeVideoRepositoryLike } from "./clube-video.repository.js";
import type { ClubeVideo } from "./clube-video.types.js";

export type QueueServiceLike = {
  enqueue(input: Parameters<typeof queueService.enqueue>[0]): Promise<QueueMessage>;
};
export type ClubeVideoFetcher = () => Promise<ClubeVideo[] | undefined>;

async function defaultFetchVideos(): Promise<ClubeVideo[] | undefined> {
  const origin = new URL(env.CLUBE_SITE_URL).origin;
  const url = `${origin}/api/clube/videos`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return (await response.json()) as ClubeVideo[];
  } catch (error) {
    logger.warn({ err: error, url }, "Could not fetch the Clube da Luta video list");
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

export class ClubeVideoService {
  constructor(
    private readonly repository: ClubeVideoRepositoryLike = new ClubeVideoRepository(),
    private readonly queue: QueueServiceLike = queueService,
    private readonly fetchVideos: ClubeVideoFetcher = defaultFetchVideos,
    private readonly group: string = env.CLUBE_GROUP
  ) {}

  async poll(): Promise<{ announced: number }> {
    if (!this.group) {
      return { announced: 0 };
    }

    const videos = await this.fetchVideos();
    if (!videos || videos.length === 0) {
      return { announced: 0 };
    }

    const announcedIds = new Set(await this.repository.listAnnouncedIds());

    if (announcedIds.size === 0) {
      // First-ever poll: the roadmap already has videos from before this feature existed - baseline
      // them as seen instead of announcing the whole history at once.
      for (const video of videos) {
        await this.repository.markAnnounced(video.id, video.title);
      }
      logger.info({ count: videos.length }, "Clube video baseline seeded, nothing announced");
      return { announced: 0 };
    }

    let announced = 0;
    for (const video of videos) {
      if (announcedIds.has(video.id)) {
        continue;
      }

      await this.queue.enqueue({
        type: "manual",
        destinationGroup: this.group,
        payload: { text: buildClubeVideoAnnouncement(video) }
      });
      await this.repository.markAnnounced(video.id, video.title);
      announced += 1;
      logger.info({ videoId: video.id, title: video.title }, "Clube video announcement queued");
    }

    return { announced };
  }
}

export const clubeVideoService = new ClubeVideoService();
