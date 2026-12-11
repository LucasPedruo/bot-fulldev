import { desc, gt } from "drizzle-orm";
import { db } from "../database/client.js";
import { clubeTokens } from "../database/schema.js";

export type ClubeTokenRecord = {
  token: string;
  createdAt: Date;
  expiresAt: Date;
};

export type ClubeTokenRepositoryLike = {
  insert(token: string, expiresAt: Date): Promise<ClubeTokenRecord>;
  latest(): Promise<ClubeTokenRecord | undefined>;
  /** Tokens whose expiry is later than the given moment, newest first. */
  expiringAfter(at: Date): Promise<ClubeTokenRecord[]>;
};

export class ClubeTokenRepository implements ClubeTokenRepositoryLike {
  async insert(token: string, expiresAt: Date): Promise<ClubeTokenRecord> {
    const [row] = await db.insert(clubeTokens).values({ token, expiresAt }).returning();
    if (!row) {
      throw new Error("Failed to store the clube token");
    }

    return row;
  }

  async latest(): Promise<ClubeTokenRecord | undefined> {
    const [row] = await db.select().from(clubeTokens).orderBy(desc(clubeTokens.createdAt)).limit(1);
    return row;
  }

  async expiringAfter(at: Date): Promise<ClubeTokenRecord[]> {
    return db.select().from(clubeTokens).where(gt(clubeTokens.expiresAt, at)).orderBy(desc(clubeTokens.createdAt));
  }
}
