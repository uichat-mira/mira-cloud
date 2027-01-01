import { modelLimits, type LanguageModel } from "@mira-cloud/omm-runtime";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { charges } from "../db/schema.js";
import type { Store } from "../identity/store.js";
import {
  chargePeriod,
  lockCharge,
  matchCharge,
  Limit,
  Pending,
  type Attempt,
  type ChargeTx,
} from "./usage.js";

// Both transports cap the complete request, including generated tokens.
const reservedTokens = modelLimits.context;

async function totals(tx: ChargeTx, owner: string, period: string, limit: number) {
  const [row] = await tx
    .select({
      input: sql`coalesce(sum(${charges.inputTokens}), 0)`.mapWith(Number),
      output: sql`coalesce(sum(${charges.outputTokens}), 0)`.mapWith(Number),
      held: sql`coalesce(sum(${charges.reservedTokens}) filter (where ${charges.state} <> 'settled'), 0)`.mapWith(
        Number,
      ),
      calls: sql`count(*)`.mapWith(Number),
      unknown: sql`count(*) filter (where ${charges.state} = 'unknown')`.mapWith(Number),
    })
    .from(charges)
    .where(and(eq(charges.owner, owner), eq(charges.period, period), isNotNull(charges.model)));
  if (!row) throw new Pending();
  return { period, limit, used: row.input + row.output, ...row };
}

export function modelBudget(db: Pick<Store, "scoped">, now: () => number, limit = 1_000_000) {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Limit();

  async function reserve(a: Attempt, model: string, signal: AbortSignal) {
    await db.scoped(a, async (tx) => {
      await lockCharge(tx, a);
      const period = chargePeriod(now());
      const { used, held } = await totals(tx, a.owner, period, limit);
      if (used + held + reservedTokens > limit) throw new Limit();
      signal.throwIfAborted();
      await tx
        .insert(charges)
        .values({ ...a, period, state: "reserved", model, reservedTokens, reserved: 0 });
    });
  }

  function wrap(
    owner: string,
    occurrence: string,
    kind: "plan" | "brief",
    model: LanguageModel,
  ): LanguageModel {
    // Identity cannot depend on the active model, its reply, or the billing month.
    const a = { owner, occurrence, operation: "local-" + kind };
    const pending = and(matchCharge(a), eq(charges.state, "reserved"), isNotNull(charges.model));
    return {
      name: model.name,
      async generate(request) {
        request.signal.throwIfAborted();
        await reserve(a, model.name, request.signal);
        let result;
        try {
          result = await model.generate(request);
          const { inputTokens, outputTokens } = result;
          if (![inputTokens, outputTokens].every((n) => Number.isSafeInteger(n) && n > 0))
            throw new Pending();
          // Account even if the product later rejects the response as invalid.
          const rows = await db.scoped(a, (tx) =>
            tx
              .update(charges)
              .set({ state: "settled", inputTokens, outputTokens, actual: 0 })
              .where(pending)
              .returning({ state: charges.state }),
          );
          if (!rows.length) throw new Pending();
        } catch (error) {
          await db.scoped(a, (tx) => tx.update(charges).set({ state: "unknown" }).where(pending));
          throw error;
        }
        // A misconfigured provider can exceed the agreed context. Keep the
        // observed usage settled, but never publish an over-limit result.
        if (
          result.inputTokens + result.outputTokens > reservedTokens ||
          result.outputTokens > modelLimits.output
        )
          throw new Limit();
        return result;
      },
    };
  }
  function summary(owner: string) {
    return db.scoped({ owner }, (tx) => totals(tx, owner, chargePeriod(now()), limit));
  }
  return { wrap, summary };
}
