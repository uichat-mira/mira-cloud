import { and, eq, isNull, sql } from "drizzle-orm";
import { charges, spaces } from "../db/schema.js";
import type { Store } from "../identity/store.js";

export type Attempt = { owner: string; occurrence: string; operation: string };
export class Limit extends Error {}
export class Pending extends Error {}

export type ChargeTx = Parameters<Parameters<Store["scoped"]>[1]>[0];
export const chargePeriod = (now: number) => new Date(now + 8 * 3600000).toISOString().slice(0, 7);
export const matchCharge = (a: Attempt) =>
  and(
    eq(charges.owner, a.owner),
    eq(charges.occurrence, a.occurrence),
    eq(charges.operation, a.operation),
  );

// Serialize competing admissions, even when the month has no rows yet.
export async function lockCharge(tx: ChargeTx, a: Attempt) {
  const [space] = await tx
    .select({ id: spaces.id })
    .from(spaces)
    .where(eq(spaces.owner, a.owner))
    .for("update");
  if (!space) throw new Limit();
  const [old] = await tx.select({ state: charges.state }).from(charges).where(matchCharge(a));
  if (old) throw new Pending();
}

// Amounts are integer micro-yuan. An unresolved attempt keeps its entire
// reservation. The caller must reconcile it, even after a process restart.
export function usage(db: Store, now: () => number) {
  async function record(a: Attempt) {
    await db.scoped(a, (tx) =>
      tx
        .insert(charges)
        .values({ ...a, period: chargePeriod(now()), reserved: 0, actual: 0, state: "settled" })
        .onConflictDoNothing(),
    );
  }
  async function reserve(a: Attempt, maximum: number, monthlyLimit: number) {
    if (
      !Number.isSafeInteger(maximum) ||
      maximum <= 0 ||
      !Number.isSafeInteger(monthlyLimit) ||
      maximum > monthlyLimit
    )
      throw new Limit();
    await db.scoped(a, async (tx) => {
      await lockCharge(tx, a);
      const month = chargePeriod(now());
      const [total] = await tx
        .select({
          used: sql<string>`coalesce(sum(coalesce(${charges.actual},${charges.reserved})),0)`,
        })
        .from(charges)
        .where(and(eq(charges.owner, a.owner), eq(charges.period, month)));
      if (!total || Number(total.used) + maximum > monthlyLimit) throw new Limit();
      await tx
        .insert(charges)
        .values({ ...a, period: month, state: "reserved", reserved: maximum });
    });
  }
  async function settle(a: Attempt, actual: number) {
    if (!Number.isSafeInteger(actual) || actual < 0) throw new Limit();
    const rows = await db.scoped(a, (tx) =>
      tx
        .update(charges)
        .set({ actual, state: "settled" })
        .where(
          and(
            matchCharge(a),
            isNull(charges.model),
            sql`(${charges.state}<>'settled' or ${charges.actual}=${actual})`,
          ),
        )
        .returning({ actual: charges.actual }),
    );
    if (!rows.length) throw new Pending();
  }
  async function attempt<T>(
    a: Attempt,
    max: number,
    limit: number,
    send: () => Promise<{ value: T; actual: number }>,
  ) {
    await reserve(a, max, limit);
    try {
      const r = await send();
      await settle(a, r.actual);
      return r.value;
    } catch (error) {
      await db.scoped(a, (tx) =>
        tx
          .update(charges)
          .set({ state: "unknown" })
          .where(and(matchCharge(a), isNull(charges.model), eq(charges.state, "reserved"))),
      );
      throw error;
    }
  }
  return { record, attempt, settle };
}
