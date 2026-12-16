import assert from "node:assert/strict";
import { test } from "node:test";
import type { EnqueueMessageInput, QueueMessage } from "../queue/queue.types.js";
import type { ClubeVideoRepositoryLike } from "./clube-video.repository.js";
import { ClubeVideoService, type QueueServiceLike } from "./clube-video.service.js";
import type { ClubeVideo } from "./clube-video.types.js";

class MemoryRepository implements ClubeVideoRepositoryLike {
  announced = new Map<string, string>();
  async listAnnouncedIds(): Promise<string[]> {
    await Promise.resolve();
    return [...this.announced.keys()];
  }
  async markAnnounced(videoId: string, title: string): Promise<void> {
    await Promise.resolve();
    this.announced.set(videoId, title);
  }
}

function buildVideo(overrides: Partial<ClubeVideo> = {}): ClubeVideo {
  return {
    id: "video-1",
    title: "Título",
    description: "Descrição",
    date: "2026-12-10",
    url: "https://youtu.be/abc",
    ...overrides
  };
}

class FakeQueue implements QueueServiceLike {
  enqueued: EnqueueMessageInput[] = [];

  async enqueue(input: EnqueueMessageInput): Promise<QueueMessage> {
    await Promise.resolve();
    this.enqueued.push(input);
    return {
      id: "queued-1",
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

function buildService(videos: ClubeVideo[] | undefined, repository = new MemoryRepository()) {
  const queue = new FakeQueue();
  const service = new ClubeVideoService(repository, queue, () => Promise.resolve(videos), "club@g.us");
  return { service, repository, enqueued: queue.enqueued };
}

void test("the first poll baselines every existing video without announcing anything", async () => {
  const { service, repository, enqueued } = buildService([buildVideo({ id: "a" }), buildVideo({ id: "b" })]);

  const result = await service.poll();

  assert.deepEqual(result, { announced: 0 });
  assert.equal(enqueued.length, 0);
  assert.deepEqual([...repository.announced.keys()].sort(), ["a", "b"]);
});

void test("a later poll announces only the videos not seen before", async () => {
  const repository = new MemoryRepository();
  repository.announced.set("a", "Título A");

  const { service, enqueued } = buildService([buildVideo({ id: "a" }), buildVideo({ id: "b", title: "Vídeo B" })], repository);

  const result = await service.poll();

  assert.deepEqual(result, { announced: 1 });
  assert.equal(enqueued.length, 1);
  const queued = enqueued[0];
  assert.equal(queued?.destinationGroup, "club@g.us");
  assert.match(queued && "text" in queued.payload ? queued.payload.text : "", /Vídeo B/);
  assert.deepEqual([...repository.announced.keys()].sort(), ["a", "b"]);
});

void test("a poll with nothing new announces nothing", async () => {
  const repository = new MemoryRepository();
  repository.announced.set("a", "Título A");

  const { service, enqueued } = buildService([buildVideo({ id: "a" })], repository);

  assert.deepEqual(await service.poll(), { announced: 0 });
  assert.equal(enqueued.length, 0);
});

void test("a failed fetch announces nothing and does not touch the baseline", async () => {
  const { service, repository, enqueued } = buildService(undefined);

  assert.deepEqual(await service.poll(), { announced: 0 });
  assert.equal(enqueued.length, 0);
  assert.equal(repository.announced.size, 0);
});

void test("with no group configured, poll is a no-op", async () => {
  const repository = new MemoryRepository();
  const queue = new FakeQueue();
  const service = new ClubeVideoService(repository, queue, () => Promise.resolve([buildVideo({ id: "a" })]), "");

  assert.deepEqual(await service.poll(), { announced: 0 });
  assert.equal(queue.enqueued.length, 0);
});
