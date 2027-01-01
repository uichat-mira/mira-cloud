import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";
import { createDbContext } from "../../src/db/client.js";
import { charges, spaces } from "../../src/db/schema.js";
import { modelBudget } from "../../src/host/model-budget.js";
import { Limit, Pending, usage } from "../../src/host/usage.js";
import { random } from "../../src/identity/platform.js";
import { store } from "../../src/identity/store.js";

const ctx = createDbContext()!;
const disk = { directory: "/", node: "budget-test", volume: randomUUID() };
const db = store(ctx.db, {
  origin: "https://space.example",
  auth: "https://auth.example",
  client: "mira-cloud:omm",
  deployment: "isolated",
  key: random(),
  seal: Buffer.from(random(), "base64url"),
  disk,
});
const owners: string[] = [];
async function createOwner() {
  const owner = randomUUID();
  await db.scoped({ owner }, (tx) =>
    tx.insert(spaces).values({ owner, node: disk.node, volume: disk.volume, active: true }),
  );
  owners.push(owner);
  return owner;
}
afterAll(async () => {
  for (const owner of owners)
    await db.scoped({ owner }, async (tx) => {
      await tx.delete(charges).where(eq(charges.owner, owner));
      await tx.delete(spaces).where(eq(spaces.owner, owner));
    });
  await ctx.close();
});

const request = {
  system: "",
  input: "",
  signal: new AbortController().signal,
  schema: {},
  preview: vi.fn(),
};
const response = { text: "{", inputTokens: 24, outputTokens: 8 };
const january = () => Date.parse("2027-01-31T15:59:59Z");

