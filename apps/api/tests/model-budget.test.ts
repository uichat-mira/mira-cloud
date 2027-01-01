import { expect, it, vi } from "vitest";
import { modelBudget } from "../src/host/model-budget.js";
import { chargePeriod, Limit } from "../src/host/usage.js";

it("shares Shanghai billing periods with the monetary ledger across UTC year boundaries", () => {
  expect(chargePeriod(Date.parse("2026-12-31T15:59:59.999Z"))).toBe("2026-12");
  expect(chargePeriod(Date.parse("2026-12-31T16:00:00.000Z"))).toBe("2027-01");
});

const unavailable = {
  scoped: async () => {
    throw new Error("Unexpected database access");
  },
};

it.each([-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
  "rejects invalid quotas (%s)",
  (limit) => {
    expect(() => modelBudget(unavailable, Date.now, limit)).toThrow(Limit);
  },
);

it("does not reserve or invoke a model for a request cancelled before admission", async () => {
  const model = { name: "test", generate: vi.fn() };
  const wrapped = modelBudget(unavailable, Date.now).wrap("owner", "draft", "plan", model);
  const reason = new Error("Cancelled");
  await expect(
    wrapped.generate({
      input: "",
      system: "",
      schema: {},
      signal: AbortSignal.abort(reason),
      preview: vi.fn(),
    }),
  ).rejects.toBe(reason);
  expect(model.generate).not.toHaveBeenCalled();
});

it.each([
  { context: 1024 },
  { context: 32769 },
  { output: 31 },
  { output: 2049 },
  { inputPrice: 0.0001 },
  { inputPrice: -1 },
  { outputPrice: Number.NaN },
  { outputPrice: 1000.001 },
  { tokenLimit: 8193 },
  { moneyLimit: 0.01 },
  { moneyLimit: 1_000_000_001 },
  { revision: -1 },
])("refuses an invalid price, revision or cap before contacting the model (%j)", (overrides) => {
  const policy = {
    providerId: "provider",
    role: "deep",
    revision: 1,
    context: 4096,
    output: 384,
    tokenLimit: 8192,
    moneyLimit: 25000,
    inputPrice: 1,
    outputPrice: 3,
    ...overrides,
  };
  const model = { name: "small", generate: vi.fn() };
  expect(() =>
    modelBudget(unavailable, Date.now, 8192).wrap("owner", "a", "plan", model, policy),
  ).toThrow(Limit);
  expect(model.generate).not.toHaveBeenCalled();
});
