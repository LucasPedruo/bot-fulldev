import { db } from "../database/client.js";
import { clubeVideoAnnouncements } from "../database/schema.js";

export type ClubeVideoRepositoryLike = {
  listAnnouncedIds(): Promise<string[]>;
  markAnnounced(videoId: string, title: string): Promise<void>;
};

export class ClubeVideoRepository implements ClubeVideoRepositoryLike {
  async listAnnouncedIds(): Promise<string[]> {
    const rows = await db.select({ videoId: clubeVideoAnnouncements.videoId }).from(clubeVideoAnnouncements);
    return rows.map((row) => row.videoId);
  }

  async markAnnounced(videoId: string, title: string): Promise<void> {
    await db.insert(clubeVideoAnnouncements).values({ videoId, title }).onConflictDoNothing();
  }
}