it("admits only one concurrent attempt at the monthly cap and keeps other owners independent", async () => {
  const owner = await createOwner();
  const other = await createOwner();
  const generate = vi.fn(async () => response);
  const model = { name: "local", generate };
  const budget = modelBudget(db, january, 4096);
  const outcomes = await Promise.allSettled(
    Array.from({ length: 8 }, (_, index) =>
      budget.wrap(owner, "call-" + index, index % 2 ? "plan" : "brief", model).generate(request),
    ),
  );
  expect(generate).toHaveBeenCalledTimes(1);
  expect(outcomes.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  for (const result of outcomes)
    if (result.status === "rejected") expect(result.reason).toBeInstanceOf(Limit);
  expect(await budget.summary(other)).toMatchObject({ calls: 0, used: 0, held: 0 });
  await budget.wrap(other, "call-0", "plan", model).generate(request);
  expect(await budget.summary(owner)).toEqual({
    period: "2027-01",
    limit: 4096,
    input: 24,
    output: 8,
    used: 32,
    held: 0,
    calls: 1,
    unknown: 0,
  });
});

it("commits the hold before generation, keeps one key across restarts and releases unused tokens", async () => {
  const owner = await createOwner();
  const recovered = modelBudget(db, january, 4096 + 32);
  const replacement = { name: "replacement", generate: vi.fn(async () => response) };
  const first = modelBudget(db, january, 4096 + 32).wrap(owner, "a", "brief", {
    name: "original",
    async generate() {
      // Another transaction can inspect and lock the same owner during inference.
      expect(await recovered.summary(owner)).toMatchObject({ held: 4096, calls: 1, used: 0 });
      await expect(
        recovered.wrap(owner, "a", "brief", replacement).generate(request),
      ).rejects.toBeInstanceOf(Pending);
      await expect(
        recovered.wrap(owner, "b", "plan", replacement).generate(request),
      ).rejects.toBeInstanceOf(Limit);
      return response;
    },
  });
  const result = await first.generate(request);
  expect(() => JSON.parse(result.text)).toThrow();
  await expect(
    recovered.wrap(owner, "a", "brief", replacement).generate(request),
  ).rejects.toBeInstanceOf(Pending);
  expect(replacement.generate).not.toHaveBeenCalled();
  await recovered.wrap(owner, "b", "plan", replacement).generate(request);
  const cost = usage(db, january);
  await cost.attempt({ owner, occurrence: "a", operation: "fetch" }, 10, 10, async () => ({
    actual: 8,
    value: true,
  }));
  expect(await recovered.summary(owner)).toMatchObject({ held: 0, calls: 2, used: 64 });
  const rows = await db.scoped({ owner }, (tx) =>
    tx.select().from(charges).where(eq(charges.owner, owner)),
  );
  expect(rows).toContainEqual(
    expect.objectContaining({
      model: "original",
      actual: 0,
      reserved: 0,
      inputTokens: 24,
      outputTokens: 8,
    }),
  );
});

it("keeps uncertain calls charged, including a zero count, even when a new model is selected", async () => {
  const owner = await createOwner();
  const budget = modelBudget(db, january);
  const timeout = new Error("incomplete");
  const model = {
    name: "local",
    generate: async () => {
      throw timeout;
    },
  };
  await expect(budget.wrap(owner, "timeout", "brief", model).generate(request)).rejects.toBe(
    timeout,
  );
  const incomplete = {
    name: "other",
    generate: vi.fn(async () => ({ ...response, inputTokens: 0 })),
  };
  await expect(
    budget.wrap(owner, "zero", "plan", incomplete).generate(request),
  ).rejects.toBeInstanceOf(Pending);
  const recovered = modelBudget(db, january);
  await expect(
    recovered.wrap(owner, "timeout", "brief", incomplete).generate(request),
  ).rejects.toBeInstanceOf(Pending);
  expect(incomplete.generate).toHaveBeenCalledTimes(1);
  expect(await recovered.summary(owner)).toMatchObject({
    limit: 1_000_000,
    calls: 2,
    unknown: 2,
    held: 8192,
    used: 0,
  });
});

it("settles in the reservation month and does not reset idempotency at midnight", async () => {
  const owner = await createOwner();
  let now = january();
  const budget = modelBudget(db, () => now, 4096);
  const model = {
    name: "local",
    generate: async () => {
      now += 1000;
      return response;
    },
  };
  const first = budget.wrap(owner, "a", "brief", model);
  await first.generate(request);
  expect(await budget.summary(owner)).toMatchObject({ period: "2027-02", calls: 0, used: 0 });
  expect(await modelBudget(db, january).summary(owner)).toMatchObject({
    period: "2027-01",
    calls: 1,
    used: 32,
    held: 0,
  });
  await expect(first.generate(request)).rejects.toBeInstanceOf(Pending);
  await budget.wrap(owner, "b", "brief", model).generate(request);
  expect(await budget.summary(owner)).toMatchObject({ period: "2027-02", calls: 1, used: 32 });
});

it("does not reissue a brief when the database becomes unreachable after generation", async () => {
  const owner = await createOwner();
  const outage = new Error("Database offline");
  let connected = true;
  const interrupted = modelBudget(
    {
      scoped: (scope, run) => (connected ? db.scoped(scope, run) : Promise.reject(outage)),
    },
    january,
    4096,
  );
  const model = {
    name: "local",
    generate: vi.fn(async () => {
      connected = false;
      return response;
    }),
  };
  await expect(interrupted.wrap(owner, "a", "brief", model).generate(request)).rejects.toBe(outage);
  const restored = modelBudget(db, january, 4096);
  expect(await restored.summary(owner)).toMatchObject({ held: 4096, used: 0, calls: 1 });
  await expect(restored.wrap(owner, "a", "brief", model).generate(request)).rejects.toBeInstanceOf(
    Pending,
  );
  await expect(restored.wrap(owner, "b", "plan", model).generate(request)).rejects.toBeInstanceOf(
    Limit,
  );
  expect(model.generate).toHaveBeenCalledTimes(1);
});

it("settles actual excess tokens but does not publish or repeat an over-limit result", async () => {
  const owner = await createOwner();
  const budget = modelBudget(db, january, 4096);
  const model = {
    name: "private",
    generate: vi.fn(async () => ({ text: "{}", inputTokens: 4000, outputTokens: 100 })),
  };
  const attempt = budget.wrap(owner, "overrun", "brief", model);
  await expect(attempt.generate(request)).rejects.toBeInstanceOf(Limit);
  expect(await budget.summary(owner)).toMatchObject({
    calls: 1,
    input: 4000,
    output: 100,
    used: 4100,
    held: 0,
    unknown: 0,
  });
  await expect(attempt.generate(request)).rejects.toBeInstanceOf(Pending);
  await expect(
    budget.wrap(owner, "another", "plan", model).generate(request),
  ).rejects.toBeInstanceOf(Limit);
  expect(model.generate).toHaveBeenCalledTimes(1);
});
