import { and, asc, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "../database/client.js";
import { appMetadata, jetbrainsLicenses } from "../database/schema.js";

export type JetbrainsRepositoryLike = {
  addCodes(codes: string[]): Promise<void>;
  findByEmail(email: string): Promise<string | undefined>;
  /** Atomically hands one free code to this person, or returns undefined when none is left. */
  claim(name: string, email: string): Promise<string | undefined>;
  countAvailable(): Promise<number>;
  countTotal(): Promise<number>;
  /** Who redeemed, first to last. Names only. */
  listClaimedNames(): Promise<string[]>;
  getValue(key: string): Promise<string | undefined>;
  /** Stores the value only when the key is new. Returns false when it already existed. */
  insertValue(key: string, value: string): Promise<boolean>;
};

export class JetbrainsRepository implements JetbrainsRepositoryLike {
  async addCodes(codes: string[]): Promise<void> {
    if (codes.length === 0) {
      return;
    }

    await db
      .insert(jetbrainsLicenses)
      .values(codes.map((code) => ({ code })))
      .onConflictDoNothing();
  }

  async findByEmail(email: string): Promise<string | undefined> {
    const [row] = await db
      .select({ code: jetbrainsLicenses.code })
      .from(jetbrainsLicenses)
      .where(eq(jetbrainsLicenses.email, email))
      .limit(1);
    return row?.code;
  }

  async claim(name: string, email: string): Promise<string | undefined> {
    // SKIP LOCKED: two people redeeming at the same instant never get the same code.
    const free = db
      .select({ code: jetbrainsLicenses.code })
      .from(jetbrainsLicenses)
      .where(isNull(jetbrainsLicenses.claimedAt))
      .orderBy(asc(jetbrainsLicenses.code))
      .limit(1)
      .for("update", { skipLocked: true });

    const [row] = await db
      .update(jetbrainsLicenses)
      .set({ name, email, claimedAt: new Date() })
      .where(and(eq(jetbrainsLicenses.code, sql`(${free})`), isNull(jetbrainsLicenses.claimedAt)))
      .returning({ code: jetbrainsLicenses.code });

    return row?.code;
  }

  async countAvailable(): Promise<number> {
    const [row] = await db
      .select({ total: count() })
      .from(jetbrainsLicenses)
      .where(isNull(jetbrainsLicenses.claimedAt));
    return row?.total ?? 0;
  }

  async countTotal(): Promise<number> {
    const [row] = await db.select({ total: count() }).from(jetbrainsLicenses);
    return row?.total ?? 0;
  }

  async listClaimedNames(): Promise<string[]> {
    const rows = await db
      .select({ name: jetbrainsLicenses.name })
      .from(jetbrainsLicenses)
      .where(isNotNull(jetbrainsLicenses.claimedAt))
      .orderBy(asc(jetbrainsLicenses.claimedAt));
    return rows.map((row) => row.name ?? "");
  }

  async getValue(key: string): Promise<string | undefined> {
    const [row] = await db
      .select({ value: appMetadata.value })
      .from(appMetadata)
      .where(eq(appMetadata.key, key))
      .limit(1);
    return row?.value;
  }

  async insertValue(key: string, value: string): Promise<boolean> {
    const rows = await db
      .insert(appMetadata)
      .values({ key, value })
      .onConflictDoNothing()
      .returning({ key: appMetadata.key });
    return rows.length > 0;
  }
}
