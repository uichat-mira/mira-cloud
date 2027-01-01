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
