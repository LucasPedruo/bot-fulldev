import assert from "node:assert/strict";
import { test } from "node:test";
import { env } from "../config/env.js";
import type { EnqueueMessageInput, QueueMessage } from "../queue/queue.types.js";
import { ContestService, type ContestRepositoryLike, type QueueServiceLike } from "./contest.service.js";
import type { NormalizedContest, PersistedContest } from "./contest.types.js";
import type { ContestProvider } from "./providers/provider.interface.js";

Object.assign(env, {
  WHATSAPP_JOBS_GROUP_1: "120363391901542507@g.us",
  WHATSAPP_JOBS_GROUP_2: "120363417654610744@g.us",
  WHATSAPP_FACULTY_JOBS_GROUP: "120363401995520356@g.us"
});

const contest: NormalizedContest = {
  externalId: "24680933",
  source: "INLABS-DOU",
  organ: "Ministério da Economia",
  title: "EDITAL Nº 3, DE 3 DE DEZEMBRO DE 2026",
  summary: "Concurso público para analista de sistemas.",
  url: "http://pesquisa.in.gov.br/imprensa/jsp/visualiza/index.jsp?data=03/12/2026&jornal=530&pagina=178",
  fingerprint: "fingerprint",
  publishedAt: new Date("2026-12-03T00:00:00.000Z"),
  discoveredAt: new Date("2026-12-03T00:00:00.000Z")
};

class FakeProvider implements ContestProvider {
  public readonly name = "Fake";

  constructor(private readonly contests: NormalizedContest[]) {}

  async fetchContests(): Promise<NormalizedContest[]> {
    await Promise.resolve();
    return this.contests;
  }
}

class FakeRepository implements ContestRepositoryLike {
  public deliveries: Array<{ contestId: string; destinationGroup: string; queueMessageId: string }> = [];

  constructor(
    private readonly duplicate?: PersistedContest,
    private readonly discoveredToday = 0
  ) {}

  async countDiscoveredSince(): Promise<number> {
    await Promise.resolve();
    return this.discoveredToday;
  }

  async findDuplicate(): Promise<PersistedContest | undefined> {
    await Promise.resolve();
    return this.duplicate;
  }

  async insert(input: NormalizedContest): Promise<PersistedContest> {
    await Promise.resolve();
    return {
      ...input,
      id: "persisted-contest-id"
    };
  }

  async createDelivery(input: { contestId: string; destinationGroup: string; queueMessageId: string }): Promise<boolean> {
    await Promise.resolve();
    this.deliveries.push(input);
    return true;
  }
}

class FakeQueue implements QueueServiceLike {
  public enqueued: EnqueueMessageInput[] = [];

  async enqueue(input: EnqueueMessageInput): Promise<QueueMessage> {
    await Promise.resolve();
    this.enqueued.push(input);
    return {
      id: `queued-${this.enqueued.length}`,
      type: input.type,
      destinationGroup: input.destinationGroup,
      payload: input.payload,
      status: "pending",
      priority: input.priority ?? 0,
      bypassQuietHours: input.bypassQuietHours ?? false,
      scheduledFor: input.scheduledFor ?? new Date(),
      attempts: 0,
      createdAt: new Date(),
      sentAt: null,
      lastError: null,
      processingStartedAt: null
    };
  }
}

void test("ContestService queues a new contest to both jobs groups and the faculty group", async () => {
  const repository = new FakeRepository();
  const queue = new FakeQueue();
  const service = new ContestService([new FakeProvider([contest])], repository, queue);

  const result = await service.poll();

  assert.equal(result.discovered, 1);
  assert.equal(result.queued, 3);
  assert.equal(queue.enqueued.length, 3);
  assert.deepEqual(
    queue.enqueued.map((message) => message.destinationGroup),
    ["120363391901542507@g.us", "120363417654610744@g.us", "120363401995520356@g.us"]
  );
  assert.ok(queue.enqueued.every((message) => message.type === "contest"));
  assert.equal(repository.deliveries.length, 3);
});

void test("ContestService skips duplicate contests", async () => {
  const repository = new FakeRepository({
    ...contest,
    id: "existing-contest-id"
  });
  const queue = new FakeQueue();
  const service = new ContestService([new FakeProvider([contest])], repository, queue);

  const result = await service.poll();

  assert.equal(result.discovered, 0);
  assert.equal(result.skippedDuplicates, 1);
  assert.equal(queue.enqueued.length, 0);
});

void test("ContestService skips polling entirely once the daily limit is already reached", async () => {
  const repository = new FakeRepository(undefined, env.CONTESTS_MAX_PER_DAY);
  const queue = new FakeQueue();
  const service = new ContestService([new FakeProvider([contest])], repository, queue);

  const result = await service.poll();

  assert.equal(result.fetched, 0);
  assert.equal(result.discovered, 0);
  assert.equal(queue.enqueued.length, 0);
});

void test("ContestService counts and logs provider failures without throwing", async () => {
  class FailingProvider implements ContestProvider {
    public readonly name = "Failing";

    async fetchContests(): Promise<NormalizedContest[]> {
      await Promise.resolve();
      throw new Error("boom");
    }
  }

  const repository = new FakeRepository();
  const queue = new FakeQueue();
  const service = new ContestService([new FailingProvider(), new FakeProvider([contest])], repository, queue);

  const result = await service.poll();

  assert.equal(result.providerFailures, 1);
  assert.equal(result.discovered, 1);
});
