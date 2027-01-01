import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, expect, it, vi } from "vitest";
import { createDbContext } from "../../src/db/client.js";
import { charges, modelSettings, spaces } from "../../src/db/schema.js";
import { modelBudget, type ModelPolicy } from "../../src/host/model-budget.js";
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
      await tx.delete(modelSettings).where(eq(modelSettings.owner, owner));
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

const policy: ModelPolicy = {
  revision: 0,
  providerId: randomUUID(),
  role: "default",
  context: 2048,
  output: 128,
  inputPrice: 0.01,
  outputPrice: 0.05,
  tokenLimit: 100_000,
  moneyLimit: 26,
};

it("locks money and tokens together for plan, brief and probe; rounds combined usage only once", async () => {
  const owner = await createOwner();
  const other = await createOwner();
  const budget = modelBudget(db, january);
  const kinds = ["probe", "brief", "plan"] as const;
  const model = {
    name: "small",
    generate: vi.fn(async () => {
      // 1920 x 0.01 + 128 x 0.05 = 25.6 micro-yuan. No transaction is held.
      expect(await budget.summary(owner, policy)).toMatchObject({
        calls: 1,
        held: 2048,
        heldMoney: 26,
        spent: 0,
      });
      return response;
    }),
  };
  const runs = await Promise.allSettled(
    kinds.map((kind, i) => budget.wrap(owner, "day-" + i, kind, model, policy).generate(request)),
  );
  expect(model.generate).toHaveBeenCalledTimes(1);
  expect(runs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  for (const r of runs) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(Limit);
  // 24 x 0.01 + 8 x 0.05 = 0.64. Rounding the two prices separately would charge twice.
  expect(await budget.summary(owner, policy)).toMatchObject({
    spent: 1,
    heldMoney: 0,
    used: 32,
    held: 0,
    moneyLimit: 26,
    limit: 100_000,
  });
  expect(await budget.summary(other, policy)).toMatchObject({ spent: 0, heldMoney: 0, calls: 0 });
  const [line] = await db.scoped({ owner }, (tx) =>
    tx.select().from(charges).where(eq(charges.owner, owner)),
  );
  expect(line).toMatchObject({
    providerId: policy.providerId,
    modelRole: "default",
    inputNano: 10,
    outputNano: 50,
    reserved: 26,
    actual: 1,
    reservedTokens: 2048,
  });
});

it("fences changed settings before dispatch and keeps historical rates when settings change in flight", async () => {
  const owner = await createOwner();
  const budget = modelBudget(db, january);
  const model = {
    name: "small",
    generate: vi.fn(async () => {
      await db.scoped({ owner }, (tx) =>
        tx.update(modelSettings).set({ revision: 2 }).where(eq(modelSettings.owner, owner)),
      );
      return response;
    }),
  };
  const outdated = budget.wrap(owner, "old", "probe", model, policy);
  await db.scoped({ owner }, (tx) =>
    tx.insert(modelSettings).values({ owner, revision: 1, sealed: "disposable" }),
  );
  await expect(outdated.generate(request)).rejects.toBeInstanceOf(Pending);
  const enabled = { ...policy, revision: 1 };
  await budget.wrap(owner, "today", "brief", model, enabled).generate(request);
  await expect(
    budget.wrap(owner, "different", "plan", model, enabled).generate(request),
  ).rejects.toBeInstanceOf(Pending);
  const changed = { ...enabled, revision: 2, inputPrice: 1, outputPrice: 2, moneyLimit: 100_000 };
  await expect(
    budget.wrap(owner, "today", "brief", model, changed).generate(request),
  ).rejects.toBeInstanceOf(Pending);
  expect(model.generate).toHaveBeenCalledTimes(1);
  expect(await budget.summary(owner, changed)).toMatchObject({
    spent: 1,
    used: 32,
    held: 0,
    calls: 1,
  });
});

it("holds the whole context when inputs cost more and charges no second attempt after lost usage", async () => {
  const owner = await createOwner();
  const tariff = { ...policy, inputPrice: 0.125, outputPrice: 0.025, moneyLimit: 256 };
  const model = { name: "small", generate: vi.fn(async () => ({ ...response, outputTokens: 0 })) };
  const budget = modelBudget(db, january);
  await expect(
    budget.wrap(owner, "short", "plan", model, { ...tariff, moneyLimit: 255 }).generate(request),
  ).rejects.toBeInstanceOf(Limit);
  await expect(
    budget.wrap(owner, "lost", "probe", model, tariff).generate(request),
  ).rejects.toBeInstanceOf(Pending);
  const resumed = modelBudget(db, january);
  await expect(
    resumed.wrap(owner, "different", "brief", model, tariff).generate(request),
  ).rejects.toBeInstanceOf(Limit);
  await expect(
    resumed.wrap(owner, "lost", "probe", model, policy).generate(request),
  ).rejects.toBeInstanceOf(Pending);
  expect(await resumed.summary(owner, policy)).toMatchObject({
    spent: 0,
    heldMoney: 256,
    used: 0,
    held: 2048,
    unknown: 1,
    calls: 1,
  });
  expect(model.generate).toHaveBeenCalledTimes(1);
});

it("shares the token cap with old calls, settles an overrun and separates billing months", async () => {
  const owner = await createOwner();
  const budget = modelBudget(db, january);
  const free = { name: "old", generate: async () => response };
  await budget.wrap(owner, "existing", "plan", free).generate(request);
  const model = {
    name: "small",
    generate: vi.fn(async () => ({ ...response, outputTokens: 130 })),
  };
  const tariff = { ...policy, inputPrice: 1, outputPrice: 2, moneyLimit: 2200, tokenLimit: 2080 };
  await expect(
    budget.wrap(owner, "blocked", "plan", model, { ...tariff, tokenLimit: 2079 }).generate(request),
  ).rejects.toBeInstanceOf(Limit);
  await expect(
    budget.wrap(owner, "overrun", "brief", model, tariff).generate(request),
  ).rejects.toBeInstanceOf(Limit);
  expect(model.generate).toHaveBeenCalledTimes(1);
  expect(await budget.summary(owner, tariff)).toMatchObject({
    spent: 284,
    used: 186,
    calls: 2,
    held: 0,
    heldMoney: 0,
  });
  const feb = modelBudget(db, () => january() + 1000);
  expect(await feb.summary(owner, tariff)).toMatchObject({
    spent: 0,
    used: 0,
    calls: 0,
    period: "2027-02",
  });
  await expect(
    feb.wrap(owner, "overrun", "brief", model, tariff).generate(request),
  ).rejects.toBeInstanceOf(Pending);
});
