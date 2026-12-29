/* eslint-disable @typescript-eslint/require-await, @typescript-eslint/no-floating-promises */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildApp } from "../app.js";
import type { QueueMessage } from "../queue/queue.types.js";
import type { JetbrainsRepositoryLike } from "./jetbrains.repository.js";
import { JetbrainsService } from "./jetbrains.service.js";

function memoryRepository(): JetbrainsRepositoryLike {
  const codes = new Map<string, string | undefined>();
  const values = new Map<string, string>();

  return {
    async addCodes(list) {
      for (const code of list) if (!codes.has(code)) codes.set(code, undefined);
    },
    async findByEmail(email) {
      return [...codes].find(([, owner]) => owner === email)?.[0];
    },
    async claim(_name, email) {
      const free = [...codes].find(([, owner]) => !owner)?.[0];
      if (free) codes.set(free, email);
      return free;
    },
    async countAvailable() {
      return [...codes.values()].filter((owner) => !owner).length;
    },
    async getValue(key) {
      return values.get(key);
    },
    async insertValue(key, value) {
      if (values.has(key)) return false;
      values.set(key, value);
      return true;
    }
  };
}

function setup() {
  const sent: string[] = [];
  const repository = memoryRepository();
  const service = new JetbrainsService({
    repository,
    codes: ["AAAA"],
    groups: ["g1@g.us"],
    siteUrl: "https://example.test/jetbrains",
    queue: {
      async enqueue(input) {
        sent.push((input.payload as { text: string }).text);
        return {} as QueueMessage;
      }
    }
  });
  const password = async () => (await repository.getValue("jetbrains_password")) as string;

  return { service, sent, password };
}

describe("JetBrains giveaway", () => {
  it("announces the password only once per group", async () => {
    const { service, sent, password } = setup();

    await service.start();
    await service.start();

    assert.equal(sent.length, 1);
    assert.ok(sent[0]?.includes(await password()));
  });

  it("gives one code per email and then reports sold out", async () => {
    const { service, password } = setup();
    await service.start();
    const secret = await password();

    const first = await service.redeem({ name: "Ana", email: "Ana@x.com", password: secret });
    const again = await service.redeem({ name: "Ana", email: " ana@x.com ", password: secret });
    const other = await service.redeem({ name: "Bia", email: "bia@x.com", password: secret });

    assert.deepEqual(first, { status: "ok", code: "AAAA" });
    assert.deepEqual(again, first);
    assert.deepEqual(other, { status: "sold_out" });
  });

  it("rejects a wrong password", async () => {
    const { service } = setup();
    await service.start();

    const result = await service.redeem({ name: "Ana", email: "ana@x.com", password: "errada" });

    assert.deepEqual(result, { status: "invalid_password" });
  });

  it("validates the request body on the public route", async () => {
    const app = buildApp({ redeemJetbrains: async () => ({ status: "ok", code: "AAAA" }) });
    const url = "/public/jetbrains/redeem";

    const bad = await app.inject({ method: "POST", url, payload: { name: "Ana", email: "x", password: "p" } });
    const good = await app.inject({
      method: "POST",
      url,
      payload: { name: "Ana", email: "ana@x.com", password: "p" }
    });

    assert.equal(bad.statusCode, 400);
    assert.deepEqual(good.json(), { status: "ok", code: "AAAA" });
    await app.close();
  });
});
