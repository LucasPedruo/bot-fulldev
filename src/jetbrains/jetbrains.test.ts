/* eslint-disable @typescript-eslint/require-await, @typescript-eslint/no-floating-promises */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildApp } from "../app.js";
import type { QueueMessage } from "../queue/queue.types.js";
import type { JetbrainsRepositoryLike } from "./jetbrains.repository.js";
import { createEmailVerification } from "./email-verification.js";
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
    async countTotal() {
      return codes.size;
    },
    async listClaimedNames() {
      return [...codes.values()].filter((owner): owner is string => Boolean(owner));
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
  const mails: string[] = [];
  const licenses: string[] = [];
  let clock = 0;
  const service = new JetbrainsService({
    repository,
    emailCheck: true,
    verification: createEmailVerification({ now: () => clock, generate: () => "123456" }),
    recovery: createEmailVerification({ generate: () => "654321" }),
    async sendLicense(to, license) {
      licenses.push(`${to}:${license}`);
    },
    async sendCode(to) {
      mails.push(to);
    },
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

  const wait = () => {
    clock += 61_000;
  };
  const redeem = async (name: string, email: string) => {
    const secret = await password();
    wait();
    await service.requestCode({ email, password: secret });
    return service.redeem({ name, email, password: secret, emailCode: "123456" });
  };

  return { service, sent, password, mails, licenses, redeem, wait };
}

describe("JetBrains giveaway", () => {
  it("announces the password only once per group", async () => {
    const { service, sent, password } = setup();

    await service.start();
    await service.start();

    assert.equal(sent.length, 1);
    assert.ok(sent[0]?.includes(await password()));
  });

  it("gives one code per inbox and then reports sold out", async () => {
    const { service, redeem, licenses } = setup();
    await service.start();

    const first = await redeem("Ana", "Ana.Lima@gmail.com");
    const alias = await redeem("Ana", "analima+2@gmail.com");
    const other = await redeem("Bia", "bia@x.com");

    assert.deepEqual(first, { status: "ok", code: "AAAA" });
    assert.deepEqual(alias, first);
    assert.deepEqual(licenses, ["Ana.Lima@gmail.com:AAAA"]);
    assert.deepEqual(other, { status: "sold_out" });
    assert.deepEqual(await service.counts(), { claimed: 1, total: 1, emailCheck: true, ranking: ["analima@gmail.com"] });
  });

  it("does not release a license without the e-mailed code", async () => {
    const { service, password } = setup();
    await service.start();
    const input = { name: "Ana", email: "ana@x.com", password: await password() };

    assert.deepEqual(await service.redeem({ ...input, emailCode: "123456" }), { status: "invalid_code" });
    await service.requestCode(input);
    for (let guess = 0; guess < 5; guess += 1) {
      await service.redeem({ ...input, emailCode: "000000" });
    }
    assert.deepEqual(await service.redeem({ ...input, emailCode: "123456" }), { status: "invalid_code" });
  });

  it("recovers a lost license only through the owner's inbox", async () => {
    const { service, redeem, mails } = setup();
    await service.start();
    await redeem("Ana", "ana@x.com");
    mails.length = 0;

    assert.equal((await service.requestRecovery("bia@x.com")).status, "sent");
    assert.equal((await service.requestRecovery("ana@x.com")).status, "sent");
    assert.deepEqual(mails, ["ana@x.com"]);
    assert.deepEqual(await service.recover({ email: "bia@x.com", emailCode: "000000" }), { status: "invalid_code" });
    assert.deepEqual(await service.recover({ email: "ana@x.com", emailCode: "654321" }), { status: "ok", code: "AAAA" });
  });

  it("skips the e-mail code while no mail provider is configured", async () => {
    const repository = memoryRepository();
    const service = new JetbrainsService({ repository, codes: ["AAAA"], groups: [], emailCheck: false });
    await service.start();
    const password = (await repository.getValue("jetbrains_password")) as string;

    const result = await service.redeem({ name: "Ana", email: "ana@x.com", password, emailCode: "" });

    assert.deepEqual(result, { status: "ok", code: "AAAA" });
  });

  it("limits e-mails and never sends one without the password", async () => {
    const { service, password, mails, wait } = setup();
    await service.start();
    const secret = await password();
    const ask = (email: string, pass = secret) => service.requestCode({ email, password: pass });

    assert.equal((await ask("ana@x.com", "errada")).status, "invalid_password");
    assert.equal((await ask("ana@mailinator.com")).status, "invalid_email");
    assert.equal((await ask("ana@x.com")).status, "sent");
    assert.equal((await ask("ana@x.com")).status, "too_many_attempts");
    wait();
    await ask("ana@x.com");
    wait();
    await ask("ana@x.com");
    wait();
    assert.equal((await ask("ana@x.com")).status, "too_many_attempts");
    assert.equal(mails.length, 3);
  });

  it("validates the request body on the public route", async () => {
    const app = buildApp({ redeemJetbrains: async () => ({ status: "ok", code: "AAAA" }) });
    const url = "/public/jetbrains/redeem";
    const payload = { name: "Ana", email: "ana@x.com", password: "p" };

    const bad = await app.inject({ method: "POST", url, payload: { ...payload, email: "x" } });
    const good = await app.inject({ method: "POST", url, payload: { ...payload, emailCode: "123456" } });

    assert.equal(bad.statusCode, 400);
    assert.deepEqual(good.json(), { status: "ok", code: "AAAA" });
    await app.close();
  });
});
