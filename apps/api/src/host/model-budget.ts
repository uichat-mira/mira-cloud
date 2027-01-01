import { modelLimits, type LanguageModel } from "@mira-cloud/omm-runtime";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { charges, modelSettings } from "../db/schema.js";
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

export type ModelPolicy = {
  revision: number;
  providerId: string;
  role: string;
  context: number;
  output: number;
  tokenLimit: number;
  moneyLimit: number;
  inputPrice: number;
  outputPrice: number;
};

type Caps = Pick<ModelPolicy, "tokenLimit" | "moneyLimit">;

function integer(n: number, min: number, max: number) {
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Limit();
  return n;
}

// CNY per million tokens equals micro-yuan per token. Snapshot rates in
// nano-yuan and round only the combined charge, once per invocation.
function nano(price: number) {
  const rate = integer(Math.round(price * 1000), 0, 1_000_000);
  if (rate / 1000 !== price) throw new Limit();
  return rate;
}

function terms(hostLimit: number, policy?: ModelPolicy) {
  const context = policy ? integer(policy.context, 2048, 32768) : modelLimits.context;
  const output = policy ? integer(policy.output, 32, Math.min(context, 2048)) : modelLimits.output;
  const tokenLimit = policy ? integer(policy.tokenLimit, 0, hostLimit) : hostLimit;
  const moneyLimit = policy ? integer(policy.moneyLimit, 0, 1_000_000_000) : 0;
  const rates = policy && {
    modelRevision: integer(policy.revision, 0, 2147483647),
    providerId: policy.providerId,
    modelRole: policy.role,
    inputNano: nano(policy.inputPrice),
    outputNano: nano(policy.outputPrice),
  };
  const cost = (inputTokens: number, outputTokens: number) => {
    if (!rates) return 0;
    const amount = inputTokens * rates.inputNano + outputTokens * rates.outputNano;
    if (!Number.isSafeInteger(amount)) throw new Pending();
    return Math.ceil(amount / 1000);
  };
  // Fill the whole context at the costlier rate, bounded by the output cap.
  const generated = rates && rates.outputNano > rates.inputNano ? output : 0;
  const reserved = cost(context - generated, generated);
  return { context, output, tokenLimit, moneyLimit, rates, cost, reserved };
}

async function totals(tx: ChargeTx, owner: string, period: string) {
  const [row] = await tx
    .select({
      input: sql`coalesce(sum(${charges.inputTokens}), 0)`.mapWith(Number),
      output: sql`coalesce(sum(${charges.outputTokens}), 0)`.mapWith(Number),
      held: sql`coalesce(sum(${charges.reservedTokens}) filter (where ${charges.state} <> 'settled'), 0)`.mapWith(
        Number,
      ),
      spent: sql`coalesce(sum(${charges.actual}), 0)`.mapWith(Number),
      heldMoney:
        sql`coalesce(sum(${charges.reserved}) filter (where ${charges.state} <> 'settled'), 0)`.mapWith(
          Number,
        ),
      calls: sql`count(*)`.mapWith(Number),
      unknown: sql`count(*) filter (where ${charges.state} = 'unknown')`.mapWith(Number),
    })
    .from(charges)
    .where(and(eq(charges.owner, owner), eq(charges.period, period), isNotNull(charges.model)));
  if (!row) throw new Pending();
  return { period, used: row.input + row.output, ...row };
}

export function modelBudget(db: Pick<Store, "scoped">, now: () => number, limit = 1_000_000) {
  integer(limit, 0, Number.MAX_SAFE_INTEGER);

  async function reserve(
    a: Attempt,
    model: string,
    signal: AbortSignal,
    quote: ReturnType<typeof terms>,
  ) {
    const { rates, tokenLimit, moneyLimit, context, reserved } = quote;
    await db.scoped(a, async (tx) => {
      await lockCharge(tx, a);
      // Settings writes take the same space lock. Revalidate the revision
      // after acquiring it, before charging or handing off any data.
      if (rates) {
        const [current] = await tx
          .select({ revision: modelSettings.revision })
          .from(modelSettings)
          .where(eq(modelSettings.owner, a.owner));
        if ((current?.revision ?? 0) !== rates.modelRevision) throw new Pending();
      }
      const period = chargePeriod(now());
      const { used, held, spent, heldMoney } = await totals(tx, a.owner, period);
      if (used + held + context > tokenLimit) throw new Limit();
      if (reserved > 0 && spent + heldMoney + reserved > moneyLimit) throw new Limit();
      signal.throwIfAborted();
      await tx.insert(charges).values({
        ...a,
        period,
        state: "reserved",
        model,
        reservedTokens: context,
        reserved,
        ...rates,
      });
    });
  }

  function wrap(
    owner: string,
    occurrence: string,
    kind: "chat" | "plan" | "brief" | "probe",
    model: LanguageModel,
    policy?: ModelPolicy,
  ): LanguageModel {
    // Preserve existing operation keys across model, price or billing month changes.
    const a = { owner, occurrence, operation: "local-" + kind };
    const pending = and(matchCharge(a), eq(charges.state, "reserved"), isNotNull(charges.model));
    const quote = terms(limit, policy);
    return {
      name: model.name,
      async generate(request) {
        request.signal.throwIfAborted();
        await reserve(a, model.name, request.signal, quote);
        let result;
        try {
          result = await model.generate(request);
          const { inputTokens, outputTokens } = result;
          if (![inputTokens, outputTokens].every((n) => Number.isSafeInteger(n) && n > 0))
            throw new Pending();
          const actual = quote.cost(inputTokens, outputTokens);
          // Account even if the product later rejects the response as invalid.
          const rows = await db.scoped(a, (tx) =>
            tx
              .update(charges)
              .set({ state: "settled", inputTokens, outputTokens, actual })
              .where(pending)
              .returning({ state: charges.state }),
          );
          if (!rows.length) throw new Pending();
        } catch (error) {
          await db.scoped(a, (tx) => tx.update(charges).set({ state: "unknown" }).where(pending));
          throw error;
        }
        if (
          result.inputTokens + result.outputTokens > quote.context ||
          result.outputTokens > quote.output
        )
          throw new Limit();
        return result;
      },
    };
  }
  function summary(owner: string, policy?: Caps) {
    const cap = policy ? integer(policy.tokenLimit, 0, limit) : limit;
    return db.scoped({ owner }, async (tx) => {
      const { spent, heldMoney, ...tokens } = await totals(tx, owner, chargePeriod(now()));
      return {
        ...tokens,
        limit: cap,
        ...(policy ? { moneyLimit: policy.moneyLimit, spent, heldMoney } : {}),
      };
    });
  }
  return { wrap, summary };
}
