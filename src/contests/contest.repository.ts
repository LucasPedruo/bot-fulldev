import { and, eq, gte, or, sql } from "drizzle-orm";
import { db } from "../database/client.js";
import { contestDeliveries, contests } from "../database/schema.js";
import type { NormalizedContest, PersistedContest } from "./contest.types.js";

type ContestRow = typeof contests.$inferSelect;

export class ContestRepository {
  async findDuplicate(contest: NormalizedContest): Promise<PersistedContest | undefined> {
    const [row] = await db
      .select()
      .from(contests)
      .where(or(and(eq(contests.source, contest.source), eq(contests.externalId, contest.externalId)), eq(contests.fingerprint, contest.fingerprint)))
      .limit(1);

    return row ? toPersistedContest(row) : undefined;
  }

  async insert(contest: NormalizedContest): Promise<PersistedContest> {
    const [row] = await db
      .insert(contests)
      .values({
        externalId: contest.externalId,
        source: contest.source,
        organ: contest.organ,
        title: contest.title,
        summary: contest.summary,
        url: contest.url,
        fingerprint: contest.fingerprint,
        publishedAt: contest.publishedAt,
        discoveredAt: contest.discoveredAt
      })
      .returning();

    return toPersistedContest(row);
  }

  async countDiscoveredSince(since: Date): Promise<number> {
    const [row] = await db
      .select({ value: sql<number>`count(*)::int` })
      .from(contests)
      .where(gte(contests.discoveredAt, since));

    return row?.value ?? 0;
  }

  async createDelivery(input: { contestId: string; destinationGroup: string; queueMessageId: string }): Promise<boolean> {
    const [row] = await db
      .insert(contestDeliveries)
      .values(input)
      .onConflictDoNothing()
      .returning({ id: contestDeliveries.id });

    return Boolean(row);
  }
}

function toPersistedContest(row: ContestRow): PersistedContest {
  return {
    id: row.id,
    externalId: row.externalId,
    source: row.source,
    organ: row.organ,
    title: row.title,
    summary: row.summary ?? undefined,
    url: row.url,
    fingerprint: row.fingerprint,
    publishedAt: row.publishedAt,
    discoveredAt: row.discoveredAt
  };
}
